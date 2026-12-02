// KASANE. — Phase 3 Styling: manual outfit studio, flat-lay preview, saved outfit detail
import * as db from './db.js';
import { S, registry, emit, hydrateImages, garmentMap, hiddenSet, defaultDraft } from './state.js';
import {
  TEMPLATES, OUTFIT_SLOTS, SEASONS, OCCASIONS, DEFAULT_STYLES, catLabel, subLabel, subsOf, displayName,
  outfitStatus, outfitSignature, normaliseOutfit, emptySlots, slotAccepts, invalidRefs, REMOVED_REASON_LABEL,
  groupCompare,
} from './models.js';
import { esc, toast, uid, nowISO, storageErrorMessage, debounce, fmtDate } from './util.js';
import { openDialog, confirmDialog, icon, intro, section, pending, chipsHtml, colorDot } from './ui.js';

const D = () => S.ui.draft;

/* =========================================================================
   Helpers
   ========================================================================= */
/** Garments that may be chosen for a slot: own profile, visible category, takes part in outfits, in scope. */
export function slotPool(slotKey, scope = D().scope) {
  const cat = OUTFIT_SLOTS[slotKey].cat;
  const hidden = hiddenSet();
  let list = S.garments.filter((g) => g.category === cat && !hidden.has(g.category) && g.status !== 'archived' && !(g.analysis && g.analysis.includeInOutfits === false));
  if (scope !== 'all') {
    const c = S.capsules.find((x) => x.id === scope);
    const set = new Set(c ? c.garmentIds : []);
    list = list.filter((g) => set.has(g.id));
  }
  return list.sort((a, b) => groupCompare(a, b) || b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
}
function inScope(gid, scope = D().scope) {
  if (scope === 'all') return true;
  const c = S.capsules.find((x) => x.id === scope);
  return !!(c && c.garmentIds.includes(gid));
}
function draftIds(d = D()) {
  const t = TEMPLATES[d.templateId];
  return [...t.slots.map((k) => d.slots[k]).filter(Boolean), ...d.slots.accessories];
}
function draftAsOutfit(d = D()) {
  const t = TEMPLATES[d.templateId];
  const slots = emptySlots();
  for (const k of t.slots) slots[k] = d.slots[k];
  slots.accessories = [...d.slots.accessories];
  const editing = d.editingId ? S.outfits.find((o) => o.id === d.editingId) : null;
  return { templateId: d.templateId, slots, removedItems: editing ? editing.removedItems || [] : [] };
}
const isLocked = (key) => D().locked.includes(key);
function touch() { D().dirty = true; }

/* =========================================================================
   Flat-lay preview (real garment images, aspect preserved, never cropped)
   ========================================================================= */
export function boardHtml(o, { interactive = false } = {}) {
  const gm = garmentMap();
  const t = TEMPLATES[o.templateId] || TEMPLATES['top-bottom-shoes'];
  const removed = o.removedItems || [];
  const fit = (k, id) => !!(id && gm.has(id) && slotAccepts(k, gm.get(id)));
  const accs = (o.slots.accessories || []).filter((id) => fit('accessories', id));
  const hasOuter = fit('outer', o.slots.outer);
  const cls = ['board', o.templateId === 'onepiece-shoes' ? 't2' : 't1', (hasOuter || interactive) ? 'has-outer' : '', (accs.length || interactive) ? 'has-acc' : ''].join(' ');
  const tag = interactive ? 'button type="button"' : 'div';
  const end = interactive ? 'button' : 'div';
  const zone = (k) => {
    const raw = gm.get(o.slots[k]);
    const g = fit(k, o.slots[k]) ? raw : null;
    const meta = OUTFIT_SLOTS[k];
    let inner;
    if (g) inner = `<img data-asset="${esc(g.thumbAssetId)}" alt="${esc(displayName(g))}">`;
    else if (raw) inner = `<span class="zone-empty missing">需要調整<small>${esc(displayName(raw))}（類別不符）</small></span>`;
    else {
      const rm = [...removed].reverse().find((r) => r.role === k);
      inner = rm ? `<span class="zone-empty missing">${rm.reason && rm.reason !== 'deleted' ? '需要調整' : '缺少單品'}<small>${esc(rm.name)}</small></span>`
        : `<span class="zone-empty">${esc(meta.label)}${meta.optional ? '<small>選填</small>' : ''}</span>`;
    }
    if (!g && !raw && !interactive && meta.optional) return '';
    const attrs = interactive ? ` data-a="slotpick" data-k="${k}" aria-label="${g ? `替換${meta.label}：${esc(displayName(g))}` : `選擇${meta.label}`}"` : '';
    return `<${tag} class="zone z-${k}${g ? ' filled' : ''}${isLocked(k) && interactive ? ' locked' : ''}"${attrs}>${inner}${interactive && isLocked(k) ? `<span class="zlock">${icon('lock')}</span>` : ''}</${end}>`;
  };
  const accZone = () => {
    if (!accs.length && !interactive) return '';
    const items = accs.map((id) => {
      const g = gm.get(id);
      return interactive
        ? `<button type="button" class="acc" data-a="accpick" data-id="${esc(id)}" aria-label="替換配件：${esc(displayName(g))}"><img data-asset="${esc(g.thumbAssetId)}" alt="${esc(displayName(g))}"></button>`
        : `<div class="acc"><img data-asset="${esc(g.thumbAssetId)}" alt="${esc(displayName(g))}"></div>`;
    }).join('');
    const add = interactive && accs.length < OUTFIT_SLOTS.accessories.max ? `<button type="button" class="acc acc-add" data-a="accadd" aria-label="加入配件"><span class="zone-empty">配件<small>選填</small></span></button>` : '';
    return `<div class="zone z-acc">${items}${add}</div>`;
  };
  return `<div class="${cls}" role="group" aria-label="平面穿搭預覽（非真人試穿）">${t.slots.map(zone).join('')}${accZone()}</div>`;
}

/** Prototype-style collage (v0.4 .collage) for cards. */
export function collageHtml(o) {
  const gm = garmentMap();
  const order = o.templateId === 'onepiece-shoes' ? ['onepiece', 'shoes', 'outer'] : ['bottom', 'top', 'shoes'];
  const ok = (k, id) => id && gm.has(id) && slotAccepts(k, gm.get(id));
  let ids = order.filter((k) => ok(k, o.slots[k])).map((k) => o.slots[k]);
  if (ids.length < 3 && ok('outer', o.slots.outer) && !ids.includes(o.slots.outer)) ids.push(o.slots.outer);
  for (const id of o.slots.accessories || []) if (ids.length < 3 && ok('accessories', id) && !ids.includes(id)) ids.push(id);
  const cells = ids.slice(0, 3).map((id) => `<img data-asset="${esc(gm.get(id).thumbAssetId)}" alt="${esc(displayName(gm.get(id)))}">`);
  while (cells.length < 3) cells.push('<span class="cph" aria-hidden="true"></span>');
  return `<div class="collage">${cells.join('')}</div>`;
}

export function statusPill(o) {
  const st = outfitStatus(o, garmentMap());
  if (st.complete && !st.needsAdjust) return '<span class="pill">完整穿搭</span>';
  const parts = [];
  if (st.missing.length) parts.push(`未完成 · 缺少${st.missing.join('、')}`);
  const wrong = st.invalid.filter((x) => x.reason === 'category').length;
  if (wrong) parts.push(`需要調整 · ${wrong} 件類別不符`);
  const del = st.removed.filter((r) => !r.reason || r.reason === 'deleted').length;
  const chg = st.removed.length - del;
  if (chg) parts.push(`需要調整 · ${chg} 件因類別變更移除`);
  if (del) parts.push(`${del} 件單品已刪除`);
  if (st.accConflict.length) parts.push('需要調整 · 配件類型重複');
  return `<span class="pill pill-warn">${esc(parts.join(' ／ '))}</span>`;
}

export function lookCard(o) {
  const tags = [...o.styleTags, ...o.seasonTags, ...o.occasionTags].slice(0, 4).join(' · ');
  return `<article class="look" data-oid="${esc(o.id)}">${collageHtml(o)}<div class="info"><div class="eyebrow">${esc(o.styleTags[0] || TEMPLATES[o.templateId].short)}</div><h3>${esc(o.name)}</h3><p class="muted">${statusPill(o)}${tags ? ` <span class="ell">${esc(tags)}</span>` : ''}</p><div class="row"><button type="button" data-a="odetail" data-id="${esc(o.id)}">查看搭配</button><button type="button" aria-label="${o.isFavorite ? '取消收藏' : '收藏'} ${esc(o.name)}" class="${o.isFavorite ? 'active' : ''}" data-a="ofav" data-id="${esc(o.id)}">${o.isFavorite ? '♥ 已收藏' : '♡ 收藏'}</button></div></div></article>`;
}

/* =========================================================================
   Styling page
   ========================================================================= */
function slotRow(k, gid = null, accIndex = null) {
  const gm = garmentMap();
  const meta = OUTFIT_SLOTS[k];
  const isAcc = k === 'accessories';
  const id = isAcc ? gid : D().slots[k];
  const g = id ? gm.get(id) : null;
  const lockKey = isAcc ? `acc:${id}` : k;
  const locked = id && isLocked(lockKey);
  const pool = slotPool(k);
  const outScope = g && !inScope(g.id);
  return `<div class="slotrow${locked ? ' is-locked' : ''}">
    <button type="button" class="slot-thumb" data-a="${isAcc ? 'accpick' : 'slotpick'}" data-k="${k}" ${isAcc ? `data-id="${esc(id)}"` : ''} aria-label="${g ? '替換' : '選擇'}${meta.label}">${g ? `<img data-asset="${esc(g.thumbAssetId)}" alt="">` : icon('plus')}</button>
    <div class="slot-info"><span class="eyebrow">${esc(meta.en)}${meta.optional ? ' · 選填' : ''}</span><strong>${g ? esc(displayName(g)) : `未選擇${esc(meta.label)}`}</strong><span class="muted">${g ? `${colorDot(g.primaryColor.hex, g.primaryColor.multi)} ${esc(subLabel(g.category, g.subcategory) || catLabel(g.category))}${outScope ? ' · <em class="warn">不在目前範圍</em>' : ''}` : `${pool.length} 件可選`}</span></div>
    <div class="slot-btns">
      ${isAcc ? '' : `<button type="button" class="icon-btn" data-a="cycle" data-k="${k}" data-d="-1" aria-label="上一件${meta.label}" ${pool.length ? '' : 'disabled'}>${icon('chevl')}</button><button type="button" class="icon-btn" data-a="cycle" data-k="${k}" data-d="1" aria-label="下一件${meta.label}" ${pool.length ? '' : 'disabled'}>${icon('chevr')}</button>`}
      ${id ? `<button type="button" class="icon-btn ${locked ? 'on' : ''}" data-a="lock" data-key="${esc(lockKey)}" aria-pressed="${!!locked}" aria-label="${locked ? '解除鎖定' : '鎖定'}${meta.label}">${icon(locked ? 'lock' : 'unlock')}</button>
      <button type="button" class="icon-btn" data-a="slotclear" data-k="${k}" ${isAcc ? `data-id="${esc(id)}"` : ''} aria-label="移除${meta.label}">${icon('close')}</button>` : ''}
    </div></div>`;
}

function stylingPage() {
  const d = D();
  const t = TEMPLATES[d.templateId];
  const editing = d.editingId ? S.outfits.find((o) => o.id === d.editingId) : null;
  const o = draftAsOutfit();
  const ids = draftIds();
  const tab = S.ui.styleTab;
  const head = intro('styling', 'Styling', '穿搭', '從已有衣服探索新的搭配。', `<button type="button" data-a="styleinspo">＋ 靈感</button>`)
    + `<div class="tabs"><button type="button" class="${tab === 'auto' ? 'on' : ''}" data-a="styletab" data-v="auto">自動搭配</button><button type="button" class="${tab === 'manual' ? 'on' : ''}" data-a="styletab" data-v="manual">自由搭配</button><button type="button" class="${tab === 'inspo' ? 'on' : ''}" data-a="styletab" data-v="inspo">靈感</button></div>`;
  if (tab === 'auto') {
    return head + registry.fns.autoTabHtml();
  }
  if (tab === 'inspo') {
    return head + registry.fns.inspireTabHtml();
  }
  const usable = S.garments.some((g) => !(g.analysis && g.analysis.includeInOutfits === false));
  return head
    + (editing ? `<div class="notice editing" role="status">${icon('edit')}<div><strong>編輯中：${esc(editing.name)}</strong><span class="muted">修改後按「儲存變更」，或另存為新穿搭。</span></div><button type="button" data-a="draftcancel">結束編輯</button></div>`
      : d.copyOf ? `<div class="notice editing" role="status">${icon('copy')}<div><strong>複製自：${esc((S.outfits.find((x) => x.id === d.copyOf) || {}).name || '已刪除的穿搭')}</strong><span class="muted">儲存時會建立新的穿搭。</span></div><button type="button" data-a="draftcancel">重新開始</button></div>` 
      : d.fromAuto ? `<div class="notice editing" role="status">${icon('swap')}<div><strong>來自自動搭配</strong><span class="muted">可以替換單品後儲存為新穿搭。</span></div><button type="button" data-a="draftcancel">重新開始</button></div>` : '')
    + `<div class="selectrow"><label for="dscope" class="muted">穿搭範圍</label><select id="dscope" data-change="dscope"><option value="all" ${d.scope === 'all' ? 'selected' : ''}>全部衣物</option>${S.capsules.map((c) => `<option value="${esc(c.id)}" ${d.scope === c.id ? 'selected' : ''}>${esc(c.name)} · ${c.garmentIds.length} 件</option>`).join('')}</select></div>`
    + `<div class="section">${chipsHtml(Object.entries(TEMPLATES).map(([k, v]) => [k, v.label]), d.templateId, 'stemplate', { name: '穿搭模板' }).replace(/data-act=/g, 'data-a=')}</div>`
    + (!usable ? `<div class="panel empty">衣櫥中還沒有可用於外出穿搭的衣物。<p><button type="button" class="primary" data-a="go" data-v="wardrobe">前往衣櫥新增衣物</button></p></div>` : '')
    + `<div class="studio">
        <div class="studio-board">${boardHtml(o, { interactive: true })}
          <div class="row board-meta">${ids.length ? statusPill(o) : '<span class="muted">點選位置挑選衣物</span>'}<span class="muted">平面預覽 · 非真人試穿</span></div></div>
        <div class="panel studio-slots"><div class="sectionhead"><div><span class="eyebrow">${esc(t.short)}</span><h2>組合你的穿搭</h2></div></div>
          ${t.slots.filter((k) => k !== 'outer').map((k) => slotRow(k)).join('')}
          ${slotRow('outer')}
          ${d.slots.accessories.map((id, i) => slotRow('accessories', id, i)).join('')}
          ${d.slots.accessories.length < OUTFIT_SLOTS.accessories.max ? `<button type="button" class="smalllink addacc" data-a="accadd">${icon('plus')}加入配件</button>` : ''}
          <div class="btns studio-actions">
            <button type="button" data-a="draftclear" ${ids.length ? '' : 'disabled'}>清空</button>
            <button type="button" data-a="draftcopy" ${S.outfits.length ? '' : 'disabled'}>${icon('copy')}從收藏複製</button>
            ${editing ? `<button type="button" data-a="draftsave" data-v="new" ${ids.length ? '' : 'disabled'}>另存新穿搭</button><button type="button" class="primary" data-a="draftsave" ${ids.length ? '' : 'disabled'}>儲存變更</button>`
              : `<button type="button" class="primary" data-a="draftsave" ${ids.length ? '' : 'disabled'}>儲存穿搭</button>`}
          </div>
          <p class="note">貼身衣物、居家服及設定為「不參與穿搭分析」的單品不會出現在選擇器中。鎖定的單品會在清空時保留，也可以在「自動搭配」中作為指定單品。</p>
          ${ids.length ? '<div id="draft-eval" class="draft-eval"></div>' : ''}
        </div></div>`;
}

/* ------------------------------- actions ------------------------------- */
function rerender() { emit('render'); }

function setSlot(k, gid) {
  const d = D();
  d.slots[k] = gid;
  touch();
}

function openSlotPicker(k, replaceId = null) {
  const meta = OUTFIT_SLOTS[k];
  const d = D();
  const pool = slotPool(k);
  const st = { q: '', sub: 'all' };
  const current = k === 'accessories' ? replaceId : d.slots[k];
  const subs = subsOf(meta.cat).filter((s) => pool.some((g) => g.subcategory === s.key));
  const list = () => pool.filter((g) => (st.sub === 'all' || g.subcategory === st.sub)
    && (!st.q || [displayName(g), g.brand, subLabel(g.category, g.subcategory), g.primaryColor.name, ...g.styleTags].join(' ').toLowerCase().includes(st.q.toLowerCase())));
  const grid = () => {
    const l = list();
    if (!pool.length) return `<p class="empty span-all">${d.scope === 'all' ? `衣櫥中沒有可用的${esc(meta.label)}。` : `目前膠囊範圍沒有${esc(meta.label)}，可切換為「全部衣物」。`}</p>`;
    if (!l.length) return '<p class="empty span-all">沒有符合條件的衣物</p>';
    return l.map((g) => {
      const on = g.id === current;
      const used = k === 'accessories' && d.slots.accessories.includes(g.id) && g.id !== replaceId;
      return `<button type="button" class="item pick ${on ? 'selection' : ''}" data-act="choose" data-id="${esc(g.id)}" ${used ? 'disabled' : ''} aria-pressed="${on}"><div class="item-img"><img data-asset="${esc(g.thumbAssetId)}" alt=""><span class="pick-mark">${on ? icon('check') : ''}</span></div><div class="info"><h3>${esc(displayName(g))}</h3><div class="muted">${colorDot(g.primaryColor.hex, g.primaryColor.multi)}<span class="ell">${used ? '已在穿搭中' : esc(subLabel(g.category, g.subcategory) || catLabel(g.category))}</span></div></div></button>`;
    }).join('');
  };
  const h = openDialog({
    title: `${current ? '替換' : '選擇'}${meta.label}`, size: 'lg', cls: 'kdlg-picker kdlg-slotpicker',
    body: `<input class="search" id="sp-q" type="search" placeholder="搜尋名稱、品牌、顏色" aria-label="搜尋衣物">
      ${subs.length > 1 ? chipsHtml([['all', '全部'], ...subs.map((s) => [s.key, s.label])], 'all', 'psub', { name: '子類別' }) : ''}
      <div class="tiles four" id="sp-grid">${grid()}</div>
      <p class="hint">${d.scope === 'all' ? '範圍：全部衣物' : `範圍：${esc((S.capsules.find((c) => c.id === d.scope) || {}).name || '')}`} · 只顯示此衣櫥中參與穿搭的${esc(meta.label)}</p>`,
    footer: `${current ? `<button type="button" class="danger-outline" data-act="remove">${icon('close')}移除</button>` : ''}<button type="button" data-act="cancel">取消</button>`,
    actions: {
      cancel: () => h.close(),
      psub: (t) => { st.sub = t.dataset.v; h.el.querySelectorAll('[data-act="psub"]').forEach((b) => { const on = b.dataset.v === st.sub; b.classList.toggle('active', on); b.setAttribute('aria-pressed', on); }); refresh(); },
      remove: () => { clearSlot(k, replaceId); h.close(true); },
      choose: (t) => {
        const gid = t.dataset.id;
        if (k === 'accessories') {
          const g = S.garments.find((x) => x.id === gid);
          const clash = d.slots.accessories.map((id) => S.garments.find((x) => x.id === id)).find((x) => x && x.id !== replaceId && x.subcategory && x.subcategory !== 'other' && x.subcategory === g.subcategory);
          if (clash) { toast(`已有同類配件（${subLabel('accessory', g.subcategory)}），請改用替換`); return; }
          if (replaceId) {
            const i = d.slots.accessories.indexOf(replaceId);
            d.slots.accessories[i] = gid;
            d.locked = d.locked.map((x) => (x === `acc:${replaceId}` ? `acc:${gid}` : x));
          } else d.slots.accessories.push(gid);
          touch();
        } else setSlot(k, gid);
        h.close(true);
        rerender();
      },
    },
  });
  const refresh = () => { const el = h.el.querySelector('#sp-grid'); el.innerHTML = grid(); hydrateImages(el); };
  h.el.querySelector('#sp-q').addEventListener('input', debounce((e) => { st.q = e.target.value.trim(); refresh(); }, 120));
  hydrateImages(h.el);
}

function clearSlot(k, accId = null) {
  const d = D();
  if (k === 'accessories') {
    d.slots.accessories = d.slots.accessories.filter((x) => x !== accId);
    d.locked = d.locked.filter((x) => x !== `acc:${accId}`);
  } else {
    d.slots[k] = null;
    d.locked = d.locked.filter((x) => x !== k);
  }
  touch();
  rerender();
}

function cycle(k, dir) {
  const d = D();
  if (isLocked(k)) { toast('此單品已鎖定，請先解除鎖定'); return; }
  const pool = slotPool(k);
  if (!pool.length) return;
  const i = pool.findIndex((g) => g.id === d.slots[k]);
  const next = i < 0 ? (dir > 0 ? 0 : pool.length - 1) : (i + dir + pool.length) % pool.length;
  setSlot(k, pool[next].id);
  rerender();
}

async function clearDraft() {
  const d = D();
  const keep = d.locked.length;
  if (draftIds().length && !(await confirmDialog({ title: '清空目前搭配？', message: `<p>${keep ? '未鎖定的單品會被移除，鎖定的單品會保留。' : '所有已選的單品都會被移除。'}</p>`, confirmLabel: '清空' }))) return;
  for (const k of ['outer', 'top', 'bottom', 'onepiece', 'shoes']) if (!d.locked.includes(k)) d.slots[k] = null;
  d.slots.accessories = d.slots.accessories.filter((id) => d.locked.includes(`acc:${id}`));
  touch();
  rerender();
  toast(keep ? '已清空，保留鎖定的單品' : '已清空搭配');
}

/** Load a saved outfit into the studio, either to edit it or as a copy. */
export async function loadOutfit(id, editing) {
  const o = S.outfits.find((x) => x.id === id);
  if (!o) return;
  const d = D();
  if (d.dirty && draftIds().length && !(d.editingId === id && editing)) {
    const ok = await confirmDialog({ title: '取代目前的搭配？', message: '<p>工作室中尚未儲存的搭配會被取代。</p>', confirmLabel: '取代' });
    if (!ok) return;
  }
  const gm = garmentMap();
  const slots = emptySlots();
  for (const k of ['outer', 'top', 'bottom', 'onepiece', 'shoes']) slots[k] = o.slots[k] && gm.has(o.slots[k]) && slotAccepts(k, gm.get(o.slots[k])) ? o.slots[k] : null;
  slots.accessories = (o.slots.accessories || []).filter((x) => gm.has(x) && slotAccepts('accessories', gm.get(x)));
  S.ui.draft = {
    ...defaultDraft(), templateId: o.templateId, slots, locked: [...(o.locked || [])],
    editingId: editing ? o.id : null, copyOf: editing ? null : o.id, dirty: !editing,
    meta: { name: editing ? o.name : `${o.name}（複本）`.slice(0, 40), styleTags: [...o.styleTags], seasonTags: [...o.seasonTags], occasionTags: [...o.occasionTags], notes: o.notes, isFavorite: editing ? o.isFavorite : false },
  };
  S.ui.styleTab = 'manual';
  emit('navigate', { page: 'styling' });
  toast(editing ? `正在編輯「${o.name}」` : `已複製「${o.name}」，修改後可儲存為新穿搭`);
}

/** Wardrobe → "加入穿搭": put a garment into the matching slot of the studio draft. */
export function addGarmentToDraft(gid) {
  const g = S.garments.find((x) => x.id === gid);
  if (!g) return;
  if (g.analysis && g.analysis.includeInOutfits === false) { toast(`「${catLabel(g.category)}」預設不參與外出穿搭，可在單品進階資料調整`); return; }
  const d = D();
  const role = { top: 'top', bottom: 'bottom', onepiece: 'onepiece', outer: 'outer', shoes: 'shoes', accessory: 'accessories' }[g.category];
  if (!role) { toast('此類別無法加入穿搭'); return; }
  if (role === 'top' || role === 'bottom') d.templateId = 'top-bottom-shoes';
  if (role === 'onepiece') d.templateId = 'onepiece-shoes';
  if (role === 'accessories') {
    if (!d.slots.accessories.includes(gid)) {
      if (d.slots.accessories.length >= OUTFIT_SLOTS.accessories.max) { toast('配件數量已達上限'); return; }
      d.slots.accessories.push(gid);
    }
  } else {
    if (isLocked(role) && d.slots[role] !== gid) { toast(`${OUTFIT_SLOTS[role].label}已鎖定，請先解除鎖定`); return; }
    d.slots[role] = gid;
  }
  if (d.scope !== 'all' && !inScope(gid)) d.scope = 'all';
  touch();
  S.ui.styleTab = 'manual';
  emit('navigate', { page: 'styling' });
  toast(`已加入穿搭：${displayName(g)}`);
}

function suggestName() {
  const gm = garmentMap();
  const ids = draftIds();
  const main = ids.slice(0, 2).map((id) => gm.get(id)).filter(Boolean).map((g) => displayName(g));
  return (main.join(' × ') || `Look ${S.outfits.length + 1}`).slice(0, 40);
}

function openSaveDialog(asNew = false) {
  const d = D();
  const editing = !asNew && d.editingId ? S.outfits.find((o) => o.id === d.editingId) : null;
  const ids = draftIds();
  if (!ids.length) { toast('請至少選擇一件衣物', 'error'); return; }
  const o = draftAsOutfit();
  const st = outfitStatus({ ...o, removedItems: editing ? o.removedItems : [] }, garmentMap());
  const m = d.meta || {};
  const meta = {
    name: asNew && editing === null && d.editingId ? `${m.name || ''}（新）`.slice(0, 40) : (m.name || suggestName()),
    styleTags: [...(m.styleTags || [])], seasonTags: [...(m.seasonTags || [])], occasionTags: [...(m.occasionTags || [])],
    notes: m.notes || '', isFavorite: asNew ? false : !!m.isFavorite,
  };
  const gm = garmentMap();
  const styleVocab = [...new Set([...DEFAULT_STYLES, ...ids.flatMap((id) => (gm.get(id) || { styleTags: [] }).styleTags), ...meta.styleTags, ...((S.profile.settings && S.profile.settings.customStyles) || [])])];
  const body = () => `
    ${st.complete ? '' : `<div class="notice">${icon('alert')}<div><strong>未完成的穿搭</strong><span class="muted">缺少${esc(st.missing.join('、'))}。可以先儲存，穿搭會標示為「未完成」，不視為完整穿搭。</span></div></div>`}
    <div class="field"><label for="os-name">穿搭名稱</label><input id="os-name" maxlength="40" value="${esc(meta.name)}"></div>
    <div class="field"><label>風格 <span class="opt">選填，可複選</span></label>${chipsHtml(styleVocab.map((x) => [x, x]), meta.styleTags, 'ostyle', { multi: true })}</div>
    <div class="field"><label>季節 <span class="opt">選填</span></label>${chipsHtml(SEASONS.map((x) => [x, x]), meta.seasonTags, 'oseason', { multi: true })}</div>
    <div class="field"><label>場合 <span class="opt">選填</span></label>${chipsHtml(OCCASIONS.map((x) => [x, x]), meta.occasionTags, 'oocc', { multi: true })}</div>
    <div class="field"><label for="os-notes">備註</label><textarea id="os-notes" rows="2" maxlength="1000">${esc(meta.notes)}</textarea></div>
    <label class="check"><input type="checkbox" id="os-fav" ${meta.isFavorite ? 'checked' : ''}><span>加入收藏 ♥<small>收藏只代表喜歡，不會記錄為已穿過。</small></span></label>`;
  const read = () => { meta.name = h.el.querySelector('#os-name').value; meta.notes = h.el.querySelector('#os-notes').value; meta.isFavorite = h.el.querySelector('#os-fav').checked; };
  const toggle = (arr, v) => { const i = arr.indexOf(v); if (i >= 0) arr.splice(i, 1); else arr.push(v); };
  const h = openDialog({
    title: editing ? '儲存變更' : '儲存穿搭', size: 'md', cls: 'kdlg-osave', body: body(),
    footer: `<button type="button" data-act="cancel">取消</button><button type="button" class="primary" data-act="save">${editing ? '儲存變更' : '儲存'}</button>`,
    actions: {
      cancel: () => h.close(),
      ostyle: (t) => { read(); toggle(meta.styleTags, t.dataset.v); h.body.innerHTML = body(); },
      oseason: (t) => { read(); toggle(meta.seasonTags, t.dataset.v); h.body.innerHTML = body(); },
      oocc: (t) => { read(); toggle(meta.occasionTags, t.dataset.v); h.body.innerHTML = body(); },
      save: async (t) => {
        read();
        const now = nowISO();
        const raw = {
          id: editing ? editing.id : uid(), templateId: d.templateId, slots: o.slots,
          locked: d.locked.filter((x) => (x.startsWith('acc:') ? o.slots.accessories.includes(x.slice(4)) : !!o.slots[x])),
          name: meta.name, styleTags: meta.styleTags, seasonTags: meta.seasonTags, occasionTags: meta.occasionTags, notes: meta.notes, isFavorite: meta.isFavorite,
          // keep a missing-item note only while its slot still exists in this template and is still empty
          removedItems: editing ? (editing.removedItems || []).filter((r) => TEMPLATES[d.templateId].slots.includes(r.role) && !o.slots[r.role]) : [],
          ruleVersion: editing ? editing.ruleVersion : null, tryOnAssetId: editing ? editing.tryOnAssetId : null,
          createdAt: editing ? editing.createdAt : now, updatedAt: now,
        };
        const res = normaliseOutfit(raw, S.profile.id);
        if (!res.ok) { toast(`無法儲存：${res.errors.join('、')}`, 'error'); return; }
        if (invalidRefs(res.value, garmentMap()).length) { toast('穿搭中有單品的類別與位置不符，請重新選擇', 'error'); return; }
        const dup = S.outfits.find((x) => x.id !== res.value.id && (x.signature || outfitSignature(x)) === res.value.signature);
        if (dup) { duplicateNotice(dup); return; }
        t.disabled = true; h.setBusy(true);
        try {
          const saved = await db.saveOutfit(S.profile.id, res.value);
          h.setBusy(false); await h.close(true);
          d.editingId = saved.id; d.copyOf = null; d.dirty = false;
          d.meta = { name: saved.name, styleTags: saved.styleTags, seasonTags: saved.seasonTags, occasionTags: saved.occasionTags, notes: saved.notes, isFavorite: saved.isFavorite };
          toast(editing ? '已儲存變更' : `已儲存穿搭「${saved.name}」${st.complete ? '' : '（未完成）'}`);
          emit('data');
        } catch (e) {
          h.setBusy(false); t.disabled = false;
          if (e && e.name === 'DuplicateOutfit') { duplicateNotice(S.outfits.find((x) => x.id === e.existing.id) || e.existing); return; }
          if (e && e.name === 'InvalidOutfit') { toast('無法儲存：穿搭位置與衣物類別不符，請重新選擇單品', 'error'); emit('data'); return; }
          toast(storageErrorMessage(e), 'error');
        }
      },
    },
  });
}

function duplicateNotice(dup) {
  const h = openDialog({
    title: '已有相同的穿搭', size: 'sm', cls: 'kdlg-dup',
    body: `<p>相同模板與相同單品的組合已經儲存為「<strong>${esc(dup.name)}</strong>」，為避免重複收藏，這次不會另外儲存。</p><p class="muted">可以開啟既有穿搭，或替換其中一件單品後再儲存。</p>`,
    footer: '<button type="button" data-act="cancel">返回修改</button><button type="button" class="primary" data-act="open">查看既有穿搭</button>',
    actions: { cancel: () => h.close(), open: async () => { await h.close(true); openOutfitDetail(dup.id); } },
  });
}

function openCopyPicker() {
  const rows = () => S.outfits.map((o) => `<button type="button" class="orow" data-act="pick" data-id="${esc(o.id)}">${collageHtml(o)}<span class="grow"><strong>${esc(o.name)}</strong><span class="muted">${esc(TEMPLATES[o.templateId].short)} · ${fmtDate(o.updatedAt)}</span></span>${o.isFavorite ? '<span aria-label="已收藏">♥</span>' : ''}</button>`).join('');
  const h = openDialog({
    title: '從收藏複製', size: 'md', cls: 'kdlg-copy', body: `<p class="muted">選擇一套穿搭複製到工作室，修改後儲存為新穿搭。原穿搭不會改變。</p><div class="olist">${rows()}</div>`,
    actions: { pick: async (t) => { await h.close(true); loadOutfit(t.dataset.id, false); } },
  });
  hydrateImages(h.el);
}

/* =========================================================================
   Outfit detail (shared by Archive & Home)
   ========================================================================= */
export function openOutfitDetail(id) {
  const o = S.outfits.find((x) => x.id === id);
  if (!o) return;
  const gm = garmentMap();
  const t = TEMPLATES[o.templateId];
  const items = [...t.slots.map((k) => [k, o.slots[k]]), ...(o.slots.accessories || []).map((a) => ['accessories', a])].filter(([, gid]) => gid);
  const logs = S.wearLogs.filter((w) => w.outfitId === o.id);
  const h = openDialog({
    title: o.name, size: 'md', cls: 'kdlg-odetail',
    body: `${boardHtml(o)}<p class="board-meta row">${statusPill(o)}<span class="muted">平面預覽 · 非真人試穿</span></p>
      <dl class="meta">
        <div><dt>模板</dt><dd>${esc(t.label)}</dd></div>
        ${items.map(([k, gid]) => { const g = gm.get(gid); return `<div><dt>${esc(OUTFIT_SLOTS[k].label)}</dt><dd>${g ? `${colorDot(g.primaryColor.hex, g.primaryColor.multi)} ${esc(displayName(g))}${slotAccepts(k, g) ? '' : ` <span class="pill pill-warn">類別不符（目前為${esc(catLabel(g.category))}）</span>`}` : '<span class="pill pill-warn">已不存在</span>'}</dd></div>`; }).join('')}
        ${(o.removedItems || []).map((r) => `<div><dt>${esc(OUTFIT_SLOTS[r.role] ? OUTFIT_SLOTS[r.role].label : '')}</dt><dd><span class="pill pill-warn">${esc(REMOVED_REASON_LABEL[r.reason] || '已刪除')}</span> ${esc(r.name)}${r.reason === 'category-changed' && r.category ? `（改為${esc(catLabel(r.category))}）` : ''}</dd></div>`).join('')}
        ${(() => { const st = outfitStatus(o, gm); return st.needsAdjust ? `<div><dt>狀態</dt><dd>需要調整：可按「編輯」重新選擇單品。${st.accConflict.length ? '此穿搭有兩件同類配件。' : ''}</dd></div>` : ''; })()}
        ${o.styleTags.length ? `<div><dt>風格</dt><dd>${o.styleTags.map((x) => `<span class="pill">${esc(x)}</span>`).join(' ')}</dd></div>` : ''}
        ${o.seasonTags.length ? `<div><dt>季節</dt><dd>${esc(o.seasonTags.join('、'))}</dd></div>` : ''}
        ${o.occasionTags.length ? `<div><dt>場合</dt><dd>${esc(o.occasionTags.join('、'))}</dd></div>` : ''}
        ${o.notes ? `<div><dt>備註</dt><dd class="prewrap">${esc(o.notes)}</dd></div>` : ''}
        <div><dt>穿著紀錄</dt><dd>${logs.length ? `${logs.length} 次（最近 ${esc(logs[0].date)}）` : '尚未記錄'}</dd></div>
        <div><dt>建立日期</dt><dd>${esc(fmtDate(o.createdAt))}${o.updatedAt !== o.createdAt ? ` · 更新 ${esc(fmtDate(o.updatedAt))}` : ''}</dd></div>
      </dl>
      <div class="btns section"><button type="button" data-act="fav" class="${o.isFavorite ? 'active' : ''}">${o.isFavorite ? '♥ 已收藏' : '♡ 收藏'}</button><button type="button" data-act="log">${icon('calendar')}記錄穿著</button><button type="button" data-act="copy">${icon('copy')}複製</button><button type="button" data-act="tryon">真人試穿</button></div>`,
    footer: `<button type="button" class="danger-outline" data-act="del">${icon('trash')}刪除</button><button type="button" class="primary" data-act="edit">${icon('edit')}編輯（前往穿搭）</button>`,
    actions: {
      fav: async () => { await toggleFavorite(o.id); await h.close(true); openOutfitDetail(o.id); },
      edit: async () => { await h.close(true); loadOutfit(o.id, true); },
      copy: async () => { await h.close(true); loadOutfit(o.id, false); },
      log: async () => { await h.close(true); registry.fns.openWearLogForm({ outfitId: o.id }); },
      tryon: () => openDialog({ title: '真人試穿', size: 'sm', body: '<p>真人虛擬試穿尚未開放，需先完成免費本機模型的裝置驗證。</p><p class="note">平面預覽只是衣物圖片的排列，不是試穿結果。</p>' }),
      del: async () => {
        const ok = await confirmDialog({
          title: '刪除這套穿搭？', danger: true, confirmLabel: '刪除穿搭',
          message: `<p>「${esc(o.name)}」會從收藏中刪除，衣物本身不受影響。</p>${logs.length ? `<p><strong>${logs.length} 筆穿著紀錄會保留</strong>，並保有當時的衣物摘要。</p>` : ''}`,
        });
        if (!ok) return;
        try {
          await db.deleteOutfit(S.profile.id, o.id);
          if (D().editingId === o.id) { D().editingId = null; D().dirty = true; }
          await h.close(true);
          toast(logs.length ? '已刪除穿搭，穿著紀錄已保留' : '已刪除穿搭');
          emit('data');
        } catch (e) { toast(storageErrorMessage(e), 'error'); }
      },
    },
  });
  hydrateImages(h.el);
}

export async function toggleFavorite(id) {
  const o = S.outfits.find((x) => x.id === id);
  if (!o) return;
  try {
    const saved = await db.saveOutfit(S.profile.id, { ...o, isFavorite: !o.isFavorite, updatedAt: nowISO() });
    Object.assign(o, saved);
    toast(saved.isFavorite ? '已收藏' : '已取消收藏');
    emit('data');
  } catch (e) { toast(storageErrorMessage(e), 'error'); }
}

/* =========================================================================
   Registration
   ========================================================================= */
registry.pages.styling = stylingPage;
registry.after.styling = (root) => { hydrateImages(root); if (registry.fns.fillDraftEval) registry.fns.fillDraftEval(root); if (S.ui.styleTab === 'inspo' && registry.fns.afterInspire) registry.fns.afterInspire(root); };
Object.assign(registry.actions, {
  stemplate: (t) => { D().templateId = t.dataset.v; touch(); rerender(); },
  slotpick: (t) => { if (t.dataset.k && isLocked(t.dataset.k)) { toast('此單品已鎖定，請先解除鎖定'); return; } openSlotPicker(t.dataset.k); },
  accpick: (t) => { if (isLocked(`acc:${t.dataset.id}`)) { toast('此單品已鎖定，請先解除鎖定'); return; } openSlotPicker('accessories', t.dataset.id); },
  accadd: () => openSlotPicker('accessories'),
  cycle: (t) => cycle(t.dataset.k, Number(t.dataset.d)),
  lock: (t) => { const d = D(); const k = t.dataset.key; d.locked = d.locked.includes(k) ? d.locked.filter((x) => x !== k) : [...d.locked, k]; touch(); rerender(); },
  slotclear: (t) => clearSlot(t.dataset.k, t.dataset.id || null),
  draftclear: () => clearDraft(),
  draftcopy: () => openCopyPicker(),
  draftsave: (t) => openSaveDialog(t.dataset.v === 'new'),
  draftcancel: async () => {
    const d = D();
    if (d.dirty && draftIds().length && !(await confirmDialog({ title: '結束目前的搭配？', message: '<p>尚未儲存的變更會被捨棄。</p>', confirmLabel: '捨棄並結束' }))) return;
    S.ui.draft = { ...defaultDraft(), scope: d.scope };
    rerender();
  },
  odetail: (t) => openOutfitDetail(t.dataset.id),
  ofav: (t) => toggleFavorite(t.dataset.id),
});
registry.changes.dscope = (t) => { D().scope = t.value; rerender(); };
registry.fns = Object.assign(registry.fns || {}, { openOutfitDetail, loadOutfit, addGarmentToDraft });
