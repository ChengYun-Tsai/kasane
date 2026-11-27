// KASANE. engine worker (module worker). Pure computation; no IndexedDB, no DOM, no network.
import { analyze, recommend, evaluateOutfitRecord } from './engine.js';
import { gapAnalysis, simulatePurchase, styleCompletion } from './gaps.js';

self.onmessage = (ev) => {
  const { id, type, input, opts } = ev.data || {};
  let last = 0;
  const onProgress = (done, total) => {
    const now = Date.now();
    if (done < total && now - last < 80) return; // throttle messages, still real numbers
    last = now;
    self.postMessage({ id, type: 'progress', done, total });
  };
  try {
    let result;
    const o = { ...(opts || {}), onProgress };
    switch (type) {
      case 'analyze': result = analyze(input, o); break;
      case 'recommend': result = recommend(input, o); break;
      case 'evaluate': result = evaluateOutfitRecord(opts.outfit, input); break;
      case 'gaps': result = gapAnalysis(input, o); break;
      case 'simulate': result = simulatePurchase(input, (opts && opts.candidates) || []); break;
      case 'completion': result = styleCompletion(input); break;
      default: throw new Error(`unknown engine job ${type}`);
    }
    self.postMessage({ id, type: 'result', result });
  } catch (e) {
    self.postMessage({ id, type: 'error', message: e && e.message ? e.message : String(e) });
  }
};
