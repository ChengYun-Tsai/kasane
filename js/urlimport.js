// KASANE. Phase 5 — product URL import (browser-only, no proxy).
// Reads a page only when the site itself allows cross-origin reads (CORS). Page scripts are never run,
// external HTML is never inserted, cookies/credentials are never sent. Images go through the normal
// decode checks. When a site does not allow it, the URL is kept and the user uploads a screenshot instead.
import { esc, cleanText } from './util.js';
import { openDialog, icon } from './ui.js';

export const LIMITS = { htmlBytes: 2 * 1024 * 1024, imageBytes: 15 * 1024 * 1024, timeoutMs: 12000, urlLength: 2048 };
export class ImportError extends Error { constructor(msg, code) { super(msg); this.name = 'ImportError'; this.code = code; } }

/** Only plain http(s) URLs without embedded credentials. */
export function validateImportUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return { ok: false, error: '請輸入網址' };
  if (s.length > LIMITS.urlLength) return { ok: false, error: '網址太長' };
  if (/\s/.test(s)) return { ok: false, error: '網址不可包含空白' };
  let u;
  try { u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(s) ? s : `https://${s}`); } catch (_) { return { ok: false, error: '網址格式不正確' }; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return { ok: false, error: '只支援 http／https 網址' };
  if (u.username || u.password) return { ok: false, error: '網址不可包含帳號密碼' };
  if (!u.hostname) return { ok: false, error: '網址格式不正確' };
  return { ok: true, url: u.href };
}

/** fetch with timeout, no credentials, no referrer, size cap. Throws ImportError with a reason code. */
export async function fetchLimited(url, maxBytes) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), LIMITS.timeoutMs);
  let res;
  try {
    res = await fetch(url, { mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'follow', cache: 'no-store', signal: ctrl.signal });
  } catch (e) {
    clearTimeout(timer);
    if (e && e.name === 'AbortError') throw new ImportError('網站回應逾時', 'timeout');
    throw new ImportError('這個網站不允許瀏覽器直接讀取（跨來源限制），或目前無法連線', 'cors');
  }
  try {
    const fin = new URL(res.url || url);
    if (fin.protocol !== 'https:' && fin.protocol !== 'http:') throw new ImportError('重新導向到不支援的網址', 'redirect');
    if (!res.ok) throw new ImportError(`網站回應錯誤（HTTP ${res.status}）`, 'http');
    const len = Number(res.headers.get('content-length') || 0);
    if (len && len > maxBytes) throw new ImportError('檔案超過大小限制', 'size');
    const reader = res.body.getReader(); const chunks = []; let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      got += value.byteLength;
      if (got > maxBytes) { ctrl.abort(); throw new ImportError('檔案超過大小限制', 'size'); }
      chunks.push(value);
    }
    const buf = new Uint8Array(got); let off = 0; for (const c of chunks) { buf.set(c, off); off += c.byteLength; }
    return { bytes: buf, finalUrl: fin.href, contentType: (res.headers.get('content-type') || '').toLowerCase() };
  } catch (e) {
    if (e instanceof ImportError) throw e;
    if (e && e.name === 'AbortError') throw new ImportError('網站回應逾時', 'timeout');
    throw new ImportError('讀取失敗', 'read');
  } finally { clearTimeout(timer); }
}

const num = (v) => { const n = Number(String(v).replace(/[^\d.]/g, '')); return Number.isFinite(n) && n > 0 ? n : null; };
function absUrl(v, base) { try { const u = new URL(String(v), base); return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null; } catch (_) { return null; } }

/**
 * Parse product data from HTML text. DOMParser builds an inert document: scripts never run and nothing
 * is inserted into the app. Only text values are read (Open Graph meta, JSON-LD Product, <title>).
 */
export function parseProductHtml(html, baseUrl) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const meta = (k) => { const el = doc.querySelector(`meta[property="${k}"], meta[name="${k}"]`); return el ? el.getAttribute('content') : null; };
  const out = { name: null, image: null, brand: null, price: null, currency: null, found: [] };
  // JSON-LD Product (parsed as data with JSON.parse — never evaluated)
  const products = [];
  const walk = (x) => { if (!x || typeof x !== 'object') return; if (Array.isArray(x)) { x.forEach(walk); return; } const t = x['@type']; if (t === 'Product' || (Array.isArray(t) && t.includes('Product'))) products.push(x); if (x['@graph']) walk(x['@graph']); };
  for (const s of doc.querySelectorAll('script[type="application/ld+json"]')) { try { walk(JSON.parse(s.textContent)); } catch (_) { /* ignore malformed */ } }
  const p = products[0];
  if (p) {
    out.found.push('JSON-LD Product');
    out.name = typeof p.name === 'string' ? p.name : null;
    const img = Array.isArray(p.image) ? p.image[0] : (p.image && typeof p.image === 'object' ? p.image.url : p.image);
    out.image = img ? absUrl(img, baseUrl) : null;
    const b = p.brand; out.brand = typeof b === 'string' ? b : b && typeof b.name === 'string' ? b.name : null;
    const off = Array.isArray(p.offers) ? p.offers[0] : p.offers;
    if (off && typeof off === 'object') { out.price = num(off.price ?? off.lowPrice); out.currency = typeof off.priceCurrency === 'string' ? off.priceCurrency.toUpperCase() : null; }
  }
  const ogTitle = meta('og:title'); const ogImg = meta('og:image') || meta('og:image:url'); const ogPrice = meta('product:price:amount') || meta('og:price:amount');
  if (ogTitle || ogImg) out.found.push('Open Graph');
  if (!out.name && ogTitle) out.name = ogTitle;
  if (!out.image && ogImg) out.image = absUrl(ogImg, baseUrl);
  if (out.price === null && ogPrice) { out.price = num(ogPrice); out.currency = (meta('product:price:currency') || meta('og:price:currency') || '').toUpperCase() || null; }
  if (!out.brand) out.brand = meta('product:brand') || meta('og:brand') || null;
  if (!out.name) { const t = doc.querySelector('title'); if (t && t.textContent.trim()) { out.name = t.textContent; out.found.push('<title>'); } }
  const plain = (v, n) => { const t = cleanText(String(v).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' '), n); return t || null; }; // markup is dropped, never interpreted
  out.name = out.name ? plain(out.name, 60) : null;
  out.brand = out.brand ? plain(out.brand, 40) : null;
  return out;
}

/** Import from a URL: a direct image, or a product page (with its image when that is readable too). */
export async function importFromUrl(raw) {
  const v = validateImportUrl(raw);
  if (!v.ok) throw new ImportError(v.error, 'invalid');
  const first = await fetchLimited(v.url, LIMITS.htmlBytes > LIMITS.imageBytes ? LIMITS.htmlBytes : LIMITS.imageBytes);
  if (first.contentType.startsWith('image/')) {
    return { kind: 'image', sourceUrl: v.url, imageBlob: new Blob([first.bytes], { type: first.contentType }), data: {}, notes: [] };
  }
  if (!/text\/html|application\/xhtml/.test(first.contentType)) throw new ImportError('不是網頁或圖片', 'type');
  if (first.bytes.byteLength > LIMITS.htmlBytes) throw new ImportError('網頁超過大小限制', 'size');
  const data = parseProductHtml(new TextDecoder().decode(first.bytes), first.finalUrl);
  const notes = [];
  let imageBlob = null;
  if (data.image) {
    try {
      const img = await fetchLimited(data.image, LIMITS.imageBytes);
      if (img.contentType.startsWith('image/')) imageBlob = new Blob([img.bytes], { type: img.contentType }); else notes.push('商品圖片不是圖片格式');
    } catch (e) { notes.push(`商品圖片無法讀取：${e.message}`); }
  } else notes.push('網頁中沒有找到商品圖片');
  return { kind: 'page', sourceUrl: v.url, imageBlob, data, notes };
}

/**
 * Dialog. onResult({ sourceUrl, imageBlob|null, name, brand, price|null, currency, notes }) is called only
 * after the user confirms. When the site blocks reading, the URL can still be kept (keepUrl).
 */
export function openUrlImport({ target = 'garment', initial = '', onResult }) {
  let result = null;
  const dest = target === 'wish' ? '願望清單' : '衣物表單';
  const h = openDialog({
    title: '從商品網址匯入', size: 'md', cls: 'kdlg-urlimp',
    body: `<div class="field"><label for="ui-url">商品網址或圖片網址</label><input id="ui-url" type="url" inputmode="url" maxlength="${LIMITS.urlLength}" value="${esc(initial)}" placeholder="https://"><p class="field-error" id="ui-err" role="alert"></p></div>
      <div id="ui-out"></div>
      <p class="hint">只有網站本身允許跨來源讀取時才能取得資料；不使用代理伺服器、不登入、不傳送 Cookie，也不執行網頁程式。並非所有服飾網站都支援。</p>`,
    footer: '<button type="button" data-act="cancel">取消</button><button type="button" class="primary" data-act="go">讀取</button>',
    actions: {
      cancel: () => h.close(),
      go: async (t) => {
        const err = h.el.querySelector('#ui-err'); const out = h.el.querySelector('#ui-out');
        err.textContent = ''; out.innerHTML = '';
        if (result) { onResult(result); h.close(true); return; }
        const raw = h.el.querySelector('#ui-url').value;
        const v = validateImportUrl(raw);
        if (!v.ok) { err.textContent = v.error; return; }
        t.disabled = true; t.textContent = '讀取中…';
        try {
          const r = await importFromUrl(v.url);
          const d = r.data;
          result = { sourceUrl: r.sourceUrl, imageBlob: r.imageBlob, name: d.name || null, brand: d.brand || null, price: d.currency && d.currency !== 'TWD' ? null : d.price ?? null, currency: d.currency || null, rawPrice: d.price ?? null, notes: r.notes };
          const prev = r.imageBlob ? URL.createObjectURL(r.imageBlob) : null;
          out.innerHTML = `<div class="panel urlimp-res">${prev ? `<img class="urlimp-img" alt="商品圖片預覽" src="${esc(prev)}">` : `<div class="cph">${icon('image')}</div>`}
            <ul class="plain">
              <li><strong>名稱：</strong>${esc(result.name || '（沒有找到）')}</li>
              <li><strong>品牌：</strong>${esc(result.brand || '（沒有找到）')}</li>
              <li><strong>價格：</strong>${result.rawPrice !== null ? `${esc(String(result.rawPrice))} ${esc(result.currency || '')}${result.price === null ? '（非新台幣，不自動填入）' : ''}` : '（沒有找到）'}</li>
              <li class="muted">資料來源：${esc((d.found || []).join('、') || (r.kind === 'image' ? '直接圖片網址' : '無'))}</li>
              ${r.notes.map((n) => `<li class="muted">${esc(n)}</li>`).join('')}
            </ul></div><p class="hint">確認後會帶入${dest}，只填入空白的欄位，你仍可修改；圖片會經過一般的格式與解碼檢查。</p>`;
          t.disabled = false; t.textContent = `帶入${dest}`;
        } catch (e) {
          t.disabled = false; t.textContent = '讀取';
          const blocked = e.code === 'cors' || e.code === 'timeout' || e.code === 'http';
          err.textContent = e.message;
          out.innerHTML = `<div class="panel"><p><strong>${blocked ? '無法自動匯入這個網站' : '無法匯入'}</strong></p>
            <p class="muted">可以改用：上傳商品截圖、先下載圖片再上傳，或在表單中直接貼上圖片（複製圖片後按 ⌘V／Ctrl+V）。${v.ok ? '網址仍可保留為商品來源。' : ''}</p>
            ${v.ok && e.code !== 'invalid' ? `<button type="button" data-act="keepurl">保留網址，改用截圖</button>` : ''}</div>`;
          const keep = out.querySelector('[data-act=keepurl]');
          if (keep) keep.addEventListener('click', () => { onResult({ sourceUrl: v.url, imageBlob: null, name: null, brand: null, price: null, currency: null, notes: ['網站不允許讀取，只保留網址'], keepOnly: true }); h.close(true); });
        }
      },
    },
  });
  return h;
}
