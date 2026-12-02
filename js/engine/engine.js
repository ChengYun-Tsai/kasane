// KASANE. engine — combination counting, scoring, recommendations (pure JS; no DOM, no IndexedDB)
// Inputs are plain garment / capsule records (as stored by models.js). Output is plain data.
// Deterministic: pools are sorted by id, ties break by signature, no randomness anywhere.

import { colorFeatures, colorHarmony, colorBucket } from './color.js';
import {
  RULE_VERSION, WEIGHTS, THRESHOLD, STYLE_FIT_MIN, MIN_COVERAGE, ITEM_STYLE_COVERAGE,
  FORMALITY_LEVEL, IMPLIED_FORMALITY, IMPLIED_FIT, IMPLIED_LENGTH, OCCASION_RANGE,
  STYLES, STYLE_BY_KEY, ITEM_FACTORS, TAG_BONUS, TAG_COVERAGE, EXCLUSION_FACTOR,
  SIGNATURE_MIN, NO_SIGNATURE_PENALTY, CLASH_BELOW, CLASH_FACTOR, STYLE_FLOOR, STYLE_SPAN,
} from './rules.js';

export const ENGINE_VERSION = '4.1.0';
export { RULE_VERSION };

const SEASON_BIT = { 春: 1, 夏: 2, 秋: 4, 冬: 8 };
const BASE_CATS = ['top', 'bottom', 'onepiece', 'shoes'];
const POOL_CATS = ['top', 'bottom', 'onepiece', 'shoes', 'outer', 'accessory'];
export const TEMPLATE_KEYS = { tbs: 'top-bottom-shoes', os: 'onepiece-shoes' };
const ROLE_W = { tbs: { top: 0.35, bottom: 0.35, shoes: 0.3 }, os: { onepiece: 0.65, shoes: 0.35 }, outer: 0.2 };
const VOL = { 修身: 0, 合身: 1, 寬鬆: 2, Oversized: 3 };
const LONG_LEN = new Set(['及踝', '中長', '長版']);
const NS = STYLES.length;

export const EXCLUDE_REASON_LABEL = {
  archived: '已封存',
  optout: '已設定不參與穿搭分析',
  hidden: '類別已隱藏',
  category: '貼身衣物／居家服不參與穿搭',
  scope: '不在目前範圍（膠囊）內',
  season: '季節與篩選條件明確不符',
  locked: '已指定其他同類單品',
};

/* ------------------------------------------------------------------------- */
/* Per-garment preparation                                                     */
/* ------------------------------------------------------------------------- */
export function materialScore(map, material) { // exported (unchanged) for the per-garment style estimate
  if (!material) return null;
  let best = null;
  for (const k of Object.keys(map)) if (material.includes(k)) best = best === null ? map[k] : Math.max(best, map[k]);
  return best === null ? 0.5 : best; // a material we have no rule for is neutral evidence
}

export function colorAffinity(st, c) { // exported (unchanged) for the per-garment style estimate
  if (!c) return null;
  if (c.kind === 'chromatic') {
    if (st.colors.blueBonus && c.h >= 190 && c.h <= 245) return 1;
    return c.low ? st.colors.chromaticLow : st.colors.chromaticHigh;
  }
  return st.colors[c.kind] ?? 0.5;
}

/** Style affinity of one garment: {score 0..1, cov 0..1, excluded: label|null, tag: bool} */
export function itemAffinity(p, st) {
  let sum = 0; let w = 0;
  const add = (wt, v) => { if (v !== null && v !== undefined) { sum += wt * v; w += wt; } };
  const subMap = st.subs[p.category];
  const sub = p.subcategory && p.subcategory !== 'other' && subMap && subMap[p.subcategory] !== undefined ? subMap[p.subcategory] : null;
  add(ITEM_FACTORS.sub, sub);
  add(ITEM_FACTORS.color, colorAffinity(st, p._c));
  if (p.category !== 'shoes' && p.category !== 'accessory') add(ITEM_FACTORS.fit, p._fit ? st.fits[p._fit] ?? 0.5 : null);
  add(ITEM_FACTORS.material, materialScore(st.materials, p.material));
  add(ITEM_FACTORS.pattern, p.pattern ? st.patterns[p.pattern] ?? 0.5 : null);
  add(ITEM_FACTORS.formality, p._formality !== null ? st.formality[p._formality] : null);
  const tag = Array.isArray(p.styleTags) && p.styleTags.includes(st.label);
  let score = w > 0 ? sum / w : (tag ? 0.85 : 0);
  let cov = w;
  if (tag) { score = Math.min(1, score + TAG_BONUS); cov += TAG_COVERAGE; }
  let excluded = null;
  for (const ex of st.exclude) { if (ex.test(p)) { excluded = ex.label; break; } }
  if (excluded) score *= EXCLUSION_FACTOR;
  return { score, cov: Math.min(1, cov), excluded, tag, signature: !excluded && ((sub !== null && sub >= SIGNATURE_MIN) || tag) };
}

/** Derive engine features. Never mutates the input record. */
export function prepareGarment(g) {
  const p = Object.assign({}, g);
  p._c = colorFeatures(g.primaryColor);
  p._fitImplied = !g.fit && !!(IMPLIED_FIT[g.category] && IMPLIED_FIT[g.category][g.subcategory]);
  p._fit = g.fit || (p._fitImplied ? IMPLIED_FIT[g.category][g.subcategory] : null);
  p._length = g.length || (IMPLIED_LENGTH[g.category] && IMPLIED_LENGTH[g.category][g.subcategory]) || null;
  const explicitF = g.formality && FORMALITY_LEVEL[g.formality] !== undefined ? FORMALITY_LEVEL[g.formality] : null;
  const impliedF = IMPLIED_FORMALITY[g.category] && IMPLIED_FORMALITY[g.category][g.subcategory] !== undefined ? IMPLIED_FORMALITY[g.category][g.subcategory] : null;
  p._formality = explicitF !== null ? explicitF : impliedF;
  p._formalityImplied = explicitF === null && impliedF !== null;
  const seasons = Array.isArray(g.seasons) ? g.seasons.filter((s) => SEASON_BIT[s]) : [];
  p._smask = seasons.reduce((m, s) => m | SEASON_BIT[s], 0); // 0 = unknown
  p._busy = !!(g.primaryColor && g.primaryColor.multi) || !!(g.pattern && g.pattern !== '素色');
  p._aff = STYLES.map((st) => itemAffinity(p, st));
  p._sim = similarityClass(p);
  return p;
}

/** Garments in the same class are "similar" (folded in recommendations and gap dedupe). */
export function similarityClass(p) {
  const c = p._c || colorFeatures(p.primaryColor);
  return `${p.category}|${p.subcategory || '?'}|${colorBucket(c)}|${p.fit || '?'}|${p.pattern || '?'}`;
}

/** Fields whose absence keeps a garment's outfits "pending" (待確認). */
export function missingFields(p) {
  const out = [];
  if (!p.subcategory || p.subcategory === 'other') { if (p._aff.every((a) => a.cov < ITEM_STYLE_COVERAGE)) out.push('subcategory'); }
  if (['top', 'bottom', 'onepiece'].includes(p.category) && !p._fit) out.push('fit');
  if (!p._smask) out.push('seasons');
  if (p._formality === null) out.push('formality');
  if (p._aff.every((a) => a.cov < ITEM_STYLE_COVERAGE) && !out.includes('subcategory')) out.push('style');
  return out;
}
export const FIELD_LABEL = { subcategory: '子類別', fit: '版型', seasons: '季節', formality: '正式程度', style: '材質／圖案／風格標籤' };

/* ------------------------------------------------------------------------- */
/* Context: eligibility, scope, filters                                        */
/* ------------------------------------------------------------------------- */
/**
 * input: { garments, capsules?, hiddenCategories?, extra?, options? }
 * options: { profileId?, capsuleId?, season?, occasion?, style?, includeIds?[] }
 */
export function buildContext(input) {
  const o = Object.assign({ profileId: null, capsuleId: null, season: null, occasion: null, style: null, includeIds: [] }, input.options || {});
  if (o.style && !STYLE_BY_KEY[o.style]) throw new Error(`unknown style ${o.style}`);
  if (o.season && !SEASON_BIT[o.season]) throw new Error(`unknown season ${o.season}`);
  if (o.occasion && !OCCASION_RANGE[o.occasion]) throw new Error(`unknown occasion ${o.occasion}`);
  const hidden = new Set(input.hiddenCategories || []);
  let scope = null;
  if (o.capsuleId) {
    const cap = (input.capsules || []).find((c) => c.id === o.capsuleId);
    if (!cap) throw new Error('capsule-missing');
    scope = new Set(cap.garmentIds);
  }
  const pools = Object.fromEntries(POOL_CATS.map((k) => [k, []]));
  const excluded = [];
  const all = [];
  const byId = new Map();
  const add = (g, virtual) => {
    const p = prepareGarment(g);
    p._virtual = !!virtual;
    p._ix = all.length;
    all.push(p);
    byId.set(p.id, p);
    // Virtual candidates (purchase simulation / gap library / reactivation checks) follow the SAME
    // eligibility rules as real garments. The only assumption: a candidate is added to the current
    // capsule scope (reported by the caller). A reactivation clone may set _allowHidden (the user
    // would show that category again) — it is still checked for category, season and everything else.
    let reason = null;
    if (g.status && g.status !== 'active') reason = 'archived';
    else if (g.category === 'intimate' || g.category === 'lounge' || !POOL_CATS.includes(g.category)) reason = 'category';
    else if (hidden.has(g.category) && !(virtual && g._allowHidden)) reason = 'hidden';
    else if (g.analysis && g.analysis.includeInOutfits === false) reason = 'optout';
    else if (!virtual && scope && !scope.has(g.id)) reason = 'scope';
    if (!reason && o.season && p._smask && !(p._smask & SEASON_BIT[o.season])) reason = 'season';
    if (reason) { excluded.push({ id: g.id, category: g.category, reason }); p._excluded = reason; return; }
    if (pools[g.category]) pools[g.category].push(p);
  };
  for (const g of input.garments || []) { if (o.profileId && g.profileId !== o.profileId) continue; add(g, false); } // defence in depth: never mix profiles
  for (const g of input.extra || []) add(g, true);
  for (const k of POOL_CATS) pools[k].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  // Specified / locked items narrow their category to that item.
  const include = [...new Set(o.includeIds || [])];
  const fixed = {}; const problems = [];
  for (const id of include) {
    const p = byId.get(id);
    if (!p) { problems.push({ id, reason: 'missing' }); continue; }
    if (p._excluded) { problems.push({ id, reason: p._excluded }); continue; }
    if (p.category === 'accessory') { (fixed.accessory = fixed.accessory || []).push(p); continue; }
    if (fixed[p.category]) { problems.push({ id, reason: 'duplicate-category', category: p.category }); continue; }
    fixed[p.category] = p;
  }
  if ((fixed.top || fixed.bottom) && fixed.onepiece) problems.push({ reason: 'template-conflict' });
  return { opts: o, pools, excluded, all, byId, fixed, problems, styleIdx: o.style ? STYLES.findIndex((s) => s.key === o.style) : -1 };
}

/* ------------------------------------------------------------------------- */
/* Dimension scoring                                                           */
/* ------------------------------------------------------------------------- */
function fitDim(r, explain) {
  const reasons = []; const cautions = [];
  let score;
  if (r.onepiece) {
    if (!r.onepiece._fit) return null;
    score = 86;
    if (explain) reasons.push('連身單品本身即完整輪廓');
  } else {
    const t = r.top._fit; const b = r.bottom._fit;
    if (!t || !b) return null;
    const vt = VOL[t]; const vb = VOL[b];
    if (vt <= 1 && vb >= 2) { score = 92; if (explain) reasons.push('上身合身、下身寬鬆，比例俐落'); }
    else if (vt >= 2 && vb <= 1) { score = 90; if (explain) reasons.push('寬鬆上衣配合身下身，上鬆下緊'); }
    else if (vt <= 1 && vb <= 1) { score = 82; if (explain) reasons.push('整體合身，線條俐落'); }
    else if (vt + vb >= 6) { score = 66; if (explain) cautions.push('上下皆 Oversized，份量偏重，可紮衣或捲袖平衡'); }
    else { score = 78; if (explain) reasons.push('上下皆寬鬆，放鬆舒適的輪廓'); }
    const topShort = r.top.subcategory === 'croptop' || r.top._length === '短版';
    const topLong = r.top._length === '長版';
    const botLong = LONG_LEN.has(r.bottom._length);
    if (topShort && botLong) { score += 5; if (explain) reasons.push('短版上衣配長下身，拉長下身比例'); }
    if (topLong && botLong && vb >= 2) { score -= 6; if (explain) cautions.push('長版上衣配寬長下身，建議前紮或紮衣'); }
    const sub = r.bottom.subcategory;
    if (sub === 'miniskirt' && vt >= 2) { score += 2; if (explain) reasons.push('寬鬆上衣配短裙，比例輕盈'); }
    if ((sub === 'longskirt' || sub === 'midiskirt' || sub === 'pleated') && vt === 3) { score -= 4; if (explain) cautions.push('Oversized 上衣配長裙，可紮衣露出腰線'); }
  }
  if (r.outer && r.outer._fit) {
    const vo = VOL[r.outer._fit]; const inner = r.top ? r.top._fit : r.onepiece._fit;
    if (inner) {
      const vi = VOL[inner];
      if (vo < vi && vi >= 2) { score -= 18; if (explain) cautions.push('外套比內搭合身，層次可能卡住'); }
      else if (vo >= vi) { score += 2; if (explain) reasons.push('外套份量足以覆蓋內搭，層次自然'); }
    }
  }
  return { score: Math.max(0, Math.min(100, score)), reasons, cautions };
}

function seasonDim(items, ctx, explain) {
  let and = 15; let anyKnown = false; let allKnown = true;
  for (const p of items) { if (p._smask) { anyKnown = true; and &= p._smask; } else allKnown = false; }
  if (anyKnown && and === 0) return { hard: 'season', cautions: ['單品的季節明確不重疊'] };
  if (!allKnown) return null;
  let score = 100; const reasons = []; const cautions = [];
  const th = items.map((p) => p.thickness).filter(Boolean);
  if (th.includes('厚') && th.includes('輕薄')) { score -= 15; if (explain) cautions.push('厚薄差異大，注意體感溫度'); }
  if (explain) {
    const names = Object.keys(SEASON_BIT).filter((s) => and & SEASON_BIT[s]);
    reasons.push(ctx.opts.season ? `${ctx.opts.season}季皆適穿` : `共同適穿季節：${names.join('、')}`);
  }
  return { score, reasons, cautions };
}

function occasionDim(items, ctx, explain) {
  let min = 9; let max = -1; let allKnown = true;
  for (const p of items) { if (p._formality === null) { allKnown = false; continue; } if (p._formality < min) min = p._formality; if (p._formality > max) max = p._formality; }
  if (max >= 0 && max - min >= 3) return { hard: 'occasion', cautions: ['正式程度落差過大（例如居家或運動單品配正式單品）'] };
  const range = ctx.opts.occasion ? OCCASION_RANGE[ctx.opts.occasion] : null;
  if (range && max >= 0) {
    for (const p of items) {
      if (p._formality === null) continue;
      const d = p._formality < range[0] ? range[0] - p._formality : p._formality > range[1] ? p._formality - range[1] : 0;
      if (d >= 2) return { hard: 'occasion', cautions: [`含不適合「${ctx.opts.occasion}」的單品`] };
    }
  }
  if (!allKnown) return null;
  const spread = max - min;
  let score = spread === 0 ? 100 : spread === 1 ? 92 : 72;
  const reasons = []; const cautions = [];
  if (explain) { if (spread <= 1) reasons.push('單品正式程度一致'); else cautions.push('正式程度有落差，屬於混搭'); }
  if (range) {
    let out = 0;
    for (const p of items) if (p._formality < range[0] || p._formality > range[1]) out += 1;
    score -= out * 25;
    if (explain) { if (out) cautions.push(`有 ${out} 件單品不太符合「${ctx.opts.occasion}」`); else reasons.push(`適合「${ctx.opts.occasion}」`); }
  }
  return { score: Math.max(0, score), reasons, cautions };
}

function styleScore(items, roleW, si) {
  let sum = 0; let wsum = 0; let known = true; let sig = false; let min = 1;
  for (const [p, w] of items) {
    const a = p._aff[si];
    if (a.cov < ITEM_STYLE_COVERAGE) known = false;
    sum += a.score * w; wsum += w;
    if (a.signature) sig = true;
    if (a.score < min) min = a.score;
  }
  if (!known) return null;
  let s = Math.max(0, Math.min(1, (sum / wsum - STYLE_FLOOR) / STYLE_SPAN)) * 100;
  if (!sig) s -= NO_SIGNATURE_PENALTY;
  if (min < CLASH_BELOW) s -= (CLASH_BELOW - min) * CLASH_FACTOR;
  const plain = items.map((x) => x[0]);
  for (const rule of STYLES[si].comboRules) if (rule.test(plain)) s += rule.delta;
  return Math.max(0, Math.min(100, s));
}

const HARD_ST = Object.freeze(new Array(NS).fill('rejected'));
const NULLS = Object.freeze(new Array(NS).fill(null));
const ZEROS = Object.freeze(new Array(NS).fill(0));
function hardResult(kind, cautions) {
  return { hard: kind, status: 'rejected', cautions, styleStatus: HARD_ST, styleScore: NULLS, total: ZEROS, coverage: ZEROS, best: 0, score: 0, dims: null };
}

/**
 * Evaluate one combination for all styles. r = {top,bottom,shoes} | {onepiece,shoes}, optional outer.
 * Returns compact numeric result; use explainCombo() for wording.
 */
export function evaluateCombo(r, ctx, explain = false) {
  const items = r.onepiece ? [r.onepiece, r.shoes] : [r.top, r.bottom, r.shoes];
  if (r.outer) items.push(r.outer);
  const season = seasonDim(items, ctx, explain);
  if (season && season.hard) return hardResult('season', season.cautions);
  const occ = occasionDim(items, ctx, explain);
  if (occ && occ.hard) return hardResult('occasion', occ.cautions);
  const color = colorHarmony(items.map((p) => ({ color: p._c, pattern: p.pattern, multi: p.primaryColor && p.primaryColor.multi })));
  const fit = fitDim(r, explain);
  let otherSum = WEIGHTS.color * color.score; let otherW = WEIGHTS.color;
  if (fit) { otherSum += WEIGHTS.fit * fit.score; otherW += WEIGHTS.fit; }
  if (season) { otherSum += WEIGHTS.season * season.score; otherW += WEIGHTS.season; }
  if (occ) { otherSum += WEIGHTS.occasion * occ.score; otherW += WEIGHTS.occasion; }
  const rw = r.onepiece ? ROLE_W.os : ROLE_W.tbs;
  const weighted = r.onepiece ? [[r.onepiece, rw.onepiece], [r.shoes, rw.shoes]] : [[r.top, rw.top], [r.bottom, rw.bottom], [r.shoes, rw.shoes]];
  if (r.outer) weighted.push([r.outer, ROLE_W.outer]);
  const needSeason = !!ctx.opts.season && !season;
  const needOcc = !!ctx.opts.occasion && !occ;
  const st = new Array(NS); const sc = new Array(NS); const tot = new Array(NS); const cov = new Array(NS);
  let best = -1; let bestTotal = -1; let anyValid = false; let anyPending = false;
  const only = ctx.styleIdx;
  for (let i = 0; i < NS; i += 1) {
    if (only >= 0 && i !== only) { st[i] = 'skip'; continue; }
    const s = styleScore(weighted, rw, i);
    sc[i] = s;
    let total; let coverage;
    if (s === null) { total = otherSum / otherW; coverage = otherW; }
    else { total = (otherSum + WEIGHTS.style * s) / (otherW + WEIGHTS.style); coverage = otherW + WEIGHTS.style; }
    tot[i] = total; cov[i] = coverage;
    let status;
    const sufficient = s !== null && coverage >= MIN_COVERAGE && !needSeason && !needOcc;
    if (sufficient) status = total >= THRESHOLD && s >= STYLE_FIT_MIN ? 'valid' : 'rejected';
    else status = total >= THRESHOLD && (s === null || s >= STYLE_FIT_MIN) ? 'pending' : 'rejected';
    st[i] = status;
    if (status === 'valid') anyValid = true; else if (status === 'pending') anyPending = true;
    const rank = (status === 'valid' ? 2000 : status === 'pending' ? 1000 : 0) + total;
    if (rank > bestTotal) { bestTotal = rank; best = i; }
  }
  const status = anyValid ? 'valid' : anyPending ? 'pending' : 'rejected';
  const out = { status, styleStatus: st, styleScore: sc, total: tot, coverage: cov, best, score: tot[best], dims: { color: color.score, fit: fit ? fit.score : null, season: season ? season.score : null, occasion: occ ? occ.score : null } };
  if (explain) out.explain = { color, fit, season, occ };
  return out;
}

/* ------------------------------------------------------------------------- */
/* Enumeration                                                                 */
/* ------------------------------------------------------------------------- */
function poolsFor(ctx) {
  const P = ctx.pools; const f = ctx.fixed;
  const pick = (k) => (f[k] ? [f[k]] : P[k]);
  let tops = pick('top'); let bottoms = pick('bottom'); let ones = pick('onepiece');
  if (f.top || f.bottom) ones = [];
  if (f.onepiece) { tops = []; bottoms = []; }
  return { tops, bottoms, ones, shoes: pick('shoes'), outer: f.outer || null };
}

export function signatureOf(r) {
  const ids = r.onepiece ? [r.onepiece.id, r.shoes.id] : [r.top.id, r.bottom.id, r.shoes.id];
  if (r.outer) ids.push(r.outer.id);
  if (r.accessories) for (const a of r.accessories) ids.push(a.id);
  return `${r.onepiece ? TEMPLATE_KEYS.os : TEMPLATE_KEYS.tbs}|${ids.sort().join(',')}`;
}

/**
 * Visit every base combination. visit(r) receives a reused object — copy what you keep.
 * opts.mustAny: Set of garment ids — only combos containing at least one of them are visited.
 * opts.onProgress(done,total) is called about every 2000 combos.
 */
export function forEachCombo(ctx, visit, opts = {}) {
  if (ctx.problems.length) return 0; // contradictory or unavailable specified items → no combos
  const { tops, bottoms, ones, shoes, outer } = poolsFor(ctx);
  const must = opts.mustAny || null;
  const total = tops.length * bottoms.length * shoes.length + ones.length * shoes.length;
  const prog = opts.onProgress || null;
  let done = 0;
  const r = { top: null, bottom: null, onepiece: null, shoes: null, outer };
  const outerHit = outer && must && must.has(outer.id);
  for (const t of tops) {
    const tHit = must ? must.has(t.id) || outerHit : true;
    for (const b of bottoms) {
      const bHit = tHit || (must ? must.has(b.id) : true);
      for (const s of shoes) {
        done += 1;
        if (prog && done % 2000 === 0) prog(done, total);
        if (!bHit && !must.has(s.id)) continue;
        r.top = t; r.bottom = b; r.onepiece = null; r.shoes = s;
        visit(r);
      }
    }
  }
  for (const op of ones) {
    const oHit = must ? must.has(op.id) || outerHit : true;
    for (const s of shoes) {
      done += 1;
      if (prog && done % 2000 === 0) prog(done, total);
      if (!oHit && !must.has(s.id)) continue;
      r.top = null; r.bottom = null; r.onepiece = op; r.shoes = s;
      visit(r);
    }
  }
  if (prog) prog(total, total);
  return total;
}

/* ------------------------------------------------------------------------- */
/* Extensions (outer / accessories) — counted separately, never in base counts */
/* ------------------------------------------------------------------------- */
function pairColor(a, b) {
  return colorHarmony([{ color: a._c, pattern: a.pattern, multi: a.primaryColor && a.primaryColor.multi }, { color: b._c, pattern: b.pattern, multi: b.primaryColor && b.primaryColor.multi }]).score;
}
function extCompatible(x, items, pairCache, minColor, ctx) {
  let and = x._smask || 15;
  let min = x._formality === null ? 9 : x._formality; let max = x._formality === null ? -1 : x._formality;
  for (const p of items) {
    if (p._smask) { and &= p._smask; if (!and) return false; }
    if (p._formality !== null) { if (p._formality < min) min = p._formality; if (p._formality > max) max = p._formality; }
    let pc = pairCache.get(x.id + p.id);
    if (pc === undefined) { pc = pairColor(x, p); pairCache.set(x.id + p.id, pc); }
    if (pc < minColor) return false;
    if (x._busy && p._busy) return false;
  }
  if (max >= 0 && min < 9 && max - min >= 3) return false;
  if (ctx.opts.occasion && x._formality !== null) {
    const rg = OCCASION_RANGE[ctx.opts.occasion];
    if (x._formality < rg[0] - 1 || x._formality > rg[1] + 1) return false;
  }
  return true;
}
/**
 * Fast extension checker for counting: pairwise colour / season / pattern results are cached per
 * (extension item, base item) in a typed array; combo-level season and formality are checked once.
 */
function makeExtChecker(ctx, minColor) {
  const n = ctx.all.length;
  const cache = new Map(); // ext ix → Uint8Array(n): 0 = unknown, 1 = ok, 2 = not ok
  return function ok(x, items, comboMask, fmin, fmax) {
    if (x._smask && !(x._smask & comboMask)) return false;
    if (x._formality !== null && fmax >= 0) {
      if (Math.max(fmax, x._formality) - Math.min(fmin, x._formality) >= 3) return false;
    }
    if (ctx.opts.occasion && x._formality !== null) {
      const rg = OCCASION_RANGE[ctx.opts.occasion];
      if (x._formality < rg[0] - 1 || x._formality > rg[1] + 1) return false;
    }
    let row = cache.get(x._ix);
    if (!row) { row = new Uint8Array(n); cache.set(x._ix, row); }
    for (const p of items) {
      let v = row[p._ix];
      if (v === 0) {
        v = (x._smask && p._smask && !(x._smask & p._smask)) || (x._busy && p._busy) || pairColor(x, p) < minColor ? 2 : 1;
        row[p._ix] = v;
      }
      if (v === 2) return false;
    }
    return true;
  };
}
function comboStats(items) {
  let mask = 15; let fmin = 9; let fmax = -1;
  for (const p of items) {
    if (p._smask) mask &= p._smask;
    if (p._formality !== null) { if (p._formality < fmin) fmin = p._formality; if (p._formality > fmax) fmax = p._formality; }
  }
  return [mask, fmin, fmax];
}

function outerLayerOk(o, r) {
  const inner = r.top ? r.top._fit : r.onepiece._fit;
  if (!o._fit || !inner) return true;
  return !(VOL[o._fit] < VOL[inner] && VOL[inner] >= 2);
}

/** Extension count of one outer / accessory over the current valid base combos (optionally: valid in one style). Never in base counts. */
export function extensionCountFor(ctx, x, styleIdx = -1) {
  let n = 0;
  const c = Object.assign({}, ctx, { fixed: {}, problems: [] });
  if (x._ix === undefined || ctx.all[x._ix] !== x) return 0;
  const ok = makeExtChecker(ctx, x.category === 'outer' ? 70 : 65);
  forEachCombo(c, (r) => {
    const e = evaluateCombo(r, ctx);
    if ((styleIdx >= 0 ? e.styleStatus[styleIdx] : e.status) !== 'valid') return;
    const items = r.onepiece ? [r.onepiece, r.shoes] : [r.top, r.bottom, r.shoes];
    const [mask, fmin, fmax] = comboStats(items);
    if ((x.category !== 'outer' || outerLayerOk(x, r)) && ok(x, items, mask, fmin, fmax)) n += 1;
  });
  return n;
}

/* ------------------------------------------------------------------------- */
/* Analysis                                                                    */
/* ------------------------------------------------------------------------- */
/**
 * Full analysis of a scope. Returns plain data (no garment objects).
 * opts: { onProgress, withExtensions=true }
 */
export function analyze(input, opts = {}) {
  const t0 = nowMs();
  const ctx = buildContext(input);
  const P = ctx.pools;
  const perGarment = {};
  for (const k of BASE_CATS) for (const p of P[k]) perGarment[p.id] = { valid: 0, pending: 0 };
  for (const p of P.outer) perGarment[p.id] = { valid: 0, pending: 0, ext: 0 };
  for (const p of P.accessory) perGarment[p.id] = { valid: 0, pending: 0, ext: 0 };
  const byStyle = Object.fromEntries(STYLES.map((s) => [s.key, { valid: 0, pending: 0, best: [] }]));
  const counts = { theoretical: 0, valid: 0, pending: 0, rejected: 0, hardRejected: 0, incomplete: 0, validFolded: 0, extOuter: 0, extAccessory: 0, tbs: { theoretical: 0, valid: 0 }, os: { theoretical: 0, valid: 0 } };
  const folded = new Set();
  const pendingMissing = {};
  const withExt = opts.withExtensions !== false;
  const outerOk = makeExtChecker(ctx, 70);
  const accOk = makeExtChecker(ctx, 65);
  const extOuter = withExt ? P.outer.filter((o) => !ctx.fixed.outer || o === ctx.fixed.outer) : [];
  const accs = withExt ? P.accessory : [];

  counts.tbs.theoretical = P.top.length * P.bottom.length * P.shoes.length;
  counts.os.theoretical = P.onepiece.length * P.shoes.length;
  counts.theoretical = counts.tbs.theoretical + counts.os.theoretical;
  if (P.shoes.length === 0) counts.incomplete = P.top.length * P.bottom.length + P.onepiece.length;

  const unscoped = Object.assign({}, ctx, { fixed: {}, problems: [] }); // analysis counts the whole scope
  forEachCombo(unscoped, (r) => {
    const e = evaluateCombo(r, ctx);
    const tk = r.onepiece ? 'os' : 'tbs';
    const items = r.onepiece ? [r.onepiece, r.shoes] : [r.top, r.bottom, r.shoes];
    if (e.status === 'valid') {
      counts.valid += 1; counts[tk].valid += 1;
      for (const p of items) perGarment[p.id].valid += 1;
      folded.add(items.map((p) => p._sim).sort().join('/'));
      if (withExt) {
        const [mask, fmin, fmax] = comboStats(items);
        for (const o of extOuter) {
          if (outerLayerOk(o, r) && outerOk(o, items, mask, fmin, fmax)) { counts.extOuter += 1; perGarment[o.id].ext += 1; }
        }
        for (const a of accs) {
          if (accOk(a, items, mask, fmin, fmax)) { counts.extAccessory += 1; perGarment[a.id].ext += 1; }
        }
      }
    } else if (e.status === 'pending') {
      counts.pending += 1;
      for (const p of items) {
        perGarment[p.id].pending += 1;
        for (const f of missingFields(p)) { const key = `${p.id}|${f}`; pendingMissing[key] = (pendingMissing[key] || 0) + 1; }
      }
    } else { counts.rejected += 1; if (e.hard) counts.hardRejected += 1; }
    for (let i = 0; i < NS; i += 1) {
      const s = e.styleStatus ? e.styleStatus[i] : 'rejected';
      const bs = byStyle[STYLES[i].key];
      if (s === 'valid') {
        bs.valid += 1;
        const score = e.total[i];
        if (bs.best.length < 3 || score > bs.best[bs.best.length - 1].score) {
          bs.best.push({ sig: signatureOf(r), score: round1(score) });
          bs.best.sort((a, b) => b.score - a.score || (a.sig < b.sig ? -1 : 1));
          if (bs.best.length > 3) bs.best.pop();
        }
      } else if (s === 'pending') bs.pending += 1;
    }
  }, { onProgress: opts.onProgress });
  counts.validFolded = folded.size;

  const quick = {};
  for (const [key, n] of Object.entries(pendingMissing)) {
    const [id, f] = key.split('|');
    (quick[id] = quick[id] || { id, missing: [], pending: perGarment[id].pending }).missing.push(f);
    void n;
  }
  const quickFill = Object.values(quick).sort((a, b) => b.pending - a.pending || (a.id < b.id ? -1 : 1)).slice(0, 12);
  const participating = POOL_CATS.reduce((n, k) => n + P[k].length, 0);
  const perCategory = Object.fromEntries(POOL_CATS.map((k) => [k, P[k].length]));
  const topItems = Object.entries(perGarment).filter(([id]) => ctx.byId.get(id) && BASE_CATS.includes(ctx.byId.get(id).category))
    .map(([id, v]) => ({ id, valid: v.valid })).filter((x) => x.valid > 0)
    .sort((a, b) => b.valid - a.valid || (a.id < b.id ? -1 : 1)).slice(0, 6);
  return {
    engineVersion: ENGINE_VERSION, ruleVersion: RULE_VERSION, options: ctx.opts,
    totalGarments: (input.garments || []).length, participating, perCategory,
    excluded: ctx.excluded, counts, byStyle, perGarment, topItems, quickFill,
    ms: Math.round(nowMs() - t0),
  };
}

/* ------------------------------------------------------------------------- */
/* Recommendations                                                             */
/* ------------------------------------------------------------------------- */
/**
 * Ranked, diversified outfit suggestions.
 * opts: { limit=6, seen: string[] (signatures to skip), includePending=false }
 * Returns { items:[...], total, reasonIfEmpty }
 */
export function recommend(input, opts = {}) {
  const ctx = buildContext(input);
  const limit = opts.limit || 6;
  const seen = new Set(opts.seen || []);
  const empty = emptyReason(ctx);
  if (empty) return { items: [], total: 0, pendingTotal: 0, reasonIfEmpty: empty, ruleVersion: RULE_VERSION };
  const si = ctx.styleIdx;
  const cands = [];
  let pendingTotal = 0;
  forEachCombo(ctx, (r) => {
    const e = evaluateCombo(r, ctx);
    const st = si >= 0 ? e.styleStatus[si] : e.status;
    if (st === 'pending') pendingTotal += 1;
    if (st !== 'valid' && !(opts.includePending && st === 'pending')) return;
    const sig = signatureOf(r);
    if (seen.has(sig)) return;
    const items = r.onepiece ? [r.onepiece, r.shoes] : [r.top, r.bottom, r.shoes];
    cands.push({ sig, ids: items.map((p) => p.id), r: { ...r }, score: si >= 0 ? e.total[si] : e.score, status: st, best: si >= 0 ? si : e.best, fold: items.map((p) => p._sim).sort().join('/') });
  }, { onProgress: opts.onProgress });
  const total = cands.length;
  if (!total) return { items: [], total: 0, pendingTotal, reasonIfEmpty: noValidReason(ctx, pendingTotal, seen.size), ruleVersion: RULE_VERSION };
  cands.sort((a, b) => b.score - a.score || (a.sig < b.sig ? -1 : 1));
  // Greedy diversity: penalise reusing pieces, skip folded duplicates while alternatives remain.
  const picked = []; const use = new Map(); const folds = new Set();
  // fixed window (independent of limit) so "see more" keeps the earlier picks in the same order
  const pool = cands.slice(0, 600); let rest = 600;
  while (picked.length < limit && (pool.length || rest < cands.length)) {
    if (!pool.length) pool.push(cands[rest++]);
    let bi = -1; let bv = -Infinity;
    for (let i = 0; i < pool.length; i += 1) {
      const c = pool[i];
      let v = c.score;
      for (const id of c.ids) v -= 7 * (use.get(id) || 0);
      if (folds.has(c.fold)) v -= 30;
      if (v > bv) { bv = v; bi = i; }
    }
    const c = pool.splice(bi, 1)[0];
    picked.push(c); folds.add(c.fold);
    for (const id of c.ids) use.set(id, (use.get(id) || 0) + 1);
  }
  const items = picked.map((c) => materialise(c, ctx));
  return { items, total, pendingTotal, reasonIfEmpty: null, ruleVersion: RULE_VERSION };
}

function materialise(c, ctx) {
  const r = c.r;
  const e = evaluateCombo(r, ctx, true);
  const si = c.best;
  const base = r.onepiece ? [r.onepiece, r.shoes] : [r.top, r.bottom, r.shoes];
  // optional outer: best compatible one (suggestion only)
  let outer = r.outer || null; let outerSuggested = false;
  if (!outer) {
    let bestO = null; let bestS = -1; const cache = new Map();
    for (const o of ctx.pools.outer) {
      if (!outerLayerOk(o, r) || !extCompatible(o, base, cache, 70, ctx)) continue;
      const a = o._aff[si];
      const s = a.cov >= ITEM_STYLE_COVERAGE ? a.score : 0.4;
      if (s > bestS || (s === bestS && bestO && o.id < bestO.id)) { bestS = s; bestO = o; }
    }
    if (bestO) { outer = bestO; outerSuggested = true; }
  }
  const accessories = (ctx.fixed.accessory || []).map((a) => a.id);
  const ex = explainCombo(r, e, si, ctx);
  return {
    sig: c.sig, templateId: r.onepiece ? TEMPLATE_KEYS.os : TEMPLATE_KEYS.tbs,
    slots: { top: r.top ? r.top.id : null, bottom: r.bottom ? r.bottom.id : null, onepiece: r.onepiece ? r.onepiece.id : null, shoes: r.shoes.id, outer: r.outer ? r.outer.id : null, accessories },
    suggestOuter: outerSuggested ? outer.id : null,
    status: c.status, score: round1(c.score), style: STYLES[si].key, styleLabel: STYLES[si].label,
    styles: STYLES.filter((s, i) => e.styleStatus[i] === 'valid').map((s) => s.key),
    dims: { style: e.styleScore[si] === null ? null : round1(e.styleScore[si]), ...e.dims },
    coverage: e.coverage[si], reasons: ex.reasons, cautions: ex.cautions, ruleVersion: RULE_VERSION,
  };
}

/** Human-readable reasons for one evaluated combo. */
export function explainCombo(r, e, si, ctx) {
  const reasons = []; const cautions = [];
  const st = STYLES[si];
  const items = r.onepiece ? [r.onepiece, r.shoes] : [r.top, r.bottom, r.shoes];
  if (r.outer) items.push(r.outer);
  const strong = items.filter((p) => p._aff[si].cov >= ITEM_STYLE_COVERAGE && p._aff[si].score >= 0.75);
  if (e.styleScore[si] !== null) reasons.push(strong.length ? `${strong.length} 件單品具備${st.label}特徵` : `整體符合${st.label}方向`);
  for (const rule of st.comboRules) if (rule.test(items)) (rule.delta > 0 ? reasons : cautions).push(rule.label);
  for (const p of items) if (p._aff[si].excluded) cautions.push(`${st.label}通常避免：${p._aff[si].excluded}`);
  const x = e.explain;
  if (x) {
    reasons.push(...x.color.reasons); cautions.push(...x.color.cautions);
    if (x.fit) { reasons.push(...x.fit.reasons); cautions.push(...x.fit.cautions); }
    if (x.season) { reasons.push(...x.season.reasons); cautions.push(...x.season.cautions); }
    if (x.occ) { reasons.push(...x.occ.reasons); cautions.push(...x.occ.cautions); }
  }
  if (e.styleScore[si] === null) cautions.push('部分單品資料不足，風格判斷待確認');
  if (!x || !x.fit) cautions.push('缺少版型資料，比例未評估');
  if (!x || !x.season) cautions.push(ctx.opts.season ? '部分單品未填季節，待確認' : '部分單品未填季節，未評估季節');
  return { reasons: [...new Set(reasons)].slice(0, 6), cautions: [...new Set(cautions)].slice(0, 5) };
}

function emptyReason(ctx) {
  if (ctx.problems.length) {
    const p = ctx.problems[0];
    if (p.reason === 'template-conflict') return '指定的單品同時包含連身與上衣／下身，無法組成同一套穿搭。';
    if (p.reason === 'duplicate-category') return '同一類別只能指定一件單品。';
    if (p.reason === 'missing') return '指定的單品已不存在。';
    return `指定的單品目前不參與分析（${EXCLUDE_REASON_LABEL[p.reason] || p.reason}）。`;
  }
  const P = ctx.pools; const f = ctx.fixed;
  const shoes = f.shoes ? 1 : P.shoes.length;
  const tb = (f.top ? 1 : P.top.length) && (f.bottom ? 1 : P.bottom.length) && !f.onepiece;
  const op = (f.onepiece ? 1 : P.onepiece.length) && !f.top && !f.bottom;
  if (!shoes && !tb && !op) return '目前範圍內沒有可組成穿搭的單品。請先新增上衣、下身或連身，以及鞋子。';
  if (!shoes) return '目前範圍內沒有鞋子，所有組合都只能算「不完整」。新增一雙鞋即可開始計算。';
  if (!tb && !op) return '需要「上衣＋下身」或「連身」才能組成穿搭。';
  return null;
}
function noValidReason(ctx, pending, seen) {
  if (seen) return '已經看過所有符合條件的組合。可以清除已看過的紀錄，或調整條件。';
  if (pending) return `目前沒有達到 ${THRESHOLD} 分的正式結果，但有 ${pending} 套因資料不足「待確認」。補齊版型、季節等資料後即可正式評估。`;
  const bits = [];
  if (ctx.opts.style) bits.push(`風格「${STYLE_BY_KEY[ctx.opts.style].label}」`);
  if (ctx.opts.season) bits.push(`季節「${ctx.opts.season}」`);
  if (ctx.opts.occasion) bits.push(`場合「${ctx.opts.occasion}」`);
  return `在目前條件${bits.length ? `（${bits.join('、')}）` : ''}下，沒有組合達到 ${THRESHOLD} 分門檻。可以放寬條件，或到「分析 → 缺少單品」查看建議。`;
}

/* ------------------------------------------------------------------------- */
/* Single outfit (saved / manual)                                              */
/* ------------------------------------------------------------------------- */
/**
 * Evaluate a saved outfit record against current data. Integrity problems are never "valid".
 * Returns { status: valid|pending|rejected|incomplete|needsAdjust, score, style, ... }
 */
export function evaluateOutfitRecord(outfit, input) {
  const ctx = buildContext(Object.assign({}, input, { options: Object.assign({}, input.options || {}, { includeIds: [] }) }));
  const s = outfit.slots || {};
  const get = (id) => (id ? ctx.byId.get(id) || null : null);
  const tpl = outfit.templateId === TEMPLATE_KEYS.os ? 'os' : 'tbs';
  const r = tpl === 'os' ? { onepiece: get(s.onepiece), shoes: get(s.shoes), outer: get(s.outer) } : { top: get(s.top), bottom: get(s.bottom), shoes: get(s.shoes), outer: get(s.outer) };
  const need = tpl === 'os' ? ['onepiece', 'shoes'] : ['top', 'bottom', 'shoes'];
  for (const k of need) if (!r[k] || r[k].category !== k) return { status: 'incomplete', ruleVersion: RULE_VERSION };
  if (r.outer && r.outer.category !== 'outer') return { status: 'needsAdjust', ruleVersion: RULE_VERSION };
  const accIds = s.accessories || [];
  const subs = new Set();
  for (const id of accIds) {
    const a = get(id);
    if (!a || a.category !== 'accessory') return { status: 'needsAdjust', ruleVersion: RULE_VERSION };
    if (a.subcategory && a.subcategory !== 'other') { if (subs.has(a.subcategory)) return { status: 'needsAdjust', reason: 'accessory-conflict', ruleVersion: RULE_VERSION }; subs.add(a.subcategory); }
  }
  if (Array.isArray(outfit.removedItems) && outfit.removedItems.length) return { status: 'needsAdjust', ruleVersion: RULE_VERSION };
  const e = evaluateCombo(r, ctx, true);
  if (e.hard) return { status: 'rejected', hard: e.hard, cautions: e.cautions, ruleVersion: RULE_VERSION };
  const si = e.best;
  const ex = explainCombo(r, e, si, ctx);
  return { status: e.status, score: round1(e.score), style: STYLES[si].key, styleLabel: STYLES[si].label, styles: STYLES.filter((x, i) => e.styleStatus[i] === 'valid').map((x) => x.key), reasons: ex.reasons, cautions: ex.cautions, coverage: e.coverage[si], ruleVersion: RULE_VERSION };
}

/* ------------------------------------------------------------------------- */
function round1(x) { return Math.round(x * 10) / 10; }
function nowMs() { return typeof performance !== 'undefined' ? performance.now() : Date.now(); }
