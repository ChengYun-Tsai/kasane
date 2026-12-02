// KASANE. Phase 5 — unit tests for pure modules: vision helpers, classification policy, weather parsing,
// weather → conditions layer, URL validation. Node ≥ 18. Usage: node tests/ai_unit_test.mjs [--json out.json]
import { writeFileSync } from 'node:fs';
import { maskToAlpha, normalizeMask, dominantColors, nearestPalette, colorSuggestion, patternHint, categorySuggestion, softmax, toTensorCHW } from '../js/ai/vision.js';
import { IMAGENET_MAP } from '../js/ai/imagenet-map.js';
import { parseForecast, forecastUrl, codeText, cacheKeyFor, getWeather, assess, clearWeatherCache, onWeatherCleared, dateAt, FRESH_MS, MIN_REFRESH_MS, FAIL_BACKOFF_MS } from '../js/weather/weather.js';
import { conditionsFromWeather, applyWeather, rainReady, rainInfo } from '../js/weather/today.js';
import { validateImportUrl } from '../js/urlimport.js';
import { COLORS, MULTI_COLOR, normaliseWeatherSetting, normaliseOutfit } from '../js/models.js';
import { ASSETS } from '../js/ai/manifest.js';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const results = []; let cur;
function test(id, name, fn) { cur = { id, name, ok: true, checks: [] }; try { fn(); } catch (e) { cur.ok = false; cur.checks.push(`EXC ${e.stack}`); } results.push(cur); console.log(`${cur.ok ? 'PASS' : 'FAIL'} ${id} ${name}${cur.ok ? '' : `\n   ${cur.checks.filter((c) => !c.startsWith('✓')).join('\n   ')}`}`); }
const check = (c, m) => { cur.checks.push(`${c ? '✓' : '✗'} ${m}`); if (!c) cur.ok = false; };

test('U01', 'model files match the pinned SHA-256 and sizes', () => {
  for (const a of Object.values(ASSETS)) {
    const b = readFileSync(new URL(`../${a.path}`, import.meta.url));
    check(b.byteLength === a.bytes, `${a.path} size ${b.byteLength}`);
    check(createHash('sha256').update(b).digest('hex') === a.sha256, `${a.path} sha256`);
  }
});
test('U02', 'mask → alpha: threshold, soft edge, resize', () => {
  const size = 4; const m = new Float32Array(size * size); for (let i = 0; i < 16; i += 1) m[i] = (i % 4) / 3;
  const hard = maskToAlpha(m, size, 8, 8, 0.5, 0);
  check(hard[0] === 0 && hard[7] === 255, 'hard edge 0 / 255');
  const soft = maskToAlpha(m, size, 8, 8, 0.5, 0.2);
  check([...soft].some((v) => v > 0 && v < 255), 'soft edge has partial alpha');
  const n = normalizeMask(new Float32Array([2, 4, 6])); check(n[0] === 0 && n[2] === 1, 'normalize min-max');
  const t = toTensorCHW(new Uint8ClampedArray([255, 0, 0, 255]), 1, 1); check(t.length === 3 && t[0] > 2, 'CHW tensor normalised');
});
test('U03', 'dominant colours ignore background pixels (mask weights) and are deterministic', () => {
  const n = 100 * 100; const px = new Uint8ClampedArray(n * 4); const w = new Float32Array(n);
  for (let i = 0; i < n; i += 1) { const fg = (i % 100) > 30 && (i % 100) < 70; px.set(fg ? [47, 59, 82, 255] : [240, 238, 230, 255], i * 4); w[i] = fg ? 1 : 0; }
  const a = dominantColors(px, w); const b = dominantColors(px, w);
  check(JSON.stringify(a) === JSON.stringify(b), 'same input → same clusters');
  const s = colorSuggestion(a, COLORS, MULTI_COLOR);
  check(s.primary.name === '海軍藍' && s.confidence === 'high', `navy garment on light background → ${s.primary.name} (${s.confidence})`);
  const all = dominantColors(px, null); const s2 = colorSuggestion(all, COLORS, MULTI_COLOR);
  check(s2.primary.name !== '海軍藍' || s2.confidence === 'low', 'without the mask the background interferes (shows why the mask is used)');
});
test('U04', 'multi-colour and low-confidence colours are not presented as certain', () => {
  const n = 90 * 90; const px = new Uint8ClampedArray(n * 4);
  const cols = [[200, 40, 40], [40, 160, 60], [40, 60, 200]];
  for (let i = 0; i < n; i += 1) px.set([...cols[Math.floor((i % 90) / 30)], 255], i * 4);
  const s = colorSuggestion(dominantColors(px, null), COLORS, MULTI_COLOR);
  check(s.primary.name === '多色' && s.confidence === 'low', `three equal colours → ${s.primary.name} (${s.confidence})`);
  const p = patternHint(dominantColors(px, null), 30); check(p.value === null, 'busy garment → no pattern suggestion');
});
test('U05', 'classification policy: only verified categories, otherwise pending / unsupported', () => {
  const idx = (label) => IMAGENET_MAP.find((x) => x[1] === label)[0];
  const probs = (label, p) => { const a = new Float64Array(1000).fill((1 - p) / 999); a[idx(label)] = p; return a; };
  const jean = categorySuggestion(probs('jean', 0.9));
  check(jean.status === 'suggest' && jean.category === 'bottom' && jean.subcategory === 'jeans', 'jean 0.9 → bottom / jeans');
  const coat = categorySuggestion(probs('trench coat', 0.95));
  check(coat.status === 'unsupported' && coat.category === null, 'trench coat → unsupported (outer not verified), nothing filled');
  const weak = categorySuggestion(probs('jersey', 0.3));
  check(weak.status === 'pending' && weak.category === null, 'jersey 0.3 → pending');
  const sm = softmax([1, 2, 3]); check(Math.abs(sm.reduce((a, b) => a + b, 0) - 1) < 1e-9, 'softmax sums to 1');
});
const SAMPLE = { latitude: 25.0, longitude: 121.5, timezone: 'Asia/Taipei', current_units: { temperature_2m: '°C' }, current: { time: '2026-11-27T19:00', interval: 900, temperature_2m: 21.4, apparent_temperature: 20.1, weather_code: 61, precipitation: 0.3 },
  daily_units: { temperature_2m_max: '°C' }, daily: { time: ['2026-11-27'], weather_code: [61], temperature_2m_max: [23.8], temperature_2m_min: [17.2], precipitation_probability_max: [70], apparent_temperature_max: [23.0], apparent_temperature_min: [16.1] } };
test('U06', 'Open-Meteo response parsing (documented format) and request URL', () => {
  const w = parseForecast(SAMPLE, 1000);
  check(w.tmax === 23.8 && w.tmin === 17.2 && w.precipProb === 70 && w.temp === 21.4 && w.apparent === 20.1, 'values read as-is');
  check(w.text === '小雨' && w.rainCode === true && w.source === 'Open-Meteo' && w.fetchedAt === 1000, 'code text, source, time');
  let threw = false; try { parseForecast({ daily: { time: ['x'], temperature_2m_max: [null] } }, 1); } catch (_) { threw = true; }
  check(threw, 'missing max/min → error (never invented)');
  const u = new URL(forecastUrl(25.0478, 121.5319));
  check(u.origin === 'https://api.open-meteo.com' && u.searchParams.get('latitude') === '25.05' && u.searchParams.get('timezone') === 'auto', 'rounded coordinates, auto timezone');
  check(codeText(999) === '未知' && cacheKeyFor({ latitude: 25.05, longitude: 121.53 }) === '25.05,121.53', 'unknown code / cache key');
});
test('U07', 'weather → conditions (season, swing, rain)', () => {
  const hot = conditionsFromWeather({ tmax: 31, tmin: 26, precipProb: 10 }, 6);
  check(hot.season === '夏' && hot.hot && !hot.rain && !hot.bigSwing, 'hot day → 夏');
  const cold = conditionsFromWeather({ tmax: 12, tmin: 4, precipProb: 60 }, 0);
  check(cold.season === '冬' && cold.cold && cold.rain && cold.bigSwing, 'cold rainy day with 8°C swing');
  check(conditionsFromWeather({ tmax: 22, tmin: 15 }, 3).season === '春' && conditionsFromWeather({ tmax: 22, tmin: 15 }, 9).season === '秋', 'mild days: calendar half');
});
test('U08', 'today layer: removes clearly unsuitable looks, never assumes waterproofing or warmth', () => {
  const g = (id, cat, extra = {}) => [id, { id, category: cat, status: 'active', name: id, ...extra }];
  const gm = new Map([g('t1', 'top', { thickness: '厚' }), g('t2', 'top', { thickness: '輕薄' }), g('b1', 'bottom', { thickness: '適中' }), g('s1', 'shoes'), g('s2', 'shoes', { material: '防水皮革' }), g('o1', 'outer', { name: '風衣' })]);
  const it = (sig, top, shoes, extra = {}) => ({ sig, slots: { top, bottom: 'b1', shoes, onepiece: null, outer: null }, reasons: [], cautions: [], ...extra });
  const hot = applyWeather([it('a', 't1', 's1'), it('b', 't2', 's1')], gm, conditionsFromWeather({ tmax: 30, tmin: 24, precipProb: 0 }, 6));
  check(hot.items.length === 1 && hot.items[0].sig === 'b' && hot.removed[0].sig === 'a', 'thick top removed at 30°C');
  const rain = applyWeather([it('a', 't2', 's1'), it('b', 't2', 's2')], gm, conditionsFromWeather({ tmax: 22, tmin: 18, precipProb: 80 }, 3));
  check(rain.items[0].sig === 'b' && rain.items[0].weatherReasons.some((r) => /防水/.test(r)), 'explicitly waterproof shoes ranked first');
  check(rain.items[1].weatherCautions.some((r) => /沒有標示防水/.test(r)), 'other shoes: caution, not assumed waterproof');
  check(rainReady({ material: 'Gore-Tex' }) && !rainReady({ material: '皮革', name: '黑色靴子' }), 'only explicit text counts');
  const swing = applyWeather([it('a', 't2', 's1', { suggestOuter: 'o1' }), it('c', 't2', 's1')], gm, conditionsFromWeather({ tmax: 24, tmin: 14 }, 3));
  check(swing.items[0].weatherReasons.some((r) => /風衣/.test(r)) && swing.items[1].weatherCautions.some((r) => /沒有和這套相容的外套/.test(r)), 'big swing → outer suggestion or caution');
  const unk = applyWeather([it('a', 't2', 's1')], new Map([...gm, ['b1', { id: 'b1', category: 'bottom', status: 'active' }]]), conditionsFromWeather({ tmax: 22, tmin: 18 }, 3));
  check(unk.items[0].weatherCautions.some((r) => /未填厚薄/.test(r)), 'missing thickness → reminder');
});
test('U09', 'URL validation: only http(s), no credentials, no script URLs', () => {
  const bad = ['javascript:alert(1)', 'data:text/html,hi', 'file:///etc/passwd', 'ftp://x.com/a', 'https://user:pass@shop.com/p', 'https://exa mple.com', '', 'x'.repeat(3000)];
  for (const b of bad) check(!validateImportUrl(b).ok, `rejected: ${b.slice(0, 40)}`);
  check(validateImportUrl('shop.example.com/item/1').url === 'https://shop.example.com/item/1', 'bare host → https');
  check(validateImportUrl('http://127.0.0.1:9000/p').ok, 'http allowed');
});
test('U10', 'per-profile weather setting & outfit reference field normalisation', () => {
  const w = normaliseWeatherSetting({ location: { name: '<b>臺北</b>', latitude: 25.04781, longitude: 121.53185, timezone: 'Asia/Taipei' } });
  check(w.location.latitude === 25.05 && w.location.longitude === 121.53, 'coordinates rounded to 2 decimals');
  check(normaliseWeatherSetting({ location: { latitude: 999, longitude: 0 } }).location === null, 'invalid coordinates dropped');
  const o = normaliseOutfit({ templateId: 'top-bottom-shoes', slots: { top: null, bottom: null, shoes: null }, name: 'x', referenceAssetId: '11111111-1111-4111-8111-111111111111' }, '22222222-2222-4222-8222-222222222222');
  check(o.value && o.value.referenceAssetId === '11111111-1111-4111-8111-111111111111', 'referenceAssetId kept');
});


// ---------------- Phase 5 v0.2: weather cache, freshness, rain wording, cold mornings, invalid data ----------------
// In-memory localStorage + a counting fetch stub (no network). Times are passed explicitly (`now`).
const store = new Map();
globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
const NET = { calls: 0, mode: 'ok', date: '2026-11-27', tmax: 23, tmin: 17 };
globalThis.fetch = async (url) => {
  NET.calls += 1;
  if (NET.mode === 'offline') throw new TypeError('Failed to fetch');
  if (NET.mode === 'http') return { ok: false, status: 503, json: async () => ({}) };
  return { ok: true, status: 200, json: async () => ({ ...SAMPLE, utc_offset_seconds: 28800, daily: { ...SAMPLE.daily, time: [NET.date], temperature_2m_max: [NET.tmax], temperature_2m_min: [NET.tmin] } }) };
};
const LOC = { latitude: 25.05, longitude: 121.53 };
const T0 = Date.parse('2026-11-27T09:00:00+08:00');
const MIN = 60 * 1000;
async function atest(id, name, fn) { cur = { id, name, ok: true, checks: [] }; try { await fn(); } catch (e) { cur.ok = false; cur.checks.push(`EXC ${e.stack}`); } results.push(cur); console.log(`${cur.ok ? 'PASS' : 'FAIL'} ${id} ${name}${cur.ok ? '' : `\n   ${cur.checks.filter((c) => !c.startsWith('✓')).join('\n   ')}`}`); }

await atest('U11', 'manual refresh: 2-minute minimum only; automatic: 30-minute cache', async () => {
  clearWeatherCache(); NET.calls = 0; NET.mode = 'ok'; NET.date = '2026-11-27';
  const a = await getWeather(LOC, { now: T0 }); check(NET.calls === 1 && !a.fromCache, 'first load → 1 request');
  const b = await getWeather(LOC, { force: true, now: T0 + 1 * MIN }); check(NET.calls === 1 && b.throttled && b.retryInMs === MIN_REFRESH_MS - MIN, 'manual refresh after 1 min → no request (throttled, 60 s left)');
  const c = await getWeather(LOC, { now: T0 + 15 * MIN }); check(NET.calls === 1 && c.fromCache, 'automatic after 15 min → cache');
  const d = await getWeather(LOC, { force: true, now: T0 + 15 * MIN }); check(NET.calls === 2 && !d.fromCache && d.data.fetchedAt === T0 + 15 * MIN, 'manual refresh after 15 min → request sent (v0.1 sent 0)');
  const e = await getWeather(LOC, { force: true, now: T0 + 16 * MIN }); check(NET.calls === 2 && e.throttled, 'manual again 1 min later → throttled');
  const f = await getWeather(LOC, { now: T0 + 15 * MIN + FRESH_MS + 1 }); check(NET.calls === 3 && !f.fromCache, 'automatic after the 30-min cache expires → request');
});
await atest('U12', 'failures back off for 2 minutes (no request loop); last good data kept and marked', async () => {
  clearWeatherCache(); NET.calls = 0; NET.mode = 'ok';
  await getWeather(LOC, { now: T0 });
  NET.mode = 'offline';
  const a = await getWeather(LOC, { force: true, now: T0 + 40 * MIN }); check(NET.calls === 2 && a.error && a.data && a.data.fetchedAt === T0, 'offline: error + previous data');
  const b = await getWeather(LOC, { now: T0 + 41 * MIN }); const c = await getWeather(LOC, { force: true, now: T0 + 41.5 * MIN });
  check(NET.calls === 2 && b.backoff && c.backoff && /無法連線/.test(c.error), 'within 2 min of the failure: no new request (auto or manual)');
  NET.mode = 'ok'; const d = await getWeather(LOC, { now: T0 + 40 * MIN + FAIL_BACKOFF_MS + 1 }); check(NET.calls === 3 && !d.error, 'after the back-off: request again and recover');
  clearWeatherCache(); NET.calls = 0; NET.mode = 'http';
  const e = await getWeather(LOC, { now: T0 }); check(e.data === null && /HTTP 503/.test(e.error), 'no cache + HTTP error → no data, never invented');
});
await atest('U13', 'freshness recomputed from the clock; yesterday’s forecast is never today’s', async () => {
  clearWeatherCache(); NET.calls = 0; NET.mode = 'ok'; NET.date = '2026-11-27';
  const r = await getWeather(LOC, { now: T0 });
  const d = r.data;
  check(!assess(d, T0 + 10 * MIN).stale && assess(d, T0 + 3.5 * 60 * MIN).stale, 'same data: fresh at +10 min, stale at +3.5 h (no new request needed to know)');
  const nextDay = Date.parse('2026-11-28T00:30:00+08:00');
  const a = assess(d, nextDay); check(a.notToday && a.stale && !a.fresh && a.today === '2026-11-28', 'after midnight at the location → not today, even though only 15.5 h old');
  NET.mode = 'offline'; const y = await getWeather(LOC, { now: nextDay }); check(NET.calls === 2 && y.notToday && y.data.date === '2026-11-27', 'next day: cache is not reused automatically; offline → returned as not-today');
  check(dateAt(Date.parse('2026-11-27T17:00:00Z'), 28800) === '2026-11-28' && dateAt(Date.parse('2026-11-27T17:00:00Z'), -18000) === '2026-11-27', 'date is taken at the location (UTC offset)');
});
await atest('U14', 'clearing the weather cache clears memory state and the next call fetches again', async () => {
  clearWeatherCache(); NET.calls = 0; NET.mode = 'ok';
  await getWeather(LOC, { now: T0 }); let hooked = 0; const off = onWeatherCleared(() => { hooked += 1; });
  NET.mode = 'offline'; await getWeather(LOC, { force: true, now: T0 + 40 * MIN }); // failure recorded → back-off active
  clearWeatherCache(); off(); NET.mode = 'ok';
  const r = await getWeather(LOC, { now: T0 + 40.5 * MIN });
  check(hooked === 1 && NET.calls === 3 && !r.fromCache && !r.backoff && store.size === 1, 'hook called; no stale back-off; fresh request; cache rebuilt');
});
test('U15', 'rain wording: negations, conflicts and unknown never count as rain-ready', () => {
  const no = ['不防水', '非防水材質', '雨天不可穿', 'not waterproof', 'Not water-resistant', 'non-waterproof', '下雨天不宜', '怕水，雨中穿會變色', '防水性差', '沒有防水'];
  const yes = ['防水', '防潑水外層', 'Gore-Tex', '雨靴', '雨天可穿', 'waterproof', '適合雨天', '晴雨兩用'];
  for (const n of no) check(rainInfo({ notes: n }) === 'no' && !rainReady({ notes: n }), `「${n}」→ no`);
  for (const y of yes) check(rainInfo({ notes: y }) === 'yes', `「${y}」→ yes`);
  check(rainInfo({ material: '防水皮革', notes: '雨天不可穿' }) === 'conflict' && !rainReady({ material: '防水皮革', notes: '雨天不可穿' }), 'material says waterproof, notes say no → conflict (not ready)');
  check(rainInfo({ name: '黑色靴子', material: '皮革' }) === 'unknown', 'no information → unknown');
  const gm = new Map([['t', { id: 't', category: 'top', thickness: '適中' }], ['b', { id: 'b', category: 'bottom', thickness: '適中' }],
    ['s1', { id: 's1', category: 'shoes', status: 'active', name: '帆布鞋', notes: '不防水' }], ['s2', { id: 's2', category: 'shoes', status: 'active', name: '短靴', material: '防水皮革', notes: '雨天不可穿' }],
    ['s3', { id: 's3', category: 'shoes', status: 'active', name: '雨靴' }]]);
  const it = (sig, sh) => ({ sig, slots: { top: 't', bottom: 'b', shoes: sh }, reasons: [], cautions: [] });
  const r = applyWeather([it('a', 's1'), it('b', 's2'), it('c', 's3')], gm, conditionsFromWeather({ tmax: 22, tmin: 18, precipProb: 90 }, 3));
  check(r.items[0].sig === 'c' && r.items[0].rainBoost === 1, 'only the explicit 雨靴 gets rain priority');
  check(r.items.find((x) => x.sig === 'a').weatherCautions.some((c) => /不防水/.test(c)), '「不防水」→ caution');
  check(r.items.find((x) => x.sig === 'b').weatherCautions.some((c) => /互相矛盾/.test(c)), 'conflict → ask the user to check');
});
test('U16', '22°C / 5°C: daytime is not cold, mornings/evenings are — advice, not blanket removal', () => {
  const c = conditionsFromWeather({ tmax: 22, tmin: 5, precipProb: 0 }, 10);
  check(!c.cold && c.coldEdges && c.coolEdges && c.bigSwing && c.season === '秋', `cold=${c.cold} coldEdges=${c.coldEdges} swing=${c.swing}`);
  const gm = new Map([['t1', { id: 't1', category: 'top', thickness: '輕薄' }], ['t2', { id: 't2', category: 'top', thickness: '厚' }], ['t3', { id: 't3', category: 'top' }],
    ['b', { id: 'b', category: 'bottom', thickness: '適中' }], ['s', { id: 's', category: 'shoes' }], ['o', { id: 'o', category: 'outer', name: '羊毛大衣' }]]);
  const it = (sig, top, extra = {}) => ({ sig, slots: { top, bottom: 'b', shoes: 's' }, reasons: [], cautions: [], ...extra });
  const r = applyWeather([it('thin', 't1'), it('thick', 't2'), it('unknown', 't3'), it('withOuter', 't1', { suggestOuter: 'o' })], gm, c);
  check(r.items.length === 4 && r.removed.length === 0, 'no look removed just because the morning is cold');
  check(r.items[0].sig === 'withOuter' && r.items[0].weatherReasons.some((x) => /羊毛大衣|外套/.test(x)), 'look with a compatible outer ranks first, with advice');
  check(r.items.find((x) => x.sig === 'thin').weatherCautions.some((x) => /早晚只有 5°C/.test(x)), 'thin look without outer → warm-up caution');
  check(r.items.find((x) => x.sig === 'unknown').weatherCautions.some((x) => /未填厚薄/.test(x)), 'unknown thickness → not assumed warm');
  const cold = conditionsFromWeather({ tmax: 12, tmin: 5 }, 0); check(cold.cold && !cold.coldEdges, '12°C / 5°C stays a cold day (existing rule)');
  const mild = conditionsFromWeather({ tmax: 24, tmin: 18 }, 3); check(!mild.coolEdges && !mild.coldEdges, '24°C / 18°C: no cold-edge advice');
});
test('U17', 'invalid forecasts are rejected (date, max < min, impossible values)', () => {
  const bad = (patch) => { try { parseForecast({ ...SAMPLE, daily: { ...SAMPLE.daily, ...patch } }, 1); return false; } catch (_) { return true; } };
  check(bad({ time: [] }) && bad({ time: ['2026-13-40'] }) && bad({ time: ['yesterday'] }), 'missing / invalid date');
  check(bad({ temperature_2m_max: [5], temperature_2m_min: [22] }), 'max 5 < min 22');
  check(bad({ temperature_2m_max: [999] }) && bad({ temperature_2m_min: ['17'] }), 'impossible / non-numeric temperature');
  const ok = parseForecast({ ...SAMPLE, utc_offset_seconds: 28800, daily: { ...SAMPLE.daily, precipitation_probability_max: [150] } }, 1);
  check(ok.precipProb === null && ok.utcOffset === 28800, 'out-of-range rain probability → unknown (not invented); offset kept');
});

const passed = results.filter((r) => r.ok).length;
console.log(`\n${passed}/${results.length} Phase 5 unit tests passed`);
const i = process.argv.indexOf('--json'); if (i > 0) writeFileSync(process.argv[i + 1], JSON.stringify({ suite: 'ai-unit', passed, total: results.length, results }, null, 2));
process.exit(passed === results.length ? 0 : 1);
