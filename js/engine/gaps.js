// KASANE. engine — style completion, gap analysis, purchase simulation (pure JS)
// Key property used throughout: a combination's evaluation depends only on its own pieces and the
// options, so adding garments never changes existing combinations. Therefore the new valid set B
// contains the current valid set A, and Δ = |B \ A| = the valid combinations that use ≥1 new piece.

import { buildContext, evaluateCombo, forEachCombo, signatureOf, extensionCountFor, TEMPLATE_KEYS } from './engine.js';
import { colorBucket } from './color.js';
import { STYLES, STYLE_BY_KEY, GAP_LIBRARY, RULE_VERSION, SUFFICIENT_STYLE_OUTFITS, OCCASION_RANGE } from './rules.js';

const CORE_CATS = ['top', 'bottom', 'onepiece', 'shoes', 'outer'];
const NS = STYLES.length;

/* ------------------------------------------------------------------------- */
/* Style completion (wardrobe level)                                           */
/* ------------------------------------------------------------------------- */
function participants(ctx, extraPool) {
  const out = [];
  for (const k of CORE_CATS) for (const p of ctx.pools[k]) if (!p._virtual) out.push(p);
  if (extraPool) out.push(...extraPool);
  return out;
}

export function featureState(f, pool) {
  const trues = []; const nulls = [];
  for (const p of pool) { const v = f.test(p); if (v === true) trues.push(p.id); else if (v === null) nulls.push(p.id); }
  let status;
  if (f.ratio) {
    const known = pool.length - nulls.length;
    if (known < 3) status = 'unknown';
    else status = trues.length / known >= f.ratio ? 'met' : 'missing';
  } else {
    const need = f.count || 1;
    status = trues.length >= need ? 'met' : trues.length + nulls.length >= need ? 'unknown' : 'missing';
  }
  return { status, owned: trues, unknownIds: nulls };
}

export function completionFor(st, pool) {
  let met = 0; let unknown = 0; let all = 0;
  const features = st.core.map((f) => {
    const s = featureState(f, pool);
    all += f.weight;
    if (s.status === 'met') met += f.weight; else if (s.status === 'unknown') unknown += f.weight;
    return { id: f.id, label: f.label, weight: f.weight, count: f.count || 1, ratio: f.ratio || null, ...s };
  });
  return { key: st.key, label: st.label, completion: Math.round((met / all) * 100), unknown: Math.round((unknown / all) * 100), features };
}

/** Reasons for which the owner could make an existing garment take part again (settings only). */
export const REACTIVATE = { archived: '重新啟用（取消封存）', optout: '開啟「參與穿搭分析」', hidden: '重新顯示此類別', scope: '加入目前的膠囊' };

/**
 * Does an owned garment explicitly conflict with the current conditions (selected season / occasion)?
 * Unknown data is never a conflict here — and never counts as a match either.
 */
export function conditionConflict(p, ctx) {
  const o = ctx.opts;
  if (o.season && p._smask && !(p._smask & ({ 春: 1, 夏: 2, 秋: 4, 冬: 8 })[o.season])) return 'season';
  if (o.occasion && p._formality !== null) {
    const rg = OCCASION_RANGE[o.occasion];
    if (p._formality < rg[0] - 1 || p._formality > rg[1] + 1) return 'occasion';
  }
  return null;
}

/**
 * Potential substitutes for an unmet feature: owned garments that satisfy it but do not take part now
 * only because of a setting the owner can change (archived / opted out / hidden category / outside the
 * capsule) AND that do not explicitly conflict with the selected season or occasion. Garments excluded
 * because of an explicit season mismatch are never substitutes.
 */
function potentialSubstitutes(fdef, ctx) {
  return ctx.all.filter((p) => p._excluded && !p._virtual && REACTIVATE[p._excluded] && CORE_CATS.includes(p.category)
    && fdef.test(p) === true && !conditionConflict(p, ctx))
    .map((p) => ({ id: p.id, reason: p._excluded, action: REACTIVATE[p._excluded] }));
}

export function styleCompletion(input) {
  const ctx = input.pools ? input : buildContext(input);
  const pool = participants(ctx);
  return STYLES.map((st) => {
    const c = completionFor(st, pool);
    for (const f of c.features) {
      f.substitutes = f.status === 'met' ? [] : potentialSubstitutes(st.core.find((x) => x.id === f.id), ctx).slice(0, 4);
    }
    return c;
  });
}

/* ------------------------------------------------------------------------- */
/* Delta counting                                                              */
/* ------------------------------------------------------------------------- */
function withVirtual(ctx, virtuals) {
  const pools = {};
  for (const k of Object.keys(ctx.pools)) pools[k] = ctx.pools[k].filter((p) => !p._virtual);
  for (const v of virtuals) if (!v._excluded && pools[v.category]) pools[v.category].push(v);
  for (const k of Object.keys(pools)) pools[k].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return Object.assign({}, ctx, { pools, fixed: {}, problems: [] });
}

/** Count valid / pending combos that use at least one of `virtuals` (or all combos when mustAny is null). */
export function countCombos(ctx, mustAny, keepExamples = 0, exStyle = -1) {
  const res = { valid: 0, pending: 0, byStyle: new Array(NS).fill(0), examples: [] };
  forEachCombo(ctx, (r) => {
    const e = evaluateCombo(r, ctx);
    if (e.status === 'valid') {
      res.valid += 1;
      // examples: overall best, or — when a style is targeted — only combos valid in that style
      if (keepExamples && (exStyle < 0 || e.styleStatus[exStyle] === 'valid')) {
        const ex = { sig: signatureOf(r), score: exStyle >= 0 ? e.total[exStyle] : e.score, style: STYLES[exStyle >= 0 ? exStyle : e.best].key, slots: slotsOf(r) };
        res.examples.push(ex);
        if (res.examples.length > keepExamples * 4) { res.examples.sort(byScore); res.examples.length = keepExamples; }
      }
    } else if (e.status === 'pending') res.pending += 1;
    for (let i = 0; i < NS; i += 1) if (e.styleStatus[i] === 'valid') res.byStyle[i] += 1;
  }, { mustAny });
  if (keepExamples) { res.examples.sort(byScore); res.examples.length = Math.min(res.examples.length, keepExamples); res.examples.forEach((x) => { x.score = Math.round(x.score * 10) / 10; }); }
  return res;
}
const byScore = (a, b) => b.score - a.score || (a.sig < b.sig ? -1 : 1);
function slotsOf(r) {
  return { top: r.top ? r.top.id : null, bottom: r.bottom ? r.bottom.id : null, onepiece: r.onepiece ? r.onepiece.id : null, shoes: r.shoes.id, outer: r.outer ? r.outer.id : null, accessories: [], templateId: r.onepiece ? TEMPLATE_KEYS.os : TEMPLATE_KEYS.tbs };
}

/* ------------------------------------------------------------------------- */
/* Candidates                                                                  */
/* ------------------------------------------------------------------------- */
export function libraryCandidate(spec, profileId = null) {
  return {
    id: `gap:${spec.key}`, profileId, category: spec.category, subcategory: spec.subcategory,
    primaryColor: { name: spec.color[0], hex: spec.color[1] }, secondaryColors: [],
    fit: spec.fit || null, pattern: spec.pattern || null, material: spec.material || '', formality: spec.formality || null,
    seasons: spec.seasons ? [...spec.seasons] : [], styleTags: [], status: 'active',
    analysis: { includeInOutfits: true, includeInTryOn: true, overridden: false }, name: spec.name, _gap: spec.key,
  };
}

/** Wishlist item → garment-like record for simulation (never written anywhere). */
export function wishToGarment(w) {
  return {
    id: `wish:${w.id}`, profileId: w.profileId, category: w.category, subcategory: w.subcategory || null,
    primaryColor: w.primaryColor || null, secondaryColors: w.secondaryColors || [], fit: w.fit || null,
    pattern: w.pattern || null, material: w.material || '', formality: w.formality || null, length: w.length || null,
    thickness: w.thickness || null, seasons: w.seasons || [], styleTags: w.styleTags || [], status: 'active',
    analysis: { includeInOutfits: true, includeInTryOn: true, overridden: false }, name: w.name || '', price: w.price ?? null, _wish: w.id, _gapKey: w.gapKey || null,
  };
}

const looseClass = (p) => `${p.category}|${p.subcategory || '?'}|${colorBucket(p._c)}`;

/* ------------------------------------------------------------------------- */
/* Gap analysis                                                                */
/* ------------------------------------------------------------------------- */
/**
 * opts: { style?: key (focus), limit=6 }
 * Focus mode ranks ONLY by the target style: target-style valid Δ, target-style extension Δ (outer /
 * accessory) and target core-feature improvement. Candidates that do not improve the target style are
 * never suggested for it. Without a focus, the whole wardrobe's improvement is used.
 * Returns { completion[], suggestions[], dataFixes[], noPurchaseNeeded, message, baseline }
 */
export function gapAnalysis(input, opts = {}) {
  const limit = opts.limit || 6;
  const focusKey = opts.style && STYLE_BY_KEY[opts.style] ? opts.style : null;
  const focus = focusKey ? [STYLE_BY_KEY[focusKey]] : STYLES;
  const si = focusKey ? STYLES.findIndex((x) => x.key === focusKey) : -1;
  const candidates = GAP_LIBRARY.map((sp) => libraryCandidate(sp));
  // reactivation clones of potential substitutes: same attributes, same eligibility rules (season etc.)
  const probe = buildContext(Object.assign({}, input, { options: Object.assign({}, input.options || {}, { includeIds: [] }) }));
  const subIds = new Set();
  for (const st of focus) for (const f of st.core) for (const x of potentialSubstitutes(f, probe)) subIds.add(x.id);
  const rawById = new Map((input.garments || []).map((g) => [g.id, g]));
  const clones = [...subIds].map((id) => Object.assign({}, rawById.get(id), { id: `re:${id}`, status: 'active', analysis: { includeInOutfits: true, includeInTryOn: true, overridden: true }, _allowHidden: true, _reactivate: id }));
  const ctxAll = buildContext(Object.assign({}, input, { extra: [...candidates, ...clones], options: Object.assign({}, input.options || {}, { includeIds: [] }) }));
  const baseCtx = withVirtual(ctxAll, []);
  const completion = styleCompletion(baseCtx);
  const baseline = countCombos(baseCtx, null);
  const owned = participants(baseCtx);
  const ownedLoose = new Map();
  for (const p of owned) { const k = looseClass(p); if (!ownedLoose.has(k)) ownedLoose.set(k, []); ownedLoose.get(k).push(p.id); }
  const virtAll = ctxAll.all.filter((p) => p._virtual);
  const cloneOf = new Map(virtAll.filter((p) => p._reactivate).map((p) => [p._reactivate, p]));

  // 1) Use what you own first. A potential substitute "covers" a feature only after re-evaluation:
  //    it must still be eligible under the current conditions and actually work with the wardrobe.
  const dataFixes = [];
  const coveredBySubstitute = new Set();
  const subEval = new Map();
  const evalSub = (id) => {
    if (subEval.has(id)) return subEval.get(id);
    const c = cloneOf.get(id);
    let r = { usable: false, delta: 0, ext: 0 };
    if (c && !c._excluded) {
      const d = countCombos(withVirtual(ctxAll, [c]), new Set([c.id]));
      const delta = si >= 0 ? d.byStyle[si] : d.valid;
      const ext = c.category === 'outer' ? extensionCountFor(baseCtx, c, si) : 0;
      r = { usable: delta > 0 || ext > 0, delta, ext };
    }
    subEval.set(id, r);
    return r;
  };
  for (const st of focus) {
    const c = completion.find((x) => x.key === st.key);
    for (const f of c.features) {
      if (f.status === 'met') continue;
      const usable = f.substitutes.map((x) => ({ ...x, ...evalSub(x.id) })).filter((x) => x.usable);
      if (usable.length) {
        coveredBySubstitute.add(`${st.key}:${f.id}`);
        dataFixes.push({ type: 'substitute', style: st.key, styleLabel: st.label, feature: f.label, ids: usable.map((x) => x.id), reasons: usable.map((x) => x.reason), actions: usable.map((x) => x.action), deltaIfEnabled: usable.map((x) => x.delta), extIfEnabled: usable.map((x) => x.ext) });
      }
      if (f.status === 'unknown' && f.unknownIds.length) {
        // missing data is a prompt to fill it in — never assumed to satisfy the feature
        dataFixes.push({ type: 'fill', style: st.key, styleLabel: st.label, feature: f.label, ids: f.unknownIds.slice(0, 4) });
      }
    }
  }

  // 2) Generic candidates, each simulated for real.
  const suggestions = [];
  const virt = virtAll.filter((p) => p._gap);
  let vi = 0;
  for (const v of virt) {
    vi += 1;
    if (opts.onProgress) opts.onProgress(vi, virt.length);
    if (v._excluded) continue; // same eligibility as a real garment (hidden category, season…)
    if ((ownedLoose.get(looseClass(v)) || []).length) continue; // you already own an equivalent piece
    const hits = [];
    for (const st of focus) {
      const c = completion.find((x) => x.key === st.key);
      for (const f of st.core) {
        const fs = c.features.find((x) => x.id === f.id);
        if (fs.status === 'met' || coveredBySubstitute.has(`${st.key}:${f.id}`)) continue;
        if (f.test(v) === true) hits.push({ style: st.key, feature: f.label });
      }
    }
    const d = countCombos(withVirtual(ctxAll, [v]), new Set([v.id]), 3, si);
    const isExt = v.category === 'outer' || v.category === 'accessory';
    const ext = isExt ? extensionCountFor(baseCtx, v, si) : 0;
    const gains = [];
    let gainPts = 0;
    for (const st of focus) {
      const before = completion.find((x) => x.key === st.key).completion;
      const after = completionFor(st, [...owned, v]).completion;
      const i = STYLES.indexOf(st);
      if (after > before || d.byStyle[i] > 0) gains.push({ key: st.key, label: st.label, before, after, deltaValid: d.byStyle[i] });
      gainPts += after - before;
    }
    // features already covered by a usable substitute do not count as improvement from buying
    const coveredOnly = hits.length === 0 && gainPts > 0;
    let improvement; let deltaTarget = null;
    if (si >= 0) {
      deltaTarget = d.byStyle[si];
      const featureGain = coveredOnly ? 0 : gainPts;
      if (deltaTarget <= 0 && featureGain <= 0) continue; // does not improve the target style
      improvement = deltaTarget + ext * 0.25 + featureGain * 2;
    } else {
      if (d.valid <= 0 && ext <= 0 && gainPts <= 0) continue;
      if (!hits.length && d.valid < 3) continue;
      improvement = d.valid + ext * 0.25 + (coveredOnly ? 0 : gainPts) * 2;
    }
    suggestions.push({
      key: v._gap, id: v.id, name: v.name, category: v.category, subcategory: v.subcategory, color: v.primaryColor,
      assumptions: { fit: v.fit, seasons: v.seasons, formality: v.formality, material: v.material, pattern: v.pattern },
      target: focusKey, deltaTarget, deltaValid: d.valid, deltaPending: d.pending, deltaExtension: ext,
      styleGains: gains.sort((a, b) => (b.after - b.before) - (a.after - a.before) || b.deltaValid - a.deltaValid),
      features: hits, examples: d.examples, similarExisting: owned.filter((p) => p.category === v.category && p.subcategory === v.subcategory).map((p) => p.id).slice(0, 4),
      improvement,
      reason: hits.length ? `補上：${[...new Set(hits.map((h) => h.feature))].slice(0, 2).join('；')}`
        : si >= 0 ? `可新增 ${deltaTarget} 套「${focus[0].label}」有效穿搭` : `可與現有單品新增 ${d.valid} 套有效穿搭`,
    });
  }
  suggestions.sort((a, b) => b.improvement - a.improvement || (a.key < b.key ? -1 : 1));
  const seenSub = new Set(); const final = [];
  for (const sg of suggestions) { const k = `${sg.category}|${sg.subcategory}`; if (seenSub.has(k)) continue; seenSub.add(k); final.push(sg); if (final.length >= limit) break; }

  // 3) One consistent verdict: noPurchaseNeeded ⇔ no suggestions.
  const focusDone = focus.every((st) => {
    const c = completion.find((x) => x.key === st.key);
    return c.features.every((f) => f.status === 'met') && baseline.byStyle[STYLES.indexOf(st)] >= SUFFICIENT_STYLE_OUTFITS;
  });
  const noPurchaseNeeded = focusDone || final.length === 0;
  const subs = dataFixes.filter((x) => x.type === 'substitute');
  let message = null;
  if (focusDone) message = focusKey ? `「${focus[0].label}」的核心特徵都已具備，且已有 ${baseline.byStyle[si]} 套有效穿搭。目前不需要額外購買。` : '各風格核心特徵都已具備。目前不需要額外購買。';
  else if (!final.length) {
    message = subs.length ? '目前不需要額外購買：可以先啟用或加入現有的單品。'
      : focusKey ? `沒有任何通用單品能在目前條件下改善「${focus[0].label}」。目前不需要額外購買。`
        : '沒有任何通用單品能明顯改善目前的組合。目前不需要額外購買。';
  }
  return {
    ruleVersion: RULE_VERSION, target: focusKey, completion,
    baseline: { valid: baseline.valid, pending: baseline.pending, byStyle: Object.fromEntries(STYLES.map((st, i) => [st.key, baseline.byStyle[i]])) },
    suggestions: noPurchaseNeeded ? [] : final, dataFixes, noPurchaseNeeded, message,
  };
}

/* ------------------------------------------------------------------------- */
/* Purchase simulation                                                         */
/* ------------------------------------------------------------------------- */
/**
 * Remove candidates that refer to the same purchase: identical ids, or a gap-library spec that is
 * already in the wishlist (the wishlist record — with the user's own price/details — wins).
 * Two different wishlist records are two purchases, even when they look alike.
 */
export function dedupeCandidates(candidates) {
  const byId = new Map(); const merged = [];
  for (const c of candidates) { if (byId.has(c.id)) merged.push({ id: c.id, into: c.id, reason: 'same-item' }); else byId.set(c.id, c); }
  const list = [...byId.values()];
  const wishGap = new Map(list.filter((c) => c._wish && c._gapKey).map((c) => [c._gapKey, c.id]));
  const out = [];
  for (const c of list) {
    if (c._gap && wishGap.has(c._gap)) { merged.push({ id: c.id, into: wishGap.get(c._gap), reason: 'in-wishlist' }); continue; }
    out.push(c);
  }
  return { list: out, merged };
}

/**
 * candidates: garment-like records (wishToGarment / libraryCandidate). Never written to storage.
 * Candidates follow the same eligibility rules as real garments; in a capsule scope they are assumed
 * to be added to that capsule (reported in `assumptions`).
 * Returns { before, after, delta, byStyle[], perCandidate[], examples[], warnings[], price{}, merged[], assumptions{} }
 */
export function simulatePurchase(input, candidatesIn) {
  const { list: candidates, merged } = dedupeCandidates(candidatesIn || []);
  const ctxAll = buildContext(Object.assign({}, input, { extra: candidates, options: Object.assign({}, input.options || {}, { includeIds: [] }) }));
  const baseCtx = withVirtual(ctxAll, []);
  const virt = ctxAll.all.filter((p) => p._virtual);
  const usable = virt.filter((v) => !v._excluded);
  const before = countCombos(baseCtx, null);
  const joint = countCombos(withVirtual(ctxAll, usable), new Set(usable.map((v) => v.id)), 4);
  const perCandidate = virt.map((v) => {
    if (v._excluded) return { id: v.id, excluded: v._excluded, deltaValid: 0 };
    const d = countCombos(withVirtual(ctxAll, [v]), new Set([v.id]));
    return { id: v.id, deltaValid: d.valid, deltaPending: d.pending };
  });
  const owned = participants(baseCtx);
  const warnings = [];
  const ownedAll = Object.values(baseCtx.pools).flat();
  for (const v of usable) {
    const sim = ownedAll.filter((p) => looseClass(p) === looseClass(v));
    if (sim.length) warnings.push({ id: v.id, type: 'similar-owned', ids: sim.map((p) => p.id).slice(0, 4) });
  }
  for (let i = 0; i < usable.length; i += 1) for (let j = i + 1; j < usable.length; j += 1) if (looseClass(usable[i]) === looseClass(usable[j])) warnings.push({ id: usable[i].id, type: 'similar-candidate', ids: [usable[j].id] });
  const completionBefore = STYLES.map((st) => completionFor(st, owned).completion);
  const completionAfter = STYLES.map((st) => completionFor(st, [...owned, ...usable]).completion);
  const prices = candidates.map((c) => (typeof c.price === 'number' && Number.isFinite(c.price) && c.price >= 0 ? c.price : null));
  const known = prices.filter((x) => x !== null);
  const total = known.reduce((a, b) => a + b, 0);
  const unknownPrice = prices.length - known.length;
  let costPerNew = null; let costNote = null;
  if (joint.valid <= 0) costNote = '不會新增有效穿搭，無法計算每套成本';
  else if (unknownPrice > 0) costNote = `有 ${unknownPrice} 件未填價格，無法計算每套成本`;
  else costPerNew = Math.round((total / joint.valid) * 10) / 10;
  const capId = input.options && input.options.capsuleId && input.options.capsuleId !== 'all' ? input.options.capsuleId : null;
  return {
    ruleVersion: RULE_VERSION,
    candidateCount: candidates.length, merged,
    assumptions: { addedToCapsule: capId },
    before: { valid: before.valid, pending: before.pending },
    after: { valid: before.valid + joint.valid, pending: before.pending + joint.pending },
    delta: joint.valid, deltaPending: joint.pending,
    sumOfIndividual: perCandidate.reduce((a, b) => a + (b.deltaValid || 0), 0),
    byStyle: STYLES.map((st, i) => ({ key: st.key, label: st.label, before: before.byStyle[i], after: before.byStyle[i] + joint.byStyle[i], delta: joint.byStyle[i], completionBefore: completionBefore[i], completionAfter: completionAfter[i] })),
    perCandidate, examples: joint.examples, warnings,
    price: { total, knownCount: known.length, unknownPrice, costPerNew, note: costNote },
  };
}
