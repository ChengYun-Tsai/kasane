// KASANE. Phase 5 — Styling › 靈感: reference photo → confirmed item features → similar pieces from the
// user's own wardrobe → Phase 4 engine check. The local models cannot reliably find several garments in
// one photo, so regions are marked by hand; per-region colour/category are suggestions to confirm.
// The reference photo stays in memory unless the user explicitly saves it with an outfit.
import * as db from './db.js';
import { S, registry, emit, hydrateImages, garmentMap, defaultDraft } from './state.js';
import { esc, toast, uid, nowISO, storageErrorMessage } from './util.js';
import { CATEGORIES, COLORS, MULTI_COLOR, FITS, PATTERNS, subsOf, catLabel, subLabel, displayName, emptySlots, normaliseOutfit, outfitSignature } from './models.js';
import { openDialog, icon, section, chipsHtml, colorDot } from './ui.js';
import { decodeFile, buildPhotoAssetsKind, ImageError } from './image.js';
import { createCropEditor } from './editor.js';
import { engineInput, RULE_VERSION } from './insights.js';
import { collageHtml } from './outfits.js';
import { cachedRun } from './engine/client.js';
import { ensureModels, runWithProgress } from './smartimg.js';
import { segment, classify, colorsFromMask, AiAborted } from './ai/client.js';
import { dominantColors, colorSuggestion, rgbToLab, hexToRgb, deltaE } from './ai/vision.js';

const OUTFIT_CATS = ['top', 'bottom', 'onepiece', 'shoes', 'outer', 'accessory'];
const st = { pid: null, src: null, regions: [], result: null, busy: false };
const I = () => { if (st.pid !== (S.profile && S.profile.id)) { st.pid = S.profile && S.profile.id; st.src = null; st.regions = []; st.result = null; } return st; };

/* ------------------------------ matching ------------------------------ */
/** Similarity 0–100 between a confirmed region feature and an owned garment (same category only). */
export function similarity(f, g) {
  if (g.category !== f.category) return 0;
  let s = 0;
  s += !f.subcategory || !g.subcategory ? 15 : f.subcategory === g.subcategory ? 30 : 0;
  if (f.color && g.primaryColor) {
    const fm = !!f.color.multi; const gmulti = !!g.primaryColor.multi;
    s += fm || gmulti ? (fm === gmulti ? 35 : 10) : 45 * (1 - Math.min(1, deltaE(rgbToLab(hexToRgb(f.color.hex)), rgbToLab(hexToRgb(g.primaryColor.hex))) / 45));
  }
  s += !f.fit || !g.fit ? 5 : f.fit === g.fit ? 10 : 0;
  s += !f.pattern || !g.pattern ? 7 : f.pattern === g.pattern ? 15 : (f.pattern === '素色') !== (g.pattern === '素色') ? 0 : 7;
  return Math.round(s);
}
export const SIMILAR_MIN = 55;
function participating() {
  const hidden = new Set((S.profile.settings && S.profile.settings.hiddenCategories) || []);
  return S.garments.filter((g) => g.status === 'active' && OUTFIT_CATS.includes(g.category) && !hidden.has(g.category) && !(g.analysis && g.analysis.includeInOutfits === false));
}

async function analyseLook() {
  const s = I(); const gen = S.gen;
  const pool = participating();
  const regs = s.regions.filter((r) => r.category);
  const matches = regs.map((r) => {
    const ranked = pool.map((g) => ({ g, score: similarity(r, g) })).filter((x) => x.score > 0).sort((a, b) => b.score - a.score || (a.g.id < b.g.id ? -1 : 1));
    return { region: r, ranked: ranked.slice(0, 3), best: ranked[0] && ranked[0].score >= SIMILAR_MIN ? ranked[0] : null };
  });
  const include = []; const seenCat = new Set();
  for (const m of matches) if (m.best && !seenCat.has(m.best.g.category)) { if (m.best.g.category !== 'accessory') seenCat.add(m.best.g.category); include.push(m.best.g.id); }
  let rec = null; let err = null;
  if (include.length) {
    try { ({ result: rec } = await cachedRun('styling', 'recommend', engineInput({ includeIds: include }), { limit: 3 })); } catch (e) { err = e.message; }
  }
  if (gen !== S.gen) return;
  s.result = { matches, include, rec, err, at: Date.now() };
  emit('render');
}

/* ------------------------------ rendering ------------------------------ */
function regionRow(r, i) {
  const sug = r.sugg;
  return `<div class="panel region"><div class="row"><div><span class="eyebrow">區域 ${i + 1} · ${r.source === 'auto' ? '自動分析（整張圖）' : '手動框選'}</span>
      <h4>${r.category ? esc(catLabel(r.category)) + (r.subcategory ? ` · ${esc(subLabel(r.category, r.subcategory))}` : '') : '請選擇類別'}</h4></div>
      <button type="button" class="danger-outline" data-a="inrm" data-i="${i}" aria-label="刪除區域 ${i + 1}">${icon('trash')}</button></div>
    <div class="region-body"><canvas class="region-thumb" data-region="${i}" width="96" height="96" aria-hidden="true"></canvas>
    <div class="grow">
      <div class="field"><label>類別</label>${chipsHtml(CATEGORIES.filter((c) => OUTFIT_CATS.includes(c.key)).map((c) => [c.key, c.label]), r.category, 'incat', { name: `區域 ${i + 1} 類別` }).replace(/data-act="incat"/g, `data-a="incat" data-i="${i}"`)}</div>
      ${r.category ? `<div class="field"><label>子類別</label><select data-change="insub" data-i="${i}"><option value="">未指定</option>${subsOf(r.category).map((x) => `<option value="${esc(x.key)}" ${x.key === r.subcategory ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}</select></div>` : ''}
      <div class="field"><label>顏色</label><div class="swatches sm">${[...COLORS, MULTI_COLOR].map((c) => `<button type="button" class="sw ${r.color && r.color.name === c.name ? 'on' : ''}" aria-pressed="${!!(r.color && r.color.name === c.name)}" data-a="incolor" data-i="${i}" data-name="${esc(c.name)}" data-hex="${esc(c.hex)}" data-multi="${c.multi ? 1 : 0}" title="${esc(c.name)}">${colorDot(c.hex, c.multi)}</button>`).join('')}</div></div>
      <div class="grid2"><label class="field">版型<select data-change="infit" data-i="${i}"><option value="">不指定</option>${FITS.map((x) => `<option ${r.fit === x ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select></label>
      <label class="field">圖案<select data-change="inpat" data-i="${i}"><option value="">不指定</option>${PATTERNS.map((x) => `<option ${r.pattern === x ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select></label></div>
      ${sug ? `<p class="hint">建議（待確認）：${esc(sug)}</p>` : ''}
    </div></div></div>`;
}

function resultHtml() {
  const s = I(); const r = s.result; if (!r) return '';
  const gm = garmentMap();
  const rows = r.matches.map((m, i) => {
    const lbl = `${catLabel(m.region.category)}${m.region.color ? `・${m.region.color.name}` : ''}`;
    if (!m.best) return `<li class="vrow miss"><span class="grow"><strong>區域 ${s.regions.indexOf(m.region) + 1}（${esc(lbl)}）</strong><br><span class="muted">衣櫥中沒有相似單品${m.ranked[0] ? `（最接近：${esc(displayName(m.ranked[0].g))} ${m.ranked[0].score}%）` : ''}</span></span>
      <button type="button" data-a="ingap">查看缺少單品</button><button type="button" data-a="inwish" data-i="${i}">加入願望清單</button></li>`;
    return `<li class="vrow"><img data-asset="${esc(m.best.g.thumbAssetId)}" alt=""><span class="grow"><strong>區域 ${s.regions.indexOf(m.region) + 1}（${esc(lbl)}）→ ${esc(displayName(m.best.g))}</strong> <span class="muted">相似度 ${m.best.score}%</span>
      ${m.ranked.length > 1 ? `<br><span class="muted">其他：${m.ranked.slice(1).map((x) => `${esc(displayName(x.g))} ${x.score}%`).join('、')}</span>` : ''}</span></li>`;
  }).join('');
  let looks;
  if (!r.include.length) looks = '<div class="panel empty">沒有找到相似的現有單品，無法組成穿搭。可以查看缺少單品分析，或把需要的單品加入願望清單。</div>';
  else if (r.err) looks = `<div class="panel">${esc(r.err)}</div>`;
  else if (!r.rec.items.length) looks = `<div class="panel"><p><strong>相似單品無法組成有效穿搭</strong></p><p class="muted">${esc(r.rec.reasonIfEmpty || '')}</p></div>`;
  else looks = `<div class="outfits auto-grid">${r.rec.items.map((x) => {
    const o = { templateId: x.templateId, slots: { ...emptySlots(), ...x.slots } };
    const names = [x.slots.top, x.slots.bottom, x.slots.onepiece, x.slots.shoes].filter(Boolean).map((id) => gm.get(id)).filter(Boolean).map(displayName);
    return `<article class="look">${collageHtml(o)}<div class="info"><div class="eyebrow">${esc(x.styleLabel)} · ${x.score} 分</div><h3>${esc(names.join(' × '))}</h3>
      <ul class="reasons">${x.reasons.slice(0, 2).map((t) => `<li>${esc(t)}</li>`).join('')}</ul>
      <div class="row"><button type="button" data-a="inload" data-sig="${esc(x.sig)}">${icon('edit')}載入自由搭配</button><button type="button" data-a="insave" data-sig="${esc(x.sig)}">♡ 收藏</button></div></div></article>`;
  }).join('')}</div>`;
  return `<div class="section">${section('Matches', '衣櫥中的相似單品')}<ul class="plain vlist">${rows}</ul></div>
    <div class="section">${section('Looks you can wear', '用現有衣櫥實現')}${looks}<p class="note">優先使用你已有的衣物；只有找不到相似單品時，才提供缺口分析與願望清單入口，不會自動產生購物清單。</p></div>`;
}

export function inspireTabHtml() {
  const s = I();
  if (!s.src) {
    return `<div class="panel inspo-start"><span class="eyebrow">Inspiration</span><h3>上傳一張穿搭參考照片</h3>
      <p class="muted">照片只在這台裝置分析，預設不會儲存。之後框選照片中的衣物、確認類別與顏色，再從你的衣櫥找相似單品。</p>
      <div class="btns"><button type="button" class="primary" data-a="inpick">${icon('image')}選擇照片</button></div><input type="file" id="in-inspo" accept="image/*" hidden>
      <p class="hint">真人換裝與虛擬試穿不在此功能範圍內。</p></div>`;
  }
  return `<div class="panel"><div class="row"><div><span class="eyebrow">Reference</span><h3>框選衣物區域</h3></div><button type="button" class="smalllink" data-a="inclear">換一張照片</button></div>
      <div id="inspo-crop" class="inspo-crop"></div>
      <div class="btns"><button type="button" data-a="inadd">${icon('plus')}加入框選區域</button><button type="button" data-a="inauto">自動分析整張圖片</button></div>
      <p class="hint">本機模型無法可靠地自動找出同一張照片中的多件衣物，因此請逐件框選（拖曳框線）後按「加入框選區域」。「自動分析整張圖片」只適合單一衣物的照片。</p></div>
    ${s.regions.map(regionRow).join('')}
    ${s.regions.length ? `<div class="btns section"><button type="button" class="primary" data-a="inmatch" ${s.regions.some((r) => r.category) ? '' : 'disabled'}>從衣櫥尋找相似單品</button></div>` : ''}
    ${resultHtml()}`;
}

let editor = null;
export function afterInspire(root) {
  const s = I();
  const f = root.querySelector('#in-inspo');
  if (f) f.addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0]; if (!file) return;
    try { const d = await decodeFile(file); s.src = d.canvas; s.regions = []; s.result = null; emit('render'); } catch (err) { toast(err instanceof ImageError ? err.message : '無法讀取此圖片', 'error'); }
  });
  const host = root.querySelector('#inspo-crop');
  if (editor) { try { editor.destroy(); } catch (_) { /* noop */ } editor = null; }
  if (host && s.src) { editor = createCropEditor(host, s.src); editor.setAspect('free'); }
  for (const c of root.querySelectorAll('canvas[data-region]')) {
    const r = s.regions[Number(c.dataset.region)]; if (!r || !s.src) continue;
    const x = c.getContext('2d'); const W = s.src.width; const H = s.src.height;
    const sw = r.w * W; const sh = r.h * H; const k = Math.min(96 / sw, 96 / sh);
    x.clearRect(0, 0, 96, 96); x.drawImage(s.src, r.x * W, r.y * H, sw, sh, (96 - sw * k) / 2, (96 - sh * k) / 2, sw * k, sh * k);
  }
  hydrateImages(root);
}

/* ------------------------------ actions ------------------------------ */
function regionCanvas(r) {
  const W = st.src.width; const H = st.src.height;
  const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(r.w * W)); c.height = Math.max(1, Math.round(r.h * H));
  c.getContext('2d').drawImage(st.src, r.x * W, r.y * H, c.width, c.height, 0, 0, c.width, c.height);
  return c;
}
/** Colour without any model: dominant colour of the central part of the region (manual-assist mode). */
function manualColor(c) {
  const w = 120; const h = 120; const t = document.createElement('canvas'); t.width = w; t.height = h;
  const x = t.getContext('2d', { willReadFrequently: true }); x.drawImage(c, 0, 0, w, h);
  const data = x.getImageData(0, 0, w, h).data; const wts = new Float32Array(w * h);
  for (let yy = 0; yy < h; yy += 1) for (let xx = 0; xx < w; xx += 1) wts[yy * w + xx] = Math.abs(xx - w / 2) < w * 0.3 && Math.abs(yy - h / 2) < h * 0.3 ? 1 : 0;
  return colorSuggestion(dominantColors(data, wts), COLORS, MULTI_COLOR);
}
async function addRegion(auto) {
  const s = I(); if (!s.src) return;
  const crop = auto ? { x: 0, y: 0, w: 1, h: 1 } : editor.state().crop;
  if (crop.w < 0.04 || crop.h < 0.04) { toast('框選範圍太小'); return; }
  const r = { id: uid(), ...crop, category: null, subcategory: null, color: null, fit: null, pattern: null, source: auto ? 'auto' : 'manual', sugg: '' };
  const c = regionCanvas(r);
  const useModel = await ensureModels('recognize');
  if (useModel) {
    try {
      const out = await runWithProgress('分析區域', async (onStage) => {
        const seg = await segment(c, { onStage }); const cls = await classify(c, { onStage });
        return { cls, col: colorsFromMask(c, seg.mask, seg.size, COLORS, MULTI_COLOR) };
      });
      const bits = [];
      if (out.cls.status === 'suggest') { r.category = out.cls.category; r.subcategory = out.cls.subcategory; bits.push(`類別 ${catLabel(out.cls.category)}（模型 ${Math.round(out.cls.catProb * 100)}%）`); } else bits.push('類別無法可靠判斷');
      if (out.col.color) {
        if (out.col.color.confidence === 'high') { r.color = { name: out.col.color.primary.name, hex: out.col.color.primary.hex, multi: !!out.col.color.primary.multi }; bits.push(`顏色 ${out.col.color.primary.name}`); }
        else bits.push(`顏色可能是 ${[out.col.color.primary, ...(out.col.color.alternatives || [])].map((c) => c.name).join('、')}（低可信度，未選取）`);
      }
      if (out.col.pattern.value) bits.push(`圖案可能為${out.col.pattern.value}（未選取）`);
      r.sugg = `${bits.join('、')}。只預先選取可信的項目，請逐項確認或修改。`;
    } catch (e) {
      if (!(e instanceof AiAborted)) toast(`模型分析失敗：${e.message}；改用手動輔助`, 'error');
      const col = manualColor(c); if (col) r.color = { name: col.primary.name, hex: col.primary.hex, multi: !!col.primary.multi };
      r.sugg = '手動輔助：顏色取自區域中央，未使用模型。';
    }
  } else {
    const col = manualColor(c); if (col) r.color = { name: col.primary.name, hex: col.primary.hex, multi: !!col.primary.multi };
    r.sugg = '手動輔助：顏色取自區域中央，未使用模型；請自行選擇類別。';
  }
  if (S.profile.id !== s.pid) return;
  s.regions.push(r); s.result = null; emit('render');
}

async function saveLook(x, withRef) {
  const s = I(); const pid = S.profile.id; const gen = S.gen; const gm = garmentMap();
  const slots = { ...emptySlots(), ...x.slots, accessories: [...(x.slots.accessories || [])] };
  const sig = outfitSignature({ templateId: x.templateId, slots });
  if (S.outfits.some((o) => (o.signature || outfitSignature(o)) === sig)) { toast('相同穿搭已在收藏中'); return; }
  let assets = []; let refId = null;
  try {
    if (withRef && s.src) { const b = await buildPhotoAssetsKind(pid, s.src, false, 'outfit'); assets = [b.main]; refId = b.main.id; }
    const now = nowISO();
    const res = normaliseOutfit({ id: uid(), templateId: x.templateId, slots, locked: [], name: `靈感：${[x.slots.top, x.slots.bottom, x.slots.onepiece].filter(Boolean).map((id) => displayName(gm.get(id))).join(' × ')}`.slice(0, 40), styleTags: [x.styleLabel], seasonTags: [], occasionTags: [], notes: '', isFavorite: true, removedItems: [], ruleVersion: RULE_VERSION, tryOnAssetId: null, referenceAssetId: refId, analysis: { origin: 'auto', ruleVersion: RULE_VERSION, score: x.score, style: x.style, styles: x.styles, status: x.status, evaluatedAt: now }, createdAt: now, updatedAt: now }, pid);
    if (!res.ok) { toast(res.errors.join('、'), 'error'); return; }
    if (gen !== S.gen) return;
    await db.saveOutfit(pid, res.value, assets);
    toast(withRef ? '已收藏，並儲存參考圖片' : '已收藏（參考圖片未儲存）'); emit('data');
  } catch (e) { toast(storageErrorMessage(e), 'error'); }
}

Object.assign(registry.actions, {
  styleinspo: () => { S.ui.styleTab = 'inspo'; emit('render'); },
  inpick: () => { const f = document.querySelector('#in-inspo'); if (f) { f.value = ''; f.click(); } },
  inclear: () => { st.src = null; st.regions = []; st.result = null; emit('render'); },
  inadd: () => addRegion(false),
  inauto: () => addRegion(true),
  inrm: (t) => { st.regions.splice(Number(t.dataset.i), 1); st.result = null; emit('render'); },
  incat: (t) => { const r = st.regions[Number(t.dataset.i)]; if (r) { r.category = t.dataset.v; if (!subsOf(r.category).some((x) => x.key === r.subcategory)) r.subcategory = null; st.result = null; emit('render'); } },
  incolor: (t) => { const r = st.regions[Number(t.dataset.i)]; if (r) { r.color = { name: t.dataset.name, hex: t.dataset.hex, multi: t.dataset.multi === '1' }; st.result = null; emit('render'); } },
  inmatch: () => analyseLook(),
  ingap: () => { S.ui.anaTab = 'gaps'; emit('navigate', { page: 'analysis' }); },
  inwish: (t) => { const m = st.result && st.result.matches[Number(t.dataset.i)]; if (m && registry.fns.openWishForm) registry.fns.openWishForm(null, { category: m.region.category, subcategory: m.region.subcategory, primaryColor: m.region.color, fit: m.region.fit, pattern: m.region.pattern, source: 'manual', name: '', seasons: [] }); },
  inload: (t) => { const x = st.result && st.result.rec && st.result.rec.items.find((y) => y.sig === t.dataset.sig); if (x) registry.fns.autoLoad(x); },
  insave: (t) => {
    const x = st.result && st.result.rec && st.result.rec.items.find((y) => y.sig === t.dataset.sig); if (!x) return;
    const h = openDialog({ title: '收藏這套穿搭', size: 'sm', body: '<p>穿搭只記錄你衣櫥中的衣物。</p><label class="check"><input type="checkbox" id="in-ref"> 同時儲存這張參考圖片（存在本機，可隨備份匯出）</label>',
      footer: '<button type="button" data-act="cancel">取消</button><button type="button" class="primary" data-act="ok">收藏</button>',
      actions: { cancel: () => h.close(), ok: () => { const ref = h.el.querySelector('#in-ref').checked; h.close(true); saveLook(x, ref); } } });
  },
});
Object.assign(registry.changes, {
  insub: (t) => { const r = st.regions[Number(t.dataset.i)]; if (r) { r.subcategory = t.value || null; st.result = null; emit('render'); } },
  infit: (t) => { const r = st.regions[Number(t.dataset.i)]; if (r) { r.fit = t.value || null; st.result = null; } },
  inpat: (t) => { const r = st.regions[Number(t.dataset.i)]; if (r) { r.pattern = t.value || null; st.result = null; } },
});
registry.fns = Object.assign(registry.fns || {}, { inspireTabHtml, afterInspire });
void defaultDraft;
