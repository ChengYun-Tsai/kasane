// KASANE. Phase 5 — smart image tools in the garment form: consent-gated model download, background
// removal with before/after compare + simple manual correction, and recognition suggestions.
// Suggestions are never saved by themselves and never overwrite fields the user already filled.
import { esc, toast } from './util.js';
import { openDialog, icon } from './ui.js';
import { COLORS, MULTI_COLOR, catLabel, subLabel } from './models.js';
import { ASSETS, FEATURES, fmtMB } from './ai/manifest.js';
import { missingFor, bytesOf, downloadAssets, aiSupport, AiDownloadError } from './ai/store.js';
import { segment, applyMask, classify, colorsFromMask, abortAi, AiAborted } from './ai/client.js';

/** Make sure the feature's assets are downloaded. Asks for consent first. Resolves true when ready. */
export async function ensureModels(feature) {
  const sup = aiSupport();
  if (!sup.wasm || !sup.worker || !sup.caches) {
    openDialog({ title: '此裝置無法使用', size: 'sm', body: `<p>${esc(FEATURES[feature].label)}需要 WebAssembly、Web Worker 與快取儲存。這個瀏覽器不支援，請改用手動方式。</p>` });
    return false;
  }
  let missing;
  try { missing = await missingFor(feature); } catch (_) { missing = FEATURES[feature].assets; }
  if (!missing.length) return true;
  return new Promise((resolve) => {
    let ctrl = null; let settled = false;
    const finish = (v) => { if (!settled) { settled = true; resolve(v); } };
    const list = missing.map((k) => `<li>${esc(ASSETS[k].name)} · ${fmtMB(ASSETS[k].bytes)} · ${esc(ASSETS[k].license)}</li>`).join('');
    const h = openDialog({
      title: `下載${FEATURES[feature].label}模型？`, size: 'sm', cls: 'kdlg-aidl',
      body: `<p>${esc(FEATURES[feature].label)}會在這台裝置上執行，照片不會上傳。第一次使用需要從 KASANE 網站下載以下檔案（共 <strong>${fmtMB(bytesOf(missing))}</strong>，需要網路）：</p>
        <ul class="plain">${list}</ul>
        <p class="hint">下載後存放在瀏覽器的獨立快取中，不會加入衣櫥備份；可在「設定 › AI 模型」清除，衣物與照片不受影響。行動網路可能產生數據用量。</p>
        <div id="ai-dl" class="ai-dl" hidden><div class="prog-bar"><span></span></div><p class="prog-txt muted"></p></div>`,
      footer: '<button type="button" data-act="no">先不要</button><button type="button" class="primary" data-act="yes">下載並使用</button>',
      onClosed: () => { if (ctrl) ctrl.abort(); finish(false); },
      actions: {
        no: () => h.close(),
        yes: async (t) => {
          t.disabled = true; t.textContent = '下載中…';
          const box = h.el.querySelector('#ai-dl'); box.hidden = false;
          const bar = box.querySelector('.prog-bar span'); const txt = box.querySelector('.prog-txt');
          h.el.querySelector('[data-act=no]').textContent = '取消下載';
          ctrl = new AbortController();
          try {
            await downloadAssets(missing, { signal: ctrl.signal, onProgress: (d, tot, label) => { bar.style.width = `${Math.round((d / tot) * 100)}%`; txt.textContent = `${label} · ${fmtMB(d)} / ${fmtMB(tot)}`; } });
            ctrl = null; finish(true); h.close(true);
          } catch (e) {
            ctrl = null;
            const msg = e instanceof AiDownloadError ? e.message : '下載失敗';
            txt.textContent = `${msg}。已下載的部分不會被使用，可以稍後再試，或改用手動方式。`;
            txt.setAttribute('role', 'alert');
            t.disabled = false; t.textContent = '重試';
            h.el.querySelector('[data-act=no]').textContent = '關閉';
          }
        },
      },
    });
  });
}

const STAGE = { load: '載入模型', infer: '模型運算中' };
/** Busy dialog with a real stage indicator and a cancel button. run(onStage) → promise. */
export function runWithProgress(title, run) {
  return new Promise((resolve, reject) => {
    let done = false;
    const h = openDialog({
      title, size: 'sm', cls: 'kdlg-aibusy',
      body: '<p class="ai-stage" role="status" aria-live="polite"><span class="spinner"></span><span id="ai-st">準備圖片</span></p><p class="hint">運算在背景執行緒進行，App 其他功能不受影響。單張照片約需數秒；無法細分百分比，因此只顯示目前步驟。</p>',
      footer: '<button type="button" data-act="stop">取消</button>',
      onClosed: () => { if (!done) { abortAi(); reject(new AiAborted()); } },
      actions: { stop: () => h.close() },
    });
    const st = h.el.querySelector('#ai-st');
    run((s) => { if (st) st.textContent = STAGE[s] || s; }).then((v) => { done = true; h.close(true); resolve(v); }, (e) => { done = true; h.close(true); reject(e); });
  });
}

function checker(ctx, w, h) { for (let y = 0; y < h; y += 12) for (let x = 0; x < w; x += 12) { ctx.fillStyle = ((x + y) / 12) % 2 ? '#e6e5df' : '#fbfaf6'; ctx.fillRect(x, y, 12, 12); } }
function preview(src, maxEdge = 520) {
  const s = Math.min(1, maxEdge / Math.max(src.width, src.height));
  const c = document.createElement('canvas'); c.width = Math.round(src.width * s); c.height = Math.round(src.height * s);
  const x = c.getContext('2d'); checker(x, c.width, c.height); x.drawImage(src, 0, 0, c.width, c.height);
  return c;
}

/**
 * Background removal flow. Resolves { canvas, mask, size } when the user accepts, or null.
 * The source canvas is never modified (the caller keeps it for 「還原原圖」).
 */
export async function removeBackground(source) {
  if (!(await ensureModels('removebg'))) return null;
  let seg;
  try { seg = await runWithProgress('自動去背', (onStage) => segment(source, { onStage })); } catch (e) {
    if (e instanceof AiAborted) { toast('已取消去背，原圖未變更'); return null; }
    openDialog({ title: '去背失敗', size: 'sm', body: `<p>${esc(e.message || '模型無法處理此圖片')}</p><p>原圖與表單資料都保留，可以繼續手動裁切與旋轉。</p>` });
    return null;
  }
  return new Promise((resolve) => {
    let thr = 0.5; let soft = 0.08; let cut = applyMask(source, seg.mask, seg.size, thr, soft); let accepted = false;
    const h = openDialog({
      title: '去背結果', size: 'lg', cls: 'kdlg-bgcompare',
      body: `<div class="bgcmp"><figure><figcaption>去背前</figcaption><div class="bgcmp-img" id="bg-before"></div></figure><figure><figcaption>去背後（透明背景）</figcaption><div class="bgcmp-img" id="bg-after"></div></figure></div>
        <div class="grid2 bg-adjust"><label class="field">保留範圍 <input type="range" id="bg-thr" min="0.15" max="0.85" step="0.05" value="0.5"><span class="hint">往左保留較多邊緣，往右去除較多背景</span></label>
        <label class="field">邊緣柔和度 <input type="range" id="bg-soft" min="0" max="0.2" step="0.02" value="0.08"></label></div>
        <p class="hint">模型：${esc(ASSETS.segment.name)}（${esc(ASSETS.segment.license)}）· 推論 ${seg.ms.infer} ms。結果不理想時可調整，或取消後使用原圖。原圖不會被覆蓋。</p>`,
      footer: '<button type="button" data-act="cancel">取消，使用原圖</button><button type="button" class="primary" data-act="ok">套用去背</button>',
      onClosed: () => resolve(accepted ? { canvas: cut, mask: seg.mask, size: seg.size, threshold: thr, softness: soft } : null),
      actions: { cancel: () => h.close(), ok: () => { accepted = true; h.close(true); } },
    });
    const before = h.el.querySelector('#bg-before'); const after = h.el.querySelector('#bg-after');
    before.appendChild(preview(source));
    const redraw = () => { cut = applyMask(source, seg.mask, seg.size, thr, soft); after.replaceChildren(preview(cut)); };
    after.appendChild(preview(cut));
    h.el.querySelector('#bg-thr').addEventListener('input', (e) => { thr = Number(e.target.value); redraw(); });
    h.el.querySelector('#bg-soft').addEventListener('input', (e) => { soft = Number(e.target.value); redraw(); });
  });
}

/**
 * Recognition: foreground mask (reused if given) → colours from the garment only; classifier → category
 * (experimental, calibrated policy). Returns a plain suggestions object or null (cancelled / failed).
 */
export async function recognize(source, known = null) {
  if (!(await ensureModels('recognize'))) return null;
  try {
    return await runWithProgress('靈感照片分析', async (onStage) => {
      const seg = known || await segment(source, { onStage });
      const cls = await classify(source, { onStage });
      const col = colorsFromMask(source, seg.mask, seg.size, COLORS, MULTI_COLOR);
      return { category: cls, color: col.color, pattern: col.pattern, foreground: col.foreground, model: { segment: ASSETS.segment.id, classify: ASSETS.classify.id } };
    });
  } catch (e) {
    if (e instanceof AiAborted) { toast('已取消辨識'); return null; }
    openDialog({ title: '無法辨識', size: 'sm', body: `<p>${esc(e.message || '模型無法處理此圖片')}</p><p>表單資料都保留，請手動填寫。</p>` });
    return null;
  }
}

/**
 * Suggestion panel. `filled(field)` tells whether the user already filled a field — those are shown but
 * never applied by 「套用建議」. Low-confidence items are labelled 待確認 and only applied by an explicit tap.
 */
export function suggestionsHtml(s, filled) {
  const rows = [];
  const c = s.category;
  const st = (ok, txt) => `<span class="pill ${ok ? '' : 'pill-warn'}">${txt}</span>`;
  if (c.status === 'suggest') {
    rows.push(`<li><span class="grow"><strong>類別：</strong>${esc(catLabel(c.category))}${c.subcategory ? ` · ${esc(subLabel(c.category, c.subcategory))}` : ''} <span class="muted">（模型 ${Math.round(c.catProb * 100)}%${c.subcategory ? `；子類別為參考，準確度較低` : ''}）</span></span>
      ${filled('category') ? st(false, '已手動填寫') : `<button type="button" class="smalllink" data-act="aiapply" data-f="category">套用</button>`}</li>`);
  } else {
    rows.push(`<li><span class="grow"><strong>類別：</strong><span class="muted">${c.status === 'unsupported' ? '模型建議未通過驗證（此類別請手動選擇）' : '待確認：可信度不足，請手動選擇'}</span></span>${st(false, '待確認')}</li>`);
  }
  if (s.color) {
    const hi = s.color.confidence === 'high';
    const p = s.color.primary;
    rows.push(`<li><span class="grow"><strong>主要顏色：</strong><span class="dot" style="background:${esc(p.hex)}"></span>${esc(p.name)}${hi ? '' : ` <span class="muted">（待確認${s.color.alternatives && s.color.alternatives.length ? `；也可能是 ${esc(s.color.alternatives.map((x) => x.name).join('、'))}` : ''}）</span>`}</span>
      ${filled('primaryColor') ? st(false, '已手動填寫') : `<button type="button" class="smalllink" data-act="aiapply" data-f="primaryColor">${hi ? '套用' : '仍要套用'}</button>`}</li>`);
    if (s.color.secondary.length) rows.push(`<li><span class="grow"><strong>次要顏色：</strong>${s.color.secondary.map((x) => `<span class="dot" style="background:${esc(x.hex)}"></span>${esc(x.name)}`).join('、')} <span class="muted">（參考）</span></span><button type="button" class="smalllink" data-act="aiapply" data-f="secondaryColors">加入</button></li>`);
  } else rows.push('<li><span class="grow"><strong>顏色：</strong><span class="muted">前景太小，無法判斷</span></span></li>');
  rows.push(s.pattern.value
    ? `<li><span class="grow"><strong>圖案：</strong>${esc(s.pattern.value)} <span class="muted">（參考）</span></span>${filled('pattern') ? st(false, '已手動填寫') : '<button type="button" class="smalllink" data-act="aiapply" data-f="pattern">套用</button>'}</li>`
    : `<li><span class="grow"><strong>圖案：</strong><span class="muted">${esc(s.pattern.note || '無法判斷')}</span></span></li>`);
  rows.push('<li><span class="grow muted">版型、衣長、材質、品牌、尺寸、價格無法從照片可靠判斷，不提供建議。</span></li>');
  const anyHigh = (c.status === 'suggest' && !filled('category')) || (s.color && s.color.confidence === 'high' && !filled('primaryColor'));
  return `<div class="panel ai-sugg" role="region" aria-label="智慧辨識建議"><div class="row"><div><span class="eyebrow">Suggestions</span><h4>智慧辨識建議（尚未套用）</h4></div><button type="button" class="smalllink" data-act="aiclose" aria-label="關閉建議">${icon('close')}</button></div>
    <ul class="plain ai-list">${rows.join('')}</ul>
    <div class="btns">${anyHigh ? '<button type="button" data-act="aiapplyall">套用可信建議（只填空白欄位）</button>' : ''}<span class="hint">建議不會自動儲存；套用後仍可逐項修改。</span></div></div>`;
}
