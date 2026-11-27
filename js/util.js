// KASANE. — shared utilities (no dependencies)

export const APP_VERSION = '0.5.1';
export const APP_LABEL = 'Phase 5 v0.2';

const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' };
/** Escape any value for safe insertion into HTML text or quoted attributes. */
export function esc(v) {
  if (v === null || v === undefined) return '';
  return String(v).replace(/[&<>"'`]/g, (c) => ESC_MAP[c]);
}

/** RFC4122 v4 UUID; uses crypto.randomUUID when available. */
export function uid() {
  if (globalThis.crypto && typeof crypto.randomUUID === 'function') {
    try { return crypto.randomUUID(); } catch (_) { /* insecure context */ }
  }
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const HEX_RE = /^#[0-9a-f]{6}$/i;

export function nowISO() { return new Date().toISOString(); }

/** Remove control chars (keeps \n when multiline), normalise and trim, cap length. */
export function cleanText(v, max = 200, multiline = false) {
  if (v === null || v === undefined) return '';
  let s = String(v).normalize('NFC');
  s = multiline
    ? s.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000B-\u001F\u007F​-‏‪-‮⁦-⁩]/g, '')
    : s.replace(/[\u0000-\u001F\u007F​-‏‪-‮⁦-⁩]/g, ' ');
  s = s.trim();
  if (!multiline) s = s.replace(/\s{2,}/g, ' ');
  return [...s].slice(0, max).join('');
}

/** Returns {ok, value, error} — only http(s) URLs are accepted. Empty is ok. */
export function checkUrl(raw) {
  const s = cleanText(raw, 2048);
  if (!s) return { ok: true, value: '' };
  let u;
  try { u = new URL(s); } catch (_) {
    try { u = new URL('https://' + s); } catch (__) { return { ok: false, error: '網址格式不正確' }; }
    if (!/^[^\s/]+\.[^\s/]+/.test(s)) return { ok: false, error: '網址格式不正確' };
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return { ok: false, error: '只接受 http:// 或 https:// 開頭的網址' };
  if (u.username || u.password) return { ok: false, error: '網址不可包含帳號或密碼' };
  return { ok: true, value: u.href };
}

export function fmtBytes(n) {
  if (!Number.isFinite(n) || n <= 0) return '0 KB';
  if (n < 1024 * 1024) return Math.max(1, Math.round(n / 1024)) + ' KB';
  if (n < 1024 * 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + ' MB';
  return (n / 1024 / 1024 / 1024).toFixed(2) + ' GB';
}

export function fmtDate(iso, withTime = false) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = (x) => String(x).padStart(2, '0');
  const s = `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())}`;
  return withTime ? `${s} ${p(d.getHours())}:${p(d.getMinutes())}` : s;
}

export function fmtPrice(v, cur = 'TWD') {
  if (!Number.isFinite(v)) return '';
  const n = v.toLocaleString('zh-TW', { maximumFractionDigits: 2 });
  return cur === 'TWD' ? `NT$${n}` : `${cur} ${n}`;
}

export function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

let toastTimer;
export function toast(msg, kind = 'info', ms = 2600) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.dataset.kind = kind;
  el.style.display = 'block';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.style.display = 'none'; }, kind === 'error' ? Math.max(ms, 4800) : ms);
}

/** Download a Blob as a file (no network). */
export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 4000);
}

export function safeFileName(s) {
  return (cleanText(s, 40).replace(/[\\/:*?"<>|\s]+/g, '_') || 'wardrobe');
}

export function stamp(d = new Date()) {
  const p = (x) => String(x).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

export async function sha256Hex(buf) {
  if (!globalThis.crypto || !crypto.subtle) return null;
  const h = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(h)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

/** Human readable error explanation for storage failures. */
export function storageErrorMessage(err) {
  const name = err && (err.name || (err.target && err.target.error && err.target.error.name));
  if (name === 'QuotaExceededError') return '儲存空間不足，資料未儲存。請刪除部分衣物或備份後清理空間。';
  if (name === 'InvalidStateError') return '資料庫連線已關閉，請重新整理後再試。';
  if (name === 'VersionError') return '資料庫版本較新，請重新整理以載入最新版本。';
  if (name === 'ProfileMismatch') return '資料不屬於目前的衣櫥，操作已取消。';
  return '儲存失敗，資料未寫入。' + (err && err.message ? `（${err.message}）` : '');
}
