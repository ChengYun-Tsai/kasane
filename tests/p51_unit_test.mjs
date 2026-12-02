// KASANE. Phase 5.1 — unit tests: Taiwan Traditional conversion + city list, wardrobe grouping order,
// per-garment style estimate (rule based), new garment fields, backup v5 constants.
// Node ≥ 18. Usage: node tests/p51_unit_test.mjs [--json out.json]
import { writeFileSync } from 'node:fs';
import { toTW, simplifiedChars, TAIWAN_CITIES, matchTaiwanCities } from '../js/zhtw.js';
import { estimateStyles, missingForEstimate, SUIT_MIN } from '../js/styleestimate.js';
import { prepareGarment } from '../js/engine/engine.js';
import { STYLES } from '../js/engine/rules.js';
import { groupCompare, normaliseGarment, normaliseImageEdit, SORTS, CATEGORIES } from '../js/models.js';
import { BACKUP_FORMAT_VERSION } from '../js/backup.js';

const results = []; let cur;
async function test(id, name, fn) { cur = { id, name, ok: true, checks: [] }; try { await fn(); } catch (e) { cur.ok = false; cur.checks.push(`EXC ${e.stack}`); } results.push(cur); console.log(`${cur.ok ? 'PASS' : 'FAIL'} ${id} ${name}${cur.ok ? '' : `\n   ${cur.checks.filter((c) => !c.startsWith('✓')).join('\n   ')}`}`); }
const check = (c, m) => { cur.checks.push(`${c ? '✓' : '✗'} ${m}`); if (!c) cur.ok = false; };
const PID = '51111111-1111-4111-8111-111111111111';
const IMG = { imageAssetId: '11111111-1111-4111-8111-111111111111', thumbAssetId: '21111111-1111-4111-8111-111111111111' };

await test('N01', 'Simplified place names → Taiwan Traditional, Taiwan usual names', () => {
  const cases = { 东京都: '東京都', 纽约: '紐約', 悉尼: '雪梨', 新西兰: '紐西蘭', 澳大利亚: '澳洲', 意大利: '義大利', 伊斯坦布尔: '伊斯坦堡', 巴塞罗那: '巴塞隆納', 洛杉矶: '洛杉磯',
    里斯本: '里斯本', 冲绳县: '沖繩縣', 中华人民共和国: '中國', 大韩民国: '韓國', 台湾: '臺灣', 台北市: '臺北市', 胡志明市: '胡志明市', 首尔特别市: '首爾特別市', 印度尼西亚: '印尼', 迪拜: '杜拜' };
  for (const [s, t] of Object.entries(cases)) check(toTW(s) === t, `${s} → ${toTW(s)} (expected ${t})`);
  const many = ['法兰克福', '维也纳', '马来西亚', '广州市', '香港特别行政区', '澳门', '加利福尼亚州', '维多利亚州', '新南威尔士州', '墨尔本', '温哥华', '曼彻斯特', '爱丁堡', '马尼拉', '吉隆坡', '槟城', '岘港', '济州'];
  check(many.every((s) => simplifiedChars(toTW(s)).length === 0), 'no Simplified characters left in 18 more names');
  check(toTW('Paris') === 'Paris' && toTW('UNIQLO 東京') === 'UNIQLO 東京', 'Latin text and Traditional text unchanged');
});
await test('N02', 'built-in Taiwan list: 22 counties/cities, Traditional, inside Taiwan', () => {
  check(TAIWAN_CITIES.length === 22 && new Set(TAIWAN_CITIES.map((c) => c.name)).size === 22, '22 unique entries');
  check(TAIWAN_CITIES.every((c) => simplifiedChars(c.name).length === 0 && /[市縣]$/.test(c.name)), 'all names Traditional, ending in 市/縣');
  check(TAIWAN_CITIES.every((c) => c.latitude > 21.8 && c.latitude < 26.4 && c.longitude > 118 && c.longitude < 122.1 && c.timezone === 'Asia/Taipei'), 'coordinates inside Taiwan (incl. Kinmen, Matsu)');
  check(matchTaiwanCities('台北')[0].name === '臺北市' && matchTaiwanCities('新竹').length === 2 && matchTaiwanCities('Hualien')[0].name === '花蓮縣' && matchTaiwanCities('臺東縣')[0].name === '臺東縣', '台／臺, 市／縣 and English queries');
});
await test('N03', 'city search: Taiwan in Chinese answered locally; outside results converted; Taiwan duplicates folded', async () => {
  const { searchCity } = await import('../js/weather/weather.js');
  let calls = 0; let lastUrl = '';
  globalThis.fetch = async (u) => { calls += 1; lastUrl = String(u); return { ok: true, status: 200, json: async () => ({ results: [
    { name: '台北市', admin1: '台湾省', country: '中华民国', country_code: 'TW', latitude: 25.05, longitude: 121.53, timezone: 'Asia/Taipei' },
    { name: '东京都', admin1: '东京都', country: '日本', country_code: 'JP', latitude: 35.69, longitude: 139.69, timezone: 'Asia/Tokyo' }] }) }; };
  const a = await searchCity('台中'); check(calls === 0 && a.length === 1 && a[0].name === '臺中市', 'Chinese Taiwan query → no request');
  const b = await searchCity('Taipei'); check(calls === 1 && /language=zh/.test(lastUrl), 'other query → one request with language=zh');
  check(b[0].name === '臺北市' && b[0].builtin && b.filter((x) => x.name === '臺北市').length === 1, 'API 台北市 folded into the built-in 臺北市');
  check(b.some((x) => x.name === '東京都' && x.country === '日本') && b.every((x) => simplifiedChars(`${x.name}${x.admin1}${x.country}`).length === 0), 'no Simplified text in results');
});
await test('N04', 'wardrobe grouping order: eight categories, then sub-categories, 未指定 last', () => {
  const g = (category, subcategory) => ({ category, subcategory });
  const list = [g('shoes', 'loafers'), g('top', 'shirt'), g('lounge', 'pajamas'), g('top', null), g('top', 'tshirt'), g('intimate', 'socks'), g('accessory', 'bag'), g('bottom', 'jeans'), g('outer', 'coat'), g('onepiece', 'dress')];
  const out = [...list].sort(groupCompare).map((x) => `${x.category}:${x.subcategory}`);
  check(JSON.stringify(out) === JSON.stringify(['top:tshirt', 'top:shirt', 'top:null', 'bottom:jeans', 'onepiece:dress', 'outer:coat', 'intimate:socks', 'lounge:pajamas', 'shoes:loafers', 'accessory:bag']), out.join(' '));
  check(CATEGORIES.length === 8 && CATEGORIES.some((c) => c.key === 'intimate') && CATEGORIES.some((c) => c.key === 'lounge'), 'all eight categories kept (incl. 貼身衣物, 居家服)');
  check(!SORTS.some(([k]) => k === 'category'), 'the separate 類別 sort is gone (grouping is always on)');
});
await test('N05', 'style estimate: several styles at once, reasons, exclusions', () => {
  const shirt = { category: 'top', subcategory: 'shirt', primaryColor: { name: '白色', hex: '#F7F7F2' }, fit: '寬鬆', material: '棉', pattern: '素色' };
  const e = estimateStyles(shirt);
  check(e.status === 'ok' && e.suitable.length >= 3, `white cotton shirt suits ${e.suitable.join(', ')}`);
  check(e.styles.every((s) => s.level !== 'unknown') && e.styles.find((s) => s.key === 'minimal').reasons.some((r) => /子類別「襯衫」/.test(r)), 'reasons name the evidence');
  const camo = estimateStyles({ category: 'bottom', subcategory: 'joggers', primaryColor: { name: '綠色', hex: '#4A6B3A' }, pattern: '迷彩' });
  check(camo.suitable.includes('outdoor') && camo.styles.find((s) => s.key === 'otona').level === 'excluded', 'camouflage joggers: Urban Outdoor fits, 日系大人系 excluded');
  check(e.basis === 'rule' && SUIT_MIN === 0.7, 'basis rule, threshold 0.7');
});
await test('N06', 'style estimate: too little data → 待確認 with the missing fields; nothing assumed', () => {
  const g = { category: 'top', subcategory: null, primaryColor: { name: '黑色', hex: '#1F1F1F' } };
  const e = estimateStyles(g);
  check(e.status === 'pending' && e.suitable.length === 0, 'pending, no suitable style');
  check(['子類別', '版型', '材質', '圖案', '正式程度'].every((x) => e.missing.includes(x)), `missing: ${e.missing.join('、')}`);
  check(missingForEstimate({ category: 'shoes', subcategory: 'loafers', primaryColor: { name: '黑色', hex: '#1F1F1F' }, material: '皮革', pattern: '素色' }).length === 0, 'shoes do not need 版型; 正式程度 implied by sub-category');
});
await test('N07', 'estimate = Phase 4 item affinity without user tags; user tags still count in the engine (unchanged)', () => {
  const g = { category: 'outer', subcategory: 'blazer', primaryColor: { name: '海軍藍', hex: '#2F3B52' }, material: '羊毛', fit: '合身', pattern: '素色', styleTags: ['老錢風'] };
  const e = estimateStyles(g); const bare = prepareGarment({ ...g, styleTags: [] }); const withTag = prepareGarment(g);
  check(e.styles.every((s, i) => s.score === Math.round(bare._aff[i].score * 100) && s.key === STYLES[i].key), 'estimate scores = engine affinity without tags');
  const om = STYLES.findIndex((s) => s.key === 'oldmoney');
  check(withTag._aff[om].tag === true && withTag._aff[om].score >= bare._aff[om].score, 'engine still applies the user tag bonus (scoring unchanged)');
  check(JSON.stringify(e.userTags) === '["老錢風"]', 'user tags reported separately from the estimate');
});
await test('N08', 'garment fields: legacy records still valid; new fields normalised; tags kept', () => {
  const legacy = normaliseGarment({ category: 'top', subcategory: 'shirt', primaryColor: { name: '白色', hex: '#FFFFFF' }, styleTags: ['City Boy', '自訂'], ...IMG }, { profileId: PID });
  check(legacy.ok && legacy.value.originalAssetId === null && legacy.value.cutoutAssetId === null && legacy.value.imageEdit === null && legacy.value.styleRejected.length === 0, 'old record: ok, new fields empty');
  check(JSON.stringify(legacy.value.styleTags) === '["City Boy","自訂"]', 'style tags kept');
  const v = normaliseGarment({ category: 'top', primaryColor: { name: '煙燻藍', hex: '#5a6e8c', custom: true }, ...IMG, originalAssetId: '31111111-1111-4111-8111-111111111111', cutoutAssetId: '41111111-1111-4111-8111-111111111111',
    imageEdit: { rotation: 90, crop: { x: 0.123456, y: 0, w: 0.5, h: 1.5 }, bgRemoved: 1 }, styleRejected: ['otona', 'otona', 'nope'] }, { profileId: PID }).value;
  check(v.primaryColor.hex === '#5A6E8C' && v.primaryColor.custom, 'custom colour normalised');
  check(v.imageEdit.rotation === 90 && v.imageEdit.crop.x === 0.1235 && v.imageEdit.crop.h === 1 && v.imageEdit.bgRemoved === true, 'edit state clamped / rounded');
  check(JSON.stringify(v.styleRejected) === '["otona"]', 'rejected styles: known keys, unique');
  const noOrig = normaliseGarment({ category: 'top', primaryColor: { name: '白色', hex: '#FFFFFF' }, ...IMG, cutoutAssetId: '41111111-1111-4111-8111-111111111111' }, { profileId: PID }).value;
  check(noOrig.cutoutAssetId === null, 'a cut-out without an original is dropped');
  check(normaliseImageEdit({ rotation: 45 }).rotation === 0 && normaliseImageEdit(null) === null, 'invalid rotation → 0; none → null');
});
await test('N09', 'backup format v5', () => { check(BACKUP_FORMAT_VERSION === 5, `BACKUP_FORMAT_VERSION = ${BACKUP_FORMAT_VERSION}`); });

const passed = results.filter((r) => r.ok).length;
console.log(`\n${passed}/${results.length} Phase 5.1 unit tests passed`);
const i = process.argv.indexOf('--json'); if (i > 0) writeFileSync(process.argv[i + 1], JSON.stringify({ suite: 'p51-unit', passed, total: results.length, results }, null, 2));
process.exit(passed === results.length ? 0 : 1);
