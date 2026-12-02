// KASANE. — Phase 4 glue between app state and the engine: inputs, async jobs with real progress,
// shared summary (Home / Wardrobe detail), and small renderers used by several pages.
import { S, registry, emit } from './state.js';
import { esc } from './util.js';
import { displayName, catLabel, subLabel } from './models.js';
import { icon, colorDot } from './ui.js';
import { runEngine, cacheKey, cacheGet, cachePut, cachedRun, abortAll, clearEngineCache, EngineAborted } from './engine/client.js';
import { STYLES, STYLE_BY_KEY, RULE_VERSION } from './engine/rules.js';
import { EXCLUDE_REASON_LABEL, FIELD_LABEL } from './engine/engine.js';

export { STYLES, STYLE_BY_KEY, RULE_VERSION, EXCLUDE_REASON_LABEL, FIELD_LABEL };

/** Engine input built from the active profile only (profile isolation is also enforced in the engine). */
export function engineInput(options = {}, extra = []) {
  const p = S.profile;
  const o = { profileId: p.id };
  for (const [k, v] of Object.entries(options)) if (v !== '' && v !== null && v !== undefined && !(k === 'capsuleId' && v === 'all')) o[k] = v;
  if (o.includeIds && !o.includeIds.length) delete o.includeIds;
  return {
    garments: S.garments.filter((g) => g.profileId === p.id),
    capsules: S.capsules.filter((c) => c.profileId === p.id),
    hiddenCategories: (p.settings && p.settings.hiddenCategories) || [],
    options: o,
    extra,
  };
}

/* ------------------------------ async jobs ------------------------------ */
const jobs = new Map(); // key -> { status, done, total, error, gen, pid }
function shortId(key) { let h = 0; for (let i = 0; i < key.length; i += 1) h = (Math.imul(h, 31) + key.charCodeAt(i)) | 0; return `j${(h >>> 0).toString(36)}`; }

/**
 * Render-time hook: returns {status:'done', result} from cache, or starts the job once and returns
 * {status:'running', done, total, id}. When the job finishes the page re-renders (same profile only).
 */
export function useJob(channel, type, input, opts = {}) {
  const key = cacheKey(type, input, opts);
  const hit = cacheGet(key);
  if (hit !== undefined) return { status: 'done', result: hit };
  let j = jobs.get(key);
  if (!j) {
    j = { status: 'running', done: 0, total: 0, gen: S.gen, pid: S.profile.id, id: shortId(key), t0: performance.now(), page: S.page };
    jobs.set(key, j);
    runEngine(channel, type, input, opts, {
      onProgress: (d, t) => {
        j.done = d; j.total = t;
        const el = document.querySelector(`[data-prog="${j.id}"]`);
        if (el) { const pct = t ? Math.min(100, Math.round((d / t) * 100)) : 0; el.querySelector('.prog-bar span').style.width = `${pct}%`; el.querySelector('.prog-txt').textContent = progressText(d, t); }
      },
    }).then((r) => {
      jobs.delete(key);
      if (j.gen !== S.gen || !S.profile || S.profile.id !== j.pid) return; // profile switched: drop silently
      cachePut(key, r);
      lastMs[type] = Math.round(performance.now() - j.t0);
      if (S.page === j.page) emit('render'); // only the page that asked re-renders (never disturbs other pages)
    }).catch((e) => {
      if (e instanceof EngineAborted || e.name === 'EngineAborted') { jobs.delete(key); return; }
      j.status = 'error'; j.error = e.message || String(e);
      if (j.gen === S.gen && S.page === j.page) emit('render');
    });
  }
  j.page = S.page; // the latest page that asked for this result re-renders when it is ready
  return { status: j.status, done: j.done, total: j.total, id: j.id, error: j.error };
}
export const lastMs = {};
function progressText(d, t) { return t ? `已計算 ${d.toLocaleString('zh-TW')} / ${t.toLocaleString('zh-TW')}` : '準備資料中…'; }
export function progressHtml(j, label = '計算中') {
  if (j.status === 'error') return `<div class="panel empty" role="alert">${icon('alert')}<p>計算失敗：${esc(j.error)}</p><p class="muted">資料未被修改，可重新整理後再試。</p></div>`;
  const pct = j.total ? Math.min(100, Math.round((j.done / j.total) * 100)) : 0;
  return `<div class="panel progress" data-prog="${esc(j.id)}" role="status" aria-live="polite"><strong>${esc(label)}</strong><div class="prog-bar"><span style="width:${pct}%"></span></div><span class="prog-txt muted">${progressText(j.done, j.total)}</span><p class="note">結果完成前不顯示任何數字；計算只在這台裝置進行。</p></div>`;
}

/** Profile switch / import: stop running work and forget results of other profiles. */
export function resetEngineState() { abortAll(); jobs.clear(); clearEngineCache(); }
/** Wardrobe data changed: results keyed by the old data version are obsolete. */
export function invalidateProfile() { if (S.profile) clearEngineCache(S.profile.id); }

/** The shared whole-wardrobe analysis (Home, Wardrobe detail, Analysis overview defaults). */
export function summaryJob() { return useJob('summary', 'analyze', engineInput({})); }

/* ------------------------------ renderers ------------------------------ */
export const styleLabel = (k) => (STYLE_BY_KEY[k] ? STYLE_BY_KEY[k].label : k);
export function pct(n) { return `${Math.round(n)}%`; }
export function garmentChip(g) {
  if (!g) return '<span class="pill pill-warn">已不存在</span>';
  return `<span class="gchip">${colorDot(g.primaryColor.hex, g.primaryColor.multi)}${esc(displayName(g))}</span>`;
}
export function garmentLine(g) {
  return `${colorDot(g.primaryColor.hex, g.primaryColor.multi)} ${esc(displayName(g))} <span class="muted">· ${esc(subLabel(g.category, g.subcategory) || catLabel(g.category))}</span>`;
}
/** Thumbnails row for a slot object (engine result) — real images only. */
export function lookThumbs(slots, { extraLabel = '' } = {}) {
  const gm = new Map(S.garments.map((g) => [g.id, g]));
  const ids = [slots.top, slots.bottom, slots.onepiece, slots.shoes, slots.outer, ...(slots.accessories || [])].filter(Boolean);
  const cells = ids.map((id) => gm.get(id)).filter(Boolean).map((g) => `<img data-asset="${esc(g.thumbAssetId)}" alt="${esc(displayName(g))}" title="${esc(displayName(g))}">`);
  if (extraLabel) cells.push(`<span class="cand-cell" title="${esc(extraLabel)}">${icon('plus')}<small>${esc(extraLabel)}</small></span>`);
  return `<div class="thumbs">${cells.join('')}</div>`;
}
export function sigSlots(sig) {
  const [tpl, ids] = sig.split('|');
  const gm = new Map(S.garments.map((g) => [g.id, g]));
  const slots = { templateId: tpl, top: null, bottom: null, onepiece: null, shoes: null, outer: null, accessories: [] };
  for (const id of ids.split(',')) { const g = gm.get(id); if (g && slots[g.category] === null) slots[g.category] = id; }
  return slots;
}

/* ------------------------------ Home ------------------------------ */
export function homeValidStat() {
  const j = summaryJob();
  if (j.status !== 'done') return ['有效穿搭', j.status === 'error' ? '—' : '…', '套', j.status === 'error' ? '計算失敗' : '計算中'];
  const c = j.result.counts;
  return ['有效穿搭', String(c.valid), '套', c.pending ? `另有 ${c.pending} 套待確認` : `理論組合 ${c.theoretical} 套`];
}
export function homeInsight() {
  const j = summaryJob();
  let body;
  if (j.status !== 'done') body = j.status === 'error' ? progressHtml(j) : `<div class="panel"><p class="muted" data-prog="${esc(j.id)}">分析中…<span class="prog-bar"><span></span></span><span class="prog-txt"></span></p></div>`;
  else {
    const r = j.result;
    const c = r.counts;
    const gm = new Map(S.garments.map((g) => [g.id, g]));
    const top = r.topItems.slice(0, 3).map((x) => gm.get(x.id)).filter(Boolean);
    const styles = STYLES.map((s) => [s, r.byStyle[s.key].valid]).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).slice(0, 3);
    body = `<div class="panel insight">
      <div class="insight-row"><div><span class="eyebrow">Valid outfits</span><div class="bigtext">${c.valid} <small class="unit">套</small></div><p class="muted">從 ${c.theoretical} 種理論組合中，達到 70 分且資料足夠的穿搭。${c.pending ? `另有 ${c.pending} 套資料不足、待確認。` : ''}</p></div>
      ${styles.length ? `<div><span class="eyebrow">Strongest styles</span><ul class="plain">${styles.map(([s, n]) => `<li>${esc(s.label)} <span class="muted">· ${n} 套</span></li>`).join('')}</ul></div>` : ''}
      ${top.length ? `<div><span class="eyebrow">Most versatile</span><ul class="plain">${top.map((g) => `<li>${garmentLine(g)}</li>`).join('')}</ul></div>` : ''}</div>
      ${!c.theoretical ? '<p class="muted">需要「上衣＋下身」或「連身」，以及鞋子，才能開始計算有效穿搭。</p>' : ''}
      <div class="btns"><button type="button" data-a="go" data-v="analysis">查看分析 ↗</button><button type="button" data-a="autostart">自動搭配</button></div></div>`;
  }
  return `<div class="section">${`<div class="sectionhead"><div><span class="eyebrow">Wardrobe analysis</span><h2>衣櫥分析摘要</h2></div></div>`}${body}</div>`;
}

/* ------------------------- Wardrobe garment detail ------------------------- */
export function garmentInsightHtml(g) {
  return `<div class="section ginsight" id="g-insight"><span class="eyebrow">Outfit potential</span><h3>搭配潛力</h3><p class="muted">計算中…</p></div>`;
}
export async function fillGarmentInsight(root, g) {
  const el = root.querySelector('#g-insight');
  if (!el || !S.profile) return;
  const gen = S.gen;
  const input = engineInput({});
  let r;
  try { ({ result: r } = await cachedRun('summary', 'analyze', input)); } catch (e) { if (el.isConnected) el.querySelector('p').textContent = '無法計算'; return; }
  if (gen !== S.gen || !el.isConnected) return;
  const ex = r.excluded.find((x) => x.id === g.id);
  const v = r.perGarment[g.id];
  let html;
  if (ex) html = `<p class="muted">此單品目前不參與穿搭計算：${esc(EXCLUDE_REASON_LABEL[ex.reason] || ex.reason)}。</p>`;
  else if (g.category === 'outer' || g.category === 'accessory') html = `<p><strong>${v ? v.ext : 0}</strong> 種延伸搭配（加在有效穿搭上）</p><p class="muted">外套與配件屬於延伸，不計入基本有效穿搭數。</p>`;
  else if (v) {
    html = `<p><strong class="bigtext-s">${v.valid}</strong> 套有效穿搭使用這件單品${v.pending ? `，另有 ${v.pending} 套待確認` : ''}。</p>`;
    const q = r.quickFill.find((x) => x.id === g.id);
    if (q) html += `<p class="hint">補上 ${q.missing.map((f) => FIELD_LABEL[f] || f).join('、')} 後，待確認的組合就能正式評估。</p>`;
  } else html = '<p class="muted">沒有可計算的組合。</p>';
  const canAuto = !ex && ['top', 'bottom', 'onepiece', 'shoes', 'outer', 'accessory'].includes(g.category);
  el.innerHTML = `<span class="eyebrow">Outfit potential</span><h3>搭配潛力</h3>${html}${canAuto ? `<div class="btns"><button type="button" data-act="autowith">${icon('swap')}以此單品自動搭配</button></div>` : ''}`;
}

export function autoWith(gid) {
  S.ui.auto.include = [gid];
  S.ui.auto.seen = [];
  S.ui.auto.shown = 6;
  S.ui.styleTab = 'auto';
  emit('navigate', { page: 'styling' });
}

registry.fns = Object.assign(registry.fns || {}, { garmentInsightHtml, fillGarmentInsight, autoWith });
registry.actions.autostart = () => { S.ui.styleTab = 'auto'; emit('navigate', { page: 'styling' }); };
