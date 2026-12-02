// KASANE. Phase 5 — Home: weather card + today's outfit (Phase 4 engine + weather layer).
// Nothing is recorded automatically: a WearLog is created only from the wear-log form the user saves.
import * as db from './db.js';
import { S, registry, emit, garmentMap, hydrateImages, refreshProfiles } from './state.js';
import { esc, toast, uid, nowISO, storageErrorMessage } from './util.js';
import { OCCASIONS, normaliseOutfit, normaliseWeatherSetting, outfitSignature, emptySlots, displayName, localDateStr } from './models.js';
import { openDialog, confirmDialog, icon, section, chipsHtml, colorDot } from './ui.js';
import { engineInput, useJob, progressHtml, STYLES, RULE_VERSION } from './insights.js';
import { collageHtml } from './outfits.js';
import { getWeather, cached, searchCity, assess, onWeatherCleared } from './weather/weather.js';
import { TAIWAN_CITIES, toTW } from './zhtw.js';
import { conditionsFromWeather, applyWeather } from './weather/today.js';

const T = () => S.ui.today || (S.ui.today = { style: '', occasion: '', scope: 'all', seen: [], picks: null, manual: null });
const wx = { pid: null, key: null, res: null, loading: false, checkedAt: 0, day: null, epoch: 0 };
const shown = new Map(); // sig -> item for actions
const RECHECK_MS = 60 * 1000; // re-evaluate (cache first, no polling) at most once a minute while Home is shown

function location() { const w = S.profile.settings && S.profile.settings.weather; return w && w.location ? w.location : null; }
function locKey(l) { return l ? `${l.latitude},${l.longitude}` : null; }

/**
 * Load weather for the active profile (cache first). Called when Home renders: on entering Home, when the app
 * returns from the background, and when the date changes. Resolves with getWeather()'s result.
 */
function ensureWeather(force = false) {
  const loc = location(); const pid = S.profile.id; const key = locKey(loc); const gen = S.gen; const ep = wx.epoch;
  if (!loc) return Promise.resolve(null);
  const now = Date.now(); const day = localDateStr();
  if (!force && wx.pid === pid && wx.key === key && (wx.loading || (wx.res && now - wx.checkedAt < RECHECK_MS && wx.day === day))) return Promise.resolve(null);
  if (wx.pid !== pid || wx.key !== key) { const c = cached(loc); wx.res = c ? { data: c, error: null, fromCache: true } : null; }
  wx.pid = pid; wx.key = key; wx.loading = true;
  return getWeather(loc, { force }).then((r) => {
    if (ep !== wx.epoch || gen !== S.gen || !S.profile || S.profile.id !== pid || locKey(location()) !== key) return null; // cleared / profile or location changed meanwhile
    wx.res = r; wx.loading = false; wx.checkedAt = Date.now(); wx.day = localDateStr();
    if (S.page === 'home') emit('render');
    return r;
  });
}

/** Weather usable for today's recommendations, or null. Old (not today's) data is never used as today's weather. */
function weatherNow() {
  const t = T();
  if (t.manual) return t.manual.date === localDateStr() ? { kind: 'manual', w: { tmax: t.manual.tmax, tmin: t.manual.tmin, precipProb: t.manual.rain ? 80 : 0, rainCode: false } } : null;
  if (wx.res && wx.res.data && wx.pid === S.profile.id && wx.key === locKey(location())) {
    const a = assess(wx.res.data, Date.now());
    if (a.notToday) return null;
    return { kind: 'api', w: wx.res.data, stale: a.stale, error: wx.res.error };
  }
  return null;
}

const hhmm = (ms) => { const d = new Date(ms); return `${String(d.getMonth() + 1)}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const md = (iso) => { const m = /^\d{4}-(\d{2})-(\d{2})$/.exec(iso || ''); return m ? `${Number(m[1])}/${Number(m[2])}` : iso; };
function weatherCard() {
  const loc = location(); const t = T();
  if (loc && !t.manual) ensureWeather();
  const btns = `<div class="btns">${loc ? '<button type="button" data-a="wxrefresh">重新整理</button>' : ''}<button type="button" data-a="wxcity">${loc ? '更換城市' : '選擇城市'}</button>${!loc ? '<button type="button" data-a="wxgeo">使用目前位置（選填）</button>' : ''}<button type="button" data-a="wxmanual">${t.manual ? '調整手動天氣' : '手動設定'}</button>${t.manual && loc ? '<button type="button" class="smalllink" data-a="wxapi">改用天氣服務</button>' : ''}</div>`;
  if (t.manual) {
    const m = t.manual;
    if (m.date !== localDateStr()) return `<div class="panel wxcard"><div class="row"><span class="eyebrow">Weather · 手動</span><span class="pill pill-warn">需要重新確認</span></div><p>這是 ${esc(md(m.date))} 手動設定的天氣（${m.tmin}–${m.tmax}°C${m.rain ? '、可能下雨' : ''}），不一定符合今天。</p><p class="muted">請確認今天的氣溫後再推薦穿搭。</p><div class="btns"><button type="button" class="primary" data-a="wxmanualkeep">今天沿用</button><button type="button" data-a="wxmanual">調整</button>${loc ? '<button type="button" data-a="wxapi">改用天氣服務</button>' : ''}</div></div>`;
    return `<div class="panel wxcard"><span class="eyebrow">Weather · 手動</span><div class="wx-main"><span class="bigtext">${m.tmin}–${m.tmax}<small class="unit">°C</small></span><span>${m.rain ? '可能下雨' : '不下雨'}</span></div><p class="muted">手動設定（不是天氣服務的資料），只適用於 ${esc(md(m.date))}。</p>${btns}</div>`;
  }
  const res = wx.res && wx.pid === S.profile.id && wx.key === locKey(loc) ? wx.res : null;
  if (!res || !res.data) {
    if (loc && wx.loading) return `<div class="panel wxcard" role="status"><span class="eyebrow">Weather</span><p class="muted">正在取得 ${esc(toTW(loc.name))} 的天氣…</p>${btns}</div>`;
    if (loc && res && res.error) return `<div class="panel wxcard"><span class="eyebrow">Weather</span><p><strong>無法取得天氣</strong>：${esc(res.error)}</p><p class="muted">沒有可用的天氣資料。可以稍後重試，或手動設定今日氣溫；衣櫥其他功能不受影響。</p>${btns}</div>`;
    return `<div class="panel wxcard"><span class="eyebrow">Weather</span><p>選擇城市後，今日穿搭會參考當地天氣（資料來源：Open-Meteo，免費、不需帳號）。也可以手動設定氣溫。</p>${btns}</div>`;
  }
  const w = res.data; const a = assess(w, Date.now());
  const err = res.error ? ` · 最新更新失敗：${esc(res.error)}，顯示上次的資料` : '';
  if (a.notToday) {
    return `<div class="panel wxcard"><div class="row"><span class="eyebrow">Weather · ${esc(toTW(loc.name))}</span><span class="pill pill-warn">不是今日資料</span></div>
      <p><strong>目前只有 ${esc(md(w.date))} 的天氣資料</strong>（${Math.round(w.tmin)}–${Math.round(w.tmax)}°C），不是今天的天氣${wx.loading ? '，正在更新…' : '。'}</p>
      <p class="hint">資料來源：Open-Meteo（CC BY 4.0）· 取得時間 ${hhmm(w.fetchedAt)}${err}</p><p class="muted">請重新整理，或手動設定今天的氣溫。</p>${btns}</div>`;
  }
  return `<div class="panel wxcard"><div class="row"><span class="eyebrow">Weather · ${esc(toTW(loc.name))}</span>${a.stale ? '<span class="pill pill-warn">可能已過期</span>' : ''}</div>
    <div class="wx-main"><span class="bigtext">${w.temp !== null ? Math.round(w.temp) : '—'}<small class="unit">°C</small></span><span>${esc(w.text)}</span></div>
    <ul class="plain wx-list"><li>今日 ${Math.round(w.tmin)}–${Math.round(w.tmax)}°C（溫差 ${Math.round((w.tmax - w.tmin) * 10) / 10}°C）</li>
      <li>降雨機率 ${w.precipProb !== null ? `${w.precipProb}%` : '—'}</li>${w.apparent !== null ? `<li>體感 ${Math.round(w.apparent)}°C</li>` : ''}</ul>
    <p class="hint">資料來源：Open-Meteo（CC BY 4.0）· 取得時間 ${hhmm(w.fetchedAt)}${w.dataTime ? ` · 資料時間 ${esc(w.dataTime.replace('T', ' '))}` : ''}${err}</p>${btns}</div>`;
}

function todayCard(x, i, gm) {
  const o = { templateId: x.templateId, slots: { ...emptySlots(), ...x.slots } };
  const names = [x.slots.top, x.slots.bottom, x.slots.onepiece].filter(Boolean).map((id) => gm.get(id)).filter(Boolean).map(displayName);
  const sugg = x.suggestOuter ? gm.get(x.suggestOuter) : null;
  return `<article class="look today-look" data-sig="${esc(x.sig)}">${collageHtml(o)}<div class="info">
    <div class="eyebrow">${esc(x.styleLabel)} · ${x.score} 分</div><h3>${esc(names.join(' × '))}</h3>
    <ul class="reasons">${[...x.weatherReasons, ...x.reasons.slice(0, 1)].slice(0, 3).map((r) => `<li>${esc(r)}</li>`).join('')}</ul>
    ${x.weatherCautions.length ? `<ul class="cautions">${x.weatherCautions.slice(0, 2).map((r) => `<li>${esc(r)}</li>`).join('')}</ul>` : ''}
    ${sugg ? `<p class="muted">可加外套：${esc(displayName(sugg))}</p>` : ''}
    <div class="row"><button type="button" data-a="tdwear" data-sig="${esc(x.sig)}">${icon('calendar')}今天穿這套</button><button type="button" data-a="tdswap" data-i="${i}">更換單品</button>
    <button type="button" data-a="tdload" data-sig="${esc(x.sig)}">${icon('edit')}載入</button><button type="button" data-a="tdfav" data-sig="${esc(x.sig)}">♡ 收藏</button><button type="button" class="smalllink" data-a="tdwhy" data-sig="${esc(x.sig)}">原因</button></div>
  </div></article>`;
}

let lastPool = [];
export function todaySection() {
  const t = T();
  const head = section('Today', '今日穿搭', '<button type="button" class="smalllink" data-a="go" data-v="styling">更多搭配 ↗</button>');
  const opts = `<div class="today-opts"><label class="mini-sel"><span class="muted">範圍</span><select data-change="tdscope"><option value="all" ${t.scope === 'all' ? 'selected' : ''}>全部衣物</option>${S.capsules.map((c) => `<option value="${esc(c.id)}" ${t.scope === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
    <label class="mini-sel"><span class="muted">場合</span><select data-change="tdocc"><option value="">不限</option>${OCCASIONS.map((o) => `<option ${t.occasion === o ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select></label>
    ${chipsHtml([['', '任何風格'], ...STYLES.map((s) => [s.key, s.label])], t.style, 'tdstyle', { name: '風格' }).replace(/data-act=/g, 'data-a=')}</div>`;
  const now = weatherNow();
  if (!now) return `<div class="section">${head}${weatherCard()}<div class="panel empty">${T().manual || (wx.res && wx.res.data) ? '需要今天的天氣資料（重新整理或手動設定）後，才會推薦今日穿搭。' : '設定天氣（城市或手動）後，會依今日氣溫推薦穿搭。'}</div></div>`;
  if (!S.garments.length) return `<div class="section">${head}${weatherCard()}<div class="panel empty">衣櫥還是空的。</div></div>`;
  const cond = conditionsFromWeather(now.w, new Date().getMonth());
  const input = engineInput({ capsuleId: t.scope, season: cond.season, style: t.style, occasion: t.occasion });
  const j = useJob('styling', 'recommend', input, { limit: 30, seen: t.seen });
  let body;
  if (j.status !== 'done') body = progressHtml(j, '正在挑選今日穿搭');
  else {
    const gm = garmentMap();
    const r = applyWeather(j.result.items, gm, cond);
    lastPool = r.items;
    shown.clear();
    if (!t.picks || t.picks.some((sig) => !r.items.some((x) => x.sig === sig))) t.picks = r.items.slice(0, 3).map((x) => x.sig);
    const picks = t.picks.map((sig) => r.items.find((x) => x.sig === sig)).filter(Boolean);
    picks.forEach((x) => shown.set(x.sig, x));
    if (!picks.length) {
      const why = [j.result.reasonIfEmpty, ...r.notes, ...r.removed.slice(0, 2).map((x) => x.reason)].filter(Boolean);
      body = `<div class="panel empty">${icon('alert')}<p>今天沒有完全符合條件的穿搭。</p>${why.length ? `<ul class="plain">${why.map((w) => `<li class="muted">${esc(w)}</li>`).join('')}</ul>` : ''}
        <div class="btns">${t.style || t.occasion || t.scope !== 'all' ? '<button type="button" data-a="tdclear">放寬條件</button>' : ''}${t.seen.length ? '<button type="button" data-a="tdreset">清除已看過</button>' : ''}<button type="button" data-a="wxmanual">調整氣溫</button><button type="button" data-a="go" data-v="styling">自由搭配</button></div></div>`;
    } else {
      body = `<p class="muted result-meta">依今日 ${cond.tmin}–${cond.tmax}°C${cond.coldEdges ? '（早晚偏冷）' : cond.coolEdges ? '（早晚偏涼）' : ''}${cond.rain ? '、可能下雨' : ''} 篩選「${cond.season}」季單品 · ${r.items.length} 套可選${r.removed.length ? `（排除 ${r.removed.length} 套不適合氣溫的組合）` : ''}</p>
        <div class="outfits today-grid">${picks.map((x, i) => todayCard(x, i, gm)).join('')}</div>
        <div class="btns"><button type="button" data-a="tdnext">${icon('swap')}重新推薦</button>${t.seen.length ? '<button type="button" class="smalllink" data-a="tdreset">清除已看過</button>' : ''}</div>
        <p class="note">推薦只是建議；按「今天穿這套」並在紀錄表單儲存後，才會寫入穿搭日曆。</p>`;
    }
  }
  return `<div class="section">${head}${weatherCard()}${opts}${body}</div>`;
}

/* ------------------------------ dialogs ------------------------------ */
async function saveLocation(loc) {
  const p = S.profile; const gen = S.gen;
  const next = { ...p, settings: { ...p.settings, weather: normaliseWeatherSetting({ location: loc }) }, updatedAt: nowISO() };
  try { await db.saveProfile(next); await refreshProfiles(); if (gen !== S.gen || !S.profile || S.profile.id !== p.id) return; S.profile = S.profiles.find((x) => x.id === p.id) || next; T().manual = null; T().picks = null; wx.pid = null; emit('render'); toast(loc ? `已設定城市：${toTW(loc.name)}` : '已清除城市'); } catch (e) { toast(storageErrorMessage(e), 'error'); }
}
function openCityPicker() {
  const h = openDialog({
    title: '選擇城市', size: 'sm', cls: 'kdlg-city',
    body: `<div class="field"><label>臺灣縣市</label><div class="chips tw-cities" role="group" aria-label="臺灣縣市">${TAIWAN_CITIES.map((c, i) => `<button type="button" data-act="twpick" data-i="${i}">${esc(c.name)}</button>`).join('')}</div></div>
      <div class="field"><label for="wx-q">其他城市（含國外）</label><div class="row"><input id="wx-q" type="search" maxlength="60" placeholder="例如：東京、Tokyo、紐約"><button type="button" data-act="find">搜尋</button></div></div><div id="wx-res"></div><p class="hint">臺灣縣市已內建，不需搜尋。其他城市由 Open-Meteo 搜尋，名稱會轉為臺灣繁體中文；天氣只會送出四捨五入到小數兩位的座標。</p>`,
    footer: `${location() ? '<button type="button" class="danger-outline" data-act="clear">清除城市</button>' : ''}<button type="button" data-act="cancel">關閉</button>`,
    actions: {
      cancel: () => h.close(),
      clear: async () => { await saveLocation(null); h.close(true); },
      find: async (t) => {
        const out = h.el.querySelector('#wx-res'); const q = h.el.querySelector('#wx-q').value;
        t.disabled = true; out.innerHTML = '<p class="muted">搜尋中…</p>';
        try {
          const list = await searchCity(q);
          out.innerHTML = list.length ? `<div class="vlist">${list.map((c, i) => `<button type="button" class="vrow" data-act="pick" data-i="${i}"><span class="grow">${esc(c.name)} <span class="muted">${esc([c.admin1, c.country].filter(Boolean).join('、'))}</span></span></button>`).join('')}</div>` : '<p class="muted">找不到這個城市。</p>';
          h.list = list;
        } catch (e) { out.innerHTML = `<p class="field-error">${esc(e.message)}</p><p class="muted">可以改用「手動設定」。</p>`; }
        t.disabled = false;
      },
      twpick: async (t) => { const c = TAIWAN_CITIES[Number(t.dataset.i)]; if (c) { await saveLocation({ name: c.name, admin1: '', country: '臺灣', latitude: c.latitude, longitude: c.longitude, timezone: c.timezone, source: 'builtin' }); h.close(true); } },
      pick: async (t) => { const c = h.list && h.list[Number(t.dataset.i)]; if (c) { await saveLocation({ ...c, source: 'search' }); h.close(true); } },
    },
  });
  h.el.querySelector('#wx-q').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); h.el.querySelector('[data-act=find]').click(); } });
}
function openManual() {
  const m = T().manual || { tmax: 25, tmin: 18, rain: false };
  const h = openDialog({
    title: '手動設定今日天氣', size: 'sm',
    body: `<div class="grid2"><label class="field">最高溫（°C）<input id="mx-max" type="number" min="-30" max="50" step="1" value="${m.tmax}"></label><label class="field">最低溫（°C）<input id="mx-min" type="number" min="-30" max="50" step="1" value="${m.tmin}"></label></div>
      <label class="check"><input type="checkbox" id="mx-rain" ${m.rain ? 'checked' : ''}> 可能下雨</label><p class="field-error" id="mx-err"></p><p class="hint">只在這次使用期間有效，不會被當成天氣服務的資料。</p>`,
    footer: '<button type="button" data-act="cancel">取消</button><button type="button" class="primary" data-act="ok">套用</button>',
    actions: {
      cancel: () => h.close(),
      ok: () => {
        const tmax = Number(h.el.querySelector('#mx-max').value); const tmin = Number(h.el.querySelector('#mx-min').value);
        if (!Number.isFinite(tmax) || !Number.isFinite(tmin) || tmax < -30 || tmax > 50 || tmin < -30 || tmin > 50) { h.el.querySelector('#mx-err').textContent = '請輸入 -30 到 50 之間的溫度'; return; }
        if (tmin > tmax) { h.el.querySelector('#mx-err').textContent = '最低溫不可高於最高溫'; return; }
        T().manual = { tmax, tmin, rain: h.el.querySelector('#mx-rain').checked, date: localDateStr() }; T().picks = null; T().seen = [];
        h.close(true); emit('render');
      },
    },
  });
}
async function useGeolocation() {
  const ok = await confirmDialog({ title: '使用目前位置？', confirmLabel: '允許並取得', message: '<p>瀏覽器會詢問定位權限。KASANE 只取一次大略位置（四捨五入到小數兩位，約 1 公里），存成這個衣櫥的城市設定，用來查詢天氣。不使用定位也能正常使用 App。</p>' });
  if (!ok) return;
  if (!navigator.geolocation) { toast('此瀏覽器不支援定位，請改用選擇城市', 'error'); return; }
  const gen = S.gen;
  navigator.geolocation.getCurrentPosition((pos) => {
    if (gen !== S.gen) return;
    saveLocation({ name: '目前位置', admin1: '', country: '', latitude: pos.coords.latitude, longitude: pos.coords.longitude, timezone: null, source: 'geolocation' });
  }, () => toast('沒有取得位置（未授權或無法定位），請改用選擇城市', 'error'), { enableHighAccuracy: false, timeout: 10000, maximumAge: 3600000 });
}

function whyDialog(x) {
  openDialog({ title: '推薦原因', size: 'md', body: `<p><strong>${x.score} 分</strong> · ${esc(x.styleLabel)}（規則 ${esc(RULE_VERSION)}）</p>
    <h4>天氣</h4><ul>${x.weatherReasons.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>${x.weatherCautions.length ? `<h4>注意</h4><ul>${x.weatherCautions.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>` : ''}
    <h4>搭配</h4><ul>${x.reasons.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>${x.cautions.length ? `<ul class="muted">${x.cautions.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>` : ''}
    <p class="note">天氣只決定季節條件與排除明顯不適合的組合；穿搭分數仍是 Phase 4 引擎的原始規則。</p>` });
}
function swapDialog(i) {
  const t = T(); const cur = shown.get(t.picks[i]); if (!cur) return;
  const gm = garmentMap();
  const slots = ['top', 'bottom', 'onepiece', 'shoes'].filter((k) => cur.slots[k]);
  const alts = slots.map((k) => [k, lastPool.filter((x) => x.sig !== cur.sig && x.slots[k] !== cur.slots[k] && slots.every((o) => o === k || x.slots[o] === cur.slots[o]))]);
  const label = { top: '上衣', bottom: '下身', onepiece: '連身', shoes: '鞋子' };
  const h = openDialog({
    title: '更換單品', size: 'md',
    body: alts.map(([k, list]) => `<h4>${label[k]}</h4>${list.length ? `<div class="vlist">${list.slice(0, 5).map((x) => { const g = gm.get(x.slots[k]); return `<button type="button" class="vrow" data-act="use" data-sig="${esc(x.sig)}"><img data-asset="${esc(g.thumbAssetId)}" alt=""><span class="grow">${colorDot(g.primaryColor.hex, g.primaryColor.multi)} ${esc(displayName(g))}</span><strong>${x.score}</strong></button>`; }).join('')}</div>` : '<p class="muted">沒有其他能保持有效、且適合今天天氣的替代單品。</p>'}`).join('')
      + '<p class="hint">只列出換掉這一件後仍是有效穿搭、且通過天氣條件的組合。</p>',
    actions: { use: (b) => { t.picks[i] = b.dataset.sig; h.close(true); emit('render'); } },
  });
  hydrateImages(h.el);
}

async function wearToday(x) {
  const slots = { ...emptySlots(), ...x.slots, accessories: [...(x.slots.accessories || [])] };
  const sig = outfitSignature({ templateId: x.templateId, slots });
  let o = S.outfits.find((v) => (v.signature || outfitSignature(v)) === sig);
  if (!o) {
    const ok = await confirmDialog({ title: '記錄今天穿這套？', confirmLabel: '儲存並記錄', message: '<p>這套穿搭還沒有儲存。會先存到「收藏」頁的穿搭列表（不加愛心），再開啟穿著紀錄表單；在表單按儲存後才會寫入日曆。</p>' });
    if (!ok) return;
    const gm = garmentMap(); const now = nowISO();
    const res = normaliseOutfit({ id: uid(), templateId: x.templateId, slots, locked: [], name: [x.slots.top, x.slots.bottom, x.slots.onepiece].filter(Boolean).map((id) => displayName(gm.get(id))).join(' × ').slice(0, 40) || '今日穿搭', styleTags: [x.styleLabel], seasonTags: [], occasionTags: T().occasion ? [T().occasion] : [], notes: '', isFavorite: false, removedItems: [], ruleVersion: RULE_VERSION, tryOnAssetId: null, analysis: { origin: 'auto', ruleVersion: RULE_VERSION, score: x.score, style: x.style, styles: x.styles, status: x.status, evaluatedAt: now }, createdAt: now, updatedAt: now }, S.profile.id);
    if (!res.ok) { toast(res.errors.join('、'), 'error'); return; }
    try { await db.saveOutfit(S.profile.id, res.value); o = res.value; emit('data'); } catch (e) { if (e && e.name === 'DuplicateOutfit') { o = S.outfits.find((v) => (v.signature || outfitSignature(v)) === sig); } else { toast(storageErrorMessage(e), 'error'); return; } }
  }
  setTimeout(() => registry.fns.openWearLogForm({ date: localDateStr(), outfitId: o.id }), 50);
}

/* ------------------------------ registration ------------------------------ */
const re = () => emit('render');
Object.assign(registry.actions, {
  wxcity: () => openCityPicker(), wxmanual: () => openManual(), wxgeo: () => useGeolocation(),
  wxapi: () => { T().manual = null; T().picks = null; re(); },
  wxrefresh: async (b) => {
    if (b) b.disabled = true;
    const r = await ensureWeather(true);
    if (b) b.disabled = false;
    if (!r) return;
    const secs = (ms) => Math.max(1, Math.ceil(ms / 1000));
    if (r.throttled) toast(`剛更新過，${secs(r.retryInMs)} 秒後可再更新`);
    else if (r.backoff) toast(`上次更新失敗（${r.error}），${secs(r.retryInMs)} 秒後再試`, 'error');
    else if (r.error) toast(`更新失敗：${r.error}`, 'error');
    else toast('天氣已更新');
  },
  wxmanualkeep: () => { const m = T().manual; if (m) { m.date = localDateStr(); T().picks = null; T().seen = []; } re(); },
  tdstyle: (t) => { T().style = t.dataset.v; T().picks = null; T().seen = []; re(); },
  tdnext: () => { const t = T(); t.seen = [...new Set([...t.seen, ...(t.picks || [])])]; t.picks = null; re(); },
  tdreset: () => { T().seen = []; T().picks = null; re(); },
  tdclear: () => { const t = T(); t.style = ''; t.occasion = ''; t.scope = 'all'; t.picks = null; re(); },
  tdwhy: (b) => { const x = shown.get(b.dataset.sig); if (x) whyDialog(x); },
  tdswap: (b) => swapDialog(Number(b.dataset.i)),
  tdload: async (b) => { const x = shown.get(b.dataset.sig); if (!x) return; const before = S.ui.draft; await registry.fns.autoLoad(x); if (S.ui.draft !== before) emit('navigate', { page: 'styling' }); },
  tdfav: (b) => { const x = shown.get(b.dataset.sig); if (x) registry.fns.autoFavorite(x); },
  tdwear: (b) => { const x = shown.get(b.dataset.sig); if (x) wearToday(x); },
});
Object.assign(registry.changes, {
  tdscope: (t) => { T().scope = t.value; T().picks = null; T().seen = []; re(); },
  tdocc: (t) => { T().occasion = t.value; T().picks = null; T().seen = []; re(); },
});
export function resetTodayState() { wx.pid = null; wx.key = null; wx.res = null; wx.loading = false; wx.checkedAt = 0; wx.day = null; wx.epoch += 1; shown.clear(); lastPool = []; }
// Clearing the weather cache also clears what this page holds in memory.
onWeatherCleared(() => { wx.pid = null; wx.key = null; wx.res = null; wx.loading = false; wx.checkedAt = 0; wx.day = null; wx.epoch += 1; if (S.profile && S.page === 'home') emit('render'); });
// Back from the background (or a new day): re-evaluate from the cache, fetching only when it has expired.
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || !S.profile) return;
    wx.checkedAt = 0;
    if (S.page === 'home') emit('render');
  });
}
