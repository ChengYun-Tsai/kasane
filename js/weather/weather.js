import { toTW, matchTaiwanCities } from '../zhtw.js';
// KASANE. Phase 5 — Open-Meteo weather (free, non-commercial, no key; data CC BY 4.0).
// Requests carry only rounded coordinates — no account, no cookies. Results are cached in localStorage
// (not in the wardrobe database) and reused for 30 minutes (automatic) / 2 minutes (manual refresh); failures
// fall back to the last good data, clearly marked, and back off for 2 minutes. Freshness and "is this today's
// forecast" are recomputed from the clock every time. No made-up weather is ever shown.
export const FORECAST = 'https://api.open-meteo.com/v1/forecast';
export const GEOCODE = 'https://geocoding-api.open-meteo.com/v1/search';
export const FRESH_MS = 30 * 60 * 1000;       // reuse cached data for 30 min (well under 10,000 calls/day)
export const STALE_MS = 3 * 60 * 60 * 1000;   // older than 3 h → labelled 可能已過期
export const MIN_REFRESH_MS = 2 * 60 * 1000;  // manual refresh at most every 2 min
export const FAIL_BACKOFF_MS = 2 * 60 * 1000; // after a failed request, wait before trying again (auto and manual)
const KEY = 'kasane-weather-v1';
const TIMEOUT = 10000;

// WMO weather interpretation codes → Traditional Chinese
export const WMO = {
  0: ['晴', false], 1: ['大致晴朗', false], 2: ['局部多雲', false], 3: ['陰', false], 45: ['霧', false], 48: ['霧凇', false],
  51: ['毛毛雨', true], 53: ['毛毛雨', true], 55: ['較強毛毛雨', true], 56: ['凍毛毛雨', true], 57: ['凍毛毛雨', true],
  61: ['小雨', true], 63: ['中雨', true], 65: ['大雨', true], 66: ['凍雨', true], 67: ['凍雨', true],
  71: ['小雪', false], 73: ['中雪', false], 75: ['大雪', false], 77: ['雪粒', false],
  80: ['陣雨', true], 81: ['較強陣雨', true], 82: ['強陣雨', true], 85: ['陣雪', false], 86: ['強陣雪', false],
  95: ['雷雨', true], 96: ['雷雨伴隨冰雹', true], 99: ['強雷雨伴隨冰雹', true],
};
export const codeText = (c) => (WMO[c] ? WMO[c][0] : '未知');

export function forecastUrl(lat, lon) {
  const p = new URLSearchParams({
    latitude: lat.toFixed(2), longitude: lon.toFixed(2),
    current: 'temperature_2m,apparent_temperature,weather_code,precipitation',
    daily: 'temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code,apparent_temperature_max,apparent_temperature_min',
    timezone: 'auto', forecast_days: '1',
  });
  return `${FORECAST}?${p}`;
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
function validDate(v) {
  const m = typeof v === 'string' && DATE_RE.exec(v); if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}
/** Validate + normalise an Open-Meteo forecast response. Throws on missing or impossible essentials (never invents values). */
export function parseForecast(j, fetchedAt) {
  const n = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const temp = (v) => { const x = n(v); return x !== null && x >= -90 && x <= 60 ? x : null; };
  if (!j || typeof j !== 'object' || !j.daily || !Array.isArray(j.daily.time)) throw new Error('天氣資料格式不正確');
  const d = j.daily; const c = j.current || {};
  if (!validDate(d.time[0])) throw new Error('天氣資料缺少有效日期');
  const rawMax = d.temperature_2m_max && d.temperature_2m_max[0]; const rawMin = d.temperature_2m_min && d.temperature_2m_min[0];
  if (n(rawMax) === null || n(rawMin) === null) throw new Error('天氣資料缺少最高／最低溫');
  const tmax = temp(rawMax); const tmin = temp(rawMin);
  if (tmax === null || tmin === null) throw new Error('天氣資料的溫度超出合理範圍');
  if (tmax < tmin) throw new Error('天氣資料異常（最高溫低於最低溫）');
  const code = n(c.weather_code) ?? n(d.weather_code && d.weather_code[0]);
  const prob = n(d.precipitation_probability_max && d.precipitation_probability_max[0]);
  const off = n(j.utc_offset_seconds);
  return {
    date: d.time[0], temp: temp(c.temperature_2m), apparent: temp(c.apparent_temperature), tmax, tmin,
    apparentMax: temp(d.apparent_temperature_max && d.apparent_temperature_max[0]), apparentMin: temp(d.apparent_temperature_min && d.apparent_temperature_min[0]),
    precipProb: prob !== null && prob >= 0 && prob <= 100 ? prob : null, code, text: code === null ? '未知' : codeText(code),
    rainCode: code !== null && !!(WMO[code] && WMO[code][1]), dataTime: typeof c.time === 'string' ? c.time : null,
    timezone: typeof j.timezone === 'string' ? j.timezone : null, utcOffset: off !== null && Math.abs(off) <= 14 * 3600 ? off : null, fetchedAt, source: 'Open-Meteo',
  };
}

/** Calendar date (YYYY-MM-DD) at the forecast location (utcOffset in seconds), or on this device when unknown. */
export function dateAt(now, utcOffset) {
  if (typeof utcOffset === 'number') return new Date(now + utcOffset * 1000).toISOString().slice(0, 10);
  const d = new Date(now); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
/**
 * Freshness of weather data at time `now` — always recomputed from the clock, never stored.
 * fresh: may be reused without a request; stale: older than 3 h or not today's; notToday: another day's forecast.
 */
export function assess(data, now = Date.now()) {
  if (!data) return null;
  const age = Math.max(0, now - data.fetchedAt);
  const today = dateAt(now, data.utcOffset);
  const notToday = data.date !== today;
  return { age, today, notToday, fresh: age < FRESH_MS && !notToday, stale: notToday || age > STALE_MS };
}

function readCache() { try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (_) { return {}; } }
function writeCache(c) { try { localStorage.setItem(KEY, JSON.stringify(c)); } catch (_) { /* storage full / private mode: just don't cache */ } }
export const cacheKeyFor = (loc) => `${loc.latitude.toFixed(2)},${loc.longitude.toFixed(2)}`;
export function cached(loc) { const e = readCache()[cacheKeyFor(loc)]; return e && e.data ? e.data : null; }
const clearHooks = new Set();
/** Called after the weather cache is cleared (memory state elsewhere must be reset too). */
export function onWeatherCleared(fn) { clearHooks.add(fn); return () => clearHooks.delete(fn); }
let cacheGen = 0;
export function clearWeatherCache() {
  try { localStorage.removeItem(KEY); } catch (_) { /* noop */ }
  cacheGen += 1; inflight.clear(); fails.clear();
  for (const fn of clearHooks) { try { fn(); } catch (_) { /* noop */ } }
}

async function getJson(url) {
  const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), TIMEOUT);
  try {
    const res = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal: ctrl.signal });
    if (!res.ok) throw new Error(`天氣服務回應錯誤（HTTP ${res.status}）`);
    return await res.json();
  } catch (e) {
    if (e && e.name === 'AbortError') throw new Error('天氣服務回應逾時');
    if (e instanceof SyntaxError) throw new Error('天氣資料格式不正確');
    throw e instanceof TypeError ? new Error('無法連線到天氣服務（可能離線）') : e;
  } finally { clearTimeout(t); }
}

const inflight = new Map();
const fails = new Map(); // key -> { at, msg } of the last failed request (memory only)
/**
 * Weather for a location → { data, stale, notToday, error, fromCache, throttled, backoff }.
 * data is null only when nothing has ever been fetched for this location.
 *  - automatic (force=false): reuse data younger than 30 min that is still today's;
 *  - manual (force=true): only the 2-minute minimum interval applies;
 *  - after a failure, no new request for 2 minutes (both modes) — the last good data is returned with the error.
 */
export async function getWeather(loc, { force = false, now = Date.now() } = {}) {
  const key = cacheKeyFor(loc);
  const entry = readCache()[key];
  const data = entry && entry.data ? entry.data : null;
  const a = assess(data, now);
  const fromCache = (extra) => ({ data, stale: a ? a.stale : true, notToday: a ? a.notToday : false, error: null, fromCache: !!data, throttled: false, backoff: false, ...extra });
  const f = fails.get(key);
  const recent = f && now - f.at < FAIL_BACKOFF_MS ? f.msg : null; // keep reporting a just-failed update
  if (data && !force && a.fresh) return fromCache({ error: recent });
  if (data && force && a.age < MIN_REFRESH_MS && !a.notToday) return fromCache({ throttled: true, retryInMs: MIN_REFRESH_MS - a.age, error: recent });
  if (f && now - f.at < FAIL_BACKOFF_MS) return fromCache({ error: f.msg, backoff: true, retryInMs: FAIL_BACKOFF_MS - (now - f.at) });
  if (inflight.has(key)) return inflight.get(key);
  const gen = cacheGen;
  const p = (async () => {
    try {
      const fresh = parseForecast(await getJson(forecastUrl(loc.latitude, loc.longitude)), now);
      if (gen === cacheGen) {
        const c = readCache(); c[key] = { data: fresh };
        for (const k of Object.keys(c)) if (!c[k].data || now - c[k].data.fetchedAt > 7 * 24 * 3600 * 1000) delete c[k]; // keep a week at most
        writeCache(c); fails.delete(key);
      }
      const fa = assess(fresh, now);
      return { data: fresh, stale: fa.stale, notToday: fa.notToday, error: null, fromCache: false, throttled: false, backoff: false };
    } catch (e) {
      const msg = e.message || '無法取得天氣';
      if (gen === cacheGen) fails.set(key, { at: now, msg });
      return fromCache({ error: msg, stale: true });
    } finally { if (inflight.get(key) === p) inflight.delete(key); }
  })();
  inflight.set(key, p);
  return p;
}

/** City search (Open-Meteo geocoding). */
/**
 * City search → [{ name, admin1, country, latitude, longitude, timezone, builtin? }], all in Taiwan Traditional Chinese.
 * Taiwan's 22 counties/cities come from the built-in list (no request). Other places use Open-Meteo geocoding with
 * language=zh (its documented codes are two-letter; zh-TW is not documented), and every name it returns is converted
 * locally to Taiwan Traditional Chinese — Simplified text from the service is never shown.
 */
export async function searchCity(q) {
  const s = String(q || '').trim().slice(0, 60);
  if (s.length < 1) return [];
  const local = matchTaiwanCities(s);
  if (local.length && /[\u3400-\u9fff]/.test(s)) return local; // a Taiwan county/city typed in Chinese: answered locally
  const j = await getJson(`${GEOCODE}?${new URLSearchParams({ name: s, count: '8', language: 'zh', format: 'json' })}`);
  const remote = (Array.isArray(j.results) ? j.results : []).filter((r) => Number.isFinite(r.latitude) && Number.isFinite(r.longitude)).map((r) => ({
    name: toTW(String(r.name || '')).slice(0, 60), admin1: toTW(String(r.admin1 || '')).slice(0, 60), country: toTW(String(r.country || '')).slice(0, 60),
    latitude: r.latitude, longitude: r.longitude, timezone: typeof r.timezone === 'string' ? r.timezone : null, countryCode: typeof r.country_code === 'string' ? r.country_code : '',
  }));
  // a Taiwan result close to a built-in county/city seat is shown once, with the built-in name
  const out = [...local];
  for (const r of remote) {
    if (r.countryCode === 'TW' && out.some((c) => c.builtin && Math.abs(c.latitude - r.latitude) < 0.08 && Math.abs(c.longitude - r.longitude) < 0.08)) continue;
    if (r.countryCode === 'TW' && r.country === '中國') r.country = '臺灣';
    out.push(r);
  }
  return out.slice(0, 10);
}
