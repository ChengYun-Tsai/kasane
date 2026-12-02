// KASANE. — domain model, vocabularies, validation & normalisation
import { cleanText, checkUrl, HEX_RE, UUID_RE, nowISO, uid } from './util.js';

export const SCHEMA_VERSION = 1;

/* ------------------------------------------------------------------ */
/* Size fields — optional, offered per sub-category                     */
/* ------------------------------------------------------------------ */
export const SIZE_FIELDS = {
  size:      { label: '尺寸', type: 'text', ph: '例：M、38、F' },
  underband: { label: '下胸圍', type: 'text', ph: '例：70、75、32' },
  cup:       { label: '罩杯', type: 'select', options: ['AA', 'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K'] },
  bust:      { label: '胸圍', type: 'text', ph: 'cm' },
  waist:     { label: '腰圍', type: 'text', ph: 'cm 或吋' },
  hip:       { label: '臀圍', type: 'text', ph: 'cm' },
  shoulder:  { label: '肩寬', type: 'text', ph: 'cm' },
  length:    { label: '衣長', type: 'text', ph: 'cm' },
  sleeve:    { label: '袖長', type: 'text', ph: 'cm' },
  inseam:    { label: '褲長／內長', type: 'text', ph: 'cm 或吋' },
  skirtLen:  { label: '裙長', type: 'text', ph: 'cm' },
  shoeSize:  { label: '鞋碼', type: 'text', ph: '例：24.5、39、8' },
  shoeSys:   { label: '尺碼制', type: 'select', options: ['cm（TW/JP）', 'EU', 'US', 'UK'] },
  head:      { label: '頭圍', type: 'text', ph: 'cm' },
  beltLen:   { label: '全長', type: 'text', ph: 'cm' },
  ring:      { label: '戒圍', type: 'text', ph: '例：#12' },
};
export const SIZE_KEYS = Object.keys(SIZE_FIELDS);

const S_TOP = ['size', 'bust', 'shoulder', 'length', 'sleeve'];
const S_PANTS = ['size', 'waist', 'hip', 'inseam'];
const S_SKIRT = ['size', 'waist', 'hip', 'skirtLen'];
const S_DRESS = ['size', 'bust', 'waist', 'length'];
const S_OUTER = ['size', 'bust', 'shoulder', 'length', 'sleeve'];
const S_BRA = ['underband', 'cup', 'size'];
const S_SHOES = ['shoeSize', 'shoeSys'];

/* ------------------------------------------------------------------ */
/* Categories — 8 main categories, sub-categories are gender neutral     */
/*  outfit: default for analysis.includeInOutfits                      */
/*  tryOn : default for analysis.includeInTryOn                        */
/* ------------------------------------------------------------------ */
export const CATEGORIES = [
  { key: 'top', label: '上衣', outfit: true, tryOn: true, sizes: S_TOP, subs: [
    ['tshirt', 'T 恤'], ['shirt', '襯衫'], ['blouse', '女衫／罩衫'], ['polo', 'Polo 衫'], ['knit', '針織衫／毛衣'],
    ['sweat', '大學 T／帽 T'], ['tank', '背心'], ['camisole', '細肩帶／小可愛'], ['longsleeve', '長袖上衣'],
    ['croptop', '短版上衣'], ['sporttop', '運動上衣'], ['other', '其他上衣'] ] },
  { key: 'bottom', label: '下身', outfit: true, tryOn: true, sizes: S_PANTS, subs: [
    ['trousers', '長褲'], ['jeans', '牛仔褲'], ['wide', '寬褲'], ['slacks', '西裝褲'], ['chinos', '休閒褲'],
    ['shorts', '短褲'], ['skirt', '半身裙', S_SKIRT], ['miniskirt', '短裙', S_SKIRT], ['midiskirt', '中長裙', S_SKIRT],
    ['longskirt', '長裙', S_SKIRT], ['pleated', '百褶裙', S_SKIRT], ['culottes', '褲裙', S_SKIRT],
    ['leggings', '內搭褲'], ['joggers', '運動褲'], ['other', '其他下身'] ] },
  { key: 'onepiece', label: '連身', outfit: true, tryOn: true, sizes: S_DRESS, subs: [
    ['dress', '洋裝'], ['maxidress', '長洋裝'], ['shirtdress', '襯衫洋裝'], ['knitdress', '針織洋裝'],
    ['slipdress', '細肩帶洋裝'], ['pinafore', '吊帶裙'], ['jumpsuit', '連身褲'], ['overalls', '吊帶褲', S_PANTS],
    ['setup', '套裝'], ['other', '其他連身'] ] },
  { key: 'outer', label: '外套', outfit: true, tryOn: true, sizes: S_OUTER, subs: [
    ['blazer', '西裝外套'], ['coat', '大衣'], ['trench', '風衣'], ['jacket', '夾克'], ['denimjk', '牛仔外套'],
    ['cardigan', '針織外套'], ['down', '羽絨／鋪棉外套'], ['shell', '機能外套'], ['leather', '皮衣'],
    ['vest', '背心外套'], ['other', '其他外套'] ] },
  { key: 'intimate', label: '貼身衣物', outfit: false, tryOn: false, sizes: ['size'], subs: [
    ['bra', '胸罩', S_BRA], ['wireless', '無鋼圈內衣', S_BRA], ['sportsbra', '運動內衣', S_BRA], ['bralette', '背心式內衣', S_BRA],
    ['briefs', '內褲', ['size', 'waist', 'hip']], ['boxer', '四角褲', ['size', 'waist']], ['shapewear', '塑身衣', ['size', 'waist', 'hip', 'underband']],
    ['thermal', '發熱衣', ['size', 'bust']], ['innerwear', '內搭衣', ['size', 'bust']], ['slip', '襯裙／襯衣', ['size']],
    ['socks', '襪子', ['size', 'shoeSize']], ['tights', '褲襪', ['size']], ['other', '其他貼身衣物'] ] },
  { key: 'lounge', label: '居家服', outfit: false, tryOn: true, sizes: ['size'], subs: [
    ['pajamas', '睡衣'], ['pajamaset', '睡衣套裝'], ['nightgown', '睡裙'], ['robe', '睡袍'], ['loungeset', '居家套裝'],
    ['loungetop', '居家上衣'], ['loungepants', '居家褲'], ['loungewear_other', '其他居家服'] ] },
  { key: 'shoes', label: '鞋子', outfit: true, tryOn: true, sizes: S_SHOES, subs: [
    ['sneakers', '休閒鞋'], ['running', '運動鞋'], ['leather', '皮鞋'], ['loafers', '樂福鞋'], ['boots', '靴子'],
    ['sandals', '涼鞋'], ['slides', '拖鞋'], ['heels', '高跟鞋'], ['flats', '平底鞋'], ['mules', '穆勒鞋'], ['other', '其他鞋款'] ] },
  { key: 'accessory', label: '配件', outfit: true, tryOn: true, sizes: ['size'], subs: [
    ['bag', '包包'], ['hat', '帽子', ['size', 'head']], ['belt', '皮帶', ['size', 'beltLen']], ['scarf', '圍巾／絲巾'],
    ['glasses', '眼鏡'], ['jewelry', '首飾'], ['ring', '戒指', ['ring']], ['watch', '手錶'], ['tie', '領帶'],
    ['gloves', '手套', ['size']], ['hair', '髮飾'], ['other', '其他配件'] ] },
];
export const CAT_KEYS = CATEGORIES.map((c) => c.key);
export const CAT_BY_KEY = Object.fromEntries(CATEGORIES.map((c) => [c.key, c]));

const CAT_RANK = new Map(CATEGORIES.map((c, i) => [c.key, i]));
const SUB_RANK = new Map(CATEGORIES.flatMap((c) => c.subs.map(([k], i) => [`${c.key}:${k}`, i])));
export const catRank = (g) => (CAT_RANK.has(g.category) ? CAT_RANK.get(g.category) : 99);
export const subRank = (g) => (g.subcategory && SUB_RANK.has(`${g.category}:${g.subcategory}`) ? SUB_RANK.get(`${g.category}:${g.subcategory}`) : 999);
/** Wardrobe grouping order: the eight categories in fixed order, then sub-categories in defined order (未指定 last). */
export const groupCompare = (a, b) => (catRank(a) - catRank(b)) || (subRank(a) - subRank(b));
export function catLabel(key) { return CAT_BY_KEY[key] ? CAT_BY_KEY[key].label : '未分類'; }
export function subsOf(catKey) {
  const c = CAT_BY_KEY[catKey];
  return c ? c.subs.map(([k, l, sizes]) => ({ key: k, label: l, sizes: sizes || c.sizes })) : [];
}
export function subLabel(catKey, subKey) {
  const s = subsOf(catKey).find((x) => x.key === subKey);
  return s ? s.label : '';
}
/** Size fields applicable to a (category, subcategory) pair. */
export function sizeFieldsFor(catKey, subKey) {
  const c = CAT_BY_KEY[catKey];
  if (!c) return ['size'];
  const s = subsOf(catKey).find((x) => x.key === subKey);
  return s ? s.sizes : c.sizes;
}
export function defaultAnalysis(catKey) {
  const c = CAT_BY_KEY[catKey];
  return { includeInOutfits: c ? c.outfit : true, includeInTryOn: c ? c.tryOn : true, overridden: false };
}

/* ------------------------------------------------------------------ */
/* Colours                                                              */
/* ------------------------------------------------------------------ */
export const COLORS = [
  ['白色', '#F7F6F2'], ['米白', '#ECE5D5'], ['象牙', '#E6DCC6'], ['淺灰', '#C9C9C4'], ['灰色', '#8E8F8B'],
  ['炭灰', '#55585A'], ['黑色', '#2A2B29'], ['卡其', '#B0A184'], ['駝色', '#B58C5E'], ['棕色', '#88664D'],
  ['深棕', '#5A4030'], ['海軍藍', '#2F3B52'], ['藍色', '#4E6E96'], ['淺藍', '#A9BDD0'], ['丹寧', '#526070'],
  ['綠色', '#5E7D5A'], ['軍綠', '#6B7256'], ['橄欖', '#7F7A4A'], ['酒紅', '#6E2D35'], ['紅色', '#B5463F'],
  ['粉色', '#E3B8B5'], ['紫色', '#7C6A8E'], ['黃色', '#E2C46B'], ['橘色', '#D58A4E'], ['銀色', '#BFC1C2'],
  ['金色', '#C2A15A'], ['裸膚', '#D8B9A0'],
].map(([name, hex]) => ({ name, hex }));
export const MULTI_COLOR = { name: '多色', hex: '#B19B80', multi: true };

/* ------------------------------------------------------------------ */
/* Other vocabularies (all optional)                                    */
/* ------------------------------------------------------------------ */
export const SEASONS = ['春', '夏', '秋', '冬'];
export const FITS = ['修身', '合身', '寬鬆', 'Oversized'];
export const LENGTHS = ['短版', '標準', '長版', '迷你', '及膝', '中長', '及踝'];
export const PATTERNS = ['素色', '條紋', '格紋', '點點', '印花', '花卉', '圖案／文字', '迷彩', '拼接', '其他'];
export const THICKNESS = ['輕薄', '適中', '厚'];
export const FORMALITY = ['居家', '運動', '休閒', '輕正式', '正式'];
export const MATERIAL_SUGGEST = ['棉', '麻', '亞麻', '羊毛', '喀什米爾', '絲', '聚酯纖維', '尼龍', '丹寧', '針織', '皮革', '麂皮', '人造皮', '蕾絲', '萊卡', '混紡'];
export const DEFAULT_STYLES = ['日系大人系', 'City Boy', '日系極簡', '老錢風', 'Urban Outdoor', 'Smart Casual'];

export const AVATAR_TONES = ['#DFE1D5', '#E6DCC6', '#D9DED8', '#E3D7CC', '#D6DCE2', '#E7E0D2', '#CFD6C6', '#E2D9DD'];

export const SORTS = [
  ['new', '最近新增'], ['old', '最早新增'], ['updated', '最近更新'], ['name', '名稱'],
  ['priceDesc', '價格高 → 低'], ['priceAsc', '價格低 → 高'],
];

export const LIMITS = { name: 60, brand: 60, size: 20, material: 40, note: 1000, tag: 24, tags: 12, profileName: 24, capsuleName: 40, purpose: 200, customColor: 12 };

/* ------------------------------------------------------------------ */
/* Factories & normalisers                                              */
/* ------------------------------------------------------------------ */
function stamp(rec) {
  const t = nowISO();
  return { ...rec, createdAt: rec.createdAt || t, updatedAt: t, schemaVersion: SCHEMA_VERSION };
}

export function newProfile({ name, avatar, isTest = false }) {
  const id = uid();
  return stamp({
    id,
    profileId: id, // a profile owns itself — keeps the "every record has profileId" invariant
    name: cleanText(name, LIMITS.profileName) || '我的衣櫥',
    avatar: normaliseAvatar(avatar, name),
    isTest: !!isTest,
    settings: { hiddenCategories: [], customStyles: [], weather: { location: null } },
    preferences: { styles: [], city: '', body: null }, // reserved for later phases
    lastBackupAt: null,
  });
}

export function normaliseAvatar(a, name) {
  const fallbackText = [...(cleanText(name, 24) || 'K')][0].toUpperCase();
  if (!a || typeof a !== 'object') return { type: 'text', text: fallbackText, tone: AVATAR_TONES[0], assetId: null };
  if (a.type === 'image' && typeof a.assetId === 'string' && UUID_RE.test(a.assetId)) {
    return { type: 'image', text: cleanText(a.text, 2) || fallbackText, tone: HEX_RE.test(a.tone) ? a.tone : AVATAR_TONES[0], assetId: a.assetId };
  }
  return { type: 'text', text: cleanText(a.text, 2) || fallbackText, tone: HEX_RE.test(a.tone) ? a.tone : AVATAR_TONES[0], assetId: null };
}

export function normaliseColor(c) {
  if (!c || typeof c !== 'object') return null;
  const name = cleanText(c.name, LIMITS.customColor);
  const hex = typeof c.hex === 'string' && HEX_RE.test(c.hex) ? c.hex.toUpperCase() : null;
  if (!name || !hex) return null;
  return { name, hex, custom: !!c.custom, multi: !!c.multi };
}

function pick(v, list) { return list.includes(v) ? v : null; }
function pickMany(arr, list) { return Array.isArray(arr) ? [...new Set(arr.filter((x) => list.includes(x)))] : []; }

export function normaliseTags(arr) {
  if (!Array.isArray(arr)) return [];
  const out = [];
  for (const t of arr) {
    const c = cleanText(t, LIMITS.tag);
    if (c && !out.includes(c)) out.push(c);
    if (out.length >= LIMITS.tags) break;
  }
  return out;
}

export function normaliseSizes(obj, catKey, subKey) {
  const out = {};
  if (!obj || typeof obj !== 'object') return out;
  const allowed = new Set([...sizeFieldsFor(catKey, subKey), ...SIZE_KEYS]);
  for (const k of Object.keys(obj)) {
    if (!allowed.has(k) || !SIZE_FIELDS[k]) continue;
    const f = SIZE_FIELDS[k];
    const v = cleanText(obj[k], LIMITS.size);
    if (!v) continue;
    if (f.type === 'select' && !f.options.includes(v)) continue;
    out[k] = v;
  }
  return out;
}

export function parsePrice(raw) {
  if (raw === null || raw === undefined || raw === '') return { ok: true, value: null };
  const s = String(raw).replace(/[,\s，]/g, '').replace(/^NT\$|^\$/i, '');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return { ok: false, error: '價格請輸入數字（最多兩位小數）' };
  const n = Number(s);
  if (!Number.isFinite(n) || n < 0 || n > 100000000) return { ok: false, error: '價格超出可接受範圍' };
  return { ok: true, value: n };
}

export function autoName(g) {
  const color = g.primaryColor ? g.primaryColor.name : '';
  const kind = subLabel(g.category, g.subcategory) || catLabel(g.category);
  return `${color}${kind}`.replace(/^其他/, '') || '未命名衣物';
}
export function displayName(g) { return g.name || autoName(g); }

export const STYLE_KEYS = ['otona', 'cityboy', 'minimal', 'oldmoney', 'outdoor', 'smart']; // = engine STYLES keys
/** Saved photo-edit state (rotation + relative crop of the kept original, and whether the cut-out is shown). */
export function normaliseImageEdit(e) {
  if (!e || typeof e !== 'object') return null;
  const rotation = [0, 90, 180, 270].includes(e.rotation) ? e.rotation : 0;
  const c = e.crop && typeof e.crop === 'object' ? e.crop : null;
  const n = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, Math.round(v * 10000) / 10000)) : null);
  const crop = c && [c.x, c.y, c.w, c.h].every((v) => n(v) !== null) && n(c.w) > 0 && n(c.h) > 0 ? { x: n(c.x), y: n(c.y), w: n(c.w), h: n(c.h) } : null;
  return { rotation, crop, bgRemoved: !!e.bgRemoved };
}

/**
 * Validate + normalise a garment draft coming from the form or a backup.
 * Returns {ok, value, errors:{field:msg}}. Unknown/empty optional values become null/[]/{}.
 */
export function normaliseGarment(raw, { profileId, requireImage = true } = {}) {
  const errors = {};
  const g = {};
  g.id = typeof raw.id === 'string' && UUID_RE.test(raw.id) ? raw.id : uid();
  g.profileId = profileId || raw.profileId;
  if (!g.profileId || !UUID_RE.test(g.profileId)) errors.profileId = '缺少衣櫥';

  g.category = pick(raw.category, CAT_KEYS);
  if (!g.category) errors.category = '請選擇衣物類別';
  const subs = subsOf(g.category).map((s) => s.key);
  g.subcategory = pick(raw.subcategory, subs);

  g.primaryColor = normaliseColor(raw.primaryColor);
  if (!g.primaryColor) errors.primaryColor = '請選擇主要顏色';
  g.secondaryColors = Array.isArray(raw.secondaryColors)
    ? raw.secondaryColors.map(normaliseColor).filter(Boolean).filter((c, i, a) => a.findIndex((x) => x.hex === c.hex && x.name === c.name) === i).slice(0, 4)
    : [];

  g.imageAssetId = typeof raw.imageAssetId === 'string' && UUID_RE.test(raw.imageAssetId) ? raw.imageAssetId : null;
  g.thumbAssetId = typeof raw.thumbAssetId === 'string' && UUID_RE.test(raw.thumbAssetId) ? raw.thumbAssetId : null;
  if (requireImage && (!g.imageAssetId || !g.thumbAssetId)) errors.image = '請加入衣物圖片';
  // Phase 5.1: the original photo and the background-removed version are kept beside the displayed image
  const idOrNull = (v) => (typeof v === 'string' && UUID_RE.test(v) ? v : null);
  g.originalAssetId = idOrNull(raw.originalAssetId);
  g.cutoutAssetId = g.originalAssetId ? idOrNull(raw.cutoutAssetId) : null;
  g.imageEdit = normaliseImageEdit(raw.imageEdit);

  g.name = cleanText(raw.name, LIMITS.name);
  g.brand = cleanText(raw.brand, LIMITS.brand);
  g.sizes = normaliseSizes(raw.sizes, g.category, g.subcategory);
  const pr = parsePrice(raw.price);
  if (!pr.ok) errors.price = pr.error;
  g.price = pr.ok ? pr.value : null;
  g.currency = 'TWD';
  g.fit = pick(raw.fit, FITS);
  g.material = cleanText(raw.material, LIMITS.material);
  g.length = pick(raw.length, LENGTHS);
  g.pattern = pick(raw.pattern, PATTERNS);
  g.thickness = pick(raw.thickness, THICKNESS);
  g.seasons = pickMany(raw.seasons, SEASONS);
  g.formality = pick(raw.formality, FORMALITY);
  g.styleTags = normaliseTags(raw.styleTags);
  // Phase 5.1: styles the user marked as「不適合」for the rule-based estimate (display only; never used in scoring)
  g.styleRejected = Array.isArray(raw.styleRejected) ? [...new Set(raw.styleRejected.filter((k) => STYLE_KEYS.includes(k)))] : [];
  const u = checkUrl(raw.sourceUrl);
  if (!u.ok) errors.sourceUrl = u.error;
  g.sourceUrl = u.ok ? u.value : '';
  g.sourceType = pick(raw.sourceType, ['camera', 'library', 'upload', 'screenshot', 'demo']) || null;
  g.notes = cleanText(raw.notes, LIMITS.note, true);
  g.status = pick(raw.status, ['active', 'archived']) || 'active';

  // Analysis participation (reserved for Phase 3/4 engines; intimate & lounge default off)
  const def = defaultAnalysis(g.category);
  const a = raw.analysis && typeof raw.analysis === 'object' ? raw.analysis : null;
  g.analysis = a && a.overridden
    ? { includeInOutfits: !!a.includeInOutfits, includeInTryOn: !!a.includeInTryOn, overridden: true }
    : def;

  g.createdAt = typeof raw.createdAt === 'string' && !Number.isNaN(Date.parse(raw.createdAt)) ? raw.createdAt : nowISO();
  g.updatedAt = typeof raw.updatedAt === 'string' && !Number.isNaN(Date.parse(raw.updatedAt)) ? raw.updatedAt : g.createdAt;
  g.schemaVersion = SCHEMA_VERSION;
  return { ok: Object.keys(errors).length === 0, value: g, errors };
}

export function newCapsule({ profileId, name, purpose }) {
  return stamp({ id: uid(), profileId, name: cleanText(name, LIMITS.capsuleName) || '未命名膠囊', purpose: cleanText(purpose, LIMITS.purpose, true), garmentIds: [] });
}

export function normaliseCapsule(raw, profileId) {
  if (!raw || typeof raw !== 'object') return null;
  const id = typeof raw.id === 'string' && UUID_RE.test(raw.id) ? raw.id : null;
  if (!id) return null;
  const ids = Array.isArray(raw.garmentIds) ? [...new Set(raw.garmentIds.filter((x) => typeof x === 'string' && UUID_RE.test(x)))] : [];
  return {
    id, profileId,
    name: cleanText(raw.name, LIMITS.capsuleName) || '未命名膠囊',
    purpose: cleanText(raw.purpose, LIMITS.purpose, true),
    garmentIds: ids,
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : nowISO(),
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : nowISO(),
    schemaVersion: SCHEMA_VERSION,
  };
}

export function normaliseProfile(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !UUID_RE.test(raw.id)) return null;
  const hidden = raw.settings && Array.isArray(raw.settings.hiddenCategories) ? pickMany(raw.settings.hiddenCategories, CAT_KEYS) : [];
  return {
    id: raw.id,
    profileId: raw.id,
    name: cleanText(raw.name, LIMITS.profileName) || '未命名衣櫥',
    avatar: normaliseAvatar(raw.avatar, raw.name),
    isTest: !!raw.isTest,
    settings: { hiddenCategories: hidden, customStyles: normaliseTags(raw.settings && raw.settings.customStyles), weather: normaliseWeatherSetting(raw.settings && raw.settings.weather) },
    preferences: raw.preferences && typeof raw.preferences === 'object'
      ? { styles: normaliseTags(raw.preferences.styles), city: cleanText(raw.preferences.city, 40), body: null }
      : { styles: [], city: '', body: null },
    lastBackupAt: typeof raw.lastBackupAt === 'string' ? raw.lastBackupAt : null,
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : nowISO(),
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : nowISO(),
    schemaVersion: SCHEMA_VERSION,
  };
}

/** Generic normaliser for reserved stores (Outfit, WearLog, Wishlist, StyleRule) — keeps structure for later phases. */
export function normaliseReserved(raw, profileId) {
  if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !UUID_RE.test(raw.id)) return null;
  let json;
  try { json = JSON.parse(JSON.stringify(raw)); } catch (_) { return null; }
  return { ...json, profileId, schemaVersion: SCHEMA_VERSION };
}

/* ========================================================================= */
/* Phase 3 — outfits & wear logs                                              */
/* ========================================================================= */
export const OUTFIT_SLOTS = {
  outer:       { cat: 'outer', label: '外套', en: 'Outer', optional: true },
  top:         { cat: 'top', label: '上衣', en: 'Top' },
  bottom:      { cat: 'bottom', label: '下身', en: 'Bottom' },
  onepiece:    { cat: 'onepiece', label: '連身', en: 'One-piece' },
  shoes:       { cat: 'shoes', label: '鞋子', en: 'Shoes' },
  accessories: { cat: 'accessory', label: '配件', en: 'Accessories', optional: true, multi: true, max: 6 },
};
export const SLOT_KEYS = ['outer', 'top', 'bottom', 'onepiece', 'shoes'];
export const TEMPLATES = {
  'top-bottom-shoes': { label: '上衣＋下身＋鞋子', short: '上衣・下身・鞋', required: ['top', 'bottom', 'shoes'], slots: ['outer', 'top', 'bottom', 'shoes'] },
  'onepiece-shoes':   { label: '連身＋鞋子', short: '連身・鞋', required: ['onepiece', 'shoes'], slots: ['outer', 'onepiece', 'shoes'] },
};
export const TEMPLATE_IDS = Object.keys(TEMPLATES);
export const OCCASIONS = ['日常', '通勤', '約會', '聚會', '旅行', '正式場合', '運動', '休閒'];
export const OUTFIT_RULE_VERSION = null; // outfits saved before Phase 4 carry no rule version

export function emptySlots() { return { outer: null, top: null, bottom: null, onepiece: null, shoes: null, accessories: [] }; }

/** Garment ids that belong to the outfit for its template (the order is stable). */
export function outfitGarmentIds(o) {
  const t = TEMPLATES[o.templateId];
  if (!t) return [];
  const ids = t.slots.map((k) => o.slots[k]).filter(Boolean);
  return [...ids, ...(o.slots.accessories || [])];
}
/** Identity of an outfit = template + sorted garment ids. Used to stop duplicate saves. */
export function outfitSignature(o) {
  return `${o.templateId}|${[...outfitGarmentIds(o)].sort().join(',')}`;
}
export const REMOVED_REASONS = ['deleted', 'category-changed', 'category-mismatch', 'import-conflict'];
export const REMOVED_REASON_LABEL = { deleted: '已刪除', 'category-changed': '類別已變更', 'category-mismatch': '類別不符', 'import-conflict': '匯入時類別不符' };

/** Does this garment fit this outfit slot? (category must equal the slot's category). */
export function slotAccepts(slotKey, g) {
  const meta = OUTFIT_SLOTS[slotKey];
  return !!(meta && g && g.category === meta.cat);
}
/** All [role, garmentId] references of an outfit that belong to its template. */
export function outfitRefs(o) {
  const t = TEMPLATES[o.templateId];
  if (!t) return [];
  return [...t.slots.filter((k) => o.slots[k]).map((k) => [k, o.slots[k]]), ...(o.slots.accessories || []).map((id) => ['accessories', id])];
}
/**
 * References that are no longer valid: garment missing / not owned by this profile (garmentById must
 * only hold the profile's garments) or garment category no longer matching the slot.
 * Recommendation eligibility (hidden category, includeInOutfits=false) is NOT an integrity problem.
 */
export function invalidRefs(o, garmentById) {
  return outfitRefs(o).flatMap(([role, gid]) => {
    const g = garmentById.get(gid);
    if (!g) return [{ role, garmentId: gid, reason: 'missing' }];
    if (!slotAccepts(role, g)) return [{ role, garmentId: gid, reason: 'category' }];
    return [];
  });
}
/** Two accessories of the same (specific) sub-category in one outfit. */
export function accessoryConflicts(o, garmentById) {
  const seen = new Map();
  const dup = new Set();
  for (const id of o.slots.accessories || []) {
    const g = garmentById.get(id);
    if (!g || g.category !== 'accessory' || !g.subcategory || g.subcategory === 'other') continue;
    if (seen.has(g.subcategory)) dup.add(g.subcategory); else seen.set(g.subcategory, id);
  }
  return [...dup];
}
/** Runtime status — never stored, so it always reflects current wardrobe data. */
export function outfitStatus(o, garmentById) {
  const t = TEMPLATES[o.templateId];
  const invalid = invalidRefs(o, garmentById);
  const bad = new Set(invalid.map((x) => `${x.role}:${x.garmentId}`));
  const missing = t ? t.required.filter((k) => !o.slots[k] || bad.has(`${k}:${o.slots[k]}`)).map((k) => OUTFIT_SLOTS[k].label) : ['模板'];
  const removed = Array.isArray(o.removedItems) ? o.removedItems : [];
  const accConflict = accessoryConflicts(o, garmentById);
  const needsAdjust = invalid.length > 0 || removed.length > 0 || accConflict.length > 0;
  return { complete: missing.length === 0 && invalid.length === 0, missing, removed, hasRemoved: removed.length > 0, invalid, accConflict, needsAdjust };
}
/**
 * Remove invalid references (missing garment or wrong category) from an outfit, keeping every valid
 * piece, recording a frozen summary + reason in removedItems, and refreshing locked/signature.
 * Pure function — returns {outfit, removed[]}; outfit is the same object when nothing changed.
 */
export function stripInvalidSlots(o, garmentById, reason, at = nowISO()) {
  const invalid = invalidRefs(o, garmentById);
  if (!invalid.length) return { outfit: o, removed: [] };
  const slots = { ...o.slots, accessories: [...(o.slots.accessories || [])] };
  const removed = [];
  for (const x of invalid) {
    const g = garmentById.get(x.garmentId);
    if (x.role === 'accessories') slots.accessories = slots.accessories.filter((id) => id !== x.garmentId);
    else slots[x.role] = null;
    removed.push({
      role: x.role,
      name: g ? displayName(g) : '已刪除的單品',
      category: g ? g.category : null,
      subcategory: g ? g.subcategory || null : null,
      primaryColor: g ? g.primaryColor : null,
      deletedAt: x.reason === 'missing' ? at : null,
      reason: x.reason === 'missing' ? 'deleted' : reason,
      changedAt: at,
    });
  }
  const gone = new Set(invalid.map((x) => x.garmentId));
  const locked = (o.locked || []).filter((k) => (k.startsWith('acc:') ? !gone.has(k.slice(4)) : !!slots[k]));
  const next = { ...o, slots, locked, removedItems: [...(o.removedItems || []), ...removed].slice(-20), updatedAt: at };
  next.signature = outfitSignature(next);
  return { outfit: next, removed };
}

const cleanId = (v) => (typeof v === 'string' && UUID_RE.test(v) ? v : null);
function cleanSummary(x) {
  if (!x || typeof x !== 'object') return null;
  const role = Object.keys(OUTFIT_SLOTS).includes(x.role) ? x.role : null;
  if (!role) return null;
  return {
    role,
    name: cleanText(x.name, LIMITS.name) || '未命名衣物',
    category: pick(x.category, CAT_KEYS),
    subcategory: typeof x.subcategory === 'string' ? cleanText(x.subcategory, 24) : null,
    primaryColor: normaliseColor(x.primaryColor),
    deletedAt: typeof x.deletedAt === 'string' && !Number.isNaN(Date.parse(x.deletedAt)) ? x.deletedAt : null,
    reason: REMOVED_REASONS.includes(x.reason) ? x.reason : 'deleted',
    changedAt: typeof x.changedAt === 'string' && !Number.isNaN(Date.parse(x.changedAt)) ? x.changedAt : null,
  };
}

/**
 * Normalise an outfit. Returns {ok, value, errors}. Strict: unknown template or malformed slots fail.
 */
export function normaliseOutfit(raw, profileId) {
  const errors = [];
  if (!raw || typeof raw !== 'object') return { ok: false, value: null, errors: ['資料無效'] };
  const id = cleanId(raw.id);
  if (!id) errors.push('ID 無效');
  if (!TEMPLATE_IDS.includes(raw.templateId)) errors.push('模板無效');
  const s = raw.slots && typeof raw.slots === 'object' ? raw.slots : null;
  if (!s) errors.push('缺少 slots');
  const slots = emptySlots();
  if (s) {
    for (const k of SLOT_KEYS) {
      if (s[k] === null || s[k] === undefined) continue;
      const v = cleanId(s[k]);
      if (!v) errors.push(`${OUTFIT_SLOTS[k].label}引用無效`); else slots[k] = v;
    }
    if (s.accessories !== undefined && !Array.isArray(s.accessories)) errors.push('配件清單無效');
    for (const a of Array.isArray(s.accessories) ? s.accessories : []) {
      const v = cleanId(a);
      if (!v) errors.push('配件引用無效'); else slots.accessories.push(v);
    }
    if (slots.accessories.length > OUTFIT_SLOTS.accessories.max) errors.push('配件數量超過上限');
  }
  const t = TEMPLATES[raw.templateId];
  if (t) for (const k of SLOT_KEYS) if (!t.slots.includes(k)) slots[k] = null; // only template slots are kept
  const all = [...SLOT_KEYS.map((k) => slots[k]).filter(Boolean), ...slots.accessories];
  if (new Set(all).size !== all.length) errors.push('同一件衣物出現在多個位置');
  const locked = Array.isArray(raw.locked) ? [...new Set(raw.locked.filter((x) => typeof x === 'string' && (SLOT_KEYS.includes(x) || /^acc:[0-9a-f-]{36}$/i.test(x))))] : [];
  const value = {
    id, profileId,
    name: cleanText(raw.name, 40) || '未命名穿搭',
    templateId: raw.templateId,
    slots,
    locked,
    styleTags: normaliseTags(raw.styleTags),
    seasonTags: pickMany(raw.seasonTags, SEASONS),
    occasionTags: pickMany(raw.occasionTags, OCCASIONS),
    notes: cleanText(raw.notes, LIMITS.note, true),
    isFavorite: !!raw.isFavorite,
    removedItems: Array.isArray(raw.removedItems) ? raw.removedItems.map(cleanSummary).filter(Boolean).slice(0, 20) : [],
    ruleVersion: raw.ruleVersion === undefined ? OUTFIT_RULE_VERSION : (typeof raw.ruleVersion === 'string' ? cleanText(raw.ruleVersion, 40) : null),
    tryOnAssetId: raw.tryOnAssetId ? cleanId(raw.tryOnAssetId) : null,
    referenceAssetId: raw.referenceAssetId ? cleanId(raw.referenceAssetId) : null, // Phase 5: optional saved inspiration photo
    analysis: normaliseOutfitAnalysis(raw.analysis),
    createdAt: typeof raw.createdAt === 'string' && !Number.isNaN(Date.parse(raw.createdAt)) ? raw.createdAt : nowISO(),
    updatedAt: typeof raw.updatedAt === 'string' && !Number.isNaN(Date.parse(raw.updatedAt)) ? raw.updatedAt : nowISO(),
    schemaVersion: SCHEMA_VERSION,
  };
  if (raw.tryOnAssetId && !value.tryOnAssetId) errors.push('試穿圖引用無效');
  value.signature = errors.length ? '' : outfitSignature(value);
  return { ok: errors.length === 0, value, errors };
}

/* ---- local calendar dates (never UTC) ---- */
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
export function localDateStr(d = new Date()) {
  const p = (x) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
export function isDateStr(s) {
  const m = typeof s === 'string' ? s.match(DATE_RE) : null;
  if (!m) return false;
  const d = new Date(+m[1], +m[2] - 1, +m[3]);
  return d.getFullYear() === +m[1] && d.getMonth() === +m[2] - 1 && d.getDate() === +m[3] && +m[1] >= 1900 && +m[1] <= 2200;
}
export function parseDateStr(s) { const m = s.match(DATE_RE); return new Date(+m[1], +m[2] - 1, +m[3]); }

export const SNAPSHOT_MAX_ITEMS = 12;
/** Wear-log snapshot item: a frozen summary of the garment at the time it was worn. */
function cleanSnapItem(x) {
  const base = cleanSummary(x);
  if (!base) return null;
  return { ...base, garmentId: cleanId(x.garmentId), thumbAssetId: cleanId(x.thumbAssetId) };
}
export function normaliseWearLog(raw, profileId) {
  const errors = [];
  if (!raw || typeof raw !== 'object') return { ok: false, value: null, errors: ['資料無效'] };
  const id = cleanId(raw.id);
  if (!id) errors.push('ID 無效');
  if (!isDateStr(raw.date)) errors.push('日期無效');
  if (raw.outfitId !== null && raw.outfitId !== undefined && !cleanId(raw.outfitId)) errors.push('穿搭引用無效');
  const snap = raw.snapshot && typeof raw.snapshot === 'object' ? raw.snapshot : null;
  if (!snap) errors.push('缺少衣物摘要');
  const rawItems = snap && Array.isArray(snap.items) ? snap.items : [];
  if (snap && !Array.isArray(snap.items)) errors.push('衣物摘要無效');
  const items = rawItems.map(cleanSnapItem);
  if (items.some((x) => !x)) errors.push('衣物摘要項目無效');
  if (items.length > SNAPSHOT_MAX_ITEMS) errors.push('衣物摘要項目過多');
  for (const k of ['photoAssetId', 'photoThumbAssetId']) if (raw[k] && !cleanId(raw[k])) errors.push('照片引用無效');
  if (!!raw.photoAssetId !== !!raw.photoThumbAssetId) errors.push('照片與縮圖需同時存在');
  const value = {
    id, profileId,
    date: raw.date,
    outfitId: cleanId(raw.outfitId),
    snapshot: snap ? {
      outfitName: cleanText(snap.outfitName, 40) || '未命名穿搭',
      templateId: TEMPLATE_IDS.includes(snap.templateId) ? snap.templateId : null,
      items: items.filter(Boolean).slice(0, SNAPSHOT_MAX_ITEMS),
      removedItems: Array.isArray(snap.removedItems) ? snap.removedItems.map(cleanSummary).filter(Boolean).slice(0, 20) : [],
    } : null,
    photoAssetId: cleanId(raw.photoAssetId),
    photoThumbAssetId: cleanId(raw.photoThumbAssetId),
    notes: cleanText(raw.notes, LIMITS.note, true),
    createdAt: typeof raw.createdAt === 'string' && !Number.isNaN(Date.parse(raw.createdAt)) ? raw.createdAt : nowISO(),
    updatedAt: typeof raw.updatedAt === 'string' && !Number.isNaN(Date.parse(raw.updatedAt)) ? raw.updatedAt : nowISO(),
    schemaVersion: SCHEMA_VERSION,
  };
  return { ok: errors.length === 0, value, errors };
}

/** Build the frozen snapshot for a wear log from an outfit and the current garments. */
export function buildSnapshot(outfit, garmentById) {
  const t = TEMPLATES[outfit.templateId];
  const items = [];
  const push = (role, gid) => {
    const g = garmentById.get(gid);
    if (!g || !slotAccepts(role, g)) return;
    items.push({ role, garmentId: g.id, name: displayName(g), category: g.category, subcategory: g.subcategory, primaryColor: g.primaryColor, thumbAssetId: g.thumbAssetId, deletedAt: null });
  };
  for (const k of t.slots) if (outfit.slots[k]) push(k, outfit.slots[k]);
  for (const a of outfit.slots.accessories) push('accessories', a);
  return { outfitName: outfit.name, templateId: outfit.templateId, items, removedItems: (outfit.removedItems || []).map((x) => ({ ...x })) };
}

/* ========================================================================= */
/* Phase 4 — saved analysis summary & wishlist                                 */
/* ========================================================================= */

/** Frozen engine summary stored with an outfit saved from auto styling (informational only). */
export function normaliseOutfitAnalysis(a) {
  if (!a || typeof a !== 'object') return null;
  const score = Number(a.score);
  return {
    origin: a.origin === 'auto' ? 'auto' : 'manual',
    ruleVersion: typeof a.ruleVersion === 'string' ? cleanText(a.ruleVersion, 40) : null,
    score: Number.isFinite(score) ? Math.max(0, Math.min(100, Math.round(score * 10) / 10)) : null,
    style: STYLE_KEYS.includes(a.style) ? a.style : null,
    styles: pickMany(a.styles, STYLE_KEYS),
    status: ['valid', 'pending'].includes(a.status) ? a.status : null,
    season: pick(a.season, SEASONS),
    occasion: pick(a.occasion, OCCASIONS),
    evaluatedAt: typeof a.evaluatedAt === 'string' && !Number.isNaN(Date.parse(a.evaluatedAt)) ? a.evaluatedAt : null,
  };
}

export const WISH_STATUS = ['wanted', 'purchased'];
export const WISH_LIMITS = { name: 60, notes: 500 };
/** Categories a wishlist item may have (anything a garment can be). */
export function normaliseWishlist(raw, profileId) {
  const errors = {};
  if (!raw || typeof raw !== 'object') return { ok: false, value: null, errors: { _: '資料無效' } };
  const w = {};
  w.id = cleanId(raw.id) || uid();
  w.profileId = profileId;
  w.name = cleanText(raw.name, WISH_LIMITS.name);
  w.category = pick(raw.category, CAT_KEYS);
  if (!w.category) errors.category = '請選擇類別';
  w.subcategory = pick(raw.subcategory, subsOf(w.category).map((x) => x.key));
  w.primaryColor = normaliseColor(raw.primaryColor);
  w.secondaryColors = Array.isArray(raw.secondaryColors) ? raw.secondaryColors.map(normaliseColor).filter(Boolean).slice(0, 4) : [];
  w.fit = pick(raw.fit, FITS);
  w.material = cleanText(raw.material, LIMITS.material);
  w.length = pick(raw.length, LENGTHS);
  w.pattern = pick(raw.pattern, PATTERNS);
  w.thickness = pick(raw.thickness, THICKNESS);
  w.seasons = pickMany(raw.seasons, SEASONS);
  w.formality = pick(raw.formality, FORMALITY);
  w.styleTags = normaliseTags(raw.styleTags);
  const pr = parsePrice(raw.price);
  if (!pr.ok) errors.price = pr.error;
  w.price = pr.ok ? pr.value : null;
  w.currency = 'TWD';
  const u = checkUrl(raw.sourceUrl);
  if (!u.ok) errors.sourceUrl = u.error;
  w.sourceUrl = u.ok ? u.value : '';
  w.notes = cleanText(raw.notes, WISH_LIMITS.notes, true);
  w.imageAssetId = cleanId(raw.imageAssetId);
  w.thumbAssetId = cleanId(raw.thumbAssetId);
  if (!!w.imageAssetId !== !!w.thumbAssetId) errors.image = '圖片資料不完整';
  w.status = pick(raw.status, WISH_STATUS) || 'wanted';
  w.purchasedGarmentId = w.status === 'purchased' ? cleanId(raw.purchasedGarmentId) : null;
  w.purchasedAt = w.status === 'purchased' && typeof raw.purchasedAt === 'string' && !Number.isNaN(Date.parse(raw.purchasedAt)) ? raw.purchasedAt : null;
  w.source = raw.source === 'gap' ? 'gap' : 'manual';
  w.gapKey = w.source === 'gap' ? cleanText(raw.gapKey, 40) : '';
  w.createdAt = typeof raw.createdAt === 'string' && !Number.isNaN(Date.parse(raw.createdAt)) ? raw.createdAt : nowISO();
  w.updatedAt = typeof raw.updatedAt === 'string' && !Number.isNaN(Date.parse(raw.updatedAt)) ? raw.updatedAt : w.createdAt;
  w.schemaVersion = SCHEMA_VERSION;
  return { ok: Object.keys(errors).length === 0, value: w, errors };
}
export function wishDisplayName(w) {
  if (w.name) return w.name;
  const color = w.primaryColor ? w.primaryColor.name : '';
  return `${color}${subLabel(w.category, w.subcategory) || catLabel(w.category)}`.replace(/^其他/, '') || '未命名單品';
}

/* Phase 5 — per-profile weather location (city chosen by the user; coordinates rounded to 2 decimals) */
export function normaliseWeatherSetting(w) {
  const loc = w && w.location;
  if (!loc || typeof loc !== 'object') return { location: null };
  const lat = Number(loc.latitude); const lon = Number(loc.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return { location: null };
  return { location: {
    name: cleanText(loc.name, 60) || '自訂位置', admin1: cleanText(loc.admin1, 60), country: cleanText(loc.country, 60),
    latitude: Math.round(lat * 100) / 100, longitude: Math.round(lon * 100) / 100,
    timezone: typeof loc.timezone === 'string' && /^[A-Za-z_/+-]{1,40}$/.test(loc.timezone) ? loc.timezone : null,
    source: ['geolocation', 'builtin'].includes(loc.source) ? loc.source : 'search',
  } };
}
