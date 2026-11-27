// KASANE. AI client (main thread) — image preparation, worker jobs with abort, results mapped to app options.
import { ASSETS } from './manifest.js';
import { toTensorCHW, normalizeMask, maskToAlpha, dominantColors, colorSuggestion, patternHint, luminanceStd, softmax, categorySuggestion, foregroundShare } from './vision.js';

let worker = null; let seq = 0; const jobs = new Map();
export class AiAborted extends Error { constructor() { super('已取消'); this.name = 'AiAborted'; } }
export class AiError extends Error { constructor(m, code) { super(m); this.name = 'AiError'; this.code = code; } }

function ensure() {
  if (worker) return worker;
  worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = (ev) => {
    const m = ev.data; const j = jobs.get(m.id); if (!j) return;
    if (m.type === 'stage') { if (j.onStage) j.onStage(m.stage); return; }
    jobs.delete(m.id);
    if (m.type === 'result') j.resolve(m); else j.reject(new AiError(m.message, m.code));
  };
  worker.onerror = (ev) => {
    ev.preventDefault();
    const all = [...jobs.values()]; jobs.clear(); try { worker.terminate(); } catch (_) { /* noop */ } worker = null;
    for (const j of all) j.reject(new AiError('AI 執行環境無法啟動（此瀏覽器可能不支援 WebAssembly 模組 Worker）', 'worker'));
  };
  return worker;
}
/** Stop any running inference immediately (terminates the worker; the next job starts a fresh one). */
export function abortAi() {
  if (!worker) return;
  try { worker.terminate(); } catch (_) { /* noop */ }
  worker = null;
  const all = [...jobs.values()]; jobs.clear();
  for (const j of all) j.reject(new AiAborted());
}
function run(msg, transfer, onStage) {
  return new Promise((resolve, reject) => {
    const id = ++seq; jobs.set(id, { resolve, reject, onStage });
    ensure().postMessage({ id, ...msg }, transfer);
  });
}

function pixels(src, w, h, region = null) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const x = c.getContext('2d', { willReadFrequently: true });
  if (region) x.drawImage(src, region.x, region.y, region.w, region.h, 0, 0, w, h); else x.drawImage(src, 0, 0, w, h);
  return x.getImageData(0, 0, w, h).data;
}

/** Foreground mask (size×size, 0..1) for a canvas (or a region of it). */
export async function segment(canvas, { onStage, region } = {}) {
  const size = ASSETS.segment.input;
  const rgba = pixels(canvas, size, size, region);
  const tensor = toTensorCHW(rgba, size, size, { divideByMax: true });
  const r = await run({ type: 'segment', tensor, size }, [tensor.buffer], onStage);
  return { mask: normalizeMask(r.mask), size, ms: r.ms };
}

/** New canvas with the background removed (alpha from the mask). The source canvas is untouched. */
export function applyMask(canvas, mask, size, threshold = 0.5, softness = 0.08) {
  const w = canvas.width; const h = canvas.height;
  const out = document.createElement('canvas'); out.width = w; out.height = h;
  const x = out.getContext('2d', { willReadFrequently: true });
  x.drawImage(canvas, 0, 0);
  const img = x.getImageData(0, 0, w, h);
  const a = maskToAlpha(mask, size, w, h, threshold, softness);
  for (let i = 0; i < a.length; i += 1) img.data[i * 4 + 3] = Math.min(img.data[i * 4 + 3], a[i]);
  x.putImageData(img, 0, 0);
  return out;
}

/** Category suggestion (ImageNet classifier; experimental, calibrated policy). */
export async function classify(canvas, { onStage, region } = {}) {
  const size = ASSETS.classify.input;
  const rgba = pixels(canvas, size, size, region);
  const tensor = toTensorCHW(rgba, size, size);
  const r = await run({ type: 'classify', tensor, size }, [tensor.buffer], onStage);
  return { ...categorySuggestion(softmax(r.logits)), ms: r.ms };
}

/** Colour + pattern suggestions from the foreground (mask) — background pixels are ignored. */
export function colorsFromMask(canvas, mask, size, palette, multi, region = null) {
  const w = 160; const h = 160;
  const rgba = pixels(canvas, w, h, region);
  const weights = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const mx = Math.min(size - 1, Math.floor(((x + 0.5) / w) * size)); const my = Math.min(size - 1, Math.floor(((y + 0.5) / h) * size));
    weights[y * w + x] = mask ? mask[my * size + mx] : 1;
  }
  const fg = mask ? foregroundShare(mask) : 1;
  const clusters = dominantColors(rgba, weights);
  return { color: colorSuggestion(clusters, palette, multi), pattern: patternHint(clusters, luminanceStd(rgba, weights)), foreground: fg };
}
