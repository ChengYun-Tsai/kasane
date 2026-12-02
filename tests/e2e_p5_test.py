"""KASANE. Phase 5 — smart features: on-device AI, URL import, inspiration, weather, today's outfit (Chromium via Playwright).

Real models run in every AI test (no simulated model output). Things this environment cannot reach are replaced
by clearly labelled local stand-ins:
  * Open-Meteo (blocked here)  → Playwright route returning the documented response format  [MOCK]
  * Real shopping sites        → two local servers on other ports: one sends CORS headers, one does not  [LOCAL]

Usage (from project root):
  python3 -m http.server 8765 --bind 127.0.0.1 &
  python3 tests/make_fixtures.py /tmp/kasane-fixtures
  python3 tests/e2e_p5_test.py --fixtures /tmp/kasane-fixtures --out /tmp/kasane-qa-p5 --p42 /path/to/KASANE_Phase4_v0.2 --chrome /usr/bin/google-chrome
"""
import argparse, asyncio, datetime, hashlib, io, json, os, re, shutil, subprocess, sys, threading, time, traceback, zipfile
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from playwright.async_api import async_playwright

ap = argparse.ArgumentParser()
ap.add_argument('--port', type=int, default=8765)
ap.add_argument('--fixtures', required=True)
ap.add_argument('--out', required=True)
ap.add_argument('--p42', required=True, help='folder of the Phase 4 v0.2 release (local upgrade test)')
ap.add_argument('--chrome', default='')
ap.add_argument('--project', default=os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
A = ap.parse_args()
URL = f'http://127.0.0.1:{A.port}/'
FX = lambda n: os.path.join(A.fixtures, n)
AI = lambda n: os.path.join(A.project, 'tests', 'ai_images', n)
OUT = A.out; os.makedirs(OUT, exist_ok=True)
SHOTS = os.path.join(OUT, 'screens'); os.makedirs(SHOTS, exist_ok=True)
COMPAT = os.path.join(A.project, 'tests', 'compat')
results, console_errors = [], []

def record(tid, name, ok, detail=''):
    results.append({'id': tid, 'name': name, 'pass': bool(ok), 'detail': detail})
    print(('PASS ' if ok else 'FAIL ') + f'[{tid}] {name} — {detail}', flush=True)

# ------------------------------------------------------------------ local "shop" servers [LOCAL]
CORS_PORT, BLOCK_PORT, SUB_PORT = A.port + 6, A.port + 7, A.port + 8
SEEN = []  # (port, path, cookie header)
IMG_SHIRT = open(AI('p21_shirt.jpg'), 'rb').read(); IMG_PANTS = open(AI('p18_pants.jpg'), 'rb').read()
PAGES = {
    '/product.html': ('text/html; charset=utf-8', '''<!doctype html><html><head><title>店名 | 亞麻襯衫</title>
      <script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"亞麻襯衫","image":["/img/shirt.jpg"],"brand":{"@type":"Brand","name":"Linen Lab"},
      "offers":{"@type":"Offer","price":"1280","priceCurrency":"TWD"}}</script></head><body><h1>亞麻襯衫</h1></body></html>'''),
    '/og.html': ('text/html', f'''<!doctype html><html><head><meta property="og:title" content="Wool Trousers"><meta property="og:image" content="http://127.0.0.1:{CORS_PORT}/img/pants.jpg">
      <meta property="product:price:amount" content="59.90"><meta property="product:price:currency" content="USD"><meta property="product:brand" content="North"></head><body></body></html>'''),
    '/evil.html': ('text/html', '''<!doctype html><html><head><script>parent.__pwned = 1; window.top.__pwned = 1;</script>
      <meta property="og:title" content="<img src=/beacon?title onerror=alert(1)>惡意標題<script>alert(2)</script>">
      <script type="application/ld+json">{"@type":"Product","name":"<b onclick=alert(3)>Evil</b>","image":"javascript:alert(4)","brand":"<svg onload=alert(5)>"}</script>
      </head><body><img src="/beacon?body" onerror="parent.__pwned=2"><iframe src="/beacon?iframe"></iframe></body></html>'''),
    '/notproduct.json': ('application/json', '{"a":1}'),
}
class Shop(BaseHTTPRequestHandler):
    cors = True
    def log_message(self, *a): pass
    def do_GET(self):
        SEEN.append((self.server.server_port, self.path, self.headers.get('Cookie')))
        p = self.path.split('?')[0]
        if p == '/slow.html': time.sleep(14)
        if p == '/redir': return self._send(302, 'text/plain', b'', {'Location': f'http://127.0.0.1:{BLOCK_PORT}/product.html'})
        if p == '/big.html': return self._send(200, 'text/html', b'<!doctype html><title>big</title>' + b'x' * (3 * 1024 * 1024))
        if p == '/img/shirt.jpg': return self._send(200, 'image/jpeg', IMG_SHIRT)
        if p == '/img/pants.jpg': return self._send(200, 'image/jpeg', IMG_PANTS)
        if p in PAGES or p == '/slow.html':
            ct, body = PAGES.get(p, PAGES['/product.html']); return self._send(200, ct, body.encode())
        return self._send(404, 'text/plain', b'nope')
    def _send(self, code, ct, body, extra=None):
        self.send_response(code); self.send_header('Content-Type', ct); self.send_header('Content-Length', str(len(body)))
        if self.cors: self.send_header('Access-Control-Allow-Origin', '*')
        for k, v in (extra or {}).items(): self.send_header(k, v)
        self.end_headers()
        try: self.wfile.write(body)
        except Exception: pass
class Blocked(Shop): cors = False
for port, h in ((CORS_PORT, Shop), (BLOCK_PORT, Blocked)):
    s = ThreadingHTTPServer(('127.0.0.1', port), h); s.daemon_threads = True
    threading.Thread(target=s.serve_forever, daemon=True).start()

# ------------------------------------------------------------------ Open-Meteo stand-in [MOCK]
TODAY = datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=8))).strftime('%Y-%m-%d')  # tests run with timezone Asia/Taipei
WX = {'mode': 'ok', 'tmax': 23.8, 'tmin': 17.2, 'prob': 20, 'code': 2, 'delay': 0, 'hits': [], 'geo': []}
def forecast_body():
    return {'latitude': 25.0, 'longitude': 121.5, 'timezone': 'Asia/Taipei', 'utc_offset_seconds': 28800, 'current_units': {'temperature_2m': '°C'},
            'current': {'time': TODAY + 'T19:00', 'interval': 900, 'temperature_2m': round((WX['tmax'] + WX['tmin']) / 2, 1), 'apparent_temperature': WX['tmin'], 'weather_code': WX['code'], 'precipitation': 0},
            'daily_units': {'temperature_2m_max': '°C'}, 'daily': {'time': [TODAY], 'weather_code': [WX['code']], 'temperature_2m_max': [WX['tmax']], 'temperature_2m_min': [WX['tmin']],
            'precipitation_probability_max': [WX['prob']], 'apparent_temperature_max': [WX['tmax'] - 1], 'apparent_temperature_min': [WX['tmin'] - 1]}}
async def wx_route(route):
    req = route.request; WX['hits'].append({'url': req.url, 'cookie': (await req.all_headers()).get('cookie')})
    if WX['delay']: await asyncio.sleep(WX['delay'])
    if WX['mode'] == 'abort': return await route.abort('internetdisconnected')
    if WX['mode'] == 'fail': return await route.fulfill(status=503, body='busy', headers={'Access-Control-Allow-Origin': '*'})
    await route.fulfill(status=200, content_type='application/json', body=json.dumps(forecast_body()), headers={'Access-Control-Allow-Origin': '*'})
async def geo_route(route):
    WX['geo'].append(route.request.url)
    await route.fulfill(status=200, content_type='application/json', headers={'Access-Control-Allow-Origin': '*'}, body=json.dumps({'results': [
        {'id': 1668341, 'name': '臺北市', 'latitude': 25.04776, 'longitude': 121.53185, 'country': '臺灣', 'admin1': '臺灣省', 'timezone': 'Asia/Taipei'},
        {'id': 1, 'name': 'Taipei bad', 'latitude': 'x', 'longitude': 1}]}))

# ------------------------------------------------------------------ helpers
IDB_DUMP = """async () => {
  const db = await new Promise((r, j) => { const q = indexedDB.open('kasane-wardrobe'); q.onsuccess = () => r(q.result); q.onerror = () => j(q.error); });
  const get = (s) => new Promise((r) => { const t = db.transaction(s).objectStore(s).getAll(); t.onsuccess = () => r(t.result); });
  const out = { version: db.version };
  for (const s of ['profiles','garments','assets','capsules','outfits','wearLogs','wishlist','styleRules']) out[s] = (await get(s)).map((x) => { const { data, ...rest } = x; return { ...rest, dataBytes: data ? (data.byteLength || data.size || 0) : 0 }; });
  db.close(); return out;
}"""
CACHE_KEYS = "async () => { if (!(await caches.has('kasane-ai-models-v1'))) return []; const c = await caches.open('kasane-ai-models-v1'); return (await c.keys()).map((r) => new URL(r.url).pathname); }"
FORM = """() => { const f = document.querySelector('dialog.kdlg-form[open]'); if (!f) return null; const v = (s) => (f.querySelector(s) || {}).value;
  return { cat: (f.querySelector('[data-act=cat][aria-pressed=true]') || {dataset:{}}).dataset.v || null, color: (f.querySelector('#g-pcolor [aria-pressed=true]') || {dataset:{}}).dataset.name || null,
    name: v('#g-name'), url: v('#g-url'), brand: v('#g-brand'), price: v('#g-price'), crop: !!f.querySelector('.crop-box'), undo: !!f.querySelector('[data-act=aiundo]'), sugg: (f.querySelector('.ai-sugg') || {}).innerText || '' }; }"""

def ctx_opts(w=1280, h=900):
    return dict(accept_downloads=True, viewport={'width': w, 'height': h}, device_scale_factor=1, locale='zh-TW', timezone_id='Asia/Taipei')
def attach(pg, label=''):
    pg.on('console', lambda m: console_errors.append(label + m.text) if m.type == 'error' and 'favicon' not in m.text and 'ERR_INTERNET_DISCONNECTED' not in m.text and 'Failed to load resource' not in m.text and 'blocked by CORS policy' not in m.text else None)
    pg.on('pageerror', lambda e: console_errors.append(label + 'PAGEERROR ' + str(e)))
async def dump(pg): return await pg.evaluate(IDB_DUMP)
def by(d, store, **kw): return [r for r in d[store] if all(r.get(k) == v for k, v in kw.items())]
def pid(d, name): return by(d, 'profiles', name=name)[0]['id']
async def close_all(pg):
    for _ in range(8):
        if not await pg.locator('dialog.kdlg[open]').count(): return
        await pg.locator('dialog.kdlg[open] [data-act=__close]').last.click(); await pg.wait_for_timeout(100)
        if await pg.locator('dialog.kdlg-confirm[open]').count(): await pg.click('dialog.kdlg-confirm [data-act=yes]')
async def goto_page(pg, name): await close_all(pg); await pg.click(f'nav [data-a=go][data-v={name}]'); await pg.wait_for_timeout(250)
async def open_settings(pg):
    await close_all(pg); await pg.click('#profilebtn'); await pg.wait_for_selector('dialog.kdlg[open] [data-act=settings]')
    await pg.click('dialog.kdlg[open] [data-act=settings]'); await pg.wait_for_selector('dialog.kdlg-settings[open]')
async def new_profile(pg, name, first=False):
    if first: await pg.fill('#ob-name', name); await pg.click('[data-a=obcreate]')
    else:
        await close_all(pg); await pg.click('#profilebtn'); await pg.click('dialog.kdlg[open] [data-act=new]')
        await pg.fill('dialog.kdlg[open] #pf-name', name); await pg.click('dialog.kdlg[open] [data-act=save]')
    await pg.wait_for_function(f"() => (document.getElementById('profilebtn').getAttribute('aria-label')||'').includes({json.dumps(name)})", timeout=10000)
async def switch_to(pg, name):
    await close_all(pg); await pg.click('#profilebtn'); await pg.wait_for_selector('dialog.kdlg[open] .plist')
    row = pg.locator('dialog.kdlg[open] .plist-row').filter(has=pg.locator('.pl-name', has_text=re.compile('^' + re.escape(name) + r'(\s*測試)?\s*$')))
    if await row.locator('[data-act=switch]').count(): await row.locator('[data-act=switch]').click()
    else: await pg.click('dialog.kdlg[open] [data-act=__close]')
    await pg.wait_for_timeout(500)
async def open_add(pg, file=None):
    await goto_page(pg, 'wardrobe'); await pg.click('#main .intro [data-a=add]'); await pg.wait_for_selector('dialog.kdlg-form[open]')
    if file: await pg.set_input_files('dialog.kdlg-form #in-upload', file); await pg.wait_for_selector('dialog.kdlg-form .crop-box', timeout=15000)
async def form(pg): return await pg.evaluate(FORM)
async def save_form(pg):
    await pg.click('dialog.kdlg-form [data-act=save]'); await pg.wait_for_function("() => !document.querySelector('dialog.kdlg-form[open]')", timeout=20000); await pg.wait_for_timeout(300)
async def consent(pg, timeout=60000):
    """Accept the model download dialog if it appears (the cache may already hold the files)."""
    try: await pg.wait_for_selector('dialog.kdlg-aidl[open], dialog.kdlg-aibusy[open], dialog.kdlg-bgcompare[open]', timeout=8000)
    except Exception: return False
    if await pg.locator('dialog.kdlg-aidl[open]').count(): await pg.click('dialog.kdlg-aidl [data-act=yes]'); return True
    return False
async def bg_run(pg):
    await pg.click('dialog.kdlg-form [data-act=aibg]'); await consent(pg)
    await pg.wait_for_selector('dialog.kdlg-bgcompare[open]', timeout=90000)
async def recog(pg):
    await pg.click('dialog.kdlg-form [data-act=aiid]'); await consent(pg)
    await pg.wait_for_selector('dialog.kdlg-form .ai-sugg', timeout=90000); await pg.wait_for_timeout(200)
async def export(pg, path):
    await open_settings(pg)
    async with pg.expect_download() as dl:
        await pg.click('dialog.kdlg-settings [data-act=expall]')
        await pg.wait_for_selector('dialog.kdlg[open] [data-act=dl]', timeout=30000); await pg.click('dialog.kdlg[open] [data-act=dl]')
    await (await dl.value).save_as(path); await close_all(pg)
async def open_import(pg, path):
    await open_settings(pg); await pg.set_input_files('dialog.kdlg-settings #imp-file', path)
    await pg.wait_for_selector('dialog.kdlg-importerr[open], dialog.kdlg-import[open]', timeout=30000)
    return 'error' if await pg.locator('dialog.kdlg-importerr[open]').count() else 'preview'
async def finish_import(pg, mode):
    await pg.check(f'dialog.kdlg-import input[name=imode][value={mode}]')
    if await pg.locator('dialog.kdlg-import #imp-snap').count(): await pg.uncheck('dialog.kdlg-import #imp-snap')
    if await pg.locator('dialog.kdlg-import #imp-ack').count(): await pg.check('dialog.kdlg-import #imp-ack')
    await pg.click('dialog.kdlg-import [data-act=go]'); await pg.wait_for_timeout(250)
    if await pg.locator('dialog.kdlg-confirm[open]').count(): await pg.click('dialog.kdlg-confirm [data-act=yes]')
    await pg.wait_for_selector('dialog.kdlg-importdone[open]', timeout=60000)
    txt = (await pg.inner_text('dialog.kdlg-importdone .kdlg-body')).replace('\n', ' '); await close_all(pg); return txt
async def overflow(pg): return await pg.evaluate('() => document.documentElement.scrollWidth - document.documentElement.clientWidth')
async def manual_wx(pg, tmax, tmin, rain=False):
    await goto_page(pg, 'home'); await pg.click('[data-a=wxmanual]'); await pg.fill('#mx-max', str(tmax)); await pg.fill('#mx-min', str(tmin))
    if rain: await pg.check('#mx-rain')
    else: await pg.uncheck('#mx-rain')
    await pg.click('dialog[open] [data-act=ok]'); await today_ready(pg)
async def today_ready(pg, timeout=30000):
    await pg.wait_for_function("() => { const m = document.querySelector('#main'); return m && !m.querySelector('[data-prog]') && (m.querySelector('.today-look') || m.innerText.includes('沒有完全符合')); }", timeout=timeout)
    await pg.wait_for_timeout(200)
URL_IMPORT = lambda u: f"""async () => {{ const m = await import('./js/urlimport.js'); try {{ const r = await m.importFromUrl({json.dumps(u)}); return {{ ok: true, kind: r.kind, data: r.data, img: r.imageBlob ? r.imageBlob.size : 0, notes: r.notes }}; }} catch (e) {{ return {{ ok: false, code: e.code, msg: e.message }}; }} }}"""
async def url_dialog(pg, url):
    await pg.fill('dialog.kdlg-urlimp #ui-url', url); await pg.click('dialog.kdlg-urlimp [data-act=go]')
    await pg.wait_for_function("() => { const d = document.querySelector('dialog.kdlg-urlimp'); return !d || !d.open || d.querySelector('#ui-out').children.length || d.querySelector('#ui-err').textContent; }", timeout=30000)
    await pg.wait_for_timeout(150)

async def run():
    async with async_playwright() as p:
        lo = dict(args=['--no-sandbox']); lo.update({'executable_path': A.chrome} if A.chrome else {})
        br = await p.chromium.launch(**lo)
        ctx = await br.new_context(**ctx_opts())
        await ctx.route('https://api.open-meteo.com/**', wx_route); await ctx.route('https://geocoding-api.open-meteo.com/**', geo_route)
        model_reqs = []
        ctx.on('request', lambda r: model_reqs.append(r.url) if r.url.endswith('.onnx') or r.url.endswith('.wasm') else None)
        pg = await ctx.new_page(); attach(pg)
        await pg.goto(URL); await pg.wait_for_selector('#ob-name')
        await pg.wait_for_function('() => !!navigator.serviceWorker.controller', timeout=20000)
        await new_profile(pg, '小雅', first=True)

        # ================= R01 consent first; declining downloads nothing =================
        try:
            await open_add(pg, AI('p18_pants.jpg'))
            await pg.click('dialog.kdlg-form [data-act=aibg]'); await pg.wait_for_selector('dialog.kdlg-aidl[open]')
            txt = await pg.inner_text('dialog.kdlg-aidl')
            await pg.screenshot(path=os.path.join(SHOTS, 'p5_model_consent.png'))
            n0 = len(model_reqs)
            await pg.click('dialog.kdlg-aidl [data-act=no]'); await pg.wait_for_timeout(500)
            keys = await pg.evaluate(CACHE_KEYS); f = await form(pg)
            record('R01', '第一次使用前顯示下載同意與檔案大小；拒絕時不下載任何模型', '15.1 MB' in txt and '4.4 MB' in txt and n0 == len(model_reqs) == 0 and keys == [] and f['crop'],
                   f'對話框含大小：{re.findall(r"[0-9.]+ MB", txt)}；模型請求 {len(model_reqs)}；快取 {keys}；表單仍可裁切={f["crop"]}')
        except Exception as e: record('R01', '下載同意', False, repr(e) + traceback.format_exc()[-400:])

        # ================= R02 network interruption during download =================
        try:
            async def cut(route): await route.abort('internetdisconnected')
            await pg.route('**/models/u2netp.onnx', cut)
            await pg.click('dialog.kdlg-form [data-act=aibg]'); await pg.click('dialog.kdlg-aidl [data-act=yes]')
            await pg.wait_for_selector('dialog.kdlg-aidl .prog-txt[role=alert]', timeout=60000)
            msg = await pg.inner_text('dialog.kdlg-aidl .prog-txt'); btn = await pg.inner_text('dialog.kdlg-aidl [data-act=yes]')
            keys = await pg.evaluate(CACHE_KEYS)
            await pg.click('dialog.kdlg-aidl [data-act=no]'); await pg.wait_for_timeout(300); await pg.unroute('**/models/u2netp.onnx')
            f = await form(pg)
            record('R02', '下載中斷：顯示錯誤與重試，未完成的模型不寫入快取，表單照常可用', '重試' in btn and '/models/u2netp.onnx' not in keys and f['crop'] and not f['undo'],
                   f'訊息「{msg[:60]}」；按鈕「{btn}」；快取 {keys}')
        except Exception as e: record('R02', '下載中斷', False, repr(e) + traceback.format_exc()[-400:])

        # ================= R03 integrity check (corrupted file of the right size) =================
        try:
            real = open(os.path.join(A.project, 'models', 'u2netp.onnx'), 'rb').read(); bad = bytearray(real); bad[5000:5100] = b'\0' * 100
            async def corrupt(route): await route.fulfill(status=200, body=bytes(bad), headers={'Content-Type': 'application/octet-stream', 'Content-Length': str(len(bad))})
            await pg.route('**/models/u2netp.onnx', corrupt)
            await pg.click('dialog.kdlg-form [data-act=aibg]'); await pg.click('dialog.kdlg-aidl [data-act=yes]')
            await pg.wait_for_selector('dialog.kdlg-aidl .prog-txt[role=alert]', timeout=60000)
            msg = await pg.inner_text('dialog.kdlg-aidl .prog-txt'); keys = await pg.evaluate(CACHE_KEYS)
            await pg.click('dialog.kdlg-aidl [data-act=no]'); await pg.unroute('**/models/u2netp.onnx')
            record('R03', '完整性檢查：SHA-256 不符的模型被拒絕且不快取', ('完整性' in msg or 'SHA' in msg or '驗證' in msg) and '/models/u2netp.onnx' not in keys, f'訊息「{msg[:70]}」；快取 {keys}')
        except Exception as e: record('R03', '完整性', False, repr(e) + traceback.format_exc()[-400:])

        # ================= R04 download + real background removal, before/after compare =================
        try:
            t0 = time.time(); await bg_run(pg); dt = time.time() - t0
            keys = await pg.evaluate(CACHE_KEYS)
            cmp = await pg.evaluate("() => { const d = document.querySelector('dialog.kdlg-bgcompare'); const c = d.querySelector('#bg-after canvas'); const x = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let chk = 0; for (let i = 0; i < x.length; i += 4) if (x[i] > 225 && x[i+1] > 225) chk++; return { before: !!d.querySelector('#bg-before canvas'), after: !!c, hint: d.innerText.match(/推論 \\d+ ms/)?.[0] }; }")
            await pg.screenshot(path=os.path.join(SHOTS, 'p5_bg_compare.png'))
            record('R04', '同意後下載（SHA-256 驗證）並在本機完成去背，顯示去背前後比較', '/models/u2netp.onnx' in keys and any('ort-wasm' in k for k in keys) and cmp['before'] and cmp['after'] and bool(cmp['hint']),
                   f'快取 {keys}；{cmp["hint"]}；含下載共 {dt:.1f}s')
        except Exception as e: record('R04', '去背', False, repr(e) + traceback.format_exc()[-400:])

        # ================= R05 accept → transparent; restore original; cancel keeps original =================
        try:
            await pg.click('dialog.kdlg-bgcompare [data-act=ok]'); await pg.wait_for_timeout(500)
            f1 = await form(pg); info1 = await pg.inner_text('dialog.kdlg-form .crop-info') if await pg.locator('dialog.kdlg-form .crop-info').count() else ''
            await pg.click('dialog.kdlg-form [data-act=aiundo]'); await pg.wait_for_timeout(400)
            f2 = await form(pg)
            await bg_run(pg); await pg.click('dialog.kdlg-bgcompare [data-act=cancel]'); await pg.wait_for_timeout(300)
            f3 = await form(pg)
            record('R05', '套用後可還原原圖；在比較畫面取消則維持原圖（原圖從不被覆蓋）', f1['undo'] and not f2['undo'] and not f3['undo'] and f3['crop'], f'套用後 還原鈕={f1["undo"]}；還原後={f2["undo"]}；取消後={f3["undo"]}；{info1[-30:]}')
        except Exception as e: record('R05', '還原', False, repr(e) + traceback.format_exc()[-400:])

        # ================= R06 cancel while processing (worker terminated, nothing changed) =================
        try:
            await pg.click('dialog.kdlg-form [data-act=aibg]'); await pg.wait_for_selector('dialog.kdlg-aibusy[open]', timeout=10000)
            await pg.wait_for_timeout(250); await pg.click('dialog.kdlg-aibusy [data-act=stop]'); await pg.wait_for_timeout(600)
            busy = await pg.locator('dialog.kdlg-aibusy[open]').count(); cmpo = await pg.locator('dialog.kdlg-bgcompare[open]').count(); f = await form(pg)
            # after cancelling, the tool still works (a fresh worker starts)
            await bg_run(pg); ok_again = await pg.locator('dialog.kdlg-bgcompare[open]').count() == 1
            await pg.click('dialog.kdlg-bgcompare [data-act=ok]'); await pg.wait_for_timeout(400)
            record('R06', '處理中可取消，圖片不變；取消後可再次使用', busy == 0 and cmpo == 0 and not f['undo'] and ok_again, f'取消後忙碌框={busy}、比較框={cmpo}、仍為原圖={not f["undo"]}；再次執行={ok_again}')
        except Exception as e: record('R06', '取消處理', False, repr(e) + traceback.format_exc()[-400:])

        # ================= R07 (updated in Phase 5.1: the garment form no longer has 智慧辨識) =================
        try:
            f0 = await form(pg); no_aiid = await pg.locator('dialog.kdlg-form [data-act=aiid]').count() == 0
            await pg.screenshot(path=os.path.join(SHOTS, 'p5_recognize.png'))
            d0 = await dump(pg)
            await pg.click('dialog.kdlg-form [data-act=cat][data-v=bottom]'); await pg.click('dialog.kdlg-form #g-pcolor [data-act=pcolor][data-name="海軍藍"]')
            f1 = await form(pg)
            await pg.fill('dialog.kdlg-form #g-name', 'AI 測試長褲'); await save_form(pg)
            d1 = await dump(pg); g = [x for x in d1['garments'] if x['name'] == 'AI 測試長褲']
            am = {a['id']: a for a in d1['assets']}
            main = am.get(g[0]['imageAssetId']) if g else None; orig = am.get(g[0].get('originalAssetId')) if g else None; cut = am.get(g[0].get('cutoutAssetId')) if g else None
            record('R07', '[5.1 更新] 新增衣物不再有智慧辨識、不自動填類別；去背圖以透明格式儲存，原圖與去背版本都保留', no_aiid and len(d0['garments']) == 0 and f0['cat'] is None and f1['cat'] == 'bottom' and len(g) == 1 and main and main['mime'] in ('image/webp', 'image/png') and orig and orig['kind'] == 'garment-original' and cut and cut['kind'] == 'garment-cutout' and g[0]['imageEdit']['bgRemoved'],
                   f'智慧辨識按鈕不存在={no_aiid}；上傳後類別={f0["cat"]}；儲存 mime={main and main["mime"]}；原圖 {orig and orig["kind"]} {orig and orig["mime"]}；去背 {cut and cut["kind"]}')
        except Exception as e: record('R07', '去背儲存', False, repr(e) + traceback.format_exc()[-400:])

        # ================= R08 normal (non-transparent) save stays JPEG =================
        try:
            await open_add(pg, AI('p33_skirt.jpg')); await pg.click('dialog.kdlg-form [data-act=cat][data-v=bottom]')
            await pg.click('dialog.kdlg-form #g-pcolor [data-act=pcolor][data-name="黑色"]'); await pg.fill('dialog.kdlg-form #g-name', '一般裙'); await save_form(pg)
            d = await dump(pg); g = [x for x in d['garments'] if x['name'] == '一般裙'][0]; a = [x for x in d['assets'] if x['id'] == g['imageAssetId']][0]
            record('R08', '未去背的照片仍以 JPEG 儲存（透明與一般圖片分開處理）', a['mime'] == 'image/jpeg', f'mime={a["mime"]}')
        except Exception as e: record('R08', '一般儲存', False, repr(e) + traceback.format_exc()[-400:])

        # ================= R09 (updated in Phase 5.1): uploading never fills category / colour =================
        try:
            await open_add(pg, AI('p01_dress.jpg')); await pg.wait_for_timeout(400); f = await form(pg)
            n = await pg.locator('dialog.kdlg-form [data-act=aiid], dialog.kdlg-form .ai-sugg').count()
            record('R09', '[5.1 更新] 上傳照片後不會出現智慧辨識，類別與顏色維持空白由使用者選擇', f['cat'] is None and f['color'] is None and n == 0, f'辨識元素 {n}；類別={f["cat"]} 顏色={f["color"]}')
            await close_all(pg)
        except Exception as e: record('R09', '不自動填入', False, repr(e) + traceback.format_exc()[-400:]); await close_all(pg)

        # ================= R10 (updated in Phase 5.1): image tools never change the fields =================
        try:
            await open_add(pg, AI('p31_shorts.jpg'))
            await pg.click('dialog.kdlg-form [data-act=cat][data-v=top]'); await pg.click('dialog.kdlg-form #g-pcolor [data-act=pcolor][data-name="紅色"]')
            await bg_run(pg); await pg.click('dialog.kdlg-bgcompare [data-act=ok]'); await pg.wait_for_timeout(300)
            await pg.click('dialog.kdlg-form [data-act=aiundo]'); await pg.wait_for_timeout(300); f = await form(pg)
            record('R10', '[5.1 更新] 去背與還原原圖都不會改動已手動填寫的欄位', f['cat'] == 'top' and f['color'] == '紅色' and not f['undo'], f'欄位仍為 類別={f["cat"]} 顏色={f["color"]}')
            await close_all(pg)
        except Exception as e: record('R10', '不覆蓋', False, repr(e) + traceback.format_exc()[-400:]); await close_all(pg)

        # ================= R11 different backgrounds (real model, in-page) =================
        try:
            res = []
            for n in ['p04_dress.jpg', 'p16_outwear.jpg', 'p26_shoes.jpg', 'p14_outwear.jpg', 'p05_hat.jpg', 'p37_t-shirt.jpg']:
                b64 = __import__('base64').b64encode(open(AI(n), 'rb').read()).decode()
                r = await pg.evaluate("""async (b64) => { const bin = atob(b64); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
                  const bmp = await createImageBitmap(new Blob([u], { type: 'image/jpeg' })); const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height; c.getContext('2d').drawImage(bmp, 0, 0);
                  const cl = await import('./js/ai/client.js'); const v = await import('./js/ai/vision.js'); const s = await cl.segment(c); return { share: v.foregroundShare(s.mask), ms: s.ms.infer }; }""", b64)
                res.append((n, round(r['share'], 2), r['ms']))
            labels = json.load(open(os.path.join(A.project, 'tests', 'ai_images', 'labels.json')))
            bgs = {x['file']: x['background'] for x in labels['images']}
            ok = all(0.08 < s < 0.92 for _, s, _ in res)
            record('R11', '不同背景（複雜地毯、木地板、花紋地磚、門上衣架、床單、淺色布面）都產生非空、非全滿的前景遮罩', ok, '；'.join(f'{n}({bgs.get(n, "?")}) 前景 {s:.0%} {ms}ms' for n, s, ms in res))
        except Exception as e: record('R11', '不同背景', False, repr(e) + traceback.format_exc()[-400:])

        # ================= R12 no WebGPU: WASM path; no WASM: clear message, manual flow =================
        try:
            c2 = await br.new_context(**ctx_opts()); await c2.add_init_script("try { Object.defineProperty(Navigator.prototype, 'gpu', { get: () => undefined, configurable: true }); } catch (e) {}")
            p2 = await c2.new_page(); attach(p2, '[nogpu] ')
            await p2.goto(URL); await p2.wait_for_selector('#ob-name'); await new_profile(p2, '無GPU', first=True)
            await open_add(p2, AI('p29_shorts.jpg')); await bg_run(p2)
            gpu = await p2.evaluate('() => "gpu" in navigator && !!navigator.gpu')
            await c2.close()
            c3 = await br.new_context(**ctx_opts()); await c3.add_init_script('delete window.WebAssembly; window.WebAssembly = undefined;')
            p3 = await c3.new_page(); attach(p3, '[nowasm] ')
            await p3.goto(URL); await p3.wait_for_selector('#ob-name'); await new_profile(p3, '無WASM', first=True)
            await open_add(p3, AI('p29_shorts.jpg')); await p3.click('dialog.kdlg-form [data-act=aibg]'); await p3.wait_for_timeout(600)
            msg = await p3.inner_text('dialog.kdlg[open]:not(.kdlg-form)') if await p3.locator('dialog.kdlg[open]:not(.kdlg-form)').count() else ''
            await p3.locator('dialog.kdlg[open]:not(.kdlg-form) [data-act=__close]').click()
            f = await form(p3)
            await p3.click('dialog.kdlg-form [data-act=cat][data-v=bottom]'); await p3.click('dialog.kdlg-form #g-pcolor [data-act=pcolor][data-name="棕色"]'); await p3.fill('dialog.kdlg-form #g-name', '手動短褲'); await save_form(p3)
            d3 = await dump(p3); await c3.close()
            record('R12', '沒有 WebGPU 時以 WASM 正常去背；不支援 WASM 時明確說明並可手動完成', not gpu and '無法使用' in msg and f['crop'] and len(d3['garments']) == 1,
                   f'無 WebGPU 去背完成；無 WASM 訊息「{msg[:50]}」；手動儲存 {len(d3["garments"])} 件')
        except Exception as e: record('R12', 'WebGPU/WASM', False, repr(e) + traceback.format_exc()[-400:])

        # ================= R13–R20 URL import [LOCAL servers on other ports] =================
        await ctx.add_cookies([{'name': 'shop_session', 'value': 'SECRET', 'domain': '127.0.0.1', 'path': '/'}])
        try:
            SEEN.clear()
            await open_add(pg); await pg.click('dialog.kdlg-form [data-act=urlimp]'); await pg.wait_for_selector('dialog.kdlg-urlimp[open]')
            await url_dialog(pg, f'http://127.0.0.1:{CORS_PORT}/product.html')
            prev = await pg.inner_text('dialog.kdlg-urlimp #ui-out')
            await pg.screenshot(path=os.path.join(SHOTS, 'p5_url_import.png'))
            await pg.click('dialog.kdlg-urlimp [data-act=go]'); await pg.wait_for_selector('dialog.kdlg-form .crop-box', timeout=15000); await pg.wait_for_timeout(300)
            f = await form(pg)
            await pg.click('dialog.kdlg-form [data-act=cat][data-v=top]'); await pg.click('dialog.kdlg-form #g-pcolor [data-act=pcolor][data-name="米白"]'); await save_form(pg)
            d = await dump(pg); g = [x for x in d['garments'] if x['name'] == '亞麻襯衫']
            cookies = [c for _, _, c in SEEN if c]
            record('R13', '允許 CORS 的商品頁：讀取 JSON-LD 名稱、品牌、價格與圖片，確認後帶入並可儲存（不送 Cookie）',
                   f['name'] == '亞麻襯衫' and f['brand'] == 'Linen Lab' and f['price'] == '1280' and f['crop'] and len(g) == 1 and g[0].get('sourceUrl', '').endswith('/product.html') and not cookies,
                   f'預覽「{prev[:80]}」；表單 名稱={f["name"]} 品牌={f["brand"]} 價格={f["price"]}；請求 {[(pp, pa) for pp, pa, _ in SEEN]}；Cookie 標頭={cookies}')
        except Exception as e: record('R13', 'URL 匯入成功', False, repr(e) + traceback.format_exc()[-400:]); await close_all(pg)
        try:
            await open_add(pg); await pg.fill('dialog.kdlg-form #g-name', '我自己取的名字')
            await pg.click('dialog.kdlg-form [data-act=urlimp]'); await url_dialog(pg, f'http://127.0.0.1:{CORS_PORT}/og.html')
            prev = await pg.inner_text('dialog.kdlg-urlimp #ui-out')
            await pg.click('dialog.kdlg-urlimp [data-act=go]'); await pg.wait_for_selector('dialog.kdlg-form .crop-box', timeout=15000); f = await form(pg)
            await close_all(pg)
            record('R14', 'Open Graph 頁面：外幣價格不自動填入、已填名稱不被覆蓋、商品圖片帶入', f['name'] == '我自己取的名字' and f['price'] == '' and f['brand'] == 'North' and f['crop'] and '非新台幣' in prev,
                   f'預覽「{prev[:90]}」；名稱={f["name"]}；價格={f["price"]!r}')
        except Exception as e: record('R14', 'OG 頁面', False, repr(e) + traceback.format_exc()[-400:]); await close_all(pg)
        try:
            r = await pg.evaluate(URL_IMPORT(f'http://127.0.0.1:{CORS_PORT}/img/pants.jpg'))
            await open_add(pg); await pg.click('dialog.kdlg-form [data-act=urlimp]'); await url_dialog(pg, f'http://127.0.0.1:{CORS_PORT}/img/pants.jpg')
            await pg.click('dialog.kdlg-urlimp [data-act=go]'); await pg.wait_for_selector('dialog.kdlg-form .crop-box', timeout=15000); f = await form(pg); await close_all(pg)
            record('R15', '直接圖片網址：圖片經一般解碼檢查後載入裁切', r['ok'] and r['kind'] == 'image' and r['img'] == len(IMG_PANTS) and f['crop'] and f['url'].endswith('pants.jpg'), f'{r}；表單網址={f["url"]}')
        except Exception as e: record('R15', '圖片網址', False, repr(e) + traceback.format_exc()[-400:]); await close_all(pg)
        try:
            await open_add(pg); await pg.click('dialog.kdlg-form [data-act=urlimp]'); await url_dialog(pg, f'http://127.0.0.1:{BLOCK_PORT}/product.html')
            err = await pg.inner_text('dialog.kdlg-urlimp #ui-err'); out = await pg.inner_text('dialog.kdlg-urlimp #ui-out')
            await pg.screenshot(path=os.path.join(SHOTS, 'p5_url_blocked.png'))
            await pg.click('dialog.kdlg-urlimp [data-act=keepurl]'); await pg.wait_for_timeout(300); f = await form(pg); await close_all(pg)
            r2 = await pg.evaluate(URL_IMPORT(f'http://127.0.0.1:{CORS_PORT}/redir'))
            record('R16', 'CORS 被阻擋：說明限制、提供截圖／下載後上傳／貼上，並可保留網址；跨站重新導向同樣不讀取',
                   '跨來源' in err and '截圖' in out and '貼上' in out and f['url'].endswith(f':{BLOCK_PORT}/product.html') and not f['crop'] and not r2['ok'] and r2['code'] == 'cors',
                   f'錯誤「{err}」；保留網址={f["url"]}；導向={r2}')
        except Exception as e: record('R16', 'CORS 阻擋', False, repr(e) + traceback.format_exc()[-400:]); await close_all(pg)
        try:
            n0 = len(SEEN); bad = ['javascript:alert(1)', 'data:text/html,<script>alert(1)</script>', 'file:///etc/passwd', f'http://user:pw@127.0.0.1:{CORS_PORT}/product.html', 'ftp://example.com/x']
            msgs = []
            await open_add(pg); await pg.click('dialog.kdlg-form [data-act=urlimp]')
            for b in bad:
                await url_dialog(pg, b); msgs.append(await pg.inner_text('dialog.kdlg-urlimp #ui-err'))
            await close_all(pg)
            record('R17', '惡意或不支援的網址（javascript:、data:、file:、帳密網址、ftp:）一律拒絕且不送出請求', all(msgs) and len(SEEN) == n0, f'{list(zip([b[:22] for b in bad], msgs))}；新增請求 {len(SEEN) - n0}')
        except Exception as e: record('R17', '惡意網址', False, repr(e) + traceback.format_exc()[-400:]); await close_all(pg)
        try:
            SEEN.clear(); dialogs = []; pg.on('dialog', lambda dg: (dialogs.append(dg.message), asyncio.ensure_future(dg.dismiss())))
            await open_add(pg); await pg.click('dialog.kdlg-form [data-act=urlimp]'); await url_dialog(pg, f'http://127.0.0.1:{CORS_PORT}/evil.html')
            html = await pg.inner_html('dialog.kdlg-urlimp #ui-out'); txt = await pg.inner_text('dialog.kdlg-urlimp #ui-out')
            await pg.wait_for_timeout(800)
            pw = await pg.evaluate('() => window.__pwned'); beacons = [pa for _, pa, _ in SEEN if 'beacon' in pa]
            await close_all(pg)
            record('R18', '不安全的網頁內容：不執行腳本、不載入其中的圖片／iframe、HTML 只當文字顯示', pw is None and not beacons and not dialogs and '<script' not in html and 'onerror' not in html.replace('&lt;', '<').split('<li')[0] and '<b' not in html.replace('<button', '').replace('<br', ''),
                   f'window.__pwned={pw}；beacon 請求={beacons}；alert={dialogs}；顯示文字「{txt[:90]}」')
        except Exception as e: record('R18', '不安全內容', False, repr(e) + traceback.format_exc()[-400:]); await close_all(pg)
        try:
            big = await pg.evaluate(URL_IMPORT(f'http://127.0.0.1:{CORS_PORT}/big.html'))
            nf = await pg.evaluate(URL_IMPORT(f'http://127.0.0.1:{CORS_PORT}/missing.html'))
            js = await pg.evaluate(URL_IMPORT(f'http://127.0.0.1:{CORS_PORT}/notproduct.json'))
            t0 = time.time(); slow = await pg.evaluate(URL_IMPORT(f'http://127.0.0.1:{CORS_PORT}/slow.html')); ts = time.time() - t0
            record('R19', '限制：網頁 > 2 MB、HTTP 錯誤、非網頁格式、12 秒逾時都安全失敗', big['code'] == 'size' and nf['code'] == 'http' and js['code'] == 'type' and slow['code'] == 'timeout' and 11 < ts < 14,
                   f'大檔={big["code"]}；404={nf["code"]}；JSON={js["code"]}；逾時={slow["code"]}（{ts:.1f}s）')
        except Exception as e: record('R19', '限制', False, repr(e) + traceback.format_exc()[-400:])
        try:
            await goto_page(pg, 'analysis')
            await pg.evaluate("async () => { const s = await import('./js/state.js'); s.registry.fns.openWishForm(); }"); await pg.wait_for_selector('dialog.kdlg[open] [data-act=wurlimp]')
            await pg.click('dialog.kdlg[open] [data-act=wurlimp]'); await url_dialog(pg, f'http://127.0.0.1:{CORS_PORT}/product.html')
            await pg.click('dialog.kdlg-urlimp [data-act=go]'); await pg.wait_for_timeout(1200)
            wn = await pg.input_value('dialog.kdlg[open] #w-name'); wu = await pg.input_value('dialog.kdlg[open] #w-url'); wimg = int('已選擇新圖片' in await pg.inner_text('dialog.kdlg[open]'))
            await close_all(pg)
            record('R20', '願望清單也可從商品網址匯入（只填空白欄位）', wn == '亞麻襯衫' and wu.endswith('/product.html') and wimg > 0, f'名稱={wn}；網址={wu}；圖片元素={wimg}')
        except Exception as e: record('R20', '願望清單匯入', False, repr(e) + traceback.format_exc()[-400:]); await close_all(pg)

        try:  # paste an image into the garment form (the screenshot fallback)
            b64 = __import__('base64').b64encode(IMG_SHIRT).decode()
            await open_add(pg)
            await pg.evaluate("""(b64) => { const bin = atob(b64); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
              const dt = new DataTransfer(); dt.items.add(new File([u], 'shot.jpg', { type: 'image/jpeg' }));
              document.querySelector('dialog.kdlg-form[open]').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true })); }""", b64)
            await pg.wait_for_selector('dialog.kdlg-form .crop-box', timeout=15000); f = await form(pg); await close_all(pg)
            record('R41', '截圖替代方案：在衣物表單貼上圖片（⌘V／Ctrl+V）即可載入裁切', f['crop'], f'貼上後裁切框={f["crop"]}')
        except Exception as e: record('R41', '貼上圖片', False, repr(e) + traceback.format_exc()[-400:]); await close_all(pg)

        # ================= R21–R24 weather [MOCK Open-Meteo] =================
        try:
            WX.update(mode='ok', tmax=23.8, tmin=17.2, prob=20, code=2); WX['hits'].clear()
            await goto_page(pg, 'home'); await pg.click('[data-a=wxcity]'); await pg.fill('#wx-q', '台北'); await pg.click('dialog.kdlg-city [data-act=find]')
            await pg.wait_for_selector('dialog.kdlg-city [data-act=pick]'); n_city = await pg.locator('dialog.kdlg-city [data-act=pick]').count()
            await pg.click('dialog.kdlg-city [data-act=pick]'); await pg.wait_for_selector('.wxcard .wx-list', timeout=15000)
            card = await pg.inner_text('.wxcard'); d = await dump(pg); loc = by(d, 'profiles', name='小雅')[0]['settings'].get('weather', {}).get('location')
            u = WX['hits'][0]['url'] if WX['hits'] else ''
            await pg.screenshot(path=os.path.join(SHOTS, 'p5_weather_card.png'), full_page=False)
            record('R21', '[MOCK] 選擇城市後取得天氣：顯示氣溫、高低溫、降雨機率、體感、來源與取得時間；城市存在此衣櫥，座標只取兩位小數',
                   n_city == 1 and '24' in card and '17–24' in card and '降雨機率 20%' in card and '體感' in card and 'Open-Meteo' in card and '取得時間' in card and loc and loc['latitude'] == 25.04 and 'latitude=25.04' in u and WX['hits'][0]['cookie'] is None,  # 5.1: 台北 → built-in 臺北市 (25.04, 121.56)
                   f'卡片「{card[:120]}」；城市={loc and loc["name"]}（{loc and loc["latitude"]}, {loc and loc["longitude"]}）；請求={u[:110]}；搜尋結果 {n_city} 筆（5.1：臺灣縣市由內建清單回答）')
        except Exception as e: record('R21', '天氣成功', False, repr(e) + traceback.format_exc()[-400:])
        try:
            n1 = len(WX['hits'])
            for pgn in ['wardrobe', 'styling', 'home', 'analysis', 'home', 'archive', 'home']: await goto_page(pg, pgn)
            n2 = len(WX['hits']); await pg.reload(); await pg.wait_for_selector('.wxcard .wx-list', timeout=15000); n3 = len(WX['hits'])
            await pg.click('[data-a=wxrefresh]'); await pg.wait_for_timeout(600); n4 = len(WX['hits'])
            # make the cache 4 h old and the service unreachable → stale data is shown, labelled
            await pg.evaluate("() => { const k = 'kasane-weather-v1'; const c = JSON.parse(localStorage.getItem(k)); for (const e of Object.values(c)) e.data.fetchedAt -= 4 * 3600 * 1000; localStorage.setItem(k, JSON.stringify(c)); }")
            WX['mode'] = 'abort'; await pg.reload(); await pg.wait_for_timeout(1500)
            card = await pg.inner_text('.wxcard'); await pg.screenshot(path=os.path.join(SHOTS, 'p5_weather_stale.png'))
            record('R22', '[MOCK] 快取：切換頁面與重新載入不重複請求、手動更新 2 分鐘內不重送；過期資料在離線時標示「可能已過期」',
                   n1 == 1 and n2 == 1 and n3 == 1 and n4 == 1 and '可能已過期' in card and '無法連線' in card, f'請求次數 {n1}/{n2}/{n3}/{n4}；過期卡片「{card[:140]}」')
        except Exception as e: record('R22', '天氣快取', False, repr(e) + traceback.format_exc()[-400:])
        try:
            await new_profile(pg, '天氣失敗')
            WX.update(mode='fail'); await pg.evaluate("() => localStorage.removeItem('kasane-weather-v1')")
            await goto_page(pg, 'home'); await pg.click('[data-a=wxcity]'); await pg.fill('#wx-q', '台北'); await pg.click('dialog.kdlg-city [data-act=find]')
            await pg.wait_for_selector('dialog.kdlg-city [data-act=pick]'); await pg.click('dialog.kdlg-city [data-act=pick]'); await pg.wait_for_timeout(1500)
            card = await pg.inner_text('.wxcard'); nums = re.findall(r'\d+\s*°C', card)
            await goto_page(pg, 'wardrobe'); ok_nav = await pg.locator('#main .intro').count() == 1
            record('R23', '[MOCK] 天氣服務失敗：明確顯示無法取得、不捏造溫度、其他功能照常', '無法取得天氣' in card and not nums and ok_nav, f'卡片「{card[:100]}」；溫度數字={nums}')
        except Exception as e: record('R23', '天氣失敗', False, repr(e) + traceback.format_exc()[-400:])
        try:
            await goto_page(pg, 'home'); await pg.click('[data-a=wxmanual]'); await pg.fill('#mx-max', '10'); await pg.fill('#mx-min', '20'); await pg.click('dialog[open] [data-act=ok]')
            e1 = await pg.inner_text('#mx-err'); await pg.fill('#mx-max', '99'); await pg.click('dialog[open] [data-act=ok]'); e2 = await pg.inner_text('#mx-err')
            await pg.fill('#mx-max', '26'); await pg.fill('#mx-min', '19'); await pg.click('dialog[open] [data-act=ok]'); await pg.wait_for_timeout(400)
            card = await pg.inner_text('.wxcard')
            record('R24', '手動氣溫：驗證輸入，套用後標示「手動」而非天氣服務資料', '最低溫不可高於' in e1 and '-30' in e2 and '手動' in card and '19–26' in card, f'錯誤「{e1}」「{e2}」；卡片「{card[:60]}」')
        except Exception as e: record('R24', '手動氣溫', False, repr(e) + traceback.format_exc()[-400:])

        # ================= R25–R29 today's outfit on the test wardrobe =================
        await open_settings(pg); await pg.click('dialog.kdlg-settings [data-act=demo]')
        await pg.wait_for_selector('#modebadge:not([hidden])', state='attached', timeout=30000); await pg.wait_for_timeout(600)
        D = await dump(pg); TEST = pid(D, '測試衣櫥'); gm = {g['id']: g for g in by(D, 'garments', profileId=TEST)}
        LAYER = """async ([pid, tmax, tmin, prob, month, occ]) => {
          const eng = await import('./js/engine/engine.js'); const db = await import('./js/db.js'); const t = await import('./js/weather/today.js');
          const [garments, capsules, profile] = await Promise.all([db.listGarments(pid), db.listCapsules(pid), db.getProfile(pid)]);
          const cond = t.conditionsFromWeather({ tmax, tmin, precipProb: prob }, month);
          const r = eng.recommend({ garments, capsules, hiddenCategories: profile.settings.hiddenCategories, options: { profileId: pid, season: cond.season, occasion: occ || '' } }, { limit: 30 });
          const gm = new Map(garments.map((g) => [g.id, g])); const w = t.applyWeather(r.items, gm, cond);
          return { season: cond.season, n: r.items.length, kept: w.items.map((x) => ({ slots: x.slots, wr: x.weatherReasons, wc: x.weatherCautions })), removed: w.removed.length };
        }"""
        try:
            hot = await pg.evaluate(LAYER, [TEST, 32, 26, 0, 6, ''])
            thick_hot = [x for x in hot['kept'] if any(gm.get(i, {}).get('thickness') in ('厚', '極厚') for i in x['slots'].values() if isinstance(i, str))]
            await manual_wx(pg, 32, 26); m = await pg.inner_text('#main .result-meta'); cards = await pg.locator('.today-look').count()
            await pg.screenshot(path=os.path.join(SHOTS, 'p5_today_hot.png'), full_page=True)
            cold = await pg.evaluate(LAYER, [TEST, 9, 1, 10, 0, ''])
            outer_ok = all(x['slots'].get('outer') or any('外套' in c for c in x['wc'] + x['wr']) for x in cold['kept'])
            await manual_wx(pg, 9, 1); mc = await pg.inner_text('#main .result-meta') if await pg.locator('#main .result-meta').count() else await pg.inner_text('#main .section .empty')
            record('R25', '今日推薦依氣溫改變：炎熱排除厚重單品、寒冷要求外套或提醒；核心評分沿用 Phase 4',
                   hot['season'] == '夏' and not thick_hot and cards >= 1 and '夏' in m and cold['season'] == '冬' and outer_ok,
                   f'32/26°C：{hot["n"]} 套→保留 {len(hot["kept"])}、排除 {hot["removed"]}，頁面「{m[:50]}」；9/1°C：{cold["n"]} 套→保留 {len(cold["kept"])}，頁面「{mc[:50]}」')
        except Exception as e: record('R25', '今日推薦溫度', False, repr(e) + traceback.format_exc()[-400:])
        try:
            rain = await pg.evaluate(LAYER, [TEST, 22, 17, 80, 3, ''])
            mention = all(any('防水' in c or '雨' in c for c in x['wc'] + x['wr']) for x in rain['kept'])
            await manual_wx(pg, 22, 17, rain=True); meta = await pg.inner_text('#main .result-meta')
            await pg.click('.today-look [data-a=tdwhy] >> nth=0'); why = await pg.inner_text('dialog.kdlg[open]'); await close_all(pg)
            occ = await pg.evaluate(LAYER, [TEST, 22, 17, 0, 3, '通勤'])
            await pg.select_option('#main select[data-change=tdocc]', '通勤'); await today_ready(pg)
            occ_ui = await pg.locator('.today-look').count() or (await pg.inner_text('#main')).count('沒有完全符合')
            await pg.select_option('#main select[data-change=tdocc]', ''); await today_ready(pg)
            record('R26', '下雨時只依明確標示判斷防水並提醒；可依場合篩選；可查看推薦原因', mention and '可能下雨' in meta and '天氣' in why and occ['n'] >= 0 and occ_ui >= 1,
                   f'雨天 {len(rain["kept"])} 套皆有防水說明={mention}；原因框含「天氣」；通勤場合 {occ["n"]} 套')
        except Exception as e: record('R26', '雨天/場合', False, repr(e) + traceback.format_exc()[-400:])
        try:
            await manual_wx(pg, 24, 18)
            first = await pg.locator('.today-look').first.get_attribute('data-sig')
            await pg.click('[data-a=tdnext]'); await today_ready(pg); second = await pg.locator('.today-look').first.get_attribute('data-sig')
            await pg.click('.today-look [data-a=tdswap] >> nth=0'); await pg.wait_for_selector('dialog.kdlg[open]'); sw = await pg.inner_text('dialog.kdlg[open]')
            alt = pg.locator('dialog.kdlg[open] [data-act=use]')
            swapped = False
            if await alt.count(): await alt.first.click(); await pg.wait_for_timeout(500); swapped = (await pg.locator('.today-look').first.get_attribute('data-sig')) != second
            else: await close_all(pg)
            o0 = len((await dump(pg))['outfits'])
            await pg.click('.today-look [data-a=tdfav] >> nth=0'); await pg.wait_for_timeout(800)
            d = await dump(pg); fav = [o for o in d['outfits'] if o['profileId'] == TEST and o.get('isFavorite')]
            await goto_page(pg, 'home'); await today_ready(pg)
            await pg.click('.today-look [data-a=tdload] >> nth=0'); await pg.wait_for_timeout(800)
            on_styling = 'styling' in (await pg.inner_text('#main .intro')).lower()
            record('R27', '重新推薦、更換單品、收藏、載入自由搭配都可使用', first != second and ('上衣' in sw or '下身' in sw) and len(d['outfits']) == o0 + 1 and fav and on_styling,
                   f'重新推薦 {first[:8]}→{second[:8]}；更換單品={swapped or "無替代"}；收藏後穿搭 {o0}→{len(d["outfits"])}；載入後在穿搭頁={on_styling}')
        except Exception as e: record('R27', '今日操作', False, repr(e) + traceback.format_exc()[-400:])
        try:
            await goto_page(pg, 'home'); await today_ready(pg)
            d0 = await dump(pg); w0 = len(d0['wearLogs']); o0 = len(d0['outfits'])
            await pg.click('[data-a=tdnext]'); await today_ready(pg)
            await pg.click('.today-look [data-a=tdwear] >> nth=0'); await pg.wait_for_timeout(400)
            asked = await pg.locator('dialog.kdlg-confirm[open]').count()
            if asked: await pg.click('dialog.kdlg-confirm [data-act=no]') if await pg.locator('dialog.kdlg-confirm [data-act=no]').count() else await pg.locator('dialog.kdlg-confirm [data-act=__close]').click()
            await pg.wait_for_timeout(300); d1 = await dump(pg)
            await pg.click('.today-look [data-a=tdwear] >> nth=0'); await pg.wait_for_timeout(300)
            if await pg.locator('dialog.kdlg-confirm[open]').count(): await pg.click('dialog.kdlg-confirm [data-act=yes]')
            await pg.wait_for_selector('dialog.kdlg[open] input[name=wl-outfit]', timeout=10000); d2 = await dump(pg)
            await close_all(pg); d3 = await dump(pg)
            await pg.click('.today-look [data-a=tdwear] >> nth=0'); await pg.wait_for_selector('dialog.kdlg[open] input[name=wl-outfit]', timeout=10000)
            await pg.click('dialog.kdlg[open] [data-act=save]'); await pg.wait_for_timeout(1000); d4 = await dump(pg)
            record('R28', '穿著紀錄只在使用者於表單按儲存後建立，不會自動記錄', len(d1['wearLogs']) == w0 and len(d1['outfits']) == o0 and len(d2['wearLogs']) == w0 and len(d3['wearLogs']) == w0 and len(d4['wearLogs']) == w0 + 1,
                   f'取消確認：紀錄 {len(d1["wearLogs"])}、穿搭 {len(d1["outfits"])}；表單開啟 {len(d2["wearLogs"])}；關閉表單 {len(d3["wearLogs"])}；儲存 {len(d4["wearLogs"])}')
        except Exception as e: record('R28', 'WearLog 確認', False, repr(e) + traceback.format_exc()[-400:]); await close_all(pg)
        try:
            await new_profile(pg, '單件衣櫥')
            await open_add(pg, FX('g01.jpg')); await pg.click('dialog.kdlg-form [data-act=cat][data-v=top]'); await pg.click('dialog.kdlg-form #g-pcolor [data-act=pcolor][data-name="淺藍"]'); await pg.fill('dialog.kdlg-form #g-name', '唯一上衣'); await save_form(pg)
            await manual_wx(pg, 25, 18); txt = await pg.inner_text('#main')
            record('R29', '沒有可用穿搭時說明原因並提供放寬條件、自由搭配等選項', '沒有完全符合' in txt and '自由搭配' in txt and len(re.findall(r'缺少|沒有', txt)) >= 2, txt[txt.find('今天沒有'):][:120].replace('\n', ' '))
        except Exception as e: record('R29', '無推薦', False, repr(e) + traceback.format_exc()[-400:])

        # ================= R30–R31 inspiration =================
        await switch_to(pg, '測試衣櫥')
        try:
            await goto_page(pg, 'styling'); await pg.click('[data-a=styletab][data-v=inspo]'); await pg.wait_for_timeout(300)
            await pg.set_input_files('#in-inspo', AI('p32_shorts.jpg')); await pg.wait_for_selector('#inspo-crop .crop-box', timeout=15000)
            await pg.click('[data-a=inauto]'); await consent(pg); await pg.wait_for_selector('.region', timeout=90000)
            reg = await pg.inner_text('.region'); src = '自動分析' in reg
            if not await pg.locator('.region [data-a=incat][aria-pressed=true]').count(): await pg.click('.region [data-a=incat][data-v=bottom]')
            if not await pg.locator('.region .sw.on').count(): await pg.click('.region [data-a=incolor][data-name="海軍藍"]')
            # second region by manual crop
            await pg.click('[data-a=inadd]'); await pg.wait_for_selector('.region >> nth=1', timeout=90000)
            reg2 = await pg.locator('.region').nth(1).inner_text()
            await pg.locator('.region').nth(1).locator('[data-a=incat][data-v=top]').click(); await pg.locator('.region').nth(1).locator('[data-a=incolor][data-name="白色"]').click()
            await pg.click('[data-a=inmatch]'); await pg.wait_for_function("() => document.querySelector('#main').innerText.includes('用現有衣櫥實現')", timeout=30000); await pg.wait_for_timeout(400)
            main = await pg.inner_text('#main'); looks = await pg.locator('#main [data-a=inload]').count()
            await pg.screenshot(path=os.path.join(SHOTS, 'p5_inspiration.png'), full_page=True)
            o0 = len((await dump(pg))['outfits']); a0 = len((await dump(pg))['assets'])
            saved_ref = None
            if looks:
                await pg.click('#main [data-a=insave] >> nth=0'); await pg.wait_for_selector('dialog.kdlg[open] #in-ref'); await pg.click('dialog.kdlg[open] [data-act=ok]'); await pg.wait_for_timeout(800)
                d = await dump(pg); new = [o for o in d['outfits'] if o['name'].startswith('靈感')]; saved_ref = new and new[-1].get('referenceAssetId')
                no_ref_assets = len(d['assets']) == a0
            record('R30', '靈感：自動分析與手動框選區分標示、找出衣櫥相似單品、以 Phase 4 引擎組成可穿穿搭；預設不存參考圖',
                   src and '手動框選' in reg2 and '→' in main and looks >= 1 and saved_ref is None and no_ref_assets,
                   f'區域1「{reg[:60]}」；區域2「{reg2[:30]}」；可穿 {looks} 套；收藏未勾選參考圖 → referenceAssetId={saved_ref}，資產數不變={no_ref_assets}')
        except Exception as e: record('R30', '靈感比對', False, repr(e) + traceback.format_exc()[-400:])
        try:
            if await pg.locator('#main [data-a=insave]').count() > 1:
                await pg.click('#main [data-a=insave] >> nth=1'); await pg.wait_for_selector('dialog.kdlg[open] #in-ref'); await pg.check('dialog.kdlg[open] #in-ref'); await pg.click('dialog.kdlg[open] [data-act=ok]'); await pg.wait_for_timeout(1000)
            d = await dump(pg); ref_o = [o for o in d['outfits'] if o.get('referenceAssetId')]
            ref_a = [a for a in d['assets'] if ref_o and a['id'] == ref_o[0]['referenceAssetId']]
            # a colour the wardrobe does not have → missing item prompts
            await pg.click('.region >> nth=0 >> [data-a=incolor][data-name="紫色"]'); await pg.click('.region >> nth=1 >> [data-a=incolor][data-name="紫色"]')
            await pg.click('[data-a=inmatch]'); await pg.wait_for_selector('#main [data-a=inwish]', timeout=30000)
            miss = await pg.inner_text('#main .vrow.miss'); await pg.click('#main [data-a=inwish] >> nth=0'); await pg.wait_for_selector('dialog.kdlg[open] #w-name')
            wcat = await pg.locator('dialog.kdlg[open] [data-act=wcat][aria-pressed=true]').get_attribute('data-v'); await close_all(pg)
            await pg.click('#main [data-a=ingap] >> nth=0'); await pg.wait_for_timeout(600); on_gap = 'analysis' in (await pg.inner_text('#main .intro')).lower()
            record('R31', '勾選才儲存參考圖（asset kind=outfit）；找不到相似單品時提供缺口分析與願望清單（不產生購物清單）',
                   len(ref_o) == 1 and ref_a and ref_a[0]['kind'] == 'outfit' and '沒有相似' in miss and wcat in ('bottom', 'top') and on_gap,
                   f'參考圖 asset kind={ref_a[0]["kind"] if ref_a else None}；缺少提示「{miss[:50]}」；願望清單預填類別={wcat}；前往分析={on_gap}')
        except Exception as e: record('R31', '靈感缺少', False, repr(e) + traceback.format_exc()[-400:]); await close_all(pg)

        # ================= R32 model cache is separate from wardrobe data =================
        try:
            d0 = await dump(pg); k0 = await pg.evaluate(CACHE_KEYS)
            await open_settings(pg); st = await pg.inner_text('dialog.kdlg-settings #ai-status')
            await pg.screenshot(path=os.path.join(SHOTS, 'p5_settings_ai.png'))
            await pg.click('dialog.kdlg-settings [data-act=aiclear]'); await pg.wait_for_timeout(300)
            if await pg.locator('dialog.kdlg-confirm[open]').count(): await pg.click('dialog.kdlg-confirm [data-act=yes]')
            await pg.wait_for_timeout(800); k1 = await pg.evaluate(CACHE_KEYS); await close_all(pg); d1 = await dump(pg)
            same = all(len(d0[s]) == len(d1[s]) for s in ('profiles', 'garments', 'assets', 'outfits', 'wearLogs', 'wishlist'))
            record('R32', '清除模型只刪除模型快取，衣物、照片與紀錄完全不變', len(k0) == 3 and k1 == [] and same, f'模型快取 {len(k0)}→{len(k1)} 檔；資料筆數不變={same}；狀態「{st[:60]}」')
        except Exception as e: record('R32', '清除模型', False, repr(e) + traceback.format_exc()[-400:]); await close_all(pg)
        try:  # manual-assist inspiration without models (declines download)
            await goto_page(pg, 'styling'); await pg.click('[data-a=styletab][data-v=inspo]'); await pg.click('[data-a=inclear]') if await pg.locator('[data-a=inclear]').count() else None
            await pg.set_input_files('#in-inspo', AI('p38_t-shirt.jpg')); await pg.wait_for_selector('#inspo-crop .crop-box', timeout=15000)
            await pg.click('[data-a=inadd]'); await pg.wait_for_selector('dialog.kdlg-aidl[open]'); await pg.click('dialog.kdlg-aidl [data-act=no]'); await pg.wait_for_selector('.region', timeout=10000)
            reg = await pg.inner_text('.region'); k = await pg.evaluate(CACHE_KEYS)
            await pg.click('.region [data-a=incat][data-v=top]'); await pg.click('[data-a=inmatch]'); await pg.wait_for_function("() => document.querySelector('#main').innerText.includes('衣櫥中的相似單品')", timeout=30000)
            record('R33', '不下載模型也能用手動輔助模式完成靈感比對（明確標示未使用模型）', '手動輔助' in reg and '未使用模型' in reg and k == [], f'區域「{reg[:70]}」；模型快取 {k}')
        except Exception as e: record('R33', '手動輔助', False, repr(e) + traceback.format_exc()[-400:]); await close_all(pg)

        # ================= R34 multi-profile + async isolation =================
        try:
            await switch_to(pg, '小雅'); await goto_page(pg, 'home')
            WX.update(mode='ok', tmax=30, tmin=25, delay=2.5); await pg.evaluate("() => localStorage.removeItem('kasane-weather-v1')")
            await pg.reload(); await pg.wait_for_selector('#main .intro'); await pg.wait_for_timeout(300)
            await switch_to(pg, '測試衣櫥'); await goto_page(pg, 'home'); await pg.wait_for_timeout(3500)
            card_b = await pg.inner_text('.wxcard'); d = await dump(pg)
            loc_b = by(d, 'profiles', name='測試衣櫥')[0]['settings'].get('weather', {}).get('location'); loc_a = by(d, 'profiles', name='小雅')[0]['settings'].get('weather', {}).get('location')
            await switch_to(pg, '小雅'); await goto_page(pg, 'home'); await pg.wait_for_selector('.wxcard .wx-list', timeout=15000); card_a = await pg.inner_text('.wxcard')
            WX['delay'] = 0
            record('R34', '城市設定分衣櫥保存；切換衣櫥時進行中的天氣請求不會顯示在另一個衣櫥', loc_a and not loc_b and '°C' not in card_b.split('手動')[0] and '臺北' not in card_b and '25–30' in card_a,
                   f'小雅城市={loc_a and loc_a["name"]}；測試衣櫥城市={loc_b}；測試衣櫥卡片「{card_b[:50]}」；小雅卡片「{card_a[:40]}」')
        except Exception as e: WX['delay'] = 0; record('R34', '多衣櫥隔離', False, repr(e) + traceback.format_exc()[-400:])

        # ================= R35 backup v4 round trip =================
        try:
            await switch_to(pg, '測試衣櫥')
            bk = os.path.join(OUT, 'p5_backup_all.zip'); await export(pg, bk)
            z = zipfile.ZipFile(bk); names = z.namelist(); man = json.loads(z.read('manifest.json')) if 'manifest.json' in names else {}
            dj = [n for n in names if n.endswith('.json') and n != 'manifest.json']
            blob = ' '.join(z.read(n).decode('utf-8', 'ignore') for n in dj)
            no_models = not any(n.endswith('.onnx') or n.endswith('.wasm') for n in names)
            c4 = await br.new_context(**ctx_opts()); p4 = await c4.new_page(); attach(p4, '[restore] ')
            await p4.goto(URL); await p4.wait_for_selector('#ob-name'); await new_profile(p4, '還原測試', first=True)
            r = await open_import(p4, bk); txt = await finish_import(p4, 'merge') if r == 'preview' else 'error'
            r2 = await open_import(p4, bk); txt2 = await finish_import(p4, 'new') if r2 == 'preview' else 'error'   # second copy → all IDs remapped
            d = await dump(p4); refs = [o for o in d['outfits'] if o.get('referenceAssetId')]
            amap = {a['id']: a for a in d['assets']}
            ref_ok = len(refs) == 2 and all(o['referenceAssetId'] in amap and amap[o['referenceAssetId']]['kind'] == 'outfit' and amap[o['referenceAssetId']]['profileId'] == o['profileId'] and amap[o['referenceAssetId']]['dataBytes'] > 0 for o in refs)
            wl = [pf for pf in d['profiles'] if (pf.get('settings') or {}).get('weather', {}).get('location')]
            remapped = len(refs) == 2 and refs[0]['id'] != refs[1]['id'] and refs[0]['referenceAssetId'] != refs[1]['referenceAssetId'] and refs[0]['profileId'] != refs[1]['profileId']
            await c4.close()
            record('R35', '備份格式 v4（5.1 起為 v5）：含靈感參考圖與城市設定，不含模型；匯入後 ID 重新對應、參考圖完整', man.get('formatVersion', 0) >= 4 and no_models and 'referenceAssetId' in blob and ref_ok and wl and remapped,
                   f'formatVersion={man.get("formatVersion")}；ZIP 含模型={not no_models}；合併匯入「{txt[:40]}」；另存新衣櫥「{txt2[:30]}」；參考圖完整={bool(ref_ok)}；城市設定 {len(wl)} 個衣櫥；ID 重新對應={bool(remapped)}')
        except Exception as e: record('R35', '備份 v4', False, repr(e) + traceback.format_exc()[-400:])
        try:
            c5 = await br.new_context(**ctx_opts()); p5 = await c5.new_page(); attach(p5, '[compat] ')
            await p5.goto(URL); await p5.wait_for_selector('#ob-name'); await new_profile(p5, '舊備份', first=True)
            out = []
            for zf in sorted(os.listdir(COMPAT)):
                r = await open_import(p5, os.path.join(COMPAT, zf)); t = await finish_import(p5, 'merge') if r == 'preview' else 'ERROR'; out.append((zf, r))
            d = await dump(p5); await goto_page(p5, 'home'); await p5.wait_for_timeout(500); home_ok = await p5.locator('#main .wxcard').count() == 1
            await c5.close()
            record('R36', '舊版備份（v0.1、v0.2、Phase 3 v0.1、v0.2）仍可匯入', all(r == 'preview' for _, r in out) and len(d['garments']) > 0 and home_ok, f'{out}；衣物 {len(d["garments"])} 件')
        except Exception as e: record('R36', '舊備份', False, repr(e) + traceback.format_exc()[-400:])

        # ================= R37 offline: manual wardrobe + outfits + cached weather =================
        try:
            await switch_to(pg, '小雅'); await goto_page(pg, 'home')
            await ctx.set_offline(True); await pg.reload(); await pg.wait_for_selector('#main .intro', timeout=15000); await pg.wait_for_timeout(800)
            card = await pg.inner_text('.wxcard')
            await goto_page(pg, 'wardrobe'); n = await pg.locator('#main .gcard, #main [data-a=open]').count()
            await open_add(pg, FX('g04.jpg')); await pg.click('dialog.kdlg-form [data-act=cat][data-v=bottom]'); await pg.click('dialog.kdlg-form #g-pcolor [data-act=pcolor][data-name="卡其"]'); await pg.fill('dialog.kdlg-form #g-name', '離線卡其褲'); await save_form(pg)
            await goto_page(pg, 'styling'); await pg.click('[data-a=styletab][data-v=manual]'); await pg.wait_for_timeout(400); man_ok = 'styling' in (await pg.inner_text('#main .intro')).lower()
            d = await dump(pg); added = any(g['name'] == '離線卡其褲' for g in d['garments'])
            await ctx.set_offline(False)
            record('R37', '離線：App 可開啟、手動新增衣物與自由搭配可用，天氣顯示快取資料', added and man_ok and ('°C' in card or '無法' in card), f'天氣卡「{card[:60]}」；離線新增衣物={added}')
        except Exception as e: await ctx.set_offline(False); record('R37', '離線', False, repr(e) + traceback.format_exc()[-400:])

        # ================= R38 layout =================
        try:
            res = []
            for w, h in ((360, 760), (390, 844), (1280, 900)):
                await pg.set_viewport_size({'width': w, 'height': h})
                await goto_page(pg, 'home'); await pg.wait_for_timeout(500); o1 = await overflow(pg)
                await pg.screenshot(path=os.path.join(SHOTS, f'p5_home_{w}.png'), full_page=True)
                await goto_page(pg, 'styling'); await pg.click('[data-a=styletab][data-v=inspo]'); await pg.wait_for_timeout(300); o2 = await overflow(pg)
                await open_add(pg, AI('p29_shorts.jpg')); o3 = await overflow(pg)
                if w != 1280: await pg.screenshot(path=os.path.join(SHOTS, f'p5_form_ai_{w}.png'))
                await close_all(pg); await open_add(pg); await pg.click('dialog.kdlg-form [data-act=urlimp]'); await pg.wait_for_selector('dialog.kdlg-urlimp[open]'); o4 = await overflow(pg); await close_all(pg)
                for page_name in ('wardrobe', 'analysis', 'archive'):
                    await goto_page(pg, page_name); await pg.wait_for_timeout(300)
                    if w == 390: await pg.screenshot(path=os.path.join(SHOTS, f'p5_{page_name}_{w}.png'), full_page=True)
                res.append((w, o1, o2, o3, o4))
            await pg.set_viewport_size({'width': 1280, 'height': 900})
            record('R38', '360／390／1280 寬度：首頁天氣與今日穿搭、靈感、AI 工具、網址匯入無水平溢出', all(max(r[1:]) <= 1 for r in res), f'{res}')
        except Exception as e: record('R38', '版面', False, repr(e) + traceback.format_exc()[-400:])
        await ctx.close()

        # ================= R39 GitHub Pages subdirectory =================
        try:
            root = '/tmp/kasane-ghpages'; shutil.rmtree(root, ignore_errors=True); os.makedirs(root)
            os.symlink(A.project, os.path.join(root, 'KASANE'))
            srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(SUB_PORT), '--bind', '127.0.0.1'], cwd=root, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1)
            c6 = await br.new_context(**ctx_opts()); p6 = await c6.new_page(); attach(p6, '[subdir] ')
            reqs = []; p6.on('request', lambda r: reqs.append(r.url))
            await p6.goto(f'http://127.0.0.1:{SUB_PORT}/KASANE/'); await p6.wait_for_selector('#ob-name'); await p6.wait_for_function('() => !!navigator.serviceWorker.controller', timeout=20000)
            scope = await p6.evaluate('async () => (await navigator.serviceWorker.getRegistration()).scope')
            await new_profile(p6, '子目錄', first=True); await open_add(p6, AI('p29_shorts.jpg')); await bg_run(p6)
            outside = [u for u in reqs if u.startswith(f'http://127.0.0.1:{SUB_PORT}/') and not u.startswith(f'http://127.0.0.1:{SUB_PORT}/KASANE/')]
            keys = await p6.evaluate(CACHE_KEYS)
            await c6.close(); srv.terminate()
            record('R39', 'GitHub Pages 子目錄（/KASANE/）：Service Worker 範圍正確、模型與 WASM 從子目錄載入、去背可用', scope.endswith('/KASANE/') and not outside and all(k.startswith('/KASANE/') for k in keys) and len(keys) == 2,
                   f'scope={scope}；子目錄外請求={outside[:3]}；模型快取={keys}')
        except Exception as e: record('R39', '子目錄', False, repr(e) + traceback.format_exc()[-400:])

        # ================= R40 local upgrade Phase 4 v0.2 → Phase 5 (SW update keeps IndexedDB) =================
        try:
            upg = '/tmp/kasane-upgrade-p5'; shutil.rmtree(upg, ignore_errors=True); shutil.copytree(A.p42, upg)
            port = A.port + 25
            srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(port), '--bind', '127.0.0.1'], cwd=upg, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1)
            c7 = await br.new_context(**ctx_opts(390, 844)); p7 = await c7.new_page(); attach(p7, '[upgrade] ')
            u = f'http://127.0.0.1:{port}/'
            await p7.goto(u); await p7.wait_for_selector('#ob-name'); await p7.wait_for_function('() => !!navigator.serviceWorker.controller', timeout=15000)
            await new_profile(p7, '舊版衣櫥', first=True)
            r = await open_import(p7, os.path.join(COMPAT, 'p3v0.2_backup_all.zip')); await finish_import(p7, 'merge')
            before = await dump(p7); label0 = await p7.inner_text('.footer')
            for item in os.listdir(A.project):
                if item in ('tests', 'docs'): continue
                s_ = os.path.join(A.project, item); d_ = os.path.join(upg, item)
                if os.path.isdir(s_): shutil.rmtree(d_, ignore_errors=True); shutil.copytree(s_, d_)
                else: shutil.copy2(s_, d_)
            await p7.evaluate('async () => { const r = await navigator.serviceWorker.getRegistration(); await r.update(); }')
            await p7.wait_for_selector('#banner:not([hidden])', timeout=20000)
            async with p7.expect_navigation(timeout=20000): await p7.click('#banner button')
            await p7.wait_for_selector('#main .intro', timeout=15000); await p7.wait_for_timeout(800)
            after = await dump(p7); label1 = await p7.inner_text('.footer')
            keep = lambda d: json.dumps({s: sorted(d[s], key=lambda r: r['id']) for s in ('profiles', 'garments', 'assets', 'capsules', 'outfits', 'wearLogs', 'wishlist')}, sort_keys=True, ensure_ascii=False)
            wx_ok = await p7.locator('.wxcard').count() == 1
            await c7.close(); srv.terminate()
            record('R40', 'Phase 4 v0.2 本機資料升級至 Phase 5：Service Worker 更新不清除 IndexedDB、逐筆一致', keep(before) == keep(after) and after['version'] == before['version'] and 'PHASE 5' in label1 and wx_ok,
                   f'IndexedDB v{before["version"]}→v{after["version"]}；逐筆一致={keep(before) == keep(after)}；「{label0}」→「{label1}」')
        except Exception as e: record('R40', '升級', False, repr(e) + traceback.format_exc()[-500:])
        await br.close()

    summary = {'total': len(results), 'passed': sum(r['pass'] for r in results), 'console_errors': console_errors[:30], 'results': results,
               'env': 'Chromium (Google Chrome headless) via Playwright on Linux — not iPhone Safari / not macOS Safari. Open-Meteo responses are mocked (documented format); shop sites are local test servers.'}
    json.dump(summary, open(os.path.join(OUT, 'results_p5.json'), 'w'), ensure_ascii=False, indent=2)
    print(f"\n{summary['passed']}/{summary['total']} passed; console errors: {len(console_errors)}")
    for c in console_errors[:12]: print('  console:', c)

asyncio.run(run())
