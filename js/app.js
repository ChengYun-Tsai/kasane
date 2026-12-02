// KASANE. — Phase 2 v0.1 application shell
import * as db from './db.js';
import {
  S, defaultUI, clearUrlCache, hydrateImages, assetUrls, refreshProfiles, reloadProfileData,
  visibleCategories, visibleGarments, hiddenSet, bus, emit, cachedUrl, registry, garmentMap,
} from './state.js';
import { esc, toast, nowISO, fmtDate, fmtBytes, storageErrorMessage, downloadBlob, debounce, APP_LABEL, APP_VERSION } from './util.js';
import {
  CATEGORIES, CAT_BY_KEY, catLabel, subLabel, subsOf, groupCompare, SEASONS, SORTS, DEFAULT_STYLES, AVATAR_TONES, LIMITS,
  newProfile, newCapsule, displayName, normaliseAvatar,
} from './models.js';
import { buildAvatarAsset, assetToBlob, ImageError } from './image.js';
import { openDialog, confirmDialog, closeAllDialogs, icon, intro, section, stats, note, pending, colorDot, avatarHtml, chipsHtml } from './ui.js';
import { openGarmentForm, openGarmentDetail } from './garment.js';
import { exportProfiles, markBackedUp, readBackup, previewImport, applyImport, BackupError } from './backup.js';
import { createTestProfile } from './demo.js';
import { lookCard, collageHtml, statusPill } from './outfits.js';
import './archive.js';
import { resetEngineState, invalidateProfile, homeValidStat, homeInsight } from './insights.js';
import './autostyle.js';
import './analysis.js';
import { todaySection, resetTodayState } from './today.js';
import './inspire.js';
import { aiSettingsHtml, bindAiSettings, aiSettingsActions } from './aisettings.js';

const PAGES = [
  ['home', 'Home', '首頁'], ['wardrobe', 'Wardrobe', '衣櫥'], ['styling', 'Styling', '穿搭'],
  ['analysis', 'Analysis', '分析'], ['archive', 'Archive', '收藏'],
];
const BACKUP_REMIND_DAYS = 14;
const main = () => document.getElementById('main');

/* =========================================================================
   BOOT
   ========================================================================= */
async function init() {
  db.onDbEvent('versionchange', (kind) => {
    showBanner(kind === 'blocked' ? '請關閉其他已開啟的 KASANE. 視窗以完成資料庫更新。' : '資料庫已在其他視窗更新，請重新載入。', '重新載入', () => location.reload());
  });
  try {
    await db.openDB();
    await refreshProfiles();
    const last = await db.getMeta('lastProfileId');
    const p = S.profiles.find((x) => x.id === last) || S.profiles[0] || null;
    S.profile = p;
    if (p && p.id !== last) await db.setMeta('lastProfileId', p.id);
    await reloadProfileData();
  } catch (e) {
    console.error(e);
    main().innerHTML = `<div class="panel empty fatal">${icon('alert')}<h3>無法開啟本機資料庫</h3><p class="muted">${esc(e && e.message ? e.message : '未知錯誤')}</p><p class="muted">可能原因：私密瀏覽模式、儲存空間已滿或瀏覽器停用網站資料。資料未被修改。</p></div>`;
    renderNav();
    return;
  }
  S.ready = true;
  const fromHash = (location.hash || '').replace('#', '');
  if (PAGES.some(([k]) => k === fromHash)) S.page = fromHash;
  render();
  registerSW();
}

/* =========================================================================
   RENDER
   ========================================================================= */
function render() {
  renderHeader();
  renderNav();
  if (!S.profile) { main().innerHTML = onboarding(); bindMain(); return; }
  const fn = registry.pages[S.page] || { home, wardrobe, analysis }[S.page] || home;
  main().innerHTML = fn() + `<div class="footer">KASANE. / PHASE 5.1 · 本機資料</div>`;
  bindMain();
  hydrateImages(main());
  if (registry.after[S.page]) registry.after[S.page](main());
}

function renderHeader() {
  const p = S.profile;
  const badge = document.getElementById('modebadge');
  badge.hidden = !(p && p.isTest);
  badge.textContent = 'TEST MODE · 測試資料';
  const btn = document.getElementById('profilebtn');
  const url = p && p.avatar.type === 'image' ? cachedUrl(p.avatar.assetId) : null;
  btn.innerHTML = p
    ? `${avatarHtml(p, url)}<span class="pname">${esc(p.name)}</span><span aria-hidden="true">⌄</span>`
    : `${avatarHtml(null)}<span class="pname">建立衣櫥</span><span aria-hidden="true">⌄</span>`;
  btn.setAttribute('aria-label', p ? `目前衣櫥：${p.name}，切換或管理衣櫥` : '建立衣櫥');
  if (p && p.avatar.type === 'image' && !url) {
    const gen = S.gen;
    assetUrls(p.id, [p.avatar.assetId]).then(() => { if (gen === S.gen && cachedUrl(p.avatar.assetId)) renderHeader(); });
  }
}

function renderNav() {
  document.getElementById('nav').innerHTML = PAGES.map(([id, en, zh]) => `<button type="button" class="${S.page === id ? 'selected' : ''}" ${S.page === id ? 'aria-current="page"' : ''} data-a="go" data-v="${id}">${icon(id)}<span>${zh}<small>${en.toUpperCase()}</small></span></button>`).join('')
    + `<div class="navfoot"><div class="eyebrow">Own less. Wear more.</div><button type="button" class="smalllink" data-a="settings">設定與備份</button></div>`;
}

function go(page) {
  if (S.page === page) { window.scrollTo(0, 0); return; }
  S.page = page;
  try { history.replaceState(null, '', '#' + page); } catch (_) { /* file:// */ }
  render();
  window.scrollTo(0, 0);
}

/* ------------------------------- pages ------------------------------- */
function onboarding() {
  return intro('home', 'Home', '首頁', '少一點衣服，多一點穿搭。') + `
  <div class="panel welcome">
    <span class="eyebrow">Welcome</span>
    <h2>建立你的第一個衣櫥</h2>
    <p class="muted">KASANE. 的資料只儲存在這台裝置的瀏覽器中，不需要帳號，也不會上傳照片。可以為家人建立各自獨立的衣櫥。</p>
    <div class="field"><label for="ob-name">衣櫥名稱</label><input id="ob-name" maxlength="${LIMITS.profileName}" placeholder="例：我的衣櫥"></div>
    <div class="btns"><button type="button" class="primary" data-a="obcreate">建立衣櫥</button><button type="button" class="smalllink" data-a="newprofile">自訂頭像後建立</button></div>
    <p class="note">需要先看看介面？可在「設定與備份 › 測試模式」建立獨立的測試衣櫥，示範資料不會混入正式衣櫥。<button type="button" class="smalllink" data-a="settings">前往設定</button></p>
  </div>`;
}

function backupReminder() {
  const p = S.profile;
  if (!p || p.isTest || !S.garments.length) return '';
  const days = p.lastBackupAt ? Math.floor((Date.now() - Date.parse(p.lastBackupAt)) / 86400000) : null;
  if (days !== null && days < BACKUP_REMIND_DAYS) return '';
  return `<div class="notice" role="note">${icon('download')}<div><strong>${days === null ? '尚未備份此衣櫥' : `距離上次備份已 ${days} 天`}</strong><span class="muted">瀏覽器資料可能因清除網站資料或空間不足而被刪除，建議定期匯出備份。</span></div><button type="button" data-a="exportcur">匯出備份</button></div>`;
}

function home() {
  const p = S.profile;
  const vis = visibleGarments();
  const hiddenCount = S.garments.length - vis.length;
  const recent = [...vis].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 3);
  const byCat = visibleCategories().map((c) => [c, vis.filter((g) => g.category === c.key).length]).filter(([, n]) => n > 0);
  const max = Math.max(1, ...byCat.map(([, n]) => n));
  return intro('home', 'Home', '首頁', p.isTest ? '測試衣櫥 · 示範資料不屬於正式衣櫥。' : '少一點衣服，多一點穿搭。')
    + stats([
      ['衣物總數', String(vis.length), '件', hiddenCount ? `另有 ${hiddenCount} 件在隱藏類別` : ''],
      homeValidStat(),
      ['已存穿搭', String(S.outfits.length), '套', S.outfits.length ? `♥ ${S.outfits.filter((o) => o.isFavorite).length} 套收藏` : ''],
    ])
    + backupReminder()
    + todaySection()
    + quickStyling()
    + homeInsight()
    + savedLooks()
    + `<div class="section">${section('Closet overview', '衣櫥組成', `<button type="button" class="smalllink" data-a="go" data-v="analysis">分析頁 ↗</button>`)}
      <div class="panel">${byCat.length ? byCat.map(([c, n]) => `<div class="catrow"><span>${esc(c.label)}</span><div class="bar"><span style="width:${Math.round((n / max) * 100)}%"></span></div><span class="num-s">${n} 件</span></div>`).join('') : '<p class="muted">登錄衣物後，這裡會顯示各類別的實際件數。</p>'}
      <p class="note">已存穿搭是你收藏的組合；有效穿搭是引擎依規則計算、達到門檻的組合，兩者不同。膠囊衣櫥 ${S.capsules.length} 個。</p></div></div>`
    + `<div class="section">${section('Your essentials', '最近登錄', `<button type="button" class="smalllink" data-a="add">＋ 新增衣物</button>`)}
      ${recent.length ? `<div class="tiles three">${recent.map(tile).join('')}</div>` : `<div class="panel empty">先登錄第一件衣服。<p><button type="button" class="primary" data-a="add">＋ 新增衣物</button></p></div>`}</div>`;
}

/** Quick styling entry — shows the latest saved outfit (real data only, no recommendation). */
function quickStyling() {
  const latest = S.outfits[0] || null;
  const today = new Date();
  const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const wornToday = S.wearLogs.filter((w) => w.date === todayStr).length;
  const copy = latest
    ? `<div class="eyebrow">Latest look / ${String(S.outfits.length).padStart(3, '0')}</div><h2>${esc(latest.name)}</h2>${statusPill(latest)}<p class="sub">最近儲存的穿搭${wornToday ? ` · 今天已記錄 ${wornToday} 套` : ''}。可以繼續搭配，或記錄今天實際穿了什麼。</p>`
    : `<div class="eyebrow">Look / —</div><h2>Start styling.</h2><span class="pill">手動搭配</span><p class="sub">從衣櫥挑選上衣、下身與鞋子，組合第一套穿搭。</p>`;
  const art = latest
    ? `<button type="button" class="hero-art" data-a="odetail" data-id="${esc(latest.id)}" aria-label="查看 ${esc(latest.name)}">${collageHtml(latest)}</button>`
    : `<div class="hero-mark" aria-hidden="true"><svg viewBox="0 0 100 100" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M50 12 L89 33 L50 54 L11 33 Z M11 46 L50 67 L89 46 M11 59 L50 80 L89 59"/></svg></div>`;
  return `<div class="section">${section('Quick styling', '快速穿搭', `<button type="button" class="smalllink" data-a="go" data-v="styling">前往穿搭 ↗</button>`)}
    <div class="hero${latest ? '' : ' hero-pending'}"><div class="copy">${copy}<div class="btns"><button type="button" class="primary" data-a="go" data-v="styling">開始搭配</button><button type="button" data-a="wtoday">${icon('calendar')}記錄今天穿搭</button></div></div>${art}</div></div>`;
}

function savedLooks() {
  const list = [...S.outfits].sort((a, b) => (b.isFavorite - a.isFavorite) || b.updatedAt.localeCompare(a.updatedAt)).slice(0, 2);
  return `<div class="section">${section('Saved looks', '最近收藏穿搭', S.outfits.length ? `<button type="button" class="smalllink" data-a="toarchive">查看全部 ↗</button>` : '')}
    ${list.length ? `<div class="outfits">${list.map(lookCard).join('')}</div>` : '<div class="panel empty">還沒有儲存的穿搭。</div>'}</div>`;
}

function tile(g) {
  const sub = subLabel(g.category, g.subcategory);
  return `<button type="button" class="item" data-a="detail" data-id="${esc(g.id)}"><div class="item-img"><img data-asset="${esc(g.thumbAssetId)}" alt="${esc(displayName(g))}" loading="lazy"></div><div class="info"><h3>${esc(displayName(g))}</h3><div class="muted">${colorDot(g.primaryColor.hex, g.primaryColor.multi)}<span class="ell">${esc(sub || catLabel(g.category))}</span></div></div></button>`;
}

/* ---- wardrobe ---- */
function scopeGarments() {
  let list = visibleGarments();
  if (S.ui.capsuleId !== 'all') {
    const c = S.capsules.find((x) => x.id === S.ui.capsuleId);
    const set = new Set(c ? c.garmentIds : []);
    list = list.filter((g) => set.has(g.id));
  }
  return list;
}
function filteredGarments() {
  const u = S.ui;
  let list = scopeGarments();
  if (u.cat !== 'all') list = list.filter((g) => g.category === u.cat);
  const q = u.search.trim().toLowerCase();
  if (q) {
    const terms = q.split(/\s+/).filter(Boolean);
    list = list.filter((g) => {
      const hay = [displayName(g), g.brand, catLabel(g.category), subLabel(g.category, g.subcategory), g.primaryColor.name, ...g.secondaryColors.map((c) => c.name), ...g.styleTags, g.material, g.notes].join(' ').toLowerCase();
      return terms.every((t) => hay.includes(t));
    });
  }
  const f = u.filters;
  if (f.colors.length) list = list.filter((g) => f.colors.includes(g.primaryColor.name) || g.secondaryColors.some((c) => f.colors.includes(c.name)));
  if (f.seasons.length) list = list.filter((g) => g.seasons.some((s) => f.seasons.includes(s)));
  if (f.styles.length) list = list.filter((g) => g.styleTags.some((s) => f.styles.includes(s)));
  if (f.subs.length) list = list.filter((g) => f.subs.includes(`${g.category}:${g.subcategory}`));
  const name = (g) => displayName(g);
  const cmp = {
    new: (a, b) => b.createdAt.localeCompare(a.createdAt),
    old: (a, b) => a.createdAt.localeCompare(b.createdAt),
    updated: (a, b) => b.updatedAt.localeCompare(a.updatedAt),
    name: (a, b) => name(a).localeCompare(name(b), 'zh-Hant-TW'),
    priceDesc: (a, b) => (b.price ?? -1) - (a.price ?? -1),
    priceAsc: (a, b) => (a.price ?? Infinity) - (b.price ?? Infinity),
  }[u.sort] || ((a, b) => b.createdAt.localeCompare(a.createdAt));
  // Always grouped: the eight categories in their fixed order, then sub-categories in their defined order
  // (未指定 last); the chosen sort applies inside each sub-category, newest first by default. Ties: createdAt, id.
  return [...list].sort((a, b) => groupCompare(a, b) || cmp(a, b) || b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
}
/** Grid markup with a heading per category and per sub-category (list must already be grouped). */
function groupedTiles(list) {
  let out = ''; let cat = null; let sub = undefined;
  const subCount = new Map(); const catCount = new Map();
  for (const g of list) { const k = `${g.category}:${g.subcategory || ''}`; subCount.set(k, (subCount.get(k) || 0) + 1); catCount.set(g.category, (catCount.get(g.category) || 0) + 1); }
  for (const g of list) {
    if (g.category !== cat) { cat = g.category; sub = undefined; out += `<h3 class="tile-cat span-all" data-cat="${esc(cat)}">${esc(catLabel(cat))}<span class="muted"> · ${catCount.get(cat)} 件</span></h3>`; }
    const sk = g.subcategory || '';
    if (sk !== sub) { sub = sk; out += `<p class="tile-sub span-all" data-sub="${esc(`${cat}:${sk}`)}">${esc(subLabel(cat, g.subcategory) || '未指定子類別')}<span> · ${subCount.get(`${cat}:${sk}`)}</span></p>`; }
    out += tile(g);
  }
  return out;
}
function activeFilterCount() { const f = S.ui.filters; return f.colors.length + f.seasons.length + f.styles.length + f.subs.length; }

function wardrobe() {
  const vis = visibleCategories();
  const cap = S.ui.capsuleId !== 'all' ? S.capsules.find((c) => c.id === S.ui.capsuleId) : null;
  const visCount = visibleGarments().length;
  const fc = activeFilterCount();
  const capPanel = cap ? (() => {
    const inHidden = S.garments.filter((g) => cap.garmentIds.includes(g.id) && hiddenSet().has(g.category)).length;
    return `<div class="panel capsule-panel"><div class="row"><div class="min0"><span class="eyebrow">Capsule</span><h3>${esc(cap.name)}</h3>${cap.purpose ? `<p class="muted prewrap">${esc(cap.purpose)}</p>` : ''}</div><div class="bigtext nowrap">${cap.garmentIds.length} <small class="unit">件</small></div></div>
      ${inHidden ? `<p class="hint">其中 ${inHidden} 件屬於隱藏類別，未顯示於下方。</p>` : ''}
      <div class="btns"><button type="button" class="primary" data-a="cappick" data-id="${esc(cap.id)}">${icon('plus')}加入／移除衣物</button><button type="button" data-a="capedit" data-id="${esc(cap.id)}">${icon('edit')}編輯</button><button type="button" class="danger-outline" data-a="capdel" data-id="${esc(cap.id)}">${icon('trash')}刪除膠囊</button></div></div>`;
  })() : '';
  return intro('wardrobe', 'Wardrobe', '衣櫥', '整理你已經擁有的衣物。', `<button type="button" class="primary" data-a="add">＋ 新增衣物</button>`)
    + `<div class="selectrow"><label for="capsule" class="muted">衣櫥範圍</label><select id="capsule" data-change="scope"><option value="all" ${S.ui.capsuleId === 'all' ? 'selected' : ''}>全部衣物 · ${visCount} 件</option>${S.capsules.map((c) => `<option value="${esc(c.id)}" ${S.ui.capsuleId === c.id ? 'selected' : ''}>${esc(c.name)} · ${c.garmentIds.length} 件</option>`).join('')}</select><button type="button" class="smalllink" data-a="capnew">＋ 膠囊</button>${S.capsules.length ? '<button type="button" class="smalllink" data-a="capmanage">管理膠囊</button>' : ''}</div>`
    + (capPanel ? `<div class="section">${capPanel}</div>` : '')
    + `<div class="section"><div class="searchrow"><input class="search" id="search" type="search" placeholder="搜尋名稱、品牌、類別、顏色" value="${esc(S.ui.search)}" aria-label="搜尋衣服" enterkeyhint="search"><button type="button" class="filterbtn ${fc ? 'active' : ''}" data-a="filters" aria-label="篩選">${icon('filter')}<span>篩選${fc ? ` · ${fc}` : ''}</span></button></div>
      ${chipsHtml([['all', '全部'], ...vis.map((c) => [c.key, c.label])], S.ui.cat, 'cat', { name: '類別' }).replace(/data-act=/g, 'data-a=')}
      <div id="activefilters">${activeFiltersHtml()}</div>
      <div class="row"><span class="muted" id="count"></span><label class="sortwrap"><span class="sr">同一子類別內的排序</span><select class="sortsel" data-change="sort" aria-label="同一子類別內的排序" title="衣物依類別與子類別分組，此排序套用在同一子類別內">${SORTS.map(([k, l]) => `<option value="${k}" ${S.ui.sort === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div></div>
      <div class="tiles" id="items"></div>`
    + note('圖片網格統一為相同比例顯示；衣物照片完整呈現不裁切。');
}
function activeFiltersHtml() {
  const f = S.ui.filters;
  const pills = [
    ...f.colors.map((v) => ['colors', v, v]), ...f.seasons.map((v) => ['seasons', v, v]), ...f.styles.map((v) => ['styles', v, v]),
    ...f.subs.map((v) => { const [c, s] = v.split(':'); return ['subs', v, subLabel(c, s) || '未指定子類別']; }),
  ];
  if (!pills.length) return '';
  return `<div class="activef">${pills.map(([k, v, l]) => `<button type="button" class="fpill" data-a="rmfilter" data-k="${k}" data-v="${esc(v)}" aria-label="移除篩選 ${esc(l)}">${esc(l)} ${icon('close')}</button>`).join('')}<button type="button" class="smalllink" data-a="clearfilters">清除篩選</button></div>`;
}
function renderGrid() {
  const el = document.getElementById('items');
  if (!el) return;
  const list = filteredGarments();
  const total = scopeGarments().length;
  const hiddenCount = (S.ui.capsuleId === 'all' ? S.garments : S.garments.filter((g) => (S.capsules.find((c) => c.id === S.ui.capsuleId) || { garmentIds: [] }).garmentIds.includes(g.id))).filter((g) => hiddenSet().has(g.category)).length;
  document.getElementById('count').textContent = `${list.length} 件衣物${list.length !== total ? ` · 共 ${total} 件` : ''}${hiddenCount ? ` · ${hiddenCount} 件隱藏` : ''}`;
  if (list.length) { el.innerHTML = groupedTiles(list); hydrateImages(el); return; }
  let msg;
  if (!S.garments.length) msg = `衣櫥還是空的。<p><button type="button" class="primary" data-a="add">＋ 新增第一件衣物</button></p>`;
  else if (S.ui.capsuleId !== 'all' && !total) msg = `這個膠囊衣櫥還沒有衣物。<p><button type="button" class="primary" data-a="cappick" data-id="${esc(S.ui.capsuleId)}">加入衣物</button></p>`;
  else msg = '沒有符合條件的衣物。<p><button type="button" class="smalllink" data-a="clearall">清除搜尋與篩選</button></p>';
  el.innerHTML = `<div class="empty span-all">${msg}</div>`;
}

/* ---- pages not yet developed: architecture kept, quiet pending states ---- */
function analysis() {
  const n = visibleGarments().length;
  return intro('analysis', 'Analysis', '分析', '了解衣櫥缺口，買得更精準。')
    + stats([['理論組合', '—', '套', '尚未開放'], ['有效穿搭', '—', '套', '尚未開放'], ['已登錄', String(n), '件']])
    + `<div class="section">${section('Style compatibility', '目標風格')}${pending('Phase 4', '風格適配分析尚未開放', '風格完成度、核心特徵覆蓋與有效穿搭計數需要正式演算法，開發完成前不顯示任何分數。')}</div>`
    + `<div class="section">${section('Wardrobe gap', '建議補足單品')}${pending('Phase 4', '缺口分析尚未開放', '缺少單品建議將以實際衣物重新計算後提供，現階段不提供購買建議。')}</div>`
    + `<div class="section">${section('Purchase simulator', '購物試算與願望清單')}${pending('Phase 4', '購物試算與願望清單尚未開放', '試算將比較加入候選單品前後的實際差集，願望清單不會混入正式衣櫥。')}</div>`
    + note('貼身衣物與居家服預設不納入穿搭分析，可於單品的進階資料調整。');
}
/* =========================================================================
   EVENTS
   ========================================================================= */
function bindMain() {
  const s = document.getElementById('search');
  if (s) {
    const apply = debounce(() => { S.ui.search = s.value; renderGrid(); }, 120);
    s.addEventListener('input', apply);
    renderGrid();
  }
  const ob = document.getElementById('ob-name');
  if (ob) ob.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); onboardCreate(); } });
}

const ACTIONS = {
  go: (t) => go(t.dataset.v),
  add: () => openGarmentForm({ presetCategory: S.ui.cat !== 'all' ? S.ui.cat : null }),
  detail: (t) => openGarmentDetail(t.dataset.id),
  cat: (t) => { S.ui.cat = t.dataset.v; S.ui.filters.subs = []; render(); },
  filters: () => openFilters(),
  rmfilter: (t) => { const arr = S.ui.filters[t.dataset.k]; const i = arr.indexOf(t.dataset.v); if (i >= 0) arr.splice(i, 1); render(); },
  clearfilters: () => { S.ui.filters = defaultUI().filters; render(); },
  clearall: () => { S.ui.filters = defaultUI().filters; S.ui.search = ''; S.ui.cat = 'all'; render(); },
  capnew: () => openCapsuleForm(),
  capedit: (t) => openCapsuleForm(S.capsules.find((c) => c.id === t.dataset.id)),
  capdel: (t) => deleteCapsuleFlow(t.dataset.id),
  cappick: (t) => openCapsulePicker(t.dataset.id),
  capmanage: () => openCapsuleManager(),
  styletab: (t) => { S.ui.styleTab = t.dataset.v; render(); },
  toarchive: () => { S.ui.archiveTab = 'saved'; go('archive'); },
  archtab: (t) => { S.ui.archiveTab = t.dataset.v; render(); },
  soon: (t) => openDialog({ title: t.dataset.v, size: 'sm', body: `<p>此功能尚未開放，將於後續版本開發。</p><p class="note">目前版本不提供示意或虛構結果。</p>` }),
  settings: () => openSettings(),
  profiles: () => openProfiles(),
  newprofile: () => openProfileForm(),
  obcreate: () => onboardCreate(),
  exportcur: () => doExport('profile'),
};

document.addEventListener('click', (e) => {
  const t = e.target.closest('[data-a]');
  if (!t || t.closest('dialog')) return;
  const fn = ACTIONS[t.dataset.a] || registry.actions[t.dataset.a];
  if (fn) { e.preventDefault(); fn(t, e); }
});
document.addEventListener('change', (e) => {
  const t = e.target.closest('[data-change]');
  if (!t || t.closest('dialog')) return;
  if (t.dataset.change === 'sort') { S.ui.sort = t.value; renderGrid(); }
  if (t.dataset.change === 'scope') { S.ui.capsuleId = t.value; render(); }
  if (registry.changes[t.dataset.change]) registry.changes[t.dataset.change](t, e);
});
bus.addEventListener('navigate', (e) => { const pg = e.detail && e.detail.page; if (pg && S.page !== pg) go(pg); else render(); });
bus.addEventListener('render', () => render());
document.getElementById('profilebtn').addEventListener('click', () => (S.profile ? openProfiles() : openProfileForm()));

bus.addEventListener('data', async (e) => {
  invalidateProfile();      // wardrobe changed → engine results of this profile are recomputed
  const ok = await reloadProfileData();
  if (!ok) return;
  if (e.detail && e.detail.quiet && S.page !== 'wardrobe' && S.page !== 'home') return;
  render();
});

/* =========================================================================
   FILTERS
   ========================================================================= */
function openFilters() {
  const pool = scopeGarments().filter((g) => S.ui.cat === 'all' || g.category === S.ui.cat);
  const colors = [...new Map(pool.flatMap((g) => [g.primaryColor, ...g.secondaryColors]).map((c) => [c.name, c])).values()];
  const styles = [...new Set([...DEFAULT_STYLES, ...pool.flatMap((g) => g.styleTags)])];
  const draft = JSON.parse(JSON.stringify(S.ui.filters));
  const subs = S.ui.cat !== 'all' ? subsOf(S.ui.cat).map((s) => [`${S.ui.cat}:${s.key}`, s.label]) : [];
  const renderBody = () => `
    <div class="field"><label>顏色</label>${colors.length ? `<div class="swatches">${colors.map((c) => { const on = draft.colors.includes(c.name); return `<button type="button" class="sw ${on ? 'on' : ''}" aria-pressed="${on}" data-act="f" data-k="colors" data-v="${esc(c.name)}">${colorDot(c.hex, c.multi)}<span>${esc(c.name)}</span></button>`; }).join('')}</div>` : '<p class="muted">目前範圍內沒有衣物顏色資料。</p>'}</div>
    <div class="field"><label>季節</label>${chipsHtml(SEASONS.map((s) => [s, s]), draft.seasons, 'f', { multi: true }).replace(/data-act="f"/g, 'data-act="f" data-k="seasons"')}</div>
    <div class="field"><label>風格</label>${chipsHtml(styles.map((s) => [s, s]), draft.styles, 'f', { multi: true }).replace(/data-act="f"/g, 'data-act="f" data-k="styles"')}</div>
    ${subs.length ? `<div class="field"><label>子類別（${esc(catLabel(S.ui.cat))}）</label>${chipsHtml(subs, draft.subs, 'f', { multi: true }).replace(/data-act="f"/g, 'data-act="f" data-k="subs"')}</div>` : ''}
    <p class="hint">同一項目內為「任一符合」，不同項目之間為「同時符合」。未填季節或風格的衣物在篩選時不會被選入。</p>`;
  const h = openDialog({
    title: '篩選衣物', size: 'md', body: renderBody(),
    footer: '<button type="button" data-act="reset">清除</button><button type="button" class="primary" data-act="apply">套用篩選</button>',
    actions: {
      f: (t) => { const arr = draft[t.dataset.k]; const i = arr.indexOf(t.dataset.v); if (i >= 0) arr.splice(i, 1); else arr.push(t.dataset.v); h.body.innerHTML = renderBody(); },
      reset: () => { for (const k of Object.keys(draft)) draft[k] = []; h.body.innerHTML = renderBody(); },
      apply: () => { S.ui.filters = draft; h.close(true); render(); },
    },
  });
}

/* =========================================================================
   PROFILES
   ========================================================================= */
async function switchProfile(id) {
  const p = S.profiles.find((x) => x.id === id);
  if (!p) return;
  closeAllDialogs();
  S.gen++;                 // invalidate in-flight async work of the previous profile
  resetEngineState();       // stop engine jobs and drop cached results (no cross-profile leakage)
  resetTodayState();        // weather/today results belong to the previous profile
  clearUrlCache();          // never reuse the previous profile's image URLs
  S.ui = defaultUI();       // drop search / filters / scope
  S.profile = p;
  S.garments = []; S.capsules = []; S.outfits = []; S.wearLogs = [];
  try { await db.setMeta('lastProfileId', id); } catch (e) { toast(storageErrorMessage(e), 'error'); }
  await reloadProfileData();
  S.page = 'home';
  try { history.replaceState(null, '', '#home'); } catch (_) { /* noop */ }
  render();
  window.scrollTo(0, 0);
  toast(`已切換至「${p.name}」`);
}

async function openProfiles() {
  await refreshProfiles();
  const temp = [];
  const avatarUrl = async (p) => {
    if (p.avatar.type !== 'image') return null;
    if (S.profile && p.id === S.profile.id) return (await assetUrls(p.id, [p.avatar.assetId])).get(p.avatar.assetId);
    try { const rec = await db.getAsset(p.id, p.avatar.assetId); if (!rec) return null; const u = URL.createObjectURL(assetToBlob(rec)); temp.push(u); return u; } catch (_) { return null; }
  };
  const urls = new Map();
  for (const p of S.profiles) urls.set(p.id, await avatarUrl(p));
  const list = S.profiles.map((p) => {
    const cur = S.profile && p.id === S.profile.id;
    return `<div class="plist-row ${cur ? 'current' : ''}">${avatarHtml(p, urls.get(p.id), 'lg')}<div class="min0 grow"><div class="pl-name">${esc(p.name)} ${p.isTest ? '<span class="pill">測試</span>' : ''}</div><div class="muted">${S.counts[p.id] || 0} 件衣物</div></div>
      <button type="button" class="icon-btn" data-act="edit" data-id="${esc(p.id)}" aria-label="編輯 ${esc(p.name)}">${icon('edit')}</button>
      ${cur ? '<span class="cur-tag">目前使用</span>' : `<button type="button" data-act="switch" data-id="${esc(p.id)}">切換</button>`}</div>`;
  }).join('');
  const h = openDialog({
    title: '切換衣櫥', size: 'md',
    body: `<p class="muted">不同使用者的衣物、圖片、膠囊與紀錄各自獨立。</p><div class="plist">${list}</div>
      <div class="btns section"><button type="button" class="primary" data-act="new">${icon('plus')}新增衣櫥</button><button type="button" data-act="settings">設定與備份</button></div>
      <p class="note">本機多衣櫥是同一瀏覽器內的資料區隔，並非帳號、密碼或加密隔離，也不會雲端同步。</p>`,
    onClosed: () => temp.forEach((u) => URL.revokeObjectURL(u)),
    actions: {
      switch: (t) => switchProfile(t.dataset.id),
      edit: async (t) => { await h.close(true); openProfileForm(S.profiles.find((p) => p.id === t.dataset.id)); },
      new: async () => { await h.close(true); openProfileForm(); },
      settings: async () => { await h.close(true); openSettings(); },
    },
  });
}

async function onboardCreate() {
  const inp = document.getElementById('ob-name');
  const name = (inp && inp.value.trim()) || '我的衣櫥';
  await createProfile({ name, avatar: null });
}

async function createProfile({ name, avatar, avatarAsset = null }) {
  const p = newProfile({ name, avatar });
  if (avatarAsset) { avatarAsset.profileId = p.id; avatarAsset.id = avatarAsset.id; p.avatar = { ...p.avatar, type: 'image', assetId: avatarAsset.id }; }
  try {
    await db.saveProfile(p, avatarAsset ? [avatarAsset] : []);
    db.requestPersistence();
    await refreshProfiles();
    await switchProfile(p.id);
    return p;
  } catch (e) { toast(storageErrorMessage(e), 'error'); return null; }
}

function openProfileForm(profile = null) {
  const editing = !!profile;
  const st = {
    name: profile ? profile.name : '',
    avatar: profile ? { ...profile.avatar } : { type: 'text', text: '', tone: AVATAR_TONES[S.profiles.length % AVATAR_TONES.length], assetId: null },
    newAsset: null, previewUrl: null, removeAssetId: null,
  };
  let dirty = false;
  const preview = () => {
    const name = st.name || '新衣櫥';
    const a = normaliseAvatar(st.avatar, name);
    if (st.avatar.type === 'image' && st.previewUrl) return `<span class="avatar xl img"><img src="${esc(st.previewUrl)}" alt=""></span>`;
    return `<span class="avatar xl" style="background:${a.tone}">${esc(a.text)}</span>`;
  };
  const body = () => `
    <div class="pf-head"><div id="pf-preview">${preview()}</div><div class="grow">
      <div class="field"><label for="pf-name">衣櫥名稱 <em class="req">必填</em></label><input id="pf-name" maxlength="${LIMITS.profileName}" value="${esc(st.name)}" placeholder="例：我的衣櫥、媽媽的衣櫥"></div></div></div>
    <div class="field"><label>頭像</label>
      <div class="btns"><button type="button" class="${st.avatar.type === 'text' ? 'active' : ''}" data-act="atype" data-v="text">文字頭像</button><button type="button" data-act="aphoto">${icon('image')}使用照片</button>${st.avatar.type === 'image' ? '<button type="button" class="smalllink" data-act="aremove">移除照片</button>' : ''}</div>
      <input type="file" id="pf-file" accept="image/*" hidden>
    </div>
    <div class="field" ${st.avatar.type === 'image' ? 'hidden' : ''}><label for="pf-text">頭像文字（1–2 字）</label><input id="pf-text" maxlength="2" value="${esc(st.avatar.text || '')}" placeholder="自動使用名稱首字"></div>
    <div class="field" ${st.avatar.type === 'image' ? 'hidden' : ''}><label>底色</label><div class="tones">${AVATAR_TONES.map((t) => `<button type="button" class="tone ${st.avatar.tone === t ? 'on' : ''}" style="background:${t}" data-act="tone" data-v="${t}" aria-label="底色 ${t}" aria-pressed="${st.avatar.tone === t}"></button>`).join('')}</div></div>
    ${editing ? `<div class="danger-zone"><div><strong>刪除此衣櫥</strong><p class="muted">會先顯示將刪除的資料，並提供備份入口。</p></div><button type="button" class="danger-outline" data-act="delete">${icon('trash')}刪除衣櫥</button></div>` : ''}`;
  const h = openDialog({
    title: editing ? '編輯衣櫥' : '新增衣櫥', size: 'md', body: body(),
    footer: `<button type="button" data-act="cancel">取消</button><button type="button" class="primary" data-act="save">${editing ? '儲存' : '建立衣櫥'}</button>`,
    onRequestClose: async () => !dirty || confirmDialog({ title: '放棄變更？', message: '<p>尚未儲存的變更將會遺失。</p>', confirmLabel: '放棄', danger: true }),
    onClosed: () => { if (st.previewUrl && st.newAsset) URL.revokeObjectURL(st.previewUrl); },
    actions: {
      cancel: () => h.close(),
      atype: () => { readInputs(); st.avatar.type = 'text'; dirty = true; rerender(); },
      aphoto: () => { const f = h.el.querySelector('#pf-file'); f.value = ''; f.click(); },
      aremove: () => { readInputs(); if (profile && profile.avatar.type === 'image') st.removeAssetId = profile.avatar.assetId; st.avatar = { ...st.avatar, type: 'text', assetId: null }; st.newAsset = null; dirty = true; rerender(); },
      tone: (t) => { readInputs(); st.avatar.tone = t.dataset.v; dirty = true; rerender(); },
      save: () => save(),
      delete: async () => { await h.close(true); deleteProfileFlow(profile.id); },
    },
  });
  function readInputs() {
    const n = h.el.querySelector('#pf-name'); if (n) st.name = n.value;
    const t = h.el.querySelector('#pf-text'); if (t) st.avatar.text = t.value;
  }
  function rerender() { h.body.innerHTML = body(); bind(); }
  async function bind() {
    h.el.querySelector('#pf-name').addEventListener('input', (e) => { st.name = e.target.value; dirty = true; h.el.querySelector('#pf-preview').innerHTML = preview(); });
    const t = h.el.querySelector('#pf-text');
    if (t) t.addEventListener('input', (e) => { st.avatar.text = e.target.value; dirty = true; h.el.querySelector('#pf-preview').innerHTML = preview(); });
    h.el.querySelector('#pf-file').addEventListener('change', async (e) => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      readInputs();
      try {
        const asset = await buildAvatarAsset(profile ? profile.id : '00000000-0000-4000-8000-000000000000', f);
        if (st.previewUrl && st.newAsset) URL.revokeObjectURL(st.previewUrl);
        st.newAsset = asset;
        st.previewUrl = URL.createObjectURL(assetToBlob(asset));
        if (profile && profile.avatar.type === 'image') st.removeAssetId = profile.avatar.assetId;
        st.avatar = { ...st.avatar, type: 'image', assetId: asset.id };
        dirty = true; rerender();
      } catch (err) { toast(err instanceof ImageError ? err.message : '無法使用此圖片', 'error'); }
    });
    if (editing && st.avatar.type === 'image' && !st.previewUrl) {
      const u = (await assetUrls(profile.id, [st.avatar.assetId]).catch(() => new Map())).get(st.avatar.assetId);
      if (u && profile.id === (S.profile && S.profile.id)) { st.previewUrl = u; h.el.querySelector('#pf-preview').innerHTML = preview(); }
      else {
        try { const rec = await db.getAsset(profile.id, st.avatar.assetId); if (rec) { st.previewUrl = URL.createObjectURL(assetToBlob(rec)); h.el.querySelector('#pf-preview').innerHTML = preview(); } } catch (_) { /* keep text */ }
      }
    }
  }
  bind();
  async function save() {
    readInputs();
    const name = st.name.trim();
    if (!name) { toast('請輸入衣櫥名稱', 'error'); h.el.querySelector('#pf-name').focus(); return; }
    const avatar = { ...st.avatar, text: st.avatar.text || '' };
    if (!editing) {
      dirty = false;
      await h.close(true);
      await createProfile({ name, avatar: avatar.type === 'image' ? { ...avatar } : avatar, avatarAsset: st.newAsset });
      return;
    }
    const next = { ...profile, name: name.slice(0, LIMITS.profileName), avatar: normaliseAvatar(avatar, name), updatedAt: nowISO() };
    const newAssets = st.newAsset ? [{ ...st.newAsset, profileId: profile.id }] : [];
    try {
      await db.saveProfile(next, newAssets, st.removeAssetId && st.removeAssetId !== next.avatar.assetId ? [st.removeAssetId] : []);
      dirty = false;
      await h.close(true);
      await refreshProfiles();
      if (S.profile && S.profile.id === profile.id) { clearUrlCache(); render(); }
      toast('已更新衣櫥');
    } catch (e) { toast(storageErrorMessage(e), 'error'); }
  }
}

async function deleteProfileFlow(id) {
  const p = (await db.getProfile(id));
  if (!p) return;
  const st = await db.profileStats(id);
  const reserved = st.styleRules;
  const h = openDialog({
    title: `刪除衣櫥「${p.name}」`, size: 'md', cls: 'kdlg-danger',
    body: `<p>以下資料將從這台裝置<strong>永久刪除</strong>：</p>
      <ul class="del-list"><li><span>衣物</span><strong>${st.garments} 件</strong></li><li><span>圖片（含縮圖、頭像與實拍照片）</span><strong>${st.assets} 張 · ${fmtBytes(st.assetBytes)}</strong></li><li><span>膠囊衣櫥</span><strong>${st.capsules} 個</strong></li><li><span>收藏穿搭</span><strong>${st.outfits} 套</strong></li><li><span>穿著紀錄（含實拍照片）</span><strong>${st.wearLogs} 筆</strong></li><li><span>願望清單</span><strong>${st.wishlist} 筆</strong></li>${reserved ? `<li><span>其他紀錄</span><strong>${reserved} 筆</strong></li>` : ''}</ul>
      <div class="notice">${icon('download')}<div><strong>建議先備份</strong><span class="muted">備份 ZIP 包含此衣櫥的資料與實際圖片，可日後匯入還原。</span></div><button type="button" data-act="backup">匯出備份</button></div>
      <label class="check"><input type="checkbox" id="del-ok"><span>我了解這些資料將永久刪除，且無法復原。</span></label>`,
    footer: `<button type="button" data-act="cancel">取消</button><button type="button" class="danger" data-act="go" id="del-go" disabled>刪除衣櫥</button>`,
    actions: {
      cancel: () => h.close(),
      backup: () => doExport('profile', [id]),
      go: async () => {
        if (!h.el.querySelector('#del-ok').checked) return;
        const ok = await confirmDialog({ title: '最後確認', danger: true, confirmLabel: '永久刪除', message: `<p>確定要刪除「${esc(p.name)}」及其 ${st.garments} 件衣物嗎？</p>` });
        if (!ok) return;
        try {
          await db.deleteProfile(id);
          await h.close(true);
          await refreshProfiles();
          toast(`已刪除「${p.name}」`);
          if (S.profile && S.profile.id === id) {
            const next = S.profiles[0];
            if (next) await switchProfile(next.id);
            else { closeAllDialogs(); S.gen++; resetEngineState(); clearUrlCache(); S.ui = defaultUI(); S.profile = null; S.garments = []; S.capsules = []; S.outfits = []; S.wearLogs = []; S.wishlist = []; S.page = 'home'; render(); }
          }
        } catch (e) { toast(storageErrorMessage(e), 'error'); }
      },
    },
  });
  h.el.querySelector('#del-ok').addEventListener('change', (e) => { h.el.querySelector('#del-go').disabled = !e.target.checked; });
}

/* =========================================================================
   CAPSULES
   ========================================================================= */
function openCapsuleForm(capsule = null) {
  if (!S.profile) return;
  const pid = S.profile.id;
  const h = openDialog({
    title: capsule ? '編輯膠囊衣櫥' : '新增膠囊衣櫥', size: 'sm',
    body: `<p class="muted">膠囊衣櫥只記錄衣物的引用，同一件衣服可以加入多個膠囊，不會複製資料或圖片。</p>
      <div class="field"><label for="cp-name">名稱 <em class="req">必填</em></label><input id="cp-name" maxlength="${LIMITS.capsuleName}" value="${esc(capsule ? capsule.name : '')}" placeholder="例：日常通勤、東京旅行"></div>
      <div class="field"><label for="cp-purpose">用途 <span class="opt">選填</span></label><textarea id="cp-purpose" rows="2" maxlength="${LIMITS.purpose}" placeholder="例：週一至週五上班穿">${esc(capsule ? capsule.purpose : '')}</textarea></div>`,
    footer: `<button type="button" data-act="cancel">取消</button><button type="button" class="primary" data-act="save">${capsule ? '儲存' : '建立並選擇衣物'}</button>`,
    actions: {
      cancel: () => h.close(),
      save: async () => {
        const name = h.el.querySelector('#cp-name').value.trim();
        if (!name) { toast('請輸入膠囊名稱', 'error'); return; }
        const purpose = h.el.querySelector('#cp-purpose').value;
        const base = capsule ? { ...capsule, name, purpose, updatedAt: nowISO() } : newCapsule({ profileId: pid, name, purpose });
        const tmp = newCapsule({ profileId: pid, name, purpose });
        base.name = tmp.name; base.purpose = tmp.purpose;
        try {
          const saved = await db.saveCapsule(pid, base);
          await h.close(true);
          await reloadProfileData();
          if (!capsule) { S.ui.capsuleId = saved.id; S.page = 'wardrobe'; }
          render();
          toast(capsule ? '已更新膠囊' : `已建立「${saved.name}」`);
          if (!capsule) openCapsulePicker(saved.id);
        } catch (e) { toast(storageErrorMessage(e), 'error'); }
      },
    },
  });
  setTimeout(() => h.el.querySelector('#cp-name').focus(), 50);
}

function openCapsulePicker(capId) {
  const cap = S.capsules.find((c) => c.id === capId);
  if (!cap || !S.profile) return;
  const pid = S.profile.id;
  const gen = S.gen;
  const sel = new Set(cap.garmentIds);
  const hidden = hiddenSet();
  const pool = S.garments.filter((g) => !hidden.has(g.category));
  const keptHidden = cap.garmentIds.filter((id) => S.garments.some((g) => g.id === id && hidden.has(g.category)));
  const st = { q: '', cat: 'all' };
  const list = () => pool.filter((g) => (st.cat === 'all' || g.category === st.cat) && (!st.q || [displayName(g), g.brand, catLabel(g.category), subLabel(g.category, g.subcategory)].join(' ').toLowerCase().includes(st.q.toLowerCase())))
    .sort((a, b) => groupCompare(a, b) || b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
  const grid = () => {
    const l = list();
    return l.length ? l.map((g) => { const on = sel.has(g.id); return `<button type="button" class="item pick ${on ? 'selection' : ''}" aria-pressed="${on}" data-act="toggle" data-id="${esc(g.id)}"><div class="item-img"><img data-asset="${esc(g.thumbAssetId)}" alt=""><span class="pick-mark">${on ? icon('check') : ''}</span></div><div class="info"><h3>${esc(displayName(g))}</h3><div class="muted">${esc(subLabel(g.category, g.subcategory) || catLabel(g.category))}</div></div></button>`; }).join('')
      : `<p class="empty span-all">${pool.length ? '沒有符合的衣物' : '衣櫥中尚無衣物，請先新增衣物。'}</p>`;
  };
  const counter = () => `已選 ${sel.size} 件${keptHidden.length ? `（含 ${keptHidden.length} 件隱藏類別，將保留）` : ''}`;
  const h = openDialog({
    title: `選擇衣物 · ${cap.name}`, size: 'lg', cls: 'kdlg-picker',
    body: `<input class="search" id="pk-q" type="search" placeholder="搜尋衣物" aria-label="搜尋衣物">
      ${chipsHtml([['all', '全部'], ...visibleCategories().map((c) => [c.key, c.label])], 'all', 'pcat')}
      <div class="tiles four" id="pk-grid">${grid()}</div>`,
    footer: `<span class="foot-note muted" id="pk-count">${counter()}</span><button type="button" data-act="cancel">取消</button><button type="button" class="primary" data-act="save">儲存</button>`,
    actions: {
      cancel: () => h.close(),
      toggle: (t) => {
        const id = t.dataset.id;
        if (sel.has(id)) sel.delete(id); else sel.add(id);
        const on = sel.has(id);
        t.classList.toggle('selection', on); t.setAttribute('aria-pressed', on);
        t.querySelector('.pick-mark').innerHTML = on ? icon('check') : '';
        h.el.querySelector('#pk-count').textContent = counter();
      },
      pcat: (t) => { st.cat = t.dataset.v; h.el.querySelectorAll('[data-act="pcat"]').forEach((b) => { const on = b.dataset.v === st.cat; b.classList.toggle('active', on); b.setAttribute('aria-pressed', on); }); refresh(); },
      save: async () => {
        if (gen !== S.gen) { h.close(true); return; }
        const ordered = [...cap.garmentIds.filter((id) => sel.has(id)), ...[...sel].filter((id) => !cap.garmentIds.includes(id))];
        try {
          await db.saveCapsule(pid, { ...cap, garmentIds: ordered, updatedAt: nowISO() });
          await h.close(true);
          toast(`「${cap.name}」現有 ${ordered.length} 件衣物`);
          emit('data');
        } catch (e) { toast(storageErrorMessage(e), 'error'); }
      },
    },
  });
  const refresh = () => { const g = h.el.querySelector('#pk-grid'); g.innerHTML = grid(); hydrateImages(g); };
  h.el.querySelector('#pk-q').addEventListener('input', debounce((e) => { st.q = e.target.value.trim(); refresh(); }, 120));
  hydrateImages(h.el);
}

async function deleteCapsuleFlow(id) {
  const cap = S.capsules.find((c) => c.id === id);
  if (!cap || !S.profile) return;
  const ok = await confirmDialog({
    title: `刪除膠囊「${cap.name}」？`, danger: true, confirmLabel: '刪除膠囊',
    message: `<p>只會刪除這個膠囊衣櫥的分組（${cap.garmentIds.length} 件衣物的引用）。</p><p><strong>衣物本身與圖片不會被刪除</strong>，仍保留在「全部衣物」中。</p>`,
  });
  if (!ok) return;
  try {
    await db.deleteCapsule(S.profile.id, id);
    if (S.ui.capsuleId === id) S.ui.capsuleId = 'all';
    toast('已刪除膠囊，衣物保留');
    emit('data');
  } catch (e) { toast(storageErrorMessage(e), 'error'); }
}

function openCapsuleManager() {
  const rows = () => S.capsules.length ? S.capsules.map((c) => `<div class="listrow row"><div class="min0"><strong>${esc(c.name)}</strong><div class="muted">${c.garmentIds.length} 件衣物${c.purpose ? ` · ${esc(c.purpose.slice(0, 40))}` : ''}</div></div><div class="btns nowrap"><button type="button" data-act="view" data-id="${esc(c.id)}">查看</button><button type="button" class="icon-btn" data-act="edit" data-id="${esc(c.id)}" aria-label="編輯">${icon('edit')}</button><button type="button" class="icon-btn" data-act="del" data-id="${esc(c.id)}" aria-label="刪除">${icon('trash')}</button></div></div>`).join('') : '<p class="muted">尚未建立膠囊衣櫥。</p>';
  const h = openDialog({
    title: '管理膠囊衣櫥', size: 'md', body: `<div id="cm-rows">${rows()}</div><p class="note">刪除膠囊不會刪除任何衣物。有效穿搭數量將於 Phase 4 計算。</p>`,
    footer: `<button type="button" class="primary" data-act="new">${icon('plus')}新增膠囊</button>`,
    actions: {
      view: async (t) => { await h.close(true); S.ui.capsuleId = t.dataset.id; S.page = 'wardrobe'; render(); },
      edit: async (t) => { await h.close(true); openCapsuleForm(S.capsules.find((c) => c.id === t.dataset.id)); },
      del: async (t) => { await h.close(true); deleteCapsuleFlow(t.dataset.id); },
      new: async () => { await h.close(true); openCapsuleForm(); },
    },
  });
}

/* =========================================================================
   SETTINGS & BACKUP
   ========================================================================= */
async function openSettings() {
  const p = S.profile;
  const est = await db.storageEstimate();
  const persisted = await db.isPersisted();
  const catRows = () => {
    if (!p) return '';
    const hidden = new Set(S.profile.settings.hiddenCategories);
    return CATEGORIES.map((c) => {
      const n = S.garments.filter((g) => g.category === c.key).length;
      const on = !hidden.has(c.key);
      return `<div class="catvis"><span>${esc(c.label)}<small class="muted"> · ${n} 件${c.outfit ? '' : ' · 預設不參與穿搭分析'}</small></span><button type="button" class="switch ${on ? 'on' : ''}" role="switch" aria-checked="${on}" data-act="catvis" data-v="${c.key}" aria-label="${on ? '隱藏' : '顯示'}${esc(c.label)}">${on ? icon('eye') + '顯示' : icon('eyeoff') + '隱藏'}</button></div>`;
    }).join('');
  };
  const h = openDialog({
    title: '設定與備份', size: 'md', cls: 'kdlg-settings',
    body: `
    ${p ? `<section class="sset"><span class="eyebrow">Wardrobe</span><h3>目前衣櫥</h3><div class="row"><div class="row-l">${avatarHtml(p, p.avatar.type === 'image' ? cachedUrl(p.avatar.assetId) : null)}<strong>${esc(p.name)}</strong>${p.isTest ? '<span class="pill">測試</span>' : ''}</div><button type="button" data-act="editprofile">${icon('edit')}編輯</button></div></section>
    <section class="sset"><span class="eyebrow">Categories</span><h3>衣物類別顯示</h3><p class="muted">只影響「${esc(p.name)}」的畫面顯示。隱藏不會刪除任何資料，備份仍包含全部衣物。</p><div id="catvis">${catRows()}</div></section>` : ''}
    <section class="sset"><span class="eyebrow">Backup</span><h3>資料備份與還原</h3>
      ${p ? `<p class="muted">「${esc(p.name)}」上次匯出備份：${p.lastBackupAt ? esc(fmtDate(p.lastBackupAt, true)) : '從未'}</p>` : ''}
      <div class="btns">${p ? `<button type="button" data-act="exp1">${icon('download')}匯出此衣櫥</button>` : ''}<button type="button" data-act="expall" ${S.profiles.length ? '' : 'disabled'}>${icon('download')}匯出全部衣櫥</button><button type="button" data-act="imp">${icon('upload')}匯入備份</button></div>
      <input type="file" id="imp-file" accept=".zip,application/zip,application/x-zip-compressed" hidden>
      <p class="note">備份為 ZIP，包含 JSON 資料與實際圖片。瀏覽器資料可能因清除網站資料、儲存空間不足或長期未使用而被刪除，KASANE. 無法保證資料永久保存，請定期備份並把檔案存到「檔案」App、雲端硬碟或電腦。Safari 與主畫面 App 的資料可能不互通。</p></section>
    ${p ? (() => { const n = registry.fns.outfitsNeedingRepair ? registry.fns.outfitsNeedingRepair().length : 0; return `<section class="sset"><span class="eyebrow">Data check</span><h3>穿搭資料檢查</h3><p class="muted">${n ? `「${esc(p.name)}」有 ${n} 套穿搭的單品類別與位置不符。修復只移除不符合的位置並保留紀錄，不刪除任何穿搭、衣物、圖片或穿著紀錄。` : `「${esc(p.name)}」的穿搭與衣物類別一致。`}</p>${n ? '<button type="button" data-act="repair">修復穿搭資料</button>' : ''}</section>`; })() : ''}
    <section class="sset"><span class="eyebrow">Storage</span><h3>儲存空間</h3>
      <p class="muted">${est && est.usage !== undefined ? `已使用約 ${fmtBytes(est.usage)}${est.quota ? `／可用上限約 ${fmtBytes(est.quota)}` : ''}` : '此瀏覽器未提供儲存空間資訊'} · ${persisted ? '已啟用持久保存' : '未啟用持久保存'}</p>
      ${persisted ? '' : '<button type="button" data-act="persist">要求持久保存</button>'}</section>
    ${aiSettingsHtml()}
    <section class="sset"><span class="eyebrow">Test mode</span><h3>測試模式</h3><p class="muted">建立一個獨立、標示為「測試」的衣櫥，內含 v0.4 佔位插畫的示範衣物。示範資料不會混入正式衣櫥，可隨時刪除整個測試衣櫥。</p><button type="button" data-act="demo">建立測試衣櫥</button></section>
    <section class="sset"><span class="eyebrow">About</span><h3>關於</h3><p class="muted">KASANE. ${esc(APP_LABEL)}（${esc(APP_VERSION)}）· 資料庫 ${esc(db.DB_NAME)} v${db.DB_VERSION}</p><p class="muted">開源元件：fflate 0.8.2（MIT License, © 2023 Arjun Barrett）— 用於本機 ZIP 壓縮與解壓縮，已內建於 App，不從網路載入。ONNX Runtime Web 1.20.1（MIT）、U²-Netp 與 MobileNetV2 模型（Apache-2.0）— 只在你同意後下載，於本機執行。天氣資料：Open-Meteo（CC BY 4.0）。完整清單見 docs/THIRD_PARTY_LICENSES.md。</p></section>`,
    actions: {
      editprofile: async () => { await h.close(true); openProfileForm(S.profile); },
      repair: async () => { await h.close(true); registry.fns.runRepair(); },
      catvis: async (t) => {
        const key = t.dataset.v;
        const hidden = new Set(S.profile.settings.hiddenCategories);
        if (hidden.has(key)) hidden.delete(key); else hidden.add(key);
        if (hidden.size >= CATEGORIES.length) { toast('至少需要顯示一個類別'); return; }
        const next = { ...S.profile, settings: { ...S.profile.settings, hiddenCategories: CATEGORIES.map((c) => c.key).filter((k) => hidden.has(k)) }, updatedAt: nowISO() };
        try {
          await db.saveProfile(next);
          S.profile = next;
          await refreshProfiles();
          if (S.ui.cat !== 'all' && hidden.has(S.ui.cat)) S.ui.cat = 'all';
          h.el.querySelector('#catvis').innerHTML = catRows();
          render();
          toast(hidden.has(key) ? `已隱藏「${catLabel(key)}」，資料未刪除` : `已顯示「${catLabel(key)}」`);
        } catch (e) { toast(storageErrorMessage(e), 'error'); }
      },
      exp1: () => doExport('profile'),
      expall: () => doExport('all'),
      imp: () => { const f = h.el.querySelector('#imp-file'); f.value = ''; f.click(); },
      persist: async () => { const ok = await db.requestPersistence(); toast(ok ? '已啟用持久保存' : '瀏覽器未同意持久保存，請定期備份', ok ? 'info' : 'error'); },
      demo: async (t) => {
        t.disabled = true;
        try {
          const prof = await createTestProfile((i, n) => { t.textContent = `建立中 ${i}/${n}…`; });
          await h.close(true);
          await refreshProfiles();
          await switchProfile(prof.id);
          toast('已建立測試衣櫥（示範資料）');
        } catch (e) { t.disabled = false; t.textContent = '建立測試衣櫥'; toast(e.message || storageErrorMessage(e), 'error'); }
      },
      ...aiSettingsActions,
    },
  });
  bindAiSettings(h.el);
  h.el.querySelector('#imp-file').addEventListener('change', (e) => { const f = e.target.files && e.target.files[0]; if (f) startImport(f); });
}

async function doExport(scope, ids = null) {
  const profileIds = ids || (scope === 'all' ? S.profiles.map((p) => p.id) : (S.profile ? [S.profile.id] : []));
  if (!profileIds.length) { toast('沒有可匯出的衣櫥'); return; }
  toast('正在建立備份…', 'info', 8000);
  try {
    const { blob, filename, summary, exportedAt } = await exportProfiles(profileIds, scope);
    const file = typeof File !== 'undefined' ? new File([blob], filename, { type: 'application/zip' }) : null;
    const canShare = !!(file && navigator.canShare && navigator.canShare({ files: [file] }));
    const garments = summary.profiles.reduce((n, p) => n + p.garments, 0);
    const images = summary.profiles.reduce((n, p) => n + p.assets, 0);
    const outfitsN = summary.profiles.reduce((n, p) => n + (p.outfits || 0), 0);
    const logsN = summary.profiles.reduce((n, p) => n + (p.wearLogs || 0), 0);
    const mark = async () => { await markBackedUp(profileIds, exportedAt).catch(() => {}); await refreshProfiles(); if (S.page === 'home') render(); };
    const h = openDialog({
      title: '備份已建立', size: 'sm',
      body: `<p><strong>${esc(filename)}</strong></p><ul class="del-list"><li><span>衣櫥</span><strong>${summary.profiles.length} 個</strong></li><li><span>衣物</span><strong>${garments} 件</strong></li><li><span>穿搭／穿著紀錄</span><strong>${outfitsN} 套／${logsN} 筆</strong></li><li><span>圖片（含實拍照片）</span><strong>${images} 張</strong></li><li><span>檔案大小</span><strong>${fmtBytes(blob.size)}</strong></li></ul><p class="note">請將檔案保存到安全的位置。iPhone 可選擇「儲存到檔案」。</p>`,
      footer: `${canShare ? `<button type="button" data-act="share">${icon('upload')}分享／儲存到檔案</button>` : ''}<button type="button" class="primary" data-act="dl">${icon('download')}下載 ZIP</button>`,
      actions: {
        dl: async () => { downloadBlob(blob, filename); await mark(); toast('已開始下載備份'); h.close(true); },
        share: async () => {
          try { await navigator.share({ files: [file], title: 'KASANE. 備份' }); await mark(); h.close(true); }
          catch (e) { if (e && e.name !== 'AbortError') toast('分享失敗，請改用下載', 'error'); }
        },
      },
    });
  } catch (e) {
    console.error(e);
    toast(e instanceof BackupError ? e.message : `備份失敗：${storageErrorMessage(e)}`, 'error');
  }
}

/**
 * Pre-overwrite safety backup. Resolves 'saved' (backup built, verified restorable, user saved it
 * and confirmed), 'skip' (user explicitly chose to overwrite without a backup after a failure) or
 * 'cancel'. Never reports success on its own: a download cannot be observed by a web page, so the
 * user must confirm that the file exists before overwriting can continue.
 */
async function preOverwriteBackup(ids, names) {
  let built;
  toast('正在建立覆蓋前備份…', 'info', 8000);
  try {
    built = await exportProfiles(ids, ids.length > 1 ? 'all' : 'profile');
    if (!built.blob || !built.blob.size) throw new Error('備份檔為空');
    // Verify the safety backup is actually restorable before relying on it.
    await readBackup(new File([built.blob], built.filename, { type: 'application/zip' }));
  } catch (e) {
    console.error(e);
    const reason = e instanceof BackupError ? `${e.message}${e.details && e.details.length ? `（${e.details[0]}）` : ''}` : (e && e.message) || '未知錯誤';
    return new Promise((resolve) => {
      let decided = false;
      const h = openDialog({
        title: '無法建立覆蓋前備份', size: 'sm', cls: 'kdlg-danger kdlg-snapfail',
        body: `<p>覆蓋前的安全備份沒有成功建立，覆蓋已暫停，現有資料未變更。</p><p class="muted">原因：${esc(reason)}</p><p class="note">建議先取消，確認儲存空間後再試一次。</p>`,
        footer: '<button type="button" class="danger-outline" data-act="skip">不備份並繼續…</button><button type="button" class="primary" data-act="cancel">取消覆蓋</button>',
        actions: {
          cancel: () => { decided = true; resolve('cancel'); h.close(true); },
          skip: async () => {
            const ok = await confirmDialog({ title: '確定不備份就覆蓋？', danger: true, confirmLabel: '不備份，直接覆蓋', message: `<p>「${names.map(esc).join('、')}」的現有資料將被取代，且<strong>沒有任何備份可以復原</strong>。</p>` });
            if (!ok) return;
            decided = true; resolve('skip'); h.close(true);
          },
        },
        onClosed: () => { if (!decided) resolve('cancel'); },
      });
    });
  }
  const file = typeof File !== 'undefined' ? new File([built.blob], built.filename.replace('KASANE-backup', 'KASANE-before-import'), { type: 'application/zip' }) : null;
  const canShare = !!(file && navigator.canShare && navigator.canShare({ files: [file] }));
  return new Promise((resolve) => {
    let decided = false;
    let attempted = false;
    const update = () => {
      const ok = attempted && h.el.querySelector('#snap-ok').checked;
      h.el.querySelector('[data-act=go]').disabled = !ok;
    };
    const status = (msg, kind = '') => { const el = h.el.querySelector('#snap-status'); el.textContent = msg; el.dataset.kind = kind; };
    const h = openDialog({
      title: '先保存覆蓋前備份', size: 'sm', cls: 'kdlg-snapshot',
      body: `<p>已建立並驗證「${names.map(esc).join('、')}」目前資料的備份：</p>
        <ul class="del-list"><li><span>檔案</span><strong class="ell-s">${esc(file.name)}</strong></li><li><span>大小</span><strong>${fmtBytes(built.blob.size)}</strong></li><li><span>驗證</span><strong>可完整讀取並還原</strong></li></ul>
        <div class="btns">${canShare ? `<button type="button" data-act="share">${icon('upload')}分享／儲存到檔案</button>` : ''}<button type="button" data-act="dl">${icon('download')}下載 ZIP</button></div>
        <p class="hint snap-status" id="snap-status" role="status">尚未保存。請先下載或分享備份檔。</p>
        <label class="check"><input type="checkbox" id="snap-ok"><span>我已確認備份檔已保存到安全位置（例如在「下載項目」或「檔案」App 中看得到）。</span></label>
        <p class="note">網頁無法得知檔案是否真的存到你的裝置，因此需要你自行確認後才能繼續覆蓋。</p>`,
      footer: '<button type="button" data-act="cancel">取消覆蓋</button><button type="button" class="danger" data-act="go" disabled>繼續覆蓋</button>',
      actions: {
        dl: () => {
          try { downloadBlob(file, file.name); attempted = true; status(`已送出下載：${file.name}。請確認檔案已出現在下載項目後勾選下方確認。`); }
          catch (e) { status(`下載失敗：${e.message || '未知錯誤'}。請改用其他方式保存。`, 'error'); }
          update();
        },
        share: async () => {
          try { await navigator.share({ files: [file], title: 'KASANE. 覆蓋前備份' }); attempted = true; status('已透過分享完成保存。請確認檔案位置後勾選下方確認。'); }
          catch (e) {
            if (e && e.name === 'AbortError') status('已取消分享，備份尚未保存。', 'error');
            else status(`分享失敗：${(e && e.message) || '未知錯誤'}。請改用「下載 ZIP」。`, 'error');
          }
          update();
        },
        cancel: () => { decided = true; resolve('cancel'); h.close(true); },
        go: async () => {
          if (!attempted || !h.el.querySelector('#snap-ok').checked) return;
          await markBackedUp(ids, built.exportedAt).catch(() => {});
          decided = true; resolve('saved'); h.close(true);
        },
      },
      onClosed: () => { if (!decided) resolve('cancel'); },
    });
    h.el.querySelector('#snap-ok').addEventListener('change', update);
  });
}

async function startImport(file) {
  toast('正在檢查備份檔…', 'info', 8000);
  let bundle;
  try {
    bundle = await readBackup(file);
  } catch (e) {
    const details = e instanceof BackupError && e.details && e.details.length ? `<ul class="err-list">${e.details.slice(0, 12).map((x) => `<li>${esc(x)}</li>`).join('')}${e.details.length > 12 ? `<li>…另有 ${e.details.length - 12} 項</li>` : ''}</ul>` : '';
    openDialog({ title: '無法匯入此備份', size: 'sm', cls: 'kdlg-danger kdlg-importerr', body: `<p>${esc(e instanceof BackupError ? e.message : '讀取備份時發生錯誤。')}</p>${details}<p class="note">現有資料沒有任何變更。</p>` });
    return;
  }
  const rows = await previewImport(bundle);
  const selected = new Set(rows.map((r) => r.id));
  const limited = !bundle.verification.sha256;
  let mode = 'merge';
  let snap = true;
  let ack = false;
  const anyExisting = () => rows.some((r) => r.existsLocally && selected.has(r.id));
  const verifyBox = () => limited
    ? `<div class="verify-box limited" role="alert">${icon('alert')}<div><strong>僅完成部分驗證</strong><span>${esc(bundle.warnings[0])}</span>
        <label class="check"><input type="checkbox" id="imp-ack" ${ack ? 'checked' : ''}><span>我了解此備份未經 SHA-256 檢查碼驗證，仍要匯入。</span></label></div></div>`
    : `<div class="verify-box ok">${icon('check')}<div><strong>完整性檢查已通過</strong><span>結構、數量、ID、衣物／穿搭／穿著紀錄引用、SHA-256 檢查碼與 ${bundle.verification.images} 張圖片解碼皆已驗證。</span></div></div>`;
  const body = () => `
    <p class="muted">備份建立於 ${esc(fmtDate(bundle.manifest.exportedAt, true))} · 格式 v${esc(bundle.manifest.formatVersion)} · App ${esc(bundle.manifest.appVersion || '—')}</p>
    ${verifyBox()}
    <div class="imp-list">${rows.map((r) => `<label class="imp-row"><input type="checkbox" data-pid="${esc(r.id)}" ${selected.has(r.id) ? 'checked' : ''}><span class="grow"><strong>${esc(r.name)}</strong> ${r.isTest ? '<span class="pill">測試</span>' : ''}<br><span class="muted">${r.garments} 件衣物 · ${r.capsules} 個膠囊 · ${r.outfits} 套穿搭 · ${r.wearLogs} 筆穿著紀錄 · ${r.wishlist || 0} 個願望清單 · ${r.images} 張圖片 · ${fmtBytes(r.bytes)}</span>${r.existsLocally ? `<br><span class="conflict">本機已有相同衣櫥${r.localName && r.localName !== r.name ? `（目前名稱：${esc(r.localName)}）` : ''}</span>` : ''}</span></label>`).join('')}</div>
    <div class="field"><label>匯入方式</label>
      <label class="radio"><input type="radio" name="imode" value="merge" ${mode === 'merge' ? 'checked' : ''}><span><strong>合併</strong><small>新增備份中的資料；相同項目保留較新的版本，不刪除任何現有資料。</small></span></label>
      <label class="radio"><input type="radio" name="imode" value="new" ${mode === 'new' ? 'checked' : ''}><span><strong>另存為新衣櫥</strong><small>以全新 ID 建立衣櫥，與現有資料完全分開。</small></span></label>
      <label class="radio"><input type="radio" name="imode" value="replace" ${mode === 'replace' ? 'checked' : ''}><span><strong>覆蓋</strong><small>以備份內容取代本機相同衣櫥的全部資料；不在備份中的衣櫥不受影響。</small></span></label>
    </div>
    ${mode === 'replace' && anyExisting() ? `<label class="check"><input type="checkbox" id="imp-snap" ${snap ? 'checked' : ''}><span>覆蓋前先建立並保存目前資料的備份（建議）</span></label>` : ''}
    ${bundle.warnings.slice(limited ? 1 : 0).length ? `<ul class="warn-list">${bundle.warnings.slice(limited ? 1 : 0).map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}
    <p class="note">若與其他衣櫥的 ID 相同，會自動改用新 ID，不會覆蓋其他衣櫥。匯入在單一交易中完成；任何步驟失敗都會整批取消，現有資料不受影響。</p>`;
  const h = openDialog({
    title: '匯入備份', size: 'md', cls: 'kdlg-import', body: body(),
    footer: '<button type="button" data-act="cancel">取消</button><button type="button" class="primary" data-act="go">開始匯入</button>',
    actions: {
      cancel: () => h.close(),
      go: async (t) => {
        if (!selected.size) { toast('請至少選擇一個衣櫥', 'error'); return; }
        if (limited && !ack) { toast('請先確認驗證限制', 'error'); const el = h.el.querySelector('#imp-ack'); if (el) el.focus(); return; }
        if (mode === 'replace' && anyExisting()) {
          const target = rows.filter((r) => r.existsLocally && selected.has(r.id));
          const names = target.map((r) => r.localName || r.name);
          const ok = await confirmDialog({ title: '確定覆蓋？', danger: true, confirmLabel: '覆蓋', message: `<p>以下衣櫥的現有資料將被備份內容取代：</p><p><strong>${names.map(esc).join('、')}</strong></p>${snap ? '<p class="muted">下一步會先建立覆蓋前備份，保存並確認後才會覆蓋。</p>' : '<p class="muted">你選擇不建立覆蓋前備份。</p>'}` });
          if (!ok) return;
          if (snap) {
            const res = await preOverwriteBackup(target.map((r) => r.id), names);
            if (res === 'cancel') { toast('已取消覆蓋，現有資料未變更'); return; }
          }
        }
        t.disabled = true; t.textContent = '匯入中…'; h.setBusy(true);
        try {
          const rep = await applyImport(bundle, mode, selected);
          h.setBusy(false); await h.close(true);
          const curId = S.profile ? S.profile.id : null;
          await refreshProfiles();
          if (!curId || !S.profiles.some((p) => p.id === curId)) { if (S.profiles[0]) await switchProfile(S.profiles[0].id); }
          else { clearUrlCache(); S.gen++; resetEngineState(); await reloadProfileData(); render(); }
          openDialog({ title: '匯入完成', size: 'sm', cls: 'kdlg-importdone', body: `<ul class="del-list"><li><span>衣櫥</span><strong>${rep.profiles} 個</strong></li><li><span>寫入衣物</span><strong>${rep.garments} 件</strong></li><li><span>寫入膠囊</span><strong>${rep.capsules} 個</strong></li><li><span>寫入穿搭</span><strong>${rep.outfits} 套</strong></li><li><span>寫入穿著紀錄</span><strong>${rep.wearLogs} 筆</strong></li><li><span>寫入願望清單</span><strong>${rep.wishlist || 0} 筆</strong></li>${rep.dedupedOutfits ? `<li><span>與本機相同而略過的穿搭</span><strong>${rep.dedupedOutfits} 套</strong></li>` : ''}${rep.repairedOutfits ? `<li><span>類別不一致而標示需要調整的穿搭</span><strong>${rep.repairedOutfits} 套</strong></li>` : ''}<li><span>寫入圖片</span><strong>${rep.images} 張</strong></li>${rep.skippedOlder ? `<li><span>保留本機較新資料</span><strong>${rep.skippedOlder} 筆</strong></li>` : ''}${rep.remapped ? `<li><span>重新產生 ID（避免覆蓋其他衣櫥）</span><strong>${rep.remapped} 筆</strong></li>` : ''}</ul>${limited ? '<p class="note">此次匯入未經 SHA-256 檢查碼驗證。</p>' : ''}${mode === 'new' ? '<p class="note">已另存為新衣櫥，可從右上角切換。</p>' : ''}` });
        } catch (e) {
          console.error(e);
          h.setBusy(false); t.disabled = false; t.textContent = '開始匯入';
          toast(`匯入失敗，現有資料未變更。${e instanceof BackupError ? e.message : storageErrorMessage(e)}`, 'error');
        }
      },
    },
  });
  h.el.addEventListener('change', (e) => {
    if (e.target.name === 'imode') { mode = e.target.value; h.body.innerHTML = body(); return; }
    if (e.target.id === 'imp-snap') { snap = e.target.checked; return; }
    if (e.target.id === 'imp-ack') { ack = e.target.checked; return; }
    if (e.target.dataset && e.target.dataset.pid) { if (e.target.checked) selected.add(e.target.dataset.pid); else selected.delete(e.target.dataset.pid); h.body.innerHTML = body(); }
  });
}

/* =========================================================================
   SERVICE WORKER (scope & cache isolated to this app folder)
   ========================================================================= */
function showBanner(text, label, fn) {
  const el = document.getElementById('banner');
  el.innerHTML = `<span>${esc(text)}</span><button type="button">${esc(label)}</button>`;
  el.hidden = false;
  el.querySelector('button').onclick = fn;
}
function registerSW() {
  if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;
  // Only reload after the user explicitly accepted an update. A first install also fires
  // controllerchange (clients.claim) and must NOT reload — it would discard unsaved input.
  let updateRequested = false;
  navigator.serviceWorker.register('./service-worker.js', { scope: './' }).then((reg) => {
    const promptUpdate = (w) => showBanner('KASANE. 有新版本可用（衣櫥資料會保留）', '更新', () => {
      if (document.querySelector('dialog.kdlg[open]')) { toast('請先完成或關閉目前的視窗再更新'); return; }
      updateRequested = true;
      w.postMessage({ type: 'SKIP_WAITING' });
    });
    if (reg.waiting && navigator.serviceWorker.controller) promptUpdate(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      if (!w) return;
      w.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) promptUpdate(w); });
    });
  }).catch((e) => console.warn('SW registration failed', e));
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!updateRequested || reloading) return;
    reloading = true;
    location.reload();
  });
}

window.addEventListener('unhandledrejection', (e) => { console.error(e.reason); });

// Test hook (read-only info for automated QA; no data mutation helpers are exposed)
window.__KASANE__ = { state: S, version: APP_VERSION };

init();
