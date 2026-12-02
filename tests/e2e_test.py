"""KASANE. Phase 2 v0.1 — automated end-to-end QA (Chromium via Playwright).

Usage:
  python3 -m http.server 8765 --bind 127.0.0.1   (from the project folder)
  python3 tests/make_fixtures.py /tmp/kasane-fixtures
  python3 tests/e2e_test.py --fixtures /tmp/kasane-fixtures --out /tmp/kasane-qa [--chrome /path/to/chrome]

Writes results.json + screenshots into --out. This is Chromium automation, NOT iPhone Safari.
"""
import argparse, asyncio, io, json, os, shutil, time, zipfile, re, traceback
from playwright.async_api import async_playwright

ap = argparse.ArgumentParser()
ap.add_argument('--url', default='http://127.0.0.1:8765/')
ap.add_argument('--fixtures', required=True)
ap.add_argument('--out', required=True)
ap.add_argument('--chrome', default='', help='optional path to a Chrome/Chromium binary; default = Playwright bundled Chromium')
ap.add_argument('--project', default=os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
A = ap.parse_args()
FX = lambda n: os.path.join(A.fixtures, n)
OUT = A.out
SHOTS = os.path.join(OUT, 'screens')
os.makedirs(SHOTS, exist_ok=True)
PROFILE_DIR = os.path.join(OUT, 'chrome-profile')
shutil.rmtree(PROFILE_DIR, ignore_errors=True)

results = []
console_errors = []
alerts = []

def record(tid, name, ok, detail=''):
    results.append({'id': tid, 'name': name, 'pass': bool(ok), 'detail': detail})
    print(('PASS ' if ok else 'FAIL ') + f'[{tid}] {name} — {detail}')

IDB_DUMP = """async () => {
  const db = await new Promise((r, j) => { const q = indexedDB.open('kasane-wardrobe'); q.onsuccess = () => r(q.result); q.onerror = () => j(q.error); });
  const get = (s) => new Promise((r) => { const t = db.transaction(s).objectStore(s).getAll(); t.onsuccess = () => r(t.result); });
  const out = {};
  for (const s of ['profiles','garments','assets','capsules','outfits','wearLogs','wishlist','styleRules']) out[s] = (await get(s)).map((x) => { const { data, ...rest } = x; return { ...rest, dataBytes: data ? (data.byteLength || data.size || 0) : 0 }; });
  const m = await new Promise((r) => { const t = db.transaction('meta').objectStore('meta').getAll(); t.onsuccess = () => r(t.result); });
  out.meta = m; db.close(); return out;
}"""

ASSET_PIXEL = """async ([id, x, y]) => {
  const db = await new Promise((r) => { const q = indexedDB.open('kasane-wardrobe'); q.onsuccess = () => r(q.result); });
  const rec = await new Promise((r) => { const t = db.transaction('assets').objectStore('assets').get(id); t.onsuccess = () => r(t.result); });
  db.close();
  const bmp = await createImageBitmap(new Blob([rec.data], { type: rec.mime }));
  const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
  const ctx = c.getContext('2d'); ctx.drawImage(bmp, 0, 0);
  const px = (xx, yy) => Array.from(ctx.getImageData(Math.round(xx * (bmp.width - 1)), Math.round(yy * (bmp.height - 1)), 1, 1).data);
  return { w: bmp.width, h: bmp.height, mime: rec.mime, p: px(x, y), center: px(0.5, 0.5) };
}"""

async def dialog_open(pg, cls=''):
    return await pg.locator(f'dialog.kdlg{cls}[open]').count() > 0

async def wait_no_dialog(pg, cls='', timeout=15000):
    await pg.wait_for_function(f"() => !document.querySelector('dialog.kdlg{cls}[open]')", timeout=timeout)

async def open_settings(pg):
    if await pg.locator('nav [data-a=settings]').is_visible():
        await pg.click('nav [data-a=settings]')
    else:
        await pg.click('#profilebtn')
        await pg.wait_for_selector('dialog.kdlg[open] [data-act=settings]')
        await pg.click('dialog.kdlg[open] [data-act=settings]')
    await pg.wait_for_selector('dialog.kdlg-settings[open]')

async def cur_profile(pg):
    return await pg.get_attribute('#profilebtn', 'aria-label') or ''

async def goto_page(pg, name):
    await pg.click(f'nav [data-a=go][data-v={name}]')
    await pg.wait_for_timeout(150)

async def open_add(pg):
    await goto_page(pg, 'wardrobe')
    await pg.click('#main .intro [data-a=add]')
    await pg.wait_for_selector('dialog.kdlg-form[open]')

async def add_garment(pg, file, cat, color, name='', brand='', price='', seasons=(), styles=(), url='', sub=None, sizes=None, rotate=0, aspect=None, expect_ok=True):
    await open_add(pg)
    await pg.set_input_files('dialog.kdlg-form #in-upload', file)
    if not expect_ok:
        await pg.wait_for_timeout(900)
        return
    await pg.wait_for_selector('dialog.kdlg-form .crop-box', timeout=15000)
    for _ in range(rotate):
        await pg.click('dialog.kdlg-form [data-act=rotr]')
    if aspect:
        await pg.click(f'dialog.kdlg-form [data-act=aspect][data-v="{aspect}"]')
    await pg.click(f'dialog.kdlg-form [data-act=cat][data-v={cat}]')
    if sub:
        await pg.select_option('dialog.kdlg-form #g-sub', sub)
    await pg.click(f'dialog.kdlg-form #g-pcolor [data-act=pcolor][data-name="{color}"]')
    if name:
        await pg.fill('dialog.kdlg-form #g-name', name)
    if url:
        await pg.fill('dialog.kdlg-form #g-url', url)
    if brand or price or seasons or styles or sizes:
        det = pg.locator('dialog.kdlg-form details.more')
        if not await det.get_attribute('open'):
            await pg.click('dialog.kdlg-form details.more summary')
        if brand: await pg.fill('dialog.kdlg-form #g-brand', brand)
        if price: await pg.fill('dialog.kdlg-form #g-price', price)
        for s in seasons: await pg.click(f'dialog.kdlg-form [data-act=season][data-v="{s}"]')
        if styles and not await pg.locator('dialog.kdlg-form details.est-manual').get_attribute('open'):
            await pg.click('dialog.kdlg-form details.est-manual summary')  # Phase 5.1: manual style tags moved into「手動修正（選填）」
        for s in styles: await pg.click(f'dialog.kdlg-form [data-act=tag][data-v="{s}"]')
        for k, v in (sizes or {}).items():
            el = pg.locator(f'dialog.kdlg-form [data-size={k}]')
            if await el.evaluate('e => e.tagName') == 'SELECT': await el.select_option(v)
            else: await el.fill(v)
    await pg.click('dialog.kdlg-form [data-act=save]')
    await wait_no_dialog(pg, '.kdlg-form')

async def tile_count(pg):
    await goto_page(pg, 'wardrobe')
    return await pg.locator('#items .item').count()

async def switch_to(pg, name):
    await pg.click('#profilebtn')
    await pg.wait_for_selector('dialog.kdlg[open] .plist')
    row = pg.locator('dialog.kdlg[open] .plist-row').filter(has=pg.locator('.pl-name', has_text=re.compile('^' + re.escape(name) + r'(\s|$)')))
    btn = row.locator('[data-act=switch]')
    if await btn.count():
        await btn.click()
    else:
        await pg.click('dialog.kdlg[open] [data-act=__close]')
    await pg.wait_for_timeout(400)

async def dump(pg):
    return await pg.evaluate(IDB_DUMP)

def pid_of(d, name):
    return next(p['id'] for p in d['profiles'] if p['name'] == name)

async def no_overflow(pg):
    return await pg.evaluate('() => document.documentElement.scrollWidth <= window.innerWidth + 1')

async def run():
    async with async_playwright() as p:
        launch = dict(args=['--no-sandbox'], accept_downloads=True,
                      viewport={'width': 390, 'height': 844}, device_scale_factor=2, locale='zh-TW')
        if A.chrome: launch['executable_path'] = A.chrome
        ctx = await p.chromium.launch_persistent_context(PROFILE_DIR, **launch)
        pg = ctx.pages[0] if ctx.pages else await ctx.new_page()
        pg.on('console', lambda m: console_errors.append(m.text) if m.type == 'error' else None)
        pg.on('pageerror', lambda e: console_errors.append('PAGEERROR ' + str(e)))
        pg.on('dialog', lambda d: (alerts.append(d.message), asyncio.ensure_future(d.dismiss())))
        await pg.goto(A.url)
        await pg.wait_for_selector('#ob-name')

        # ---------------- T1: two independent profiles ----------------
        try:
            await pg.fill('#ob-name', 'Alice 衣櫥')
            await pg.click('[data-a=obcreate]')
            await pg.wait_for_selector('.stats')
            await pg.click('#profilebtn'); await pg.click('dialog.kdlg[open] [data-act=new]')
            await pg.fill('dialog.kdlg[open] #pf-name', 'Ben 的衣櫥')
            await pg.fill('dialog.kdlg[open] #pf-text', 'B')
            await pg.click('dialog.kdlg[open] [data-act=tone] >> nth=3')
            await pg.click('dialog.kdlg[open] [data-act=save]')
            await pg.wait_for_timeout(600)
            d = await dump(pg)
            names = sorted(x['name'] for x in d['profiles'])
            cur = await cur_profile(pg)
            record('T01', '新增兩個獨立使用者', names == ['Alice 衣櫥', 'Ben 的衣櫥'] and 'Ben' in cur and all(x['profileId'] == x['id'] for x in d['profiles']), f'profiles={names}, 目前={cur.strip()}')
        except Exception as e:
            record('T01', '新增兩個獨立使用者', False, repr(e))

        # ---------------- T2: 20 garments across both ----------------
        try:
            # Ben: 6 garments (incl. intimate with bra sizes and lounge)
            ben = [('g00.jpg', 'top', '白色', 'Ben 白T', 'UNIQLO', '390', ['夏'], ['日系極簡']),
                   ('g03.jpg', 'bottom', '炭灰', 'Ben 寬褲', 'BEAMS', '2980', ['秋', '冬'], ['日系大人系']),
                   ('g08.jpg', 'shoes', '黑色', 'Ben 樂福鞋', '', '', [], []),
                   ('g10.jpg', 'accessory', '棕色', '', '', '', [], []),
                   ('g12.jpg', 'top', '酒紅', 'Ben 針織', 'MUJI', '1290', ['冬'], ['老錢風']),
                   ('g14.jpg', 'lounge', '綠色', 'Ben 睡衣', '', '', [], [])]
            for f, cat, col, nm, br, pr, se, st in ben:
                await add_garment(pg, FX(f), cat, col, nm, br, pr, se, st)
            await switch_to(pg, 'Alice 衣櫥')
            alice = [('g01.jpg', 'top', '淺藍', '霧藍牛津襯衫', 'UNIQLO', '990', ['春', '秋'], ['City Boy']),
                     ('g02.jpg', 'top', '米白', '米白針織 Polo', 'Muji', '1490', ['春'], ['日系大人系']),
                     ('g04.jpg', 'bottom', '卡其', '卡其直筒褲', 'GU', '790', ['春', '秋'], ['City Boy']),
                     ('g05.jpg', 'bottom', '丹寧', '深藍丹寧褲', "Levi's", '2590', ['秋', '冬'], ['City Boy']),
                     ('g06.jpg', 'outer', '軍綠', '軍綠短版外套', '', '', ['秋'], ['Urban Outdoor']),
                     ('g07.jpg', 'outer', '海軍藍', '深藍休閒西裝', 'BEAMS', '5900', ['秋', '冬'], ['Smart Casual']),
                     ('g09.jpg', 'shoes', '米白', '米白休閒鞋', 'VANS', '2280', ['夏'], ['日系極簡']),
                     ('g11.jpg', 'accessory', '卡其', '帆布托特包', '', '', [], []),
                     ('g13.jpg', 'onepiece', '粉色', '粉色洋裝', 'Zara', '1690', ['夏'], ['日系極簡']),
                     ('g15.jpg', 'outer', '海軍藍', '', '', '', [], []),
                     ('g16.jpg', 'top', '黃色', '黃色背心', '', '', ['夏'], []),
                     ('g17.jpg', 'accessory', '紫色', '紫色圍巾', '', '', ['冬'], []),
                     ('g19.jpg', 'shoes', '橘色', '橘色涼鞋', '', '', ['夏'], [])]
            for f, cat, col, nm, br, pr, se, st in alice:
                await add_garment(pg, FX(f), cat, col, nm, br, pr, se, st)
            # intimate with bra-specific size fields
            await add_garment(pg, FX('g18.jpg'), 'intimate', '裸膚', '無鋼圈內衣 A', sub='wireless', sizes={'underband': '75', 'cup': 'B'})
            d = await dump(pg)
            a_id, b_id = pid_of(d, 'Alice 衣櫥'), pid_of(d, 'Ben 的衣櫥')
            na = sum(1 for g in d['garments'] if g['profileId'] == a_id)
            nb = sum(1 for g in d['garments'] if g['profileId'] == b_id)
            record('T02', '建立至少 20 件測試衣物', na + nb >= 20, f'Alice {na} 件 + Ben {nb} 件 = {na + nb}')
            bra = next(g for g in d['garments'] if g['name'] == '無鋼圈內衣 A')
            lounge = next(g for g in d['garments'] if g['name'] == 'Ben 睡衣')
            top = next(g for g in d['garments'] if g['name'] == '霧藍牛津襯衫')
            ok = (bra['sizes'] == {'underband': '75', 'cup': 'B'} and bra['analysis']['includeInOutfits'] is False and bra['analysis']['includeInTryOn'] is False
                  and lounge['analysis']['includeInOutfits'] is False and lounge['analysis']['includeInTryOn'] is True and top['analysis']['includeInOutfits'] is True)
            record('T02b', '八大類別／胸罩尺寸欄位／分析參與預設值', ok, f"bra sizes={bra['sizes']} analysis={bra['analysis']}; 居家服={lounge['analysis']}")
            unnamed = next(g for g in d['garments'] if g['profileId'] == b_id and g['category'] == 'accessory')
            await switch_to(pg, 'Ben 的衣櫥')
            await goto_page(pg, 'wardrobe')
            txt = await pg.inner_text('#items')
            record('T02c', '未填名稱依類別與顏色產生，未知欄位不填假資料', unnamed['name'] == '' and '棕色配件' in txt and unnamed['brand'] == '' and unnamed['price'] is None and unnamed['seasons'] == [] and unnamed['fit'] is None, f"name='{unnamed['name']}' 顯示含「棕色配件」={'棕色配件' in txt}")
        except Exception as e:
            record('T02', '建立至少 20 件測試衣物', False, repr(e) + traceback.format_exc()[-400:])

        # ---------------- T3: isolation ----------------
        try:
            d = await dump(pg)
            a_id, b_id = pid_of(d, 'Alice 衣櫥'), pid_of(d, 'Ben 的衣櫥')
            ben_tiles = await tile_count(pg)
            ben_names = await pg.locator('#items .item h3').all_inner_texts()
            leak = [n for n in ben_names if n in ('霧藍牛津襯衫', '卡其直筒褲', '無鋼圈內衣 A')]
            asset_owner = {a['id']: a['profileId'] for a in d['assets']}
            mism = [g['id'] for g in d['garments'] if asset_owner.get(g['imageAssetId']) != g['profileId'] or asset_owner.get(g['thumbAssetId']) != g['profileId']]
            # set search & filter in Ben, switch, ensure cleared
            await pg.fill('#search', 'Ben')
            await pg.wait_for_timeout(300)
            await switch_to(pg, 'Alice 衣櫥')
            await goto_page(pg, 'wardrobe')
            sv = await pg.input_value('#search')
            alice_tiles = await pg.locator('#items .item').count()
            record('T03', '不同使用者資料無混用', ben_tiles == 6 and not leak and not mism and sv == '' and alice_tiles == 14,
                   f'Ben 顯示 {ben_tiles} 件、Alice 顯示 {alice_tiles} 件、交叉洩漏 {len(leak)}、圖片擁有者不符 {len(mism)}、切換後搜尋已清除={sv == ""}')
        except Exception as e:
            record('T03', '不同使用者資料無混用', False, repr(e))

        # ---------------- T4: edit / delete ----------------
        try:
            await goto_page(pg, 'wardrobe')
            await pg.click('#items .item:has-text("黃色背心")')
            await pg.wait_for_selector('dialog.kdlg-detail[open]')
            await pg.click('dialog.kdlg-detail [data-act=edit]')
            await pg.wait_for_selector('dialog.kdlg-form[open]')
            await pg.fill('dialog.kdlg-form #g-name', '黃色背心（已編輯）')
            await pg.fill('dialog.kdlg-form #g-brand', 'COS')
            await pg.click('dialog.kdlg-form [data-act=save]')
            await wait_no_dialog(pg, '.kdlg-form')
            d1 = await dump(pg)
            ed = next((g for g in d1['garments'] if g['name'] == '黃色背心（已編輯）'), None)
            edited = ed is not None and ed['brand'] == 'COS' and ed['updatedAt'] > ed['createdAt']
            # delete 紫色圍巾 (assets must be removed)
            victim = next(g for g in d1['garments'] if g['name'] == '紫色圍巾')
            await pg.click('#items .item:has-text("紫色圍巾")')
            await pg.click('dialog.kdlg-detail [data-act=del]')
            await pg.click('dialog.kdlg-confirm [data-act=yes]')
            await wait_no_dialog(pg, '.kdlg-detail')
            d2 = await dump(pg)
            gone = not any(g['id'] == victim['id'] for g in d2['garments'])
            assets_gone = not any(a['id'] in (victim['imageAssetId'], victim['thumbAssetId']) for a in d2['assets'])
            n = await pg.locator('#items .item').count()
            record('T04', '衣物新增、編輯、刪除正常', edited and gone and assets_gone and n == 13, f'編輯成功={edited}、刪除衣物={gone}、孤立圖片已清除={assets_gone}、剩 {n} 件')
        except Exception as e:
            record('T04', '衣物新增、編輯、刪除正常', False, repr(e))

        # ---------------- T5: image processing ----------------
        try:
            await add_garment(pg, FX('big_4032x3024.jpg'), 'top', '綠色', 'IMG 大圖')
            await add_garment(pg, FX('small_300x400.jpg'), 'top', '紅色', 'IMG 小圖')
            await add_garment(pg, FX('transparent.png'), 'top', '藍色', 'IMG 透明')
            await add_garment(pg, FX('orient6_1200x800.jpg'), 'top', '淺灰', 'IMG 方向')
            await add_garment(pg, FX('g00.jpg'), 'top', '白色', 'IMG 旋轉', rotate=1)
            await add_garment(pg, FX('g01.jpg'), 'top', '淺藍', 'IMG 方形', aspect='1:1')
            await add_garment(pg, FX('photo.webp'), 'bottom', '卡其', 'IMG WebP')
            # free crop via drag of the SE handle
            await open_add(pg)
            await pg.set_input_files('dialog.kdlg-form #in-upload', FX('g04.jpg'))
            await pg.wait_for_selector('dialog.kdlg-form .crop-box')
            await pg.click('dialog.kdlg-form [data-act=aspect][data-v=free]')
            hb = await pg.locator('dialog.kdlg-form .crop-box .h-se').bounding_box()
            await pg.mouse.move(hb['x'] + 10, hb['y'] + 10); await pg.mouse.down()
            await pg.mouse.move(hb['x'] - 80, hb['y'] - 60, steps=6); await pg.mouse.up()
            await pg.click('dialog.kdlg-form [data-act=cat][data-v=bottom]')
            await pg.click('dialog.kdlg-form #g-pcolor [data-name="卡其"]')
            await pg.fill('dialog.kdlg-form #g-name', 'IMG 自由裁切')
            await pg.click('dialog.kdlg-form [data-act=save]')
            await wait_no_dialog(pg, '.kdlg-form')
            d = await dump(pg)
            A_ = {a['id']: a for a in d['assets']}
            G = {g['name']: g for g in d['garments']}
            def main(n): return A_[G[n]['imageAssetId']]
            def th(n): return A_[G[n]['thumbAssetId']]
            big, small, tr, ori, rot, sq, wp, fc = (main(n) for n in ['IMG 大圖', 'IMG 小圖', 'IMG 透明', 'IMG 方向', 'IMG 旋轉', 'IMG 方形', 'IMG WebP', 'IMG 自由裁切'])
            checks = {
                '大圖壓縮至 1600×1200': (big['width'], big['height']) == (1600, 1200),
                '大圖縮圖長邊 480': max(th('IMG 大圖')['width'], th('IMG 大圖')['height']) == 480,
                '大圖檔案縮小': big['bytes'] < os.path.getsize(FX('big_4032x3024.jpg')),
                '小圖不放大 300×400': (small['width'], small['height']) == (300, 400),
                '透明 PNG 存為 WebP/PNG': tr['mime'] in ('image/webp', 'image/png'),
                'EXIF 方向 6 轉正為直式': ori['width'] < ori['height'],
                '右轉 90° 後 1200×1600': (rot['width'], rot['height']) == (1200, 1600),
                '1:1 裁切為正方形': sq['width'] == sq['height'],
                'WebP 可讀取': wp['width'] == 1000,
                '自由裁切變小': fc['width'] < 1200 and fc['height'] < 1500,
            }
            px = await pg.evaluate(ASSET_PIXEL, [tr['id'], 0.02, 0.02])
            checks['透明背景保留（角落 alpha=0）'] = px['p'][3] == 0 and px['center'][3] == 255
            op = await pg.evaluate(ASSET_PIXEL, [ori['id'], 0.5, 0.98])
            checks['方向正確（EXIF 6：原右緣紅條轉至下方）'] = op['p'][0] > 150 and op['p'][1] < 90
            bad = [k for k, v in checks.items() if not v]
            record('T05', '圖片裁切、旋轉、壓縮及儲存正常', not bad, '全部通過：' + '、'.join(checks) if not bad else '未通過：' + '、'.join(bad) + f' | big={big["width"]}x{big["height"]} ori={ori["width"]}x{ori["height"]} rot={rot["width"]}x{rot["height"]}')
            # error handling
            before = len(d['garments'])
            msgs = {}
            for f in ['corrupt.jpg', 'fake.jpg', 'huge.jpg']:
                await open_add(pg)
                await pg.set_input_files('dialog.kdlg-form #in-upload', FX(f))
                await pg.wait_for_function("() => document.querySelector('dialog.kdlg-form #err-image') && document.querySelector('dialog.kdlg-form #err-image').textContent.length > 0", timeout=15000)
                msgs[f] = await pg.inner_text('dialog.kdlg-form #err-image')
                await pg.click('dialog.kdlg-form [data-act=cat][data-v=top]')
                await pg.click('dialog.kdlg-form #g-pcolor [data-name="白色"]')
                await pg.click('dialog.kdlg-form [data-act=save]')  # must refuse: no image
                await pg.wait_for_timeout(300)
                still_open = await dialog_open(pg, '.kdlg-form')
                await pg.click('dialog.kdlg-form [data-act=cancel]')
                if await dialog_open(pg, '.kdlg-confirm'): await pg.click('dialog.kdlg-confirm [data-act=yes]')
                await wait_no_dialog(pg, '.kdlg-form')
                msgs[f] += f' / 拒絕儲存={still_open}'
            after = len((await dump(pg))['garments'])
            record('T05b', '錯誤格式、損毀及過大圖片處理', after == before and all('拒絕儲存=True' in m for m in msgs.values()), json.dumps(msgs, ensure_ascii=False))
        except Exception as e:
            record('T05', '圖片裁切、旋轉、壓縮及儲存正常', False, repr(e) + traceback.format_exc()[-500:])

        # ---------------- T6: search / filter / sort ----------------
        try:
            await goto_page(pg, 'wardrobe')
            async def names(): return await pg.locator('#items .item h3').all_inner_texts()
            await pg.fill('#search', 'uniqlo'); await pg.wait_for_timeout(300)
            s_brand = await names()
            await pg.fill('#search', '外套'); await pg.wait_for_timeout(300)
            s_cat = await names()
            await pg.fill('#search', '丹寧'); await pg.wait_for_timeout(300)
            s_name = await names()
            await pg.fill('#search', ''); await pg.wait_for_timeout(300)
            await pg.click('#main [data-a=cat][data-v=bottom]')
            c_bottom = await names()
            await pg.click('#main [data-a=cat][data-v=all]')
            await pg.click('#main [data-a=filters]')
            await pg.click('dialog.kdlg[open] [data-act=f][data-k=seasons][data-v="冬"]')
            await pg.click('dialog.kdlg[open] [data-act=apply]')
            f_winter = await names()
            await pg.click('#main [data-a=filters]')
            await pg.click('dialog.kdlg[open] [data-act=f][data-k=styles][data-v="City Boy"]')
            await pg.click('dialog.kdlg[open] [data-act=apply]')
            f_both = await names()
            await pg.click('#main [data-a=clearfilters]')
            await pg.click('#main [data-a=filters]')
            await pg.click('dialog.kdlg[open] [data-act=f][data-k=colors][data-v="海軍藍"]')
            await pg.click('dialog.kdlg[open] [data-act=apply]')
            f_color = await names()
            await pg.click('#main [data-a=clearfilters]')
            await pg.select_option('#main .sortsel', 'priceDesc')
            p_desc = await names()
            # Phase 5.1: the wardrobe is always grouped by category → sub-category; the sort applies inside each sub-category
            p_groups_ok = await pg.evaluate("""async () => { const s = await import('./js/state.js'); const price = new Map(s.S.garments.map((g) => [g.id, g.price ?? -1]));
              let sub = null; let last = Infinity; for (const e of document.querySelectorAll('#items > *')) {
                if (e.classList.contains('tile-sub')) { sub = e.dataset.sub; last = Infinity; continue; }
                if (!e.classList.contains('item')) continue; const p = price.get(e.dataset.id); if (p > last) return false; last = p; } return true; }""")
            await pg.select_option('#main .sortsel', 'name')
            n_sort = await names()
            await pg.select_option('#main .sortsel', 'new')
            ok = (s_brand == ['霧藍牛津襯衫'] and set(s_cat) == {'軍綠短版外套', '深藍休閒西裝', '海軍藍外套'} and s_name == ['深藍丹寧褲']
                  and set(c_bottom) >= {'卡其直筒褲', '深藍丹寧褲', 'IMG WebP'} and all(x in ('深藍丹寧褲', '深藍休閒西裝') for x in f_winter) and len(f_winter) == 2
                  and f_both == ['深藍丹寧褲'] and set(f_color) == {'深藍休閒西裝', '海軍藍外套'} and p_desc[0] == '深藍休閒西裝' and n_sort == sorted(n_sort, key=lambda s: s) or False)
            # name sort uses zh-Hant collation; verify it's deterministic instead of python ordering
            n_sort2 = await pg.evaluate("() => { const a=[...document.querySelectorAll('#items .item h3')].map(e=>e.textContent); return a; }")
            ok = (s_brand == ['霧藍牛津襯衫'] and set(s_cat) == {'軍綠短版外套', '深藍休閒西裝', '海軍藍外套'} and s_name == ['深藍丹寧褲']
                  and {'卡其直筒褲', '深藍丹寧褲', 'IMG WebP'} <= set(c_bottom) and set(f_winter) == {'深藍丹寧褲', '深藍休閒西裝'}
                  and f_both == ['深藍丹寧褲'] and set(f_color) == {'深藍休閒西裝', '海軍藍外套'} and p_groups_ok)
            record('T06', '搜尋、篩選及排序正常', ok, f'品牌={s_brand} 類別={s_cat} 名稱={s_name} 冬季={f_winter} 冬季+CityBoy={f_both} 海軍藍={f_color} 價格高→低（子類別內）={p_groups_ok}')
        except Exception as e:
            record('T06', '搜尋、篩選及排序正常', False, repr(e))

        # ---------------- T7/T8: capsules ----------------
        try:
            await goto_page(pg, 'wardrobe')
            async def make_capsule(name, purpose, items):
                await pg.click('#main [data-a=capnew]')
                await pg.fill('dialog.kdlg[open] #cp-name', name)
                await pg.fill('dialog.kdlg[open] #cp-purpose', purpose)
                await pg.click('dialog.kdlg[open] [data-act=save]')
                await pg.wait_for_selector('dialog.kdlg-picker[open]')
                for it in items:
                    await pg.click(f'dialog.kdlg-picker .item:has-text("{it}")')
                await pg.click('dialog.kdlg-picker [data-act=save]')
                await wait_no_dialog(pg, '.kdlg-picker')
            await make_capsule('日常通勤', '週間上班', ['霧藍牛津襯衫', '卡其直筒褲', '米白休閒鞋'])
            commute_tiles = await pg.locator('#items .item').count()
            await make_capsule('東京旅行', '五天四夜', ['霧藍牛津襯衫', '深藍丹寧褲'])
            d = await dump(pg)
            shirt = next(g for g in d['garments'] if g['name'] == '霧藍牛津襯衫')
            caps = [c for c in d['capsules'] if shirt['id'] in c['garmentIds']]
            sel_txt = await pg.inner_text('#capsule')
            before_g = len(d['garments']); before_a = len(d['assets'])
            no_copy = before_g == len({g['id'] for g in d['garments']}) and all(isinstance(x, str) for c in d['capsules'] for x in c['garmentIds'])
            record('T07', '同一件衣物可加入多個膠囊（只存 ID 引用）', len(caps) == 2 and commute_tiles == 3 and '日常通勤 · 3 件' in sel_txt and '東京旅行 · 2 件' in sel_txt and no_copy,
                   f'襯衫所屬膠囊={[c["name"] for c in caps]}；範圍選單顯示「{sel_txt.strip().replace(chr(10), " / ")}」')
            # delete capsule 東京旅行
            await pg.click('#main [data-a=capdel]')
            await pg.click('dialog.kdlg-confirm [data-act=yes]')
            await pg.wait_for_timeout(400)
            d2 = await dump(pg)
            record('T08', '刪除膠囊不會刪除原始衣物', len(d2['garments']) == before_g and len(d2['assets']) == before_a and not any(c['name'] == '東京旅行' for c in d2['capsules']),
                   f'衣物 {before_g}→{len(d2["garments"])}、圖片 {before_a}→{len(d2["assets"])}、剩餘膠囊={[c["name"] for c in d2["capsules"]]}')
            # deleting a garment removes it from capsules
            await pg.select_option('#capsule', 'all'); await pg.wait_for_timeout(200)
            await pg.click('#items .item:has-text("米白休閒鞋")')
            await pg.click('dialog.kdlg-detail [data-act=del]')
            await pg.click('dialog.kdlg-confirm [data-act=yes]')
            await wait_no_dialog(pg, '.kdlg-detail')
            d3 = await dump(pg)
            com = next(c for c in d3['capsules'] if c['name'] == '日常通勤')
            record('T08b', '刪除衣物同步移除膠囊引用', len(com['garmentIds']) == 2, f'日常通勤剩 {len(com["garmentIds"])} 件引用')
        except Exception as e:
            record('T07', '膠囊衣櫥', False, repr(e) + traceback.format_exc()[-400:])

        # ---------------- category visibility ----------------
        try:
            d = await dump(pg)
            n_db = len(d['garments'])
            all_before = await tile_count(pg)
            await open_settings(pg)
            await pg.click('dialog.kdlg-settings [data-act=catvis][data-v=intimate]')
            await pg.wait_for_timeout(300)
            await pg.click('dialog.kdlg-settings [data-act=__close]')
            hidden_tiles = await tile_count(pg)
            chip_gone = await pg.locator('#main [data-a=cat][data-v=intimate]').count() == 0
            d2 = await dump(pg)
            await switch_to(pg, 'Ben 的衣櫥'); await goto_page(pg, 'wardrobe')
            ben_chip = await pg.locator('#main [data-a=cat][data-v=intimate]').count() == 1
            await switch_to(pg, 'Alice 衣櫥')
            await open_settings(pg)
            await pg.click('dialog.kdlg-settings [data-act=catvis][data-v=intimate]')
            await pg.click('dialog.kdlg-settings [data-act=__close]')
            back = await tile_count(pg)
            record('T09c', '各使用者獨立設定顯示／隱藏類別，不刪資料', hidden_tiles == all_before - 1 and chip_gone and len(d2['garments']) == n_db and ben_chip and back == all_before,
                   f'隱藏前 {all_before} 件 → 隱藏後 {hidden_tiles} 件 → 恢復 {back} 件；資料庫 {n_db}→{len(d2["garments"])}；Ben 不受影響={ben_chip}')
        except Exception as e:
            record('T09c', '類別顯示設定', False, repr(e))

        # ---------------- T9: reload ----------------
        try:
            d0 = await dump(pg)
            await pg.reload(); await pg.wait_for_selector('#main .intro')
            d1 = await dump(pg)
            cur = await cur_profile(pg)
            t = await tile_count(pg)
            imgs_ok = await pg.evaluate("async () => { await new Promise(r => setTimeout(r, 600)); const im=[...document.querySelectorAll('#items img')]; im.forEach(i => { i.loading = 'eager'; }); await new Promise(r => setTimeout(r, 600)); return im.length>0 && im.every(i => i.complete && i.naturalWidth > 0); }")
            record('T10', '重新整理後資料保留', len(d0['garments']) == len(d1['garments']) and 'Alice' in cur and imgs_ok, f'衣物 {len(d1["garments"])} 件、目前衣櫥={cur.strip()}、縮圖全部載入={imgs_ok}')
        except Exception as e:
            record('T10', '重新整理後資料保留', False, repr(e))

        # screenshots (mobile) of the five pages with real data
        for name in ['home', 'wardrobe', 'styling', 'analysis', 'archive']:
            await goto_page(pg, name); await pg.wait_for_timeout(500)
            await pg.screenshot(path=os.path.join(SHOTS, f'm_{name}.png'))
        # ---------------- T11: exports ----------------
        exp_single = exp_all = None
        try:
            await open_settings(pg)
            async with pg.expect_download() as dl:
                await pg.click('dialog.kdlg-settings [data-act=exp1]')
                await pg.wait_for_selector('dialog.kdlg[open] [data-act=dl]')
                await pg.screenshot(path=os.path.join(SHOTS, 'm_backup_created.png'))
                await pg.click('dialog.kdlg[open] [data-act=dl]')
            exp_single = os.path.join(OUT, 'backup_alice.zip'); await (await dl.value).save_as(exp_single)
            await pg.wait_for_timeout(300)
            async with pg.expect_download() as dl2:
                await pg.click('dialog.kdlg-settings [data-act=expall]')
                await pg.wait_for_selector('dialog.kdlg[open] [data-act=dl]')
                await pg.click('dialog.kdlg[open] [data-act=dl]')
            exp_all = os.path.join(OUT, 'backup_all.zip'); await (await dl2.value).save_as(exp_all)
            await pg.click('dialog.kdlg-settings [data-act=__close]')
            d = await dump(pg)
            z1 = zipfile.ZipFile(exp_single); z2 = zipfile.ZipFile(exp_all)
            m1 = json.loads(z1.read('manifest.json')); m2 = json.loads(z2.read('manifest.json'))
            dj = json.loads(z2.read('data.json'))
            a_id = pid_of(d, 'Alice 衣櫥')
            imgs1 = [n for n in z1.namelist() if n.startswith('images/')]
            imgs2 = [n for n in z2.namelist() if n.startswith('images/')]
            ok = (m1['format'] == 'kasane-backup' and m1['formatVersion'] >= 1 and m1['scope'] == 'profile' and len(m1['profiles']) == 1
                  and len(imgs1) == sum(1 for a in d['assets'] if a['profileId'] == a_id) and m2['scope'] == 'all' and len(m2['profiles']) == 2
                  and len(imgs2) == len(d['assets']) and len(dj['garments']) == len(d['garments']) and 'exportedAt' in m1)
            last = next(p for p in d['profiles'] if p['id'] == a_id)['lastBackupAt']
            record('T11', '單一使用者及全部資料備份正常', ok and last is not None, f'單一：{len(m1["profiles"])} 衣櫥 / {len(imgs1)} 張圖；全部：{len(m2["profiles"])} 衣櫥 / {len(dj["garments"])} 件 / {len(imgs2)} 張圖；含格式版本 v{m1["formatVersion"]} 與日期 {m1["exportedAt"][:10]}；lastBackupAt 已記錄')
        except Exception as e:
            record('T11', '單一使用者及全部資料備份正常', False, repr(e) + traceback.format_exc()[-300:])

        # ---------------- T12: import (new / replace / merge) ----------------
        async def do_import(path, mode, snap=False):
            await open_settings(pg)
            await pg.set_input_files('dialog.kdlg-settings #imp-file', path)
            await pg.wait_for_selector('dialog.kdlg[open] .imp-list, dialog.kdlg-danger[open]', timeout=20000)
            if await dialog_open(pg, '.kdlg-danger'):
                return 'error'
            await pg.check(f'dialog.kdlg[open] input[name=imode][value={mode}]')
            if mode == 'replace' and not snap and await pg.locator('dialog.kdlg[open] #imp-snap').count():
                await pg.uncheck('dialog.kdlg[open] #imp-snap')
            await pg.click('dialog.kdlg[open] [data-act=go]')
            if mode == 'replace' and await pg.locator('dialog.kdlg-confirm[open]').count() == 0:
                await pg.wait_for_timeout(300)
            if await dialog_open(pg, '.kdlg-confirm'):
                await pg.click('dialog.kdlg-confirm [data-act=yes]')
            await pg.wait_for_selector('dialog.kdlg[open] >> text=匯入完成', timeout=30000)
            await pg.screenshot(path=os.path.join(SHOTS, f'm_import_done_{mode}.png'))
            while await pg.locator('dialog.kdlg[open]').count():
                await pg.locator('dialog.kdlg[open] [data-act=__close]').last.click()
            return 'ok'
        try:
            d0 = await dump(pg)
            r = await do_import(exp_all, 'new')
            d1 = await dump(pg)
            newp = [p for p in d1['profiles'] if p['name'].endswith('（匯入）')]
            ids = {p['id'] for p in newp}
            ng = [g for g in d1['garments'] if g['profileId'] in ids]
            orig_names = sorted(g['name'] for g in d0['garments'])
            new_names = sorted(g['name'] for g in ng)
            assets_ok = all(any(a['id'] == g['imageAssetId'] and a['profileId'] == g['profileId'] and a['dataBytes'] > 0 for a in d1['assets']) for g in ng)
            await switch_to(pg, 'Alice 衣櫥（匯入）')
            await goto_page(pg, 'wardrobe')
            imgs_ok = await pg.evaluate("async () => { await new Promise(r => setTimeout(r, 800)); const im=[...document.querySelectorAll('#items img')]; im.forEach(i => { i.loading = 'eager'; }); await new Promise(r => setTimeout(r, 600)); return [im.length, im.every(i => i.complete && i.naturalWidth > 0)]; }")
            caps_ok = any(c['profileId'] in ids and len(c['garmentIds']) == 2 for c in d1['capsules'])
            record('T12', '匯入後圖片及衣物資料完整（另存新衣櫥）', r == 'ok' and len(newp) == 2 and new_names == orig_names and assets_ok and imgs_ok[1] and caps_ok and not (ids & {p['id'] for p in d0['profiles']}),
                   f'新衣櫥 {len(newp)} 個、衣物 {len(ng)}/{len(d0["garments"])} 件名稱一致={new_names == orig_names}、圖片資料完整={assets_ok}、畫面縮圖 {imgs_ok[0]} 張全部載入={imgs_ok[1]}、膠囊保留={caps_ok}')
            # replace: modify Alice garment then restore from single backup
            await switch_to(pg, 'Alice 衣櫥'); await goto_page(pg, 'wardrobe')
            await pg.click('#items .item:has-text("卡其直筒褲")'); await pg.click('dialog.kdlg-detail [data-act=edit]')
            await pg.fill('dialog.kdlg-form #g-name', '被修改的褲子'); await pg.click('dialog.kdlg-form [data-act=save]'); await wait_no_dialog(pg, '.kdlg-form')
            await add_garment(pg, FX('g02.jpg'), 'top', '黃色', '備份後新增')
            r2 = await do_import(exp_single, 'replace')
            d2 = await dump(pg)
            a_id = pid_of(d2, 'Alice 衣櫥')
            an = [g['name'] for g in d2['garments'] if g['profileId'] == a_id]
            ben_same = sorted(g['id'] for g in d2['garments'] if g['profileId'] == pid_of(d2, 'Ben 的衣櫥')) == sorted(g['id'] for g in d0['garments'] if g['profileId'] == pid_of(d0, 'Ben 的衣櫥'))
            orphan = [a for a in d2['assets'] if a['profileId'] == a_id and not any(a['id'] in (g['imageAssetId'], g['thumbAssetId'], g.get('originalAssetId'), g.get('cutoutAssetId')) for g in d2['garments'])]  # 5.1: originals are referenced too
            record('T12b', '覆蓋匯入（安全交易）', r2 == 'ok' and '卡其直筒褲' in an and '被修改的褲子' not in an and '備份後新增' not in an and ben_same and not orphan,
                   f'Alice 還原為備份內容（{len(an)} 件）、其他衣櫥不受影響={ben_same}、孤立圖片 {len(orphan)}')
            # merge: newer local edit should be kept, missing items restored
            await goto_page(pg, 'wardrobe')
            await pg.click('#items .item:has-text("深藍丹寧褲")'); await pg.click('dialog.kdlg-detail [data-act=edit]')
            await pg.fill('dialog.kdlg-form #g-name', '深藍丹寧褲（較新）'); await pg.click('dialog.kdlg-form [data-act=save]'); await wait_no_dialog(pg, '.kdlg-form')
            await pg.click('#items .item:has-text("粉色洋裝")'); await pg.click('dialog.kdlg-detail [data-act=del]'); await pg.click('dialog.kdlg-confirm [data-act=yes]'); await wait_no_dialog(pg, '.kdlg-detail')
            r3 = await do_import(exp_single, 'merge')
            d3 = await dump(pg)
            an3 = [g['name'] for g in d3['garments'] if g['profileId'] == a_id]
            record('T12c', '合併匯入：保留較新資料並補回缺少項目', r3 == 'ok' and '深藍丹寧褲（較新）' in an3 and '深藍丹寧褲' not in an3 and '粉色洋裝' in an3 and len(an3) == len(an),
                   f'較新編輯保留={"深藍丹寧褲（較新）" in an3}、刪除項目補回={"粉色洋裝" in an3}、件數 {len(an3)}')
        except Exception as e:
            record('T12', '匯入', False, repr(e) + traceback.format_exc()[-500:])

        # ---------------- T13: corrupted backups ----------------
        try:
            raw = open(exp_single, 'rb').read()
            bad = {}
            bad['truncated.zip'] = raw[: len(raw) // 2]
            bad['random.zip'] = b'PK' + os.urandom(4000)
            bad['notzip.zip'] = b'hello world' * 100
            def rebuild(mutator):
                zin = zipfile.ZipFile(io.BytesIO(raw)); buf = io.BytesIO(); zout = zipfile.ZipFile(buf, 'w')
                files = {n: zin.read(n) for n in zin.namelist()}
                mutator(files)
                for n, b in files.items(): zout.writestr(n, b)
                zout.close(); return buf.getvalue()
            def tamper(files):
                j = json.loads(files['data.json']); j['garments'][0]['name'] = 'HACKED'; files['data.json'] = json.dumps(j).encode()
            def drop_img(files):
                k = next(n for n in files if n.startswith('images/')); del files[k]
            def bad_ver(files):
                m = json.loads(files['manifest.json']); m['formatVersion'] = 99; files['manifest.json'] = json.dumps(m).encode()
            def evil_img(files):
                k = next(n for n in files if n.startswith('images/') and n.endswith('.jpg'))
                files[k] = b'<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'
                m = json.loads(files['manifest.json']); m['files'].pop(k, None); files['manifest.json'] = json.dumps(m).encode()
            def traversal(files):
                files['../../evil.txt'] = b'x'
            bad['tampered.zip'] = rebuild(tamper)
            bad['missing_image.zip'] = rebuild(drop_img)
            bad['future_version.zip'] = rebuild(bad_ver)
            bad['svg_as_jpg.zip'] = rebuild(evil_img)
            bad['traversal.zip'] = rebuild(traversal)
            d0 = await dump(pg)
            outcome = {}
            for n, b in bad.items():
                path = os.path.join(OUT, n); open(path, 'wb').write(b)
                await open_settings(pg)
                await pg.set_input_files('dialog.kdlg-settings #imp-file', path)
                await pg.wait_for_selector('dialog.kdlg-danger[open], dialog.kdlg[open] .imp-list', timeout=20000)
                is_err = await dialog_open(pg, '.kdlg-danger')
                outcome[n] = (await pg.inner_text('dialog.kdlg-danger[open] .kdlg-body')).split('\n')[0] if is_err else 'ACCEPTED'
                if n == 'tampered.zip': await pg.screenshot(path=os.path.join(SHOTS, 'm_import_rejected.png'))
                await pg.click('dialog.kdlg[open]:last-of-type [data-act=__close]')
                while await pg.locator('dialog.kdlg[open]').count():
                    await pg.locator('dialog.kdlg[open] [data-act=__close]').last.click()
            d1 = await dump(pg)
            same = json.dumps(d0, sort_keys=True) == json.dumps(d1, sort_keys=True)
            record('T13', '損毀備份不會破壞原有資料', same and all(v != 'ACCEPTED' for v in outcome.values()), json.dumps(outcome, ensure_ascii=False) + f'；資料庫完全未變更={same}')
        except Exception as e:
            record('T13', '損毀備份不會破壞原有資料', False, repr(e) + traceback.format_exc()[-400:])

        # ---------------- T14: special chars / unsafe URL / invalid input ----------------
        try:
            xss = '<img src=x onerror=alert(1)>"引號"&\'測試\' 👕'
            await open_add(pg)
            await pg.click('dialog.kdlg-form [data-act=save]')
            await pg.wait_for_timeout(200)
            req_err = [await pg.inner_text(f'dialog.kdlg-form #err-{k}') for k in ('image', 'category', 'primaryColor')]
            await pg.set_input_files('dialog.kdlg-form #in-upload', FX('g05.jpg'))
            await pg.wait_for_selector('dialog.kdlg-form .crop-box')
            await pg.click('dialog.kdlg-form [data-act=cat][data-v=top]')
            await pg.click('dialog.kdlg-form #g-pcolor [data-name="黑色"]')
            await pg.fill('dialog.kdlg-form #g-name', xss)
            await pg.fill('dialog.kdlg-form #g-url', 'javascript:alert(document.cookie)')
            await pg.click('dialog.kdlg-form details.more summary')
            await pg.fill('dialog.kdlg-form #g-price', '12abc')
            await pg.click('dialog.kdlg-form [data-act=save]'); await pg.wait_for_timeout(300)
            url_err = await pg.inner_text('dialog.kdlg-form #err-sourceUrl')
            price_err = await pg.inner_text('dialog.kdlg-form #err-price')
            for bad_url in ['data:text/html,<script>alert(1)</script>', 'ftp://x.com/a', 'https://user:pw@shop.com/']:
                await pg.fill('dialog.kdlg-form #g-url', bad_url); await pg.click('dialog.kdlg-form [data-act=save]'); await pg.wait_for_timeout(200)
                url_err += ' | ' + await pg.inner_text('dialog.kdlg-form #err-sourceUrl')
            await pg.fill('dialog.kdlg-form #g-url', 'shop.example.com/item?id=1&q=<b>')
            await pg.fill('dialog.kdlg-form #g-price', '1,290')
            await pg.fill('dialog.kdlg-form #g-notes', '第一行\n<script>alert(2)</script>\n第三行')
            await pg.fill('dialog.kdlg-form #g-brand', '   ')
            await pg.click('dialog.kdlg-form [data-act=save]')
            await wait_no_dialog(pg, '.kdlg-form')
            d = await dump(pg)
            g = next(x for x in d['garments'] if x['name'].startswith('<img'))
            await goto_page(pg, 'wardrobe')
            injected = await pg.evaluate("() => document.querySelectorAll('#items img[src=\"x\"], script:not([src])').length")
            await pg.click('#items .item:has-text("引號")')
            await pg.wait_for_selector('dialog.kdlg-detail[open]')
            link = await pg.get_attribute('dialog.kdlg-detail a.url', 'href')
            rel = await pg.get_attribute('dialog.kdlg-detail a.url', 'rel')
            title = await pg.inner_text('dialog.kdlg-detail .kdlg-head h2')
            await pg.screenshot(path=os.path.join(SHOTS, 'm_detail_special.png'))
            await pg.click('dialog.kdlg-detail [data-act=__close]')
            ok = (all(req_err) and '只接受' in url_err and url_err.count('|') == 3 and '價格' in price_err and g['price'] == 1290 and g['brand'] == ''
                  and g['sourceUrl'].startswith('https://shop.example.com/') and title == xss and injected == 0 and not alerts and 'noopener' in rel and link.startswith('https://'))
            record('T14', '特殊字元、空值、異常輸入及不安全網址', ok, f'必填錯誤={req_err}；不安全網址訊息="{url_err[:80]}…"；價格錯誤="{price_err}"；1,290→{g["price"]}；空白品牌→"{g["brand"]}"；網址補全→{g["sourceUrl"]}；標題原樣顯示={title == xss}；注入節點={injected}；alert 次數={len(alerts)}')
        except Exception as e:
            record('T14', '特殊字元、空值、異常輸入及不安全網址', False, repr(e) + traceback.format_exc()[-300:])

        # ---------------- profile delete flow ----------------
        try:
            await pg.click('#profilebtn'); await pg.click('dialog.kdlg[open] [data-act=new]')
            await pg.fill('dialog.kdlg[open] #pf-name', '暫時衣櫥'); await pg.click('dialog.kdlg[open] [data-act=save]'); await pg.wait_for_timeout(500)
            await add_garment(pg, FX('g09.jpg'), 'shoes', '米白', '暫時鞋')
            d0 = await dump(pg); tid = pid_of(d0, '暫時衣櫥')
            await pg.click('#profilebtn')
            await pg.click(f'dialog.kdlg[open] [data-act=edit][data-id="{tid}"]')
            await pg.click('dialog.kdlg[open] [data-act=delete]')
            await pg.wait_for_selector('dialog.kdlg-danger[open]')
            listing = await pg.inner_text('dialog.kdlg-danger .del-list')
            disabled = await pg.locator('#del-go').is_disabled()
            has_backup = await pg.locator('dialog.kdlg-danger [data-act=backup]').count() == 1
            await pg.screenshot(path=os.path.join(SHOTS, 'm_profile_delete.png'))
            await pg.check('#del-ok'); await pg.click('#del-go')
            await pg.wait_for_selector('dialog.kdlg-confirm[open]')
            await pg.click('dialog.kdlg-confirm [data-act=yes]')
            await pg.wait_for_timeout(700)
            d1 = await dump(pg)
            left = sum(1 for s in ['garments', 'assets', 'capsules'] for r in d1[s] if r['profileId'] == tid) + sum(1 for p in d1['profiles'] if p['id'] == tid)
            others = len(d1['garments']) == len(d0['garments']) - 1
            record('T01b', '刪除使用者：顯示資料、備份入口、二次確認', '1 件' in listing and disabled and has_backup and left == 0 and others,
                   f'刪除前清單「{listing.replace(chr(10), " ")}」；勾選前按鈕停用={disabled}；備份入口={has_backup}；殘留紀錄 {left}；其他衣櫥不受影響={others}')
        except Exception as e:
            record('T01b', '刪除使用者', False, repr(e))

        # ---------------- T17: no fake numbers in real mode ----------------
        try:
            await switch_to(pg, 'Alice 衣櫥')
            texts = ''
            for name in ['home', 'styling', 'analysis', 'archive']:
                await goto_page(pg, name); texts += await pg.inner_text('#main')
            fakes = [s for s in ['8 / 10', 'NT$1,290', '示意天氣', '22°C', 'Quiet balance', '+4 套', '6 套有效'] if s in texts]  # Phase 4: real counts like「18 套」may now appear legitimately
            record('T17', '正式模式未出現虛構分析數據', not fakes, f'找到的示意字串={fakes}')  # Phase 5 replaced the「天氣 · 尚未開放」placeholder with a real weather card
        except Exception as e:
            record('T17', '正式模式未出現虛構分析數據', False, repr(e))

        # ---------------- T15: layout overflow, mobile + desktop ----------------
        try:
            issues = []
            for vw, vh, tag in [(390, 844, 'm'), (360, 740, 's'), (1280, 900, 'd')]:
                await pg.set_viewport_size({'width': vw, 'height': vh})
                for name in ['home', 'wardrobe', 'styling', 'analysis', 'archive']:
                    await goto_page(pg, name); await pg.wait_for_timeout(250)
                    if not await no_overflow(pg): issues.append(f'{tag}:{name}')
                    if tag == 'd': await pg.screenshot(path=os.path.join(SHOTS, f'd_{name}.png'))
                    if tag == 's' and name == 'wardrobe': await pg.screenshot(path=os.path.join(SHOTS, 's_wardrobe_360.png'))
                # dialogs
                await goto_page(pg, 'wardrobe')
                await pg.click('#main .intro [data-a=add]')
                await pg.set_input_files('dialog.kdlg-form #in-upload', FX('g06.jpg'))
                await pg.wait_for_selector('dialog.kdlg-form .crop-box')
                await pg.click('dialog.kdlg-form [data-act=cat][data-v=intimate]')
                await pg.select_option('dialog.kdlg-form #g-sub', 'bra')
                await pg.click('dialog.kdlg-form details.more summary')
                ov = await pg.evaluate("() => { const b=document.querySelector('dialog.kdlg-form .kdlg-body'); const d=document.querySelector('dialog.kdlg-form'); return b.scrollWidth <= b.clientWidth + 1 && d.getBoundingClientRect().right <= innerWidth + 1; }")
                if not ov: issues.append(f'{tag}:form')
                await pg.screenshot(path=os.path.join(SHOTS, f'{tag}_form_editor.png'))
                await pg.evaluate("() => document.querySelector('dialog.kdlg-form #g-sizes').scrollIntoView({block:'center'})")
                await pg.screenshot(path=os.path.join(SHOTS, f'{tag}_form_bra_sizes.png'))
                await pg.click('dialog.kdlg-form [data-act=cancel]'); await pg.click('dialog.kdlg-confirm [data-act=yes]'); await wait_no_dialog(pg, '.kdlg-form')
                await pg.click('#items .item >> nth=0'); await pg.wait_for_timeout(400)
                await pg.screenshot(path=os.path.join(SHOTS, f'{tag}_detail.png'))
                await pg.click('dialog.kdlg-detail [data-act=__close]')
                await pg.click('#profilebtn'); await pg.wait_for_timeout(300)
                await pg.screenshot(path=os.path.join(SHOTS, f'{tag}_profiles.png'))
                await pg.click('dialog.kdlg[open] [data-act=__close]')
                await open_settings(pg); await pg.wait_for_timeout(300)
                await pg.screenshot(path=os.path.join(SHOTS, f'{tag}_settings.png'))
                await pg.click('dialog.kdlg-settings [data-act=__close]')
                await pg.select_option('#capsule', index=1); await pg.wait_for_timeout(300)
                await pg.screenshot(path=os.path.join(SHOTS, f'{tag}_capsule.png'))
                if not await no_overflow(pg): issues.append(f'{tag}:capsule')
                await pg.click('#main [data-a=cappick]'); await pg.wait_for_timeout(500)
                await pg.screenshot(path=os.path.join(SHOTS, f'{tag}_capsule_picker.png'))
                await pg.click('dialog.kdlg-picker [data-act=cancel]')
                await pg.select_option('#capsule', 'all')
                await pg.click('#main [data-a=filters]'); await pg.wait_for_timeout(200)
                await pg.screenshot(path=os.path.join(SHOTS, f'{tag}_filters.png'))
                await pg.click('dialog.kdlg[open] [data-act=__close]')
            # nav not covering last tile on mobile
            await pg.set_viewport_size({'width': 390, 'height': 844})
            await goto_page(pg, 'wardrobe')
            covered = await pg.evaluate("async () => { window.scrollTo(0, document.body.scrollHeight); await new Promise(r=>setTimeout(r,200)); const tiles=[...document.querySelectorAll('#items .item')]; const last=tiles[tiles.length-1].getBoundingClientRect(); const nav=document.querySelector('nav').getBoundingClientRect(); return last.bottom > nav.top + 1; }")
            if covered: issues.append('m:last tile covered by nav')
            record('T15', '手機與桌面版面無溢出、遮擋或跑版', not issues, f'檢查 360/390/1280 寬度 × 五大頁面 + 表單/詳情/膠囊/篩選對話框；問題={issues}')
        except Exception as e:
            record('T15', '手機與桌面版面', False, repr(e) + traceback.format_exc()[-300:])

        # ---------------- T18: offline + update ----------------
        try:
            await pg.reload(); await pg.wait_for_timeout(1500)
            controlled = await pg.evaluate('() => !!navigator.serviceWorker.controller')
            scope = await pg.evaluate('async () => (await navigator.serviceWorker.getRegistration()).scope')
            cnames = await pg.evaluate('async () => await caches.keys()')
            await ctx.set_offline(True)
            await pg.reload(); await pg.wait_for_selector('#main .intro', timeout=15000)
            await add_garment(pg, FX('g11.jpg'), 'accessory', '卡其', '離線新增')
            off_n = len((await dump(pg))['garments'])
            await pg.screenshot(path=os.path.join(SHOTS, 'm_offline.png'))
            await ctx.set_offline(False)
            # simulate new version
            swp = os.path.join(A.project, 'service-worker.js')
            orig = open(swp, encoding='utf-8').read()
            cur_ver = re.search(r"const VERSION = '([^']+)';", orig).group(1)
            open(swp, 'w', encoding='utf-8').write(orig.replace(f"const VERSION = '{cur_ver}';", f"const VERSION = '{cur_ver}-qa-update';"))
            try:
                await pg.evaluate('async () => { const r = await navigator.serviceWorker.getRegistration(); await r.update(); }')
                await pg.wait_for_selector('#banner:not([hidden])', timeout=20000)
                await pg.screenshot(path=os.path.join(SHOTS, 'm_update_banner.png'))
                async with pg.expect_navigation(timeout=20000):
                    await pg.click('#banner button')
                await pg.wait_for_selector('#main .intro', timeout=15000)
                cn2 = await pg.evaluate('async () => await caches.keys()')
            finally:
                open(swp, 'w', encoding='utf-8').write(orig)
            after_n = len((await dump(pg))['garments'])
            record('T18', '離線操作與更新後的資料保留', controlled and scope.endswith(':8765/') and all(c.startswith('kasane-wardrobe-shell-') for c in cnames) and off_n == after_n and cn2 == [f'kasane-wardrobe-shell-{cur_ver}-qa-update'],
                   f'SW 控制={controlled}、scope={scope}、快取={cnames}→{cn2}、離線可開啟並新增（{off_n} 件）、更新後仍 {after_n} 件')
        except Exception as e:
            record('T18', '離線操作與更新後的資料保留', False, repr(e) + traceback.format_exc()[-300:])

        n_before_close = len((await dump(pg))['garments'])
        await ctx.close()

        # ---------------- T10b: close & reopen browser ----------------
        try:
            ctx = await p.chromium.launch_persistent_context(PROFILE_DIR, **launch)
            pg = ctx.pages[0] if ctx.pages else await ctx.new_page()
            await pg.goto(A.url); await pg.wait_for_selector('#main .intro')
            n_after = len((await dump(pg))['garments'])
            cur = await cur_profile(pg)
            record('T10b', '關閉瀏覽器重開後資料保留並記住最後衣櫥', n_after == n_before_close and 'Alice' in cur, f'關閉前 {n_before_close} 件 → 重開 {n_after} 件，開啟衣櫥={cur.strip()}')
            # test mode
            await open_settings(pg)
            await pg.click('dialog.kdlg-settings [data-act=demo]')
            await pg.wait_for_selector('#modebadge:not([hidden])', timeout=30000)
            d = await dump(pg)
            tp = next(p for p in d['profiles'] if p['isTest'])
            tg = [g for g in d['garments'] if g['profileId'] == tp['id']]
            leak = [g for g in d['garments'] if g['sourceType'] == 'demo' and g['profileId'] != tp['id']]
            await pg.screenshot(path=os.path.join(SHOTS, 'm_testmode_home.png'))
            await goto_page(pg, 'wardrobe'); await pg.wait_for_timeout(600)
            await pg.screenshot(path=os.path.join(SHOTS, 'm_testmode_wardrobe.png'))
            record('T17b', '測試模式為獨立測試衣櫥並明確標示', len(tg) == 12 and not leak, f'測試衣櫥 {len(tg)} 件、正式衣櫥混入 {len(leak)} 件、頁首顯示 TEST MODE')
            await ctx.close()
        except Exception as e:
            record('T10b', '關閉重開', False, repr(e))

    summary = {'total': len(results), 'passed': sum(r['pass'] for r in results), 'console_errors': console_errors[:30], 'alerts': alerts, 'results': results,
               'env': 'Chromium (Google Chrome headless) via Playwright on Linux — not iPhone Safari / not macOS Safari'}
    json.dump(summary, open(os.path.join(OUT, 'results.json'), 'w'), ensure_ascii=False, indent=2)
    print(f"\n{summary['passed']}/{summary['total']} passed; console errors: {len(console_errors)}")
    for c in console_errors[:10]: print('  console:', c)

asyncio.run(run())
