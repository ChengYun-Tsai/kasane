// KASANE. vision helpers — pure functions (no DOM, no model): tensors, masks, colours, pattern hints,
// mapping model output to models.js options. Unit-tested in Node (tests/ai_unit_test.mjs).
import { IMAGENET_MAP, SUGGEST_CATEGORIES, CAT_MIN_PROB, CAT_MARGIN, SUB_MIN_PROB } from './imagenet-map.js';

const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];

/** RGBA (w×h) → Float32 CHW tensor normalised with ImageNet mean/std. divideByMax: U²-Net convention. */
export function toTensorCHW(rgba, w, h, { divideByMax = false } = {}) {
  const n = w * h; const out = new Float32Array(3 * n);
  let max = 255;
  if (divideByMax) { max = 1; for (let i = 0; i < n; i += 1) { const j = i * 4; max = Math.max(max, rgba[j], rgba[j + 1], rgba[j + 2]); } }
  for (let i = 0; i < n; i += 1) {
    const j = i * 4;
    out[i] = (rgba[j] / max - MEAN[0]) / STD[0];
    out[n + i] = (rgba[j + 1] / max - MEAN[1]) / STD[1];
    out[2 * n + i] = (rgba[j + 2] / max - MEAN[2]) / STD[2];
  }
  return out;
}

/** Min-max normalise a saliency map to 0..1 (U²-Net post-processing). */
export function normalizeMask(m) {
  let lo = Infinity; let hi = -Infinity;
  for (const v of m) { if (v < lo) lo = v; if (v > hi) hi = v; }
  const out = new Float32Array(m.length);
  const d = hi - lo || 1;
  for (let i = 0; i < m.length; i += 1) out[i] = (m[i] - lo) / d;
  return out;
}

/** Bilinear sample of a size×size mask at normalised coords. */
function sample(mask, size, u, v) {
  const x = Math.min(size - 1, Math.max(0, u * size - 0.5)); const y = Math.min(size - 1, Math.max(0, v * size - 0.5));
  const x0 = Math.floor(x); const y0 = Math.floor(y); const x1 = Math.min(size - 1, x0 + 1); const y1 = Math.min(size - 1, y0 + 1);
  const fx = x - x0; const fy = y - y0;
  const a = mask[y0 * size + x0]; const b = mask[y0 * size + x1]; const c = mask[y1 * size + x0]; const d = mask[y1 * size + x1];
  return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
}

/**
 * Alpha channel (0..255) for an outW×outH image from a size×size mask.
 * threshold: mask value at 50 % opacity; softness: half-width of the soft edge (0 = hard edge).
 */
export function maskToAlpha(mask, size, outW, outH, threshold = 0.5, softness = 0.1) {
  const a = new Uint8ClampedArray(outW * outH);
  const lo = threshold - softness; const hi = threshold + softness;
  for (let y = 0; y < outH; y += 1) {
    const v = (y + 0.5) / outH;
    for (let x = 0; x < outW; x += 1) {
      const m = sample(mask, size, (x + 0.5) / outW, v);
      let t;
      if (softness <= 0) t = m >= threshold ? 1 : 0;
      else t = m <= lo ? 0 : m >= hi ? 1 : ((m - lo) / (hi - lo)) ** 2 * (3 - 2 * (m - lo) / (hi - lo));
      a[y * outW + x] = Math.round(t * 255);
    }
  }
  return a;
}

/** Share of foreground (mask ≥ threshold). */
export function foregroundShare(mask, threshold = 0.5) { let n = 0; for (const v of mask) if (v >= threshold) n += 1; return n / mask.length; }

/* ------------------------------- colour ------------------------------- */
function srgbToLinear(c) { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }
export function rgbToLab([r, g, b]) {
  const R = srgbToLinear(r); const G = srgbToLinear(g); const B = srgbToLinear(b);
  let X = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047;
  let Y = R * 0.2126 + G * 0.7152 + B * 0.0722;
  let Z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883;
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  X = f(X); Y = f(Y); Z = f(Z);
  return [116 * Y - 16, 500 * (X - Y), 200 * (Y - Z)];
}
export function hexToRgb(hex) { const n = parseInt(hex.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
export const deltaE = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/**
 * Dominant colours of the pixels whose weight ≥ 0.5 (foreground). Deterministic k-means in Lab
 * (initialised from luminance quantiles, fixed iteration count, regular pixel sampling).
 * Returns [{ rgb, lab, share }] sorted by share, or [] when there are too few foreground pixels.
 */
export function dominantColors(rgba, weights, k = 3, maxSamples = 12000, minWeight = 0.8) {
  // minWeight 0.8: sample only the confident core of the garment (edges often mix in background)
  const n = rgba.length / 4;
  const idx = [];
  for (let i = 0; i < n; i += 1) if (!weights || weights[i] >= minWeight) idx.push(i);
  if (idx.length < 30) return [];
  const step = Math.max(1, Math.floor(idx.length / maxSamples));
  const pts = [];
  for (let t = 0; t < idx.length; t += step) { const j = idx[t] * 4; if (rgba[j + 3] !== undefined && rgba[j + 3] < 128) continue; pts.push(rgbToLab([rgba[j], rgba[j + 1], rgba[j + 2]])); }
  if (pts.length < 30) return [];
  const sorted = [...pts].sort((a, b) => a[0] - b[0]);
  let cents = Array.from({ length: k }, (_, c) => sorted[Math.floor(((c + 0.5) / k) * sorted.length)].slice());
  const assign = new Int32Array(pts.length);
  for (let it = 0; it < 12; it += 1) {
    for (let p = 0; p < pts.length; p += 1) { let best = 0; let bd = Infinity; for (let c = 0; c < k; c += 1) { const d = deltaE(pts[p], cents[c]); if (d < bd) { bd = d; best = c; } } assign[p] = best; }
    const sum = Array.from({ length: k }, () => [0, 0, 0, 0]);
    for (let p = 0; p < pts.length; p += 1) { const s = sum[assign[p]]; s[0] += pts[p][0]; s[1] += pts[p][1]; s[2] += pts[p][2]; s[3] += 1; }
    cents = cents.map((c, i) => (sum[i][3] ? [sum[i][0] / sum[i][3], sum[i][1] / sum[i][3], sum[i][2] / sum[i][3]] : c));
  }
  const counts = new Array(k).fill(0); for (let p = 0; p < pts.length; p += 1) counts[assign[p]] += 1;
  // Exposure-robust centre: trim the darkest 25 % (shadows, folds) and brightest 8 % (highlights).
  const trimmed = cents.map((c, ci) => {
    const Ls = []; for (let p = 0; p < pts.length; p += 1) if (assign[p] === ci) Ls.push(pts[p][0]);
    if (Ls.length < 30) return c;
    Ls.sort((x, y) => x - y);
    const lo = Ls[Math.floor(Ls.length * 0.25)]; const hi = Ls[Math.floor(Ls.length * 0.92)];
    const s = [0, 0, 0, 0];
    for (let p = 0; p < pts.length; p += 1) if (assign[p] === ci && pts[p][0] >= lo && pts[p][0] <= hi) { s[0] += pts[p][0]; s[1] += pts[p][1]; s[2] += pts[p][2]; s[3] += 1; }
    return s[3] > 10 ? [s[0] / s[3], s[1] / s[3], s[2] / s[3]] : c;
  });
  return trimmed.map((lab, i) => ({ lab, share: counts[i] / pts.length })).filter((c) => c.share > 0).sort((a, b) => b.share - a.share);
}

/** Nearest named colour from the app palette (ΔE76 in Lab). */
// Lightness differences weigh less (×0.6): indoor photos vary a lot in exposure, hue/chroma less so.
const L_WEIGHT = 0.6;
const wDist = (a, b) => Math.hypot(L_WEIGHT * (a[0] - b[0]), a[1] - b[1], a[2] - b[2]);
export function nearestPalette(lab, palette) {
  const ranked = palette.map((c) => ({ color: c, distance: wDist(lab, rgbToLab(hexToRgb(c.hex))) })).sort((x, y) => x.distance - y.distance);
  return { color: ranked[0].color, distance: ranked[0].distance, alternatives: ranked.slice(1, 3).map((x) => x.color) };
}
// Confidence rule chosen on the calibration set (70 CC0 photos, train split): distance ≤ 22 and the main
// colour covering ≥ 60 % of the garment core → 14/15 correct there. Otherwise the colour is only offered
// as「可能是」options and never filled in automatically.
export const COLOR_MAX_DIST = 22;
export const COLOR_MIN_SHARE = 0.6;

/**
 * Colour suggestions from clusters. Primary = largest cluster. Secondary only when it is a clearly
 * different named colour with ≥ 20 % share. "Multi" when three clusters are all far apart and sizeable.
 * confidence: 'high' | 'low' — low when the palette match is far (ΔE > 22) or clusters are fragmented.
 */
export function colorSuggestion(clusters, palette, multi) {
  if (!clusters.length) return null;
  const named = clusters.map((c) => ({ ...c, ...nearestPalette(c.lab, palette) }));
  const p = named[0];
  const far = (a, b) => deltaE(a.lab, b.lab) > 25;
  const sizeable = named.filter((c) => c.share >= 0.22);
  const isMulti = sizeable.length >= 3 && far(sizeable[0], sizeable[1]) && far(sizeable[1], sizeable[2]) && far(sizeable[0], sizeable[2]);
  if (isMulti) return { primary: multi, secondary: [], confidence: 'low', note: '多種顏色面積相近', clusters: named };
  const secondary = named.slice(1).filter((c) => c.share >= 0.2 && c.color.name !== p.color.name && far(c, p)).slice(0, 1).map((c) => c.color);
  const confidence = p.distance <= COLOR_MAX_DIST && p.share >= COLOR_MIN_SHARE ? 'high' : 'low';
  return { primary: p.color, alternatives: p.alternatives, secondary, confidence, note: confidence === 'low' ? '顏色接近多個選項或分布分散' : '', clusters: named };
}

/**
 * Pattern hint: only "素色" can be suggested (high share of one colour cluster and low luminance spread).
 * Anything else returns null with a note — stripes, checks, prints are not reliably identified.
 */
export function patternHint(clusters, lumStd) {
  if (!clusters.length) return { value: null, note: '前景太小，無法判斷' };
  const top = clusters[0].share;
  const closeSecond = clusters[1] ? deltaE(clusters[0].lab, clusters[1].lab) < 14 : true;
  if ((top >= 0.72 || (closeSecond && top + (clusters[1] ? clusters[1].share : 0) >= 0.85)) && lumStd < 14) return { value: '素色', note: '' };
  return { value: null, note: '可能有圖案或明暗變化，請自行選擇' };
}
export function luminanceStd(rgba, weights) {
  let n = 0; let s = 0; let s2 = 0;
  for (let i = 0; i < rgba.length / 4; i += 1) {
    if (weights && weights[i] < 0.5) continue;
    const j = i * 4; const L = rgbToLab([rgba[j], rgba[j + 1], rgba[j + 2]])[0];
    n += 1; s += L; s2 += L * L;
  }
  return n ? Math.sqrt(Math.max(0, s2 / n - (s / n) ** 2)) : 0;
}

/* --------------------------- classification --------------------------- */
export function softmax(logits) {
  let m = -Infinity; for (const v of logits) if (v > m) m = v;
  const e = new Float64Array(logits.length); let s = 0;
  for (let i = 0; i < logits.length; i += 1) { e[i] = Math.exp(logits[i] - m); s += e[i]; }
  for (let i = 0; i < e.length; i += 1) e[i] /= s;
  return e;
}
/**
 * Map ImageNet probabilities to a KASANE category suggestion under the calibrated policy.
 * Returns { category|null, subcategory|null, catProb, status: 'suggest'|'pending'|'unsupported', top: [...] }.
 */
export function categorySuggestion(probs) {
  const byCat = {};
  for (const [i, , cat] of IMAGENET_MAP) byCat[cat] = (byCat[cat] || 0) + probs[i];
  const ranked = Object.entries(byCat).sort((a, b) => b[1] - a[1]);
  const [c1, p1] = ranked[0] || [null, 0]; const p2 = ranked[1] ? ranked[1][1] : 0;
  const top = IMAGENET_MAP.map(([i, label, cat, sub]) => ({ label, cat, sub, p: probs[i] })).sort((a, b) => b.p - a.p).slice(0, 3)
    .map((x) => ({ ...x, p: Math.round(x.p * 1000) / 1000 }));
  const strong = p1 >= CAT_MIN_PROB && p1 >= CAT_MARGIN * p2;
  if (!strong) return { category: null, subcategory: null, catProb: p1, status: 'pending', top, reason: '可信度不足' };
  if (!SUGGEST_CATEGORIES.includes(c1)) return { category: null, subcategory: null, catProb: p1, status: 'unsupported', top, reason: '此類別的模型建議未通過驗證，請手動選擇', modelCategory: c1 };
  const best = IMAGENET_MAP.filter(([, , cat]) => cat === c1).map(([i, label, , sub]) => ({ label, sub, p: probs[i] })).sort((a, b) => b.p - a.p)[0];
  return { category: c1, subcategory: best && best.sub && best.p >= SUB_MIN_PROB ? best.sub : null, catProb: p1, subProb: best ? best.p : 0, status: 'suggest', top };
}
