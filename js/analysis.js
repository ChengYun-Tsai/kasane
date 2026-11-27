// KASANE. — Phase 4 Analysis: 總覽 / 風格適配 / 缺少單品 / 購物試算 / 願望清單
import * as db from './db.js';
import { S, registry, emit, hydrateImages, garmentMap, assetUrls, dropUrl } from './state.js';
import { esc, toast, uid, nowISO, storageErrorMessage, fmtPrice, checkUrl } from './util.js';
import {
  CATEGORIES, catLabel, subLabel, subsOf, COLORS, MULTI_COLOR, SEASONS, FITS, PATTERNS, FORMALITY, OCCASIONS, LIMITS,
  displayName, normaliseWishlist, wishDisplayName, CAT_BY_KEY,
} from './models.js';
import { openDialog, confirmDialog, icon, intro, section, stats, note, chipsHtml, colorDot } from './ui.js';
import { decodeFile, buildWishAssets, assetToBlob, ImageError } from './image.js';
import { openGarmentForm, openGarmentDetail } from './garment.js';
import {
  engineInput, useJob, progressHtml, STYLES, STYLE_BY_KEY, RULE_VERSION, EXCLUDE_REASON_LABEL, FIELD_LABEL,
  garmentLine, lookThumbs, sigSlots, lastMs, styleLabel,
} from './insights.js';
import { GAP_LIBRARY } from './engine/rules.js';
import { openUrlImport } from './urlimport.js';
import { libraryCandidate, wishToGarment } from './engine/gaps.js';

const U = () => S.ui.ana;
const TABS = [['overview', '總覽'], ['style', '風格適配'], ['gaps', '缺少單品'], ['sim', '購物試算'], ['wish', '願望清單']];
const OUTFIT_CATS = ['top', 'bottom', 'onepiece', 'shoes', 'outer', 'accessory'];

function anaOptions() { const u = U(); return { capsuleId: u.scope, season: u.season, occasion: u.occasion }; }
function filterRow() {
  const u = U();
  const sel = (id, ch, opts, v, label) => `<label class="mini-sel"><span class="muted">${label}</span><select id="${id}" data-change="${ch}">${opts.map(([k, l]) => `<option value="${esc(k)}" ${v === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`;
  return `<div class="selectrow ana-filters">${sel('ana-scope', 'anascope', [['all', '全部衣物'], ...S.capsules.map((c) => [c.id, `${c.name} · ${c.garmentIds.length} 件`])], u.scope, '範圍')}
    ${sel('ana-season', 'anaseason', [['', '不限季節'], ...SEASONS.map((s) => [s, s])], u.season, '季節')}
    ${sel('ana-occ', 'anaocc', [['', '不限場合'], ...OCCASIONS.map((s) => [s, s])], u.occasion, '場合')}</div>`;
}

function page() {
  const tab = S.ui.anaTab;
  const head = intro('analysis', 'Analysis', '分析', '了解衣櫥能組成多少穿搭，以及真正缺少什麼。')
    + `<div class="tabs tabs-scroll" role="tablist">${TABS.map(([k, l]) => `<button type="button" role="tab" aria-selected="${tab === k}" class="${tab === k ? 'on' : ''}" data-a="anatab" data-v="${k}">${l}</button>`).join('')}</div>`;
  if (!S.garments.length && tab !== 'wish') return head + '<div class="panel empty">衣櫥還是空的。登錄衣物後，這裡會顯示實際計算的結果。<p><button type="button" class="primary" data-a="add">＋ 新增衣物</button></p></div>';
  const body = { overview, style: styleTab, gaps: gapsTab, sim: simTab, wish: wishTab }[tab] || overview;
  return head + (tab === 'wish' ? '' : filterRow()) + body()
    + note(`演算法規則 ${esc(RULE_VERSION)}；分數與門檻為初版提案。所有計算只在這台裝置進行，不會上傳任何資料。`);
}

/* =============================== 總覽 =============================== */
function overview() {
  const j = useJob('analysis', 'analyze', engineInput(anaOptions()));
  if (j.status !== 'done') return progressHtml(j, '正在計算有效穿搭');
  const r = j.result; const c = r.counts;
  const gm = garmentMap();
  const exBy = {};
  for (const x of r.excluded) exBy[x.reason] = (exBy[x.reason] || 0) + 1;
  const catRows = OUTFIT_CATS.map((k) => [k, r.perCategory[k] || 0]);
  return stats([
    ['衣物總數', String(r.totalGarments), '件'],
    ['參與分析', String(r.participating), '件', r.excluded.length ? `${r.excluded.length} 件未參與` : ''],
    ['理論組合', String(c.theoretical), '套', '依模板排列，未評分'],
  ]) + stats([
    ['有效穿搭', String(c.valid), '套', `相似單品合併後約 ${c.validFolded} 種`],
    ['待確認', String(c.pending), '套', '資料不足，不計入有效'],
    ['延伸搭配', String(c.extOuter + c.extAccessory), '種', `外套 ${c.extOuter} · 配件 ${c.extAccessory}`],
  ])
  + (c.incomplete ? `<div class="notice">${icon('alert')}<div><strong>沒有鞋子</strong><span class="muted">${c.incomplete} 種上衣＋下身或連身組合缺少鞋子，只能算「不完整」，不計入有效穿搭。</span></div></div>` : '')
  + `<div class="section">${section('Composition', '參與分析的單品')}<div class="panel"><table class="ktable"><thead><tr><th>類別</th><th>件數</th><th>用途</th></tr></thead><tbody>
      ${catRows.map(([k, n]) => `<tr><td>${esc(catLabel(k))}</td><td>${n}</td><td class="muted">${k === 'outer' || k === 'accessory' ? '延伸（不計入基本組合）' : '基本組合'}</td></tr>`).join('')}</tbody></table>
      ${Object.keys(exBy).length ? `<p class="muted">未參與：${Object.entries(exBy).map(([k, n]) => `${esc(EXCLUDE_REASON_LABEL[k] || k)} ${n} 件`).join('、')}</p>` : ''}
      <p class="muted">上衣＋下身＋鞋子 ${c.tbs.valid}/${c.tbs.theoretical} 套有效 · 連身＋鞋子 ${c.os.valid}/${c.os.theoretical} 套有效</p></div></div>`
  + `<div class="section">${section('Most versatile', '最常搭配的單品')}${r.topItems.length ? `<div class="vlist">${r.topItems.map((x) => { const g = gm.get(x.id); return g ? `<button type="button" class="vrow" data-a="detail" data-id="${esc(g.id)}"><img data-asset="${esc(g.thumbAssetId)}" alt=""><span class="grow">${garmentLine(g)}</span><strong>${x.valid} 套</strong></button>` : ''; }).join('')}</div>` : '<div class="panel empty">目前沒有有效穿搭。</div>'}</div>`
  + (r.quickFill.length ? `<div class="section">${section('Pending data', '補資料：讓待確認變成正式結果')}<div class="vlist">${r.quickFill.map((q) => { const g = gm.get(q.id); return g ? `<div class="vrow"><img data-asset="${esc(g.thumbAssetId)}" alt=""><span class="grow">${garmentLine(g)}<br><span class="muted">缺少：${esc(q.missing.map((f) => FIELD_LABEL[f] || f).join('、'))} · 影響 ${q.pending} 套</span></span><button type="button" data-a="quickfill" data-id="${esc(g.id)}">補資料</button></div>` : ''; }).join('')}</div><p class="note">缺少的資料不會被推定。最低資料要求：主要顏色（必填），加上可判斷風格的子類別或材質／圖案，以及版型或季節其中之一（資料涵蓋 ≥ 70%）。</p></div>` : '')
  + `<p class="muted perf-line">計算 ${r.participating} 件單品、${c.theoretical} 種組合${lastMs.analyze ? ` · 約 ${lastMs.analyze} ms` : ''}</p>`;
}

/* ============================== 風格適配 ============================== */
function styleTab() {
  const input = engineInput(anaOptions());
  const a = useJob('analysis', 'analyze', input);
  const c = useJob('analysis', 'completion', input);
  if (a.status !== 'done') return progressHtml(a, '正在計算各風格的有效穿搭');
  if (c.status !== 'done') return progressHtml(c, '正在檢查核心特徵');
  const r = a.result; const gm = garmentMap();
  const featRow = (f) => {
    const st = f.status === 'met' ? ['已具備', 'ok'] : f.status === 'unknown' ? ['資料不足', 'unk'] : ['缺少', 'miss'];
    const owned = f.owned.slice(0, 3).map((id) => gm.get(id)).filter(Boolean).map((g) => esc(displayName(g))).join('、');
    const sub = f.substitutes && f.substitutes.length ? `可改用：${f.substitutes.map((x) => esc(displayName(gm.get(x.id) || { name: '?' }))).join('、')}（${esc(EXCLUDE_REASON_LABEL[f.substitutes[0].reason] || '')}）` : '';
    return `<li class="feat feat-${st[1]}"><span class="feat-st">${st[0]}</span><span class="grow">${esc(f.label)} <span class="muted">· 權重 ${f.weight}</span>${owned ? `<br><span class="muted">${owned}${f.owned.length > 3 ? ` 等 ${f.owned.length} 件` : ''}</span>` : ''}${f.status === 'unknown' ? `<br><span class="muted">${f.unknownIds.length} 件資料不足，無法判斷</span>` : ''}${sub ? `<br><span class="muted">${sub}</span>` : ''}</span></li>`;
  };
  const cards = STYLES.map((s) => {
    const comp = c.result.find((x) => x.key === s.key);
    const bs = r.byStyle[s.key];
    return `<article class="panel stylecard">
      <div class="row"><div><span class="eyebrow">${esc(s.en)}</span><h3>${esc(s.label)}</h3></div><div class="bigtext">${comp.completion}<small class="unit">%</small></div></div>
      <div class="bar" role="img" aria-label="核心特徵完成度 ${comp.completion}%"><span style="width:${comp.completion}%"></span></div>
      <p class="muted">${esc(s.summary)}</p>
      <p><strong>${bs.valid}</strong> 套有效穿搭${bs.pending ? ` · ${bs.pending} 套待確認` : ''}${comp.unknown ? ` · ${comp.unknown}% 特徵資料不足` : ''}</p>
      <ul class="feats">${comp.features.map(featRow).join('')}</ul>
      ${bs.best.length ? `<div class="reps"><span class="eyebrow">Representative</span>${bs.best.map((b) => lookThumbs(sigSlots(b.sig))).join('')}</div>` : ''}
      <div class="btns"><button type="button" data-a="stylelooks" data-v="${s.key}">查看${esc(s.label)}穿搭</button><button type="button" class="smalllink" data-a="stylegaps" data-v="${s.key}">缺少什麼？</button></div>
    </article>`;
  }).join('');
  return `<p class="muted">完成度＝已具備的核心特徵權重加總；各風格的有效穿搭可能重疊，整體有效數以聯集計算，不是加總。標籤只是判斷依據之一。</p><div class="stylegrid">${cards}</div>`;
}

/* ============================== 缺少單品 ============================== */
function gapsTab() {
  const u = U();
  const focusChips = chipsHtml([['', '所有風格'], ...STYLES.map((s) => [s.key, s.label])], u.focus, 'anafocus', { name: '分析風格' }).replace(/data-act=/g, 'data-a=');
  const j = useJob('analysis', 'gaps', engineInput(anaOptions()), u.focus ? { style: u.focus, limit: 6 } : { limit: 6 });
  if (j.status !== 'done') return `<div class="section">${focusChips}</div>` + progressHtml(j, '正在模擬候選單品');
  const r = j.result; const gm = garmentMap();
  const fixes = r.dataFixes.length ? `<div class="section">${section('Use what you own', '先用現有單品')}<div class="vlist">${r.dataFixes.slice(0, 8).map((f) => {
    const gs = f.ids.map((id) => gm.get(id)).filter(Boolean);
    const gain = f.type === 'substitute' ? (f.deltaIfEnabled[0] ? `，啟用後 +${f.deltaIfEnabled[0]} 套` : f.extIfEnabled && f.extIfEnabled[0] ? `，可延伸 ${f.extIfEnabled[0]} 種` : '') : '';
    return `<div class="vrow"><span class="grow"><strong>${esc(f.styleLabel)} · ${esc(f.feature)}</strong><br><span class="muted">${f.type === 'substitute' ? `你已有：${gs.map((g) => esc(displayName(g))).join('、')}（目前${esc(EXCLUDE_REASON_LABEL[f.reasons[0]] || '未參與')}；建議：${esc(f.actions[0])}${gain}）` : `${gs.map((g) => esc(displayName(g))).join('、')} 資料不足，補齊後才能判斷（不會假定符合）`}</span></span>${gs[0] ? `<button type="button" data-a="${f.type === 'substitute' ? 'detail' : 'quickfill'}" data-id="${esc(gs[0].id)}">${f.type === 'substitute' ? '查看' : '補資料'}</button>` : ''}</div>`;
  }).join('')}</div></div>` : '';
  const card = (s) => {
    const sim = s.similarExisting.map((id) => gm.get(id)).filter(Boolean);
    const a = s.assumptions;
    const inWish = S.wishlist.some((w) => w.status === 'wanted' && w.gapKey === s.key);
    const wishFor = S.wishlist.find((w) => w.status === 'wanted' && w.gapKey === s.key);
    const inSim = S.ui.sim.gaps.includes(s.key) || (wishFor && S.ui.sim.wish.includes(wishFor.id));
    return `<article class="panel gapcard">
      <div class="row"><div class="min0"><span class="eyebrow">${esc(catLabel(s.category))} · ${esc(subLabel(s.category, s.subcategory))}</span><h3>${colorDot(s.color.hex)} ${esc(s.name)}</h3></div>
        ${s.target ? `<div class="gapnum"><strong>+${s.deltaTarget}</strong><small>${esc(STYLE_BY_KEY[s.target].label)}穿搭</small><span class="muted">整體 +${s.deltaValid}</span>${s.deltaExtension ? `<span class="muted">外套延伸 +${s.deltaExtension}</span>` : ''}</div>`
          : `<div class="gapnum"><strong>+${s.deltaValid}</strong><small>有效穿搭</small>${s.deltaExtension ? `<span class="muted">延伸 +${s.deltaExtension}</span>` : ''}</div>`}</div>
      <p>${esc(s.reason)}</p>
      ${s.styleGains.length ? `<ul class="plain gains">${s.styleGains.slice(0, 3).map((g) => `<li>${esc(g.label)}：完成度 ${g.before}% → ${g.after}%${g.deltaValid ? ` · +${g.deltaValid} 套` : ''}</li>`).join('')}</ul>` : ''}
      ${s.examples.length ? `<div class="reps"><span class="eyebrow">New outfits</span>${s.examples.map((e) => lookThumbs(e.slots, { extraLabel: s.name })).join('')}</div>` : ''}
      ${sim.length ? `<p class="muted">相似的現有單品：${sim.map((g) => esc(displayName(g))).join('、')}（顏色不同，已確認不是重複）</p>` : ''}
      <p class="hint">試算假設：${[a.fit && `版型 ${a.fit}`, a.seasons && a.seasons.length && `季節 ${a.seasons.join('')}`, a.formality && `正式程度 ${a.formality}`, a.material && `材質 ${a.material}`, a.pattern].filter(Boolean).map(esc).join('、')}。這是通用規格，不是特定商品。</p>
      <div class="btns"><button type="button" data-a="gapwish" data-v="${esc(s.key)}" ${inWish ? 'disabled' : ''}>${inWish ? '已在願望清單' : '加入願望清單'}</button><button type="button" data-a="gapsim" data-v="${esc(s.key)}">${inSim ? '已加入試算 ↗' : '加入購物試算'}</button></div>
    </article>`;
  };
  return `<div class="section">${focusChips}</div>`
    + (r.message ? `<div class="notice ok" role="status">${icon('check')}<div><strong>${esc(r.noPurchaseNeeded ? '目前不需要額外購買' : '提醒')}</strong><span class="muted">${esc(r.message)}</span></div></div>` : '')
    + fixes
    + (r.suggestions.length ? `<div class="section">${section('Suggestions', '補足建議（依改善幅度排序）')}<div class="gapgrid">${r.suggestions.map(card).join('')}</div></div>` : '')
    + `<p class="note">建議來自獨立的通用單品特徵庫（${GAP_LIBRARY.length} 種規格），每個候選都實際加入計算：Δ 有效穿搭＝加入後新增、且至少使用一件新單品的有效組合。已排除與現有單品相同類型與色系的重複建議。</p>`;
}

/* ============================== 購物試算 ============================== */
function simCandidates() {
  // A gap spec that is already in the wishlist is simulated once, from the wishlist record.
  const wanted = S.wishlist.filter((w) => w.status === 'wanted');
  const wishByGap = new Map(wanted.filter((w) => w.gapKey).map((w) => [w.gapKey, w]));
  const ids = new Set(S.ui.sim.wish);
  for (const k of S.ui.sim.gaps) if (wishByGap.has(k)) ids.add(wishByGap.get(k).id);
  const wishes = wanted.filter((w) => ids.has(w.id));
  const gaps = S.ui.sim.gaps.filter((k) => !wishByGap.has(k)).map((k) => GAP_LIBRARY.find((x) => x.key === k)).filter(Boolean);
  return [...wishes.map(wishToGarment), ...gaps.map((g) => libraryCandidate(g, S.profile.id))];
}
function simTab() {
  const wanted = S.wishlist.filter((w) => w.status === 'wanted');
  const picker = `<div class="panel"><span class="eyebrow">Candidates</span><h3>選擇要試算的單品</h3>
    ${wanted.length ? `<div class="chips">${wanted.map((w) => { const on = S.ui.sim.wish.includes(w.id); return `<button type="button" class="${on ? 'active' : ''}" aria-pressed="${on}" data-a="simwish" data-id="${esc(w.id)}">${w.primaryColor ? colorDot(w.primaryColor.hex, w.primaryColor.multi) : ''}${esc(wishDisplayName(w))}${w.price !== null ? ` · ${esc(fmtPrice(w.price))}` : ''}</button>`; }).join('')}</div>` : '<p class="muted">願望清單是空的。可以在「願望清單」新增，或從「缺少單品」加入。</p>'}
    ${S.ui.sim.gaps.length ? `<p class="muted">來自缺少單品建議：</p><div class="chips">${S.ui.sim.gaps.map((k) => { const g = GAP_LIBRARY.find((x) => x.key === k); return g ? `<button type="button" class="active" data-a="simgaprm" data-v="${esc(k)}" aria-label="移除 ${esc(g.name)}">${esc(g.name)} ${icon('close')}</button>` : ''; }).join('')}</div>` : ''}
  </div>`;
  const cands = simCandidates();
  if (!cands.length) return picker + '<div class="panel empty">選擇一件或多件候選單品後，會比較加入前後的實際有效穿搭差集。</div>';
  const j = useJob('analysis', 'simulate', engineInput(anaOptions()), { candidates: cands });
  if (j.status !== 'done') return picker + progressHtml(j, '正在試算');
  const r = j.result; const gm = garmentMap();
  const nameOf = (id) => {
    const c = cands.find((x) => x.id === id);
    if (c) return c.name || (c._wish ? wishDisplayName(S.wishlist.find((w) => w.id === c._wish) || {}) : '');
    const g = id.startsWith('gap:') ? GAP_LIBRARY.find((x) => `gap:${x.key}` === id) : null;
    return g ? g.name : '';
  };
  const warn = r.warnings.map((w) => w.type === 'similar-owned'
    ? `「${esc(nameOf(w.id))}」和你已有的 ${w.ids.map((id) => esc(displayName(gm.get(id) || { name: '?' }))).join('、')} 類型與色系相近`
    : `「${esc(nameOf(w.id))}」和「${esc(nameOf(w.ids[0]))}」彼此相似`);
  const pr = r.price;
  return picker
    + stats([['目前有效', String(r.before.valid), '套'], ['加入後', String(r.after.valid), '套'], ['新增 Δ', `+${r.delta}`, '套', r.candidateCount > 1 ? `${r.candidateCount} 件：各別加總 ${r.sumOfIndividual}，合併計算 ${r.delta}` : '1 件候選']])
    + (r.assumptions.addedToCapsule ? `<p class="muted">假設：候選單品會加入目前的膠囊「${esc((S.capsules.find((c) => c.id === r.assumptions.addedToCapsule) || {}).name || '')}」。</p>` : '')
    + (r.merged.length ? `<p class="muted">同一購買項目只計算一次：${r.merged.map((m) => esc(nameOf(m.id) || '缺口建議')).join('、')} 已在願望清單，以願望清單資料試算。</p>` : '')
    + (warn.length ? `<div class="notice">${icon('alert')}<div><strong>相似單品提醒</strong><span class="muted">${warn.join('；')}</span></div></div>` : '')
    + `<div class="section"><div class="panel"><table class="ktable"><thead><tr><th>候選</th><th>單獨加入</th></tr></thead><tbody>${r.perCandidate.map((x) => `<tr><td>${esc(nameOf(x.id))}</td><td>${x.excluded ? `<span class="muted">不參與（${esc(EXCLUDE_REASON_LABEL[x.excluded] || x.excluded)}）</span>` : `+${x.deltaValid}`}</td></tr>`).join('')}</tbody></table>
      <table class="ktable"><thead><tr><th>風格</th><th>有效穿搭</th><th>核心特徵完成度</th></tr></thead><tbody>${r.byStyle.map((s) => `<tr><td>${esc(s.label)}</td><td>${s.before} → ${s.after}${s.delta ? ` <strong>+${s.delta}</strong>` : ''}</td><td>${s.completionBefore}% → ${s.completionAfter}%</td></tr>`).join('')}</tbody></table></div></div>`
    + `<div class="section">${section('Budget', '價格')}<div class="panel"><p>合計 <strong>${esc(fmtPrice(pr.total))}</strong>${pr.unknownPrice ? `（${pr.unknownPrice} 件未填價格，未計入）` : ''}</p><p>${pr.costPerNew !== null ? `每套新增有效穿搭約 <strong>${esc(fmtPrice(pr.costPerNew))}</strong>` : `<span class="muted">${esc(pr.note)}</span>`}</p></div></div>`
    + (r.examples.length ? `<div class="section">${section('New outfits', '新增的穿搭範例')}<div class="reps">${r.examples.map((e) => lookThumbs(e.slots, { extraLabel: [e.slots.top, e.slots.bottom, e.slots.onepiece, e.slots.shoes].filter((id) => id && !gm.has(id)).map(nameOf).join('＋') })).join('')}</div></div>` : '')
    + '<p class="note">試算只在記憶體中計算，不會把候選單品加入衣櫥；願望清單也不會被當成已擁有的衣物。</p>';
}

/* ============================== 願望清單 ============================== */
function wishCard(w) {
  const g = w.purchasedGarmentId ? garmentMap().get(w.purchasedGarmentId) : null;
  const url = w.sourceUrl ? checkUrl(w.sourceUrl) : null;
  return `<article class="wish ${w.status}">
    <div class="wish-img">${w.thumbAssetId ? `<img data-asset="${esc(w.thumbAssetId)}" alt="${esc(wishDisplayName(w))}">` : `<span class="cph">${w.primaryColor ? colorDot(w.primaryColor.hex, w.primaryColor.multi) : icon('image')}</span>`}</div>
    <div class="info"><span class="eyebrow">${esc(catLabel(w.category))}${w.subcategory ? ` · ${esc(subLabel(w.category, w.subcategory))}` : ''}${w.source === 'gap' ? ' · 來自缺口分析' : ''}</span>
      <h3>${esc(wishDisplayName(w))}</h3>
      <p class="muted">${w.price !== null ? esc(fmtPrice(w.price)) : '未填價格'}${url && url.ok && url.value ? ` · <a href="${esc(url.value)}" target="_blank" rel="noopener noreferrer nofollow" class="url">來源 ↗</a>` : ''}</p>
      ${w.status === 'purchased' ? `<p><span class="pill">已購入</span> ${g ? `<button type="button" class="smalllink" data-a="detail" data-id="${esc(g.id)}">${esc(displayName(g))}</button>` : '<span class="muted">對應衣物已刪除</span>'}</p>` : ''}
      <div class="row">${w.status === 'wanted' ? `<button type="button" class="primary" data-a="wishbuy" data-id="${esc(w.id)}">購入</button><button type="button" data-a="simwish" data-id="${esc(w.id)}" data-go="1">試算</button>` : ''}<button type="button" data-a="wishedit" data-id="${esc(w.id)}">編輯</button><button type="button" class="danger-outline" data-a="wishdel" data-id="${esc(w.id)}" aria-label="刪除 ${esc(wishDisplayName(w))}">${icon('trash')}</button></div>
    </div></article>`;
}
function wishTab() {
  const wanted = S.wishlist.filter((w) => w.status === 'wanted');
  const bought = S.wishlist.filter((w) => w.status === 'purchased');
  const total = wanted.reduce((n, w) => n + (w.price || 0), 0);
  return `<div class="row section"><p class="muted">${wanted.length} 件想要${total ? ` · 合計 ${esc(fmtPrice(total))}` : ''}。願望清單不會計入衣櫥與有效穿搭。</p><button type="button" class="primary" data-a="wishnew">${icon('plus')}新增</button></div>`
    + (wanted.length ? `<div class="wishlist">${wanted.map(wishCard).join('')}</div>` : '<div class="panel empty">還沒有想要的單品。可以從「缺少單品」的建議加入，或自行新增。</div>')
    + (bought.length ? `<div class="section">${section('Purchased', '已購入')}<div class="wishlist">${bought.map(wishCard).join('')}</div></div>` : '');
}

/* ---- wishlist form ---- */
function openWishForm(item = null, preset = null) {
  const pid = S.profile.id; const gen = S.gen;
  const src = item || preset || {};
  const d = {
    category: src.category || null, subcategory: src.subcategory || null, primaryColor: src.primaryColor || null,
    fit: src.fit || null, pattern: src.pattern || null, formality: src.formality || null, seasons: [...(src.seasons || [])],
  };
  const img = { decoded: null, removed: false };
  const body = () => `
    <div class="field"><label for="w-name">名稱 <span class="opt">選填</span></label><input id="w-name" maxlength="${LIMITS.name}" value="${esc(src.name || '')}"></div>
    <div class="field"><label>類別 <em class="req">必填</em></label>${chipsHtml(CATEGORIES.map((c) => [c.key, c.label]), d.category, 'wcat', { name: '類別' })}<p class="field-error" id="err-wcat"></p></div>
    ${d.category ? `<div class="field"><label for="w-sub">子類別</label><select id="w-sub"><option value="">未指定</option>${subsOf(d.category).map((s) => `<option value="${esc(s.key)}" ${s.key === d.subcategory ? 'selected' : ''}>${esc(s.label)}</option>`).join('')}</select></div>` : ''}
    <div class="field"><label>主要顏色 <span class="opt">試算需要</span></label><div class="swatches">${[...COLORS, MULTI_COLOR].map((c) => { const on = d.primaryColor && d.primaryColor.name === c.name; return `<button type="button" class="sw ${on ? 'on' : ''}" aria-pressed="${on}" data-act="wcolor" data-name="${esc(c.name)}" data-hex="${esc(c.hex)}" data-multi="${c.multi ? 1 : 0}">${colorDot(c.hex, c.multi)}<span>${esc(c.name)}</span></button>`; }).join('')}</div></div>
    <div class="field"><label>版型</label>${chipsHtml(FITS.map((x) => [x, x]), d.fit, 'wfit')}</div>
    <div class="field"><label>季節</label>${chipsHtml(SEASONS.map((x) => [x, x]), d.seasons, 'wseason', { multi: true })}</div>
    <div class="field"><label>正式程度</label>${chipsHtml(FORMALITY.map((x) => [x, x]), d.formality, 'wform')}</div>
    <div class="field"><label>圖案</label>${chipsHtml(PATTERNS.map((x) => [x, x]), d.pattern, 'wpat')}</div>
    <div class="grid2"><div class="field"><label for="w-mat">材質</label><input id="w-mat" maxlength="${LIMITS.material}" value="${esc(src.material || '')}"></div>
    <div class="field"><label for="w-price">價格（NT$）</label><input id="w-price" inputmode="decimal" maxlength="14" value="${src.price !== null && src.price !== undefined ? esc(src.price) : ''}"><p class="field-error" id="err-wprice"></p></div></div>
    <div class="field"><label for="w-url">商品網址 <span class="opt">選填</span></label><input id="w-url" type="url" inputmode="url" maxlength="2048" value="${esc(src.sourceUrl || '')}" placeholder="https://"><p class="field-error" id="err-wurl"></p><button type="button" class="smalllink" data-act="wurlimp">從商品網址匯入（網站允許時）</button></div>
    <div class="field"><label>參考圖片 <span class="opt">選填，只存在本機</span></label><div id="w-img">${imgHtml()}</div><input type="file" id="w-file" accept="image/*" hidden></div>
    <div class="field"><label for="w-notes">備註</label><textarea id="w-notes" rows="2" maxlength="500">${esc(src.notes || '')}</textarea></div>`;
  function imgHtml() {
    if (img.decoded) return `<p class="muted">已選擇新圖片（${img.decoded.originalWidth}×${img.decoded.originalHeight}）</p><button type="button" data-act="wpick">更換</button>`;
    if (item && item.thumbAssetId && !img.removed) return `<img data-asset="${esc(item.thumbAssetId)}" alt="" class="wish-prev"><div class="btns"><button type="button" data-act="wpick">更換</button><button type="button" class="danger-outline" data-act="wnoimg">移除圖片</button></div>`;
    return `<button type="button" data-act="wpick">${icon('image')}選擇圖片</button>`;
  }
  const keep = () => ({ name: h.el.querySelector('#w-name').value, material: h.el.querySelector('#w-mat').value, price: h.el.querySelector('#w-price').value, sourceUrl: h.el.querySelector('#w-url').value, notes: h.el.querySelector('#w-notes').value, subcategory: h.el.querySelector('#w-sub') ? h.el.querySelector('#w-sub').value || null : d.subcategory });
  const redraw = () => { const k = keep(); Object.assign(src, k); d.subcategory = k.subcategory; h.body.innerHTML = body(); bindFile(); hydrateImages(h.el); };
  const tog = (arr, v) => { const i = arr.indexOf(v); if (i >= 0) arr.splice(i, 1); else arr.push(v); };
  const h = openDialog({
    title: item ? '編輯願望清單' : '加入願望清單', size: 'md', cls: 'kdlg-wish', body: body(),
    footer: '<button type="button" data-act="cancel">取消</button><button type="button" class="primary" data-act="save">儲存</button>',
    actions: {
      cancel: () => h.close(),
      wcat: (t) => { d.category = t.dataset.v; if (!subsOf(d.category).some((s) => s.key === d.subcategory)) { d.subcategory = null; } const k = keep(); k.subcategory = d.subcategory; Object.assign(src, k); h.body.innerHTML = body(); bindFile(); hydrateImages(h.el); },
      wcolor: (t) => { d.primaryColor = { name: t.dataset.name, hex: t.dataset.hex, multi: t.dataset.multi === '1' }; redraw(); },
      wfit: (t) => { d.fit = d.fit === t.dataset.v ? null : t.dataset.v; redraw(); },
      wform: (t) => { d.formality = d.formality === t.dataset.v ? null : t.dataset.v; redraw(); },
      wpat: (t) => { d.pattern = d.pattern === t.dataset.v ? null : t.dataset.v; redraw(); },
      wseason: (t) => { tog(d.seasons, t.dataset.v); redraw(); },
      wpick: () => h.el.querySelector('#w-file').click(),
      wnoimg: () => { img.removed = true; img.decoded = null; redraw(); },
      wurlimp: () => openUrlImport({ target: 'wish', initial: h.el.querySelector('#w-url').value, onResult: async (r) => {
        const k = keep();
        if (!k.sourceUrl.trim() && r.sourceUrl) k.sourceUrl = r.sourceUrl;
        if (!k.name.trim() && r.name) k.name = r.name;
        if (!k.price.trim() && r.price !== null && r.price !== undefined) k.price = String(r.price);
        Object.assign(src, k);
        if (r.imageBlob) { try { img.decoded = await decodeFile(r.imageBlob); img.removed = false; } catch (err) { toast(err instanceof ImageError ? err.message : '商品圖片無法使用', 'error'); } }
        h.body.innerHTML = body(); bindFile(); hydrateImages(h.el);
        toast(r.keepOnly ? '已保留網址' : '已帶入可讀取的資料（只填空白欄位）');
      } }),
      save: async (t) => {
        const k = keep();
        const raw = { ...(item || {}), ...k, ...d, subcategory: k.subcategory, id: item ? item.id : uid(), source: item ? item.source : preset && preset.source ? preset.source : 'manual', gapKey: item ? item.gapKey : preset ? preset.gapKey : '', status: item ? item.status : 'wanted', purchasedGarmentId: item ? item.purchasedGarmentId : null, purchasedAt: item ? item.purchasedAt : null, createdAt: item ? item.createdAt : nowISO(), updatedAt: nowISO() };
        if (img.removed && !img.decoded) { raw.imageAssetId = null; raw.thumbAssetId = null; }
        const res = normaliseWishlist(raw, pid);
        h.el.querySelector('#err-wcat').textContent = res.errors.category || '';
        h.el.querySelector('#err-wprice').textContent = res.errors.price || '';
        h.el.querySelector('#err-wurl').textContent = res.errors.sourceUrl || '';
        if (!res.ok) { toast('請修正標示的欄位', 'error'); return; }
        t.disabled = true; h.setBusy(true);
        try {
          let newAssets = []; let remove = [];
          if (img.decoded) {
            const built = await buildWishAssets(pid, img.decoded.canvas, img.decoded.hasAlpha);
            newAssets = [built.main, built.thumb];
            res.value.imageAssetId = built.main.id; res.value.thumbAssetId = built.thumb.id;
          }
          if (item && (img.decoded || img.removed)) remove = [item.imageAssetId, item.thumbAssetId].filter(Boolean);
          if (gen !== S.gen) throw Object.assign(new Error('已切換衣櫥，儲存已取消'), { name: 'ProfileMismatch' });
          await db.saveWishlist(pid, res.value, newAssets, remove);
          remove.forEach(dropUrl);
          h.setBusy(false); await h.close(true);
          toast(item ? '已更新願望清單' : `已加入願望清單：${wishDisplayName(res.value)}`);
          emit('data');
        } catch (e) { h.setBusy(false); t.disabled = false; toast(e instanceof ImageError ? e.message : storageErrorMessage(e), 'error'); }
      },
    },
  });
  function bindFile() {
    const f = h.el.querySelector('#w-file');
    f.addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      try { img.decoded = await decodeFile(file); img.removed = false; redraw(); } catch (err) { toast(err instanceof ImageError ? err.message : '無法讀取此圖片', 'error'); }
    });
  }
  bindFile();
  hydrateImages(h.el);
}

async function purchase(w) {
  if (w.status === 'purchased') { toast('此項目已購入'); return; }
  let blob = null;
  if (w.imageAssetId) {
    try { const rec = await db.getAsset(S.profile.id, w.imageAssetId); blob = rec ? assetToBlob(rec) : null; } catch (_) { blob = null; }
  }
  const prefill = { ...w, name: w.name || '', price: w.price, notes: w.notes || '' };
  openGarmentForm({ prefill, purchaseWishId: w.id, prefillImageBlob: blob });
}

function addGapToWish(key) {
  const g = GAP_LIBRARY.find((x) => x.key === key);
  if (!g) return;
  if (S.wishlist.some((w) => w.status === 'wanted' && w.gapKey === key)) { toast('已在願望清單'); return; }
  openWishForm(null, { name: g.name, category: g.category, subcategory: g.subcategory, primaryColor: { name: g.color[0], hex: g.color[1] }, fit: g.fit || null, pattern: g.pattern, formality: g.formality, seasons: g.seasons, material: g.material, source: 'gap', gapKey: key, price: null });
}

/* ------------------------------ registration ------------------------------ */
registry.pages.analysis = page;
registry.fns = Object.assign(registry.fns || {}, { openWishForm });
registry.after.analysis = (root) => hydrateImages(root);
const re = () => emit('render');
Object.assign(registry.actions, {
  anatab: (t) => { S.ui.anaTab = t.dataset.v; re(); },
  anafocus: (t) => { U().focus = t.dataset.v; re(); },
  quickfill: (t) => { const g = S.garments.find((x) => x.id === t.dataset.id); if (g) openGarmentForm({ garment: g }); },
  stylelooks: (t) => { S.ui.auto.style = t.dataset.v; S.ui.auto.seen = []; S.ui.auto.shown = 6; S.ui.styleTab = 'auto'; emit('navigate', { page: 'styling' }); },
  stylegaps: (t) => { U().focus = t.dataset.v; S.ui.anaTab = 'gaps'; re(); },
  gapwish: (t) => addGapToWish(t.dataset.v),
  gapsim: (t) => {
    const k = t.dataset.v;
    const w = S.wishlist.find((x) => x.status === 'wanted' && x.gapKey === k);
    if (w) { if (!S.ui.sim.wish.includes(w.id)) S.ui.sim.wish.push(w.id); } // already a wish: use the wish (no double count)
    else if (!S.ui.sim.gaps.includes(k)) S.ui.sim.gaps.push(k);
    S.ui.anaTab = 'sim'; re();
  },
  simgaprm: (t) => { S.ui.sim.gaps = S.ui.sim.gaps.filter((k) => k !== t.dataset.v); re(); },
  simwish: (t) => { const id = t.dataset.id; const a = S.ui.sim.wish; if (t.dataset.go) { if (!a.includes(id)) a.push(id); S.ui.anaTab = 'sim'; } else if (a.includes(id)) S.ui.sim.wish = a.filter((x) => x !== id); else a.push(id); re(); },
  wishnew: () => openWishForm(),
  wishedit: (t) => { const w = S.wishlist.find((x) => x.id === t.dataset.id); if (w) openWishForm(w); },
  wishbuy: (t) => { const w = S.wishlist.find((x) => x.id === t.dataset.id); if (w) purchase(w); },
  wishdel: async (t) => {
    const w = S.wishlist.find((x) => x.id === t.dataset.id); if (!w) return;
    const ok = await confirmDialog({ title: '刪除這個願望清單項目？', danger: true, confirmLabel: '刪除', message: `<p>「${esc(wishDisplayName(w))}」會從願望清單刪除${w.status === 'purchased' ? '；已加入衣櫥的衣物不受影響' : ''}。</p>` });
    if (!ok) return;
    try { await db.deleteWishlist(S.profile.id, w.id); if (w.thumbAssetId) dropUrl(w.thumbAssetId); toast('已刪除'); emit('data'); } catch (e) { toast(storageErrorMessage(e), 'error'); }
  },
});
Object.assign(registry.changes, {
  anascope: (t) => { U().scope = t.value; re(); },
  anaseason: (t) => { U().season = t.value; re(); },
  anaocc: (t) => { U().occasion = t.value; re(); },
});
void CAT_BY_KEY; void assetUrls; void openGarmentDetail; void styleLabel;
