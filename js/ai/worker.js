// KASANE. AI worker — ONNX Runtime Web (WASM, single thread). Runs only models that the user has
// downloaded (read from the separate AI Cache Storage). Images never leave the device.
import * as ort from '../../vendor/onnxruntime-web-1.20.1/ort.wasm.min.mjs';
import { AI_CACHE, ASSETS } from './manifest.js';

const ROOT = new URL('../../', import.meta.url);
ort.env.wasm.numThreads = 1;          // GitHub Pages cannot send COOP/COEP headers → no SharedArrayBuffer threads
ort.env.wasm.proxy = false;           // we are already off the main thread
ort.env.wasm.wasmPaths = new URL('vendor/onnxruntime-web-1.20.1/', ROOT).href;

const sessions = {};
let wasmReady = false;
async function bytesFor(key) {
  const cache = await caches.open(AI_CACHE);
  const res = await cache.match(new URL(ASSETS[key].path, ROOT).href);
  if (!res) throw Object.assign(new Error('模型尚未下載'), { code: 'not-downloaded' });
  return new Uint8Array(await res.arrayBuffer());
}
async function session(key) {
  if (!wasmReady) { ort.env.wasm.wasmBinary = await bytesFor('runtime'); wasmReady = true; }
  if (!sessions[key]) sessions[key] = await ort.InferenceSession.create(await bytesFor(key), { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
  return sessions[key];
}

self.onmessage = async (ev) => {
  const { id, type, tensor, size } = ev.data || {};
  const post = (m, transfer) => self.postMessage({ id, ...m }, transfer || []);
  try {
    if (type === 'segment') {
      post({ type: 'stage', stage: 'load' });
      const t0 = performance.now(); const s = await session('segment'); const tLoad = performance.now() - t0;
      post({ type: 'stage', stage: 'infer' });
      const t1 = performance.now();
      const out = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', tensor, [1, 3, size, size]) });
      const mask = out[s.outputNames[0]].data.slice();
      post({ type: 'result', mask, ms: { load: Math.round(tLoad), infer: Math.round(performance.now() - t1) } }, [mask.buffer]);
    } else if (type === 'classify') {
      post({ type: 'stage', stage: 'load' });
      const t0 = performance.now(); const s = await session('classify'); const tLoad = performance.now() - t0;
      post({ type: 'stage', stage: 'infer' });
      const t1 = performance.now();
      const out = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', tensor, [1, 3, size, size]) });
      const logits = out[s.outputNames[0]].data.slice();
      post({ type: 'result', logits, ms: { load: Math.round(tLoad), infer: Math.round(performance.now() - t1) } }, [logits.buffer]);
    } else if (type === 'info') {
      post({ type: 'result', info: { ort: ort.env.versions ? ort.env.versions : '1.20.1', webgpu: 'gpu' in self.navigator, crossOriginIsolated: self.crossOriginIsolated === true } });
    } else throw new Error(`unknown job ${type}`);
  } catch (e) {
    post({ type: 'error', message: e && e.message ? e.message : String(e), code: e && e.code });
  }
};
