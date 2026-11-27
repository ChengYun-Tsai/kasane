// KASANE. engine — versioned rule base (pure data + small predicates; no DOM, no storage)
// Every number here is an initial proposal for calibration, not an objective aesthetic truth.
// Documented in docs/STYLE_RULES.md (generated from this file by tests/gen_style_rules_doc.mjs).

export const RULE_VERSION = 'kasane-rules-2026.11-r2'; // r2: style-targeted gap ranking, candidate eligibility, substitute checks (scores unchanged)

/** Dimension weights (sum 100) and the valid-outfit threshold. */
export const WEIGHTS = { style: 30, color: 25, fit: 20, season: 15, occasion: 10 };
export const THRESHOLD = 70;          // total score needed for a valid outfit
export const STYLE_FIT_MIN = 65;      // a combo "fits" a style when its style score ≥ this
export const MIN_COVERAGE = 70;       // known dimension weight (of 100) required for a formal evaluation
export const ITEM_STYLE_COVERAGE = 0.5; // per-garment evidence needed for the style dimension to be "known"
export const SUFFICIENT_STYLE_OUTFITS = 3; // with all core features met and ≥ this many valid outfits → no purchase needed

/** Formality levels. Explicit garment.formality wins; otherwise implied by sub-category (or unknown). */
export const FORMALITY_LEVEL = { 居家: 0, 運動: 1, 休閒: 2, 輕正式: 3, 正式: 4 };
export const IMPLIED_FORMALITY = {
  top: { tshirt: 2, shirt: 3, blouse: 3, polo: 2, knit: 2, sweat: 2, tank: 2, camisole: 2, longsleeve: 2, croptop: 2, sporttop: 1 },
  bottom: { trousers: 2, jeans: 2, wide: 2, slacks: 3, chinos: 2, shorts: 2, skirt: 2, miniskirt: 2, midiskirt: 3, longskirt: 2, pleated: 3, culottes: 2, leggings: 1, joggers: 1 },
  onepiece: { dress: 2, maxidress: 2, shirtdress: 3, knitdress: 2, slipdress: 3, pinafore: 2, jumpsuit: 2, overalls: 2, setup: 3 },
  outer: { blazer: 3, coat: 3, trench: 3, jacket: 2, denimjk: 2, cardigan: 2, down: 2, shell: 1, leather: 2, vest: 2 },
  shoes: { sneakers: 2, running: 1, leather: 3, loafers: 3, boots: 2, sandals: 2, slides: 1, heels: 3, flats: 2, mules: 2 },
  accessory: { tie: 4, watch: 3, jewelry: 3, ring: 3 },
};
/** Silhouette implied by sub-category only where the garment type itself defines it. */
export const IMPLIED_FIT = {
  bottom: { wide: '寬鬆', culottes: '寬鬆', pleated: '寬鬆', leggings: '修身', joggers: '寬鬆' },
  top: { sweat: '寬鬆', croptop: '合身' },
  onepiece: { maxidress: '寬鬆', slipdress: '合身', shirtdress: '寬鬆', overalls: '寬鬆', jumpsuit: '合身' },
};
export const IMPLIED_LENGTH = {
  top: { croptop: '短版' },
  bottom: { shorts: '短版', miniskirt: '迷你', midiskirt: '中長', longskirt: '及踝', wide: '及踝', slacks: '及踝', trousers: '及踝', chinos: '及踝', jeans: '及踝', culottes: '中長', pleated: '中長', joggers: '及踝', leggings: '及踝' },
  onepiece: { maxidress: '及踝' },
  outer: { coat: '長版', trench: '長版' },
};

/** Occasion → acceptable formality range [min, max]. */
export const OCCASION_RANGE = {
  日常: [1, 3], 通勤: [2, 4], 約會: [2, 4], 聚會: [2, 4], 旅行: [1, 3], 正式場合: [3, 4], 運動: [1, 2], 休閒: [1, 3],
};

/* ------------------------------------------------------------------------- */
/* Style rules                                                                */
/* ------------------------------------------------------------------------- */
// Item affinity factors (weights sum to 1): sub-category .45, colour .20, fit .10, material .08,
// pattern .07, formality .10. Unknown factors are skipped (not assumed); a style tag adds evidence
// (+0.30 coverage) and a +0.15 bonus — tags are only one input.
export const ITEM_FACTORS = { sub: 0.45, color: 0.2, fit: 0.1, material: 0.08, pattern: 0.07, formality: 0.1 };
// Combination style score = 100 × clamp((weighted item mean − STYLE_FLOOR) / STYLE_SPAN): neutral basics fit
// almost any style, so only clearly characteristic combinations reach the style-fit minimum.
export const STYLE_FLOOR = 0.45;
export const STYLE_SPAN = 0.5;
export const TAG_BONUS = 0.15;
export const TAG_COVERAGE = 0.30;
export const EXCLUSION_FACTOR = 0.3;
// Combination-level style adjustments: a look needs at least one signature piece of the style
// (sub-category affinity ≥ SIGNATURE_MIN, or a matching style tag), and one clashing piece drags it down.
export const SIGNATURE_MIN = 0.95;
export const NO_SIGNATURE_PENALTY = 12;
export const CLASH_BELOW = 0.45;
export const CLASH_FACTOR = 80;

const has = (g, cat, subs) => g.category === cat && subs.includes(g.subcategory);
const anyCat = (g, pairs) => pairs.some(([cat, subs]) => has(g, cat, subs));
const low = (g) => !!(g._c && g._c.low);
const colorIs = (g, names) => !!(g.primaryColor && names.includes(g.primaryColor.name));
const mat = (g, list) => (g.material ? list.some((m) => g.material.includes(m)) : null);
const fitIn = (g, list) => (g._fit ? list.includes(g._fit) : null);

/**
 * Wardrobe-level core features: test(g) → true | false | null (unknown because data is missing).
 * `count` > 1 means at least that many garments must satisfy it.
 */
export const STYLES = [
  {
    key: 'otona', label: '日系大人系', en: 'Japanese grown-up casual',
    summary: '低彩度、柔和的大地色與中性色，寬鬆有垂墜的輪廓，重視天然材質與成熟鞋款。',
    subs: {
      top: { knit: 1, shirt: 0.9, blouse: 0.9, longsleeve: 0.7, tshirt: 0.6, polo: 0.7, sweat: 0.4, tank: 0.3, camisole: 0.4, croptop: 0.1, sporttop: 0 },
      bottom: { wide: 1, slacks: 1, pleated: 0.9, midiskirt: 0.9, longskirt: 0.9, culottes: 0.9, chinos: 0.8, trousers: 0.8, jeans: 0.5, skirt: 0.7, shorts: 0.3, miniskirt: 0.2, leggings: 0.1, joggers: 0.1 },
      onepiece: { knitdress: 1, shirtdress: 1, maxidress: 0.9, dress: 0.8, jumpsuit: 0.7, pinafore: 0.7, setup: 0.8, slipdress: 0.6, overalls: 0.4 },
      shoes: { loafers: 1, leather: 0.9, flats: 0.9, mules: 0.9, boots: 0.8, sneakers: 0.6, sandals: 0.5, heels: 0.5, running: 0.2, slides: 0.2 },
      outer: { coat: 1, trench: 1, cardigan: 1, blazer: 0.8, vest: 0.6, jacket: 0.5, down: 0.5, denimjk: 0.4, leather: 0.4, shell: 0.3 },
    },
    colors: { neutral: 0.9, earth: 1, denim: 0.6, chromaticLow: 0.7, chromaticHigh: 0.2, multi: 0.2 },
    fits: { 寬鬆: 1, 合身: 0.8, Oversized: 0.7, 修身: 0.4 },
    materials: { 羊毛: 1, 喀什米爾: 1, 麻: 1, 亞麻: 1, 針織: 0.9, 棉: 0.8, 絲: 0.8, 麂皮: 0.8, 混紡: 0.6, 皮革: 0.6, 丹寧: 0.5, 聚酯纖維: 0.4, 蕾絲: 0.4, 人造皮: 0.4, 尼龍: 0.3, 萊卡: 0.2 },
    patterns: { 素色: 1, 條紋: 0.8, 格紋: 0.7, 花卉: 0.4, 點點: 0.4, 拼接: 0.4, 其他: 0.4, 印花: 0.3, '圖案／文字': 0.1, 迷彩: 0 },
    formality: { 0: 0, 1: 0.2, 2: 0.9, 3: 1, 4: 0.7 },
    seasons: '四季皆可；秋冬以針織與大衣為主。',
    occasions: '日常、通勤、約會、旅行。',
    exclude: [
      { label: '迷彩、印花或圖案文字', test: (g) => ['迷彩', '印花', '圖案／文字'].includes(g.pattern) },
      { label: '運動機能單品', test: (g) => anyCat(g, [['top', ['sporttop']], ['bottom', ['joggers', 'leggings']], ['shoes', ['running']]]) },
    ],
    comboRules: [
      { label: '全身低彩度', delta: 6, test: (it) => it.every(low) },
      { label: '寬鬆或垂墜下身', delta: 4, test: (it) => it.some((g) => (g.category === 'bottom' && g._fit === '寬鬆') || has(g, 'onepiece', ['maxidress', 'shirtdress'])) },
    ],
    core: [
      { id: 'otona-top', label: '低彩度上衣或連身', weight: 20, test: (g) => (g.category === 'top' || g.category === 'onepiece' ? low(g) : false) },
      { id: 'otona-bottom', label: '寬鬆或垂墜的長褲／長裙（或長版連身）', weight: 20, test: (g) => (g.category === 'bottom' ? (['wide', 'slacks', 'pleated', 'culottes', 'midiskirt', 'longskirt'].includes(g.subcategory) || g._fit === '寬鬆' ? true : (g.subcategory ? false : null)) : has(g, 'onepiece', ['maxidress', 'shirtdress', 'knitdress'])) },
      { id: 'otona-shoes', label: '成熟鞋款（樂福鞋、皮鞋、平底鞋、穆勒鞋、短靴）', weight: 20, test: (g) => (g.category === 'shoes' ? (g.subcategory ? ['loafers', 'leather', 'flats', 'mules', 'boots'].includes(g.subcategory) : null) : false) },
      { id: 'otona-material', label: '天然或針織材質', weight: 15, test: (g) => (['knit'].includes(g.subcategory) || ['knitdress', 'cardigan'].includes(g.subcategory) ? true : mat(g, ['羊毛', '喀什米爾', '麻', '亞麻', '棉', '絲', '針織'])) },
      { id: 'otona-outer', label: '柔和的層次外套（大衣、風衣、針織外套、西裝外套）', weight: 15, test: (g) => (g.category === 'outer' ? (g.subcategory ? ['coat', 'trench', 'cardigan', 'blazer'].includes(g.subcategory) : null) : false) },
      { id: 'otona-plain', label: '以素面單品為主（至少 2 件）', weight: 10, count: 2, test: (g) => (g.pattern ? g.pattern === '素色' : null) },
    ],
  },
  {
    key: 'cityboy', label: 'City Boy', en: 'City Boy',
    summary: '寬鬆舒適的街頭休閒：牛津襯衫、大學 T、卡其或寬褲、休閒鞋，藍色與卡其色系，條紋格紋都合適。',
    subs: {
      top: { shirt: 1, sweat: 1, tshirt: 0.8, longsleeve: 0.8, polo: 0.8, knit: 0.7, blouse: 0.5, tank: 0.4, sporttop: 0.4, croptop: 0.3, camisole: 0.2 },
      bottom: { chinos: 1, wide: 1, trousers: 0.9, jeans: 0.9, shorts: 0.7, culottes: 0.7, slacks: 0.6, joggers: 0.5, longskirt: 0.5, midiskirt: 0.5, pleated: 0.5, skirt: 0.4, miniskirt: 0.2, leggings: 0.1 },
      onepiece: { overalls: 1, jumpsuit: 0.9, shirtdress: 0.7, pinafore: 0.6, setup: 0.6, dress: 0.4, maxidress: 0.4, knitdress: 0.4, slipdress: 0.2 },
      shoes: { sneakers: 1, loafers: 0.7, boots: 0.6, running: 0.6, leather: 0.5, sandals: 0.5, slides: 0.4, mules: 0.4, flats: 0.4, heels: 0.1 },
      outer: { jacket: 1, denimjk: 0.9, shell: 0.9, cardigan: 0.8, vest: 0.8, coat: 0.7, down: 0.7, trench: 0.6, blazer: 0.5, leather: 0.4 },
    },
    colors: { neutral: 0.7, earth: 0.9, denim: 1, chromaticLow: 0.75, chromaticHigh: 0.4, multi: 0.3, blueBonus: true },
    fits: { Oversized: 1, 寬鬆: 1, 合身: 0.6, 修身: 0.2 },
    materials: { 棉: 1, 丹寧: 1, 尼龍: 0.8, 麻: 0.7, 亞麻: 0.7, 羊毛: 0.7, 針織: 0.7, 聚酯纖維: 0.6, 混紡: 0.6, 麂皮: 0.6, 皮革: 0.5, 喀什米爾: 0.5, 萊卡: 0.4, 絲: 0.3, 蕾絲: 0.2, 人造皮: 0.4 },
    patterns: { 條紋: 1, 素色: 0.75, 格紋: 0.9, '圖案／文字': 0.7, 拼接: 0.6, 點點: 0.5, 印花: 0.5, 迷彩: 0.5, 其他: 0.5, 花卉: 0.4 },
    formality: { 0: 0.1, 1: 0.7, 2: 1, 3: 0.7, 4: 0.2 },
    seasons: '四季皆可。',
    occasions: '日常、旅行、休閒；通勤（較休閒的職場）。',
    exclude: [
      { label: '極正式單品（正式程度：正式）', test: (g) => g.formality === '正式' },
    ],
    comboRules: [
      { label: '上下寬鬆的 City Boy 輪廓', delta: 8, test: (it) => { const t = it.find((g) => g.category === 'top'); const b = it.find((g) => g.category === 'bottom'); return !!(t && b && ['寬鬆', 'Oversized'].includes(t._fit) && ['寬鬆', 'Oversized'].includes(b._fit)); } },
    ],
    core: [
      { id: 'cb-top', label: '襯衫、大學 T 或 Polo', weight: 20, test: (g) => (g.category === 'top' ? (g.subcategory ? ['shirt', 'sweat', 'polo'].includes(g.subcategory) : null) : false) },
      { id: 'cb-bottom', label: '休閒直筒褲、卡其褲、寬褲或牛仔褲', weight: 20, test: (g) => (g.category === 'bottom' ? (g.subcategory ? ['chinos', 'wide', 'trousers', 'jeans'].includes(g.subcategory) : null) : has(g, 'onepiece', ['overalls'])) },
      { id: 'cb-shoes', label: '休閒鞋款（休閒鞋、樂福鞋、短靴）', weight: 15, test: (g) => (g.category === 'shoes' ? (g.subcategory ? ['sneakers', 'loafers', 'boots'].includes(g.subcategory) : null) : false) },
      { id: 'cb-relaxed', label: '寬鬆輪廓的上衣或外套', weight: 15, test: (g) => (g.category === 'top' || g.category === 'outer' ? fitIn(g, ['寬鬆', 'Oversized']) : false) },
      { id: 'cb-outer', label: '休閒外套（夾克、牛仔外套、機能外套、針織外套、背心）', weight: 15, test: (g) => (g.category === 'outer' ? (g.subcategory ? ['jacket', 'denimjk', 'shell', 'cardigan', 'vest'].includes(g.subcategory) : null) : false) },
      { id: 'cb-color', label: '藍色系、卡其或丹寧單品', weight: 15, test: (g) => colorIs(g, ['淺藍', '藍色', '海軍藍', '丹寧', '卡其']) || !!(g._c && g._c.kind === 'chromatic' && g._c.h >= 190 && g._c.h <= 245) },
    ],
  },
  {
    key: 'minimal', label: '日系極簡', en: 'Japanese minimal',
    summary: '線條乾淨、以白黑灰米為主的無彩配色，素面、簡潔的基本款與俐落鞋款。',
    subs: {
      top: { tshirt: 1, shirt: 1, knit: 0.9, longsleeve: 0.9, blouse: 0.8, polo: 0.7, tank: 0.6, sweat: 0.6, camisole: 0.5, croptop: 0.3, sporttop: 0.2 },
      bottom: { wide: 1, slacks: 1, trousers: 0.9, culottes: 0.9, longskirt: 0.9, midiskirt: 0.9, chinos: 0.8, pleated: 0.7, jeans: 0.6, skirt: 0.6, shorts: 0.4, miniskirt: 0.3, leggings: 0.3, joggers: 0.2 },
      onepiece: { shirtdress: 1, dress: 0.9, knitdress: 0.9, maxidress: 0.9, setup: 0.9, jumpsuit: 0.8, slipdress: 0.7, pinafore: 0.7, overalls: 0.4 },
      shoes: { loafers: 1, sneakers: 0.9, leather: 0.9, flats: 0.9, mules: 0.9, boots: 0.7, sandals: 0.6, heels: 0.5, slides: 0.4, running: 0.3 },
      outer: { coat: 1, trench: 0.9, cardigan: 0.9, blazer: 0.8, jacket: 0.6, shell: 0.5, down: 0.5, vest: 0.5, denimjk: 0.4, leather: 0.4 },
    },
    colors: { neutral: 1, earth: 0.8, denim: 0.5, chromaticLow: 0.4, chromaticHigh: 0.1, multi: 0 },
    fits: { 合身: 1, 寬鬆: 0.9, Oversized: 0.8, 修身: 0.7 },
    materials: { 棉: 1, 麻: 0.9, 亞麻: 0.9, 羊毛: 0.9, 針織: 0.8, 喀什米爾: 0.8, 絲: 0.7, 混紡: 0.7, 聚酯纖維: 0.6, 皮革: 0.6, 丹寧: 0.5, 尼龍: 0.5, 麂皮: 0.5, 萊卡: 0.4, 人造皮: 0.4, 蕾絲: 0.2 },
    patterns: { 素色: 1, 條紋: 0.5, 格紋: 0.3, 點點: 0.1, 印花: 0.1, 花卉: 0.1, '圖案／文字': 0.1, 拼接: 0.2, 其他: 0.2, 迷彩: 0 },
    formality: { 0: 0.1, 1: 0.4, 2: 1, 3: 0.9, 4: 0.6 },
    seasons: '四季皆可。',
    occasions: '日常、通勤、旅行。',
    exclude: [
      { label: '迷彩、印花或花卉圖案', test: (g) => ['迷彩', '印花', '花卉', '圖案／文字'].includes(g.pattern) },
      { label: '多色單品', test: (g) => !!(g.primaryColor && g.primaryColor.multi) },
    ],
    comboRules: [
      { label: '全身無彩或大地色', delta: 6, test: (it) => it.every((g) => g._c && (g._c.kind === 'neutral' || g._c.kind === 'earth')) },
      { label: '兩個以上鮮明色彩', delta: -10, test: (it) => it.filter((g) => g._c && g._c.kind === 'chromatic' && !g._c.low).length >= 2 },
    ],
    core: [
      { id: 'min-top', label: '白／黑／灰等無彩基本上衣', weight: 20, test: (g) => (g.category === 'top' ? (g.subcategory ? ['tshirt', 'shirt', 'knit', 'longsleeve', 'blouse'].includes(g.subcategory) && !!(g._c && g._c.kind === 'neutral') : null) : false) },
      { id: 'min-bottom', label: '低彩度直線下身（寬褲、西褲、長褲、長裙）', weight: 20, test: (g) => (g.category === 'bottom' ? (g.subcategory ? ['wide', 'slacks', 'trousers', 'culottes', 'longskirt', 'midiskirt'].includes(g.subcategory) && low(g) : null) : (g.category === 'onepiece' ? low(g) && ['shirtdress', 'dress', 'knitdress', 'maxidress'].includes(g.subcategory) : false)) },
      { id: 'min-shoes', label: '無彩簡約鞋款', weight: 20, test: (g) => (g.category === 'shoes' ? (g.subcategory ? ['sneakers', 'loafers', 'leather', 'flats', 'mules'].includes(g.subcategory) && !!(g._c && g._c.kind === 'neutral') : null) : false) },
      { id: 'min-plain', label: '素面單品為主（至少 3 件）', weight: 15, count: 3, test: (g) => (g.pattern ? g.pattern === '素色' : null) },
      { id: 'min-outer', label: '無彩或大地色外套', weight: 15, test: (g) => (g.category === 'outer' ? low(g) : false) },
      { id: 'min-palette', label: '衣櫥以低彩度為主（至少 60%）', weight: 10, ratio: 0.6, test: (g) => low(g) },
    ],
  },
  {
    key: 'oldmoney', label: '老錢風', en: 'Old money',
    summary: '經典低調：針織、Polo、牛津襯衫、有褶西褲或裙、樂福鞋與西裝外套；重視羊毛、喀什米爾、麻等質感材質。',
    subs: {
      top: { polo: 1, knit: 1, shirt: 1, blouse: 0.9, longsleeve: 0.6, camisole: 0.5, tshirt: 0.4, tank: 0.3, sweat: 0.3, croptop: 0.1, sporttop: 0 },
      bottom: { slacks: 1, pleated: 1, chinos: 0.9, midiskirt: 0.9, trousers: 0.8, skirt: 0.7, longskirt: 0.7, wide: 0.7, culottes: 0.6, shorts: 0.5, jeans: 0.4, miniskirt: 0.3, leggings: 0, joggers: 0 },
      onepiece: { shirtdress: 1, knitdress: 1, setup: 0.9, dress: 0.8, slipdress: 0.7, maxidress: 0.6, jumpsuit: 0.5, pinafore: 0.5, overalls: 0.1 },
      shoes: { loafers: 1, leather: 1, flats: 0.8, heels: 0.7, mules: 0.7, boots: 0.6, sneakers: 0.4, sandals: 0.4, running: 0, slides: 0 },
      outer: { blazer: 1, coat: 1, trench: 0.9, cardigan: 0.9, vest: 0.6, jacket: 0.5, down: 0.4, leather: 0.4, denimjk: 0.2, shell: 0.1 },
    },
    colors: { neutral: 0.8, earth: 1, denim: 0.4, chromaticLow: 0.85, chromaticHigh: 0.2, multi: 0.1 },
    fits: { 合身: 1, 寬鬆: 0.7, 修身: 0.7, Oversized: 0.3 },
    materials: { 羊毛: 1, 喀什米爾: 1, 絲: 1, 麻: 0.9, 亞麻: 0.9, 麂皮: 0.9, 針織: 0.8, 棉: 0.7, 皮革: 0.7, 混紡: 0.6, 蕾絲: 0.5, 丹寧: 0.4, 聚酯纖維: 0.3, 尼龍: 0.2, 人造皮: 0.2, 萊卡: 0.1 },
    patterns: { 素色: 1, 條紋: 0.9, 格紋: 0.8, 點點: 0.4, 花卉: 0.3, 印花: 0.2, 拼接: 0.2, 其他: 0.3, '圖案／文字': 0, 迷彩: 0 },
    formality: { 0: 0, 1: 0, 2: 0.6, 3: 1, 4: 1 },
    seasons: '四季皆可；夏季以麻與棉為主。',
    occasions: '通勤、約會、聚會、正式場合。',
    exclude: [
      { label: '圖案文字或迷彩', test: (g) => ['圖案／文字', '迷彩'].includes(g.pattern) },
      { label: '運動機能單品', test: (g) => anyCat(g, [['top', ['sporttop']], ['bottom', ['joggers', 'leggings']], ['shoes', ['running', 'slides']], ['outer', ['shell']]]) },
    ],
    comboRules: [
      { label: '含運動或居家單品', delta: -15, test: (it) => it.some((g) => g._formality !== null && g._formality <= 1) },
      { label: '經典低彩度配色', delta: 5, test: (it) => it.every(low) },
    ],
    core: [
      { id: 'om-top', label: '針織或 Polo 上衣（或針織洋裝）', weight: 20, test: (g) => (g.category === 'top' ? (g.subcategory ? ['polo', 'knit'].includes(g.subcategory) : null) : has(g, 'onepiece', ['knitdress'])) },
      { id: 'om-bottom', label: '有褶或合身西褲、卡其褲、中長裙', weight: 20, test: (g) => (g.category === 'bottom' ? (g.subcategory ? ['slacks', 'pleated', 'chinos', 'midiskirt', 'skirt'].includes(g.subcategory) : null) : has(g, 'onepiece', ['shirtdress', 'setup'])) },
      { id: 'om-shoes', label: '樂福鞋或皮鞋', weight: 20, test: (g) => (g.category === 'shoes' ? (g.subcategory ? ['loafers', 'leather'].includes(g.subcategory) : null) : false) },
      { id: 'om-material', label: '天然高質感材質（羊毛、喀什米爾、絲、麻、麂皮）', weight: 15, test: (g) => mat(g, ['羊毛', '喀什米爾', '絲', '麻', '亞麻', '麂皮']) },
      { id: 'om-outer', label: '西裝外套、大衣或風衣', weight: 15, test: (g) => (g.category === 'outer' ? (g.subcategory ? ['blazer', 'coat', 'trench'].includes(g.subcategory) : null) : false) },
      { id: 'om-color', label: '經典配色（海軍藍、米白、駝色、深棕、象牙等）', weight: 10, test: (g) => colorIs(g, ['海軍藍', '米白', '駝色', '深棕', '象牙', '白色', '卡其']) },
    ],
  },
  {
    key: 'outdoor', label: 'Urban Outdoor', en: 'Urban outdoor',
    summary: '機能與都會結合：防風外套、背心、機能長褲、慢跑鞋或短靴，軍綠、黑、卡其等耐看色，尼龍等機能材質。',
    subs: {
      top: { tshirt: 0.7, longsleeve: 0.75, sweat: 0.85, sporttop: 1, knit: 0.6, shirt: 0.6, tank: 0.6, polo: 0.5, croptop: 0.4, blouse: 0.2, camisole: 0.2 },
      bottom: { joggers: 1, trousers: 0.9, shorts: 0.9, chinos: 0.8, wide: 0.8, jeans: 0.7, leggings: 0.6, culottes: 0.5, slacks: 0.3, skirt: 0.3, midiskirt: 0.3, longskirt: 0.3, pleated: 0.2, miniskirt: 0.2 },
      onepiece: { jumpsuit: 1, overalls: 1, dress: 0.3, maxidress: 0.3, shirtdress: 0.3, knitdress: 0.2, pinafore: 0.3, setup: 0.3, slipdress: 0.1 },
      shoes: { running: 1, boots: 1, sneakers: 0.9, sandals: 0.7, slides: 0.5, loafers: 0.2, leather: 0.2, flats: 0.2, mules: 0.2, heels: 0 },
      outer: { shell: 1, down: 1, vest: 1, jacket: 0.9, denimjk: 0.5, coat: 0.5, cardigan: 0.4, leather: 0.4, trench: 0.4, blazer: 0.1 },
    },
    colors: { neutral: 0.7, earth: 1, denim: 0.5, chromaticLow: 0.7, chromaticHigh: 0.6, multi: 0.4 },
    fits: { 寬鬆: 1, Oversized: 0.9, 合身: 0.8, 修身: 0.5 },
    materials: { 尼龍: 1, 聚酯纖維: 1, 棉: 0.8, 萊卡: 0.8, 羊毛: 0.6, 混紡: 0.6, 丹寧: 0.5, 麻: 0.5, 亞麻: 0.5, 皮革: 0.5, 針織: 0.5, 麂皮: 0.4, 喀什米爾: 0.3, 人造皮: 0.3, 絲: 0.1, 蕾絲: 0.1 },
    patterns: { 迷彩: 1, 素色: 0.7, 拼接: 0.8, '圖案／文字': 0.7, 條紋: 0.6, 格紋: 0.6, 印花: 0.5, 其他: 0.5, 花卉: 0.3, 點點: 0.3 },
    formality: { 0: 0.2, 1: 1, 2: 1, 3: 0.4, 4: 0 },
    seasons: '四季；秋冬加入羽絨或防風外套。',
    occasions: '日常、旅行、運動、休閒。',
    exclude: [
      { label: '極正式單品（正式程度：正式）', test: (g) => g.formality === '正式' },
      { label: '高跟鞋', test: (g) => has(g, 'shoes', ['heels']) },
    ],
    comboRules: [
      { label: '具機能感單品', delta: 8, test: (it) => it.some((g) => anyCat(g, [['top', ['sporttop']], ['bottom', ['joggers']], ['shoes', ['running', 'boots']]]) || (g.material && /尼龍|聚酯/.test(g.material))) },
    ],
    core: [
      { id: 'uo-outer', label: '機能外套（防風、羽絨、背心）', weight: 25, test: (g) => (g.category === 'outer' ? (g.subcategory ? ['shell', 'down', 'vest'].includes(g.subcategory) : null) : false) },
      { id: 'uo-bottom', label: '機能或休閒長褲／短褲', weight: 15, test: (g) => (g.category === 'bottom' ? (g.subcategory ? ['joggers', 'trousers', 'shorts', 'chinos'].includes(g.subcategory) : null) : has(g, 'onepiece', ['jumpsuit', 'overalls'])) },
      { id: 'uo-shoes', label: '戶外鞋款（慢跑鞋、短靴）', weight: 20, test: (g) => (g.category === 'shoes' ? (g.subcategory ? ['running', 'boots'].includes(g.subcategory) : null) : false) },
      { id: 'uo-material', label: '機能材質（尼龍、聚酯纖維）', weight: 15, test: (g) => mat(g, ['尼龍', '聚酯纖維']) },
      { id: 'uo-color', label: '大地或軍綠色系', weight: 15, test: (g) => !!(g._c && g._c.kind === 'earth') || colorIs(g, ['軍綠', '橄欖', '卡其']) },
      { id: 'uo-top', label: '耐穿基本上衣（T 恤、長袖、大學 T、運動上衣）', weight: 10, test: (g) => (g.category === 'top' ? (g.subcategory ? ['tshirt', 'longsleeve', 'sweat', 'sporttop'].includes(g.subcategory) : null) : false) },
    ],
  },
  {
    key: 'smart', label: 'Smart Casual', en: 'Smart casual',
    summary: '介於正式與休閒之間：襯衫或針織配卡其褲／西褲，樂福鞋或簡約休閒鞋，西裝外套作為層次。',
    subs: {
      top: { shirt: 1, knit: 1, polo: 0.9, blouse: 0.9, tshirt: 0.7, longsleeve: 0.7, camisole: 0.4, sweat: 0.3, tank: 0.2, croptop: 0.1, sporttop: 0 },
      bottom: { chinos: 1, slacks: 1, trousers: 0.9, pleated: 0.8, midiskirt: 0.8, wide: 0.7, skirt: 0.7, jeans: 0.6, longskirt: 0.6, culottes: 0.6, miniskirt: 0.3, shorts: 0.2, joggers: 0.1, leggings: 0 },
      onepiece: { shirtdress: 1, setup: 1, dress: 0.8, knitdress: 0.8, jumpsuit: 0.7, slipdress: 0.5, maxidress: 0.5, pinafore: 0.4, overalls: 0.1 },
      shoes: { loafers: 1, leather: 1, flats: 0.8, sneakers: 0.7, mules: 0.7, boots: 0.7, heels: 0.6, sandals: 0.3, running: 0.1, slides: 0 },
      outer: { blazer: 1, coat: 0.8, trench: 0.8, cardigan: 0.8, jacket: 0.6, vest: 0.5, leather: 0.5, denimjk: 0.3, down: 0.3, shell: 0.2 },
    },
    colors: { neutral: 0.85, earth: 0.9, denim: 0.7, chromaticLow: 0.8, chromaticHigh: 0.3, multi: 0.2 },
    fits: { 合身: 1, 修身: 0.8, 寬鬆: 0.7, Oversized: 0.4 },
    materials: { 羊毛: 0.9, 棉: 0.9, 喀什米爾: 0.9, 麻: 0.8, 亞麻: 0.8, 絲: 0.8, 針織: 0.8, 麂皮: 0.8, 混紡: 0.7, 皮革: 0.7, 丹寧: 0.6, 聚酯纖維: 0.5, 蕾絲: 0.4, 人造皮: 0.4, 尼龍: 0.3, 萊卡: 0.3 },
    patterns: { 素色: 1, 條紋: 0.8, 格紋: 0.8, 點點: 0.5, 印花: 0.4, 花卉: 0.4, 其他: 0.4, 拼接: 0.3, '圖案／文字': 0.2, 迷彩: 0.1 },
    formality: { 0: 0, 1: 0.1, 2: 0.8, 3: 1, 4: 0.7 },
    seasons: '四季皆可。',
    occasions: '通勤、約會、聚會。',
    exclude: [
      { label: '運動或居家單品', test: (g) => g._formality !== null && g._formality <= 1 },
    ],
    comboRules: [
      { label: '正式與休閒單品混搭', delta: 8, test: (it) => it.some((g) => g._formality !== null && g._formality >= 3) && it.some((g) => g._formality !== null && g._formality <= 2) },
      { label: '缺少任何輕正式元素', delta: -8, test: (it) => it.every((g) => g._formality !== null && g._formality <= 2) },
    ],
    core: [
      { id: 'sc-outer', label: '西裝外套或俐落外套（大衣、風衣）', weight: 20, test: (g) => (g.category === 'outer' ? (g.subcategory ? ['blazer', 'coat', 'trench'].includes(g.subcategory) : null) : false) },
      { id: 'sc-top', label: '襯衫、針織、Polo 或女衫', weight: 20, test: (g) => (g.category === 'top' ? (g.subcategory ? ['shirt', 'knit', 'polo', 'blouse'].includes(g.subcategory) : null) : has(g, 'onepiece', ['shirtdress', 'setup'])) },
      { id: 'sc-bottom', label: '卡其褲、西褲、長褲或中長裙', weight: 20, test: (g) => (g.category === 'bottom' ? (g.subcategory ? ['chinos', 'slacks', 'trousers', 'pleated', 'midiskirt', 'skirt'].includes(g.subcategory) : null) : false) },
      { id: 'sc-shoes', label: '樂福鞋、皮鞋（或無彩簡約休閒鞋）', weight: 20, test: (g) => (g.category === 'shoes' ? (g.subcategory ? ['loafers', 'leather', 'flats'].includes(g.subcategory) || (g.subcategory === 'sneakers' && !!(g._c && g._c.kind === 'neutral')) : null) : false) },
      { id: 'sc-fit', label: '合身俐落的輪廓', weight: 10, test: (g) => (g.category === 'top' || g.category === 'bottom' ? fitIn(g, ['合身', '修身']) : false) },
      { id: 'sc-palette', label: '低彩度主色（至少 50%）', weight: 10, ratio: 0.5, test: (g) => low(g) },
    ],
  },
];
export const STYLE_BY_KEY = Object.fromEntries(STYLES.map((s) => [s.key, s]));
export const STYLE_BY_LABEL = Object.fromEntries(STYLES.map((s) => [s.label, s]));

/* ------------------------------------------------------------------------- */
/* Generic garment feature library — specs (not products) for gap suggestions  */
/* ------------------------------------------------------------------------- */
// assumptions: the attributes a simulated candidate is given. Seasons are an explicit assumption.
const ALL = ['春', '夏', '秋', '冬'];
const AW = ['春', '秋', '冬'];
const SS = ['春', '夏', '秋'];
export const GAP_LIBRARY = [
  // tops
  { key: 'tee-white', name: '白色素面 T 恤', category: 'top', subcategory: 'tshirt', color: ['白色', '#F7F6F2'], fit: '合身', pattern: '素色', material: '棉', formality: '休閒', seasons: ALL },
  { key: 'tee-black-ls', name: '黑色素面長袖上衣', category: 'top', subcategory: 'longsleeve', color: ['黑色', '#2A2B29'], fit: '合身', pattern: '素色', material: '棉', formality: '休閒', seasons: ALL },
  { key: 'shirt-oxford-blue', name: '霧藍牛津襯衫', category: 'top', subcategory: 'shirt', color: ['淺藍', '#A9BDD0'], fit: '寬鬆', pattern: '素色', material: '棉', formality: '休閒', seasons: ALL },
  { key: 'shirt-white-relaxed', name: '白色寬版襯衫', category: 'top', subcategory: 'shirt', color: ['白色', '#F7F6F2'], fit: '寬鬆', pattern: '素色', material: '棉', formality: '輕正式', seasons: ALL },
  { key: 'knit-ecru', name: '米白羊毛針織衫', category: 'top', subcategory: 'knit', color: ['米白', '#ECE5D5'], fit: '寬鬆', pattern: '素色', material: '羊毛', formality: '休閒', seasons: AW },
  { key: 'knit-charcoal-fine', name: '深灰細針織上衣', category: 'top', subcategory: 'knit', color: ['炭灰', '#55585A'], fit: '合身', pattern: '素色', material: '羊毛', formality: '輕正式', seasons: AW },
  { key: 'polo-navy-knit', name: '海軍藍針織 Polo', category: 'top', subcategory: 'polo', color: ['海軍藍', '#2F3B52'], fit: '合身', pattern: '素色', material: '針織', formality: '輕正式', seasons: SS },
  { key: 'sweat-grey', name: '灰色寬版大學 T', category: 'top', subcategory: 'sweat', color: ['灰色', '#8E8F8B'], fit: '寬鬆', pattern: '素色', material: '棉', formality: '休閒', seasons: AW },
  { key: 'stripe-ls', name: '條紋長袖上衣', category: 'top', subcategory: 'longsleeve', color: ['白色', '#F7F6F2'], fit: '寬鬆', pattern: '條紋', material: '棉', formality: '休閒', seasons: ALL },
  { key: 'blouse-ivory', name: '象牙白絲質女衫', category: 'top', subcategory: 'blouse', color: ['象牙', '#E6DCC6'], fit: '合身', pattern: '素色', material: '絲', formality: '輕正式', seasons: ALL },
  { key: 'sporttop-black', name: '黑色機能短袖上衣', category: 'top', subcategory: 'sporttop', color: ['黑色', '#2A2B29'], fit: '合身', pattern: '素色', material: '聚酯纖維', formality: '運動', seasons: SS },
  // bottoms
  { key: 'slacks-charcoal-pleat', name: '炭灰色打褶西褲', category: 'bottom', subcategory: 'slacks', color: ['炭灰', '#55585A'], fit: '寬鬆', pattern: '素色', material: '羊毛混紡', formality: '輕正式', seasons: AW },
  { key: 'chinos-khaki', name: '卡其直筒休閒褲', category: 'bottom', subcategory: 'chinos', color: ['卡其', '#B0A184'], fit: '寬鬆', pattern: '素色', material: '棉', formality: '休閒', seasons: ALL },
  { key: 'jeans-indigo', name: '深藍原色直筒牛仔褲', category: 'bottom', subcategory: 'jeans', color: ['丹寧', '#526070'], fit: '合身', pattern: '素色', material: '丹寧', formality: '休閒', seasons: ALL },
  { key: 'wide-black', name: '黑色垂墜寬褲', category: 'bottom', subcategory: 'wide', color: ['黑色', '#2A2B29'], fit: '寬鬆', pattern: '素色', material: '聚酯纖維', formality: '休閒', seasons: ALL },
  { key: 'pleated-beige-midi', name: '米色百褶中長裙', category: 'bottom', subcategory: 'pleated', color: ['米白', '#ECE5D5'], fit: '寬鬆', pattern: '素色', material: '聚酯纖維', formality: '輕正式', seasons: SS },
  { key: 'longskirt-brown', name: '深棕長裙', category: 'bottom', subcategory: 'longskirt', color: ['深棕', '#5A4030'], fit: '寬鬆', pattern: '素色', material: '羊毛', formality: '休閒', seasons: AW },
  { key: 'joggers-olive', name: '軍綠機能長褲', category: 'bottom', subcategory: 'joggers', color: ['軍綠', '#6B7256'], fit: '寬鬆', pattern: '素色', material: '尼龍', formality: '運動', seasons: ALL },
  { key: 'shorts-khaki', name: '卡其休閒短褲', category: 'bottom', subcategory: 'shorts', color: ['卡其', '#B0A184'], fit: '寬鬆', pattern: '素色', material: '棉', formality: '休閒', seasons: ['夏'] },
  // one-piece
  { key: 'shirtdress-ecru', name: '米白襯衫洋裝', category: 'onepiece', subcategory: 'shirtdress', color: ['米白', '#ECE5D5'], fit: '寬鬆', pattern: '素色', material: '棉', formality: '輕正式', seasons: SS },
  { key: 'knitdress-black', name: '黑色針織洋裝', category: 'onepiece', subcategory: 'knitdress', color: ['黑色', '#2A2B29'], fit: '合身', pattern: '素色', material: '針織', formality: '輕正式', seasons: AW },
  { key: 'overalls-denim', name: '丹寧吊帶褲', category: 'onepiece', subcategory: 'overalls', color: ['丹寧', '#526070'], fit: '寬鬆', pattern: '素色', material: '丹寧', formality: '休閒', seasons: ALL },
  // outer
  { key: 'blazer-navy', name: '深藍西裝外套', category: 'outer', subcategory: 'blazer', color: ['海軍藍', '#2F3B52'], fit: '合身', pattern: '素色', material: '羊毛', formality: '輕正式', seasons: AW },
  { key: 'coat-camel', name: '駝色長大衣', category: 'outer', subcategory: 'coat', color: ['駝色', '#B58C5E'], fit: '寬鬆', pattern: '素色', material: '羊毛', formality: '輕正式', seasons: ['秋', '冬'] },
  { key: 'trench-khaki', name: '卡其風衣', category: 'outer', subcategory: 'trench', color: ['卡其', '#B0A184'], fit: '寬鬆', pattern: '素色', material: '棉', formality: '輕正式', seasons: ['春', '秋'] },
  { key: 'cardigan-grey', name: '灰色針織外套', category: 'outer', subcategory: 'cardigan', color: ['灰色', '#8E8F8B'], fit: '寬鬆', pattern: '素色', material: '針織', formality: '休閒', seasons: AW },
  { key: 'shell-black', name: '黑色機能防風外套', category: 'outer', subcategory: 'shell', color: ['黑色', '#2A2B29'], fit: '寬鬆', pattern: '素色', material: '尼龍', formality: '運動', seasons: AW },
  { key: 'vest-olive', name: '軍綠戶外背心', category: 'outer', subcategory: 'vest', color: ['軍綠', '#6B7256'], fit: '寬鬆', pattern: '素色', material: '尼龍', formality: '休閒', seasons: AW },
  { key: 'denimjk-indigo', name: '丹寧夾克', category: 'outer', subcategory: 'denimjk', color: ['丹寧', '#526070'], fit: '寬鬆', pattern: '素色', material: '丹寧', formality: '休閒', seasons: ['春', '秋'] },
  // shoes
  { key: 'loafers-black', name: '黑色樂福鞋', category: 'shoes', subcategory: 'loafers', color: ['黑色', '#2A2B29'], pattern: '素色', material: '皮革', formality: '輕正式', seasons: ALL },
  { key: 'leather-brown', name: '深棕皮鞋', category: 'shoes', subcategory: 'leather', color: ['深棕', '#5A4030'], pattern: '素色', material: '皮革', formality: '輕正式', seasons: ALL },
  { key: 'sneakers-white', name: '白色簡約休閒鞋', category: 'shoes', subcategory: 'sneakers', color: ['白色', '#F7F6F2'], pattern: '素色', material: '皮革', formality: '休閒', seasons: ALL },
  { key: 'running-grey', name: '灰色慢跑鞋', category: 'shoes', subcategory: 'running', color: ['灰色', '#8E8F8B'], pattern: '素色', material: '尼龍', formality: '運動', seasons: ALL },
  { key: 'boots-brown', name: '深棕短靴', category: 'shoes', subcategory: 'boots', color: ['深棕', '#5A4030'], pattern: '素色', material: '皮革', formality: '休閒', seasons: AW },
  { key: 'flats-ecru', name: '米白平底鞋', category: 'shoes', subcategory: 'flats', color: ['米白', '#ECE5D5'], pattern: '素色', material: '皮革', formality: '輕正式', seasons: SS },
];
