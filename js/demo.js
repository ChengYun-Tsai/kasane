// KASANE. — Test mode: builds a clearly-labelled, separate test wardrobe from the v0.4 placeholder illustrations.
// Test data never enters a real wardrobe: it lives in its own profile flagged isTest:true.
import * as db from './db.js';
import { newProfile, newCapsule, normaliseGarment, COLORS } from './models.js';
import { buildGarmentAssets } from './image.js';
import { uid, nowISO } from './util.js';

const CAT = { '上衣': 'top', '下身': 'bottom', '外套': 'outer', '鞋子': 'shoes', '配件': 'accessory', '連身': 'onepiece' };
const SUB = { tee: 'tshirt', shirt: 'shirt', polo: 'polo', shoe: 'loafers', sneaker: 'sneakers', belt: 'belt', bag: 'bag' };

// Phase 4: optional attributes so the test wardrobe can demonstrate engine results. The jeans keep no
// seasons on purpose, so the test wardrobe also shows how "待確認" (missing data) is handled.
const ALL = ['春', '夏', '秋', '冬'];
const ATTR = {
  0: { fit: '合身', material: '棉', seasons: ALL, pattern: '素色' },
  1: { fit: '寬鬆', material: '棉', seasons: ALL, pattern: '素色' },
  2: { fit: '合身', material: '針織', seasons: ['春', '夏', '秋'], formality: '輕正式', pattern: '素色' },
  3: { fit: '寬鬆', material: '羊毛', seasons: ['春', '秋', '冬'], pattern: '素色' },
  4: { fit: '寬鬆', material: '棉', seasons: ALL, pattern: '素色' },
  5: { fit: '合身', material: '丹寧', pattern: '素色' },
  6: { fit: '寬鬆', material: '尼龍', seasons: ['春', '秋'], pattern: '素色' },
  7: { fit: '合身', material: '羊毛', seasons: ['秋', '冬'], formality: '輕正式', pattern: '素色' },
  8: { material: '皮革', seasons: ALL, pattern: '素色' },
  9: { material: '帆布', seasons: ALL, pattern: '素色' },
  10: { material: '皮革', seasons: ALL },
  11: { material: '帆布', seasons: ALL },
};

function nearestColor(hex) {
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [r, g, b] = rgb(hex);
  let best = COLORS[0];
  let bd = Infinity;
  for (const c of COLORS) {
    const [r2, g2, b2] = rgb(c.hex);
    const dd = (r - r2) ** 2 + (g - g2) ** 2 + (b - b2) ** 2;
    if (dd < bd) { bd = dd; best = c; }
  }
  return { name: best.name, hex: best.hex };
}

function svgToCanvas(svg) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = 720; c.height = 760;
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      resolve(c);
    };
    img.onerror = () => reject(new Error('示範圖片轉換失敗'));
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  });
}

export async function createTestProfile(onProgress = () => {}) {
  const res = await fetch('./assets/demo-garments.json', { cache: 'no-cache' });
  if (!res.ok) throw new Error('無法載入示範資料');
  const items = await res.json();
  const profile = newProfile({ name: '測試衣櫥', avatar: { type: 'text', text: 'T', tone: '#E6DCC6' }, isTest: true });
  await db.saveProfile(profile);
  const ids = [];
  let i = 0;
  for (const it of items) {
    onProgress(++i, items.length);
    const canvas = await svgToCanvas(it.svg);
    const built = await buildGarmentAssets(profile.id, canvas, false);
    const cat = CAT[it.cat] || 'top';
    let sub = SUB[it.kind] || null;
    if (it.kind === 'pants') sub = /丹寧/.test(it.name) ? 'jeans' : /寬褲/.test(it.name) ? 'wide' : 'chinos';
    if (it.kind === 'jacket') sub = /西裝/.test(it.name) ? 'blazer' : 'jacket';
    const t = nowISO();
    const { value } = normaliseGarment({
      id: uid(), category: cat, subcategory: sub, primaryColor: nearestColor(it.color),
      name: it.name, styleTags: it.style ? [it.style] : [], sourceType: 'demo', ...(ATTR[it.id] || {}),
      notes: '測試模式示範資料：插畫為 v0.4 設計佔位素材，不是真實衣物。',
      imageAssetId: built.main.id, thumbAssetId: built.thumb.id, createdAt: t, updatedAt: t,
    }, { profileId: profile.id });
    await db.saveGarment(profile.id, value, [built.main, built.thumb]);
    ids.push(value.id);
  }
  const cap = { ...newCapsule({ profileId: profile.id, name: '示範膠囊', purpose: '測試模式：示範膠囊衣櫥功能' }), garmentIds: ids.slice(0, 6) };
  await db.saveCapsule(profile.id, cap);
  return profile;
}
