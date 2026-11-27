// KASANE. AI model store (main thread): consent-gated download, SHA-256 verification, Cache Storage.
// Model files are never part of the wardrobe backup, and clearing them never touches IndexedDB.
import { AI_CACHE, ASSETS, FEATURES, assetUrl, fmtMB } from './manifest.js';

const base = () => document.baseURI;
export const aiSupport = () => ({
  wasm: typeof WebAssembly === 'object' && typeof WebAssembly.instantiate === 'function',
  worker: typeof Worker !== 'undefined',
  caches: typeof caches !== 'undefined',
  subtle: !!(globalThis.crypto && crypto.subtle),
  webgpu: typeof navigator !== 'undefined' && 'gpu' in navigator, // detected only — the app uses WASM
});

export async function cachedKeys() {
  if (typeof caches === 'undefined' || !(await caches.has(AI_CACHE))) return new Set(); // never create an empty cache just by looking
  const c = await caches.open(AI_CACHE);
  const out = new Set();
  for (const k of Object.keys(ASSETS)) if (await c.match(assetUrl(k, base()))) out.add(k);
  return out;
}
export async function missingFor(feature) {
  const have = await cachedKeys();
  return FEATURES[feature].assets.filter((k) => !have.has(k));
}
export function bytesOf(keys) { return keys.reduce((n, k) => n + ASSETS[k].bytes, 0); }
export { fmtMB };

export class AiDownloadError extends Error { constructor(msg, code) { super(msg); this.name = 'AiDownloadError'; this.code = code; } }

async function sha256(buf) {
  const h = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Download + verify + cache the given assets. onProgress(doneBytes, totalBytes, label).
 * Throws AiDownloadError (network / size / integrity / abort). Nothing partial is cached.
 */
export async function downloadAssets(keys, { onProgress, signal } = {}) {
  if (!aiSupport().caches || !aiSupport().subtle) throw new AiDownloadError('此瀏覽器不支援模型快取（需要 HTTPS 或 localhost）', 'unsupported');
  const total = bytesOf(keys); let done = 0;
  const cache = await caches.open(AI_CACHE);
  for (const k of keys) {
    const a = ASSETS[k]; const url = assetUrl(k, base());
    let res;
    try { res = await fetch(url, { cache: 'no-store', credentials: 'same-origin', signal }); } catch (e) {
      if (e && e.name === 'AbortError') throw new AiDownloadError('已取消下載', 'abort');
      throw new AiDownloadError('無法下載模型：網路中斷或離線', 'network');
    }
    if (!res.ok || !res.body) throw new AiDownloadError(`無法下載模型（HTTP ${res.status}）`, 'http');
    const reader = res.body.getReader(); const chunks = []; let got = 0;
    try {
      for (;;) {
        const { done: end, value } = await reader.read();
        if (end) break;
        got += value.byteLength;
        if (got > a.bytes) throw new AiDownloadError('模型檔案大小不符，已停止', 'size');
        chunks.push(value);
        if (onProgress) onProgress(done + got, total, a.name);
      }
    } catch (e) {
      if (e instanceof AiDownloadError) throw e;
      if (e && e.name === 'AbortError') throw new AiDownloadError('已取消下載', 'abort');
      throw new AiDownloadError('下載中斷：網路連線不穩定', 'network');
    }
    if (got !== a.bytes) throw new AiDownloadError('模型下載不完整，請重試', 'size');
    const buf = new Uint8Array(got); let off = 0;
    for (const c of chunks) { buf.set(c, off); off += c.byteLength; }
    if ((await sha256(buf)) !== a.sha256) throw new AiDownloadError('模型完整性驗證失敗（SHA-256 不符），未使用此檔案', 'integrity');
    await cache.put(url, new Response(buf, { headers: { 'Content-Type': 'application/octet-stream', 'X-Kasane-Sha256': a.sha256 } }));
    done += got;
  }
  if (onProgress) onProgress(total, total, '完成');
}

/** Remove downloaded models. Wardrobe data (IndexedDB) and photos are not affected. */
export async function clearModels() { if (typeof caches !== 'undefined') await caches.delete(AI_CACHE); }
export { ASSETS, FEATURES };
