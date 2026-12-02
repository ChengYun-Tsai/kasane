// KASANE. — Phase 4 Styling › 自動搭配 (engine recommendations; deterministic, explainable)
import * as db from './db.js';
import { S, registry, emit, hydrateImages, defaultDraft, garmentMap } from './state.js';
import { esc, toast, uid, nowISO, storageErrorMessage } from './util.js';
import { SEASONS, OCCASIONS, subRank, displayName, catLabel, subLabel, normaliseOutfit, outfitSignature, emptySlots, TEMPLATES } from './models.js';
import { openDialog, confirmDialog, icon, section, chipsHtml, colorDot } from './ui.js';
import { engineInput, useJob, progressHtml, STYLES, styleLabel, RULE_VERSION, EXCLUDE_REASON_LABEL } from './insights.js';
import { cachedRun } from './engine/client.js';
import { collageHtml } from './outfits.js';

const A = () => S.ui.auto;
const PAGE = 6;
const lastResults = new Map(); // sig -> materialised result (for actions)

function autoOptions() {
  const a = A();
  return { capsuleId: a.scope, style: a.style, season: a.season, occasion: a.occasion, includeIds: a.include };
}

function chip(arr, v, act, name, all = '不限') {
  return chipsHtml([['', all], ...arr], v, act, { name }).replace(/data-act=/g, 'data-a=');
}

function optionsPanel() {
  const a = A();
  const gm = garmentMap();
  const inc = a.include.map((id) => gm.get(id)).filter(Boolean);
  return `<div class="panel auto-opts">
    <div class="selectrow"><label for="ascope" class="muted">範圍</label><select id="ascope" data-change="ascope"><option value="all" ${a.scope === 'all' ? 'selected' : ''}>全部衣物</option>${S.capsules.map((c) => `<option value="${esc(c.id)}" ${a.scope === c.id ? 'selected' : ''}>${esc(c.name)} · ${c.garmentIds.length} 件</option>`).join('')}</select></div>
    <div class="field"><label>風格</label>${chip(STYLES.map((s) => [s.key, s.label]), a.style, 'astyle', '風格', '不指定')}</div>
    <div class="field"><label>季節</label>${chip(SEASONS.map((s) => [s, s]), a.season, 'aseason', '季節')}</div>
    <div class="field"><label>場合</label>${chip(OCCASIONS.map((s) => [s, s]), a.occasion, 'aocc', '場合')}</div>
    <div class="field"><label>指定／鎖定單品 <span class="opt">結果必須包含</span></label>
      <div class="chips">${inc.map((g) => `<button type="button" class="active" data-a="aunpin" data-id="${esc(g.id)}" aria-label="移除指定 ${esc(displayName(g))}">${colorDot(g.primaryColor.hex, g.primaryColor.multi)}${esc(displayName(g))} ${icon('close')}</button>`).join('')}<button type="button" data-a="apin">${icon('plus')}指定單品</button>${S.ui.draft.locked.length ? '<button type="button" data-a="afromdraft">使用自由搭配的鎖定單品</button>' : ''}</div></div>
  </div>`;
}

function resultCard(x) {
  const gm = garmentMap();
  const names = [x.slots.top, x.slots.bottom, x.slots.onepiece].filter(Boolean).map((id) => gm.get(id)).filter(Boolean).map(displayName);
  const outer = x.slots.outer ? gm.get(x.slots.outer) : null;
  const sugg = x.suggestOuter ? gm.get(x.suggestOuter) : null;
  const o = { templateId: x.templateId, slots: { ...emptySlots(), ...x.slots } };
  const saved = S.outfits.find((s) => (s.signature || outfitSignature(s)) === outfitSignature({ templateId: x.templateId, slots: o.slots }));
  return `<article class="look auto-look" data-sig="${esc(x.sig)}">
    ${collageHtml(o)}
    <div class="info">
      <div class="eyebrow">${esc(x.styleLabel)} · ${x.score} 分${x.status === 'pending' ? ' · 待確認' : ''}</div>
      <h3>${esc(names.join(' × ') || '穿搭')}</h3>
      <ul class="reasons">${x.reasons.slice(0, 3).map((r) => `<li>${esc(r)}</li>`).join('')}</ul>
      ${x.cautions.length ? `<ul class="cautions">${x.cautions.slice(0, 2).map((r) => `<li>${esc(r)}</li>`).join('')}</ul>` : ''}
      ${outer ? `<p class="muted">外套：${esc(displayName(outer))}</p>` : sugg ? `<p class="muted">可加外套：${esc(displayName(sugg))}</p>` : ''}
      ${x.styles.length > 1 ? `<p class="muted">也符合：${esc(x.styles.filter((k) => k !== x.style).map(styleLabel).join('、'))}</p>` : ''}
      <div class="row"><button type="button" data-a="aload" data-sig="${esc(x.sig)}">${icon('edit')}載入編輯器</button>
      <button type="button" class="${saved && saved.isFavorite ? 'active' : ''}" data-a="afav" data-sig="${esc(x.sig)}">${saved && saved.isFavorite ? '♥ 已收藏' : '♡ 收藏'}</button>
      <button type="button" class="smalllink" data-a="awhy" data-sig="${esc(x.sig)}">分數說明</button></div>
    </div></article>`;
}

export function autoTabHtml() {
  const a = A();
  if (!S.garments.length) return optionsPanel() + '<div class="panel empty">衣櫥還是空的，先新增衣物。<p><button type="button" class="primary" data-a="add">＋ 新增衣物</button></p></div>';
  const input = engineInput(autoOptions());
  const j = useJob('styling', 'recommend', input, { limit: a.shown, seen: a.seen });
  let res;
  if (j.status !== 'done') res = progressHtml(j, '正在計算推薦');
  else {
    const r = j.result;
    lastResults.clear();
    for (const x of r.items) lastResults.set(x.sig, x);
    if (!r.items.length) {
      res = `<div class="panel empty">${icon('alert')}<p>${esc(r.reasonIfEmpty || '沒有結果')}</p>
        <div class="btns">${a.seen.length ? '<button type="button" data-a="aclearseen">清除已看過的紀錄</button>' : ''}${a.style || a.season || a.occasion || a.include.length ? '<button type="button" data-a="aclear">清除條件</button>' : ''}<button type="button" data-a="go" data-v="analysis">查看缺少單品</button></div></div>`;
    } else {
      res = `<p class="muted result-meta">符合條件的有效穿搭 <strong>${r.total}</strong> 套${r.pendingTotal ? `，另有 ${r.pendingTotal} 套資料不足待確認` : ''}${a.seen.length ? ` · 已略過看過的 ${a.seen.length} 套` : ''} · 依分數與多樣性排序（同條件結果固定）</p>
        <div class="outfits auto-grid">${r.items.map(resultCard).join('')}</div>
        <div class="btns">${r.items.length < r.total ? '<button type="button" data-a="amore">看更多</button>' : ''}<button type="button" data-a="anext">${icon('swap')}重新推薦（略過這些）</button>${a.seen.length ? '<button type="button" class="smalllink" data-a="aclearseen">清除已看過</button>' : ''}</div>`;
    }
  }
  return optionsPanel()
    + `<div class="section">${section('Recommended looks', '推薦穿搭', `<span class="muted">規則 ${esc(RULE_VERSION)}</span>`)}${res}</div>`
    + '<p class="note">只用你衣櫥中的實際單品與照片。分數是依規則計算的初步建議，不代表唯一正解；貼身衣物、居家服、已封存或不參與分析的單品不會被推薦。</p>';
}

/* ------------------------------ actions ------------------------------ */
function reset() { A().seen = []; A().shown = PAGE; }
function rerender() { emit('render'); }

function openPinPicker() {
  const a = A();
  const okCat = ['top', 'bottom', 'onepiece', 'shoes', 'outer', 'accessory'];
  const hidden = new Set((S.profile.settings && S.profile.settings.hiddenCategories) || []);
  const pool = S.garments.filter((g) => okCat.includes(g.category) && g.status !== 'archived' && !hidden.has(g.category) && !(g.analysis && g.analysis.includeInOutfits === false))
    .sort((x, y) => okCat.indexOf(x.category) - okCat.indexOf(y.category) || subRank(x) - subRank(y) || y.createdAt.localeCompare(x.createdAt));
  const grid = () => pool.map((g) => {
    const on = a.include.includes(g.id);
    return `<button type="button" class="item pick ${on ? 'selection' : ''}" data-act="pick" data-id="${esc(g.id)}" aria-pressed="${on}"><div class="item-img"><img data-asset="${esc(g.thumbAssetId)}" alt=""><span class="pick-mark">${on ? icon('check') : ''}</span></div><div class="info"><h3>${esc(displayName(g))}</h3><div class="muted">${colorDot(g.primaryColor.hex, g.primaryColor.multi)}<span class="ell">${esc(subLabel(g.category, g.subcategory) || catLabel(g.category))}</span></div></div></button>`;
  }).join('') || '<p class="empty span-all">沒有可指定的單品</p>';
  const h = openDialog({
    title: '指定單品', size: 'lg', cls: 'kdlg-picker',
    body: `<p class="muted">推薦結果必須包含所選單品。每個類別只能指定一件（配件可多件）。</p><div class="tiles four" id="pp-grid">${grid()}</div>`,
    footer: '<button type="button" class="primary" data-act="done">完成</button>',
    actions: {
      pick: (t) => {
        const id = t.dataset.id; const g = pool.find((x) => x.id === id);
        if (a.include.includes(id)) a.include = a.include.filter((x) => x !== id);
        else {
          if (g.category !== 'accessory') a.include = a.include.filter((x) => { const o = S.garments.find((y) => y.id === x); return !o || o.category !== g.category; });
          a.include.push(id);
        }
        const el = h.el.querySelector('#pp-grid'); el.innerHTML = grid(); hydrateImages(el);
      },
      done: () => { h.close(true); reset(); rerender(); },
    },
    onClosed: () => { reset(); rerender(); },
  });
  hydrateImages(h.el);
}

async function loadIntoEditor(x) {
  const d = S.ui.draft;
  const has = ['outer', 'top', 'bottom', 'onepiece', 'shoes'].some((k) => d.slots[k]) || d.slots.accessories.length;
  if (d.dirty && has && !(await confirmDialog({ title: '取代目前的自由搭配？', message: '<p>工作室中尚未儲存的搭配會被取代。</p>', confirmLabel: '取代' }))) return;
  const slots = { ...emptySlots(), ...x.slots, accessories: [...(x.slots.accessories || [])] };
  if (!slots.outer && x.suggestOuter) slots.outer = x.suggestOuter;
  const gm = garmentMap();
  S.ui.draft = {
    ...defaultDraft(), templateId: x.templateId, slots, locked: [], scope: A().scope, dirty: true, fromAuto: true,
    meta: { name: suggestName(x, gm), styleTags: [x.styleLabel], seasonTags: A().season ? [A().season] : [], occasionTags: A().occasion ? [A().occasion] : [], notes: '', isFavorite: false },
  };
  S.ui.styleTab = 'manual';
  emit('render');
  toast('已載入自由搭配，可調整後儲存');
}
function suggestName(x, gm) {
  return [x.slots.top, x.slots.bottom, x.slots.onepiece].filter(Boolean).map((id) => gm.get(id)).filter(Boolean).map(displayName).join(' × ').slice(0, 40) || 'Auto look';
}

async function favorite(x) {
  const gm = garmentMap();
  const slots = { ...emptySlots(), ...x.slots, accessories: [...(x.slots.accessories || [])] };
  const sig = outfitSignature({ templateId: x.templateId, slots });
  const existing = S.outfits.find((o) => (o.signature || outfitSignature(o)) === sig);
  try {
    if (existing) {
      // never create a duplicate: favourite (or un-favourite) the outfit that already exists
      await db.saveOutfit(S.profile.id, { ...existing, isFavorite: !existing.isFavorite, updatedAt: nowISO() });
      toast(existing.isFavorite ? '已取消收藏' : `已收藏（沿用既有穿搭「${existing.name}」）`);
      emit('data');
      return;
    }
    const now = nowISO();
    const raw = {
      id: uid(), templateId: x.templateId, slots, locked: [], name: suggestName(x, gm),
      styleTags: [x.styleLabel], seasonTags: A().season ? [A().season] : [], occasionTags: A().occasion ? [A().occasion] : [],
      notes: '', isFavorite: true, removedItems: [], ruleVersion: RULE_VERSION, tryOnAssetId: null,
      analysis: { origin: 'auto', ruleVersion: RULE_VERSION, score: x.score, style: x.style, styles: x.styles, status: x.status, season: A().season || null, occasion: A().occasion || null, evaluatedAt: now },
      createdAt: now, updatedAt: now,
    };
    const res = normaliseOutfit(raw, S.profile.id);
    if (!res.ok) { toast(`無法收藏：${res.errors.join('、')}`, 'error'); return; }
    await db.saveOutfit(S.profile.id, res.value);
    toast('已收藏到「收藏」頁');
    emit('data');
  } catch (e) {
    if (e && e.name === 'DuplicateOutfit') { toast('相同穿搭已在收藏中'); emit('data'); return; }
    toast(storageErrorMessage(e), 'error');
  }
}

function explain(x) {
  const gm = garmentMap();
  const dim = (k, label, w) => `<tr><th>${label}</th><td>${x.dims[k] === null || x.dims[k] === undefined ? '<span class="muted">資料不足，未計入</span>' : x.dims[k]}</td><td class="muted">${w}</td></tr>`;
  openDialog({
    title: '分數說明', size: 'md',
    body: `<p><strong>${x.score} 分</strong> · ${esc(x.styleLabel)}${x.status === 'pending' ? ' · 待確認' : ''}</p>
      <table class="scoretable"><tbody>${dim('style', '風格', '30%')}${dim('color', '色彩', '25%')}${dim('fit', '版型與比例', '20%')}${dim('season', '季節', '15%')}${dim('occasion', '場合', '10%')}</tbody></table>
      <p class="muted">資料涵蓋 ${Math.round(x.coverage)}%（未知的項目不推定，依已知項目的權重換算）。門檻 70 分、風格分至少 65。</p>
      <h4>理由</h4><ul>${x.reasons.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>
      ${x.cautions.length ? `<h4>注意</h4><ul>${x.cautions.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>` : ''}
      <h4>單品</h4><ul>${[x.slots.top, x.slots.bottom, x.slots.onepiece, x.slots.shoes, x.slots.outer].filter(Boolean).map((id) => gm.get(id)).filter(Boolean).map((g) => `<li>${colorDot(g.primaryColor.hex, g.primaryColor.multi)} ${esc(displayName(g))}</li>`).join('')}</ul>
      <p class="note">規則版本 ${esc(x.ruleVersion)}。權重與門檻是初版提案，會持續校準。</p>`,
  });
}

/** Manual studio: evaluate the current draft with the engine (informational, never blocks saving). */
async function fillDraftEval(root) {
  const el = root.querySelector('#draft-eval');
  if (!el || !S.profile) return;
  const d = S.ui.draft;
  const gen = S.gen;
  const outfit = { templateId: d.templateId, slots: d.slots, removedItems: [] };
  try {
    const { result: r } = await cachedRun('styling', 'evaluate', engineInput({}), { outfit });
    if (gen !== S.gen || !el.isConnected) return;
    if (r.status === 'incomplete') { el.innerHTML = '<p class="muted">完成必要位置後，會顯示引擎評估。</p>'; return; }
    if (r.status === 'needsAdjust') { el.innerHTML = '<p class="muted">此搭配需要調整（例如配件類型重複），不列入有效穿搭。</p>'; return; }
    const label = r.status === 'valid' ? '有效穿搭' : r.status === 'pending' ? '待確認（資料不足）' : '未達門檻';
    el.innerHTML = `<p><span class="pill ${r.status === 'valid' ? '' : 'pill-warn'}">${label}</span> ${r.score !== undefined ? `<strong>${r.score}</strong> 分` : ''}${r.styleLabel ? ` · 最接近 ${esc(r.styleLabel)}` : ''}${r.hard ? ' · 有明確的季節或場合衝突' : ''}</p>${(r.reasons || []).length ? `<p class="muted">${esc(r.reasons.slice(0, 2).join('；'))}</p>` : ''}${(r.cautions || []).length ? `<p class="muted">注意：${esc(r.cautions.slice(0, 2).join('；'))}</p>` : ''}`;
  } catch (_) { /* informational only */ }
}

Object.assign(registry.actions, {
  astyle: (t) => { A().style = t.dataset.v; reset(); rerender(); },
  aseason: (t) => { A().season = t.dataset.v; reset(); rerender(); },
  aocc: (t) => { A().occasion = t.dataset.v; reset(); rerender(); },
  apin: () => openPinPicker(),
  aunpin: (t) => { A().include = A().include.filter((x) => x !== t.dataset.id); reset(); rerender(); },
  afromdraft: () => {
    const d = S.ui.draft;
    const ids = d.locked.map((k) => (k.startsWith('acc:') ? k.slice(4) : d.slots[k])).filter(Boolean);
    A().include = [...new Set(ids)]; reset(); rerender();
  },
  amore: () => { A().shown += PAGE; rerender(); },
  anext: () => { const a = A(); a.seen = [...new Set([...a.seen, ...lastResults.keys()])]; a.shown = PAGE; rerender(); },
  aclearseen: () => { reset(); rerender(); },
  aclear: () => { const a = A(); a.style = ''; a.season = ''; a.occasion = ''; a.include = []; reset(); rerender(); },
  aload: (t) => { const x = lastResults.get(t.dataset.sig); if (x) loadIntoEditor(x); },
  afav: (t) => { const x = lastResults.get(t.dataset.sig); if (x) favorite(x); },
  awhy: (t) => { const x = lastResults.get(t.dataset.sig); if (x) explain(x); },
});
registry.changes.ascope = (t) => { A().scope = t.value; reset(); rerender(); };
registry.fns = Object.assign(registry.fns || {}, { autoTabHtml, fillDraftEval, autoLoad: loadIntoEditor, autoFavorite: favorite });
void TEMPLATES; void EXCLUDE_REASON_LABEL;
