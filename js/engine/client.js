// KASANE. engine client — runs the pure engine in a module Web Worker (main-thread fallback),
// with abort, real progress, and a result cache keyed by everything that can change a result.
import { RULE_VERSION } from './rules.js';
import { ENGINE_VERSION } from './engine.js';

const workers = new Map();   // channel -> { worker, jobs: Map(id -> {resolve, reject, onProgress}) }
let seq = 0;
let workerBroken = false;    // set when module workers are unavailable → main-thread fallback
const cache = new Map();     // key -> result (LRU-ish, small)
const CACHE_MAX = 40;

export class EngineAborted extends Error { constructor() { super('aborted'); this.name = 'EngineAborted'; } }

function spawn(channel) {
  const w = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  const entry = { worker: w, jobs: new Map() };
  w.onmessage = (ev) => {
    const m = ev.data || {};
    const job = entry.jobs.get(m.id);
    if (!job) return;
    if (m.type === 'progress') { if (job.onProgress) job.onProgress(m.done, m.total); return; }
    entry.jobs.delete(m.id);
    if (m.type === 'result') job.resolve(m.result); else job.reject(new Error(m.message || 'engine error'));
  };
  w.onerror = (ev) => {
    // A module worker that fails to load (old engines) → fall back to the main thread for good.
    ev.preventDefault();
    workerBroken = true;
    const jobs = [...entry.jobs.values()];
    entry.jobs.clear();
    try { w.terminate(); } catch (_) { /* noop */ }
    workers.delete(channel);
    for (const j of jobs) j.retry();
  };
  workers.set(channel, entry);
  return entry;
}

/** Stop everything running on a channel (e.g. user navigated away or switched profile). */
export function abortChannel(channel) {
  const e = workers.get(channel);
  if (!e) return;
  try { e.worker.terminate(); } catch (_) { /* noop */ }
  workers.delete(channel);
  for (const j of e.jobs.values()) j.reject(new EngineAborted());
}
export function abortAll() { for (const ch of [...workers.keys()]) abortChannel(ch); }

async function runOnMain(type, input, opts, onProgress) {
  await new Promise((r) => setTimeout(r, 0)); // let the UI paint the busy state first
  const [eng, gaps] = await Promise.all([import('./engine.js'), import('./gaps.js')]);
  const o = { ...(opts || {}), onProgress };
  switch (type) {
    case 'analyze': return eng.analyze(input, o);
    case 'recommend': return eng.recommend(input, o);
    case 'evaluate': return eng.evaluateOutfitRecord(opts.outfit, input);
    case 'gaps': return gaps.gapAnalysis(input, o);
    case 'simulate': return gaps.simulatePurchase(input, opts.candidates || []);
    case 'completion': return gaps.styleCompletion(input);
    default: throw new Error(`unknown engine job ${type}`);
  }
}

/**
 * Run an engine job. Returns a promise of the plain result.
 * channel: jobs on the same channel share a worker; abortChannel(channel) cancels them.
 */
export function runEngine(channel, type, input, opts = {}, { onProgress } = {}) {
  const exec = () => new Promise((resolve, reject) => {
    if (workerBroken || typeof Worker === 'undefined') { runOnMain(type, input, opts, onProgress).then(resolve, reject); return; }
    let entry = workers.get(channel);
    if (!entry) { try { entry = spawn(channel); } catch (_) { workerBroken = true; runOnMain(type, input, opts, onProgress).then(resolve, reject); return; } }
    const id = ++seq;
    entry.jobs.set(id, { resolve, reject, onProgress, retry: () => exec().then(resolve, reject) });
    const { onProgress: _drop, ...safeOpts } = opts || {};
    entry.worker.postMessage({ id, type, input, opts: safeOpts });
  });
  return exec();
}

/* ------------------------------ fingerprint ------------------------------ */
function fnv(str, h = 0x811c9dc5) {
  for (let i = 0; i < str.length; i += 1) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h;
}
/** Data version of the inputs that can change engine results (cheap; recomputed per call). */
export function dataVersion(input) {
  let h = 0x811c9dc5;
  const gs = [...(input.garments || [])].sort((a, b) => (a.id < b.id ? -1 : 1));
  for (const g of gs) h = fnv(`${g.id}|${g.updatedAt}|${g.category}|${g.status}|${g.analysis ? g.analysis.includeInOutfits : ''}|`, h);
  for (const c of [...(input.capsules || [])].sort((a, b) => (a.id < b.id ? -1 : 1))) h = fnv(`${c.id}|${c.updatedAt}|${c.garmentIds.join(',')}|`, h);
  h = fnv(`hidden:${[...(input.hiddenCategories || [])].sort().join(',')}`, h);
  for (const e of input.extra || []) h = fnv(`x:${e.id}|${e.updatedAt || ''}|${JSON.stringify(e)}`, h);
  return h.toString(36);
}
/** Cache key: profile, data version, job type, options (scope/season/occasion/style/locked…), rules. */
export function cacheKey(type, input, opts = {}) {
  const { onProgress, ...o } = opts;
  return [input.options && input.options.profileId, dataVersion(input), type, JSON.stringify(input.options || {}), JSON.stringify(o), RULE_VERSION, ENGINE_VERSION].join('§');
}
export function cacheGet(key) {
  if (!cache.has(key)) return undefined;
  const v = cache.get(key); cache.delete(key); cache.set(key, v); // refresh recency
  return v;
}
export function cachePut(key, v) {
  cache.set(key, v);
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
}
/** Drop cached results (profile switch / import / rule change). Keys contain profileId anyway. */
export function clearEngineCache(profileId = null) {
  if (!profileId) { cache.clear(); return; }
  for (const k of [...cache.keys()]) if (k.startsWith(`${profileId}§`)) cache.delete(k);
}

/** Cached run: returns { result, cached }. */
export async function cachedRun(channel, type, input, opts = {}, hooks = {}) {
  const key = cacheKey(type, input, opts);
  const hit = cacheGet(key);
  if (hit !== undefined) return { result: hit, cached: true };
  const result = await runEngine(channel, type, input, opts, hooks);
  cachePut(key, result);
  return { result, cached: false };
}
export const engineInfo = { RULE_VERSION, ENGINE_VERSION, usesWorker: () => !workerBroken && typeof Worker !== 'undefined' };
