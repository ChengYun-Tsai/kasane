// KASANE. Phase 5.1 — per-garment style estimate (rule based, NOT image recognition).
// Reuses the Phase 4 per-garment style affinity (engine itemAffinity: sub-category 0.45, colour 0.20, fit 0.10,
// material 0.08, pattern 0.07, formality 0.10, exclusions ×0.3) for the six styles. The user's own style tags are
// left out so the estimate shows only what the garment's objective data says. Nothing here changes outfit scoring.
import { STYLES, ITEM_FACTORS, ITEM_STYLE_COVERAGE, FORMALITY_LEVEL } from './engine/rules.js';
import { prepareGarment, colorAffinity, materialScore } from './engine/engine.js';
import { subLabel } from './models.js';

export const SUIT_MIN = 0.7;     // 適合
export const PARTIAL_MIN = 0.55; // 部分適合
export const ESTIMATE_BASIS = 'rule';
const FORMALITY_NAME = Object.fromEntries(Object.entries(FORMALITY_LEVEL).map(([k, v]) => [v, k]));
const APPAREL = ['top', 'bottom', 'onepiece', 'outer'];

/** Data the estimate would use but the garment does not have (labels in Traditional Chinese). */
export function missingForEstimate(g) {
  const p = prepareGarment({ ...g, styleTags: [] });
  const out = [];
  if (!g.subcategory || g.subcategory === 'other') out.push('子類別');
  if (!g.primaryColor) out.push('主要顏色');
  if (APPAREL.includes(g.category) && !p._fit) out.push('版型');
  if (!g.material) out.push('材質');
  if (!g.pattern) out.push('圖案');
  if (p._formality === null) out.push('正式程度');
  return out;
}

function factorList(p, st) {
  const subMap = st.subs[p.category];
  const sub = p.subcategory && p.subcategory !== 'other' && subMap && subMap[p.subcategory] !== undefined ? subMap[p.subcategory] : null;
  const f = [];
  if (sub !== null) f.push({ w: ITEM_FACTORS.sub, v: sub, text: `子類別「${subLabel(p.category, p.subcategory)}」` });
  const c = colorAffinity(st, p._c);
  if (c !== null && c !== undefined) f.push({ w: ITEM_FACTORS.color, v: c, text: `顏色「${p.primaryColor.name}」` });
  if (p.category !== 'shoes' && p.category !== 'accessory' && p._fit) f.push({ w: ITEM_FACTORS.fit, v: st.fits[p._fit] ?? 0.5, text: `版型「${p._fit}」${p._fitImplied ? '（依子類別推定）' : ''}` });
  const m = materialScore(st.materials, p.material);
  if (m !== null) f.push({ w: ITEM_FACTORS.material, v: m, text: `材質「${p.material}」` });
  if (p.pattern) f.push({ w: ITEM_FACTORS.pattern, v: st.patterns[p.pattern] ?? 0.5, text: `圖案「${p.pattern}」` });
  if (p._formality !== null) f.push({ w: ITEM_FACTORS.formality, v: st.formality[p._formality], text: `正式程度「${FORMALITY_NAME[p._formality]}」${p._formalityImplied ? '（依子類別推定）' : ''}` });
  return f;
}

/**
 * Estimate which of the six styles a garment suits.
 * → { status: 'ok' | 'pending', basis: 'rule', suitable: [keys], partial: [keys], styles: [...], missing: [labels], userTags, rejected }
 * styles[i]: { key, label, level: 'fit' | 'partial' | 'low' | 'excluded' | 'unknown', score 0–100, coverage 0–100, reasons[], against[], excluded }
 * Several styles can be suitable at once. 'unknown' means the garment's data covers too little of the style's rules.
 */
export function estimateStyles(g) {
  const p = prepareGarment({ ...g, styleTags: [] });
  const missing = missingForEstimate(g);
  const styles = STYLES.map((st, i) => {
    const a = p._aff[i];
    const fs = factorList(p, st);
    const reasons = fs.filter((x) => x.v >= 0.75).sort((x, y) => y.w * y.v - x.w * x.v).map((x) => `${x.text}符合`);
    const against = fs.filter((x) => x.v <= 0.35).sort((x, y) => y.w - x.w).map((x) => `${x.text}較不符合`);
    let level;
    if (a.cov < ITEM_STYLE_COVERAGE) level = 'unknown';
    else if (a.excluded) level = 'excluded';
    else if (a.score >= SUIT_MIN) level = 'fit';
    else if (a.score >= PARTIAL_MIN) level = 'partial';
    else level = 'low';
    if (a.excluded) against.unshift(`${a.excluded}（此風格排除）`);
    return { key: st.key, label: st.label, level, score: Math.round(a.score * 100), coverage: Math.round(a.cov * 100), reasons, against, excluded: a.excluded || null };
  });
  const known = styles.filter((s) => s.level !== 'unknown');
  const byScore = (x, y) => y.score - x.score || STYLES.findIndex((s) => s.key === x.key) - STYLES.findIndex((s) => s.key === y.key);
  return {
    status: known.length ? 'ok' : 'pending', basis: ESTIMATE_BASIS,
    suitable: styles.filter((s) => s.level === 'fit').sort(byScore).map((s) => s.key),
    partial: styles.filter((s) => s.level === 'partial').sort(byScore).map((s) => s.key),
    styles, missing,
    userTags: Array.isArray(g.styleTags) ? [...g.styleTags] : [],
    rejected: Array.isArray(g.styleRejected) ? [...g.styleRejected] : [],
  };
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
/**
 * Compact HTML for the form and the detail view. `editable`: show the optional 「不適合」 toggles.
 */
export function estimateHtml(est, { editable = false } = {}) {
  const rej = new Set(est.rejected);
  const lab = (k) => (STYLES.find((s) => s.key === k) || { label: k }).label;
  const row = (s) => {
    const off = rej.has(s.key);
    return `<li class="est-row ${off ? 'off' : ''}"><div class="row"><strong>${esc(s.label)}</strong><span class="pill">${s.level === 'fit' ? '適合' : '部分適合'} · ${s.score}</span>${editable ? `<button type="button" class="smalllink" data-act="estreject" data-v="${esc(s.key)}" aria-pressed="${off}">${off ? '恢復推估' : '標示為不適合'}</button>` : ''}</div>
      ${off ? '<p class="muted">你已標示為不適合（只影響這裡的顯示，不改變穿搭評分）。</p>' : `<p class="muted">${esc(s.reasons.slice(0, 3).join('、') || '整體條件接近')}${s.against.length ? `；${esc(s.against.slice(0, 2).join('、'))}` : ''}</p>`}</li>`;
  };
  const shown = est.styles.filter((s) => s.level === 'fit' || s.level === 'partial').sort((x, y) => y.score - x.score);
  let body;
  if (est.status === 'pending') {
    body = `<p><span class="pill pill-warn">待確認</span> 資料還不足以推估風格。</p><p class="muted">補上 ${esc(est.missing.join('、') || '子類別')} 後會自動重新推估。</p>`;
  } else {
    const unknown = est.styles.filter((s) => s.level === 'unknown').map((s) => s.label);
    const excluded = est.styles.filter((s) => s.level === 'excluded');
    body = (shown.length ? `<ul class="plain est-list">${shown.map(row).join('')}</ul>` : '<p class="muted">依目前資料，六種風格都只有低度適合。</p>')
      + (excluded.length ? `<p class="muted">不適合：${excluded.map((s) => `${esc(s.label)}（${esc(s.excluded)}）`).join('、')}</p>` : '')
      + (unknown.length ? `<p class="muted"><span class="pill pill-warn">待確認</span> ${esc(unknown.join('、'))}：資料不足以判斷${est.missing.length ? `（缺少 ${esc(est.missing.join('、'))}）` : ''}。</p>` : (est.missing.length ? `<p class="muted">補上 ${esc(est.missing.join('、'))} 可讓推估更準確。</p>` : ''));
  }
  const tags = est.userTags.length ? `<p class="muted">你標記的風格：${est.userTags.map((t) => `<span class="pill">${esc(t)}</span>`).join(' ')}</p>` : '';
  return `<div class="est" data-status="${est.status}">${body}${tags}<p class="hint">KASANE. 依衣物的類別、子類別、顏色、版型、材質、圖案與正式程度，以 Phase 4 風格規則推估；這是規則推算，不是照片辨識。${est.suitable.length > 1 ? `這件可同時適合 ${est.suitable.map((k) => esc(lab(k))).join('、')}。` : ''}</p></div>`;
}
