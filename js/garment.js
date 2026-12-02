// KASANE. — garment registration / edit form and detail view
import * as db from './db.js';
import { S, emit, assetUrls, dropUrl, hydrateImages, visibleCategories, hiddenSet, registry } from './state.js';
import { esc, toast, nowISO, uid, storageErrorMessage, fmtPrice, fmtDate, fmtBytes, checkUrl } from './util.js';
import {
  CATEGORIES, CAT_BY_KEY, catLabel, subsOf, subLabel, sizeFieldsFor, SIZE_FIELDS, COLORS, MULTI_COLOR,
  SEASONS, FITS, LENGTHS, PATTERNS, THICKNESS, FORMALITY, MATERIAL_SUGGEST, DEFAULT_STYLES, LIMITS,
  normaliseGarment, normaliseImageEdit, defaultAnalysis, autoName, displayName, outfitRefs, slotAccepts, accessoryConflicts, OUTFIT_SLOTS,
} from './models.js';
import { decodeFile, decodeBlob, buildGarmentAssets, buildOriginalAsset, buildCutoutAsset, sampleColor, assetToBlob, ImageError, MAIN_MAX } from './image.js';
import { createCropEditor, ASPECTS } from './editor.js';
import { openDialog, confirmDialog, icon, colorDot, chipsHtml } from './ui.js';
import { removeBackground } from './smartimg.js';
import { estimateStyles, estimateHtml } from './styleestimate.js';
import { nearestPalette, rgbToLab, hexToRgb } from './ai/vision.js';
import { openUrlImport } from './urlimport.js';

const ACCEPT = 'image/jpeg,image/png,image/webp,image/heic,image/heif,image/gif,image/avif,.heic,.heif,.jpg,.jpeg,.png,.webp';

function styleVocabulary() {
  const set = new Set(DEFAULT_STYLES);
  if (S.profile && S.profile.settings) for (const t of S.profile.settings.customStyles || []) set.add(t);
  for (const g of S.garments) for (const t of g.styleTags || []) set.add(t);
  return [...set];
}

/* =========================================================================
   FORM
   ========================================================================= */
export function openGarmentForm({ garment = null, presetCategory = null, prefill = null, purchaseWishId = null, prefillImageBlob = null, onSaved = null } = {}) {
  if (!S.profile) return;
  const pid = S.profile.id;
  const gen = S.gen;
  const editing = !!garment;
  const vis = visibleCategories().map((c) => c.key);
  const pf = !garment && prefill ? prefill : null; // wishlist → wardrobe purchase prefill (never assumed beyond what the wish holds)
  const initialCat = garment ? garment.category : pf && pf.category ? pf.category : (presetCategory && vis.includes(presetCategory) ? presetCategory : null);
  const src = garment || pf || null;

  const d = {
    category: initialCat,
    subcategory: src ? src.subcategory || null : null,
    primaryColor: src ? src.primaryColor || null : null,
    secondaryColors: src ? [...(src.secondaryColors || [])] : [],
    fit: src ? src.fit || null : null,
    length: src ? src.length || null : null,
    pattern: src ? src.pattern || null : null,
    thickness: src ? src.thickness || null : null,
    formality: src ? src.formality || null : null,
    seasons: src ? [...(src.seasons || [])] : [],
    styleTags: src ? [...(src.styleTags || [])] : [],
    styleRejected: garment ? [...(garment.styleRejected || [])] : [],
    sizes: garment ? { ...garment.sizes } : {},
    analysis: garment ? { ...garment.analysis } : defaultAnalysis(initialCat),
    sourceType: garment ? garment.sourceType : null,
    customColors: [],
  };
  if (src) {
    for (const c of [src.primaryColor, ...(src.secondaryColors || [])]) {
      if (c && c.custom && !d.customColors.some((x) => x.hex === c.hex && x.name === c.name)) d.customColors.push(c);
    }
  }
  // decoded: working image (may be the background-removed version); original: the photo before background removal
  // (set only while a cut-out is in use). source: where the original comes from — 'new' upload, the saved original
  // 'asset', or a 'legacy' garment saved before originals were kept (its current image becomes the original).
  const img = { mode: garment ? 'existing' : 'none', decoded: null, editor: null, original: null, seg: null, source: null, cutoutKept: false, editInit: null };
  let dirty = false;
  const touch = () => { dirty = true; };

  const catChoices = () => {
    const keys = CATEGORIES.map((c) => c.key).filter((k) => vis.includes(k) || k === d.category);
    return keys.map((k) => [k, catLabel(k) + (hiddenSet().has(k) ? '（隱藏）' : '')]);
  };

  const body = `
  <form class="gform" novalidate autocomplete="off">
    <section class="fsec">
      <div class="fhead"><span class="eyebrow">Step 1</span><h3>衣物圖片 <em class="req">必填</em></h3></div>
      <div id="g-img" class="img-zone"></div>
      <p class="field-error" id="err-image" role="alert"></p>
      <input type="file" id="in-camera" accept="image/*" capture="environment" hidden>
      <input type="file" id="in-library" accept="image/*" hidden>
      <input type="file" id="in-upload" accept="${ACCEPT}" hidden>
      <input type="file" id="in-shot" accept="image/*" hidden>
    </section>

    <section class="fsec">
      <div class="fhead"><span class="eyebrow">Step 2</span><h3>基本資料</h3></div>
      <div class="field"><label>衣物類別 <em class="req">必填</em></label><div id="g-cat"></div><p class="field-error" id="err-category" role="alert"></p></div>
      <div class="field" id="g-sub-wrap"></div>
      <div class="field color-field"><label>主要顏色 <em class="req">必填</em></label>
        <div class="btns color-tools"><button type="button" data-act="pickopen" id="g-pickbtn" aria-expanded="false">${icon('dropper')}從照片吸取顏色</button></div>
        <div id="g-picker" class="picker" hidden></div>
        <div id="g-pcolor"></div><p class="field-error" id="err-primaryColor" role="alert"></p></div>
      <div class="field"><label>次要顏色 <span class="opt">選填，最多 4 個</span></label><div id="g-scolor"></div></div>
      <div class="field"><label for="g-name">衣物名稱 <span class="opt">選填</span></label>
        <input id="g-name" name="name" maxlength="${LIMITS.name}" value="${esc(src ? src.name || '' : '')}" placeholder="">
        <span class="hint" id="g-name-hint"></span></div>
      <div class="field"><label for="g-url">商品來源網址 <span class="opt">選填</span></label>
        <input id="g-url" name="sourceUrl" type="url" inputmode="url" maxlength="2048" value="${esc(src ? src.sourceUrl || '' : '')}" placeholder="https://">
        <span class="hint">只記錄來源。可在 Step 1 使用「商品網址」讀取允許跨來源讀取的網站。</span>
        <p class="field-error" id="err-sourceUrl" role="alert"></p></div>
    </section>

    <section class="fsec est-sec">
      <div class="fhead"><span class="eyebrow">Style</span><h3>適合的風格 <span class="opt">KASANE. 自動推估</span></h3></div>
      <div id="g-est"></div>
      <details class="est-manual"><summary>手動修正（選填）</summary>
        <div class="field"><label>我確認的風格標籤 <span class="opt">可複選，不必填寫</span></label><div id="g-styles"></div>
          <div class="inline-add"><input id="g-newtag" maxlength="${LIMITS.tag}" placeholder="自訂標籤"><button type="button" data-act="addtag">${icon('plus')}加入</button></div>
          <p class="hint">手動標籤會和推估分開保存。六種風格名稱的標籤也會作為穿搭分析的參考（沿用 Phase 4 規則）。</p></div>
      </details>
    </section>

    <details class="fsec more" ${editing || pf ? 'open' : ''}>
      <summary><span><span class="eyebrow">Optional</span><h3>進階資料</h3></span><span class="muted">選填，可日後再補</span></summary>
      <div class="grid2">
        <div class="field"><label for="g-brand">品牌</label><input id="g-brand" name="brand" maxlength="${LIMITS.brand}" value="${esc(garment ? garment.brand : '')}"></div>
        <div class="field"><label for="g-price">購買價格（NT$）</label><input id="g-price" name="price" inputmode="decimal" maxlength="14" value="${src && src.price !== null && src.price !== undefined ? esc(src.price) : ''}"><p class="field-error" id="err-price" role="alert"></p></div>
      </div>
      <div class="field"><label>尺寸</label><div id="g-sizes" class="grid2 sizes"></div></div>
      <div class="field"><label for="g-material">材質</label><input id="g-material" name="material" list="material-list" maxlength="${LIMITS.material}" value="${esc(src ? src.material || '' : '')}">
        <datalist id="material-list">${MATERIAL_SUGGEST.map((m) => `<option value="${esc(m)}">`).join('')}</datalist></div>
      <div class="field"><label>版型</label><div id="g-fit"></div></div>
      <div class="field"><label>衣長</label><div id="g-length"></div></div>
      <div class="field"><label>圖案</label><div id="g-pattern"></div></div>
      <div class="field"><label>厚薄程度</label><div id="g-thickness"></div></div>
      <div class="field"><label>適用季節 <span class="opt">可複選</span></label><div id="g-seasons"></div></div>
      <div class="field"><label>正式程度</label><div id="g-formality"></div></div>
      <div class="field"><label for="g-notes">備註</label><textarea id="g-notes" name="notes" rows="3" maxlength="${LIMITS.note}">${esc(src ? src.notes || '' : '')}</textarea></div>
      <div class="field analysis-box"><label>穿搭分析設定</label><div id="g-analysis"></div></div>
    </details>
  </form>`;

  const saveLabel = editing ? '儲存變更' : purchaseWishId ? '購入並加入衣櫥' : '儲存至衣櫥';
  const footer = `<span class="foot-note muted">${editing ? '修改後請按儲存' : purchaseWishId ? '已帶入願望清單資料，請確認圖片後儲存' : '必填：圖片、類別、主要顏色'}</span><button type="button" data-act="cancel">取消</button><button type="button" class="primary" data-act="save">${saveLabel}</button>`;

  const h = openDialog({
    title: editing ? '編輯衣物' : purchaseWishId ? '購入：加入衣櫥' : '新增衣物', size: 'lg', cls: 'kdlg-form', body, footer,
    onRequestClose: async () => {
      if (!dirty) return true;
      return confirmDialog({ title: '放棄未儲存的變更？', message: '<p>目前輸入的資料與圖片尚未儲存。</p>', confirmLabel: '放棄變更', danger: true });
    },
    onClosed: () => { if (img.editor) img.editor.destroy(); img.decoded = null; },
    actions: {
      cancel: () => h.close(),
      save: () => save(),
      src: (t) => {
        d.sourceType = t.dataset.v;
        const map = { camera: '#in-camera', library: '#in-library', upload: '#in-upload', screenshot: '#in-shot' };
        const input = root().querySelector(map[t.dataset.v]);
        input.value = '';
        input.click();
      },
      rotl: () => { img.editor && img.editor.rotate(-1); touch(); updateInfo(); },
      rotr: () => { img.editor && img.editor.rotate(1); touch(); updateInfo(); },
      reset: () => { img.editor && img.editor.reset(); renderAspect(); updateInfo(); },
      aspect: (t) => { img.editor && img.editor.setAspect(t.dataset.v); touch(); renderAspect(); updateInfo(); },
      replace: () => { renderSourcePicker(true); },
      urlimp: () => openUrlImport({ target: 'garment', initial: root().querySelector('#g-url').value, onResult: (r) => applyImport(r) }),
      aibg: async (t) => {
        if (!img.decoded) return;
        t.disabled = true;
        const base = img.original || img.decoded;
        const res = await removeBackground(base.canvas);
        t.disabled = false;
        if (!h.open || gen !== S.gen || !res) return;
        const keep = img.editor ? img.editor.state() : null;
        if (!img.original) img.original = img.decoded;
        img.seg = { mask: res.mask, size: res.size }; img.cutoutKept = false;
        img.decoded = { ...img.original, canvas: res.canvas, hasAlpha: true };
        touch(); if (img.editor) img.editor.destroy(); renderEditor(keep); toast('已套用去背；原圖會保留，可隨時還原');
      },
      aiundo: () => {
        if (!img.original) return;
        const keep = img.editor ? img.editor.state() : null;
        img.decoded = img.original; img.original = null; img.cutoutKept = false;
        touch(); if (img.editor) img.editor.destroy(); renderEditor(keep); toast('已還原為原圖（未去背）');
      },
      photoedit: () => enterEdit(),
      photobg: async () => { if (await enterEdit()) { const b = root().querySelector('[data-act=aibg]'); if (b) b.click(); } },
      photorestore: async () => { if (await enterEdit({ restore: true })) toast('已載入原圖；儲存後衣櫥會顯示未去背的照片'); },
      pickopen: () => openPicker(),
      pickclose: () => closePicker(),
      pickuse: (t) => usePicked(t.dataset.v),
      estreject: (t) => { toggleIn(d.styleRejected, t.dataset.v); touch(); renderEstimate(); },
      keepimg: () => { if (img.editor) { img.editor.destroy(); img.editor = null; } img.decoded = null; img.original = null; img.source = null; img.cutoutKept = false; img.mode = 'existing'; closePicker(); renderImage(); },
      cat: (t) => {
        const v = t.dataset.v;
        if (d.category === v) return;
        d.category = v;
        if (!subsOf(v).some((s) => s.key === d.subcategory)) d.subcategory = null;
        if (!d.analysis.overridden) d.analysis = defaultAnalysis(v);
        touch(); renderCat(); renderSub(); renderSizes(); renderAnalysis(); renderNameHint(); renderEstimate(); clearErr('category');
      },
      pcolor: (t) => { d.primaryColor = colorFromBtn(t); touch(); renderColors(); renderNameHint(); renderEstimate(); clearErr('primaryColor'); },
      scolor: (t) => {
        const c = colorFromBtn(t);
        const i = d.secondaryColors.findIndex((x) => x.hex === c.hex && x.name === c.name);
        if (i >= 0) d.secondaryColors.splice(i, 1);
        else if (d.secondaryColors.length < 4) d.secondaryColors.push(c);
        else toast('次要顏色最多 4 個');
        touch(); renderColors();
      },
      customcolor: (t) => toggleCustom(t.dataset.v),
      addcustom: (t) => addCustomColor(t.dataset.v),
      single: (t) => { const k = t.dataset.k; d[k] = d[k] === t.dataset.v ? null : t.dataset.v; touch(); renderSingles(); renderEstimate(); },
      season: (t) => { toggleIn(d.seasons, t.dataset.v); touch(); renderSeasons(); },
      tag: (t) => { toggleIn(d.styleTags, t.dataset.v); touch(); renderStyles(); renderEstimate(); },
      addtag: () => addTag(),
      analysisreset: () => { d.analysis = defaultAnalysis(d.category); touch(); renderAnalysis(); },
    },
  });
  const root = () => h.el;

  // ------------------------------ image ------------------------------
  for (const id of ['in-camera', 'in-library', 'in-upload', 'in-shot']) {
    root().querySelector('#' + id).addEventListener('change', (e) => {
      const f = e.target.files && e.target.files[0];
      if (f) loadFile(f);
    });
  }
  const zone = root().querySelector('#g-img');
  zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('drag'); });
  zone.addEventListener('dragleave', () => zone.classList.remove('drag'));
  root().addEventListener('paste', (e) => {
    const items = e.clipboardData ? [...e.clipboardData.items] : [];
    const it = items.find((x) => x.kind === 'file' && x.type.startsWith('image/'));
    if (!it) return;
    e.preventDefault();
    const f = it.getAsFile(); if (f) { d.sourceType = d.sourceType || 'screenshot'; loadFile(f); }
  });
  zone.addEventListener('drop', (e) => {
    e.preventDefault(); zone.classList.remove('drag');
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) { d.sourceType = d.sourceType || 'upload'; loadFile(f); }
  });

  function renderSourcePicker(canCancel = false) {
    if (img.editor) { img.editor.destroy(); img.editor = null; }
    zone.innerHTML = `<div class="src-grid">
      <button type="button" class="src" data-act="src" data-v="camera">${icon('camera')}<span>拍照</span><small>iPhone 相機</small></button>
      <button type="button" class="src" data-act="src" data-v="library">${icon('image')}<span>相簿</span><small>手機相簿選取</small></button>
      <button type="button" class="src" data-act="src" data-v="upload">${icon('upload')}<span>電腦上傳</span><small>JPEG · PNG · WebP · HEIC</small></button>
      <button type="button" class="src" data-act="src" data-v="screenshot">${icon('screenshot')}<span>商品截圖</span><small>搭配填寫來源網址</small></button>
      <button type="button" class="src" data-act="urlimp">${icon('copy')}<span>商品網址</span><small>網站允許時讀取圖片與名稱</small></button>
    </div><p class="hint drop-hint">可直接拖曳或貼上（⌘V／Ctrl+V）圖片。照片只會在本機處理，不會上傳。</p>
    ${canCancel ? '<button type="button" class="smalllink" data-act="keepimg">保留原圖片</button>' : ''}`;
  }

  async function loadFile(file) {
    const prevMode = img.mode;
    zone.innerHTML = '<div class="img-loading" role="status"><span class="spinner"></span>讀取圖片中…</div>';
    clearErr('image');
    try {
      const decoded = await decodeFile(file);
      if (!h.open || gen !== S.gen) return;
      img.decoded = decoded; img.original = null; img.seg = null; img.source = { kind: 'new' }; img.cutoutKept = false; img.editInit = null;
      img.mode = 'editing'; closePicker();
      touch();
      renderEditor();
    } catch (e) {
      if (!h.open) return;
      const msg = e instanceof ImageError ? e.message : '無法讀取此圖片';
      setErr('image', msg);
      toast(msg, 'error');
      img.mode = prevMode === 'existing' ? 'existing' : 'none';
      if (img.mode === 'existing') renderImage(); else renderSourcePicker();
    }
  }

  /**
   * Open the photo editor for a saved garment: starts from the kept original (and the kept cut-out, when the
   * garment uses one) with the saved rotation and crop. Garments saved before originals were kept start from
   * their current image, which then becomes the original. restore: start from the original without the cut-out.
   */
  async function enterEdit({ restore = false } = {}) {
    if (!garment) return false;
    zone.innerHTML = '<div class="img-loading" role="status"><span class="spinner"></span>載入原圖中…</div>';
    try {
      const origId = garment.originalAssetId || garment.imageAssetId;
      const rec = await db.getAsset(pid, origId);
      if (!rec) throw new ImageError('找不到原圖片', 'missing');
      const orig = await decodeBlob(assetToBlob(rec));
      let cut = null;
      if (!restore && garment.originalAssetId && garment.cutoutAssetId) {
        const cr = await db.getAsset(pid, garment.cutoutAssetId);
        if (cr) cut = await decodeBlob(assetToBlob(cr));
      }
      if (!h.open || gen !== S.gen) return false;
      img.source = garment.originalAssetId ? { kind: 'asset', assetId: garment.originalAssetId } : { kind: 'legacy', assetId: garment.imageAssetId };
      img.editInit = garment.originalAssetId && garment.imageEdit ? { rotation: garment.imageEdit.rotation, crop: garment.imageEdit.crop } : null;
      if (cut) { img.original = orig; img.decoded = { ...cut, hasAlpha: true }; img.cutoutKept = true; } else { img.original = null; img.decoded = orig; img.cutoutKept = false; }
      img.seg = null; img.mode = 'editing'; touch(); closePicker(); renderEditor(img.editInit);
      return true;
    } catch (e) {
      toast(e.message || '無法載入圖片', 'error');
      img.mode = 'existing'; renderImage();
      return false;
    }
  }

  function renderEditor(initial = null) {
    zone.innerHTML = `<div class="editor-wrap"><div class="crop-host"></div>
      <div class="editor-tools">
        <div class="btns">
          <button type="button" data-act="rotl" aria-label="向左旋轉 90 度">${icon('rotl')}左轉</button>
          <button type="button" data-act="rotr" aria-label="向右旋轉 90 度">${icon('rotr')}右轉</button>
          <button type="button" data-act="reset">重設</button>
        </div>
        <div id="g-aspect"></div>
        <p class="hint" id="g-imginfo"></p>
        <div class="btns ai-tools"><button type="button" data-act="aibg">${icon('image')}${img.original ? '重新去背' : '自動去背（選用）'}</button>${img.original ? '<button type="button" data-act="aiundo">還原原圖</button>' : ''}</div>
        <p class="hint">${img.original ? '目前使用去背後的圖片（透明背景）；原圖會一併保留。' : '目前使用原圖。去背不是必要步驟；需要時再按「自動去背」，在本機執行，第一次使用需下載模型。'}</p>
        <div class="btns"><button type="button" class="smalllink" data-act="replace">更換圖片</button>${garment ? '<button type="button" class="smalllink" data-act="keepimg">取消照片編輯</button>' : ''}</div>
      </div></div>`;
    img.editor = createCropEditor(zone.querySelector('.crop-host'), img.decoded.canvas, initial);
    renderAspect();
    updateInfo();
  }
  async function applyImport(r) {
    const setIfEmpty = (sel, v) => { const el = root().querySelector(sel); if (el && v !== null && v !== undefined && v !== '' && !el.value.trim()) { el.value = String(v); return true; } return false; };
    setIfEmpty('#g-url', r.sourceUrl); setIfEmpty('#g-name', r.name); setIfEmpty('#g-brand', r.brand); setIfEmpty('#g-price', r.price);
    renderNameHint(); touch();
    if (r.imageBlob) { d.sourceType = 'upload'; await loadFile(r.imageBlob); toast('已帶入商品資料；請確認圖片與欄位'); }
    else toast(r.keepOnly ? '已保留網址；請上傳商品截圖或貼上圖片' : '已帶入可讀取的資料；沒有取得圖片，請上傳或貼上');
  }

  // ---------------------------- colour picker (local canvas, works with touch) ----------------------------
  const pick = { canvas: null, nearest: null, nameEdited: false };
  async function pickSource() {
    if (img.mode === 'editing' && img.editor) return img.editor.output(); // exactly the cropped / rotated image that will be saved
    if (img.mode === 'existing' && garment) {
      const rec = await db.getAsset(pid, garment.imageAssetId);
      if (!rec) return null;
      return (await decodeBlob(assetToBlob(rec))).canvas;
    }
    return null;
  }
  function closePicker() {
    const box = root() && root().querySelector('#g-picker');
    if (box) { box.hidden = true; box.innerHTML = ''; }
    pick.canvas = null;
    const b = root() && root().querySelector('#g-pickbtn'); if (b) b.setAttribute('aria-expanded', 'false');
  }
  async function openPicker() {
    const box = root().querySelector('#g-picker');
    if (!box.hidden) { closePicker(); return; }
    let cv = null;
    try { cv = await pickSource(); } catch (_) { cv = null; }
    if (!h.open || gen !== S.gen) return;
    if (!cv) { toast('請先在 Step 1 加入衣物照片'); return; }
    pick.canvas = cv; pick.nearest = null; pick.nameEdited = false;
    box.hidden = false; root().querySelector('#g-pickbtn').setAttribute('aria-expanded', 'true');
    box.innerHTML = `<p class="hint">用手指或滑鼠點選照片上的衣物位置取色；會取該點周圍的小範圍平均，透明背景不會被取樣。</p>
      <div class="pick-stage"><canvas class="pick-canvas" aria-label="點選要取色的位置"></canvas><span class="pick-ring" hidden></span></div>
      <div class="pick-result" id="pick-res" aria-live="polite"><p class="muted">尚未取色。</p></div>
      <div class="btns"><button type="button" class="smalllink" data-act="pickclose">關閉吸管</button></div>`;
    const disp = box.querySelector('.pick-canvas');
    const maxW = Math.min(box.clientWidth || 320, 460); const maxH = 300;
    const sc = Math.min(maxW / cv.width, maxH / cv.height, 1);
    const cssW = Math.max(1, Math.round(cv.width * sc)); const cssH = Math.max(1, Math.round(cv.height * sc));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    disp.width = Math.round(cssW * dpr); disp.height = Math.round(cssH * dpr);
    disp.style.width = cssW + 'px'; disp.style.height = cssH + 'px';
    const ctx = disp.getContext('2d'); ctx.imageSmoothingQuality = 'high'; ctx.drawImage(cv, 0, 0, disp.width, disp.height);
    disp.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      const r = disp.getBoundingClientRect();
      // display position → pixel of the full-resolution image (independent of display size and resolution)
      const px = ((ev.clientX - r.left) / r.width) * cv.width;
      const py = ((ev.clientY - r.top) / r.height) * cv.height;
      const radius = Math.max(2, Math.round(Math.max(cv.width, cv.height) / 250));
      const ring = box.querySelector('.pick-ring');
      ring.hidden = false; ring.style.left = (ev.clientX - r.left) + 'px'; ring.style.top = (ev.clientY - r.top) + 'px';
      showPicked(sampleColor(cv, px, py, radius));
    });
  }
  function nearestName(hex) {
    const n = nearestPalette(rgbToLab(hexToRgb(hex)), COLORS);
    return { color: n.color, distance: Math.round(n.distance) };
  }
  function showPicked(res) {
    const out = root().querySelector('#pick-res'); if (!out) return;
    if (!res) { out.innerHTML = '<p class="field-error">這個位置是透明背景，請點選衣物本身。</p>'; return; }
    pick.nearest = nearestName(res.hex); pick.nameEdited = false;
    out.innerHTML = `<div class="pick-row"><span class="pick-swatch" style="background:${res.hex}"></span>
      <label class="sz"><span>HEX 色碼</span><input id="pick-hex" value="${res.hex}" maxlength="7" inputmode="text" autocapitalize="characters" spellcheck="false"></label>
      <label class="sz"><span>顏色名稱</span><input id="pick-name" value="${esc(pick.nearest.color.name)}" maxlength="${LIMITS.customColor}"></label></div>
      <p class="hint" id="pick-near">最接近的顏色：${esc(pick.nearest.color.name)}（${pick.nearest.color.hex}）。名稱與色碼都可以修改。</p>
      <p class="field-error" id="pick-err" role="alert"></p>
      <div class="btns"><button type="button" class="primary" data-act="pickuse" data-v="primary">設為主要顏色</button><button type="button" data-act="pickuse" data-v="secondary">加入次要顏色</button></div>`;
    const hexIn = out.querySelector('#pick-hex'); const nameIn = out.querySelector('#pick-name');
    nameIn.addEventListener('input', () => { pick.nameEdited = true; });
    hexIn.addEventListener('input', () => {
      let v = hexIn.value.trim().toUpperCase(); if (v && v[0] !== '#') v = '#' + v;
      if (/^#[0-9A-F]{6}$/.test(v)) {
        out.querySelector('.pick-swatch').style.background = v;
        pick.nearest = nearestName(v);
        out.querySelector('#pick-near').textContent = `最接近的顏色：${pick.nearest.color.name}（${pick.nearest.color.hex}）。名稱與色碼都可以修改。`;
        if (!pick.nameEdited) nameIn.value = pick.nearest.color.name;
        out.querySelector('#pick-err').textContent = '';
      } else out.querySelector('#pick-err').textContent = 'HEX 色碼格式為 # 加 6 位 0–9、A–F，例如 #2E3A55';
    });
  }
  function usePicked(which) {
    const out = root().querySelector('#pick-res'); if (!out) return;
    let hex = out.querySelector('#pick-hex').value.trim().toUpperCase(); if (hex && hex[0] !== '#') hex = '#' + hex;
    const name = out.querySelector('#pick-name').value.trim().replace(/\s+/g, ' ').slice(0, LIMITS.customColor);
    if (!/^#[0-9A-F]{6}$/.test(hex)) { out.querySelector('#pick-err').textContent = 'HEX 色碼格式錯誤'; return; }
    if (!name) { out.querySelector('#pick-err').textContent = '請輸入顏色名稱'; return; }
    const pal = [...COLORS].find((c) => c.hex.toUpperCase() === hex && c.name === name);
    const c = pal ? { name: pal.name, hex: pal.hex.toUpperCase() } : { name, hex, custom: true };
    if (c.custom && !d.customColors.some((x) => same(x, c))) d.customColors.push(c);
    if (which === 'primary') { d.primaryColor = c; clearErr('primaryColor'); toast(`主要顏色：${c.name}（${c.hex}）`); }
    else if (d.secondaryColors.some((x) => same(x, c))) toast('已在次要顏色中');
    else if (d.secondaryColors.length >= 4) { toast('次要顏色最多 4 個'); return; }
    else { d.secondaryColors.push(c); toast(`已加入次要顏色：${c.name}`); }
    touch(); renderColors(); renderNameHint(); renderEstimate();
  }
  // ---------------------------- style estimate ----------------------------
  function renderEstimate() {
    const el = root().querySelector('#g-est'); if (!el) return;
    if (!d.category || !d.primaryColor) { el.innerHTML = '<p class="muted">選擇類別與主要顏色後，KASANE. 會依衣物特徵自動推估適合的風格；不需要自己選。</p>'; return; }
    const mat = root().querySelector('#g-material');
    const est = estimateStyles({ category: d.category, subcategory: d.subcategory, primaryColor: d.primaryColor, secondaryColors: d.secondaryColors, fit: d.fit, length: d.length,
      pattern: d.pattern, thickness: d.thickness, formality: d.formality, seasons: d.seasons, material: mat ? mat.value.trim() : '', styleTags: d.styleTags, styleRejected: d.styleRejected });
    el.innerHTML = estimateHtml(est, { editable: true });
  }

  function renderAspect() {
    const el = root().querySelector('#g-aspect');
    if (el && img.editor) el.innerHTML = `<span class="mini-label">裁切比例</span>${chipsHtml(ASPECTS, img.editor.aspect, 'aspect', { name: '裁切比例' })}`;
  }
  function updateInfo() {
    const el = root().querySelector('#g-imginfo');
    if (!el || !img.editor || !img.decoded) return;
    const [w, h2] = img.editor.outputSize();
    const scale = Math.min(1, MAIN_MAX / Math.max(w, h2));
    const ow = Math.round(w * scale); const oh = Math.round(h2 * scale);
    const dec = img.decoded;
    el.textContent = `原始 ${dec.originalWidth}×${dec.originalHeight} · 儲存 ${ow}×${oh}（最長邊 ≤ ${MAIN_MAX}px，不放大）· ${dec.hasAlpha ? '保留透明背景' : '無透明背景'}`;
  }

  async function renderImage() {
    if (img.mode === 'none') { renderSourcePicker(); return; }
    if (img.mode === 'existing') {
      zone.innerHTML = `<div class="img-existing"><div class="img-frame"><img data-asset="${esc(garment.imageAssetId)}" alt="${esc(displayName(garment))}"></div>
        <p class="hint">${garment.cutoutAssetId ? '目前顯示去背版本；原圖已保留。' : garment.originalAssetId ? '原圖已保留。' : ''}</p>
        <div class="btns"><button type="button" data-act="photoedit">${icon('crop')}照片編輯（裁切／旋轉）</button><button type="button" data-act="photobg">${icon('image')}${garment.cutoutAssetId ? '重新去背' : '自動去背（選用）'}</button>${garment.cutoutAssetId ? '<button type="button" data-act="photorestore">還原原圖</button>' : ''}<button type="button" data-act="replace">${icon('image')}更換圖片</button></div></div>`;
      hydrateImages(zone);
    }
  }

  // ------------------------------ fields ------------------------------
  function renderCat() { root().querySelector('#g-cat').innerHTML = chipsHtml(catChoices(), d.category, 'cat', { name: '衣物類別' }); }
  function renderSub() {
    const wrap = root().querySelector('#g-sub-wrap');
    if (!d.category) { wrap.innerHTML = ''; return; }
    const subs = subsOf(d.category);
    wrap.innerHTML = `<label for="g-sub">子類別 <span class="opt">選填</span></label><select id="g-sub"><option value="">未指定</option>${subs.map((s) => `<option value="${esc(s.key)}" ${s.key === d.subcategory ? 'selected' : ''}>${esc(s.label)}</option>`).join('')}</select>`;
    wrap.querySelector('#g-sub').addEventListener('change', (e) => {
      readSizes();
      d.subcategory = e.target.value || null; touch(); renderSizes(); renderNameHint(); renderEstimate();
    });
  }
  function readSizes() {
    for (const el of root().querySelectorAll('[data-size]')) {
      const v = el.value.trim();
      if (v) d.sizes[el.dataset.size] = v; else delete d.sizes[el.dataset.size];
    }
  }
  function renderSizes() {
    const el = root().querySelector('#g-sizes');
    const keys = sizeFieldsFor(d.category, d.subcategory);
    el.innerHTML = keys.map((k) => {
      const f = SIZE_FIELDS[k];
      const v = d.sizes[k] || '';
      if (f.type === 'select') {
        return `<label class="sz"><span>${esc(f.label)}</span><select data-size="${k}"><option value="">未填</option>${f.options.map((o) => `<option ${o === v ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select></label>`;
      }
      return `<label class="sz"><span>${esc(f.label)}</span><input data-size="${k}" maxlength="${LIMITS.size}" value="${esc(v)}" placeholder="${esc(f.ph || '')}"></label>`;
    }).join('');
    const extra = Object.keys(d.sizes).filter((k) => !keys.includes(k));
    if (extra.length) el.insertAdjacentHTML('beforeend', `<p class="hint span2">已保留其他尺寸資料：${extra.map((k) => `${esc(SIZE_FIELDS[k].label)} ${esc(d.sizes[k])}`).join('、')}</p>`);
  }
  function swatches(act, selectedFn) {
    const all = [...COLORS, MULTI_COLOR, ...d.customColors];
    return `<div class="swatches" role="group">${all.map((c) => {
      const on = selectedFn(c);
      return `<button type="button" class="sw ${on ? 'on' : ''}" aria-pressed="${on}" data-act="${act}" data-name="${esc(c.name)}" data-hex="${esc(c.hex)}" data-custom="${c.custom ? 1 : 0}" data-multi="${c.multi ? 1 : 0}" title="${esc(c.name)}">${colorDot(c.hex, c.multi)}<span>${esc(c.name)}</span></button>`;
    }).join('')}<button type="button" class="sw sw-add" data-act="customcolor" data-v="${act}">${icon('plus')}<span>自訂</span></button></div>
    <div class="custom-color" id="cc-${act}" hidden><input type="text" maxlength="${LIMITS.customColor}" placeholder="顏色名稱，例：煙燻藍" class="cc-name"><input type="color" value="#89947C" class="cc-hex" aria-label="選擇顏色"><input type="text" class="cc-hextext" value="#89947C" maxlength="7" aria-label="HEX 色碼" spellcheck="false" autocapitalize="characters"><button type="button" data-act="addcustom" data-v="${act}">加入</button></div>`;
  }
  const same = (a, b) => a && b && a.hex === b.hex && a.name === b.name;
  function renderColors() {
    root().querySelector('#g-pcolor').innerHTML = swatches('pcolor', (c) => same(c, d.primaryColor));
    root().querySelector('#g-scolor').innerHTML = swatches('scolor', (c) => d.secondaryColors.some((x) => same(x, c)));
  }
  function colorFromBtn(t) {
    return { name: t.dataset.name, hex: t.dataset.hex.toUpperCase(), custom: t.dataset.custom === '1', multi: t.dataset.multi === '1' };
  }
  function toggleCustom(act) {
    const box = root().querySelector('#cc-' + act);
    box.hidden = !box.hidden;
    if (!box.hidden) {
      const col = box.querySelector('.cc-hex'); const txt = box.querySelector('.cc-hextext');
      if (!box.dataset.bound) {
        box.dataset.bound = '1';
        col.addEventListener('input', () => { txt.value = col.value.toUpperCase(); });
        txt.addEventListener('input', () => { let v = txt.value.trim().toUpperCase(); if (v && v[0] !== '#') v = '#' + v; if (/^#[0-9A-F]{6}$/.test(v)) col.value = v.toLowerCase(); });
      }
      box.querySelector('.cc-name').focus();
    }
  }
  function addCustomColor(act) {
    const box = root().querySelector('#cc-' + act);
    const name = box.querySelector('.cc-name').value.trim().slice(0, LIMITS.customColor);
    let hex = (box.querySelector('.cc-hextext').value || box.querySelector('.cc-hex').value).trim().toUpperCase();
    if (hex && hex[0] !== '#') hex = '#' + hex;
    if (!name) { toast('請輸入顏色名稱'); return; }
    if (!/^#[0-9A-F]{6}$/.test(hex)) { toast('HEX 色碼格式錯誤，例如 #2E3A55'); return; }
    const c = { name, hex, custom: true };
    if (!d.customColors.some((x) => same(x, c))) d.customColors.push(c);
    if (act === 'pcolor') { d.primaryColor = c; clearErr('primaryColor'); renderNameHint(); } else if (d.secondaryColors.length < 4) d.secondaryColors.push(c);
    touch(); renderColors(); renderEstimate();
  }
  function renderSingles() {
    const map = { fit: FITS, length: LENGTHS, pattern: PATTERNS, thickness: THICKNESS, formality: FORMALITY };
    for (const [k, list] of Object.entries(map)) {
      root().querySelector('#g-' + k).innerHTML = `<div class="chips">${list.map((v) => `<button type="button" class="${d[k] === v ? 'active' : ''}" aria-pressed="${d[k] === v}" data-act="single" data-k="${k}" data-v="${esc(v)}">${esc(v)}</button>`).join('')}</div>`;
    }
  }
  function renderSeasons() { root().querySelector('#g-seasons').innerHTML = chipsHtml(SEASONS.map((s) => [s, s]), d.seasons, 'season', { multi: true, name: '季節' }); }
  function renderStyles() {
    const vocab = [...new Set([...styleVocabulary(), ...d.styleTags])];
    root().querySelector('#g-styles').innerHTML = chipsHtml(vocab.map((s) => [s, s]), d.styleTags, 'tag', { multi: true, name: '風格標籤' });
  }
  function addTag() {
    const inp = root().querySelector('#g-newtag');
    const t = inp.value.trim().replace(/\s+/g, ' ').slice(0, LIMITS.tag);
    if (!t) return;
    if (!d.styleTags.includes(t)) {
      if (d.styleTags.length >= LIMITS.tags) { toast(`風格標籤最多 ${LIMITS.tags} 個`); return; }
      d.styleTags.push(t);
    }
    inp.value = ''; touch(); renderStyles(); renderEstimate();
  }
  function renderAnalysis() {
    const el = root().querySelector('#g-analysis');
    const def = defaultAnalysis(d.category);
    const cat = CAT_BY_KEY[d.category];
    el.innerHTML = `
      <label class="check"><input type="checkbox" id="an-out" ${d.analysis.includeInOutfits ? 'checked' : ''}><span>參與穿搭分析<small>外出穿搭推薦、有效穿搭計數、缺少單品分析</small></span></label>
      <label class="check"><input type="checkbox" id="an-try" ${d.analysis.includeInTryOn ? 'checked' : ''}><span>參與虛擬試穿<small>僅預留設定，試穿功能尚未開放</small></span></label>
      <p class="hint">${cat ? `「${esc(cat.label)}」預設：穿搭分析${def.includeInOutfits ? '參與' : '不參與'}、虛擬試穿${def.includeInTryOn ? '參與' : '不參與'}。` : '選擇類別後套用預設值。'}
      ${d.analysis.overridden ? ' <button type="button" class="smalllink" data-act="analysisreset">恢復類別預設</button>' : ''}</p>
      <p class="hint">變更後，有效穿搭與分析結果會重新計算。</p>`;
    for (const id of ['an-out', 'an-try']) {
      el.querySelector('#' + id).addEventListener('change', () => {
        d.analysis = { includeInOutfits: el.querySelector('#an-out').checked, includeInTryOn: el.querySelector('#an-try').checked, overridden: true };
        touch(); renderAnalysis();
      });
    }
  }
  function renderNameHint() {
    const auto = d.category && d.primaryColor ? autoName({ category: d.category, subcategory: d.subcategory, primaryColor: d.primaryColor }) : '';
    const inp = root().querySelector('#g-name');
    inp.placeholder = auto ? `未填寫時顯示「${auto}」` : '例：白色棉質 T 恤';
    root().querySelector('#g-name-hint').textContent = '';
  }
  function toggleIn(arr, v) { const i = arr.indexOf(v); if (i >= 0) arr.splice(i, 1); else arr.push(v); }
  function setErr(k, msg) { const el = root().querySelector('#err-' + k); if (el) el.textContent = msg; }
  function clearErr(k) { setErr(k, ''); }

  root().querySelector('form').addEventListener('input', touch);
  root().querySelector('form').addEventListener('submit', (e) => e.preventDefault());
  root().querySelector('#g-material').addEventListener('input', () => renderEstimate());
  root().querySelector('#g-newtag').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addTag(); } });

  renderImage(); renderCat(); renderSub(); renderColors(); renderSizes(); renderSingles(); renderSeasons(); renderStyles(); renderAnalysis(); renderNameHint(); renderEstimate();
  if (prefillImageBlob) { d.sourceType = 'upload'; loadFile(prefillImageBlob); }

  // ------------------------------ save ------------------------------
  async function save() {
    readSizes();
    const val = (id) => root().querySelector(id).value;
    const raw = {
      id: garment ? garment.id : uid(),
      category: d.category, subcategory: d.subcategory,
      primaryColor: d.primaryColor, secondaryColors: d.secondaryColors,
      name: val('#g-name'), brand: val('#g-brand'), price: val('#g-price').trim(), material: val('#g-material'),
      sizes: d.sizes, fit: d.fit, length: d.length, pattern: d.pattern, thickness: d.thickness,
      seasons: d.seasons, formality: d.formality, styleTags: d.styleTags, styleRejected: d.styleRejected,
      sourceUrl: val('#g-url'), notes: val('#g-notes'), sourceType: d.sourceType,
      analysis: d.analysis, status: garment ? garment.status : 'active',
      imageAssetId: garment ? garment.imageAssetId : null, thumbAssetId: garment ? garment.thumbAssetId : null,
      originalAssetId: garment ? garment.originalAssetId || null : null, cutoutAssetId: garment ? garment.cutoutAssetId || null : null, imageEdit: garment ? garment.imageEdit || null : null,
      createdAt: garment ? garment.createdAt : nowISO(), updatedAt: nowISO(),
    };
    const res = normaliseGarment(raw, { profileId: pid, requireImage: false });
    const errors = { ...res.errors };
    if (img.mode === 'none') errors.image = '請加入衣物圖片';
    for (const k of ['image', 'category', 'primaryColor', 'sourceUrl', 'price']) setErr(k, errors[k] || '');
    if (Object.keys(errors).length) {
      if (errors.price || errors.sourceUrl) { const det = root().querySelector('details.more'); if (errors.price && det) det.open = true; }
      const first = root().querySelector('.field-error:not(:empty)');
      if (first) first.scrollIntoView({ block: 'center', behavior: 'smooth' });
      toast('請完成必填欄位或修正錯誤', 'error');
      return;
    }
    const g = res.value;
    if (garment && !(await confirmOutfitImpact(garment, g))) return; // user kept the original category
    const btn = root().querySelector('[data-act="save"]');
    h.setBusy(true); btn.disabled = true; btn.textContent = '儲存中…';
    try {
      let newAssets = [];
      let remove = [];
      if (img.mode === 'editing') {
        const out = img.editor.output();
        const built = await buildGarmentAssets(pid, out, img.decoded.hasAlpha);
        newAssets = [built.main, built.thumb];
        g.imageAssetId = built.main.id;
        g.thumbAssetId = built.thumb.id;
        // the original photo is always kept; the background-removed version is kept beside it
        const src0 = img.source || { kind: 'new' };
        if (src0.kind === 'new') { const o = await buildOriginalAsset(pid, (img.original || img.decoded).canvas); newAssets.push(o); g.originalAssetId = o.id; }
        else g.originalAssetId = src0.assetId; // saved original, or a legacy garment's image that now becomes its original
        if (img.original) {
          if (img.cutoutKept && garment && garment.cutoutAssetId && src0.kind === 'asset') g.cutoutAssetId = garment.cutoutAssetId;
          else { const c = await buildCutoutAsset(pid, img.decoded.canvas); newAssets.push(c); g.cutoutAssetId = c.id; }
        } else g.cutoutAssetId = null;
        const es = img.editor.state();
        g.imageEdit = normaliseImageEdit({ rotation: es.rotation, crop: es.crop, bgRemoved: !!img.original });
        if (garment) {
          const keep = new Set([g.imageAssetId, g.thumbAssetId, g.originalAssetId, g.cutoutAssetId]);
          remove = [garment.imageAssetId, garment.thumbAssetId, garment.originalAssetId, garment.cutoutAssetId].filter((x) => x && !keep.has(x));
        }
      }
      if (gen !== S.gen) throw Object.assign(new Error('已切換衣櫥，儲存已取消'), { name: 'ProfileMismatch' });
      const saved = await db.saveGarment(pid, g, newAssets, remove, purchaseWishId ? { purchaseWishId } : {});
      const check = await db.getGarment(pid, g.id);
      if (!check || check.imageAssetId !== g.imageAssetId) throw new Error('寫入後驗證失敗');
      remove.forEach(dropUrl);
      dirty = false;
      h.setBusy(false);
      await h.close(true);
      const adj = saved && saved.outfitsAdjusted ? saved.outfitsAdjusted : 0;
      toast(garment ? (adj ? `已儲存變更；${adj} 套穿搭已移除此單品並標示需要調整` : '已儲存變更') : purchaseWishId ? `已購入並加入衣櫥：${displayName(g)}` : `已加入衣櫥：${displayName(g)}`);
      if (onSaved) onSaved(g);
      emit('data', { garmentId: g.id });
    } catch (e) {
      h.setBusy(false);
      btn.disabled = false; btn.textContent = saveLabel;
      if (e && e.name === 'AlreadyPurchased') { dirty = false; await h.close(true); toast('此願望清單項目已購入過，未重複新增衣物', 'error'); emit('data'); return; }
      const msg = e instanceof ImageError ? e.message : storageErrorMessage(e);
      toast(msg, 'error');
      console.error(e);
    }
  }
  return h;
}

/**
 * Before saving an edited garment: if its new category (or, for accessories, sub-category) makes it
 * unfit for slots it occupies in saved outfits, show the impact and let the user cancel.
 * Returns true to continue saving.
 */
async function confirmOutfitImpact(before, after) {
  const catChanged = after.category !== before.category;
  const subChanged = after.subcategory !== before.subcategory;
  if (!catChanged && !(after.category === 'accessory' && subChanged)) return true;
  const gmNow = new Map(S.garments.map((x) => [x.id, x]));
  const gmNext = new Map(gmNow); gmNext.set(after.id, after);
  const affected = S.outfits.filter((o) => outfitRefs(o).some(([role, gid]) => gid === after.id && !slotAccepts(role, after)));
  const conflicts = after.category === 'accessory'
    ? S.outfits.filter((o) => (o.slots.accessories || []).includes(after.id) && accessoryConflicts(o, gmNext).length > accessoryConflicts(o, gmNow).length)
    : [];
  if (!affected.length && !conflicts.length) return true;
  const roles = [...new Set(affected.flatMap((o) => outfitRefs(o).filter(([, gid]) => gid === after.id).map(([r]) => OUTFIT_SLOTS[r].label)))];
  const names = (list) => list.slice(0, 5).map((o) => `「${esc(o.name)}」`).join('、') + (list.length > 5 ? ` 等 ${list.length} 套` : '');
  return confirmDialog({
    title: '這件衣物已用於收藏穿搭', confirmLabel: '確認修改', cancelLabel: '取消修改',
    message: `${affected.length ? `<p>「${esc(displayName(before))}」在 <strong>${affected.length} 套</strong>收藏穿搭中擔任「${esc(roles.join('、'))}」。改成「${esc(catLabel(after.category))}」後不再符合該位置：</p>
      <ul class="del-list"><li><span>受影響穿搭</span><strong>${names(affected)}</strong></li><li><span>處理方式</span><strong>只移除此單品並標示「需要調整」</strong></li></ul>
      <p class="muted">穿搭本身、其他單品、穿著紀錄與圖片都會保留；之後可在穿搭頁重新搭配。</p>` : ''}
      ${conflicts.length ? `<p>修改子類別後，${names(conflicts)}會出現兩件同類配件，穿搭會標示「需要調整」（不會自動移除）。</p>` : ''}
      <p class="muted">選擇「取消修改」不會儲存任何變更。</p>`,
  });
}

/* =========================================================================
   DETAIL
   ========================================================================= */
export function openGarmentDetail(id) {
  const g = S.garments.find((x) => x.id === id);
  if (!g || !S.profile) return;
  const pid = S.profile.id;
  const hidden = hiddenSet().has(g.category);
  const rows = [];
  const add = (k, v) => { if (v !== null && v !== undefined && v !== '' && !(Array.isArray(v) && !v.length)) rows.push([k, v]); };
  add('類別', esc(catLabel(g.category)) + (hidden ? ' <span class="pill">隱藏類別</span>' : ''));
  add('子類別', esc(subLabel(g.category, g.subcategory)));
  add('主要顏色', `${colorDot(g.primaryColor.hex, g.primaryColor.multi)} ${esc(g.primaryColor.name)}`);
  add('次要顏色', g.secondaryColors.map((c) => `${colorDot(c.hex, c.multi)} ${esc(c.name)}`).join('　'));
  add('品牌', esc(g.brand));
  const sz = Object.entries(g.sizes || {}).map(([k, v]) => `${esc(SIZE_FIELDS[k] ? SIZE_FIELDS[k].label : k)} ${esc(v)}`).join('、');
  add('尺寸', sz);
  add('購買價格', g.price !== null ? esc(fmtPrice(g.price)) : '');
  add('版型', esc(g.fit)); add('材質', esc(g.material)); add('衣長', esc(g.length)); add('圖案', esc(g.pattern));
  add('厚薄', esc(g.thickness)); add('季節', esc(g.seasons.join('、'))); add('正式程度', esc(g.formality));
  add('我標記的風格', g.styleTags.map((t) => `<span class="pill">${esc(t)}</span>`).join(' '));
  add('照片', g.cutoutAssetId ? '顯示去背版本 · 原圖已保留' : g.originalAssetId ? '原圖（已保留）' : '');
  if (g.sourceUrl) {
    const u = checkUrl(g.sourceUrl);
    if (u.ok && u.value) add('來源網址', `<a href="${esc(u.value)}" target="_blank" rel="noopener noreferrer nofollow" class="url">${esc(u.value.replace(/^https?:\/\//, '').slice(0, 60))}${u.value.length > 68 ? '…' : ''} ↗</a>`);
  }
  if (g.notes) add('備註', `<span class="prewrap">${esc(g.notes)}</span>`);
  const an = g.analysis || defaultAnalysis(g.category);
  add('穿搭分析', `${an.includeInOutfits ? '參與' : '不參與'}穿搭分析 · ${an.includeInTryOn ? '參與' : '不參與'}虛擬試穿${an.overridden ? '' : '（類別預設）'}`);
  add('登錄日期', esc(fmtDate(g.createdAt)) + (g.updatedAt !== g.createdAt ? ` · 更新 ${esc(fmtDate(g.updatedAt))}` : ''));
  const optionalCount = ['subcategory', 'brand', 'price', 'fit', 'material', 'length', 'pattern', 'thickness', 'formality', 'sourceUrl', 'notes']
    .filter((k) => g[k] === null || g[k] === '').length + (g.seasons.length ? 0 : 1) + (Object.keys(g.sizes || {}).length ? 0 : 1);

  const capsHtml = () => S.capsules.length
    ? S.capsules.map((c) => { const on = c.garmentIds.includes(g.id); return `<button type="button" class="cap-toggle ${on ? 'active' : ''}" aria-pressed="${on}" data-act="captoggle" data-v="${esc(c.id)}">${on ? icon('check') : icon('plus')}${esc(c.name)}</button>`; }).join('')
    : '<span class="muted">尚未建立膠囊衣櫥。</span>';

  const h = openDialog({
    title: displayName(g), size: 'md', cls: 'kdlg-detail',
    body: `<div class="detail-img"><img data-asset="${esc(g.imageAssetId)}" alt="${esc(displayName(g))}"></div>
      <dl class="meta">${rows.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${v}</dd></div>`).join('')}</dl>
      ${optionalCount ? `<p class="hint">${optionalCount} 項選填資料未填寫，可隨時編輯補充；未知資料不會自動填入。</p>` : ''}
      <div class="section est-detail"><span class="eyebrow">Style estimate</span><h3>適合的風格（自動推估）</h3>${estimateHtml(estimateStyles(g))}</div>
      ${registry.fns.garmentInsightHtml ? registry.fns.garmentInsightHtml(g) : ''}
      <div class="section"><span class="eyebrow">Capsules</span><h3>加入膠囊衣櫥</h3><div class="cap-list" id="cap-list">${capsHtml()}</div></div>`,
    footer: `<button type="button" class="danger-outline" data-act="del">${icon('trash')}刪除</button>${an.includeInOutfits ? `<button type="button" data-act="tooutfit">${icon('plus')}加入穿搭</button>` : ''}<button type="button" class="primary" data-act="edit">${icon('edit')}編輯資料</button>`,
    actions: {
      edit: async () => { await h.close(true); openGarmentForm({ garment: S.garments.find((x) => x.id === g.id) || g }); },
      tooutfit: async () => { await h.close(true); registry.fns.addGarmentToDraft(g.id); },
      autowith: async () => { await h.close(true); registry.fns.autoWith(g.id); },
      del: async () => {
        const inCaps = S.capsules.filter((c) => c.garmentIds.includes(g.id));
        let imp = { outfits: 0, wearLogs: 0 };
        try { imp = await db.garmentImpact(pid, g.id); } catch (_) { /* counts are informational */ }
        const ok = await confirmDialog({
          title: '刪除這件衣物？', danger: true, confirmLabel: '刪除衣物',
          message: `<p>「${esc(displayName(g))}」將從衣櫥中永久刪除。</p>
            <ul class="del-list"><li><span>膠囊衣櫥</span><strong>${inCaps.length ? `從 ${inCaps.length} 個膠囊移除` : '無'}</strong></li>
            <li><span>收藏穿搭</span><strong>${imp.outfits ? `${imp.outfits} 套會標示「缺少單品」` : '無'}</strong></li>
            <li><span>穿著紀錄</span><strong>${imp.wearLogs ? `${imp.wearLogs} 筆保留當時摘要` : '無'}</strong></li></ul>
            ${imp.outfits ? '<p class="muted">收藏穿搭不會被刪除，之後可以在穿搭頁替換成其他單品。</p>' : ''}
            ${imp.wearLogs ? '<p class="muted">此衣物仍存在於歷史穿著紀錄中；紀錄會保留名稱與縮圖，不會消失。</p>' : ''}
            <p class="muted">衣物資料無法復原；沒有其他引用的圖片才會被清除。</p>`,
        });
        if (!ok) return;
        try {
          await db.deleteGarment(pid, g.id);
          dropUrl(g.imageAssetId); dropUrl(g.thumbAssetId);
          await h.close(true);
          toast('已刪除衣物');
          emit('data');
        } catch (e) { toast(storageErrorMessage(e), 'error'); }
      },
      captoggle: async (t) => {
        const c = S.capsules.find((x) => x.id === t.dataset.v);
        if (!c) return;
        const on = c.garmentIds.includes(g.id);
        const next = { ...c, garmentIds: on ? c.garmentIds.filter((x) => x !== g.id) : [...c.garmentIds, g.id], updatedAt: nowISO() };
        try {
          const saved = await db.saveCapsule(pid, next);
          Object.assign(c, saved);
          h.el.querySelector('#cap-list').innerHTML = capsHtml();
          toast(on ? `已從「${c.name}」移除` : `已加入「${c.name}」`);
          emit('data', { quiet: true });
        } catch (e) { toast(storageErrorMessage(e), 'error'); }
      },
    },
  });
  hydrateMain(h.el, pid);
  if (registry.fns.fillGarmentInsight) registry.fns.fillGarmentInsight(h.el, g);
  return h;
}

/** Detail view uses the main (≤1600px) image, not the thumbnail. */
async function hydrateMain(root, pid) {
  const img = root.querySelector('img[data-asset]');
  if (!img) return;
  const map = await assetUrls(pid, [img.dataset.asset]);
  const u = map.get(img.dataset.asset);
  if (u) img.src = u; else img.classList.add('missing');
}

export { fmtBytes };
