// KASANE. — Phase 3 Archive: saved outfits & wear calendar (actual wear logs)
import * as db from './db.js';
import { S, registry, emit, hydrateImages, garmentMap, assetUrls } from './state.js';
import {
  TEMPLATES, OUTFIT_SLOTS, SEASONS, OCCASIONS, DEFAULT_STYLES, catLabel, displayName, outfitStatus,
  normaliseWearLog, buildSnapshot, localDateStr, isDateStr, parseDateStr, LIMITS,
} from './models.js';
import { esc, toast, uid, nowISO, storageErrorMessage, debounce } from './util.js';
import { decodeFile, buildPhotoAssets, ImageError } from './image.js';
import { openDialog, confirmDialog, icon, intro, section, chipsHtml, colorDot } from './ui.js';
import { lookCard, collageHtml, statusPill, openOutfitDetail } from './outfits.js';

const WD = ['日', '一', '二', '三', '四', '五', '六'];
const A = () => S.ui.archive;
const C = () => S.ui.cal;
const rerender = () => emit('render');

export function dateLabel(s) {
  if (!isDateStr(s)) return s;
  const d = parseDateStr(s);
  return `${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日（${WD[d.getDay()]}）`;
}

/* =========================================================================
   Saved outfits
   ========================================================================= */
export function filteredOutfits() {
  const a = A();
  const gm = garmentMap();
  let list = [...S.outfits];
  if (a.show === 'fav') list = list.filter((o) => o.isFavorite);
  if (a.show === 'incomplete') list = list.filter((o) => { const st = outfitStatus(o, gm); return !st.complete || st.needsAdjust; });
  const q = a.q.trim().toLowerCase();
  if (q) list = list.filter((o) => [o.name, ...o.styleTags, ...o.seasonTags, ...o.occasionTags, o.notes].join(' ').toLowerCase().includes(q));
  if (a.styles.length) list = list.filter((o) => o.styleTags.some((x) => a.styles.includes(x)));
  if (a.seasons.length) list = list.filter((o) => o.seasonTags.some((x) => a.seasons.includes(x)));
  if (a.occasions.length) list = list.filter((o) => o.occasionTags.some((x) => a.occasions.includes(x)));
  return list;
}
const filterCount = () => A().styles.length + A().seasons.length + A().occasions.length;

function savedTab() {
  const list = filteredOutfits();
  const fc = filterCount();
  const favN = S.outfits.filter((o) => o.isFavorite).length;
  if (!S.outfits.length) {
    return `<div class="sectionhead"><h2>0 套穿搭</h2><span class="muted">最近更新</span></div><div class="panel empty">還沒有儲存的穿搭，先去穿搭頁組合一套。<p><button type="button" class="primary" data-a="go" data-v="styling">前往穿搭</button></p></div>`;
  }
  return `<div class="sectionhead"><h2>${S.outfits.length} 套穿搭</h2><span class="muted">${favN} 套已收藏 · 最近更新</span></div>
    <div class="searchrow"><input class="search" id="asearch" type="search" placeholder="搜尋名稱、風格、季節、場合" value="${esc(A().q)}" aria-label="搜尋穿搭"><button type="button" class="filterbtn ${fc ? 'active' : ''}" data-a="afilters">${icon('filter')}<span>篩選${fc ? ` · ${fc}` : ''}</span></button></div>
    ${repairNotice()}
    ${chipsHtml([['all', '全部'], ['fav', '♥ 已收藏'], ['incomplete', '未完成／需調整']], A().show, 'ashow', { name: '顯示' }).replace(/data-act=/g, 'data-a=')}
    <div class="outfits" id="olist">${list.map(lookCard).join('') || '<p class="empty span-all">沒有符合條件的穿搭。<button type="button" class="smalllink" data-a="aclear">清除搜尋與篩選</button></p>'}</div>`;
}

/** Outfits whose stored slots hold a garment that no longer fits (e.g. data created before v0.2). */
export function outfitsNeedingRepair() {
  const gm = garmentMap();
  return S.outfits.filter((o) => outfitStatus(o, gm).invalid.length > 0);
}
function repairNotice() {
  const n = outfitsNeedingRepair().length;
  if (!n) return '';
  return `<div class="notice" role="alert">${icon('alert')}<div><strong>${n} 套穿搭的單品類別與位置不符</strong><span class="muted">修復只會從這些位置移除不符合的單品並保留紀錄；穿搭、衣物、圖片與穿著紀錄都不會被刪除。建議先匯出備份。</span></div><button type="button" data-a="orepair">修復</button></div>`;
}
export async function runRepair() {
  const list = outfitsNeedingRepair();
  if (!list.length) { toast('沒有需要修復的穿搭'); return; }
  const ok = await confirmDialog({
    title: '修復穿搭資料？', confirmLabel: '修復',
    message: `<p>以下 ${list.length} 套穿搭中，類別與位置不符的單品會被移出該位置，並標示「需要調整」：</p><p><strong>${list.slice(0, 6).map((o) => esc(o.name)).join('、')}${list.length > 6 ? ' 等' : ''}</strong></p><p class="muted">其他有效單品、穿搭本身、衣物、圖片與穿著紀錄都會保留。</p>`,
  });
  if (!ok) return;
  try {
    const r = await db.repairOutfits(S.profile.id);
    toast(`已修復 ${r.repaired} 套穿搭，請重新搭配標示「需要調整」的位置`);
    emit('data');
  } catch (e) { toast(storageErrorMessage(e), 'error'); }
}

function openFilters() {
  const draft = JSON.parse(JSON.stringify({ styles: A().styles, seasons: A().seasons, occasions: A().occasions }));
  const styles = [...new Set([...DEFAULT_STYLES, ...S.outfits.flatMap((o) => o.styleTags)])];
  const body = () => `
    <div class="field"><label>風格</label>${chipsHtml(styles.map((x) => [x, x]), draft.styles, 'f', { multi: true }).replace(/data-act="f"/g, 'data-act="f" data-k="styles"')}</div>
    <div class="field"><label>季節</label>${chipsHtml(SEASONS.map((x) => [x, x]), draft.seasons, 'f', { multi: true }).replace(/data-act="f"/g, 'data-act="f" data-k="seasons"')}</div>
    <div class="field"><label>場合</label>${chipsHtml(OCCASIONS.map((x) => [x, x]), draft.occasions, 'f', { multi: true }).replace(/data-act="f"/g, 'data-act="f" data-k="occasions"')}</div>
    <p class="hint">同一項目內為「任一符合」，不同項目之間為「同時符合」。</p>`;
  const h = openDialog({
    title: '篩選穿搭', size: 'md', cls: 'kdlg-afilter', body: body(),
    footer: '<button type="button" data-act="reset">清除</button><button type="button" class="primary" data-act="apply">套用篩選</button>',
    actions: {
      f: (t) => { const arr = draft[t.dataset.k]; const i = arr.indexOf(t.dataset.v); if (i >= 0) arr.splice(i, 1); else arr.push(t.dataset.v); h.body.innerHTML = body(); },
      reset: () => { draft.styles = []; draft.seasons = []; draft.occasions = []; h.body.innerHTML = body(); },
      apply: () => { Object.assign(A(), draft); h.close(true); rerender(); },
    },
  });
}

/* =========================================================================
   Calendar
   ========================================================================= */
function logsOn(date) { return S.wearLogs.filter((w) => w.date === date).sort((a, b) => a.createdAt.localeCompare(b.createdAt)); }

function logThumb(w) {
  if (w.photoThumbAssetId) return `<img data-asset="${esc(w.photoThumbAssetId)}" alt="穿搭實拍">`;
  const it = (w.snapshot.items || []).find((x) => x.thumbAssetId);
  return it ? `<img data-asset="${esc(it.thumbAssetId)}" alt="">` : `<span class="cph">${icon('calendar')}</span>`;
}
function logRow(w) {
  const roles = (w.snapshot.items || []).map((x) => x.name).slice(0, 4).join(' · ');
  return `<button type="button" class="wlog" data-a="wdetail" data-id="${esc(w.id)}"><span class="wlog-thumb">${logThumb(w)}</span><span class="grow"><strong>${esc(w.snapshot.outfitName)}</strong><span class="muted ell">${esc(roles || '無衣物摘要')}</span>${w.notes ? `<span class="muted ell">${esc(w.notes)}</span>` : ''}</span><span class="muted nowrap">${w.photoAssetId ? '📷 ' : ''}${esc(w.date.slice(5).replace('-', '/'))}</span></button>`;
}

function calendarTab() {
  const c = C();
  const [y, m] = c.month.split('-').map(Number);
  const first = new Date(y, m - 1, 1).getDay();
  const days = new Date(y, m, 0).getDate();
  const today = localDateStr();
  const counts = {};
  for (const w of S.wearLogs) if (w.date.startsWith(c.month)) counts[w.date] = (counts[w.date] || 0) + 1;
  const cells = Array.from({ length: days }, (_, i) => {
    const ds = `${c.month}-${String(i + 1).padStart(2, '0')}`;
    const n = counts[ds] || 0;
    return `<button type="button" class="day${n ? ' mark' : ''}${ds === today ? ' today' : ''}${ds === c.selected ? ' sel' : ''}" data-a="cday" data-v="${ds}" aria-pressed="${ds === c.selected}" aria-label="${dateLabel(ds)}${n ? `，${n} 套穿搭` : ''}">${i + 1}${n ? `<small>● ${n} 套</small>` : ''}</button>`;
  }).join('');
  const sel = logsOn(c.selected);
  const recent = S.wearLogs.slice(0, 5);
  return `<div class="panel"><div class="row listrow calhead-row">
      <button type="button" class="icon-btn" data-a="cmonth" data-d="-1" aria-label="上個月">${icon('chevl')}</button>
      <h2>${y} 年 ${m} 月</h2>
      <button type="button" class="icon-btn" data-a="cmonth" data-d="1" aria-label="下個月">${icon('chevr')}</button>
      <button type="button" class="smalllink" data-a="ctoday">今天</button></div>
      <div class="cal">${WD.map((x) => `<span class="calhead">${x}</span>`).join('')}${'<span></span>'.repeat(first)}${cells}</div></div>
    <div class="section">${section('Wear log', dateLabel(c.selected), `<button type="button" data-a="wnew" data-v="${c.selected}">${icon('plus')}記錄穿搭</button>`)}
      ${sel.length ? `<div class="wlogs">${sel.map(logRow).join('')}</div>` : '<div class="panel empty">這一天尚未記錄穿搭。</div>'}</div>
    ${recent.length ? `<div class="section">${section('History', '最近穿著紀錄')}<div class="wlogs">${recent.map(logRow).join('')}</div></div>` : ''}
    <p class="note">穿著紀錄是實際穿過的紀錄，與「收藏」分開；收藏穿搭不會自動記錄為已穿。日期以這台裝置的當地日期儲存。</p>`;
}

function archivePage() {
  const t = S.ui.archiveTab;
  return intro('archive', 'Archive', '收藏', '保留喜歡的穿搭與日常紀錄。')
    + `<div class="tabs"><button type="button" class="${t === 'saved' ? 'on' : ''}" data-a="archtab" data-v="saved">穿搭收藏</button><button type="button" class="${t === 'cal' ? 'on' : ''}" data-a="archtab" data-v="cal">穿搭日曆</button></div>`
    + (t === 'saved' ? savedTab() : calendarTab());
}

/* =========================================================================
   Wear log form & detail
   ========================================================================= */
export function openWearLogForm({ date = null, outfitId = null, log = null } = {}) {
  if (!S.profile) return;
  if (!log && !S.outfits.length) {
    openDialog({ title: '記錄穿搭', size: 'sm', body: '<p>需要先儲存至少一套穿搭，才能記錄到日曆。</p>', footer: '<button type="button" class="primary" data-act="go">前往穿搭</button>', actions: { go: (t, e, h) => { h.close(true); emit('navigate', { page: 'styling' }); } } });
    return;
  }
  const pid = S.profile.id;
  const gen = S.gen;
  const st = {
    date: log ? log.date : (date || localDateStr()),
    outfitId: log ? log.outfitId : (outfitId || null),
    q: '',
    photo: log && log.photoAssetId ? { keep: true, main: log.photoAssetId, thumb: log.photoThumbAssetId } : null,
    newAssets: null, previewUrl: null,
  };
  let dirty = false;
  const outfitList = () => S.outfits.filter((o) => !st.q || [o.name, ...o.styleTags, ...o.occasionTags].join(' ').toLowerCase().includes(st.q.toLowerCase()));
  const outfitRows = () => {
    const list = outfitList();
    const orphan = log && !log.outfitId ? `<label class="orow sel"><input type="radio" name="wl-outfit" value="" ${!st.outfitId ? 'checked' : ''}><span class="grow"><strong>${esc(log.snapshot.outfitName)}</strong><span class="muted">原穿搭已刪除 · 保留當時的衣物摘要</span></span></label>` : '';
    return orphan + (list.map((o) => `<label class="orow ${st.outfitId === o.id ? 'sel' : ''}"><input type="radio" name="wl-outfit" value="${esc(o.id)}" ${st.outfitId === o.id ? 'checked' : ''}>${collageHtml(o)}<span class="grow"><strong>${esc(o.name)}</strong><span class="muted">${statusPill(o)}</span></span>${o.isFavorite ? '♥' : ''}</label>`).join('') || '<p class="muted">沒有符合的穿搭</p>');
  };
  const photoBox = () => {
    if (st.photo) return `<div class="wl-photo"><div class="img-frame"><img ${st.previewUrl ? `src="${esc(st.previewUrl)}"` : `data-asset="${esc(st.photo.thumb)}"`} alt="當天穿搭照片"></div><div class="btns"><button type="button" data-act="psrc" data-v="library">${icon('image')}更換照片</button><button type="button" class="danger-outline" data-act="premove">${icon('close')}移除照片</button></div></div>`;
    return `<div class="btns"><button type="button" data-act="psrc" data-v="camera">${icon('camera')}拍照</button><button type="button" data-act="psrc" data-v="library">${icon('image')}相簿／上傳</button></div><p class="hint">選填。照片只在本機處理並儲存，可隨備份匯出。</p>`;
  };
  const h = openDialog({
    title: log ? '編輯穿著紀錄' : '記錄穿搭', size: 'md', cls: 'kdlg-wlform',
    body: `<div class="field"><label for="wl-date">日期</label><input id="wl-date" type="date" value="${esc(st.date)}" required></div>
      <div class="field"><label>穿了哪一套 <em class="req">必填</em></label><input class="search" id="wl-q" type="search" placeholder="搜尋穿搭" aria-label="搜尋穿搭"><div class="olist" id="wl-olist">${outfitRows()}</div></div>
      <div class="field"><label>當天照片 <span class="opt">選填</span></label><div id="wl-photo">${photoBox()}</div>
        <input type="file" id="wl-cam" accept="image/*" capture="environment" hidden><input type="file" id="wl-lib" accept="image/*" hidden></div>
      <div class="field"><label for="wl-notes">備註 <span class="opt">選填</span></label><textarea id="wl-notes" rows="2" maxlength="${LIMITS.note}">${esc(log ? log.notes : '')}</textarea></div>
      <p class="hint">紀錄會保存當時的衣物摘要與縮圖，日後刪除衣物或穿搭也不會讓歷史消失。</p>`,
    footer: `<button type="button" data-act="cancel">取消</button><button type="button" class="primary" data-act="save">${log ? '儲存變更' : '記錄'}</button>`,
    onRequestClose: async () => !dirty || confirmDialog({ title: '放棄這筆紀錄？', message: '<p>輸入的內容尚未儲存。</p>', confirmLabel: '放棄', danger: true }),
    onClosed: () => { if (st.previewUrl) URL.revokeObjectURL(st.previewUrl); },
    actions: {
      cancel: () => h.close(),
      psrc: (t) => { const el = h.el.querySelector(t.dataset.v === 'camera' ? '#wl-cam' : '#wl-lib'); el.value = ''; el.click(); },
      premove: () => { st.photo = null; st.newAssets = null; if (st.previewUrl) URL.revokeObjectURL(st.previewUrl); st.previewUrl = null; dirty = true; paintPhoto(); },
      save: (t) => save(t),
    },
  });
  const paintPhoto = () => { const el = h.el.querySelector('#wl-photo'); el.innerHTML = photoBox(); hydrateImages(el); };
  const paintList = () => { const el = h.el.querySelector('#wl-olist'); el.innerHTML = outfitRows(); hydrateImages(el); };
  h.el.querySelector('#wl-q').addEventListener('input', debounce((e) => { st.q = e.target.value.trim(); paintList(); }, 120));
  h.el.addEventListener('change', async (e) => {
    if (e.target.name === 'wl-outfit') { st.outfitId = e.target.value || null; dirty = true; h.el.querySelectorAll('.orow').forEach((r) => r.classList.toggle('sel', r.contains(e.target))); }
    if (e.target.id === 'wl-date') { st.date = e.target.value; dirty = true; }
    if (e.target.id === 'wl-cam' || e.target.id === 'wl-lib') {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      h.el.querySelector('#wl-photo').innerHTML = '<div class="img-loading" role="status"><span class="spinner"></span>處理照片中…</div>';
      try {
        const d = await decodeFile(f);
        const built = await buildPhotoAssets(pid, d.canvas, d.hasAlpha);
        if (!h.open || gen !== S.gen) return;
        if (st.previewUrl) URL.revokeObjectURL(st.previewUrl);
        st.newAssets = built;
        st.previewUrl = URL.createObjectURL(new Blob([built.thumb.data], { type: built.thumb.mime }));
        st.photo = { keep: false, main: built.main.id, thumb: built.thumb.id };
        dirty = true;
      } catch (err) { toast(err instanceof ImageError ? err.message : '無法使用此照片', 'error'); }
      paintPhoto();
    }
  });
  h.el.querySelector('#wl-notes').addEventListener('input', () => { dirty = true; });
  hydrateImages(h.el);

  async function save(btn) {
    if (!isDateStr(st.date)) { toast('請選擇有效的日期', 'error'); return; }
    const outfit = st.outfitId ? S.outfits.find((o) => o.id === st.outfitId) : null;
    if (!outfit && !(log && !log.outfitId && !st.outfitId)) { toast('請選擇一套穿搭', 'error'); return; }
    const snapshot = log && (log.outfitId === st.outfitId) ? log.snapshot : buildSnapshot(outfit, garmentMap());
    const oldPhoto = log ? [log.photoAssetId, log.photoThumbAssetId] : [];
    const raw = {
      id: log ? log.id : uid(), date: st.date, outfitId: outfit ? outfit.id : null, snapshot,
      photoAssetId: st.photo ? st.photo.main : null, photoThumbAssetId: st.photo ? st.photo.thumb : null,
      notes: h.el.querySelector('#wl-notes').value, createdAt: log ? log.createdAt : nowISO(), updatedAt: nowISO(),
    };
    const res = normaliseWearLog(raw, pid);
    if (!res.ok) { toast(`無法儲存：${res.errors.join('、')}`, 'error'); return; }
    const newAssets = st.newAssets ? [st.newAssets.main, st.newAssets.thumb] : [];
    const remove = oldPhoto.filter((x) => x && x !== res.value.photoAssetId && x !== res.value.photoThumbAssetId);
    if (log && log.outfitId !== st.outfitId) remove.push(...(log.snapshot.items || []).map((x) => x.thumbAssetId));
    btn.disabled = true; h.setBusy(true);
    try {
      if (gen !== S.gen) throw Object.assign(new Error('已切換衣櫥'), { name: 'ProfileMismatch' });
      await db.saveWearLog(pid, res.value, newAssets, remove);
      dirty = false; h.setBusy(false); await h.close(true);
      S.ui.archiveTab = 'cal';
      S.ui.cal.selected = res.value.date; S.ui.cal.month = res.value.date.slice(0, 7);
      toast(`已記錄於 ${res.value.date}`);
      emit('data');
    } catch (e) { h.setBusy(false); btn.disabled = false; toast(storageErrorMessage(e), 'error'); }
  }
}

export function openWearLogDetail(id) {
  const w = S.wearLogs.find((x) => x.id === id);
  if (!w) return;
  const gm = garmentMap();
  const outfit = w.outfitId ? S.outfits.find((o) => o.id === w.outfitId) : null;
  const items = w.snapshot.items || [];
  const h = openDialog({
    title: dateLabel(w.date), size: 'md', cls: 'kdlg-wdetail',
    body: `${w.photoAssetId ? `<div class="detail-img"><img data-main="${esc(w.photoAssetId)}" alt="當天穿搭照片"></div>` : ''}
      <span class="eyebrow">Worn</span><h3>${esc(w.snapshot.outfitName)}</h3>
      <p class="muted">${outfit ? `收藏穿搭：<button type="button" class="smalllink" data-act="outfit">${esc(outfit.name)} ↗</button>` : '原穿搭已刪除，以下為當時的衣物摘要。'}</p>
      <div class="tiles three section">${items.map((it) => {
        const live = it.garmentId && gm.has(it.garmentId);
        return `<div class="item static"><div class="item-img">${it.thumbAssetId ? `<img data-asset="${esc(it.thumbAssetId)}" alt="">` : ''}</div><div class="info"><h3>${esc(it.name)}</h3><div class="muted">${it.primaryColor ? colorDot(it.primaryColor.hex, it.primaryColor.multi) : ''}<span class="ell">${esc(OUTFIT_SLOTS[it.role] ? OUTFIT_SLOTS[it.role].label : catLabel(it.category))}${live ? '' : ' · 已刪除'}</span></div></div></div>`;
      }).join('') || '<p class="muted">沒有衣物摘要</p>'}</div>
      ${(w.snapshot.removedItems || []).length ? `<p class="hint">記錄時已缺少：${w.snapshot.removedItems.map((r) => esc(r.name)).join('、')}</p>` : ''}
      ${w.notes ? `<dl class="meta"><div><dt>備註</dt><dd class="prewrap">${esc(w.notes)}</dd></div></dl>` : ''}`,
    footer: `<button type="button" class="danger-outline" data-act="del">${icon('trash')}刪除紀錄</button><button type="button" class="primary" data-act="edit">${icon('edit')}編輯</button>`,
    actions: {
      outfit: async () => { await h.close(true); openOutfitDetail(outfit.id); },
      edit: async () => { await h.close(true); openWearLogForm({ log: w }); },
      del: async () => {
        const ok = await confirmDialog({ title: '刪除這筆穿著紀錄？', danger: true, confirmLabel: '刪除紀錄', message: `<p>${esc(w.date)}「${esc(w.snapshot.outfitName)}」的紀錄${w.photoAssetId ? '與照片' : ''}會被刪除。收藏穿搭與衣物不受影響。</p>` });
        if (!ok) return;
        try { await db.deleteWearLog(S.profile.id, w.id); await h.close(true); toast('已刪除紀錄'); emit('data'); } catch (e) { toast(storageErrorMessage(e), 'error'); }
      },
    },
  });
  hydrateImages(h.el);
  const main = h.el.querySelector('img[data-main]');
  if (main) assetUrls(S.profile.id, [main.dataset.main]).then((m) => { const u = m.get(main.dataset.main); if (u) main.src = u; });
}

/* =========================================================================
   Registration
   ========================================================================= */
registry.pages.archive = archivePage;
registry.after.archive = (root) => {
  hydrateImages(root);
  const s = root.querySelector('#asearch');
  if (s) s.addEventListener('input', debounce(() => {
    A().q = s.value;
    const el = document.getElementById('olist');
    if (el) { const l = filteredOutfits(); el.innerHTML = l.map(lookCard).join('') || '<p class="empty span-all">沒有符合條件的穿搭。<button type="button" class="smalllink" data-a="aclear">清除搜尋與篩選</button></p>'; hydrateImages(el); }
  }, 150));
};
Object.assign(registry.actions, {
  ashow: (t) => { A().show = t.dataset.v; rerender(); },
  orepair: () => runRepair(),
  afilters: () => openFilters(),
  aclear: () => { Object.assign(A(), { q: '', show: 'all', styles: [], seasons: [], occasions: [] }); rerender(); },
  cday: (t) => { C().selected = t.dataset.v; rerender(); },
  cmonth: (t) => {
    const [y, m] = C().month.split('-').map(Number);
    const d = new Date(y, m - 1 + Number(t.dataset.d), 1);
    C().month = localDateStr(d).slice(0, 7);
    rerender();
  },
  ctoday: () => { const t = localDateStr(); C().month = t.slice(0, 7); C().selected = t; rerender(); },
  wnew: (t) => openWearLogForm({ date: t.dataset.v || C().selected }),
  wdetail: (t) => openWearLogDetail(t.dataset.id),
  wtoday: () => openWearLogForm({ date: localDateStr() }),
});
registry.fns.openWearLogForm = openWearLogForm;
registry.fns.outfitsNeedingRepair = outfitsNeedingRepair;
registry.fns.runRepair = runRepair;
