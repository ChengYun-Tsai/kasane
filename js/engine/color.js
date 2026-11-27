// KASANE. engine — colour features & colour-harmony rules (pure, no DOM, deterministic)
// Every rule returns a score contribution plus a human-readable reason, so results stay explainable.

const NEUTRAL_NAMES = new Set(['白色', '米白', '象牙', '淺灰', '灰色', '炭灰', '黑色', '銀色']);
const EARTH_NAMES = new Set(['卡其', '駝色', '棕色', '深棕', '軍綠', '橄欖', '裸膚']);
const DENIM_NAMES = new Set(['丹寧']);

export function hexToHsl(hex) {
  const n = parseInt(String(hex || '#888888').slice(1), 16);
  const r = ((n >> 16) & 255) / 255; const g = ((n >> 8) & 255) / 255; const b = (n & 255) / 255;
  const max = Math.max(r, g, b); const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0; let s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
  }
  return { h, s, l };
}

/**
 * Colour features of one garment colour.
 * kind: 'neutral' | 'earth' | 'denim' | 'chromatic' | 'multi'
 */
export function colorFeatures(c) {
  if (!c) return null;
  const { h, s, l } = hexToHsl(c.hex);
  let kind;
  if (c.multi) kind = 'multi';
  else if (NEUTRAL_NAMES.has(c.name)) kind = 'neutral';
  else if (EARTH_NAMES.has(c.name)) kind = 'earth';
  else if (DENIM_NAMES.has(c.name)) kind = 'denim';
  else if (s < 0.14 || l > 0.93 || l < 0.1) kind = 'neutral';
  else if (h >= 18 && h <= 55 && s <= 0.62 && l >= 0.22 && l <= 0.78) kind = 'earth';
  else kind = 'chromatic';
  // chroma proxy: saturation weighted by distance from white/black
  const chroma = s * (1 - Math.abs(2 * l - 1));
  return { name: c.name, hex: c.hex, h, s, l, chroma, kind, low: kind === 'neutral' || kind === 'earth' || chroma < 0.22 };
}

const hueDist = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };

/**
 * Score the colour harmony of a set of garments (main pieces of an outfit).
 * items: [{ color: features, pattern, multi }]
 * Returns { score 0..100, reasons[], cautions[] } — never rejects just because colours differ.
 */
export function colorHarmony(items) {
  const reasons = [];
  const cautions = [];
  const cols = items.map((x) => x.color).filter(Boolean);
  const chromatic = cols.filter((c) => c.kind === 'chromatic');
  const lows = cols.filter((c) => c.low).length;
  let score;
  if (chromatic.length === 0) {
    score = 88;
    const earth = cols.filter((c) => c.kind === 'earth').length;
    reasons.push(earth >= 2 ? '大地色系組合，色調柔和' : earth ? '中性色搭配大地色，低彩度協調' : '中性色組合，穩定好搭');
  } else if (chromatic.length === 1) {
    score = 88;
    reasons.push(`以中性／大地色襯托一個重點色（${chromatic[0].name}）`);
  } else {
    // relation between the two most saturated chromatic colours
    const [a, b] = [...chromatic].sort((x, y) => y.chroma - x.chroma);
    const dh = hueDist(a.h, b.h);
    const dl = Math.abs(a.l - b.l);
    if (dh < 25) { score = 86; reasons.push(`同色系（${a.name}、${b.name}），整體統一`); }
    else if (dh < 65) { score = 79; reasons.push(`鄰近色（${a.name}、${b.name}），自然過渡`); }
    else if (dh >= 150) {
      if (Math.min(a.chroma, b.chroma) < 0.3 || dl > 0.3) { score = 74; reasons.push(`互補色以明度或彩度拉開層次（${a.name}、${b.name}）`); }
      else { score = 64; cautions.push(`${a.name}與${b.name}為高彩度互補色，較具挑戰`); }
    } else { score = 68; cautions.push(`${a.name}與${b.name}色相差距較大，建議以中性色緩衝`); }
    if (lows === 0) { score -= 6; cautions.push('沒有中性色緩衝'); }
  }
  // saturation balance
  const loud = chromatic.filter((c) => c.chroma > 0.45).length;
  if (loud >= 2) { score -= 8; cautions.push('兩件以上高彩度單品，視覺較強'); }
  // light/dark contrast
  if (cols.length >= 2) {
    const ls = cols.map((c) => c.l);
    const range = Math.max(...ls) - Math.min(...ls);
    if (range >= 0.35) { score += 4; reasons.push('明暗對比清楚'); }
    else if (range < 0.1 && chromatic.length === 0) { score -= 3; cautions.push('明度接近，可加入深淺對比'); }
  }
  // multi-colour / patterns
  const busy = items.filter((x) => x.multi || (x.pattern && x.pattern !== '素色')).length;
  if (busy >= 2) { score -= 12; cautions.push('兩件以上多色或印花單品'); }
  else if (busy === 1) reasons.push('一件圖案單品作為視覺重點');
  return { score: Math.max(0, Math.min(100, Math.round(score))), reasons, cautions };
}

/** Simple similarity bucket used for "similar garment" folding (same family of colour). */
export function colorBucket(c) {
  if (!c) return 'x';
  if (c.kind === 'neutral') return c.l > 0.7 ? 'n-light' : c.l < 0.3 ? 'n-dark' : 'n-mid';
  if (c.kind === 'earth') return c.l > 0.55 ? 'e-light' : 'e-dark';
  if (c.kind === 'denim') return 'denim';
  if (c.kind === 'multi') return 'multi';
  return `c-${Math.round(c.h / 30) % 12}-${c.l > 0.55 ? 'l' : 'd'}`;
}
