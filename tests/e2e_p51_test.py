"""KASANE. Phase 5.1 — wardrobe grouping, garment form (no recognition, colours + eyedropper, style estimate),
optional background removal with kept originals, Taiwan Traditional Chinese, backup v5 (Chromium via Playwright).

Real U²-Netp runs where background removal is tested. Open-Meteo city search is mocked (unreachable here) [MOCK].
Touch tests use Chromium touch emulation — NOT a real iPhone Safari.

Usage (from project root):
  python3 -m http.server 8765 --bind 127.0.0.1 &
  python3 tests/e2e_p51_test.py --fixtures /tmp/kasane-fixtures --out /tmp/kasane-qa-p51 --base /path/to/KASANE_Phase5_v0.2 --chrome /usr/bin/google-chrome
"""
import argparse, asyncio, base64, json, os, re, shutil, subprocess, sys, time, traceback, zipfile
from playwright.async_api import async_playwright

ap = argparse.ArgumentParser()
ap.add_argument('--port', type=int, default=8765)
ap.add_argument('--fixtures', required=True)
ap.add_argument('--out', required=True)
ap.add_argument('--base', required=True, help='folder of the Phase 5 v0.2 release (upgrade + before/after comparison)')
ap.add_argument('--chrome', default='')
ap.add_argument('--project', default=os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
A = ap.parse_args()
URL = f'http://127.0.0.1:{A.port}/'
OUT = A.out; SHOTS = os.path.join(OUT, 'screens'); os.makedirs(SHOTS, exist_ok=True)
AI = lambda n: os.path.join(A.project, 'tests', 'ai_images', n)
FX = lambda n: os.path.join(A.fixtures, n)
COMPAT = os.path.join(A.project, 'tests', 'compat')
results, console_errors = [], []

def record(tid, name, ok, detail=''):
    results.append({'id': tid, 'name': name, 'pass': bool(ok), 'detail': detail})
    print(('PASS ' if ok else 'FAIL ') + f'[{tid}] {name} — {detail}', flush=True)

GEO = {'hits': []}
async def geo_route(route):
    GEO['hits'].append(route.request.url)
    # what Open-Meteo returns with language=zh: Simplified Chinese names
    q = re.search(r'name=([^&]+)', route.request.url).group(1)
    from urllib.parse import unquote_plus
    q = unquote_plus(q).lower()
    data = {'tokyo': [{'name': '东京都', 'admin1': '东京都', 'country': '日本', 'country_code': 'JP', 'latitude': 35.69, 'longitude': 139.69, 'timezone': 'Asia/Tokyo'}],
            'sydney': [{'name': '悉尼', 'admin1': '新南威尔士州', 'country': '澳大利亚', 'country_code': 'AU', 'latitude': -33.87, 'longitude': 151.21, 'timezone': 'Australia/Sydney'}],
            'new york': [{'name': '纽约', 'admin1': '纽约州', 'country': '美国', 'country_code': 'US', 'latitude': 40.71, 'longitude': -74.01, 'timezone': 'America/New_York'}],
            'taipei': [{'name': '台北市', 'admin1': '台湾省', 'country': '中华民国', 'country_code': 'TW', 'latitude': 25.05, 'longitude': 121.53, 'timezone': 'Asia/Taipei'},
                       {'name': '台北港', 'admin1': '新北市', 'country': '台湾', 'country_code': 'TW', 'latitude': 25.16, 'longitude': 121.39, 'timezone': 'Asia/Taipei'}]}
    await route.fulfill(status=200, content_type='application/json', headers={'Access-Control-Allow-Origin': '*'}, body=json.dumps({'results': data.get(q, [])}))
async def wx_route(route):
    await route.fulfill(status=200, content_type='application/json', headers={'Access-Control-Allow-Origin': '*'}, body=json.dumps({
        'timezone': 'Asia/Taipei', 'utc_offset_seconds': 28800, 'current': {'time': time.strftime('%Y-%m-%dT%H:00'), 'temperature_2m': 21, 'apparent_temperature': 20, 'weather_code': 1},
        'daily': {'time': [time.strftime('%Y-%m-%d')], 'weather_code': [1], 'temperature_2m_max': [24], 'temperature_2m_min': [18], 'precipitation_probability_max': [10]}}))

IDB_DUMP = """async () => {
  const db = await new Promise((r, j) => { const q = indexedDB.open('kasane-wardrobe'); q.onsuccess = () => r(q.result); q.onerror = () => j(q.error); });
  const get = (s) => new Promise((r) => { const t = db.transaction(s).objectStore(s).getAll(); t.onsuccess = () => r(t.result); });
  const out = { version: db.version };
  for (const s of ['profiles','garments','assets','capsules','outfits','wearLogs','wishlist','styleRules']) out[s] = (await get(s)).map((x) => { const { data, ...rest } = x; return { ...rest, dataBytes: data ? (data.byteLength || data.size || 0) : 0 }; });
  db.close(); return out;
}"""
# create a garment directly (fast fixture): solid-colour image, given fields
MAKE_G = """async ([fields, hex]) => {
  const s = await import('./js/state.js'); const db = await import('./js/db.js'); const im = await import('./js/image.js'); const m = await import('./js/models.js');
  const c = document.createElement('canvas'); c.width = 300; c.height = 360; const x = c.getContext('2d'); x.fillStyle = hex; x.fillRect(0, 0, 300, 360);
  const b = await im.buildGarmentAssets(s.S.profile.id, c, false);
  const res = m.normaliseGarment({ ...fields, imageAssetId: b.main.id, thumbAssetId: b.thumb.id }, { profileId: s.S.profile.id });
  if (!res.ok) throw new Error(JSON.stringify(res.errors));
  await db.saveGarment(s.S.profile.id, res.value, [b.main, b.thumb]); s.emit('data'); return res.value.id;
}"""
FORM = """() => { const f = document.querySelector('dialog.kdlg-form[open]'); if (!f) return null; const v = (s) => (f.querySelector(s) || {}).value;
  return { cat: (f.querySelector('[data-act=cat][aria-pressed=true]') || {dataset:{}}).dataset.v || null, sub: v('#g-sub') || null, color: (f.querySelector('#g-pcolor [aria-pressed=true]') || {dataset:{}}).dataset.name || null,
    name: v('#g-name'), crop: !!f.querySelector('.crop-box'), undo: !!f.querySelector('[data-act=aiundo]'), est: (f.querySelector('#g-est') || {}).innerText || '' }; }"""
GRID = """() => [...document.querySelectorAll('#items > *')].map((e) => e.classList.contains('tile-cat') ? ['C', e.dataset.cat] : e.classList.contains('tile-sub') ? ['S', e.dataset.sub] : ['G', e.querySelector('h3').textContent])"""

def ctx_opts(w=1280, h=900, touch=False):
    o = dict(accept_downloads=True, viewport={'width': w, 'height': h}, device_scale_factor=2 if touch else 1, locale='zh-TW', timezone_id='Asia/Taipei')
    if touch: o.update(has_touch=True, is_mobile=True, user_agent='Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1')
    return o
def attach(pg, label=''):
    pg.on('console', lambda m: console_errors.append(label + m.text) if m.type == 'error' and 'favicon' not in m.text and 'Failed to load resource' not in m.text else None)
    pg.on('pageerror', lambda e: console_errors.append(label + 'PAGEERROR ' + str(e)))
async def dump(pg): return await pg.evaluate(IDB_DUMP)
async def close_all(pg):
    for _ in range(8):
        if not await pg.locator('dialog.kdlg[open]').count(): return
        await pg.locator('dialog.kdlg[open] [data-act=__close]').last.click(); await pg.wait_for_timeout(120)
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
    await pg.click('dialog.kdlg-form [data-act=save]'); await pg.wait_for_function("() => !document.querySelector('dialog.kdlg-form[open]')", timeout=30000); await pg.wait_for_timeout(300)
async def consent(pg):
    try: await pg.wait_for_selector('dialog.kdlg-aidl[open], dialog.kdlg-aibusy[open], dialog.kdlg-bgcompare[open]', timeout=8000)
    except Exception: return
    if await pg.locator('dialog.kdlg-aidl[open]').count(): await pg.click('dialog.kdlg-aidl [data-act=yes]')
async def grid(pg): await pg.wait_for_timeout(150); return await pg.evaluate(GRID)
async def overflow(pg): return await pg.evaluate('() => document.documentElement.scrollWidth - document.documentElement.clientWidth')
async def export_all(pg, path):
    await open_settings(pg)
    async with pg.expect_download() as dl:
        await pg.click('dialog.kdlg-settings [data-act=expall]'); await pg.wait_for_selector('dialog.kdlg[open] [data-act=dl]', timeout=60000); await pg.click('dialog.kdlg[open] [data-act=dl]')
    await (await dl.value).save_as(path); await close_all(pg)
async def import_zip(pg, path, mode):
    await open_settings(pg); await pg.set_input_files('dialog.kdlg-settings #imp-file', path)
    await pg.wait_for_selector('dialog.kdlg-importerr[open], dialog.kdlg-import[open]', timeout=30000)
    if await pg.locator('dialog.kdlg-importerr[open]').count(): t = await pg.inner_text('dialog.kdlg-importerr'); await close_all(pg); return 'ERROR ' + t[:120]
    await pg.check(f'dialog.kdlg-import input[name=imode][value={mode}]')
    if await pg.locator('dialog.kdlg-import #imp-snap').count(): await pg.uncheck('dialog.kdlg-import #imp-snap')
    if await pg.locator('dialog.kdlg-import #imp-ack').count(): await pg.check('dialog.kdlg-import #imp-ack')
    await pg.click('dialog.kdlg-import [data-act=go]'); await pg.wait_for_timeout(250)
    if await pg.locator('dialog.kdlg-confirm[open]').count(): await pg.click('dialog.kdlg-confirm [data-act=yes]')
    await pg.wait_for_selector('dialog.kdlg-importdone[open]', timeout=60000)
    t = (await pg.inner_text('dialog.kdlg-importdone .kdlg-body')).replace('\n', ' '); await close_all(pg); return t
SIMPLIFIED = "async (text) => (await import('./js/zhtw.js')).simplifiedChars(text).filter((c) => !'台里后干于范岳郁'.includes(c))"

def quad_png(path, transparent_right=False):
    """240×160 PNG: red | green (top), blue | yellow (bottom); optional transparent right half."""
    import struct, zlib
    w, h = 240, 160; rows = []
    for y in range(h):
        row = bytearray([0])
        for x in range(w):
            top, left = y < h // 2, x < w // 2
            c = (220, 30, 30) if top and left else (30, 160, 60) if top else (30, 60, 200) if left else (240, 210, 40)
            a = 0 if (transparent_right and not left) else 255
            row += bytes([*c, a])
        rows.append(bytes(row))
    raw = b''.join(rows)
    def chunk(t, d): return struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    png = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 6, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b'')
    open(path, 'wb').write(png)

async def run():
    quad_png(os.path.join(OUT, 'quad.png')); quad_png(os.path.join(OUT, 'quad_alpha.png'), transparent_right=True)
    async with async_playwright() as p:
        lo = dict(args=['--no-sandbox']); lo.update({'executable_path': A.chrome} if A.chrome else {})
        br = await p.chromium.launch(**lo)
        ctx = await br.new_context(**ctx_opts())
        await ctx.route('https://geocoding-api.open-meteo.com/**', geo_route); await ctx.route('https://api.open-meteo.com/**', wx_route)
        pg = await ctx.new_page(); attach(pg)
        await pg.goto(URL); await pg.wait_for_selector('#ob-name'); await pg.wait_for_function('() => !!navigator.serviceWorker.controller', timeout=20000)
        await new_profile(pg, '小雅', first=True)

        # ================= G01 wardrobe grouping =================
        try:
            mk = lambda **kw: pg.evaluate(MAKE_G, [kw, kw.pop('hex', '#888888')])
            col = {'name': '白色', 'hex': '#F7F7F2'}
            seq = [('襯衫A', 'top', 'shirt'), ('T恤A', 'top', 'tshirt'), ('T恤B', 'top', 'tshirt'), ('襯衫B', 'top', 'shirt'), ('牛仔褲', 'bottom', 'jeans'),
                   ('未分子類上衣', 'top', None), ('睡衣', 'lounge', 'pajamas'), ('襪子', 'intimate', 'socks'), ('樂福鞋', 'shoes', 'loafers'), ('長褲', 'bottom', 'trousers'), ('帽子', 'accessory', 'hat'), ('大衣', 'outer', 'coat')]
            for i, (n, c, sb) in enumerate(seq):
                await mk(name=n, category=c, subcategory=sb, primaryColor=col, createdAt=f'2026-11-0{1 + i // 9}T0{i % 9}:00:00.000Z' if i < 9 else f'2026-11-02T0{i - 9}:30:00.000Z')
            await goto_page(pg, 'wardrobe'); g = await grid(pg)
            cats = [x[1] for x in g if x[0] == 'C']; subs = [x[1] for x in g if x[0] == 'S']; names = [x[1] for x in g if x[0] == 'G']
            order_ok = cats == ['top', 'bottom', 'outer', 'intimate', 'lounge', 'shoes', 'accessory'] and subs[:3] == ['top:tshirt', 'top:shirt', 'top:'] and len(subs) == len(set(subs))
            within = names[:4] == ['T恤B', 'T恤A', '襯衫B', '襯衫A']
            await pg.select_option('#main select[data-change=sort]', 'old'); g2 = await grid(pg); n2 = [x[1] for x in g2 if x[0] == 'G']
            await pg.screenshot(path=os.path.join(SHOTS, 'p51_wardrobe_grouped_1280.png'), full_page=True)
            record('G01', '衣櫥依八大類別順序、再依子類別分組；相同子類別集中；子類別內依新增時間排序（最新／最舊一致）', order_ok and within and n2[:4] == ['T恤A', 'T恤B', '襯衫A', '襯衫B'],
                   f'類別順序 {cats}；上衣子類別 {subs[:3]}；最新優先 {names[:4]}；最舊優先 {n2[:4]}')
        except Exception as e: record('G01', '分組', False, repr(e) + traceback.format_exc()[-500:])
        try:
            await pg.select_option('#main select[data-change=sort]', 'new')
            await pg.fill('#search', '襯衫'); await pg.wait_for_timeout(300); gs = await grid(pg)
            await pg.fill('#search', ''); await pg.wait_for_timeout(300)
            await pg.click('#main [data-a=cat][data-v=top]'); gt = await grid(pg); await pg.click('#main [data-a=cat][data-v=all]')
            # capsule scope
            await pg.click('[data-a=capnew]'); await pg.fill('dialog.kdlg[open] input >> nth=0', '通勤膠囊'); await pg.click('dialog.kdlg[open] [data-act=save]'); await pg.wait_for_timeout(500)
            if await pg.locator('dialog.kdlg[open] [data-act=toggle]').count() == 0 and await pg.locator('#main [data-a=cappick]').count(): await pg.click('#main [data-a=cappick]')
            await pg.wait_for_selector('dialog.kdlg[open] [data-act=toggle]')
            picker = await pg.evaluate("() => [...document.querySelectorAll('dialog.kdlg[open] [data-act=toggle] h3')].map((e) => e.textContent)")
            for n in ['襯衫A', '牛仔褲', 'T恤A', '樂福鞋']: await pg.locator('dialog.kdlg[open] [data-act=toggle]').filter(has_text=n).first.click()
            await pg.click('dialog.kdlg[open] [data-act=save]'); await pg.wait_for_timeout(600); await close_all(pg)
            gc = await grid(pg)
            ok_s = [x for x in gs if x[0] == 'G'] == [['G', '襯衫B'], ['G', '襯衫A']] and ['S', 'top:shirt'] in gs
            ok_t = [x[1] for x in gt if x[0] == 'C'] == ['top']
            ok_c = [x[1] for x in gc if x[0] in 'CS'] == ['top', 'top:tshirt', 'top:shirt', 'bottom', 'bottom:jeans', 'shoes', 'shoes:loafers']
            ok_p = picker.index('T恤B') < picker.index('襯衫A') < picker.index('牛仔褲')
            record('G02', '搜尋、類別篩選、膠囊範圍與膠囊挑選視窗都維持分類排序', ok_s and ok_t and ok_c and ok_p, f'搜尋「襯衫」{gs}；膠囊 {[x[1] for x in gc if x[0] in "CS"]}；挑選視窗前 4 件 {picker[:4]}')
        except Exception as e: record('G02', '搜尋與膠囊', False, repr(e) + traceback.format_exc()[-500:]); await close_all(pg)
        try:
            await goto_page(pg, 'wardrobe'); await pg.select_option('#capsule', 'all'); await pg.wait_for_timeout(300)
            await open_settings(pg)
            await pg.click('dialog.kdlg-settings [data-act=catvis][data-v=lounge]'); await pg.wait_for_timeout(500)
            if await pg.locator('dialog.kdlg-confirm[open]').count(): await pg.click('dialog.kdlg-confirm [data-act=yes]')
            await close_all(pg)
            gh = await grid(pg); d = await dump(pg)
            await new_profile(pg, '阿哲')
            await pg.evaluate(MAKE_G, [{'name': '阿哲襯衫', 'category': 'top', 'subcategory': 'shirt', 'primaryColor': {'name': '黑色', 'hex': '#1F1F1F'}}, '#1F1F1F'])
            await pg.evaluate(MAKE_G, [{'name': '阿哲T恤', 'category': 'top', 'subcategory': 'tshirt', 'primaryColor': {'name': '黑色', 'hex': '#1F1F1F'}}, '#1F1F1F'])
            await goto_page(pg, 'wardrobe'); gz = await grid(pg)
            await switch_to(pg, '小雅'); await goto_page(pg, 'wardrobe'); gx = await grid(pg)
            hidden_ok = 'lounge' not in [x[1] for x in gh if x[0] == 'C'] and any(g_['name'] == '睡衣' for g_ in d['garments'])
            record('G03', '隱藏類別只隱藏顯示、不刪資料；切換使用者後各自分組正確', hidden_ok and [x[1] for x in gz if x[0] == 'G'] == ['阿哲T恤', '阿哲襯衫'] and 'lounge' not in [x[1] for x in gx if x[0] == 'C'] and '襯衫A' in [x[1] for x in gx],
                   f'隱藏居家服後類別 {[x[1] for x in gh if x[0] == "C"]}，資料庫仍有睡衣；阿哲 {[x[1] for x in gz if x[0] == "G"]}')
        except Exception as e: record('G03', '隱藏與切換', False, repr(e) + traceback.format_exc()[-500:]); await close_all(pg)

        # ================= G04 form hierarchy, no recognition, add / edit / delete =================
        try:
            await open_add(pg, FX('g01.jpg'))
            no_ai = await pg.locator('dialog.kdlg-form [data-act=aiid], dialog.kdlg-form .ai-sugg').count() == 0
            sub_before = await pg.locator('dialog.kdlg-form #g-sub').count()
            await pg.click('dialog.kdlg-form [data-act=cat][data-v=bottom]')
            opts = await pg.evaluate("() => [...document.querySelectorAll('dialog.kdlg-form #g-sub option')].map((o) => o.textContent)")
            await pg.select_option('dialog.kdlg-form #g-sub', 'jeans'); await pg.click('dialog.kdlg-form [data-act=cat][data-v=top]')
            sub_after = await pg.input_value('dialog.kdlg-form #g-sub')
            order = await pg.evaluate("""() => { const f = document.querySelector('dialog.kdlg-form'); const all = [...f.querySelectorAll('#g-cat, #g-sub-wrap, #g-pcolor, #g-scolor, #g-name, #g-est, details.more')];
              return all.map((e) => e.id || e.className); }""")
            in_adv = await pg.evaluate("() => !!document.querySelector('dialog.kdlg-form details.more #g-pcolor, dialog.kdlg-form details.more #g-scolor, dialog.kdlg-form details.more [data-act=pickopen]')")
            await pg.select_option('dialog.kdlg-form #g-sub', 'tshirt'); await pg.click('dialog.kdlg-form #g-pcolor [data-act=pcolor][data-name="淺藍"]')
            await pg.fill('dialog.kdlg-form #g-name', '表單測試T恤'); await save_form(pg)
            d = await dump(pg); g = [x for x in d['garments'] if x['name'] == '表單測試T恤']
            await pg.locator('#items .item').filter(has_text='表單測試T恤').click(); await pg.click('dialog.kdlg-detail [data-act=edit]'); await pg.wait_for_selector('dialog.kdlg-form[open]')
            await pg.fill('dialog.kdlg-form #g-name', '表單測試T恤（改）'); await save_form(pg)
            await pg.locator('#items .item').filter(has_text='表單測試T恤（改）').click(); await pg.click('dialog.kdlg-detail [data-act=del]'); await pg.click('dialog.kdlg-confirm [data-act=yes]'); await pg.wait_for_timeout(800)
            d2 = await dump(pg)
            record('G04', '新增衣物沒有智慧辨識；類別→子類別階層清楚（換類別清空子類別）；顏色在基本資料內；新增、編輯、刪除正常',
                   no_ai and sub_before == 0 and '牛仔褲' in opts and 'T 恤' not in opts and sub_after == '' and order.index('g-pcolor') < order.index('g-name') and not in_adv and len(g) == 1 and g[0]['subcategory'] == 'tshirt' and not any(x['name'].startswith('表單測試') for x in d2['garments']),
                   f'辨識元素不存在={no_ai}；選類別前子類別欄位 {sub_before}；換類別後子類別「{sub_after}」；欄位順序 {order}；顏色不在進階資料={not in_adv}')
        except Exception as e: record('G04', '表單', False, repr(e) + traceback.format_exc()[-500:]); await close_all(pg)

        # ================= G05 colours: swatch, custom name + HEX input =================
        try:
            await open_add(pg, FX('g02.jpg')); await pg.click('dialog.kdlg-form [data-act=cat][data-v=bottom]')
            await pg.click('dialog.kdlg-form #g-pcolor [data-act=customcolor]'); await pg.fill('#cc-pcolor .cc-name', '煙燻藍'); await pg.fill('#cc-pcolor .cc-hextext', '5a6e8c')
            await pg.click('#cc-pcolor [data-act=addcustom]'); await pg.wait_for_timeout(200)
            await pg.click('dialog.kdlg-form #g-scolor [data-act=scolor][data-name="白色"]')
            await pg.fill('dialog.kdlg-form #g-name', '自訂色長褲'); await save_form(pg)
            d = await dump(pg); g = [x for x in d['garments'] if x['name'] == '自訂色長褲'][0]
            record('G05', '常用色票、自訂顏色名稱與 HEX 色碼輸入正常，主要與次要顏色正確存入 IndexedDB', g['primaryColor'] == {'name': '煙燻藍', 'hex': '#5A6E8C', 'custom': True, 'multi': False} and g['secondaryColors'][0]['name'] == '白色',
                   f'主要 {g["primaryColor"]}；次要 {[c["name"] for c in g["secondaryColors"]]}')
        except Exception as e: record('G05', '顏色', False, repr(e) + traceback.format_exc()[-500:]); await close_all(pg)

        # ================= G06 eyedropper: rotation + crop + display size, touch =================
        try:
            c2 = await br.new_context(**ctx_opts(390, 844, touch=True)); p2 = await c2.new_page(); attach(p2, '[touch] ')
            await p2.goto(URL); await p2.wait_for_selector('#ob-name'); await new_profile(p2, '觸控', first=True)
            await open_add(p2, os.path.join(OUT, 'quad.png'))
            async def pick_at(fx, fy):
                cv = p2.locator('#g-picker .pick-canvas'); b = await cv.bounding_box()
                await cv.tap(position={'x': b['width'] * fx, 'y': b['height'] * fy}); await p2.wait_for_timeout(150)
                return await p2.input_value('#pick-hex') if await p2.locator('#pick-hex').count() else (await p2.inner_text('#pick-res'))
            await p2.click('[data-act=pickopen]'); await p2.wait_for_selector('#g-picker .pick-canvas')
            size = await p2.evaluate("() => { const c = document.querySelector('#g-picker .pick-canvas'); const r = c.getBoundingClientRect(); return [c.width, c.height, Math.round(r.width), Math.round(r.height)]; }")
            plain = [await pick_at(0.25, 0.25), await pick_at(0.75, 0.25), await pick_at(0.25, 0.75), await pick_at(0.75, 0.75)]
            await p2.click('[data-act=pickclose]')
            # rotate right 90°: top-left of the view is now the original bottom-left (blue)
            await p2.click('dialog.kdlg-form [data-act=rotr]'); await p2.wait_for_timeout(200)
            await p2.click('[data-act=pickopen]'); await p2.wait_for_selector('#g-picker .pick-canvas')
            rot = [await pick_at(0.25, 0.25), await pick_at(0.75, 0.25), await pick_at(0.25, 0.75), await pick_at(0.75, 0.75)]
            await p2.click('[data-act=pickclose]')
            # crop to the top half of the rotated view (blue | red), then pick left/right
            await p2.evaluate("() => { const host = document.querySelector('dialog.kdlg-form .crop-box'); }")
            await p2.click('dialog.kdlg-form [data-act=aspect][data-v="1:1"]'); await p2.wait_for_timeout(150)
            await p2.click('[data-act=pickopen]'); await p2.wait_for_selector('#g-picker .pick-canvas')
            sq = await p2.evaluate("() => { const c = document.querySelector('#g-picker .pick-canvas'); return c.width / c.height; }")
            crop_top = await pick_at(0.25, 0.15); crop_bottom = await pick_at(0.75, 0.85)
            await p2.click('[data-act=pickuse][data-v=primary]'); await p2.wait_for_timeout(200)
            near = await p2.inner_text('#pick-near')
            f = await form(p2)
            await p2.screenshot(path=os.path.join(SHOTS, 'p51_eyedropper_390.png'))
            def close(hx, rgb, tol=40):
                if not hx.startswith('#'): return False
                v = [int(hx[i:i + 2], 16) for i in (1, 3, 5)]; return all(abs(a - b) <= tol for a, b in zip(v, rgb))
            R, G, B, Y = (220, 30, 30), (30, 160, 60), (30, 60, 200), (240, 210, 40)
            ok_plain = all(close(h_, c_) for h_, c_ in zip(plain, [R, G, B, Y]))
            ok_rot = all(close(h_, c_) for h_, c_ in zip(rot, [B, R, Y, G]))
            ok_crop = abs(sq - 1) < 0.02 and close(crop_top, B) and close(crop_bottom, G)
            record('G06', '吸管取色（Chromium 觸控模擬，點按）：顯示尺寸與解析度不同、旋轉 90° 與 1:1 裁切後座標都正確；顯示 HEX 與最接近的中文名稱',
                   ok_plain and ok_rot and ok_crop and size[0] != size[2] and f['color'] and '最接近' in near,
                   f'畫布 {size[0]}×{size[1]} px，顯示 {size[2]}×{size[3]}；原圖 {plain}；右轉後 {rot}；1:1 上／下 {crop_top}/{crop_bottom}；套用後主要顏色「{f["color"]}」；{near[:30]}')
            await close_all(p2)
            # transparent area
            await open_add(p2, os.path.join(OUT, 'quad_alpha.png'))
            await p2.click('[data-act=pickopen]'); await p2.wait_for_selector('#g-picker .pick-canvas')
            t_right = await pick_at(0.75, 0.25); t_left = await pick_at(0.25, 0.25)
            record('G07', '吸管不取透明區域：點透明處提示改點衣物，點衣物處正常取色', '透明背景' in t_right and close(t_left, R), f'透明處「{t_right[:30]}」；衣物處 {t_left}')
            await c2.close()
        except Exception as e: record('G06', '吸管', False, repr(e) + traceback.format_exc()[-500:])

        # ================= G08 style estimate =================
        try:
            await switch_to(pg, '小雅')
            await open_add(pg, FX('g03.jpg'))
            est0 = (await form(pg))['est']
            await pg.click('dialog.kdlg-form [data-act=cat][data-v=top]'); await pg.click('dialog.kdlg-form #g-pcolor [data-act=pcolor][data-name="黑色"]')
            est_pending = (await form(pg))['est']
            await pg.select_option('dialog.kdlg-form #g-sub', 'shirt')
            if not await pg.locator('dialog.kdlg-form details.more').get_attribute('open'): await pg.click('dialog.kdlg-form details.more summary')
            await pg.fill('dialog.kdlg-form #g-material', '棉'); await pg.click('dialog.kdlg-form [data-act=single][data-k=fit][data-v=寬鬆]'); await pg.click('dialog.kdlg-form [data-act=single][data-k=pattern][data-v=素色]')
            est_full = (await form(pg))['est']
            n_fit = await pg.locator('dialog.kdlg-form #g-est .est-row').count()
            await pg.locator('dialog.kdlg-form #g-est [data-act=estreject]').first.click(); await pg.wait_for_timeout(150)
            rejected_label = await pg.locator('dialog.kdlg-form #g-est .est-row.off strong').first.inner_text()
            tags_hidden = not await pg.locator('dialog.kdlg-form #g-styles').is_visible()
            await pg.screenshot(path=os.path.join(SHOTS, 'p51_style_estimate.png'))
            await pg.fill('dialog.kdlg-form #g-name', '推估襯衫'); await save_form(pg)
            d = await dump(pg); g = [x for x in d['garments'] if x['name'] == '推估襯衫'][0]
            await pg.locator('#items .item').filter(has_text='推估襯衫').click(); det = await pg.inner_text('dialog.kdlg-detail'); await close_all(pg)
            record('G08', '新增時不需選風格：資料不足顯示「待確認」與缺少項目；資料足夠時推估多種風格並說明理由；可選擇標示不適合（另存，不影響評分）',
                   '選擇類別與主要顏色後' in est0 and '待確認' in est_pending and '子類別' in est_pending and n_fit >= 2 and '符合' in est_full and '規則推算，不是照片辨識' in est_full and tags_hidden
                   and g['styleTags'] == [] and len(g['styleRejected']) == 1 and '適合的風格（自動推估）' in det,
                   f'資料不足「{est_pending[:60]}」；完整後 {n_fit} 種風格「{est_full[:80]}」；標示不適合：{rejected_label} → styleRejected={g["styleRejected"]}；手動標籤預設收合={tags_hidden}')
        except Exception as e: record('G08', '風格推估', False, repr(e) + traceback.format_exc()[-500:]); await close_all(pg)

        # ================= G09 estimate == engine affinity; engine results unchanged vs Phase 5 v0.2 =================
        try:
            await open_settings(pg); await pg.click('dialog.kdlg-settings [data-act=demo]')
            await pg.wait_for_selector('#modebadge:not([hidden])', state='attached', timeout=30000); await pg.wait_for_timeout(800)
            CMP = """async () => { const s = await import('./js/state.js'); const db = await import('./js/db.js'); const eng = await import('./js/engine/engine.js'); const rules = await import('./js/engine/rules.js');
              const pid = s.S.profile.id; const [garments, capsules, profile] = await Promise.all([db.listGarments(pid), db.listCapsules(pid), db.getProfile(pid)]);
              const a = eng.analyze({ garments, capsules, hiddenCategories: profile.settings.hiddenCategories, options: { profileId: pid } });
              let est = null; try { est = await import('./js/styleestimate.js'); } catch (_) {}
              let same = null; let multi = 0; let estPending = 0; let tagsKept = garments.filter((g) => g.styleTags.length).length;
              if (est) { same = true; for (const g of garments) { const e = est.estimateStyles(g); const p = eng.prepareGarment({ ...g, styleTags: [] });
                e.styles.forEach((x, i) => { if (x.score !== Math.round(p._aff[i].score * 100)) same = false; }); if (e.suitable.length > 1) multi++; if (e.status === 'pending') estPending++; } }
              const byName = Object.fromEntries(garments.map((g) => [g.name, g.styleTags]));
              return { valid: a.counts.valid, pending: a.counts.pending, theoretical: a.counts.theoretical, styles: Object.entries(a.byStyle).map(([k, v]) => [k, v.valid, v.pending]), garments: garments.length, same, multi, estPending, tagsKept, byName, version: rules.RULE_VERSION }; }"""
            new = await pg.evaluate(CMP)
            # same demo wardrobe in the untouched Phase 5 v0.2 release
            port = A.port + 31
            srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(port), '--bind', '127.0.0.1'], cwd=A.base, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1)
            c3 = await br.new_context(**ctx_opts()); p3 = await c3.new_page()
            await p3.goto(f'http://127.0.0.1:{port}/'); await p3.wait_for_selector('#ob-name'); await new_profile(p3, '比較', first=True)
            await open_settings(p3); await p3.click('dialog.kdlg-settings [data-act=demo]'); await p3.wait_for_selector('#modebadge:not([hidden])', state='attached', timeout=30000); await p3.wait_for_timeout(800)
            old = await p3.evaluate(CMP); await c3.close(); srv.terminate()
            record('G09', '風格推估與 Phase 4 單品風格分數完全一致；測試衣櫥的有效穿搭與各風格結果和 Phase 5 v0.2 相同；舊風格標籤保留',
                   new['same'] is True and new['valid'] == old['valid'] and new['pending'] == old['pending'] and new['theoretical'] == old['theoretical'] and new['styles'] == old['styles'] and new['byName'] == old['byName'] and new['version'] == old['version'] and new['multi'] > 0,
                   f'一致={new["same"]}；待確認 {old["pending"]}/{new["pending"]}；理論 {old["theoretical"]}/{new["theoretical"]}；標籤一致={new["byName"] == old["byName"]}；舊各風格 {old["styles"]}；有效穿搭 v0.2={old["valid"]} / 5.1={new["valid"]}；各風格 {new["styles"]}；{new["garments"]} 件中 {new["multi"]} 件可適合多種風格、{new["estPending"]} 件風格待確認；有標籤的 {new["tagsKept"]} 件標籤不變')
        except Exception as e: record('G09', '引擎一致', False, repr(e) + traceback.format_exc()[-500:])

        # ================= G10 background removal is optional; original kept; re-edit; restore =================
        try:
            await switch_to(pg, '小雅')
            await open_add(pg, AI('p18_pants.jpg')); await pg.wait_for_timeout(500)
            auto = await pg.locator('dialog.kdlg-bgcompare[open], dialog.kdlg-aidl[open], dialog.kdlg-aibusy[open]').count()
            label = await pg.inner_text('dialog.kdlg-form [data-act=aibg]')
            await pg.click('dialog.kdlg-form [data-act=cat][data-v=bottom]'); await pg.click('dialog.kdlg-form #g-pcolor [data-act=pcolor][data-name="海軍藍"]')
            await pg.click('dialog.kdlg-form [data-act=aspect][data-v="3:4"]')
            await pg.fill('dialog.kdlg-form #g-name', '原圖長褲'); await save_form(pg)
            d1 = await dump(pg); g1 = [x for x in d1['garments'] if x['name'] == '原圖長褲'][0]; am = {a['id']: a for a in d1['assets']}
            orig1 = am.get(g1['originalAssetId'])
            # edit → optional background removal from the kept original
            await pg.locator('#items .item').filter(has_text='原圖長褲').click(); await pg.click('dialog.kdlg-detail [data-act=edit]'); await pg.wait_for_selector('dialog.kdlg-form[open]')
            await pg.click('dialog.kdlg-form [data-act=photobg]'); await consent(pg); await pg.wait_for_selector('dialog.kdlg-bgcompare[open]', timeout=90000)
            crop_kept = await pg.evaluate("() => { const b = document.querySelector('dialog.kdlg-form .crop-box'); return b ? [b.style.width, b.style.height] : null; }")
            await pg.click('dialog.kdlg-bgcompare [data-act=ok]'); await pg.wait_for_timeout(400); await save_form(pg)
            d2 = await dump(pg); g2 = [x for x in d2['garments'] if x['id'] == g1['id']][0]; am2 = {a['id']: a for a in d2['assets']}
            cut = am2.get(g2['cutoutAssetId']); main2 = am2.get(g2['imageAssetId'])
            old_main_gone = g1['imageAssetId'] not in am2 and g1['thumbAssetId'] not in am2
            await pg.locator('#items .item').filter(has_text='原圖長褲').click(); det = await pg.inner_text('dialog.kdlg-detail')
            await pg.click('dialog.kdlg-detail [data-act=edit]'); await pg.wait_for_selector('dialog.kdlg-form[open]')
            reedit = await pg.inner_text('dialog.kdlg-form #g-img')
            await pg.click('dialog.kdlg-form [data-act=photorestore]'); await pg.wait_for_selector('dialog.kdlg-form .crop-box', timeout=15000); await save_form(pg)
            d3 = await dump(pg); g3 = [x for x in d3['garments'] if x['id'] == g1['id']][0]; am3 = {a['id']: a for a in d3['assets']}
            await pg.screenshot(path=os.path.join(SHOTS, 'p51_after_restore.png'))
            record('G10', '上傳不會自動去背；未去背也保留原圖；日後可從編輯頁去背（沿用裁切）、接受後透明圖與原圖並存、可還原原圖',
                   auto == 0 and '選用' in label and orig1 and orig1['kind'] == 'garment-original' and g1['cutoutAssetId'] is None and g1['imageEdit']['bgRemoved'] is False
                   and g2['originalAssetId'] == g1['originalAssetId'] and cut and cut['kind'] == 'garment-cutout' and main2['mime'] in ('image/webp', 'image/png') and g2['imageEdit']['bgRemoved'] and old_main_gone
                   and '顯示去背版本 · 原圖已保留' in det and '還原原圖' in reedit and g3['cutoutAssetId'] is None and g3['originalAssetId'] == g1['originalAssetId'] and g2['cutoutAssetId'] not in am3 and am3[g3['imageAssetId']]['mime'] == 'image/jpeg',
                   f'自動執行 {auto}；按鈕「{label}」；原圖 {orig1 and orig1["kind"]}；去背後 cutout={cut and cut["kind"]}、顯示圖 {main2 and main2["mime"]}、裁切沿用 {crop_kept}；還原後 cutout={g3["cutoutAssetId"]}、原圖不變={g3["originalAssetId"] == g1["originalAssetId"]}、舊去背圖已回收={g2["cutoutAssetId"] not in am3}')
        except Exception as e: record('G10', '去背流程', False, repr(e) + traceback.format_exc()[-500:]); await close_all(pg)
        try:  # garment saved before Phase 5.1 (no original kept): editing makes its current image the original
            await switch_to(pg, '測試衣櫥'); d0 = await dump(pg)
            legacy = [x for x in d0['garments'] if x['profileId'] == [p_ for p_ in d0['profiles'] if p_['name'] == '測試衣櫥'][0]['id'] and not x.get('originalAssetId')][0]
            await pg.evaluate("(id) => import('./js/state.js').then((s) => s.registry.fns && 0)", legacy['id'])
            await goto_page(pg, 'wardrobe'); await pg.locator(f'#items .item[data-id="{legacy["id"]}"]').click(); await pg.click('dialog.kdlg-detail [data-act=edit]'); await pg.wait_for_selector('dialog.kdlg-form[open]')
            await pg.click('dialog.kdlg-form [data-act=photoedit]'); await pg.wait_for_selector('dialog.kdlg-form .crop-box'); await pg.click('dialog.kdlg-form [data-act=rotr]'); await save_form(pg)
            d1 = await dump(pg); g = [x for x in d1['garments'] if x['id'] == legacy['id']][0]; am = {a['id']: a for a in d1['assets']}
            record('G11', '舊衣物（沒有保存原圖）編輯照片時，原本的圖片改存為原圖而不是被覆蓋；風格標籤保留', g['originalAssetId'] == legacy['imageAssetId'] and legacy['imageAssetId'] in am and g['imageAssetId'] != legacy['imageAssetId'] and g['styleTags'] == legacy['styleTags'],
                   f'原圖＝舊顯示圖 {g["originalAssetId"] == legacy["imageAssetId"]}（{am[legacy["imageAssetId"]]["kind"]}）；標籤 {g["styleTags"]}')
        except Exception as e: record('G11', '舊衣物照片', False, repr(e) + traceback.format_exc()[-500:]); await close_all(pg)

        # ================= G12 Taiwan cities + foreign search in Traditional Chinese [MOCK] =================
        try:
            await switch_to(pg, '小雅'); await goto_page(pg, 'home'); GEO['hits'].clear()
            await pg.click('[data-a=wxcity]'); await pg.wait_for_selector('dialog.kdlg-city')
            chips = await pg.evaluate("() => [...document.querySelectorAll('dialog.kdlg-city [data-act=twpick]')].map((b) => b.textContent)")
            await pg.screenshot(path=os.path.join(SHOTS, 'p51_city_picker.png'))
            await pg.fill('#wx-q', '台中'); await pg.click('dialog.kdlg-city [data-act=find]'); await pg.wait_for_timeout(300)
            local = await pg.inner_text('#wx-res'); hits_local = len(GEO['hits'])
            found = {}
            for q in ['Tokyo', 'Sydney', 'New York', 'Taipei']:
                await pg.fill('#wx-q', q); await pg.click('dialog.kdlg-city [data-act=find]'); await pg.wait_for_timeout(400); found[q] = (await pg.inner_text('#wx-res')).replace('\n', ' ')
            sc = await pg.evaluate(SIMPLIFIED, ' '.join(found.values()))
            await pg.click('dialog.kdlg-city [data-act=twpick][data-i="3"]'); await pg.wait_for_timeout(800)
            d = await dump(pg); loc = [x for x in d['profiles'] if x['name'] == '小雅'][0]['settings']['weather']['location']
            card = await pg.inner_text('.wxcard')
            # a location saved by an earlier version with a Simplified name is shown in Traditional
            await pg.evaluate("""async () => { const s = await import('./js/state.js'); const db = await import('./js/db.js'); const p = s.S.profile;
              await db.saveProfile({ ...p, settings: { ...p.settings, weather: { location: { ...p.settings.weather.location, name: '东京都' } } } }); location.reload(); }""")
            await pg.wait_for_selector('.wxcard', timeout=15000); await pg.wait_for_timeout(800); card2 = await pg.inner_text('.wxcard')
            record('G12', '[MOCK] 天氣城市：內建臺灣 22 縣市（不需搜尋）；國外城市搜尋結果與舊資料皆轉為臺灣繁體中文與慣用譯名',
                   len(chips) == 22 and chips[0] == '臺北市' and '臺中市' in local and hits_local == 0 and '東京都' in found['Tokyo'] and '雪梨' in found['Sydney'] and '澳洲' in found['Sydney'] and '紐約' in found['New York'] and '美國' in found['New York']
                   and '臺北市' in found['Taipei'] and not sc and loc['name'] == '臺中市' and loc['source'] == 'builtin' and '臺中市' in card and '東京都' in card2,
                   f'縣市按鈕 {len(chips)} 個；「台中」本機結果、請求 {hits_local} 次；搜尋結果 {found}；簡體字 {sc}；舊資料顯示「{card2[:30]}」')
        except Exception as e: record('G12', '城市', False, repr(e) + traceback.format_exc()[-500:]); await close_all(pg)

        # ================= G13 rendered pages and dialogs contain no Simplified Chinese =================
        try:
            texts = {}
            for page in ['home', 'wardrobe', 'styling', 'analysis', 'archive']:
                await goto_page(pg, page); await pg.wait_for_timeout(600); texts[page] = await pg.inner_text('#main')
            await goto_page(pg, 'styling')
            for tab in ['manual', 'auto', 'inspo']:
                if await pg.locator(f'[data-a=styletab][data-v={tab}]').count(): await pg.click(f'[data-a=styletab][data-v={tab}]'); await pg.wait_for_timeout(500); texts['styling-' + tab] = await pg.inner_text('#main')
            await goto_page(pg, 'analysis')
            for b in await pg.locator('#main [data-a=atab], #main .tabs button').all():
                try: await b.click(timeout=1500); await pg.wait_for_timeout(500); texts['analysis-' + (await b.inner_text())] = await pg.inner_text('#main')
                except Exception: pass
            await open_settings(pg); texts['settings'] = await pg.inner_text('dialog.kdlg-settings'); await close_all(pg)
            await open_add(pg); texts['form'] = await pg.inner_text('dialog.kdlg-form'); await pg.click('dialog.kdlg-form [data-act=urlimp]'); texts['urlimport'] = await pg.inner_text('dialog.kdlg-urlimp'); await close_all(pg)
            await goto_page(pg, 'wardrobe'); await pg.click('[data-a=filters]'); texts['filters'] = await pg.inner_text('dialog.kdlg[open]'); await close_all(pg)
            await pg.locator('#items .item').first.click(); texts['detail'] = await pg.inner_text('dialog.kdlg-detail'); await close_all(pg)
            await goto_page(pg, 'home'); await pg.click('[data-a=wxmanual]'); texts['manualwx'] = await pg.inner_text('dialog.kdlg[open]'); await close_all(pg)
            bad = {k: await pg.evaluate(SIMPLIFIED, v) for k, v in texts.items()}
            bad = {k: v for k, v in bad.items() if v}
            total = sum(len(v) for v in texts.values())
            record('G13', '五大頁面、穿搭／分析分頁與主要對話視窗（設定、新增衣物、網址匯入、篩選、衣物詳細、手動天氣）的畫面文字沒有簡體字', not bad, f'檢查 {len(texts)} 個畫面、{total} 字；含簡體字的畫面 {bad}')
        except Exception as e: record('G13', '畫面文字', False, repr(e) + traceback.format_exc()[-500:]); await close_all(pg)

        # ================= G14 backup v5 round trip; older backups =================
        try:
            await switch_to(pg, '小雅')
            # give one garment a background-removed version again so the backup carries original + cut-out
            await goto_page(pg, 'wardrobe'); await pg.locator('#items .item').filter(has_text='原圖長褲').click(); await pg.click('dialog.kdlg-detail [data-act=edit]'); await pg.wait_for_selector('dialog.kdlg-form[open]')
            await pg.click('dialog.kdlg-form [data-act=photobg]'); await consent(pg); await pg.wait_for_selector('dialog.kdlg-bgcompare[open]', timeout=90000)
            await pg.click('dialog.kdlg-bgcompare [data-act=ok]'); await pg.wait_for_timeout(300); await save_form(pg)
            bk = os.path.join(OUT, 'p51_backup_all.zip'); await export_all(pg, bk)
            z = zipfile.ZipFile(bk); man = json.loads(z.read('manifest.json')); data = json.loads(z.read([n for n in z.namelist() if n.endswith('data.json')][0]))
            kinds = sorted({a['kind'] for a in data['assets']})
            src = [g for g in data['garments'] if g['name'] in ('原圖長褲', '自訂色長褲', '推估襯衫')]
            c4 = await br.new_context(**ctx_opts()); p4 = await c4.new_page(); attach(p4, '[restore] ')
            await p4.goto(URL); await p4.wait_for_selector('#ob-name'); await new_profile(p4, '還原', first=True)
            t1 = await import_zip(p4, bk, 'merge'); t2 = await import_zip(p4, bk, 'new')
            d = await dump(p4); am = {a['id']: a for a in d['assets']}
            ok = True; detail = []
            for name in ('原圖長褲', '自訂色長褲', '推估襯衫'):
                copies = [g for g in d['garments'] if g['name'] == name]; s0 = [g for g in src if g['name'] == name][0]
                for g in copies:
                    o = am.get(g['originalAssetId']) if g.get('originalAssetId') else None
                    c_ = am.get(g['cutoutAssetId']) if g.get('cutoutAssetId') else None
                    ok &= (not s0.get('originalAssetId')) or (o is not None and o['kind'] == 'garment-original' and o['dataBytes'] > 0 and o['profileId'] == g['profileId'])
                    ok &= (not s0.get('cutoutAssetId')) or (c_ is not None and c_['kind'] == 'garment-cutout' and c_['dataBytes'] > 0 and c_['profileId'] == g['profileId'] and c_['mime'] in ('image/webp', 'image/png'))
                    chk = g['primaryColor'] == s0['primaryColor'] and g['styleRejected'] == s0['styleRejected'] and g['imageEdit'] == s0['imageEdit']
                    if not chk: detail.append(f'不一致 {name}: {g["primaryColor"]}/{s0["primaryColor"]} {g["styleRejected"]}/{s0["styleRejected"]} {g["imageEdit"]}/{s0["imageEdit"]}')
                    if s0.get('originalAssetId') and not o: detail.append(f'原圖遺失 {name}')
                    if s0.get('cutoutAssetId') and not c_: detail.append(f'去背圖遺失 {name}')
                    ok &= chk
                detail.append(f'{name}×{len(copies)}')
                ok &= len(copies) == 2
            old_res = []
            for zf in sorted(os.listdir(COMPAT)):
                t = await import_zip(p4, os.path.join(COMPAT, zf), 'merge'); old_res.append((zf, not t.startswith('ERROR')))
            await c4.close()
            record('G14', '備份格式 v5：原圖、去背圖、自訂顏色、風格修正都完整備份與還原（合併與另存新衣櫥）；v1–v4 舊備份仍可匯入',
                   man['formatVersion'] == 5 and 'garment-original' in kinds and 'garment-cutout' in kinds and ok and all(x for _, x in old_res),
                   f'formatVersion={man["formatVersion"]}；圖片類型 {kinds}；{detail}；舊備份 {old_res}')
        except Exception as e: record('G14', '備份', False, repr(e) + traceback.format_exc()[-500:])

        # ================= G15 layout =================
        try:
            res = []
            for w, h in ((360, 760), (390, 844), (1280, 900)):
                await pg.set_viewport_size({'width': w, 'height': h})
                await goto_page(pg, 'wardrobe'); await pg.wait_for_timeout(400); o1 = await overflow(pg)
                if w != 1280: await pg.screenshot(path=os.path.join(SHOTS, f'p51_wardrobe_grouped_{w}.png'), full_page=True)
                await open_add(pg, FX('g04.jpg')); await pg.click('dialog.kdlg-form [data-act=cat][data-v=top]'); await pg.click('dialog.kdlg-form #g-pcolor [data-act=pcolor][data-name="白色"]')
                await pg.click('[data-act=pickopen]'); await pg.wait_for_selector('#g-picker .pick-canvas'); cv = pg.locator('#g-picker .pick-canvas'); b = await cv.bounding_box()
                await cv.click(position={'x': b['width'] / 2, 'y': b['height'] / 2}); o2 = await overflow(pg)
                over_dialog = await pg.evaluate("() => { const d = document.querySelector('dialog.kdlg-form'); return d.scrollWidth - d.clientWidth; }")
                await pg.locator('#g-pcolor').scroll_into_view_if_needed(); await pg.screenshot(path=os.path.join(SHOTS, f'p51_form_color_{w}.png'))
                await pg.locator('#g-est').scroll_into_view_if_needed(); await pg.screenshot(path=os.path.join(SHOTS, f'p51_form_style_{w}.png'))
                await close_all(pg)
                await goto_page(pg, 'home'); await pg.click('[data-a=wxcity]'); o3 = await overflow(pg); await close_all(pg)
                res.append((w, o1, o2, over_dialog, o3))
            await pg.set_viewport_size({'width': 1280, 'height': 900})
            record('G15', '360／390／1280：分組衣櫥、顏色吸管、風格推估、城市選擇無水平溢出', all(max(r[1:]) <= 1 for r in res), f'{res}')
        except Exception as e: record('G15', '版面', False, repr(e) + traceback.format_exc()[-500:]); await close_all(pg)
        await ctx.close()

        # ================= G16 local upgrade Phase 5 v0.2 → 5.1 (IndexedDB untouched, model cache kept) =================
        try:
            upg = '/tmp/kasane-upgrade-p51'; shutil.rmtree(upg, ignore_errors=True); shutil.copytree(A.base, upg)
            port = A.port + 32
            srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(port), '--bind', '127.0.0.1'], cwd=upg, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1)
            c5 = await br.new_context(**ctx_opts(390, 844)); p5 = await c5.new_page(); attach(p5, '[upgrade] ')
            await p5.goto(f'http://127.0.0.1:{port}/'); await p5.wait_for_selector('#ob-name'); await p5.wait_for_function('() => !!navigator.serviceWorker.controller', timeout=15000)
            await new_profile(p5, '舊版', first=True)
            await open_settings(p5); await p5.click('dialog.kdlg-settings [data-act=demo]'); await p5.wait_for_selector('#modebadge:not([hidden])', state='attached', timeout=30000)
            r = await import_zip(p5, os.path.join(COMPAT, 'p5v0.2_backup_all.zip'), 'merge')
            await p5.evaluate("async () => { const s = await import('./js/ai/store.js'); await s.downloadAssets(['runtime', 'segment']); }")
            DUMP = """async () => { const db = await new Promise((r) => { const q = indexedDB.open('kasane-wardrobe'); q.onsuccess = () => r(q.result); });
              const get = (st) => new Promise((r) => { const t = db.transaction(st).objectStore(st).getAll(); t.onsuccess = () => r(t.result.map((x) => { const { data, ...rest } = x; return rest; })); });
              const o = { v: db.version }; for (const st of ['profiles', 'garments', 'assets', 'capsules', 'outfits', 'wearLogs', 'wishlist', 'styleRules']) o[st] = (await get(st)).sort((a, b) => a.id < b.id ? -1 : 1); db.close();
              const ai = (await caches.has('kasane-ai-models-v1')) ? (await (await caches.open('kasane-ai-models-v1')).keys()).map((r) => new URL(r.url).pathname).sort() : [];
              return { db: o, ai }; }"""
            before = await p5.evaluate(DUMP)
            for item in os.listdir(A.project):
                if item in ('tests', 'docs'): continue
                s_ = os.path.join(A.project, item); d_ = os.path.join(upg, item)
                if os.path.isdir(s_): shutil.rmtree(d_, ignore_errors=True); shutil.copytree(s_, d_)
                else: shutil.copy2(s_, d_)
            await p5.evaluate('async () => { const r = await navigator.serviceWorker.getRegistration(); await r.update(); }')
            await p5.wait_for_selector('#banner:not([hidden])', timeout=20000)
            async with p5.expect_navigation(timeout=20000): await p5.click('#banner button')
            await p5.wait_for_selector('#main .intro', timeout=15000); await p5.wait_for_timeout(800)
            after = await p5.evaluate(DUMP); foot = await p5.inner_text('.footer')
            await goto_page(p5, 'wardrobe'); g = await grid(p5)
            await p5.locator('#items .item').first.click(); det = await p5.inner_text('dialog.kdlg-detail'); await close_all(p5)
            await c5.close(); srv.terminate()
            same = json.dumps(before['db'], sort_keys=True) == json.dumps(after['db'], sort_keys=True)
            record('G16', 'Phase 5 v0.2 → 5.1 本機升級：IndexedDB 逐筆一致（不需 migration）、AI 模型快取保留，舊衣物立即顯示分組與風格推估',
                   same and before['ai'] == after['ai'] and len(after['ai']) == 2 and 'PHASE 5.1' in foot and any(x[0] == 'S' for x in g) and '適合的風格（自動推估）' in det,
                   f'IndexedDB v{before["db"]["v"]}→v{after["db"]["v"]}，逐筆一致={same}（衣物 {len(after["db"]["garments"])}、圖片 {len(after["db"]["assets"])}）；模型快取 {after["ai"]}；「{foot}」')
        except Exception as e: record('G16', '升級', False, repr(e) + traceback.format_exc()[-500:])
        await br.close()

    summary = {'total': len(results), 'passed': sum(r['pass'] for r in results), 'console_errors': console_errors[:30], 'results': results,
               'env': 'Chromium (Google Chrome headless) via Playwright on Linux; touch = Chromium touch emulation with an iPhone user agent (not real iPhone Safari); city search mocked.'}
    json.dump(summary, open(os.path.join(OUT, 'results_p51.json'), 'w'), ensure_ascii=False, indent=2)
    print(f"\n{summary['passed']}/{summary['total']} passed; console errors: {len(console_errors)}")
    for c in console_errors[:12]: print('  console:', c)

asyncio.run(run())
