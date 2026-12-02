// KASANE. — Phase 4 engine algorithm tests (Node ≥ 18, no dependencies)
// Usage: node tests/engine_test.mjs [--json docs/test-results-engine.json] [--validation docs/ENGINE_VALIDATION.md]
import { writeFileSync } from 'node:fs';
import { analyze, recommend, buildContext, evaluateCombo, forEachCombo, signatureOf, evaluateOutfitRecord, ENGINE_VERSION } from '../js/engine/engine.js';
import { gapAnalysis, simulatePurchase, styleCompletion, wishToGarment, libraryCandidate } from '../js/engine/gaps.js';
import { analyze as analyzeRaw } from '../js/engine/engine.js';
import { colorHarmony, colorFeatures } from '../js/engine/color.js';
import { STYLES, RULE_VERSION, THRESHOLD, GAP_LIBRARY } from '../js/engine/rules.js';
import { G, PID, PID2, caseA, caseB, caseC, wardrobe30, syntheticWardrobe, idFor } from './engine_fixtures.mjs';

const args = process.argv.slice(2);
const argVal = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const results = [];
let current = null;
function test(id, name, fn) {
  current = { id, name, checks: [], ok: true, notes: [] };
  const t0 = performance.now();
  try { fn(); } catch (e) { current.ok = false; current.checks.push(`EXCEPTION ${e.stack}`); }
  current.ms = Math.round(performance.now() - t0);
  results.push(current);
  console.log(`${current.ok ? 'PASS' : 'FAIL'} ${id} ${name}${current.ok ? '' : `\n   ${current.checks.filter((c) => c.startsWith('✗') || c.startsWith('EXC')).join('\n   ')}`}`);
}
function check(cond, msg) { current.checks.push(`${cond ? '✓' : '✗'} ${msg}`); if (!cond) current.ok = false; }
function eq(a, b, msg) { check(JSON.stringify(a) === JSON.stringify(b), `${msg} (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`); }
const note = (s) => current.notes.push(s);
const P = (garments, options = {}, extra = {}) => ({ garments, options: { profileId: PID, ...options }, ...extra });

/** Brute-force valid signature set (independent of analyze()). */
function validSet(input, styleIdx = -1) {
  const ctx = buildContext({ ...input, options: { ...(input.options || {}), includeIds: [] } });
  const set = new Set();
  forEachCombo(ctx, (r) => { const e = evaluateCombo(r, ctx); const st = styleIdx >= 0 ? e.styleStatus[styleIdx] : e.status; if (st === 'valid') set.add(signatureOf(r)); });
  return set;
}
const K = () => wardrobe30().filter((g) => g.label.startsWith('K'));
const byLabel = (list) => Object.fromEntries(list.map((g) => [g.label, g]));

/* ------------------------------------------------------------------------- */
test('E01', '3×2×2 = 12 theoretical combinations', () => {
  const a = analyze(P(K()));
  eq(a.counts.theoretical, 12, 'theoretical');
  eq(a.counts.tbs.theoretical, 12, 'top-bottom-shoes theoretical');
  check(a.counts.valid + a.counts.pending + a.counts.rejected === 12, 'valid + pending + rejected = 12');
  eq(a.participating, 7, 'participating garments');
  note(`valid ${a.counts.valid} / pending ${a.counts.pending} / rejected ${a.counts.rejected}`);
});

test('E02', 'Δ of one new item equals |B \\ A| (independent recount)', () => {
  const base = wardrobe30();
  const cand = G('N', 1, 'top', 'knit', '炭灰', { fit: '合身', material: '羊毛', price: 1980 });
  const A = validSet(P(base));
  const B = validSet(P([...base, cand]));
  const diff = [...B].filter((s) => !A.has(s));
  check([...A].every((s) => B.has(s)), 'A ⊆ B (existing combos unchanged)');
  const sim = simulatePurchase(P(base), [cand]);
  eq(sim.delta, diff.length, 'simulatePurchase.delta = |B \\ A|');
  eq(sim.before.valid, A.size, 'before = |A|');
  eq(sim.after.valid, B.size, 'after = |B|');
  check(diff.every((s) => s.includes(cand.id)), 'every new combo contains the candidate');
  note(`|A|=${A.size} |B|=${B.size} Δ=${diff.length}`);
});

test('E03', 'multiple candidates are recomputed jointly', () => {
  const base = wardrobe30();
  const c1 = G('N', 2, 'top', 'shirt', '白色', { fit: '寬鬆', material: '棉', price: 1200 });
  const c2 = G('N', 3, 'bottom', 'pleated', '米白', { fit: '寬鬆', material: '聚酯纖維', price: 1500 });
  const c3 = G('N', 4, 'shoes', 'boots', '深棕', { material: '皮革', price: 3200 });
  const A = validSet(P(base));
  const B = validSet(P([...base, c1, c2, c3]));
  const sim = simulatePurchase(P(base), [c1, c2, c3]);
  eq(sim.delta, [...B].filter((s) => !A.has(s)).length, 'joint Δ = |B \\ A|');
  const cross = [...B].filter((s) => !A.has(s) && [c1, c2, c3].filter((c) => s.includes(c.id)).length >= 2).length;
  eq(sim.delta - sim.sumOfIndividual, cross, 'joint − Σ individual = combos using ≥ 2 new pieces');
  check(cross > 0, 'some new combos use two or more new pieces');
  eq(sim.price.total, 5900, 'total price');
  check(Number.isFinite(sim.price.costPerNew) && sim.price.costPerNew > 0, `cost per new outfit is finite (${sim.price.costPerNew})`);
  note(`Δ joint ${sim.delta}, Σ individual ${sim.sumOfIndividual}, cross ${cross}`);
});

test('E04', 'overall valid = union over styles (never a sum)', () => {
  const inp = P(wardrobe30());
  const a = analyze(inp);
  const union = new Set();
  let sum = 0;
  STYLES.forEach((s, i) => { const v = validSet(inp, i); sum += v.size; v.forEach((x) => union.add(x)); eq(a.byStyle[s.key].valid, v.size, `byStyle ${s.key}`); });
  eq(a.counts.valid, union.size, 'counts.valid = |∪ style sets|');
  check(sum > union.size, `Σ per style (${sum}) > union (${union.size}) — styles overlap`);
});

test('E05', 'one-piece template counting', () => {
  const w = wardrobe30();
  const a = analyze(P(w));
  const ones = w.filter((g) => g.category === 'onepiece').length;
  const shoes = w.filter((g) => g.category === 'shoes').length;
  eq(a.counts.os.theoretical, ones * shoes, 'onepiece × shoes');
  check(a.counts.os.valid > 0, `some one-piece outfits valid (${a.counts.os.valid})`);
  eq(a.counts.tbs.theoretical + a.counts.os.theoretical, a.counts.theoretical, 'templates sum to theoretical');
});

test('E06', 'no shoes → incomplete, never valid', () => {
  const w = wardrobe30().filter((g) => g.category !== 'shoes');
  const a = analyze(P(w));
  eq(a.counts.valid, 0, 'valid');
  eq(a.counts.theoretical, 0, 'theoretical');
  const tops = w.filter((g) => g.category === 'top' && g.status === 'active' && g.analysis.includeInOutfits).length;
  const bottoms = w.filter((g) => g.category === 'bottom' && g.status === 'active' && g.analysis.includeInOutfits).length;
  const ones = w.filter((g) => g.category === 'onepiece').length;
  eq(a.counts.incomplete, tops * bottoms + ones, 'incomplete = tops×bottoms + onepieces');
  const r = recommend(P(w));
  check(r.items.length === 0 && /鞋/.test(r.reasonIfEmpty), `explains missing shoes: ${r.reasonIfEmpty}`);
});

test('E07', 'outer & accessories are extensions, not base counts', () => {
  const w = wardrobe30();
  const noExt = w.filter((g) => g.category !== 'outer' && g.category !== 'accessory');
  const a = analyze(P(w)); const b = analyze(P(noExt));
  eq(a.counts.valid, b.counts.valid, 'valid unchanged by outers/accessories');
  eq(a.counts.theoretical, b.counts.theoretical, 'theoretical unchanged');
  check(a.counts.extOuter > 0, `outer extensions counted separately (${a.counts.extOuter})`);
  check(a.counts.extAccessory > 0, `accessory extensions counted separately (${a.counts.extAccessory})`);
  eq(b.counts.extOuter, 0, 'no outers → 0 outer extensions');
});

test('E08', 'specified / locked items', () => {
  const w = wardrobe30(); const L = byLabel(w);
  const r = recommend(P(w, { includeIds: [L.K3.id] }), { limit: 8 });
  check(r.items.length > 0, `results for specified K3 (${r.items.length})`);
  check(r.items.every((x) => x.slots.top === L.K3.id), 'every result uses the specified top');
  const r2 = recommend(P(w, { includeIds: [L.K3.id, L.K7.id] }));
  check(r2.items.every((x) => x.slots.top === L.K3.id && x.slots.shoes === L.K7.id), 'two locked pieces are both kept');
  const r3 = recommend(P(w, { includeIds: [L.K1.id, L.K2.id] }));
  check(r3.items.length === 0 && /同一類別/.test(r3.reasonIfEmpty), `two tops explained: ${r3.reasonIfEmpty}`);
  const r4 = recommend(P(w, { includeIds: [L.W1.id, L.K1.id] }));
  check(r4.items.length === 0 && /連身/.test(r4.reasonIfEmpty), `onepiece + top explained: ${r4.reasonIfEmpty}`);
  const r5 = recommend(P(w, { includeIds: [L.W3.id] }), { limit: 4 });
  check(r5.items.length > 0 && r5.items.every((x) => x.slots.outer === L.W3.id), 'specified outer is part of every result');
  const r6 = recommend(P(w, { includeIds: [L.X5.id] }));
  check(r6.items.length === 0 && /已封存/.test(r6.reasonIfEmpty), `archived specified item explained: ${r6.reasonIfEmpty}`);
});

test('E09', 'capsule scope isolation', () => {
  const w = wardrobe30(); const L = byLabel(w);
  const cap = { id: idFor('CAP', 1), profileId: PID, name: '通勤', garmentIds: [L.K1.id, L.K4.id, L.K7.id, L.V1.id, L.V2.id] };
  const a = analyze(P(w, { capsuleId: cap.id }, { capsules: [cap] }));
  eq(a.counts.theoretical, 4, 'only capsule pieces: 2 tops × 2 bottoms × 1 shoe');
  const r = recommend(P(w, { capsuleId: cap.id }, { capsules: [cap] }), { limit: 10 });
  const ids = new Set(cap.garmentIds);
  check(r.items.every((x) => [x.slots.top, x.slots.bottom, x.slots.shoes].every((id) => ids.has(id))), 'recommendations stay inside the capsule');
  check(a.excluded.some((x) => x.reason === 'scope'), 'out-of-scope pieces reported as scope');
  let threw = false; try { analyze(P(w, { capsuleId: idFor('CAP', 9) }, { capsules: [cap] })); } catch (e) { threw = /capsule-missing/.test(e.message); }
  check(threw, 'unknown capsule is an explicit error');
});

test('E10', 'intimates & loungewear are excluded by default', () => {
  const a = analyze(P(wardrobe30()));
  const cat = a.excluded.filter((x) => x.reason === 'category').map((x) => x.category).sort();
  eq(cat, ['intimate', 'intimate', 'lounge', 'lounge'], 'excluded as category');
  // even with includeInOutfits forced on, intimates never fill a slot
  const w = wardrobe30().map((g) => (g.category === 'intimate' ? { ...g, analysis: { includeInOutfits: true, includeInTryOn: false, overridden: true } } : g));
  eq(analyze(P(w)).counts.theoretical, a.counts.theoretical, 'forced opt-in intimates still not counted');
});

test('E11', 'hidden categories / opt-out / archive recompute', () => {
  const w = wardrobe30(); const L = byLabel(w);
  const a = analyze(P(w));
  const h = analyze(P(w, {}, { hiddenCategories: ['onepiece'] }));
  eq(h.counts.os.theoretical, 0, 'hidden onepiece → 0 one-piece combos');
  check(h.counts.valid === a.counts.valid - a.counts.os.valid, 'valid drops exactly by one-piece valid');
  check(a.excluded.find((x) => x.id === L.X6.id).reason === 'optout', 'opt-out reported');
  check(a.excluded.find((x) => x.id === L.X5.id).reason === 'archived', 'archived reported');
  const optIn = w.map((g) => (g.id === L.X6.id ? { ...g, analysis: { includeInOutfits: true, includeInTryOn: true, overridden: true } } : g));
  const b = analyze(P(optIn));
  check(b.counts.theoretical > a.counts.theoretical, `opting back in recomputes (${a.counts.theoretical} → ${b.counts.theoretical})`);
});

test('E12', 'missing data → pending (待確認), never assumed', () => {
  const w = wardrobe30(); const L = byLabel(w);
  const a = analyze(P(w));
  check(a.counts.pending > 0, `pending combos exist (${a.counts.pending})`);
  eq(a.perGarment[L.P1.id].valid, 0, 'P1 (no sub-category, no seasons) has no valid combos');
  check(a.perGarment[L.P1.id].pending > 0, 'P1 combos are pending');
  const q = a.quickFill.find((x) => x.id === L.P1.id);
  check(q && q.missing.includes('seasons') && q.missing.includes('fit'), `quick-fill lists missing fields for P1 (${q && q.missing})`);
  const ctx = buildContext(P(w));
  const r = { top: ctx.byId.get(L.P2.id) ? null : null };
  void r;
  const e = evaluateCombo({ top: ctx.byId.get(L.K1.id), bottom: ctx.byId.get(L.P2.id), shoes: ctx.byId.get(L.K6.id) }, ctx);
  check(e.status !== 'valid', `skirt without seasons/fit is not valid (${e.status})`);
});

test('E13', 'empty wardrobe', () => {
  const a = analyze(P([]));
  eq([a.counts.theoretical, a.counts.valid, a.counts.pending, a.participating], [0, 0, 0, 0], 'all zero');
  const r = recommend(P([]));
  check(r.items.length === 0 && !!r.reasonIfEmpty, `explained: ${r.reasonIfEmpty}`);
  const g = gapAnalysis(P([]));
  check(Array.isArray(g.suggestions), 'gap analysis does not crash');
});

test('E14', 'profile isolation', () => {
  const mine = wardrobe30();
  const theirs = caseB().map((g) => ({ ...g, profileId: PID2, id: g.id.replace(/^42/, '99') }));
  const a = analyze(P(mine));
  const b = analyze(P([...mine, ...theirs]));
  eq(b.counts, a.counts, 'other profile garments ignored');
  const r = recommend(P([...mine, ...theirs]), { limit: 10 });
  const theirIds = new Set(theirs.map((g) => g.id));
  check(r.items.every((x) => !Object.values(x.slots).flat().some((id) => theirIds.has(id))), 'no foreign garment in results');
});

test('E15', 'edit / delete re-evaluates', () => {
  const w = wardrobe30(); const L = byLabel(w);
  const a = analyze(P(w));
  const del = analyze(P(w.filter((g) => g.id !== L.K7.id)));
  check(del.counts.theoretical < a.counts.theoretical, 'deleting shoes lowers theoretical');
  check(!del.perGarment[L.K7.id], 'deleted garment gone from per-garment counts');
  const moved = analyze(P(w.map((g) => (g.id === L.K1.id ? { ...g, category: 'outer', subcategory: 'jacket' } : g))));
  check(moved.perCategory.top === a.perCategory.top - 1 && moved.perCategory.outer === a.perCategory.outer + 1, 'category edit moves the piece between pools');
});

test('E16', 'determinism (repeat + shuffled input)', () => {
  const w = wardrobe30();
  const shuffled = [...w].reverse();
  const a1 = analyze(P(w)); const a2 = analyze(P(shuffled));
  delete a1.ms; delete a2.ms;
  a1.excluded.sort((x, y) => (x.id < y.id ? -1 : 1)); a2.excluded.sort((x, y) => (x.id < y.id ? -1 : 1));
  eq(JSON.stringify(a1), JSON.stringify(a2), 'analyze identical');
  const r1 = recommend(P(w), { limit: 6 }); const r2 = recommend(P(shuffled), { limit: 6 });
  eq(r1.items.map((x) => x.sig), r2.items.map((x) => x.sig), 'recommend identical');
  const g1 = gapAnalysis(P(w)); const g2 = gapAnalysis(P(shuffled));
  eq(g1.suggestions.map((x) => x.key), g2.suggestions.map((x) => x.key), 'gap suggestions identical');
});

test('E17', 'no forced purchase', () => {
  const g = gapAnalysis(P(caseA()), { style: 'otona' });
  check(g.noPurchaseNeeded === true, 'case A, 日系大人系: noPurchaseNeeded');
  eq(g.suggestions.length, 0, 'no suggestions');
  check(/不需要額外購買/.test(g.message), `message: ${g.message}`);
});

test('E18', 'existing substitutes come before purchases', () => {
  const blazer = G('B', 20, 'outer', 'blazer', '海軍藍', { fit: '合身', material: '羊毛', status: 'archived' });
  const g = gapAnalysis(P([...caseB(), blazer]), { style: 'smart' });
  const sub = g.dataFixes.find((x) => x.type === 'substitute' && x.ids.includes(blazer.id));
  check(!!sub, 'archived blazer offered as substitute');
  check(!g.suggestions.some((s) => s.features.some((f) => /西裝外套/.test(f.feature))), 'no tailored-outer purchase while a substitute exists');
});

test('E19', 'candidates: no duplicates, not similar to owned', () => {
  const g = gapAnalysis(P(wardrobe30()), { limit: 10 });
  const keys = g.suggestions.map((s) => `${s.category}|${s.subcategory}`);
  eq(keys.length, new Set(keys).size, 'unique category+sub-category');
  const owned = buildContext(P(wardrobe30()));
  const sims = new Set(Object.values(owned.pools).flat().map((p) => `${p.category}|${p.subcategory}|${p._sim.split('|')[2]}`));
  check(g.suggestions.every((s) => { const c = buildContext(P([libraryCandidate(GAP_LIBRARY.find((x) => x.key === s.key))], { profileId: null })).all[0]; return !sims.has(`${c.category}|${c.subcategory}|${c._sim.split('|')[2]}`); }), 'no suggestion equivalent to an owned piece');
  check(g.suggestions.every((s, i, a) => i === 0 || a[i - 1].improvement >= s.improvement), 'ranked by improvement');
});

test('E20', 'wishlist never counts as inventory; inputs not mutated', () => {
  const w = wardrobe30();
  const snap = JSON.stringify(w);
  const wish = { id: idFor('WSH', 1), profileId: PID, name: '白色寬版襯衫', category: 'top', subcategory: 'shirt', primaryColor: { name: '白色', hex: '#F7F6F2' }, fit: '寬鬆', seasons: ['春', '夏', '秋', '冬'], price: 1490 };
  const before = analyze(P(w)).counts.valid;
  const sim = simulatePurchase(P(w), [wishToGarment(wish)]);
  eq(analyze(P(w)).counts.valid, before, 'analysis unchanged after simulation');
  eq(JSON.stringify(w), snap, 'garment input not mutated');
  check(sim.after.valid >= sim.before.valid, 'simulation reports after ≥ before');
});

test('E21', 'season filter', () => {
  const w = wardrobe30(); const L = byLabel(w);
  const a = analyze(P(w, { season: '夏' }));
  check(a.excluded.some((x) => x.id === L.W2.id && x.reason === 'season'), '秋冬 knit dress excluded in summer');
  check(a.perGarment[L.P1.id] && a.perGarment[L.P1.id].valid === 0, 'unknown-season piece never valid under a season filter');
  const r = recommend(P(w, { season: '夏' }), { limit: 10 });
  check(r.items.every((x) => x.slots.onepiece !== L.W2.id), 'summer results never use the 秋冬 dress');
});

test('E22', 'occasion filter', () => {
  const w = wardrobe30(); const L = byLabel(w);
  const r = recommend(P(w, { occasion: '正式場合' }), { limit: 20 });
  check(r.items.every((x) => x.slots.shoes !== L.V6.id && x.slots.bottom !== L.V5.id), 'no running shoes / joggers for 正式場合');
  const r2 = recommend(P(w, { occasion: '運動' }), { limit: 20 });
  check(r2.items.every((x) => x.slots.shoes !== L.V9.id), 'no formal heels for 運動');
});

test('E23', 're-recommend: excludes seen, deterministic paging', () => {
  const w = wardrobe30();
  const p1 = recommend(P(w), { limit: 4 });
  const p2 = recommend(P(w), { limit: 4, seen: p1.items.map((x) => x.sig) });
  check(p2.items.every((x) => !p1.items.some((y) => y.sig === x.sig)), 'page 2 has no repeats');
  const p2b = recommend(P(w), { limit: 4, seen: p1.items.map((x) => x.sig) });
  eq(p2.items.map((x) => x.sig), p2b.items.map((x) => x.sig), 'same input → same page');
  const all = recommend(P(w), { limit: 500 });
  const seen = all.items.map((x) => x.sig);
  const end = recommend(P(w), { limit: 4, seen });
  check(end.items.length === 0 && /看過/.test(end.reasonIfEmpty), `exhausted explained: ${end.reasonIfEmpty}`);
  check(p1.items.every((x) => x.reasons.length > 0 && typeof x.score === 'number'), 'each result has reasons and a score');
});

test('E24', 'cost per new outfit never NaN / Infinity', () => {
  const w = wardrobe30();
  const s1 = simulatePurchase(P(w), [G('N', 9, 'top', 'shirt', '白色', { fit: '寬鬆', price: null })]);
  check(s1.price.costPerNew === null && /未填價格/.test(s1.price.note), `unknown price → null (${s1.price.note})`);
  const dup = G('N', 10, 'accessory', 'bag', '黑色', { price: 3000 });
  const s2 = simulatePurchase(P(w), [dup]);
  check(s2.delta === 0 && s2.price.costPerNew === null && /不會新增/.test(s2.price.note), 'Δ = 0 → null with explanation');
  const s3 = simulatePurchase(P(w), [G('N', 11, 'shoes', 'sneakers', '白色', { price: 0 })]);
  check(s3.price.costPerNew === null || Number.isFinite(s3.price.costPerNew), 'zero price stays finite');
  check(s2.warnings.some((x) => x.type === 'similar-owned'), 'similar-owned warning for a duplicate bag');
});

test('E25', 'hard rules: season & occasion conflicts', () => {
  const c = caseC(); const L = byLabel(c);
  const ctx = buildContext(P(c));
  const g = (k) => ctx.byId.get(L[k].id);
  eq(evaluateCombo({ top: g('C3'), bottom: g('C5'), shoes: g('C10') }, ctx).hard, 'season', 'summer camisole + 秋冬 skirt');
  eq(evaluateCombo({ top: g('C1'), bottom: g('C14'), shoes: g('C11') }, ctx).hard, 'occasion', 'joggers + formal heels');
});

test('E26', 'colour rules never reject only because colours differ', () => {
  const f = (n, h) => colorFeatures({ name: n, hex: h });
  const comp = colorHarmony([{ color: f('海軍藍', '#2F3B52') }, { color: f('駝色', '#B58C5E') }, { color: f('白色', '#F7F6F2') }]);
  check(comp.score >= 70, `navy + camel + white scores ${comp.score}`);
  const bold = colorHarmony([{ color: f('紅色', '#D0302A') }, { color: f('綠色', '#2EA043') }, { color: f('黑色', '#2A2B29') }]);
  check(bold.score > 0 && bold.cautions.length > 0, `high-chroma complementary scored with caution (${bold.score})`);
  const busy = colorHarmony([{ color: f('白色', '#F7F6F2'), pattern: '條紋' }, { color: f('黑色', '#2A2B29'), pattern: '格紋' }]);
  check(busy.cautions.some((x) => /印花/.test(x)), 'two patterned pieces → caution');
});

test('E27', 'saved outfits: incomplete / needs-adjust / accessory conflict are not valid', () => {
  const w = wardrobe30(); const L = byLabel(w);
  const acc2 = G('W', 7, 'accessory', 'bag', '駝色');
  const inp = P([...w, acc2]);
  const ok = evaluateOutfitRecord({ templateId: 'top-bottom-shoes', slots: { top: L.K3.id, bottom: L.K4.id, shoes: L.K7.id, accessories: [] } }, inp);
  check(['valid', 'pending', 'rejected'].includes(ok.status) && ok.ruleVersion === RULE_VERSION, `complete outfit evaluated (${ok.status}, ${ok.score})`);
  eq(evaluateOutfitRecord({ templateId: 'top-bottom-shoes', slots: { top: L.K3.id, bottom: null, shoes: L.K7.id, accessories: [] } }, inp).status, 'incomplete', 'missing bottom');
  eq(evaluateOutfitRecord({ templateId: 'top-bottom-shoes', slots: { top: L.K3.id, bottom: L.K4.id, shoes: L.K7.id, accessories: [L.W5.id, acc2.id] } }, inp).status, 'needsAdjust', 'two bags');
  eq(evaluateOutfitRecord({ templateId: 'top-bottom-shoes', slots: { top: L.K3.id, bottom: L.K4.id, shoes: L.K7.id, accessories: [] }, removedItems: [{ role: 'outer' }] }, inp).status, 'needsAdjust', 'removed items');
  eq(evaluateOutfitRecord({ templateId: 'onepiece-shoes', slots: { onepiece: L.K1.id, shoes: L.K7.id, accessories: [] } }, inp).status, 'incomplete', 'wrong category in slot');
});

/* ------------------------------------------------------------------------- */
const perf = {};
test('E28', 'performance: 100 / 200 garments', () => {
  for (const n of [100, 200]) {
    const w = syntheticWardrobe(n);
    const t0 = performance.now(); const a = analyze(P(w)); const t1 = performance.now();
    const r = recommend(P(w), { limit: 6 }); const t2 = performance.now();
    const g = gapAnalysis(P(w)); const t3 = performance.now();
    perf[n] = { analyze: Math.round(t1 - t0), recommend: Math.round(t2 - t1), gaps: Math.round(t3 - t2), theoretical: a.counts.theoretical, valid: a.counts.valid, pending: a.counts.pending };
    note(`${n} garments: analyze ${perf[n].analyze} ms, recommend ${perf[n].recommend} ms, gaps ${perf[n].gaps} ms (theoretical ${a.counts.theoretical}, valid ${a.counts.valid})`);
    if (n === 100) check(t1 - t0 < 2000, `100 garments analyze < 2 s (${Math.round(t1 - t0)} ms)`);
    check(r.items.length > 0 && g, `${n}: recommend & gaps produce results`);
  }
});

/* ------------------------------------------------------------------------- */
/* Phase 4 v0.2 regression cases (F01–F12). Expectations written from the     */
/* review findings before the fix; `FIX` collects expected vs. actual.         */
/* ------------------------------------------------------------------------- */
const FIX = [];
const fix = (id, expected, actual, ok) => FIX.push({ id, expected, actual, ok });
const subA = () => caseA().filter((g) => ['A1', 'A4', 'A5', 'A6', 'A9', 'A10', 'A11'].includes(g.label));
const SI = (k) => STYLES.findIndex((x) => x.key === k);
const gapSpec = (k) => GAP_LIBRARY.find((x) => x.key === k);
const asReal = (cand, n) => { const g = { ...cand, id: idFor('REAL', n), profileId: PID }; delete g._gap; delete g._wish; delete g._gapKey; return g; };

test('F01', 'focus 日系大人系: no candidate that only helps other styles (grey running shoes)', () => {
  const g = gapAnalysis(P(subA()), { style: 'otona' });
  const names = g.suggestions.map((x) => x.name);
  check(!names.includes('灰色慢跑鞋'), `灰色慢跑鞋 not suggested (${names.join('、')})`);
  check(g.suggestions.every((x) => x.deltaTarget > 0 || x.features.length > 0), 'every suggestion improves the target style (Δ target > 0 or fills a core feature)');
  fix('F01', '指定日系大人系時不出現灰色慢跑鞋；每個建議都改善目標風格', `建議：${names.join('、') || '（無）'}`, current.ok);
});

test('F02', 'focus mode examples are valid in the target style', () => {
  const w = subA(); const g = gapAnalysis(P(w), { style: 'otona' }); const si = SI('otona');
  let total = 0; let bad = 0;
  for (const sgg of g.suggestions) {
    const ctx = buildContext(P(w, {}, { extra: [libraryCandidate(gapSpec(sgg.key))] }));
    for (const ex of sgg.examples) {
      total += 1;
      const r = ex.slots.onepiece ? { onepiece: ctx.byId.get(ex.slots.onepiece), shoes: ctx.byId.get(ex.slots.shoes) } : { top: ctx.byId.get(ex.slots.top), bottom: ctx.byId.get(ex.slots.bottom), shoes: ctx.byId.get(ex.slots.shoes) };
      const e = evaluateCombo(r, ctx);
      if (e.styleStatus[si] !== 'valid' || ex.style !== 'otona') bad += 1;
    }
  }
  check(total > 0 && bad === 0, `${total} examples, ${bad} not valid in 日系大人系`);
  fix('F02', '推薦範例全部是日系大人系有效穿搭', `範例 ${total} 套，不符合 ${bad} 套`, current.ok);
});

test('F03', 'no focus: whole-wardrobe optimisation still works', () => {
  const g = gapAnalysis(P(subA()));
  check(g.target === null && g.suggestions.length > 0, `suggestions without focus (${g.suggestions.length})`);
  check(g.suggestions.every((x) => x.deltaTarget === null), 'no target delta in all-styles mode');
  check(g.suggestions.every((x, i, a) => i === 0 || a[i - 1].improvement >= x.improvement), 'ranked by whole-wardrobe improvement');
  fix('F03', '不指定風格時以整體改善排序，仍有建議', `建議 ${g.suggestions.length} 個：${g.suggestions.map((x) => `${x.name} +${x.deltaValid}`).join('、')}`, current.ok);
});

test('F04', 'target-style Δ equals an independent recount', () => {
  const w = subA(); const si = SI('otona');
  const g = gapAnalysis(P(w), { style: 'otona' });
  const A0 = validSet(P(w), si);
  const rows = [];
  for (const sgg of g.suggestions) {
    const B0 = validSet(P([...w, asReal(libraryCandidate(gapSpec(sgg.key)), 1)]), si);
    const d = [...B0].filter((x) => !A0.has(x)).length;
    rows.push(`${sgg.name} ${sgg.deltaTarget}/${d}`);
    eq(sgg.deltaTarget, d, `${sgg.name}: Δ target = recount`);
  }
  fix('F04', '目標風格增量＝加入前後該風格有效集合的差集', rows.join('、'), current.ok);
});

test('F05', 'outer: core-feature improvement and base Δ are reported separately', () => {
  const g = gapAnalysis(P(caseB()), { style: 'smart' });
  const outer = g.suggestions.find((x) => x.category === 'outer');
  check(!!outer, `an outer is suggested (${outer && outer.name})`);
  if (outer) {
    eq(outer.deltaTarget, 0, 'outer adds 0 base outfits to the target style');
    check(outer.deltaExtension > 0, `extension Δ reported separately (${outer.deltaExtension})`);
    check(outer.styleGains.some((x) => x.key === 'smart' && x.after > x.before), 'core-feature completion rises');
  }
  fix('F05', '外套：基礎穿搭增量 0、延伸效益與核心特徵改善分開顯示', outer ? `${outer.name}：目標 +${outer.deltaTarget}、延伸 +${outer.deltaExtension}、完成度 ${outer.styleGains.map((x) => `${x.before}%→${x.after}%`).join('')}` : '無外套建議', current.ok);
});

test('F06', 'hidden top / shoes: simulation = real addition', () => {
  const w = caseA(); const rows = [];
  for (const [hidden, key] of [[['top'], 'tee-white'], [['shoes'], 'sneakers-white'], [['top'], 'wide-black']]) {
    const cand = libraryCandidate(gapSpec(key), PID);
    const sim = simulatePurchase(P(w, {}, { hiddenCategories: hidden }), [cand]);
    const real = analyzeRaw(P([...w, asReal(cand, 2)], {}, { hiddenCategories: hidden })).counts.valid;
    eq(sim.after.valid, real, `hide ${hidden} + ${key}: simulated ${sim.after.valid} = real ${real}`);
    const pc = sim.perCandidate[0];
    if (hidden.includes(gapSpec(key).category)) eq(pc.excluded, 'hidden', `${key} reported as not participating (hidden)`);
    rows.push(`隱藏${hidden}＋${key}：試算 ${sim.after.valid}／實際 ${real}${pc.excluded ? `（未參與：${pc.excluded}）` : ''}`);
  }
  // a visible-category candidate while another category is hidden: non-trivial counts must still match
  const wc = caseC(); const cand = libraryCandidate(gapSpec('loafers-black'), PID);
  const sim = simulatePurchase(P(wc, {}, { hiddenCategories: ['onepiece'] }), [cand]);
  const real = analyzeRaw(P([...wc, asReal(cand, 6)], {}, { hiddenCategories: ['onepiece'] })).counts.valid;
  eq(sim.after.valid, real, `case C, hidden one-pieces + loafers: simulated ${sim.after.valid} = real ${real}`);
  check(real > sim.before.valid, 'non-trivial (the candidate adds outfits)');
  rows.push(`案例 C 隱藏連身＋黑色樂福鞋：試算 ${sim.before.valid}→${sim.after.valid}／實際 ${real}`);
  fix('F06', '隱藏上衣或鞋子時，試算＝正式加入後重新分析，並標示未參與原因', rows.join('；'), current.ok);
});

test('F07', 'capsule + season + occasion: simulation = real addition (candidate assumed added to the capsule)', () => {
  const w = wardrobe30(); const L = byLabel(w); const rows = [];
  const cap = { id: idFor('CAP', 2), profileId: PID, name: '夏日通勤', garmentIds: [L.K1.id, L.K2.id, L.K4.id, L.K5.id, L.K6.id, L.K7.id, L.V2.id] };
  for (const [key, opts] of [['loafers-black', { season: '夏', occasion: '通勤' }], ['shirt-white-relaxed', { season: '夏' }], ['boots-brown', { season: '夏', occasion: '通勤' }], ['blouse-ivory', { occasion: '正式場合' }]]) {
    const cand = libraryCandidate(gapSpec(key), PID);
    const sim = simulatePurchase(P(w, { capsuleId: cap.id, ...opts }, { capsules: [cap] }), [cand]);
    const real = asReal(cand, 3);
    const cap2 = { ...cap, garmentIds: [...cap.garmentIds, real.id] };
    const r = analyzeRaw(P([...w, real], { capsuleId: cap.id, ...opts }, { capsules: [cap2] })).counts.valid;
    eq(sim.after.valid, r, `${key} ${JSON.stringify(opts)}: simulated = real`);
    eq(sim.assumptions.addedToCapsule, cap.id, 'capsule assumption reported');
    rows.push(`${key}（${Object.values(opts).join('、')}）：試算 ${sim.after.valid}／實際 ${r}${sim.perCandidate[0].excluded ? `；未參與：${sim.perCandidate[0].excluded}` : ''}`);
  }
  fix('F07', '膠囊＋季節＋場合下，試算＝實際加入（並標示假設加入膠囊）', rows.join('；'), current.ok);
});

test('F08', 'a winter-only item does not block reasonable summer suggestions', () => {
  const wb = G('B', 30, 'outer', 'blazer', '海軍藍', { fit: '合身', material: '羊毛', seasons: ['冬'] });
  const inp = P([...caseB(), wb], { season: '夏' });
  const g = gapAnalysis(inp, { style: 'smart' });
  const comp = styleCompletion(inp).find((x) => x.key === 'smart');
  check(!g.dataFixes.some((x) => x.ids.includes(wb.id)), 'winter blazer is not offered as a summer substitute');
  check(!comp.features.some((f) => (f.substitutes || []).some((x) => x.id === wb.id)), 'not a substitute in style completion');
  check(g.suggestions.length > 0 && !g.noPurchaseNeeded, `summer suggestions still produced (${g.suggestions.map((x) => x.name).join('、')})`);
  const arch = G('B', 31, 'outer', 'blazer', '海軍藍', { fit: '合身', material: '羊毛', seasons: ['冬'], status: 'archived' });
  const g2 = gapAnalysis(P([...caseB(), arch], { season: '夏' }), { style: 'smart' });
  check(!g2.dataFixes.some((x) => x.ids.includes(arch.id)), 'archived winter blazer is not a summer substitute either');
  fix('F08', '冬季西裝外套不被列為夏季替代品，夏季仍有合理建議', `替代品：${g.dataFixes.filter((x) => x.type === 'substitute').length} 筆；建議：${g.suggestions.map((x) => x.name).join('、')}`, current.ok);
});

test('F09', 'an archived but suitable item is suggested for reactivation first', () => {
  const blazer = G('B', 20, 'outer', 'blazer', '海軍藍', { fit: '合身', material: '羊毛', status: 'archived' });
  const g = gapAnalysis(P([...caseB(), blazer]), { style: 'smart' });
  const sub = g.dataFixes.find((x) => x.type === 'substitute' && x.ids.includes(blazer.id));
  check(!!sub && /重新啟用/.test(sub.actions[0]), `reactivation suggested (${sub && sub.actions[0]})`);
  check(sub && (sub.deltaIfEnabled[0] > 0 || sub.extIfEnabled[0] > 0), `re-evaluated compatibility (Δ ${sub && sub.deltaIfEnabled[0]}, ext ${sub && sub.extIfEnabled[0]})`);
  check(!g.suggestions.some((x) => x.category === 'outer'), 'no outer purchase while the owned blazer covers it');
  fix('F09', '已封存且適合的西裝外套優先建議重新啟用（重新評估相容性），不建議再買外套', sub ? `${sub.actions[0]}；啟用後 Δ ${sub.deltaIfEnabled[0]}、延伸 ${sub.extIfEnabled[0]}；建議 ${g.suggestions.map((x) => x.name).join('、')}` : '無', current.ok);
});

const teeWish = (n, extra = {}) => ({ id: idFor('WSH', n), profileId: PID, name: '白色素面 T 恤', category: 'top', subcategory: 'tshirt', primaryColor: { name: '白色', hex: '#F7F6F2' }, fit: '合身', pattern: '素色', material: '棉', formality: '休閒', seasons: ['春', '夏', '秋', '冬'], gapKey: 'tee-white', price: 590, ...extra });
test('F10', 'the same gap item via wishlist and gap entry is counted once', () => {
  const w = caseA(); const cand = libraryCandidate(gapSpec('tee-white'), PID);
  const a = simulatePurchase(P(w), [cand]); const b = simulatePurchase(P(w), [wishToGarment(teeWish(1))]);
  const c = simulatePurchase(P(w), [cand, wishToGarment(teeWish(1))]);
  const d = simulatePurchase(P(w), [wishToGarment(teeWish(1)), wishToGarment(teeWish(1))]);
  eq([a.delta, b.delta, c.delta], [a.delta, a.delta, a.delta], 'gap alone = wish alone = both together');
  eq([c.candidateCount, c.price.total, c.merged.length], [1, 590, 1], 'one candidate, one price');
  eq([d.candidateCount, d.delta], [1, a.delta], 'the same wish twice counts once');
  fix('F10', '缺口候選＋相同願望清單同時加入時只算一件（以願望清單資料試算）', `單獨 +${a.delta}／+${b.delta}；同時 +${c.delta}（候選 ${c.candidateCount} 件、價格 ${c.price.total}）`, current.ok);
});

test('F11', 'two genuinely different similar items are simulated together', () => {
  const w = caseA();
  const w1 = teeWish(2); const w2 = teeWish(3, { name: '白色寬版 T 恤', fit: '寬鬆', gapKey: '' });
  const sim = simulatePurchase(P(w), [wishToGarment(w1), wishToGarment(w2)]);
  const A0 = validSet(P(w));
  const B0 = validSet(P([...w, asReal(wishToGarment(w1), 4), asReal(wishToGarment(w2), 5)]));
  eq(sim.candidateCount, 2, 'both kept');
  eq(sim.delta, [...B0].filter((x) => !A0.has(x)).length, 'joint Δ = recount with both');
  eq(sim.price.total, 1180, 'both prices');
  check(sim.warnings.some((x) => x.type === 'similar-candidate'), 'similarity warning (not a merge)');
  fix('F11', '兩件不同的相似衣物仍可共同試算（只提醒相似，不合併）', `候選 ${sim.candidateCount} 件、Δ ${sim.delta}、價格 ${sim.price.total}`, current.ok);
});

test('F12', 'noPurchaseNeeded, message and suggestions are always consistent', () => {
  let n = 0; let bad = [];
  for (const [nm, make] of [['A', caseA], ['B', caseB], ['C', caseC], ['30', wardrobe30], ['subA', subA]]) {
    for (const style of [null, ...STYLES.map((x) => x.key)]) for (const season of [null, '夏']) {
      const g = gapAnalysis(P(make(), season ? { season } : {}), style ? { style } : {});
      n += 1;
      const ok = g.noPurchaseNeeded === (g.suggestions.length === 0) && (g.noPurchaseNeeded ? !!g.message && /不需要額外購買/.test(g.message) : g.message === null);
      if (!ok) bad.push(`${nm}/${style}/${season}`);
    }
  }
  check(!bad.length, `${n} scenarios consistent (${bad.slice(0, 5).join(',')})`);
  fix('F12', 'noPurchaseNeeded ⇔ 沒有建議；不需購買時一定有說明、需要購買時不出現「不需要購買」', `${n} 種情境，不一致 ${bad.length} 種`, current.ok);
});

/* ------------------------------------------------------------------------- */
/* Hand-designed cases A / B / C — expectations written before running        */
/* ------------------------------------------------------------------------- */
const HAND = {
  A: {
    title: '日系大人系 + 日系極簡', make: caseA, styles: ['otona', 'minimal'],
    features: '低彩度針織與襯衫、黑色寬褲、駝色中長裙、樂福鞋與白色簡約鞋、灰色針織外套；另放入紅色印花 T 恤與黑色慢跑鞋作為干擾。',
    good: [['A1+A4+A7', 'otona'], ['A1+A5+A7', 'otona'], ['A2+A4+A8', 'minimal'], ['A1+A4+A7', 'minimal']],
    bad: [['A10+A5+A11', null], ['A10+A6+A11', 'otona'], ['A10+A6+A11', 'minimal'], ['A10+A5+A8', 'minimal']],
    topExpect: { style: 'otona', anyOf: ['A1+A4+A7', 'A1+A5+A7', 'A2+A5+A7', 'A2+A4+A7'] },
    gapExpect: { style: 'otona', none: true, text: '日系大人系六項核心特徵皆已具備 → 應顯示「目前不需要額外購買」。' },
    sim: { add: () => G('N', 21, 'top', 'tshirt', '白色', { name: '白色素面 T 恤', fit: '合身', material: '棉', price: 590 }), expect: '新 T 恤應能和寬褲、中長裙、牛仔褲 × 樂福鞋／白鞋組成至少 4 套新有效穿搭；與慢跑鞋的組合只可能落在 Urban Outdoor／City Boy。' },
  },
  B: {
    title: 'City Boy + Smart Casual', make: caseB, styles: ['cityboy', 'smart'],
    features: '霧藍牛津襯衫、灰色大學 T、針織 Polo、卡其褲、西裝褲、寬版牛仔褲、白色休閒鞋、深棕皮鞋、丹寧夾克；刻意不放西裝外套。',
    good: [['B1+B4+B7', 'cityboy'], ['B2+B6+B7', 'cityboy'], ['B3+B5+B8', 'smart'], ['B1+B5+B8', 'smart']],
    bad: [['B2+B6+B7', 'smart'], ['B3+B5+B8', 'cityboy']],
    topExpect: { style: 'smart', anyOf: ['B3+B5+B8', 'B1+B5+B8', 'B3+B4+B8', 'B1+B4+B8', 'B1+B5+B7', 'B3+B5+B7'] },
    gapExpect: { style: 'smart', category: 'outer', subs: ['blazer', 'coat', 'trench'], text: 'Smart Casual 缺「西裝外套或俐落外套」→ 第一名建議應為西裝外套／大衣／風衣之一。' },
    sim: { add: () => libraryCandidate(GAP_LIBRARY.find((x) => x.key === 'blazer-navy')), expect: '外套不進入基本組合，Δ有效穿搭應為 0，但 Smart Casual 完成度應提高（缺少的外套特徵被補上）。' },
  },
  C: {
    title: '裙裝、洋裝與女裝單品', make: caseC, styles: ['otona', 'oldmoney', 'smart'],
    features: '絲質女衫、黑色針織上衣、粉色細肩帶（夏季）、百褶中長裙、深棕長裙（秋冬）、黑色短裙、三件洋裝（其中一件紅色花卉）、平底鞋、正式高跟鞋、白色休閒鞋、駝色大衣與一件運動褲。',
    good: [['C8+C10', 'otona'], ['C2+C4+C10', 'otona'], ['C7+C11', 'oldmoney'], ['C1+C4+C10', 'oldmoney']],
    bad: [['C3+C5+C10', null], ['C1+C14+C11', null], ['C9+C12', 'minimal'], ['C3+C6+C11', 'otona']],
    topExpect: { style: 'otona', anyOf: ['C8+C10', 'C2+C4+C10', 'C2+C5+C10', 'C7+C10', 'C8+C12', 'C2+C5+C12'] },
    gapExpect: { style: 'outdoor', category: null, subsAny: ['shell', 'down', 'vest', 'running', 'boots', 'joggers'], text: '以 Urban Outdoor 檢視時，應建議機能外套／戶外鞋款等，而不是再買裙子。' },
    sim: { add: () => G('N', 31, 'shoes', 'loafers', '黑色', { name: '黑色樂福鞋', material: '皮革', price: 2680 }), expect: '新鞋同時作用於上衣×下身與連身兩種模板，Δ應包含連身組合。' },
  },
};
const handReport = {};
for (const [k, H] of Object.entries(HAND)) {
  test(`H${k}`, `hand case ${k}: ${H.title}`, () => {
    const w = H.make(); const L = byLabel(w);
    const ctx = buildContext(P(w));
    const lab = (r) => (r.onepiece ? [r.onepiece, r.shoes] : [r.top, r.bottom, r.shoes]).map((p) => p.label).join('+');
    const table = {};
    forEachCombo(ctx, (r) => { table[lab(r)] = evaluateCombo(r, ctx); });
    const rep = { good: [], bad: [], ranking: {}, gap: null, sim: null, diffs: [] };
    const sIdx = (key) => STYLES.findIndex((s) => s.key === key);
    for (const [combo, st] of H.good) {
      const e = table[combo]; const i = sIdx(st);
      const ok = !!e && e.styleStatus && e.styleStatus[i] === 'valid';
      rep.good.push({ combo, style: st, status: e ? (e.styleStatus ? e.styleStatus[i] : e.status) : 'n/a', score: e && e.total ? Math.round(e.total[i]) : null, styleScore: e && e.styleScore ? Math.round(e.styleScore[i] ?? -1) : null });
      check(ok, `expected good: ${combo} in ${st}`);
      if (!ok) rep.diffs.push(`${combo} 預期在 ${st} 為有效，實際 ${rep.good.at(-1).status}`);
    }
    for (const [combo, st] of H.bad) {
      const e = table[combo];
      const status = !e ? 'n/a' : st ? e.styleStatus ? e.styleStatus[sIdx(st)] : e.status : e.status;
      const ok = status !== 'valid';
      rep.bad.push({ combo, style: st || '任何風格', status, hard: e && e.hard ? e.hard : null, score: e && e.total && st ? Math.round(e.total[sIdx(st)]) : null });
      check(ok, `expected bad: ${combo} ${st ? `in ${st}` : 'overall'} (${status})`);
      if (!ok) rep.diffs.push(`${combo} 預期不成立，實際 ${status}`);
    }
    for (const st of H.styles) {
      const r = recommend(P(w, { style: st }), { limit: 5 });
      const labOf = (x) => [x.slots.top, x.slots.bottom, x.slots.onepiece, x.slots.shoes].filter(Boolean).map((id) => w.find((g) => g.id === id).label).join('+');
      rep.ranking[st] = r.items.map((x) => ({ combo: labOf(x), score: x.score, dims: x.dims, reasons: x.reasons.slice(0, 3), cautions: x.cautions.slice(0, 2) }));
      if (st === H.topExpect.style) {
        const top = rep.ranking[st][0] && rep.ranking[st][0].combo;
        check(H.topExpect.anyOf.includes(top), `top ${st} result ${top} ∈ expected set`);
        if (!H.topExpect.anyOf.includes(top)) rep.diffs.push(`${st} 第一名 ${top} 不在預期集合`);
      }
    }
    const g = gapAnalysis(P(w), { style: H.gapExpect.style });
    rep.gap = { style: H.gapExpect.style, completion: g.completion.find((c) => c.key === H.gapExpect.style), noPurchaseNeeded: g.noPurchaseNeeded, message: g.message, suggestions: g.suggestions.map((s) => ({ name: s.name, deltaValid: s.deltaValid, deltaExtension: s.deltaExtension, reason: s.reason, gains: s.styleGains.map((x) => `${x.label} ${x.before}%→${x.after}%`) })), dataFixes: g.dataFixes };
    if (H.gapExpect.none) { check(g.noPurchaseNeeded && g.suggestions.length === 0, 'gap: no purchase needed'); }
    else {
      const first = g.suggestions[0];
      const ok = !!first && (H.gapExpect.category ? first.category === H.gapExpect.category && H.gapExpect.subs.includes(first.subcategory) : H.gapExpect.subsAny.includes(first.subcategory));
      check(ok, `gap first suggestion ${first && first.name} matches expectation`);
      if (!ok) rep.diffs.push(`缺口第一名 ${first && first.name} 不符預期`);
    }
    const cand = H.sim.add();
    const sim = simulatePurchase(P(w), [cand]);
    const A = validSet(P(w)); const B = validSet(P([...w, cand]));
    rep.sim = { candidate: cand.name, before: sim.before.valid, after: sim.after.valid, delta: sim.delta, recount: [...B].filter((x) => !A.has(x)).length, byStyle: sim.byStyle.filter((x) => x.delta || x.completionAfter !== x.completionBefore).map((x) => `${x.label} 有效 ${x.before}→${x.after}、完成度 ${x.completionBefore}%→${x.completionAfter}%`), expect: H.sim.expect };
    eq(sim.delta, rep.sim.recount, 'simulation Δ = independent recount');
    if (k === 'A') check(sim.delta >= 4, `A: new tee adds ≥ 4 (${sim.delta})`);
    if (k === 'B') { eq(sim.delta, 0, 'B: outer adds 0 base outfits'); const sc = sim.byStyle.find((x) => x.key === 'smart'); check(sc.completionAfter > sc.completionBefore, 'B: Smart Casual completion rises'); }
    if (k === 'C') { const os = [...B].filter((x) => !A.has(x) && x.startsWith('onepiece')).length; check(os > 0, `C: Δ includes one-piece outfits (${os})`); rep.sim.onepieceDelta = os; }
    rep.labels = Object.fromEntries(w.map((g2) => [g2.label, g2.name]));
    handReport[k] = rep;
  });
}

/* ------------------------------------------------------------------------- */
const passed = results.filter((r) => r.ok).length;
console.log(`\n${passed}/${results.length} engine tests passed (engine ${ENGINE_VERSION}, rules ${RULE_VERSION})`);
const jsonOut = argVal('--json');
if (jsonOut) writeFileSync(jsonOut, JSON.stringify({ suite: 'engine', engineVersion: ENGINE_VERSION, ruleVersion: RULE_VERSION, node: process.version, at: new Date().toISOString(), passed, total: results.length, perf, results }, null, 2));
const valOut = argVal('--validation');
if (valOut) writeFileSync(valOut, validationDoc());
process.exit(passed === results.length ? 0 : 1);

function validationDoc() {
  const L = [];
  L.push('# KASANE. — ENGINE_VALIDATION', '');
  L.push(`引擎 ${ENGINE_VERSION} · 規則 \`${RULE_VERSION}\` · 由 \`node tests/engine_test.mjs --validation docs/ENGINE_VALIDATION.md\` 產生（${new Date().toISOString().slice(0, 10)}）。`, '');
  L.push('三組案例的「預期」在執行前手寫於 `tests/engine_test.mjs` 的 `HAND` 物件，與引擎程式碼分開；下表的「實際」為引擎輸出。分數與門檻都是初版提案，用來校準，不代表客觀審美。', '');
  L.push(`有效門檻：總分 ≥ ${THRESHOLD}，且該風格分數 ≥ 65、資料涵蓋 ≥ 70。`, '');
  for (const [k, H] of Object.entries(HAND)) {
    const r = handReport[k];
    L.push(`## 案例 ${k}：${H.title}`, '');
    if (!r) { L.push('（測試未完成）', ''); continue; }
    L.push(`**衣櫥特徵**：${H.features}`, '');
    L.push('| 代號 | 單品 |', '|---|---|', ...Object.entries(r.labels).map(([a, b]) => `| ${a} | ${b} |`), '');
    L.push('### 預期好的穿搭', '', '| 組合 | 風格 | 實際狀態 | 總分 | 風格分 |', '|---|---|---|---|---|');
    for (const x of r.good) L.push(`| ${x.combo} | ${STYLES.find((s) => s.key === x.style).label} | ${x.status} | ${x.score ?? '—'} | ${x.styleScore ?? '—'} |`);
    L.push('', '### 預期不好的穿搭', '', '| 組合 | 檢查範圍 | 實際狀態 | 硬性規則 | 總分 |', '|---|---|---|---|---|');
    for (const x of r.bad) L.push(`| ${x.combo} | ${x.style === '任何風格' ? x.style : STYLES.find((s) => s.key === x.style).label} | ${x.status} | ${x.hard || '—'} | ${x.score ?? '—'} |`);
    L.push('', '### 實際排序（前 5，含分數拆解）', '');
    for (const [st, list] of Object.entries(r.ranking)) {
      L.push(`**${STYLES.find((s) => s.key === st).label}**`, '', '| # | 組合 | 總分 | 風格 | 色彩 | 版型 | 季節 | 場合 | 理由 / 注意 |', '|---|---|---|---|---|---|---|---|---|');
      list.forEach((x, i) => L.push(`| ${i + 1} | ${x.combo} | ${x.score} | ${x.dims.style ?? '—'} | ${x.dims.color} | ${x.dims.fit ?? '—'} | ${x.dims.season ?? '—'} | ${x.dims.occasion ?? '—'} | ${x.reasons.join('、')}${x.cautions.length ? `；注意：${x.cautions.join('、')}` : ''} |`));
      L.push('');
    }
    L.push('### 缺口分析', '', `預期：${H.gapExpect.text}`, '');
    const c = r.gap.completion;
    L.push(`實際：${c.label}完成度 ${c.completion}%（資料不足 ${c.unknown}%）。${r.gap.noPurchaseNeeded ? `→ ${r.gap.message}` : ''}`, '');
    L.push('| 核心特徵 | 權重 | 狀態 |', '|---|---|---|', ...c.features.map((f) => `| ${f.label} | ${f.weight} | ${f.status === 'met' ? '已具備' : f.status === 'unknown' ? '資料不足' : '缺少'} |`), '');
    if (r.gap.suggestions.length) { L.push('| 建議 | Δ有效 | Δ延伸 | 原因 | 風格改善 |', '|---|---|---|---|---|', ...r.gap.suggestions.map((s) => `| ${s.name} | ${s.deltaValid} | ${s.deltaExtension} | ${s.reason} | ${s.gains.join('；')} |`), ''); }
    L.push('### 購物試算', '', `預期：${H.sim.expect}`, '');
    L.push(`實際：加入「${r.sim.candidate}」→ 有效穿搭 ${r.sim.before} → ${r.sim.after}（Δ ${r.sim.delta}；獨立重算 |B∖A| = ${r.sim.recount}${r.sim.onepieceDelta !== undefined ? `；其中連身 ${r.sim.onepieceDelta}` : ''}）。`, '');
    if (r.sim.byStyle.length) L.push(...r.sim.byStyle.map((x) => `- ${x}`), '');
    L.push('### 預期與實際的差異', '', r.diffs.length ? r.diffs.map((d) => `- ${d}`).join('\n') : '- 無：所有手寫預期都與引擎結果一致。', '');
  }
  L.push('## Phase 4 v0.2 新增測試：預期與實際', '', '預期依審查回報的四個問題在修正前寫好；實際為修正後引擎輸出。', '', '| ID | 預期 | 實際 | 結果 |', '|---|---|---|---|');
  for (const f of FIX) L.push(`| ${f.id} | ${f.expected} | ${f.actual.replace(/\|/g, '/')} | ${f.ok ? '通過' : '未通過'} |`);
  L.push('');
  L.push('## 觀察與限制', '');
  L.push('- 紅色花卉洋裝（C9）在六種風格中都不是核心單品，因此三種鞋款組合都未達門檻。這是規則涵蓋範圍的限制（沒有「浪漫／甜美」風格），不是資料錯誤。');
  L.push('- 中性色基本款（白 T、黑寬褲）在多種風格都能成立，因此各風格有效數加總會大於整體有效數；整體一律以聯集計算。');
  L.push('- 版型、季節缺漏時不推定，組合列為「待確認」；補齊後才正式計入。');
  L.push('- 色彩規則只依主色與圖案判斷，未考慮副色面積；印花與多色單品以「忙碌度」近似。');
  L.push('');
  L.push('## 演算法驗收（自動測試）', '', '| ID | 項目 | 結果 | 備註 |', '|---|---|---|---|');
  for (const r of results) L.push(`| ${r.id} | ${r.name} | ${r.ok ? 'PASS' : 'FAIL'} | ${r.notes.join('；').replace(/\|/g, '/')} |`);
  L.push('', '## 效能（Node，單執行緒，本機容器）', '', '| 衣物數 | 理論組合 | 有效 | 待確認 | analyze | recommend | gaps |', '|---|---|---|---|---|---|---|');
  for (const [n, p] of Object.entries(perf)) L.push(`| ${n} | ${p.theoretical} | ${p.valid} | ${p.pending} | ${p.analyze} ms | ${p.recommend} ms | ${p.gaps} ms |`);
  L.push('', '瀏覽器內（Web Worker）的實測數據見 TEST_REPORT.md。', '');
  return L.join('\n');
}
