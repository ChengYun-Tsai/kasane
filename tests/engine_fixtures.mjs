// Deterministic fixtures for the KASANE. engine tests (no randomness; ids are stable)
export const PID = '11111111-1111-4111-8111-111111111111';
export const PID2 = '22222222-2222-4222-8222-222222222222';
const HEX = {
  白色: '#F7F6F2', 米白: '#ECE5D5', 象牙: '#E6DCC6', 淺灰: '#C9C9C4', 灰色: '#8E8F8B', 炭灰: '#55585A', 黑色: '#2A2B29',
  卡其: '#B0A184', 駝色: '#B58C5E', 棕色: '#88664D', 深棕: '#5A4030', 海軍藍: '#2F3B52', 藍色: '#4E6E96', 淺藍: '#A9BDD0',
  丹寧: '#526070', 綠色: '#5E7D5A', 軍綠: '#6B7256', 橄欖: '#7F7A4A', 酒紅: '#6E2D35', 紅色: '#B5463F', 粉色: '#E3B8B5',
  紫色: '#7C6A8E', 黃色: '#E2C46B', 橘色: '#D58A4E', 銀色: '#BFC1C2', 金色: '#C2A15A', 裸膚: '#D8B9A0',
};
const ALL = ['春', '夏', '秋', '冬'];

export function idFor(prefix, n) {
  const hex = Buffer.from(prefix).toString('hex').padEnd(8, '0').slice(0, 8);
  return `${hex}-0000-4000-8000-${String(n).padStart(12, '0')}`;
}

/** Garment factory. Unspecified optional fields stay empty (never assumed). */
export function G(tag, n, category, subcategory, color, extra = {}, pid = PID) {
  const multi = color === '多色';
  return {
    id: idFor(tag, n), profileId: pid, label: `${tag}${n}`, name: extra.name || '', category, subcategory,
    primaryColor: multi ? { name: '多色', hex: '#B19B80', multi: true } : { name: color, hex: HEX[color] }, secondaryColors: [],
    fit: null, length: null, pattern: '素色', material: '', thickness: null, seasons: [...ALL], formality: null, styleTags: [],
    status: 'active', price: null,
    analysis: { includeInOutfits: !['intimate', 'lounge'].includes(category), includeInTryOn: category !== 'intimate', overridden: false },
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', ...extra,
  };
}

/* Case A — 日系大人系 + 日系極簡 */
export function caseA() {
  return [
    G('A', 1, 'top', 'knit', '米白', { name: '米白羊毛針織衫', fit: '寬鬆', material: '羊毛' }),
    G('A', 2, 'top', 'shirt', '白色', { name: '白色棉襯衫', fit: '合身', material: '棉' }),
    G('A', 3, 'top', 'longsleeve', '炭灰', { name: '炭灰長袖上衣', fit: '合身', material: '棉' }),
    G('A', 4, 'bottom', 'wide', '黑色', { name: '黑色寬褲', fit: '寬鬆', material: '聚酯纖維' }),
    G('A', 5, 'bottom', 'midiskirt', '駝色', { name: '駝色中長裙', fit: '寬鬆', material: '羊毛' }),
    G('A', 6, 'bottom', 'jeans', '丹寧', { name: '丹寧直筒褲', fit: '合身', material: '丹寧' }),
    G('A', 7, 'shoes', 'loafers', '黑色', { name: '黑色樂福鞋', material: '皮革' }),
    G('A', 8, 'shoes', 'sneakers', '白色', { name: '白色簡約休閒鞋', material: '皮革' }),
    G('A', 9, 'outer', 'cardigan', '灰色', { name: '灰色針織外套', fit: '寬鬆', material: '針織' }),
    G('A', 10, 'top', 'tshirt', '紅色', { name: '紅色印花 T 恤', fit: '合身', pattern: '印花', material: '棉' }),
    G('A', 11, 'shoes', 'running', '黑色', { name: '黑色慢跑鞋', material: '尼龍', formality: '運動' }),
  ];
}

/* Case B — City Boy + Smart Casual (no tailored outer on purpose) */
export function caseB() {
  return [
    G('B', 1, 'top', 'shirt', '淺藍', { name: '霧藍牛津襯衫', fit: '寬鬆', material: '棉' }),
    G('B', 2, 'top', 'sweat', '灰色', { name: '灰色大學 T', fit: '寬鬆', material: '棉' }),
    G('B', 3, 'top', 'polo', '海軍藍', { name: '海軍藍針織 Polo', fit: '合身', material: '針織', formality: '輕正式' }),
    G('B', 4, 'bottom', 'chinos', '卡其', { name: '卡其休閒褲', fit: '寬鬆', material: '棉' }),
    G('B', 5, 'bottom', 'slacks', '炭灰', { name: '炭灰西裝褲', fit: '合身', material: '羊毛', formality: '輕正式' }),
    G('B', 6, 'bottom', 'jeans', '丹寧', { name: '寬版牛仔褲', fit: '寬鬆', material: '丹寧' }),
    G('B', 7, 'shoes', 'sneakers', '白色', { name: '白色休閒鞋', material: '帆布' }),
    G('B', 8, 'shoes', 'leather', '深棕', { name: '深棕皮鞋', material: '皮革', formality: '輕正式' }),
    G('B', 9, 'outer', 'denimjk', '丹寧', { name: '丹寧夾克', fit: '寬鬆', material: '丹寧' }),
  ];
}

/* Case C — skirts, dresses, women's pieces */
export function caseC() {
  return [
    G('C', 1, 'top', 'blouse', '象牙', { name: '象牙白絲質女衫', fit: '合身', material: '絲', formality: '輕正式' }),
    G('C', 2, 'top', 'knit', '黑色', { name: '黑色針織上衣', fit: '合身', material: '針織' }),
    G('C', 3, 'top', 'camisole', '粉色', { name: '粉色細肩帶上衣', fit: '合身', material: '聚酯纖維', seasons: ['夏'] }),
    G('C', 4, 'bottom', 'pleated', '米白', { name: '米色百褶中長裙', material: '聚酯纖維' }),
    G('C', 5, 'bottom', 'longskirt', '深棕', { name: '深棕長裙', fit: '寬鬆', material: '羊毛', seasons: ['秋', '冬'] }),
    G('C', 6, 'bottom', 'miniskirt', '黑色', { name: '黑色短裙', fit: '合身', material: '聚酯纖維' }),
    G('C', 7, 'onepiece', 'knitdress', '黑色', { name: '黑色針織洋裝', fit: '合身', material: '針織', seasons: ['秋', '冬'] }),
    G('C', 8, 'onepiece', 'shirtdress', '米白', { name: '米白襯衫洋裝', fit: '寬鬆', material: '棉' }),
    G('C', 9, 'onepiece', 'dress', '紅色', { name: '紅色花卉洋裝', fit: '合身', pattern: '花卉', material: '聚酯纖維', seasons: ['春', '夏'] }),
    G('C', 10, 'shoes', 'flats', '米白', { name: '米白平底鞋', material: '皮革' }),
    G('C', 11, 'shoes', 'heels', '黑色', { name: '黑色高跟鞋', material: '皮革', formality: '正式' }),
    G('C', 12, 'shoes', 'sneakers', '白色', { name: '白色休閒鞋', material: '皮革' }),
    G('C', 13, 'outer', 'coat', '駝色', { name: '駝色長大衣', fit: '寬鬆', material: '羊毛', seasons: ['秋', '冬'] }),
    G('C', 14, 'bottom', 'joggers', '黑色', { name: '黑色運動褲', material: '聚酯纖維', formality: '運動' }),
  ];
}

/* The 30-item acceptance wardrobe */
export function wardrobe30() {
  const w = [
    // 3 × 2 × 2 core (complete data) — "K" group
    G('K', 1, 'top', 'tshirt', '白色', { fit: '合身', material: '棉' }),
    G('K', 2, 'top', 'shirt', '淺藍', { fit: '寬鬆', material: '棉' }),
    G('K', 3, 'top', 'knit', '米白', { fit: '寬鬆', material: '羊毛' }),
    G('K', 4, 'bottom', 'wide', '黑色', { fit: '寬鬆', material: '聚酯纖維' }),
    G('K', 5, 'bottom', 'chinos', '卡其', { fit: '寬鬆', material: '棉' }),
    G('K', 6, 'shoes', 'sneakers', '白色', { material: '皮革' }),
    G('K', 7, 'shoes', 'loafers', '黑色', { material: '皮革' }),
    // one-pieces
    G('W', 1, 'onepiece', 'shirtdress', '米白', { fit: '寬鬆', material: '棉' }),
    G('W', 2, 'onepiece', 'knitdress', '黑色', { fit: '合身', material: '針織', seasons: ['秋', '冬'] }),
    // outer & accessories (extensions only)
    G('W', 3, 'outer', 'coat', '駝色', { fit: '寬鬆', material: '羊毛', seasons: ['秋', '冬'] }),
    G('W', 4, 'outer', 'blazer', '海軍藍', { fit: '合身', material: '羊毛', formality: '輕正式' }),
    G('W', 5, 'accessory', 'bag', '黑色', { material: '皮革' }),
    G('W', 6, 'accessory', 'watch', '銀色'),
    // excluded by default / settings
    G('X', 1, 'intimate', 'bra', '裸膚', {}),
    G('X', 2, 'intimate', 'briefs', '黑色', {}),
    G('X', 3, 'lounge', 'pajamas', '淺灰', {}),
    G('X', 4, 'lounge', 'loungepants', '灰色', {}),
    G('X', 5, 'top', 'tshirt', '黑色', { fit: '合身', status: 'archived' }),
    G('X', 6, 'bottom', 'jeans', '丹寧', { fit: '合身', analysis: { includeInOutfits: false, includeInTryOn: true, overridden: true } }),
    // pending-data pieces (no fit, no seasons)
    G('P', 1, 'top', 'other', '灰色', { seasons: [], pattern: null }),
    G('P', 2, 'bottom', 'skirt', '黑色', { seasons: [] }),
    // more variety
    G('V', 1, 'top', 'polo', '海軍藍', { fit: '合身', material: '針織', formality: '輕正式' }),
    G('V', 2, 'bottom', 'slacks', '炭灰', { fit: '合身', material: '羊毛', formality: '輕正式' }),
    G('V', 3, 'shoes', 'leather', '深棕', { material: '皮革', formality: '輕正式' }),
    G('V', 4, 'top', 'sporttop', '黑色', { fit: '合身', material: '聚酯纖維', formality: '運動', seasons: ['夏'] }),
    G('V', 5, 'bottom', 'joggers', '軍綠', { material: '尼龍', formality: '運動' }),
    G('V', 6, 'shoes', 'running', '灰色', { material: '尼龍', formality: '運動' }),
    G('V', 7, 'outer', 'shell', '黑色', { fit: '寬鬆', material: '尼龍', seasons: ['春', '秋', '冬'] }),
    G('V', 8, 'top', 'tshirt', '多色', { fit: '寬鬆', pattern: '圖案／文字', material: '棉' }),
    G('V', 9, 'shoes', 'heels', '黑色', { material: '皮革', formality: '正式' }),
  ];
  return w;
}

/** Synthetic larger wardrobes for performance (deterministic). */
export function syntheticWardrobe(n, pid = PID) {
  const plan = [
    ['top', ['tshirt', 'shirt', 'knit', 'polo', 'longsleeve', 'sweat', 'blouse'], 0.3],
    ['bottom', ['wide', 'chinos', 'jeans', 'slacks', 'midiskirt', 'pleated', 'trousers'], 0.25],
    ['onepiece', ['dress', 'shirtdress', 'knitdress', 'jumpsuit'], 0.08],
    ['shoes', ['sneakers', 'loafers', 'leather', 'boots', 'flats', 'running'], 0.15],
    ['outer', ['coat', 'blazer', 'cardigan', 'jacket', 'shell', 'trench'], 0.1],
    ['accessory', ['bag', 'hat', 'belt', 'watch', 'scarf'], 0.07],
    ['intimate', ['bra', 'briefs'], 0.025],
    ['lounge', ['pajamas'], 0.025],
  ];
  const colors = Object.keys(HEX);
  const fits = ['修身', '合身', '寬鬆', 'Oversized', null];
  const out = [];
  let k = 0;
  for (const [cat, subs, share] of plan) {
    const m = Math.round(n * share);
    for (let i = 0; i < m; i += 1) {
      k += 1;
      out.push(G('S', k, cat, subs[i % subs.length], colors[(i * 7 + k) % colors.length], {
        fit: ['shoes', 'accessory'].includes(cat) ? null : fits[(i * 3 + k) % fits.length],
        material: ['棉', '羊毛', '聚酯纖維', '麻', '皮革', ''][k % 6],
        seasons: k % 9 === 0 ? [] : k % 4 === 0 ? ['秋', '冬'] : ['春', '夏', '秋', '冬'],
        pattern: k % 11 === 0 ? '條紋' : '素色',
      }, pid));
    }
  }
  while (out.length < n) { k += 1; out.push(G('S', k, 'top', 'tshirt', '白色', { fit: '合身' }, pid)); }
  return out.slice(0, n);
}
