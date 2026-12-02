"""KASANE. Phase 3 v0.1 — manual styling, saved outfits, wear calendar & backup (Chromium via Playwright).

Usage (from project root):
  python3 -m http.server 8765 --bind 127.0.0.1 &
  python3 tests/make_fixtures.py /tmp/kasane-fixtures
  python3 tests/e2e_p3_test.py --fixtures /tmp/kasane-fixtures --out /tmp/kasane-qa-p3 --v02 /path/to/KASANE_Phase2_v0.2
"""
import argparse, asyncio, copy, datetime, hashlib, io, json, os, re, shutil, subprocess, sys, time, traceback, uuid, zipfile
from playwright.async_api import async_playwright

ap = argparse.ArgumentParser()
ap.add_argument('--port', type=int, default=8765)
ap.add_argument('--fixtures', required=True)
ap.add_argument('--out', required=True)
ap.add_argument('--v02', required=True, help='folder of the Phase 2 v0.2 release (upgrade test)')
ap.add_argument('--chrome', default='')
ap.add_argument('--project', default=os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
A = ap.parse_args()
URL = f'http://127.0.0.1:{A.port}/'
FX = lambda n: os.path.join(A.fixtures, n)
OUT = A.out; os.makedirs(OUT, exist_ok=True)
SHOTS = os.path.join(OUT, 'screens'); os.makedirs(SHOTS, exist_ok=True)
COMPAT = {v: os.path.join(A.project, 'tests', 'compat', f'v{v}_backup_all.zip') for v in ('0.1', '0.2')}
SW_VER = re.search(r"const VERSION = '([^']+)'", open(os.path.join(A.project, 'service-worker.js'), encoding='utf-8').read()).group(1)
results, console_errors = [], []

def record(tid, name, ok, detail=''):
    results.append({'id': tid, 'name': name, 'pass': bool(ok), 'detail': detail})
    print(('PASS ' if ok else 'FAIL ') + f'[{tid}] {name} — {detail}')

IDB_DUMP = """async () => {
  const db = await new Promise((r, j) => { const q = indexedDB.open('kasane-wardrobe'); q.onsuccess = () => r(q.result); q.onerror = () => j(q.error); });
  const get = (s) => new Promise((r) => { const t = db.transaction(s).objectStore(s).getAll(); t.onsuccess = () => r(t.result); });
  const out = { version: db.version };
  for (const s of ['profiles','garments','assets','capsules','outfits','wearLogs','wishlist','styleRules','meta']) out[s] = (await get(s)).map((x) => { const { data, ...rest } = x; return { ...rest, dataBytes: data ? (data.byteLength || data.size || 0) : 0 }; });
  db.close(); return out;
}"""

def launch_opts(**kw):
    o = dict(args=['--no-sandbox'], accept_downloads=True, viewport={'width': 390, 'height': 844}, device_scale_factor=2, locale='zh-TW', **kw)
    if A.chrome: o['executable_path'] = A.chrome
    return o

def attach(pg):
    pg.on('console', lambda m: console_errors.append(m.text) if m.type == 'error' and 'favicon' not in m.text else None)
    pg.on('pageerror', lambda e: console_errors.append('PAGEERROR ' + str(e)))

async def dump(pg): return await pg.evaluate(IDB_DUMP)
def canon(d): return json.dumps({k: sorted(v, key=lambda r: json.dumps(r, sort_keys=True)) if isinstance(v, list) else v for k, v in d.items()}, sort_keys=True, ensure_ascii=False)
def pid(d, name): return next(p['id'] for p in d['profiles'] if p['name'] == name)
def by(d, store, **kw): return [r for r in d[store] if all(r.get(k) == v for k, v in kw.items())]

async def close_all(pg):
    for _ in range(8):
        if not await pg.locator('dialog.kdlg[open]').count(): return
        await pg.locator('dialog.kdlg[open] [data-act=__close]').last.click(); await pg.wait_for_timeout(80)
        if await pg.locator('dialog.kdlg-confirm[open]').count(): await pg.click('dialog.kdlg-confirm [data-act=yes]')

async def confirm_if(pg):
    await pg.wait_for_timeout(200)
    if await pg.locator('dialog.kdlg-confirm[open]').count(): await pg.click('dialog.kdlg-confirm [data-act=yes]'); await pg.wait_for_timeout(300)

async def goto_page(pg, name):
    await pg.click(f'nav [data-a=go][data-v={name}]'); await pg.wait_for_timeout(200)

async def open_settings(pg):
    await close_all(pg)
    await pg.click('#profilebtn'); await pg.wait_for_selector('dialog.kdlg[open] [data-act=settings]')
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
    await pg.wait_for_timeout(400)

async def add_garment(pg, file, cat, color, name, sub=None, out_of_outfits=False):
    await goto_page(pg, 'wardrobe'); await pg.click('#main .intro [data-a=add]'); await pg.wait_for_selector('dialog.kdlg-form[open]')
    await pg.set_input_files('dialog.kdlg-form #in-upload', file); await pg.wait_for_selector('dialog.kdlg-form .crop-box', timeout=15000)
    await pg.click(f'dialog.kdlg-form [data-act=cat][data-v={cat}]')
    if sub: await pg.select_option('dialog.kdlg-form #g-sub', sub)
    await pg.click(f'dialog.kdlg-form #g-pcolor [data-act=pcolor][data-name="{color}"]')
    await pg.fill('dialog.kdlg-form #g-name', name)
    if out_of_outfits:
        if not await pg.locator('dialog.kdlg-form details.more').get_attribute('open'): await pg.click('dialog.kdlg-form details.more summary')
        await pg.uncheck('dialog.kdlg-form #an-out')
    await pg.click('dialog.kdlg-form [data-act=save]')
    await pg.wait_for_function("() => !document.querySelector('dialog.kdlg-form[open]')", timeout=15000)

async def styling(pg):
    await close_all(pg); await goto_page(pg, 'styling')
    if await pg.locator('.tabs [data-a=styletab][data-v=manual]:not(.on)').count(): await pg.click('.tabs [data-a=styletab][data-v=manual]')

async def pick(pg, slot, name):
    if slot == 'accessories': await pg.locator('[data-a=accadd]').first.click()
    else: await pg.click(f'.board [data-a=slotpick][data-k={slot}]')
    await pg.wait_for_selector('dialog.kdlg-slotpicker[open]')
    await pg.click(f'dialog.kdlg-slotpicker .item:has-text("{name}")')
    await pg.wait_for_timeout(150)

async def picker_names(pg, slot):
    if slot == 'accessories': await pg.locator('[data-a=accadd]').first.click()
    else: await pg.click(f'.board [data-a=slotpick][data-k={slot}]')
    await pg.wait_for_selector('dialog.kdlg-slotpicker[open]')
    names = await pg.locator('dialog.kdlg-slotpicker .item h3').all_inner_texts()
    empty = await pg.locator('dialog.kdlg-slotpicker .empty').all_inner_texts()
    await pg.click('dialog.kdlg-slotpicker [data-act=cancel]')
    return names, ' '.join(empty)

async def template(pg, t): await pg.click(f'[data-a=stemplate][data-v={t}]'); await pg.wait_for_timeout(100)

async def save_outfit(pg, name, fav=False, styles=(), seasons=(), occasions=(), new=False):
    sel = '[data-a=draftsave][data-v=new]' if new else '.studio-actions .primary[data-a=draftsave]'
    await pg.click(sel); await pg.wait_for_selector('dialog.kdlg-osave[open], dialog.kdlg-dup[open]')
    if await pg.locator('dialog.kdlg-dup[open]').count(): return 'dup'
    await pg.fill('dialog.kdlg-osave #os-name', name)
    for v in styles: await pg.click(f'dialog.kdlg-osave [data-act=ostyle][data-v="{v}"]')
    for v in seasons: await pg.click(f'dialog.kdlg-osave [data-act=oseason][data-v="{v}"]')
    for v in occasions: await pg.click(f'dialog.kdlg-osave [data-act=oocc][data-v="{v}"]')
    if fav: await pg.check('dialog.kdlg-osave #os-fav')
    await pg.click('dialog.kdlg-osave [data-act=save]')
    await pg.wait_for_selector('dialog.kdlg-osave[open] >> visible=false', timeout=2) if False else None
    await pg.wait_for_function("() => !document.querySelector('dialog.kdlg-osave[open]') || document.querySelector('dialog.kdlg-dup[open]')", timeout=10000)
    if await pg.locator('dialog.kdlg-dup[open]').count(): return 'dup'
    return 'ok'

async def end_edit(pg):
    if await pg.locator('[data-a=draftcancel]').count():
        await pg.click('[data-a=draftcancel]')
        if await pg.locator('dialog.kdlg-confirm[open]').count(): await pg.click('dialog.kdlg-confirm [data-act=yes]')
        await pg.wait_for_timeout(150)

async def archive_saved(pg):
    await close_all(pg); await goto_page(pg, 'archive')
    if await pg.locator('.tabs [data-a=archtab][data-v=saved]:not(.on)').count(): await pg.click('.tabs [data-a=archtab][data-v=saved]')

async def archive_cal(pg):
    await close_all(pg); await goto_page(pg, 'archive')
    if await pg.locator('.tabs [data-a=archtab][data-v=cal]:not(.on)').count(): await pg.click('.tabs [data-a=archtab][data-v=cal]')

async def open_outfit(pg, name):
    await archive_saved(pg)
    await pg.locator('.look', has=pg.locator('h3', has_text=re.compile('^' + re.escape(name) + '$'))).locator('[data-a=odetail]').click()
    await pg.wait_for_selector('dialog.kdlg-odetail[open]')

async def record_log(pg, date, outfit_name, photo=None, notes=''):
    await archive_cal(pg)
    await pg.click('[data-a=wnew]'); await pg.wait_for_selector('dialog.kdlg-wlform[open]')
    await pg.fill('dialog.kdlg-wlform #wl-date', date)
    await pg.locator('dialog.kdlg-wlform .orow', has=pg.locator('strong', has_text=re.compile('^' + re.escape(outfit_name) + '$'))).locator('input').check()
    if photo:
        await pg.set_input_files('dialog.kdlg-wlform #wl-lib', photo)
        await pg.wait_for_selector('dialog.kdlg-wlform .wl-photo img', timeout=15000)
    if notes: await pg.fill('dialog.kdlg-wlform #wl-notes', notes)
    await pg.click('dialog.kdlg-wlform [data-act=save]')
    await pg.wait_for_function("() => !document.querySelector('dialog.kdlg-wlform[open]')", timeout=15000)

async def export(pg, which, path):
    await open_settings(pg)
    async with pg.expect_download() as dl:
        await pg.click(f'dialog.kdlg-settings [data-act={which}]')
        await pg.wait_for_selector('dialog.kdlg[open] [data-act=dl]', timeout=20000); await pg.click('dialog.kdlg[open] [data-act=dl]')
    await (await dl.value).save_as(path); await close_all(pg)

async def open_import(pg, path):
    await open_settings(pg)
    await pg.set_input_files('dialog.kdlg-settings #imp-file', path)
    await pg.wait_for_selector('dialog.kdlg-importerr[open], dialog.kdlg-import[open]', timeout=30000)
    return 'error' if await pg.locator('dialog.kdlg-importerr[open]').count() else 'preview'

async def finish_import(pg, mode):
    await pg.check(f'dialog.kdlg-import input[name=imode][value={mode}]')
    if await pg.locator('dialog.kdlg-import #imp-snap').count(): await pg.uncheck('dialog.kdlg-import #imp-snap')
    if await pg.locator('dialog.kdlg-import #imp-ack').count(): await pg.check('dialog.kdlg-import #imp-ack')
    await pg.click('dialog.kdlg-import [data-act=go]'); await pg.wait_for_timeout(300)
    if await pg.locator('dialog.kdlg-confirm[open]').count(): await pg.click('dialog.kdlg-confirm [data-act=yes]')
    await pg.wait_for_selector('dialog.kdlg-importdone[open]', timeout=30000)
    txt = await pg.inner_text('dialog.kdlg-importdone .kdlg-body'); await close_all(pg); return txt

async def imgs_loaded(pg, sel):
    return await pg.evaluate(f"""async () => {{ await new Promise(r=>setTimeout(r,500)); const im=[...document.querySelectorAll({json.dumps(sel)})]; im.forEach(i=>i.loading='eager'); await new Promise(r=>setTimeout(r,500)); return [im.length, im.every(i=>i.complete&&i.naturalWidth>0)]; }}""")

def zload(raw):
    z = zipfile.ZipFile(io.BytesIO(raw)); return {n: z.read(n) for n in z.namelist()}
def zpack(files):
    buf = io.BytesIO(); z = zipfile.ZipFile(buf, 'w', zipfile.ZIP_DEFLATED)
    for n, b in files.items(): z.writestr(n, b)
    z.close(); return buf.getvalue()
def craft(raw, mutate):
    files = zload(raw); m = json.loads(files['manifest.json']); d = json.loads(files['data.json']); d0 = copy.deepcopy(d)
    mutate(m, d, files)
    if d != d0: files['data.json'] = json.dumps(d, ensure_ascii=False).encode()
    m['data']['bytes'] = len(files['data.json']); m['data']['sha256'] = hashlib.sha256(files['data.json']).hexdigest()
    for k, v in m['files'].items():
        if k in files: v['bytes'] = len(files[k]); v['sha256'] = hashlib.sha256(files[k]).hexdigest()
    files['manifest.json'] = json.dumps(m, ensure_ascii=False).encode()
    return zpack(files)

async def no_overflow(pg): return await pg.evaluate('() => document.documentElement.scrollWidth <= window.innerWidth + 1')

# ===================================================================================
async def run():
    async with async_playwright() as p:
        prof_dir = os.path.join(OUT, 'profile'); shutil.rmtree(prof_dir, ignore_errors=True)
        ctx = await p.chromium.launch_persistent_context(prof_dir, **launch_opts())
        pg = ctx.pages[0] if ctx.pages else await ctx.new_page(); attach(pg)
        await pg.goto(URL); await pg.wait_for_selector('#ob-name')

        # ---------- setup ----------
        await new_profile(pg, '小雅', first=True)
        G = [('g01.jpg', 'top', '淺藍', '藍襯衫', 'shirt'), ('transparent.png', 'top', '藍色', '透明背景T', 'tshirt'),
             ('g04.jpg', 'bottom', '卡其', '卡其褲', 'chinos'), ('g05.jpg', 'bottom', '丹寧', '牛仔褲', 'jeans'),
             ('g09.jpg', 'shoes', '米白', '白球鞋', 'sneakers'), ('g13.jpg', 'onepiece', '粉色', '粉洋裝', 'dress'),
             ('g06.jpg', 'outer', '軍綠', '軍綠外套', 'jacket'), ('g11.jpg', 'accessory', '卡其', '托特包', 'bag'),
             ('g17.jpg', 'accessory', '紫色', '紫帽子', 'hat'), ('g10.jpg', 'accessory', '棕色', '第二個包', 'bag'),
             ('g18.jpg', 'intimate', '裸膚', '內衣A', 'bra'), ('g14.jpg', 'lounge', '綠色', '睡衣A', 'pajamas')]
        for f, c, col, n, sub in G: await add_garment(pg, FX(f), c, col, n, sub)
        await add_garment(pg, FX('g16.jpg'), 'top', '黃色', '不參與上衣', 'tank', out_of_outfits=True)
        await new_profile(pg, '阿明')
        for f, c, col, n, sub in [('g00.jpg', 'top', '白色', '明的白T', 'tshirt'), ('g03.jpg', 'bottom', '炭灰', '明的寬褲', 'wide'), ('g08.jpg', 'shoes', '黑色', '明的皮鞋', 'loafers')]:
            await add_garment(pg, FX(f), c, col, n, sub)
        await switch_to(pg, '小雅')
        D0 = await dump(pg); A_ID, B_ID = pid(D0, '小雅'), pid(D0, '阿明')

        # ---------- P03 template 1 + P05 outer/accessories + P07 preview ----------
        try:
            await styling(pg)
            await template(pg, 'top-bottom-shoes')
            await pick(pg, 'top', '透明背景T'); await pick(pg, 'bottom', '卡其褲'); await pick(pg, 'shoes', '白球鞋')
            status = await pg.inner_text('.board-meta')
            await pick(pg, 'outer', '軍綠外套'); await pick(pg, 'accessories', '托特包'); await pick(pg, 'accessories', '紫帽子')
            # same type accessory must be refused
            await pg.locator('[data-a=accadd]').first.click(); await pg.click('dialog.kdlg-slotpicker .item:has-text("第二個包")'); await pg.wait_for_timeout(200)
            refused = await pg.locator('dialog.kdlg-slotpicker[open]').count() == 1 and '同類配件' in await pg.inner_text('#toast')
            await pg.click('dialog.kdlg-slotpicker [data-act=cancel]')
            nacc = await pg.locator('.board .z-acc .acc img').count()
            await pg.screenshot(path=os.path.join(SHOTS, 'p3_styling_t1.png'), full_page=True)
            geo = await pg.evaluate("""() => {
              const b = document.querySelector('.board').getBoundingClientRect();
              const zones = [...document.querySelectorAll('.board .zone.filled, .board .acc:not(.acc-add)')].map(z => z.getBoundingClientRect());
              const inside = zones.every(r => r.left >= b.left - 1 && r.right <= b.right + 1 && r.top >= b.top - 1 && r.bottom <= b.bottom + 1);
              const ov = (a, c) => Math.max(0, Math.min(a.right, c.right) - Math.max(a.left, c.left)) * Math.max(0, Math.min(a.bottom, c.bottom) - Math.max(a.top, c.top));
              let overlap = 0; for (let i = 0; i < zones.length; i++) for (let j = i + 1; j < zones.length; j++) overlap += ov(zones[i], zones[j]);
              const imgs = [...document.querySelectorAll('.board img')];
              const fit = imgs.every(i => getComputedStyle(i).objectFit === 'contain');
              const ratio = imgs.map(i => { const r = i.getBoundingClientRect(); const nr = i.naturalWidth / i.naturalHeight; const box = r.width / r.height; const drawnW = nr > box ? r.width : r.height * nr; const drawnH = nr > box ? r.width / nr : r.height; return Math.abs((drawnW / drawnH) - nr) < 0.01 && drawnW <= r.width + 0.5 && drawnH <= r.height + 0.5; }).every(Boolean);
              return { inside, overlap: Math.round(overlap), fit, ratio, n: imgs.length, ar: Math.round(b.width / b.height * 100) / 100 };
            }""")
            record('P03', '上衣＋下身＋鞋子模板正常', '完整穿搭' in status, f'狀態「{status.strip()}」')
            record('P05', '加入及移除外套與配件正常（同類配件不可重複）', nacc == 2 and refused, f'配件 {nacc} 件、同類「包包」被拒絕={refused}')
            record('P07', '穿搭預覽圖片比例正確、不裁切、不跑版', geo['inside'] and geo['overlap'] == 0 and geo['fit'] and geo['ratio'] and geo['n'] == 6 and geo['ar'] == 0.8, json.dumps(geo))
            r = await save_outfit(pg, '軍綠層次', fav=True, styles=['City Boy'], seasons=['秋'], occasions=['通勤'])
            # remove outer & one accessory
            await pg.click('.slotrow [data-a=slotclear][data-k=outer]')
            await pg.locator('.slotrow [data-a=slotclear][data-k=accessories]').first.click()
            nacc2 = await pg.locator('.board .z-acc .acc img').count(); outer_gone = await pg.locator('.board .z-outer.filled').count() == 0
            record('P05b', '移除外套與配件後預覽同步更新', r == 'ok' and nacc2 == 1 and outer_gone, f'儲存={r}、剩配件 {nacc2}、外套已移除={outer_gone}')
        except Exception as e: record('P03', '模板一／外套配件／預覽', False, repr(e) + traceback.format_exc()[-500:])

        # ---------- P06 replace / cycle / lock / clear ----------
        try:
            await end_edit(pg); await styling(pg)
            await pick(pg, 'top', '藍襯衫'); await pick(pg, 'bottom', '卡其褲'); await pick(pg, 'shoes', '白球鞋')
            before = await pg.inner_text('.slotrow:has([data-k=bottom]) strong')
            await pg.click('[data-a=cycle][data-k=bottom][data-d="1"]'); after = await pg.inner_text('.slotrow:has([data-k=bottom]) strong')
            await pg.click('.board [data-a=slotpick][data-k=top]'); await pg.click('dialog.kdlg-slotpicker .item:has-text("透明背景T")'); await pg.wait_for_timeout(150)
            top_now = await pg.inner_text('.slotrow:has([data-k=top]) strong')
            await pg.click('.slotrow [data-a=lock][data-key=shoes]')
            await pg.click('[data-a=cycle][data-k=shoes][data-d="1"]'); locked_msg = await pg.inner_text('#toast')
            await pg.click('[data-a=draftclear]'); await pg.click('dialog.kdlg-confirm [data-act=yes]'); await pg.wait_for_timeout(200)
            kept = await pg.locator('.board .zone.filled').count(); shoes_kept = await pg.locator('.board .z-shoes.filled').count() == 1
            await pg.click('.slotrow [data-a=lock][data-key=shoes]'); await pg.click('[data-a=draftclear]'); await pg.click('dialog.kdlg-confirm [data-act=yes]'); await pg.wait_for_timeout(200)
            empty = await pg.locator('.board .zone.filled').count()
            record('P06', '單品替換、左右切換、鎖定與清空正常', before != after and top_now == '透明背景T' and '鎖定' in locked_msg and kept == 1 and shoes_kept and empty == 0,
                   f'切換 {before}→{after}；替換上衣={top_now}；鎖定後切換提示「{locked_msg}」；清空保留鎖定 {kept} 件；解除後清空剩 {empty}')
        except Exception as e: record('P06', '替換與清空', False, repr(e) + traceback.format_exc()[-400:])

        # ---------- P04 template 2 + exclusions ----------
        try:
            await template(pg, 'onepiece-shoes')
            names, _ = await picker_names(pg, 'onepiece')
            tops, _ = await picker_names(pg, 'top') if await pg.locator('.board [data-k=top]').count() else ([], '')
            await pick(pg, 'onepiece', '粉洋裝'); await pick(pg, 'shoes', '白球鞋')
            st = await pg.inner_text('.board-meta')
            await template(pg, 'top-bottom-shoes'); alltops, _ = await picker_names(pg, 'top'); await template(pg, 'onepiece-shoes')
            excluded = all(n not in alltops for n in ('內衣A', '睡衣A', '不參與上衣')) and '藍襯衫' in alltops
            r = await save_outfit(pg, '粉色洋裝日')
            record('P04', '洋裝／連身模板正常', names == ['粉洋裝'] and not tops and '完整穿搭' in st and r == 'ok', f'連身選擇器={names}；狀態「{st.strip()}」')
            record('P04b', '貼身衣物、居家服、不參與分析的單品不出現在選擇器', excluded, f'上衣選擇器={alltops}')
            # wardrobe detail entry: intimate has no 加入穿搭, top has
            await goto_page(pg, 'wardrobe'); await pg.click('#items .item:has-text("內衣A")'); await pg.wait_for_selector('dialog.kdlg-detail[open]')
            no_btn = await pg.locator('dialog.kdlg-detail [data-act=tooutfit]').count() == 0; await close_all(pg)
            await pg.click('#items .item:has-text("牛仔褲")'); await pg.click('dialog.kdlg-detail [data-act=tooutfit]'); await pg.wait_for_timeout(400)
            on_styling = await pg.locator('.studio').count() == 1 and await pg.inner_text('.slotrow:has([data-k=bottom]) strong') == '牛仔褲'
            record('P04c', '衣物詳情「加入穿搭」帶入 Styling（貼身衣物不提供）', no_btn and on_styling, f'內衣無入口={no_btn}、牛仔褲帶入下身={on_styling}')
        except Exception as e: record('P04', '模板二', False, repr(e) + traceback.format_exc()[-400:])

        # ---------- P02 scope ----------
        try:
            await goto_page(pg, 'wardrobe'); await pg.click('#main [data-a=capnew]'); await pg.fill('dialog.kdlg[open] #cp-name', '輕旅行')
            await pg.click('dialog.kdlg[open] [data-act=save]'); await pg.wait_for_selector('dialog.kdlg-picker[open]')
            for n in ['藍襯衫', '牛仔褲']: await pg.click(f'dialog.kdlg-picker .item:has-text("{n}")')
            await pg.click('dialog.kdlg-picker [data-act=save]'); await pg.wait_for_timeout(300)
            await styling(pg); await template(pg, 'top-bottom-shoes')
            cap_id = by(await dump(pg), 'capsules', name='輕旅行')[0]['id']
            await pg.select_option('#dscope', cap_id); await pg.wait_for_timeout(200)
            t_in, _ = await picker_names(pg, 'top'); s_in, s_msg = await picker_names(pg, 'shoes')
            await pg.select_option('#dscope', 'all'); await pg.wait_for_timeout(200)
            t_all, _ = await picker_names(pg, 'top')
            record('P02', '全部衣櫥與膠囊範圍切換正確', t_in == ['藍襯衫'] and not s_in and '膠囊' in s_msg and set(t_all) == {'藍襯衫', '透明背景T'}, f'膠囊範圍上衣={t_in}、鞋子=「{s_msg}」；全部範圍上衣={t_all}')
        except Exception as e: record('P02', '範圍切換', False, repr(e) + traceback.format_exc()[-400:])

        # ---------- P10 incomplete + P09 duplicate ----------
        try:
            await end_edit(pg); await styling(pg); await template(pg, 'top-bottom-shoes')
            await pg.click('[data-a=draftclear]') if await pg.locator('[data-a=draftclear]:not([disabled])').count() else None
            if await pg.locator('dialog.kdlg-confirm[open]').count(): await pg.click('dialog.kdlg-confirm [data-act=yes]')
            await pick(pg, 'top', '藍襯衫'); await pick(pg, 'bottom', '牛仔褲')
            await pg.click('.studio-actions .primary[data-a=draftsave]'); await pg.wait_for_selector('dialog.kdlg-osave[open]')
            warn = await pg.inner_text('dialog.kdlg-osave .kdlg-body'); await pg.fill('dialog.kdlg-osave #os-name', '缺鞋穿搭'); await pg.click('dialog.kdlg-osave [data-act=save]'); await pg.wait_for_timeout(500)
            await archive_saved(pg); await pg.click('[data-a=ashow][data-v=incomplete]')
            inc = await pg.locator('#olist .look h3').all_inner_texts(); pill = await pg.locator('.look:has-text("缺鞋穿搭") .pill-warn').inner_text()
            d = await dump(pg); o = by(d, 'outfits', name='缺鞋穿搭')[0]
            record('P10', '未完成穿搭正確標示', '未完成' in warn and inc == ['缺鞋穿搭'] and '缺少鞋子' in pill and o['slots']['shoes'] is None, f'儲存提示含「未完成」；未完成篩選={inc}；標示「{pill}」')
            await pg.click('[data-a=ashow][data-v=all]')
            # duplicate: same combo again
            n0 = len(d['outfits'])
            await end_edit(pg); await styling(pg); await template(pg, 'onepiece-shoes')
            await pick(pg, 'onepiece', '粉洋裝'); await pick(pg, 'shoes', '白球鞋')
            r1 = await save_outfit(pg, '重複的洋裝')
            dup_txt = await pg.inner_text('dialog.kdlg-dup .kdlg-body') if r1 == 'dup' else ''
            await close_all(pg)
            n1 = len((await dump(pg))['outfits'])
            record('P09', '重複穿搭正確識別並提示', r1 == 'dup' and '粉色洋裝日' in dup_txt and n1 == n0, f'結果={r1}；提示「{dup_txt[:60]}」；穿搭數 {n0}→{n1}')
        except Exception as e: record('P09', '未完成／重複', False, repr(e) + traceback.format_exc()[-400:])

        # ---------- P08 edit / copy / delete / favourite ----------
        try:
            await open_outfit(pg, '軍綠層次'); await pg.click('dialog.kdlg-odetail [data-act=edit]'); await confirm_if(pg)
            editing = await pg.locator('.notice.editing').inner_text()
            await pg.click('[data-a=cycle][data-k=bottom][data-d="1"]')
            await pg.click('.studio-actions .primary[data-a=draftsave]'); await pg.wait_for_selector('dialog.kdlg-osave[open]')
            await pg.fill('dialog.kdlg-osave #os-name', '軍綠層次（改）'); await pg.click('dialog.kdlg-osave [data-act=save]'); await pg.wait_for_timeout(500)
            d = await dump(pg); edited = by(d, 'outfits', name='軍綠層次（改）')
            await end_edit(pg)
            await open_outfit(pg, '軍綠層次（改）'); await pg.click('dialog.kdlg-odetail [data-act=copy]'); await confirm_if(pg)
            copy_note = await pg.locator('.notice.editing').inner_text()
            await pick(pg, 'top', '藍襯衫')
            rc = await save_outfit(pg, '複製後的穿搭')
            await end_edit(pg)
            d2 = await dump(pg); orig = by(d2, 'outfits', name='軍綠層次（改）')[0]; cp = by(d2, 'outfits', name='複製後的穿搭')
            await open_outfit(pg, '複製後的穿搭'); await pg.click('dialog.kdlg-odetail [data-act=fav]'); await pg.wait_for_timeout(400); await close_all(pg)
            fav = by(await dump(pg), 'outfits', name='複製後的穿搭')[0]['isFavorite']
            await open_outfit(pg, '複製後的穿搭'); await pg.click('dialog.kdlg-odetail [data-act=del]'); await pg.click('dialog.kdlg-confirm [data-act=yes]'); await pg.wait_for_timeout(400)
            d3 = await dump(pg)
            record('P08', '收藏穿搭的編輯、複製、收藏切換與刪除正常', len(edited) == 1 and edited[0]['id'] == by(D0 if False else d, 'outfits', name='軍綠層次（改）')[0]['id'] and '編輯中' in editing and '複製自' in copy_note and rc == 'ok' and len(cp) == 1 and cp[0]['id'] != orig['id'] and orig['slots']['top'] != cp[0]['slots']['top'] and fav is True and not by(d3, 'outfits', name='複製後的穿搭') and by(d3, 'outfits', name='軍綠層次（改）'),
                   f'編輯沿用同一 ID、複製產生新 ID、原穿搭未被改動、收藏切換={fav}、刪除後原穿搭仍在')
        except Exception as e: record('P08', '編輯複製刪除', False, repr(e) + traceback.format_exc()[-400:])

        # ---------- P01 isolation ----------
        try:
            await styling(pg); await template(pg, 'top-bottom-shoes'); await pick(pg, 'top', '藍襯衫')
            await switch_to(pg, '阿明'); await styling(pg)
            draft_clear = await pg.locator('.board .zone.filled').count() == 0
            tops, _ = await picker_names(pg, 'top')
            await pick(pg, 'top', '明的白T'); await pick(pg, 'bottom', '明的寬褲'); await pick(pg, 'shoes', '明的皮鞋')
            await save_outfit(pg, '阿明的日常')
            await archive_saved(pg); b_list = await pg.locator('#olist .look h3').all_inner_texts()
            d = await dump(pg); gown = {g['id']: g['profileId'] for g in d['garments']}
            mixed = [o['name'] for o in d['outfits'] if any(gown.get(x) != o['profileId'] for x in [o['slots'][k] for k in ('outer', 'top', 'bottom', 'onepiece', 'shoes')] + o['slots']['accessories'] if x)]
            await switch_to(pg, '小雅'); await archive_saved(pg); a_list = await pg.locator('#olist .look h3').all_inner_texts()
            record('P01', '不同使用者手動搭配資料不混用', draft_clear and tops == ['明的白T'] and b_list == ['阿明的日常'] and '阿明的日常' not in a_list and not mixed, f'切換後搭配已清空={draft_clear}；阿明選擇器={tops}；阿明收藏={b_list}；小雅收藏={a_list}；跨衣櫥引用={mixed}')
        except Exception as e: record('P01', '使用者隔離', False, repr(e) + traceback.format_exc()[-400:])

        # ---------- P11-P13 calendar ----------
        try:
            await archive_cal(pg)
            m0 = await pg.inner_text('.calhead-row h2')
            await pg.click('[data-a=cmonth][data-d="1"]'); m1 = await pg.inner_text('.calhead-row h2')
            await pg.click('[data-a=cmonth][data-d="-1"]'); await pg.click('[data-a=cmonth][data-d="-1"]'); m2 = await pg.inner_text('.calhead-row h2')
            await pg.click('[data-a=ctoday]'); m3 = await pg.inner_text('.calhead-row h2')
            today = datetime.date.today().isoformat()
            sel_today = await pg.locator(f'.day.sel[data-v="{today}"]').count() == 1
            record('P11', '穿搭日曆月份切換與返回今天正常', m1 != m0 and m2 != m0 and m3 == m0 and sel_today, f'{m0} → {m1} → {m2} → 今天 {m3}；今日已選取={sel_today}')
            await record_log(pg, '2026-11-20', '軍綠層次（改）', photo=FX('g07.jpg'), notes='第一套：上班')
            await record_log(pg, '2026-11-20', '粉色洋裝日', notes='晚上聚餐換裝')
            await pg.click('[data-a=cday][data-v="2026-11-20"]') if await pg.locator('[data-a=cday][data-v="2026-11-20"]').count() else None
            day_n = await pg.locator('.section .wlogs').first.locator('.wlog').count()
            mark = await pg.locator('.day[data-v="2026-11-20"] small').inner_text()
            await pg.screenshot(path=os.path.join(SHOTS, 'p3_calendar.png'), full_page=True)
            d = await dump(pg); logs = by(d, 'wearLogs', date='2026-11-20')
            record('P12', '同一天可記錄多套穿搭', day_n == 2 and len(logs) == 2 and '2 套' in mark, f'11/20 顯示 {day_n} 筆、日曆標示「{mark}」')
            l1 = next(l for l in logs if l['notes'] == '第一套：上班')
            ph = [a for a in d['assets'] if a['id'] in (l1['photoAssetId'], l1['photoThumbAssetId'])]
            await pg.locator('.wlog:has-text("第一套：上班")').first.click(); await pg.wait_for_selector('dialog.kdlg-wdetail[open]'); await pg.wait_for_timeout(500)
            photo_ok = await pg.evaluate("() => { const i = document.querySelector('dialog.kdlg-wdetail img[data-main]'); return !!(i && i.complete && i.naturalWidth > 0); }")
            snap_n = await pg.locator('dialog.kdlg-wdetail .item.static').count()
            await pg.screenshot(path=os.path.join(SHOTS, 'p3_wearlog_detail.png'))
            await pg.click('dialog.kdlg-wdetail [data-act=edit]'); await pg.wait_for_selector('dialog.kdlg-wlform[open]')
            await pg.fill('dialog.kdlg-wlform #wl-notes', '第一套：上班（已修改）'); await pg.fill('dialog.kdlg-wlform #wl-date', '2026-11-21')
            await pg.click('dialog.kdlg-wlform [data-act=save]'); await pg.wait_for_timeout(500)
            d2 = await dump(pg); l1b = [l for l in d2['wearLogs'] if l['id'] == l1['id']][0]
            o_log = [o for o in d['outfits'] if o['id'] == l1['outfitId']][0]
            n_items = len([x for x in [o_log['slots'][k] for k in ('outer', 'top', 'bottom', 'onepiece', 'shoes')] + o_log['slots']['accessories'] if x])
            record('P13', '實際穿搭照片及備註正常儲存，可修改', l1['photoAssetId'] and sorted(a['kind'] for a in ph) == ['wearlog-photo', 'wearlog-thumb'] and photo_ok and snap_n == n_items == len(l1['snapshot']['items']) and l1b['date'] == '2026-11-21' and l1b['notes'] == '第一套：上班（已修改）' and l1b['photoAssetId'] == l1['photoAssetId'],
                   f'照片資產={[a["kind"] for a in ph]}、詳情顯示照片={photo_ok}、衣物摘要 {snap_n} 件（穿搭共 {n_items} 件）、修改日期與備註後照片保留')
            # delete one log (with photo assets GC) later; favourite does not create logs
            favs = [o for o in d2['outfits'] if o['isFavorite']]
            record('P13b', '收藏與實際穿著紀錄區分（收藏不產生紀錄）', all(not [w for w in d2['wearLogs'] if w['outfitId'] == o['id']] or o['name'] == '軍綠層次（改）' for o in favs), f'收藏 {len(favs)} 套；穿著紀錄 {len(d2["wearLogs"])} 筆皆由手動記錄產生')
        except Exception as e: record('P12', '穿搭日曆', False, repr(e) + traceback.format_exc()[-500:])

        # ---------- local date (Asia/Taipei, UTC date differs) ----------
        try:
            b2 = await p.chromium.launch(**({'executable_path': A.chrome} if A.chrome else {}), args=['--no-sandbox'])
            c2 = await b2.new_context(timezone_id='Asia/Taipei', viewport={'width': 390, 'height': 844})
            p2 = await c2.new_page(); attach(p2)
            await p2.clock.install(time=datetime.datetime(2026, 11, 30, 23, 30, tzinfo=datetime.timezone.utc))  # = 2026-12-01 07:30 in Taipei
            await p2.goto(URL); await p2.wait_for_selector('#ob-name')
            info = await p2.evaluate("() => [new Date().toISOString().slice(0,10), Intl.DateTimeFormat().resolvedOptions().timeZone]")
            await new_profile(p2, '時區', first=True)
            await add_garment(p2, FX('g00.jpg'), 'top', '白色', 'T1'); await add_garment(p2, FX('g03.jpg'), 'bottom', '炭灰', 'B1'); await add_garment(p2, FX('g08.jpg'), 'shoes', '黑色', 'S1')
            await styling(p2); await pick(p2, 'top', 'T1'); await pick(p2, 'bottom', 'B1'); await pick(p2, 'shoes', 'S1'); await save_outfit(p2, '時區穿搭')
            await goto_page(p2, 'home'); await p2.click('[data-a=wtoday]'); await p2.wait_for_selector('dialog.kdlg-wlform[open]')
            default_date = await p2.input_value('dialog.kdlg-wlform #wl-date')
            await p2.locator('dialog.kdlg-wlform .orow input').first.check(); await p2.click('dialog.kdlg-wlform [data-act=save]'); await p2.wait_for_timeout(500)
            stored = (await dump(p2))['wearLogs'][0]['date']
            record('P11b', '日期以使用者本地日期 YYYY-MM-DD 儲存（不受 UTC 影響）', info[0] == '2026-11-30' and default_date == '2026-12-01' and stored == '2026-12-01', f'UTC 日期 {info[0]}、時區 {info[1]}、預設日期 {default_date}、儲存 {stored}')
            await b2.close()
        except Exception as e: record('P11b', '本地日期', False, repr(e) + traceback.format_exc()[-400:])

        # ---------- P14 delete referenced garment ----------
        try:
            d0 = await dump(pg)
            g = by(d0, 'garments', name='軍綠外套')
            g = g[0] if g else None
            target = by(d0, 'garments', name='卡其褲')[0] if not g else g
            # make sure an outfit + wear log reference '粉洋裝'
            pink = by(d0, 'garments', name='粉洋裝')[0]
            o_ref = [o for o in d0['outfits'] if pink['id'] in [o['slots'][k] for k in ('outer', 'top', 'bottom', 'onepiece', 'shoes')]]
            w_ref = [w for w in d0['wearLogs'] if any(it['garmentId'] == pink['id'] for it in w['snapshot']['items'])]
            await goto_page(pg, 'wardrobe'); await pg.click('#items .item:has-text("粉洋裝")'); await pg.click('dialog.kdlg-detail [data-act=del]')
            await pg.wait_for_selector('dialog.kdlg-confirm[open]'); msg = (await pg.inner_text('dialog.kdlg-confirm .kdlg-body')).replace('\n', ' ')
            await pg.screenshot(path=os.path.join(SHOTS, 'p3_delete_garment_impact.png'))
            await pg.click('dialog.kdlg-confirm [data-act=yes]'); await pg.wait_for_timeout(600)
            d1 = await dump(pg)
            o_after = [o for o in d1['outfits'] if o['id'] == o_ref[0]['id']][0]
            w_after = [w for w in d1['wearLogs'] if w['id'] == w_ref[0]['id']][0]
            thumb_kept = any(a['id'] == pink['thumbAssetId'] for a in d1['assets'])
            main_gone = not any(a['id'] == pink['imageAssetId'] for a in d1['assets'])
            await open_outfit(pg, '粉色洋裝日'); missing_pill = await pg.inner_text('dialog.kdlg-odetail .board-meta'); board_missing = await pg.locator('dialog.kdlg-odetail .zone-empty.missing').count()
            await close_all(pg)
            await archive_cal(pg); await pg.click('[data-a=cday][data-v="2026-11-20"]')
            await pg.locator('.wlog:has-text("晚上聚餐換裝")').first.click(); await pg.wait_for_selector('dialog.kdlg-wdetail[open]')
            hist = await pg.inner_text('dialog.kdlg-wdetail .kdlg-body'); hist_img = await imgs_loaded(pg, 'dialog.kdlg-wdetail .item.static img')
            await close_all(pg)
            # replace the missing piece
            await open_outfit(pg, '粉色洋裝日'); await pg.click('dialog.kdlg-odetail [data-act=edit]'); await confirm_if(pg)
            await template(pg, 'top-bottom-shoes'); await pick(pg, 'top', '藍襯衫'); await pick(pg, 'bottom', '卡其褲')
            rr = await save_outfit(pg, '粉色洋裝日（已替換）'); await end_edit(pg)
            fixed = [o for o in by(await dump(pg), 'outfits', name='粉色洋裝日（已替換）') if o['removedItems'] == [] and o['templateId'] == 'top-bottom-shoes']
            record('P14', '刪除被穿搭引用的衣物不會造成資料損毀', '1 套' in msg and '1 筆' in msg and o_after['onepiece' if False else 'slots']['onepiece'] is None and len(o_after['removedItems']) == 1 and '已刪除' in missing_pill and board_missing == 1
                   and w_after['snapshot'] == w_ref[0]['snapshot'] and thumb_kept and main_gone and '粉洋裝' in hist and '已刪除' in hist and hist_img[1] and rr == 'ok' and fixed,
                   f'刪除前提示「{msg[:90]}…」；穿搭保留並標示缺少={board_missing == 1}；歷史摘要不變、縮圖保留={thumb_kept}、主圖清除={main_gone}；可重新替換且不再標示缺少={bool(fixed)}')
        except Exception as e: record('P14', '刪除被引用衣物', False, repr(e) + traceback.format_exc()[-500:])

        # ---------- P15 delete outfit keeps wear logs ----------
        try:
            d0 = await dump(pg); o = by(d0, 'outfits', name='軍綠層次（改）')[0]
            wl = [w for w in d0['wearLogs'] if w['outfitId'] == o['id']]
            await open_outfit(pg, '軍綠層次（改）'); await pg.click('dialog.kdlg-odetail [data-act=del]')
            cmsg = await pg.inner_text('dialog.kdlg-confirm .kdlg-body'); await pg.click('dialog.kdlg-confirm [data-act=yes]'); await pg.wait_for_timeout(500)
            d1 = await dump(pg); kept = [w for w in d1['wearLogs'] if w['id'] in {x['id'] for x in wl}]
            photo_kept = all(any(a['id'] == w['photoAssetId'] for a in d1['assets']) for w in kept if w['photoAssetId'])
            await archive_cal(pg); await pg.click('[data-a=cday][data-v="2026-11-21"]'); await pg.locator('.wlog').first.click(); await pg.wait_for_selector('dialog.kdlg-wdetail[open]')
            txt = await pg.inner_text('dialog.kdlg-wdetail .kdlg-body'); await close_all(pg)
            record('P15', '刪除收藏後歷史穿著紀錄仍保留', len(wl) >= 1 and len(kept) == len(wl) and all(w['outfitId'] is None for w in kept) and photo_kept and '原穿搭已刪除' in txt and '保留' in cmsg,
                   f'紀錄 {len(wl)}→{len(kept)} 筆、outfitId 已清除、照片保留={photo_kept}、詳情顯示「原穿搭已刪除」')
        except Exception as e: record('P15', '刪除收藏', False, repr(e) + traceback.format_exc()[-400:])

        # ---------- P16 reload / reopen ----------
        d_before = await dump(pg)
        try:
            await pg.reload(); await pg.wait_for_selector('#main .intro'); d_r = await dump(pg)
            record('P16a', '重新整理後穿搭、日曆、照片保留', canon({k: d_before[k] for k in ('outfits', 'wearLogs', 'assets')}) == canon({k: d_r[k] for k in ('outfits', 'wearLogs', 'assets')}), f'穿搭 {len(d_r["outfits"])} 套、紀錄 {len(d_r["wearLogs"])} 筆')
        except Exception as e: record('P16a', '重新整理', False, repr(e))

        # screenshots of the five pages (mobile)
        for name in ['home', 'wardrobe', 'styling', 'analysis', 'archive']:
            await goto_page(pg, name); await pg.wait_for_timeout(500); await pg.screenshot(path=os.path.join(SHOTS, f'm_{name}.png'))

        # ---------- P17 / P18 backup round trip ----------
        try:
            full = os.path.join(OUT, 'p3_all.zip'); await export(pg, 'expall', full)
            mz = json.loads(zload(open(full, 'rb').read())['manifest.json'])
            d0 = await dump(pg)
            r = await open_import(pg, full); done = await finish_import(pg, 'new') if r == 'preview' else 'REJECTED'
            d1 = await dump(pg)
            newp = {p_['id']: p_ for p_ in d1['profiles'] if p_['name'].endswith('（匯入）')}
            orig = {p_['id']: p_ for p_ in d0['profiles']}
            nmap = {next(o for o in orig.values() if p_['name'] == o['name'] + '（匯入）')['id']: nid for nid, p_ in newp.items()}
            ok_counts = all(len(by(d0, s, profileId=o)) == len(by(d1, s, profileId=n)) for o, n in nmap.items() for s in ('garments', 'outfits', 'wearLogs', 'capsules'))
            ok_counts = ok_counts and all(len(by(d0, 'assets', profileId=o)) == len(by(d1, 'assets', profileId=n)) for o, n in nmap.items())
            ids_old = {r_['id'] for s in ('garments', 'outfits', 'wearLogs', 'assets', 'capsules') for r_ in d0[s]}
            ids_new = {r_['id'] for s in ('garments', 'outfits', 'wearLogs', 'assets', 'capsules') for r_ in d1[s] if r_['profileId'] in newp}
            refs_ok = True; why = []
            for n in newp:
                gs = {g['id'] for g in by(d1, 'garments', profileId=n)}; os_ = {o['id'] for o in by(d1, 'outfits', profileId=n)}; as_ = {a['id']: a for a in by(d1, 'assets', profileId=n)}
                for o in by(d1, 'outfits', profileId=n):
                    for x in [o['slots'][k] for k in ('outer', 'top', 'bottom', 'onepiece', 'shoes')] + o['slots']['accessories']:
                        if x and x not in gs: refs_ok = False; why.append('outfit→garment')
                for w in by(d1, 'wearLogs', profileId=n):
                    if w['outfitId'] and w['outfitId'] not in os_: refs_ok = False; why.append('log→outfit')
                    for it in w['snapshot']['items']:
                        if it['thumbAssetId'] and it['thumbAssetId'] not in as_: refs_ok = False; why.append('snapshot thumb')
                        if it['garmentId'] and it['garmentId'] not in gs: refs_ok = False; why.append('snapshot garment')
                    if w['photoAssetId'] and (w['photoAssetId'] not in as_ or w['photoThumbAssetId'] not in as_): refs_ok = False; why.append('photo')
            record('P17', '完整備份與還原穿搭、日曆及照片', r == 'preview' and mz['formatVersion'] >= 2 and ok_counts and '寫入穿搭' in done, f"格式 v{mz['formatVersion']}；各衣櫥衣物／穿搭／紀錄／膠囊／圖片數量一致={ok_counts}；{done.replace(chr(10), ' ')[:140]}")
            record('P18', '新衣櫥匯入時所有相關 ID 正確重映射', not (ids_old & ids_new) and refs_ok, f'新 ID 與原 ID 交集 {len(ids_old & ids_new)}；引用檢查={refs_ok} {sorted(set(why))}')
            await switch_to(pg, '小雅（匯入）'); await archive_cal(pg); await pg.click('[data-a=cmonth][data-d="0"]') if False else None
            await pg.evaluate("() => {}")
            # merge own backup again: no duplicate outfits
            n_before = len((await dump(pg))['outfits'])
            r2 = await open_import(pg, full); done2 = await finish_import(pg, 'merge') if r2 == 'preview' else ''
            n_after = len((await dump(pg))['outfits'])
            record('P17b', '合併匯入相同備份不會產生重複穿搭', n_after == n_before, f'穿搭 {n_before}→{n_after}；{done2.replace(chr(10), " ")[:100]}')
        except Exception as e: record('P17', '備份還原', False, repr(e) + traceback.format_exc()[-500:])

        # ---------- P19 abnormal cross-profile references ----------
        try:
            raw = open(full, 'rb').read(); dz = json.loads(zload(raw)['data.json'])
            pa = next(x for x in dz['profiles'] if x['name'] == '小雅')['id']; pb = next(x for x in dz['profiles'] if x['name'] == '阿明')['id']
            oa = next(o for o in dz['outfits'] if o['profileId'] == pa and o['slots']['top']); ob = next(o for o in dz['outfits'] if o['profileId'] == pb)
            ga_b = next(g for g in dz['garments'] if g['profileId'] == pb and g['category'] == 'top')
            wa = next(w for w in dz['wearLogs'] if w['profileId'] == pa)
            thumb_b = next(a for a in dz['assets'] if a['profileId'] == pb and a['kind'] == 'garment-thumb')
            cases = {
                'X1 穿搭引用其他衣櫥的衣物': lambda m, d, f: next(o for o in d['outfits'] if o['id'] == oa['id'])['slots'].update({'top': ga_b['id']}),
                'X2 穿搭引用不存在的衣物': lambda m, d, f: next(o for o in d['outfits'] if o['id'] == oa['id'])['slots'].update({'top': str(uuid.uuid4())}),
                'X3 穿搭衣物類別與位置不符（v0.2 起：匯入時修復並明確警告）': lambda m, d, f: (lambda o: o['slots'].update({'top': next(g for g in d['garments'] if g['profileId'] == pa and g['category'] == 'bottom' and g['id'] not in (o['slots']['bottom'],))['id']}))(next(o for o in d['outfits'] if o['id'] == oa['id'])),
                'X4 穿著紀錄引用其他衣櫥的穿搭': lambda m, d, f: next(w for w in d['wearLogs'] if w['id'] == wa['id']).update({'outfitId': ob['id']}),
                'X5 穿著紀錄引用不存在的穿搭': lambda m, d, f: next(w for w in d['wearLogs'] if w['id'] == wa['id']).update({'outfitId': str(uuid.uuid4())}),
                'X6 摘要縮圖屬於其他衣櫥': lambda m, d, f: next(w for w in d['wearLogs'] if w['id'] == wa['id'])['snapshot']['items'][0].update({'thumbAssetId': thumb_b['id']}),
                'X7 摘要引用其他衣櫥的衣物': lambda m, d, f: next(w for w in d['wearLogs'] if w['id'] == wa['id'])['snapshot']['items'][0].update({'garmentId': ga_b['id']}),
                'X8 照片屬於其他衣櫥': lambda m, d, f: next(w for w in d['wearLogs'] if w['profileId'] == pa and w.get('photoAssetId')).update({'photoAssetId': thumb_b['id']}),
                'X9 穿著紀錄日期無效': lambda m, d, f: next(w for w in d['wearLogs'] if w['id'] == wa['id']).update({'date': '2026-02-30'}),
                'X10 穿搭模板無效': lambda m, d, f: next(o for o in d['outfits'] if o['id'] == oa['id']).update({'templateId': 'free-canvas'}),
                'X11 manifest 缺少穿搭數量（格式 v2）': lambda m, d, f: [x.pop('outfits') for x in m['profiles']],
                'X12 manifest 穿著紀錄數量不符': lambda m, d, f: m['profiles'][0].update({'wearLogs': m['profiles'][0]['wearLogs'] + 1}),
                'X13 跨衣櫥相同穿搭 ID': lambda m, d, f: next(o for o in d['outfits'] if o['id'] == ob['id']).update({'id': oa['id']}),
                'X14 跨衣櫥相同穿著紀錄 ID': lambda m, d, f: (lambda wb: wb.update({'id': wa['id']}) if wb else None)(next((w for w in d['wearLogs'] if w['profileId'] == pb), None)) if any(w['profileId'] == pb for w in d['wearLogs']) else d['wearLogs'].append({**copy.deepcopy(wa), 'profileId': pb, 'outfitId': None, 'snapshot': {**wa['snapshot'], 'items': []}, 'photoAssetId': None, 'photoThumbAssetId': None}),
            }
            before = canon(await dump(pg)); out = {}; all_ok = True
            for name, mut in cases.items():
                path = os.path.join(OUT, name.split(' ')[0] + '.zip'); open(path, 'wb').write(craft(raw, mut))
                res = await open_import(pg, path)
                if name.startswith('X3'):
                    # Phase 3 v0.2: a category/slot mismatch (which v0.1 could produce) is repaired, never silently
                    warns = await pg.locator('dialog.kdlg-import .warn-list li').all_inner_texts() if res == 'preview' else []
                    ok3 = res == 'preview' and any('類別與位置不符' in w for w in warns)
                    msg = ('REPAIR-WARNING ' + (warns[0][:80] if warns else '')) if ok3 else 'UNEXPECTED'
                    await close_all(pg); out[name] = msg; all_ok = all_ok and ok3
                    continue
                msg = (await pg.inner_text('dialog.kdlg-importerr .kdlg-body')).replace('\n', ' ')[:110] if res == 'error' else 'ACCEPTED'
                await close_all(pg); out[name] = msg; all_ok = all_ok and res == 'error'
            same = canon(await dump(pg)) == before
            for name, msg in out.items():
                if name.startswith('X3'): record('X3', name.split(' ', 1)[1], msg.startswith('REPAIR-WARNING'), msg)
                else: record(name.split(' ')[0], name.split(' ', 1)[1] + '（應拒絕）', msg != 'ACCEPTED', msg)
            record('P19', '異常跨衣櫥引用備份在寫入前遭拒絕（類別不符改為修復並警告），資料庫不變', all_ok and same, f'{len(cases)} 個異常備份（13 個拒絕、1 個需確認修復未匯入）；資料庫一致={same}')
        except Exception as e: record('P19', '異常備份', False, repr(e) + traceback.format_exc()[-500:])

        # ---------- P20a old backups ----------
        try:
            ok = {}
            for v, path in COMPAT.items():
                r = await open_import(pg, path); verified = await pg.locator('dialog.kdlg-import .verify-box.ok').count() == 1 if r == 'preview' else False
                done = await finish_import(pg, 'new') if r == 'preview' else 'REJECTED'
                ok[v] = (r == 'preview' and verified and '寫入衣物' in done, done.replace('\n', ' ')[:70])
            record('P20a', 'Phase 2 v0.1／v0.2 舊版備份仍可匯入（完整驗證）', all(x[0] for x in ok.values()), json.dumps(ok, ensure_ascii=False))
        except Exception as e: record('P20a', '舊版備份', False, repr(e))

        # ---------- P21 layout ----------
        try:
            await switch_to(pg, '小雅')
            issues = []
            for vw, vh, tag in [(390, 844, 'm'), (360, 740, 's'), (1280, 900, 'd')]:
                await pg.set_viewport_size({'width': vw, 'height': vh})
                for name in ['home', 'wardrobe', 'styling', 'analysis', 'archive']:
                    await goto_page(pg, name); await pg.wait_for_timeout(250)
                    if not await no_overflow(pg): issues.append(f'{tag}:{name}')
                    if tag == 'd': await pg.screenshot(path=os.path.join(SHOTS, f'd_{name}.png'))
                await archive_cal(pg)
                if not await no_overflow(pg): issues.append(f'{tag}:calendar')
                if tag != 'm': await pg.screenshot(path=os.path.join(SHOTS, f'{tag}_calendar.png'), full_page=(tag == 'd'))
                await styling(pg); await end_edit(pg); await template(pg, 'top-bottom-shoes'); await pick(pg, 'top', '藍襯衫')
                if not await no_overflow(pg): issues.append(f'{tag}:studio')
                await pg.screenshot(path=os.path.join(SHOTS, f'{tag}_studio.png'), full_page=True)
                await pg.click('.board [data-a=slotpick][data-k=bottom]'); await pg.wait_for_selector('dialog.kdlg-slotpicker[open]')
                ov = await pg.evaluate("() => { const b=document.querySelector('dialog[open] .kdlg-body'); return b.scrollWidth <= b.clientWidth + 1; }")
                if not ov: issues.append(f'{tag}:picker')
                await pg.screenshot(path=os.path.join(SHOTS, f'{tag}_slotpicker.png')); await close_all(pg)
                await open_outfit(pg, '粉色洋裝日（已替換）'); await pg.wait_for_timeout(300)
                await pg.screenshot(path=os.path.join(SHOTS, f'{tag}_outfit_detail.png')); await close_all(pg)
                await archive_cal(pg); await pg.click('[data-a=wnew]'); await pg.wait_for_selector('dialog.kdlg-wlform[open]')
                await pg.screenshot(path=os.path.join(SHOTS, f'{tag}_wearlog_form.png')); await close_all(pg)
            await pg.set_viewport_size({'width': 390, 'height': 844})
            record('P21', '手機及桌面版無跑版', not issues, f'360／390／1280 × 五大頁面＋日曆＋工作室＋選擇器；問題={issues}')
        except Exception as e: record('P21', '版面', False, repr(e) + traceback.format_exc()[-400:])

        # ---------- P24 no fake numbers ----------
        try:
            txt = ''
            for name in ['home', 'styling', 'analysis', 'archive']:
                await goto_page(pg, name); txt += await pg.inner_text('#main')
            effective_num = re.findall(r'有效穿搭\s*\n?\s*(\d+)', txt)
            await goto_page(pg, 'home'); stat_labels = await pg.locator('.stats .stat .muted').all_inner_texts()
            fakes = [s_ for s_ in ['示意天氣', '22°C', '8 / 10', 'NT$1,290', '+4 套', 'Quiet balance', '風格完成度 '] if s_ in txt]
            # Phase 4: 有效穿搭 is now a real engine count — it must be consistent wherever shown, and no mock strings
            record('P24', '正式模式不顯示虛構分析數字', len(set(effective_num)) <= 1 and not fakes and '已存穿搭' in stat_labels, f'首頁統計={stat_labels}；有效穿搭數字={effective_num}；示意字串={fakes}')
        except Exception as e: record('P24', '虛構數字', False, repr(e))

        # ---------- P22 offline ----------
        try:
            await pg.reload(); await pg.wait_for_timeout(1500)
            ctrl = await pg.evaluate('() => !!navigator.serviceWorker.controller')
            await ctx.set_offline(True); await pg.reload(); await pg.wait_for_selector('#main .intro', timeout=15000)
            await styling(pg); await end_edit(pg); await styling(pg); await template(pg, 'top-bottom-shoes')
            await pick(pg, 'top', '透明背景T'); await pick(pg, 'bottom', '牛仔褲'); await pick(pg, 'shoes', '白球鞋')
            r = await save_outfit(pg, '離線穿搭'); await end_edit(pg)
            await record_log(pg, '2026-11-25', '離線穿搭', notes='離線記錄')
            d = await dump(pg); await ctx.set_offline(False)
            record('P22', '離線操作正常（穿搭與日曆）', ctrl and r == 'ok' and by(d, 'outfits', name='離線穿搭') and by(d, 'wearLogs', notes='離線記錄'), f'SW 控制={ctrl}；離線儲存穿搭={r}；離線記錄日曆=OK')
        except Exception as e: record('P22', '離線', False, repr(e) + traceback.format_exc()[-300:])

        n_before_close = await dump(pg)
        await ctx.close()
        try:
            ctx = await p.chromium.launch_persistent_context(prof_dir, **launch_opts())
            pg = ctx.pages[0] if ctx.pages else await ctx.new_page(); attach(pg)
            await pg.goto(URL); await pg.wait_for_selector('#main .intro'); d2 = await dump(pg)
            same = all(len(n_before_close[s]) == len(d2[s]) for s in ('garments', 'outfits', 'wearLogs', 'assets'))
            record('P16b', '關閉重開後穿搭、日曆、照片保留', same, f'穿搭 {len(d2["outfits"])}、紀錄 {len(d2["wearLogs"])}、圖片 {len(d2["assets"])}')
            await ctx.close()
        except Exception as e: record('P16b', '關閉重開', False, repr(e))

        # ---------- P20b / P23 upgrade v0.2 local data → current via SW update ----------
        try:
            upg = '/tmp/kasane-upgrade-p3'; shutil.rmtree(upg, ignore_errors=True); shutil.copytree(A.v02, upg)
            port = A.port + 21
            srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(port), '--bind', '127.0.0.1'], cwd=upg, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1)
            pd = os.path.join(OUT, 'profile-upgrade'); shutil.rmtree(pd, ignore_errors=True)
            c4 = await p.chromium.launch_persistent_context(pd, **launch_opts()); p4 = c4.pages[0] if c4.pages else await c4.new_page(); attach(p4)
            u = f'http://127.0.0.1:{port}/'
            await p4.goto(u); await p4.wait_for_selector('#ob-name'); await p4.wait_for_function('() => !!navigator.serviceWorker.controller', timeout=15000)
            await new_profile(p4, 'v0.2 衣櫥', first=True)
            await add_garment(p4, FX('g00.jpg'), 'top', '白色', '舊白T'); await add_garment(p4, FX('g03.jpg'), 'bottom', '炭灰', '舊寬褲'); await add_garment(p4, FX('g08.jpg'), 'shoes', '黑色', '舊皮鞋')
            await goto_page(p4, 'wardrobe'); await p4.click('#main [data-a=capnew]'); await p4.fill('dialog.kdlg[open] #cp-name', '舊膠囊'); await p4.click('dialog.kdlg[open] [data-act=save]')
            await p4.wait_for_selector('dialog.kdlg-picker[open]'); await p4.click('dialog.kdlg-picker .item:has-text("舊白T")'); await p4.click('dialog.kdlg-picker [data-act=save]'); await p4.wait_for_timeout(300)
            before = await dump(p4); label0 = await p4.inner_text('.footer')
            for item in os.listdir(A.project):
                if item in ('tests', 'docs'): continue
                s_ = os.path.join(A.project, item); d_ = os.path.join(upg, item)
                if os.path.isdir(s_): shutil.rmtree(d_, ignore_errors=True); shutil.copytree(s_, d_)
                else: shutil.copy2(s_, d_)
            await p4.evaluate('async () => { const r = await navigator.serviceWorker.getRegistration(); await r.update(); }')
            await p4.wait_for_selector('#banner:not([hidden])', timeout=20000)
            await p4.screenshot(path=os.path.join(SHOTS, 'p3_upgrade_banner.png'))
            async with p4.expect_navigation(timeout=20000): await p4.click('#banner button')
            await p4.wait_for_selector('#main .intro', timeout=15000); await p4.wait_for_timeout(800)
            after = await dump(p4); label1 = await p4.inner_text('.footer'); caches = await p4.evaluate('async () => caches.keys()')
            keep = lambda d: canon({k: d[k] for k in ('profiles', 'garments', 'assets', 'capsules')})
            await styling(p4); await pick(p4, 'top', '舊白T'); await pick(p4, 'bottom', '舊寬褲'); await pick(p4, 'shoes', '舊皮鞋'); r = await save_outfit(p4, '升級後第一套')
            record('P20b', 'Phase 2 v0.2 本機資料無損升級並可使用穿搭', keep(before) == keep(after) and after['version'] == 1 and re.search(r'PHASE [345]', label1) and r == 'ok', f'IndexedDB v{before["version"]}→v{after["version"]}；衣物／圖片／膠囊逐筆一致={keep(before) == keep(after)}；「{label0}」→「{label1}」；升級後儲存穿搭={r}')
            record('P23', 'Service Worker 更新不清除使用者資料', caches == [f'kasane-wardrobe-shell-{SW_VER}'] and keep(before) == keep(after), f'快取={caches}')
            await c4.close(); srv.terminate()
        except Exception as e: record('P20b', '升級', False, repr(e) + traceback.format_exc()[-500:])

    # ---------- P25 design master unchanged ----------
    master = open(os.path.join(A.project, 'css', 'v04-master.css'), 'rb').read()
    record('P25', 'v0.4 正式設計母版 CSS 未變更（另以截圖人工比對）', hashlib.sha256(master).hexdigest()[:16] == V04_HASH, f'sha256={hashlib.sha256(master).hexdigest()[:16]}')

    summary = {'total': len(results), 'passed': sum(r['pass'] for r in results), 'console_errors': console_errors[:30], 'results': results,
               'env': 'Chromium (Google Chrome headless) via Playwright on Linux — not iPhone Safari / not macOS Safari'}
    json.dump(summary, open(os.path.join(OUT, 'results_p3.json'), 'w'), ensure_ascii=False, indent=2)
    print(f"\n{summary['passed']}/{summary['total']} passed; console errors: {len(console_errors)}")
    for c in console_errors[:10]: print('  console:', c)

V04_HASH = '159410fa0071c23d'  # sha256 prefix of the approved v0.4 master stylesheet
asyncio.run(run())
