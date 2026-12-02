"""KASANE. Phase 4 — smart capsule wardrobe engine: UI / data / performance / upgrade tests (Chromium via Playwright).

Usage (from project root):
  python3 -m http.server 8765 --bind 127.0.0.1 &
  python3 tests/make_fixtures.py /tmp/kasane-fixtures
  python3 tests/e2e_p4_test.py --fixtures /tmp/kasane-fixtures --out /tmp/kasane-qa-p4 --p32 /path/to/KASANE_Phase3_v0.2 --chrome /usr/bin/google-chrome
"""
import argparse, asyncio, hashlib, io, json, os, re, shutil, subprocess, sys, time, traceback, zipfile
from playwright.async_api import async_playwright

ap = argparse.ArgumentParser()
ap.add_argument('--port', type=int, default=8765)
ap.add_argument('--fixtures', required=True)
ap.add_argument('--out', required=True)
ap.add_argument('--p32', required=True, help='folder of the Phase 3 v0.2 release (upgrade test)')
ap.add_argument('--chrome', default='')
ap.add_argument('--project', default=os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
A = ap.parse_args()
URL = f'http://127.0.0.1:{A.port}/'
FX = lambda n: os.path.join(A.fixtures, n)
OUT = A.out; os.makedirs(OUT, exist_ok=True)
SHOTS = os.path.join(OUT, 'screens'); os.makedirs(SHOTS, exist_ok=True)
COMPAT = os.path.join(A.project, 'tests', 'compat')
results, console_errors, perf = [], [], {}

def record(tid, name, ok, detail=''):
    results.append({'id': tid, 'name': name, 'pass': bool(ok), 'detail': detail})
    print(('PASS ' if ok else 'FAIL ') + f'[{tid}] {name} — {detail}')

IDB_DUMP = """async () => {
  const db = await new Promise((r, j) => { const q = indexedDB.open('kasane-wardrobe'); q.onsuccess = () => r(q.result); q.onerror = () => j(q.error); });
  const get = (s) => new Promise((r) => { const t = db.transaction(s).objectStore(s).getAll(); t.onsuccess = () => r(t.result); });
  const out = { version: db.version };
  for (const s of ['profiles','garments','assets','capsules','outfits','wearLogs','wishlist','styleRules']) out[s] = (await get(s)).map((x) => { const { data, ...rest } = x; return { ...rest, dataBytes: data ? (data.byteLength || data.size || 0) : 0 }; });
  db.close(); return out;
}"""
# Engine computed independently inside the page from the raw IndexedDB records (same module, no UI).
ENGINE_FOR = """async ([pid, opts]) => {
  const eng = await import('./js/engine/engine.js');
  const db = await import('./js/db.js');
  const [garments, capsules, profile] = await Promise.all([db.listGarments(pid), db.listCapsules(pid), db.getProfile(pid)]);
  const r = eng.analyze({ garments, capsules, hiddenCategories: profile.settings.hiddenCategories, options: { profileId: pid, ...(opts || {}) } });
  return { counts: r.counts, participating: r.participating };
}"""
SIM_FOR = """async ([pid, wishIds]) => {
  const gaps = await import('./js/engine/gaps.js');
  const db = await import('./js/db.js');
  const [garments, capsules, profile, wl] = await Promise.all([db.listGarments(pid), db.listCapsules(pid), db.getProfile(pid), db.listWishlist(pid)]);
  const cands = wl.filter((w) => wishIds.includes(w.id)).map(gaps.wishToGarment);
  const r = gaps.simulatePurchase({ garments, capsules, hiddenCategories: profile.settings.hiddenCategories, options: { profileId: pid } }, cands);
  return { before: r.before.valid, after: r.after.valid, delta: r.delta };
}"""

def launch_opts(w=1280, h=900):
    o = dict(args=['--no-sandbox'], accept_downloads=True, viewport={'width': w, 'height': h}, device_scale_factor=1, locale='zh-TW')
    if A.chrome: o['executable_path'] = A.chrome
    return o
def attach(pg):
    pg.on('console', lambda m: console_errors.append(m.text) if m.type == 'error' and 'favicon' not in m.text else None)
    pg.on('pageerror', lambda e: console_errors.append('PAGEERROR ' + str(e)))
async def dump(pg): return await pg.evaluate(IDB_DUMP)
def by(d, store, **kw): return [r for r in d[store] if all(r.get(k) == v for k, v in kw.items())]
def one(d, store, **kw): return by(d, store, **kw)[0]
def pid(d, name): return one(d, 'profiles', name=name)['id']

async def close_all(pg):
    for _ in range(8):
        if not await pg.locator('dialog.kdlg[open]').count(): return
        await pg.locator('dialog.kdlg[open] [data-act=__close]').last.click(); await pg.wait_for_timeout(80)
        if await pg.locator('dialog.kdlg-confirm[open]').count(): await pg.click('dialog.kdlg-confirm [data-act=yes]')
async def confirm_if(pg):
    await pg.wait_for_timeout(200)
    if await pg.locator('dialog.kdlg-confirm[open]').count(): await pg.click('dialog.kdlg-confirm [data-act=yes]'); await pg.wait_for_timeout(300)
async def goto_page(pg, name): await close_all(pg); await pg.click(f'nav [data-a=go][data-v={name}]'); await pg.wait_for_timeout(200)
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
    await pg.wait_for_timeout(400)
async def add_garment(pg, file, cat, color, name, sub=None):
    await goto_page(pg, 'wardrobe'); await pg.click('#main .intro [data-a=add]'); await pg.wait_for_selector('dialog.kdlg-form[open]')
    await pg.set_input_files('dialog.kdlg-form #in-upload', file); await pg.wait_for_selector('dialog.kdlg-form .crop-box', timeout=15000)
    await pg.click(f'dialog.kdlg-form [data-act=cat][data-v={cat}]')
    if sub: await pg.select_option('dialog.kdlg-form #g-sub', sub)
    await pg.click(f'dialog.kdlg-form #g-pcolor [data-act=pcolor][data-name="{color}"]'); await pg.fill('dialog.kdlg-form #g-name', name)
    await pg.click('dialog.kdlg-form [data-act=save]'); await pg.wait_for_function("() => !document.querySelector('dialog.kdlg-form[open]')", timeout=15000)
async def export(pg, which, path):
    await open_settings(pg)
    async with pg.expect_download() as dl:
        await pg.click(f'dialog.kdlg-settings [data-act={which}]'); await pg.wait_for_selector('dialog.kdlg[open] [data-act=dl]', timeout=20000); await pg.click('dialog.kdlg[open] [data-act=dl]')
    await (await dl.value).save_as(path); await close_all(pg)
async def open_import(pg, path):
    await open_settings(pg); await pg.set_input_files('dialog.kdlg-settings #imp-file', path)
    await pg.wait_for_selector('dialog.kdlg-importerr[open], dialog.kdlg-import[open]', timeout=30000)
    return 'error' if await pg.locator('dialog.kdlg-importerr[open]').count() else 'preview'
async def finish_import(pg, mode):
    await pg.check(f'dialog.kdlg-import input[name=imode][value={mode}]')
    if await pg.locator('dialog.kdlg-import #imp-snap').count(): await pg.uncheck('dialog.kdlg-import #imp-snap')
    if await pg.locator('dialog.kdlg-import #imp-ack').count(): await pg.check('dialog.kdlg-import #imp-ack')
    await pg.click('dialog.kdlg-import [data-act=go]'); await confirm_if(pg)
    await pg.wait_for_selector('dialog.kdlg-importdone[open]', timeout=30000)
    txt = (await pg.inner_text('dialog.kdlg-importdone .kdlg-body')).replace('\n', ' '); await close_all(pg); return txt
async def wait_engine(pg, timeout=20000):
    """Wait until no engine progress panel is visible on the page."""
    await pg.wait_for_function("() => !document.querySelector('[data-prog]')", timeout=timeout)
    await pg.wait_for_timeout(150)
async def stat_value(pg, label):
    for st in await pg.locator('.stats .stat').all():
        if (await st.locator('.muted').first.inner_text()).strip() == label:
            return (await st.locator('.num').inner_text()).split()[0]
    return None
async def ana_tab(pg, tab):
    await goto_page(pg, 'analysis'); await pg.click(f'[data-a=anatab][data-v={tab}]'); await wait_engine(pg, 40000)
async def auto_tab(pg):
    await goto_page(pg, 'styling')
    if await pg.locator('.tabs [data-a=styletab][data-v=auto]:not(.on)').count(): await pg.click('.tabs [data-a=styletab][data-v=auto]')
    await wait_engine(pg, 40000)
async def overflow(pg):
    return await pg.evaluate("() => document.documentElement.scrollWidth > window.innerWidth + 1")

def synth(n, profile_id, asset_ids):
    """Deterministic synthetic garments for performance tests (same plan as tests/engine_fixtures.mjs)."""
    js = f"""import {{ syntheticWardrobe }} from '{A.project}/tests/engine_fixtures.mjs';
const w = syntheticWardrobe({n}, '{profile_id}'); process.stdout.write(JSON.stringify(w));"""
    out = subprocess.run(['node', '--input-type=module', '-e', js], capture_output=True, text=True, check=True).stdout
    gs = json.loads(out)
    for i, g in enumerate(gs):
        g.pop('label', None)
        g['id'] = f'{hashlib.md5((profile_id + str(i)).encode()).hexdigest()[:8]}-1111-4111-8111-{i:012d}'
        g['imageAssetId'], g['thumbAssetId'] = asset_ids
        g['sizes'] = {}; g['brand'] = ''; g['sourceUrl'] = ''; g['sourceType'] = 'upload'; g['notes'] = ''; g['currency'] = 'TWD'; g['schemaVersion'] = 1
    return gs
# Uncached timing through the real worker client (fresh worker channel, cold start included).
WORKER_TIME = """async ([pid, type]) => {
  const c = await import('./js/engine/client.js'); const db = await import('./js/db.js');
  const [garments, capsules, profile] = await Promise.all([db.listGarments(pid), db.listCapsules(pid), db.getProfile(pid)]);
  const input = { garments, capsules, hiddenCategories: profile.settings.hiddenCategories, options: { profileId: pid } };
  const ch = 'perf-' + type + '-' + Math.random(); const t = performance.now();
  let progress = 0;
  await c.runEngine(ch, type, input, type === 'recommend' ? { limit: 6 } : {}, { onProgress: () => { progress += 1; } });
  const ms = performance.now() - t; c.abortChannel(ch); return { ms, progress };
}"""
PUT_GARMENTS = """async (gs) => {
  const db = await new Promise((r, j) => { const q = indexedDB.open('kasane-wardrobe'); q.onsuccess = () => r(q.result); q.onerror = () => j(q.error); });
  await new Promise((r, j) => { const t = db.transaction('garments', 'readwrite'); for (const g of gs) t.objectStore('garments').put(g); t.oncomplete = r; t.onerror = () => j(t.error); });
  db.close(); return gs.length;
}"""

async def run():
    async with async_playwright() as p:
        prof = os.path.join(OUT, 'profile'); shutil.rmtree(prof, ignore_errors=True)
        ctx = await p.chromium.launch_persistent_context(prof, **launch_opts())
        pg = ctx.pages[0] if ctx.pages else await ctx.new_page(); attach(pg)
        await pg.goto(URL); await pg.wait_for_selector('#ob-name')

        # ---------------- setup: a real profile (UI-created, minimal data) + the test wardrobe ----------------
        await new_profile(pg, '小雅', first=True)
        for f, c, col, n, sub in [('g01.jpg', 'top', '淺藍', '藍襯衫', 'shirt'), ('g02.jpg', 'top', '米白', '米白針織', 'knit'),
                                  ('g04.jpg', 'bottom', '卡其', '卡其褲', 'chinos'), ('g05.jpg', 'bottom', '丹寧', '牛仔褲', 'jeans'),
                                  ('g09.jpg', 'shoes', '米白', '白球鞋', 'sneakers'), ('g11.jpg', 'accessory', '卡其', '托特包', 'bag')]:
            await add_garment(pg, FX(f), c, col, n, sub)
        await open_settings(pg); await pg.click('dialog.kdlg-settings [data-act=demo]')
        await pg.wait_for_selector('#modebadge:not([hidden])', state='attached', timeout=30000); await pg.wait_for_timeout(500)
        D0 = await dump(pg); REAL, TEST = pid(D0, '小雅'), pid(D0, '測試衣櫥')

        # ---------------- Q01 Home: real valid count = independent engine run on IndexedDB ----------------
        try:
            await goto_page(pg, 'home'); await wait_engine(pg)
            shown = await stat_value(pg, '有效穿搭')
            eng = await pg.evaluate(ENGINE_FOR, [TEST, {}])
            labels = await pg.locator('.stats .stat .muted').all_inner_texts()
            summary = await pg.locator('.insight').count() == 1
            no_weather = '選擇城市' in await pg.inner_text('#main') and '°C' not in await pg.inner_text('#main')  # Phase 5: weather card without a city shows no temperature
            await pg.screenshot(path=os.path.join(SHOTS, 'p4_home.png'), full_page=True)
            record('Q01', '首頁顯示真實有效穿搭數與分析摘要（未設定城市時不顯示任何溫度）', shown == str(eng['counts']['valid']) and summary and no_weather and '有效穿搭' in labels,
                   f'首頁 {shown} 套 / 引擎 {eng["counts"]["valid"]} 套（理論 {eng["counts"]["theoretical"]}）；統計={labels}')
        except Exception as e: record('Q01', '首頁', False, repr(e) + traceback.format_exc()[-400:])

        # ---------------- Q02 Analysis overview = engine; five sub-tabs ----------------
        try:
            await ana_tab(pg, 'overview')
            v = await stat_value(pg, '有效穿搭'); th = await stat_value(pg, '理論組合'); pdg = await stat_value(pg, '待確認')
            eng = await pg.evaluate(ENGINE_FOR, [TEST, {}])
            await pg.screenshot(path=os.path.join(SHOTS, 'p4_analysis_overview.png'), full_page=True)
            tabs_ok = []
            for t in ['style', 'gaps', 'sim', 'wish']:
                await ana_tab(pg, t); txt = await pg.inner_text('#main'); tabs_ok.append((t, 'NaN' not in txt and 'Infinity' not in txt and 'undefined' not in txt))
                await pg.screenshot(path=os.path.join(SHOTS, f'p4_analysis_{t}.png'), full_page=True)
            c = eng['counts']
            record('Q02', '分析頁五項功能可用，總覽數字與引擎一致', (v, th, pdg) == (str(c['valid']), str(c['theoretical']), str(c['pending'])) and all(x for _, x in tabs_ok),
                   f'畫面 有效/理論/待確認={v}/{th}/{pdg}；引擎={c["valid"]}/{c["theoretical"]}/{c["pending"]}；分頁={tabs_ok}')
        except Exception as e: record('Q02', '分析頁', False, repr(e) + traceback.format_exc()[-400:])

        # ---------------- Q03 Style fit: completion + per-style valid count + click-through ----------------
        try:
            await ana_tab(pg, 'style')
            cards = await pg.locator('.stylecard').count()
            first = await pg.locator('.stylecard').first.inner_text()
            await pg.locator('.stylecard [data-a=stylelooks]').first.click(); await wait_engine(pg)
            on_auto = await pg.locator('.tabs [data-a=styletab][data-v=auto].on').count() == 1
            chosen = await pg.locator('[data-a=astyle].active').inner_text()
            record('Q03', '風格適配：六種風格完成度、有效數、特徵狀態，可點擊查看穿搭', cards == 6 and '%' in first and '已具備' in first and on_auto and chosen == '日系大人系',
                   f'卡片 {cards} 張；點擊後進入自動搭配且風格={chosen}')
        except Exception as e: record('Q03', '風格適配', False, repr(e) + traceback.format_exc()[-400:])

        # ---------------- Q04 Auto styling: real images, reasons, determinism, re-recommend ----------------
        try:
            await auto_tab(pg); await pg.click('[data-a=aclear]') if await pg.locator('[data-a=aclear]').count() else None
            await pg.click('[data-a=astyle][data-v=""]'); await wait_engine(pg)
            sig1 = await pg.locator('.auto-look').evaluate_all('els => els.map(e => e.dataset.sig)')
            imgs = await pg.locator('.auto-look .collage img').count()
            reasons = await pg.locator('.auto-look ul.reasons li').count()
            await pg.screenshot(path=os.path.join(SHOTS, 'p4_styling_auto.png'), full_page=True)
            await goto_page(pg, 'home'); await auto_tab(pg)
            sig2 = await pg.locator('.auto-look').evaluate_all('els => els.map(e => e.dataset.sig)')
            await pg.click('[data-a=anext]'); await wait_engine(pg)
            sig3 = await pg.locator('.auto-look').evaluate_all('els => els.map(e => e.dataset.sig)')
            empty_msg = await pg.locator('#main .panel.empty').inner_text() if not sig3 else ''
            record('Q04', '自動搭配：真實圖片與理由、結果固定、重新推薦只略過看過的組合',
                   len(sig1) > 0 and imgs >= len(sig1) * 2 and reasons >= len(sig1) and sig1 == sig2 and not (set(sig1) & set(sig3)) and (sig3 or '看過' in empty_msg),
                   f'第一頁 {len(sig1)} 套、圖片 {imgs} 張、理由 {reasons} 條；重新進入相同={sig1 == sig2}；重新推薦 {len(sig3)} 套無重複')
            if await pg.locator('[data-a=aclearseen]').count(): await pg.click('[data-a=aclearseen]'); await wait_engine(pg)
        except Exception as e: record('Q04', '自動搭配', False, repr(e) + traceback.format_exc()[-400:])

        # ---------------- Q05 Favourite an auto result (no duplicates) + load into editor ----------------
        try:
            await auto_tab(pg)
            sig = await pg.locator('.auto-look').first.get_attribute('data-sig')
            before = len(by(await dump(pg), 'outfits', profileId=TEST))
            await pg.locator('.auto-look [data-a=afav]').first.click(); await pg.wait_for_timeout(700)
            d1 = await dump(pg); outs = by(d1, 'outfits', profileId=TEST)
            o = next((x for x in outs if x['signature'] == sig), None)
            await auto_tab(pg)
            await pg.locator(f'.auto-look[data-sig="{sig}"] [data-a=afav]').click(); await pg.wait_for_timeout(700)  # toggles, never duplicates
            outs2 = by(await dump(pg), 'outfits', profileId=TEST)
            await pg.locator(f'.auto-look[data-sig="{sig}"] [data-a=aload]').click(); await confirm_if(pg); await pg.wait_for_timeout(400)
            manual = await pg.locator('.tabs [data-a=styletab][data-v=manual].on').count() == 1
            filled = await pg.locator('.studio-slots .slotrow img').count()
            await pg.wait_for_selector('#draft-eval p', timeout=10000); ev = await pg.inner_text('#draft-eval')
            await pg.screenshot(path=os.path.join(SHOTS, 'p4_styling_manual_eval.png'), full_page=True)
            await pg.click('[data-a=draftcancel]'); await confirm_if(pg)
            record('Q05', '收藏自動結果（含 ruleVersion 與分析摘要、不重複）並可載入自由搭配',
                   len(outs) == before + 1 and o and o['isFavorite'] and o['ruleVersion'] and o['analysis']['origin'] == 'auto' and len(outs2) == len(outs) and manual and filled >= 3 and '分' in ev,
                   f'收藏後 {len(outs)} 套（原 {before}）；ruleVersion={o and o["ruleVersion"]}；再次點擊仍 {len(outs2)} 套；載入後 {filled} 個位置；評估「{ev[:30]}」')
        except Exception as e: record('Q05', '收藏自動結果', False, repr(e) + traceback.format_exc()[-400:])

        # ---------------- Q06 Specified item from wardrobe detail ----------------
        try:
            await goto_page(pg, 'wardrobe'); await pg.click('#items .item:has-text("霧藍牛津襯衫")')
            await pg.wait_for_selector('dialog.kdlg-detail #g-insight [data-act=autowith]', timeout=15000)
            ins = await pg.inner_text('dialog.kdlg-detail #g-insight')
            shirt = one(await dump(pg), 'garments', profileId=TEST, name='霧藍牛津襯衫')
            await pg.click('dialog.kdlg-detail [data-act=autowith]'); await wait_engine(pg)
            tops = await pg.locator('.auto-look').evaluate_all('els => els.map(e => e.dataset.sig)')
            record('Q06', '衣櫥單品顯示有效穿搭數，可指定單品自動搭配', '套有效穿搭' in ins and len(tops) > 0 and all(shirt['id'] in s for s in tops),
                   f'單品資訊「{' '.join(ins.split())[:60]}」；結果 {len(tops)} 套全部包含此單品={all(shirt["id"] in s for s in tops)}')
            await pg.click('[data-a=aunpin]'); await wait_engine(pg)
        except Exception as e: record('Q06', '指定單品', False, repr(e) + traceback.format_exc()[-400:])

        # ---------------- Q07 Hidden category / opt-out → recompute; pending in real profile ----------------
        try:
            await switch_to(pg, '小雅'); await goto_page(pg, 'home'); await wait_engine(pg)
            v0 = await stat_value(pg, '有效穿搭'); e0 = await pg.evaluate(ENGINE_FOR, [REAL, {}])
            pend_note = await pg.locator('.stats .stat').nth(1).inner_text()
            await open_settings(pg)
            box = pg.locator('dialog.kdlg-settings [data-act=catvis][data-v=shoes]')
            if await box.count(): await box.first.click()
            else: await pg.click('dialog.kdlg-settings :text("鞋子")')
            await pg.wait_for_timeout(500); await close_all(pg); await goto_page(pg, 'home'); await wait_engine(pg)
            v1 = await stat_value(pg, '有效穿搭'); e1 = await pg.evaluate(ENGINE_FOR, [REAL, {}])
            await open_settings(pg)
            if await box.count(): await box.first.click()
            else: await pg.click('dialog.kdlg-settings :text("鞋子")')
            await pg.wait_for_timeout(500); await close_all(pg)
            await goto_page(pg, 'styling'); await pg.click('.tabs [data-a=styletab][data-v=auto]'); await wait_engine(pg)
            msg = await pg.inner_text('#main')
            record('Q07', '資料不足標示待確認；隱藏類別後重新計算', e0['counts']['pending'] > 0 and v0 == str(e0['counts']['valid']) and e1['counts']['theoretical'] == 0 and v1 == '0' and ('待確認' in msg),
                   f'小雅：有效 {v0}、待確認 {e0["counts"]["pending"]}（{pend_note.splitlines()[-1]}）；隱藏鞋子後理論 {e1["counts"]["theoretical"]}、有效 {v1}')
        except Exception as e: record('Q07', '隱藏類別重算', False, repr(e) + traceback.format_exc()[-400:])

        # ---------------- Q08 Wishlist CRUD with image; not inventory ----------------
        try:
            await switch_to(pg, '測試衣櫥'); await goto_page(pg, 'home'); await wait_engine(pg)
            g_before = await stat_value(pg, '衣物總數'); v_before = await stat_value(pg, '有效穿搭')
            await ana_tab(pg, 'wish'); await pg.click('[data-a=wishnew]'); await pg.wait_for_selector('dialog.kdlg-wish[open]')
            await pg.fill('dialog.kdlg-wish #w-name', '黑色樂福鞋（候選）')
            await pg.click('dialog.kdlg-wish [data-act=wcat][data-v=shoes]'); await pg.select_option('dialog.kdlg-wish #w-sub', 'boots')
            await pg.click('dialog.kdlg-wish [data-act=wcolor][data-name="深棕"]')
            await pg.click('dialog.kdlg-wish [data-act=wseason][data-v=秋]'); await pg.click('dialog.kdlg-wish [data-act=wseason][data-v=冬]')
            await pg.fill('dialog.kdlg-wish #w-price', '3,280'); await pg.fill('dialog.kdlg-wish #w-url', 'shop.example.com/boots')
            await pg.set_input_files('dialog.kdlg-wish #w-file', FX('g08.jpg')); await pg.wait_for_selector('dialog.kdlg-wish :text("已選擇新圖片")', timeout=15000)
            await pg.click('dialog.kdlg-wish [data-act=save]'); await pg.wait_for_function("() => !document.querySelector('dialog.kdlg-wish[open]')", timeout=15000)
            await pg.wait_for_timeout(400)
            d = await dump(pg); w = one(d, 'wishlist', profileId=TEST, name='黑色樂福鞋（候選）')
            wa = [a for a in d['assets'] if a['id'] in (w['imageAssetId'], w['thumbAssetId'])]
            # edit
            await pg.click(f'[data-a=wishedit][data-id="{w["id"]}"]'); await pg.wait_for_selector('dialog.kdlg-wish[open]')
            await pg.fill('dialog.kdlg-wish #w-name', '深棕短靴'); await pg.click('dialog.kdlg-wish [data-act=save]'); await pg.wait_for_timeout(600)
            w2 = one(await dump(pg), 'wishlist', id=w['id'])
            await pg.screenshot(path=os.path.join(SHOTS, 'p4_analysis_wishlist.png'), full_page=True)
            await goto_page(pg, 'home'); await wait_engine(pg)
            record('Q08', '願望清單新增／編輯（含圖片、價格、網址），不計入衣櫥與有效穿搭',
                   w['price'] == 3280 and w['sourceUrl'].startswith('https://') and len(wa) == 2 and {a['kind'] for a in wa} == {'wishlist', 'wishlist-thumb'} and w2['name'] == '深棕短靴'
                   and await stat_value(pg, '衣物總數') == g_before and await stat_value(pg, '有效穿搭') == v_before,
                   f'價格 {w["price"]}、網址 {w["sourceUrl"]}、圖片 {sorted(a["kind"] for a in wa)}；衣物 {g_before} 件、有效 {v_before} 套不變')
        except Exception as e: record('Q08', '願望清單', False, repr(e) + traceback.format_exc()[-400:])

        # ---------------- Q09 Gap analysis → wishlist; simulation equals independent Δ ----------------
        try:
            await ana_tab(pg, 'gaps')
            n_sugg = await pg.locator('.gapcard').count()
            gtxt = await pg.inner_text('#main')
            await pg.locator('.gapcard [data-a=gapwish]').first.click(); await pg.wait_for_selector('dialog.kdlg-wish[open]')
            await pg.click('dialog.kdlg-wish [data-act=save]'); await pg.wait_for_function("() => !document.querySelector('dialog.kdlg-wish[open]')", timeout=15000); await pg.wait_for_timeout(500)
            d = await dump(pg); wl = by(d, 'wishlist', profileId=TEST); gapw = [x for x in wl if x['source'] == 'gap']
            await ana_tab(pg, 'sim')
            for x in wl: await pg.click(f'[data-a=simwish][data-id="{x["id"]}"]'); await wait_engine(pg)
            after = await stat_value(pg, '加入後'); delta = await stat_value(pg, '新增 Δ')
            ind = await pg.evaluate(SIM_FOR, [TEST, [x['id'] for x in wl]])
            stxt = await pg.inner_text('#main')
            await pg.screenshot(path=os.path.join(SHOTS, 'p4_analysis_simulation.png'), full_page=True)
            record('Q09', '缺口建議可加入願望清單；購物試算 Δ = 獨立重算的差集，價格與每套成本無 NaN',
                   n_sugg > 0 and len(gapw) == 1 and gapw[0]['gapKey'] and after == str(ind['after']) and delta == f"+{ind['delta']}" and 'NaN' not in stxt and 'Infinity' not in stxt and '不會把候選單品加入衣櫥' in stxt,
                   f'建議 {n_sugg} 張；缺口→願望清單 {len(gapw)} 筆；畫面 加入後 {after}/Δ {delta}；獨立計算 {ind}')
        except Exception as e: record('Q09', '缺口與試算', False, repr(e) + traceback.format_exc()[-400:])

        # ---------------- Q20 (v0.2) same gap item from gap entry + wishlist is simulated once; target Δ shown ----------------
        try:
            d = await dump(pg); gw = next(x for x in by(d, 'wishlist', profileId=TEST) if x['source'] == 'gap')
            await ana_tab(pg, 'sim')
            for sel in ['[data-a=simwish].active', '[data-a=simgaprm]']:
                for _ in range(10):
                    if not await pg.locator(sel).count(): break
                    await pg.locator(sel).first.click(); await wait_engine(pg)
            await ana_tab(pg, 'gaps')
            btn = pg.locator(f'[data-a=gapsim][data-v="{gw["gapKey"]}"]')
            via_gap = await btn.count() > 0
            if via_gap: await btn.click(); await wait_engine(pg)
            await ana_tab(pg, 'wish'); await pg.click(f'[data-a=simwish][data-id="{gw["id"]}"][data-go]'); await wait_engine(pg)
            delta = await stat_value(pg, '新增 Δ'); note = await pg.locator('.stats .stat').nth(2).inner_text()
            ind = await pg.evaluate(SIM_FOR, [TEST, [gw['id']]])
            chips = await pg.locator('[data-a=simgaprm]').count()
            await ana_tab(pg, 'gaps'); await pg.click('[data-a=anafocus][data-v=otona]'); await wait_engine(pg, 40000)
            card = await pg.locator('.gapcard').first.inner_text() if await pg.locator('.gapcard').count() else await pg.inner_text('#main')
            await pg.screenshot(path=os.path.join(SHOTS, 'p4_analysis_gaps_focus.png'), full_page=True)
            await pg.click('[data-a=anafocus][data-v=""]'); await wait_engine(pg, 40000)
            record('Q20', '（v0.2）同一缺口項目從缺口入口與願望清單加入只試算一次；指定風格時分開顯示目標與整體增量',
                   delta == f"+{ind['delta']}" and chips == 0 and '1 件候選' in note and ('日系大人系穿搭' in card and '整體 +' in card or '不需要額外購買' in card),
                   f'缺口入口可點={via_gap}；Δ {delta}（只用願望清單 {ind["delta"]}）；註記「{note.splitlines()[-1]}」；缺口卡「{" ".join(card.split())[:70]}」')
        except Exception as e: record('Q20', '重複試算', False, repr(e) + traceback.format_exc()[-400:])

        # ---------------- Q10 Purchase: prefilled garment form, atomic status, no duplicates ----------------
        try:
            await ana_tab(pg, 'wish')
            d = await dump(pg); w = one(d, 'wishlist', profileId=TEST, name='深棕短靴'); g_n = len(by(d, 'garments', profileId=TEST))
            await pg.click(f'[data-a=wishbuy][data-id="{w["id"]}"]'); await pg.wait_for_selector('dialog.kdlg-form[open]')
            await pg.wait_for_selector('dialog.kdlg-form .crop-box', timeout=15000)  # wishlist image pre-loaded into the editor
            name_val = await pg.input_value('dialog.kdlg-form #g-name'); price_val = await pg.input_value('dialog.kdlg-form #g-price')
            await pg.click('dialog.kdlg-form [data-act=save]'); await pg.wait_for_function("() => !document.querySelector('dialog.kdlg-form[open]')", timeout=15000); await pg.wait_for_timeout(500)
            d2 = await dump(pg); w2 = one(d2, 'wishlist', id=w['id']); gs = by(d2, 'garments', profileId=TEST); newg = one(d2, 'garments', id=w2['purchasedGarmentId'])
            again = await pg.evaluate("""async ([pid, wid, g]) => { const db = await import('./js/db.js'); try { await db.saveGarment(pid, { ...g, id: crypto.randomUUID() }, [], [], { purchaseWishId: wid }); return 'written'; } catch (e) { return e.name; } }""", [TEST, w['id'], newg])
            d3 = await dump(pg)
            buy_btn = await pg.locator(f'[data-a=wishbuy][data-id="{w["id"]}"]').count()
            record('Q10', '願望清單購入：沿用表單預填、寫入成功才標示已購入、不會重複新增',
                   name_val == '深棕短靴' and price_val == '3280' and len(gs) == g_n + 1 and w2['status'] == 'purchased' and newg['subcategory'] == 'boots' and newg['seasons'] == ['秋', '冬']
                   and again == 'AlreadyPurchased' and len(by(d3, 'garments', profileId=TEST)) == g_n + 1 and buy_btn == 0,
                   f'預填 名稱={name_val} 價格={price_val}；衣物 {g_n}→{len(gs)}；狀態 {w2["status"]}；重複購入={again}')
        except Exception as e: record('Q10', '購入', False, repr(e) + traceback.format_exc()[-400:])

        # ---------------- Q11 Delete wish → image GC; purchased garment keeps its own image ----------------
        try:
            d = await dump(pg); w = one(d, 'wishlist', profileId=TEST, name='深棕短靴'); g = one(d, 'garments', id=w['purchasedGarmentId'])
            await ana_tab(pg, 'wish'); await pg.click(f'[data-a=wishdel][data-id="{w["id"]}"]'); await pg.wait_for_selector('dialog.kdlg-confirm[open]'); await pg.click('dialog.kdlg-confirm [data-act=yes]'); await pg.wait_for_timeout(600)
            d2 = await dump(pg); ids = {a['id'] for a in d2['assets']}
            record('Q11', '刪除願望清單只回收其圖片；已購入衣物與圖片保留',
                   not by(d2, 'wishlist', id=w['id']) and w['imageAssetId'] not in ids and w['thumbAssetId'] not in ids and g['imageAssetId'] in ids and by(d2, 'garments', id=g['id']),
                   f'願望圖片已回收={w["imageAssetId"] not in ids}；衣物圖片保留={g["imageAssetId"] in ids}')
        except Exception as e: record('Q11', '願望清單 GC', False, repr(e) + traceback.format_exc()[-400:])

        # ---------------- Q12 Backup v3 with wishlist; import as new remaps ids & links ----------------
        try:
            # a wish with image + a purchased wish linked to a garment
            await ana_tab(pg, 'wish'); await pg.click('[data-a=wishnew]'); await pg.wait_for_selector('dialog.kdlg-wish[open]')
            await pg.fill('dialog.kdlg-wish #w-name', '米白襯衫洋裝'); await pg.click('dialog.kdlg-wish [data-act=wcat][data-v=onepiece]')
            await pg.click('dialog.kdlg-wish [data-act=wcolor][data-name="米白"]')
            await pg.set_input_files('dialog.kdlg-wish #w-file', FX('g12.jpg')); await pg.wait_for_selector('dialog.kdlg-wish :text("已選擇新圖片")', timeout=15000)
            await pg.click('dialog.kdlg-wish [data-act=save]'); await pg.wait_for_function("() => !document.querySelector('dialog.kdlg-wish[open]')", timeout=15000); await pg.wait_for_timeout(400)
            d = await dump(pg); g0 = by(d, 'garments', profileId=TEST)[0]
            await pg.evaluate("""async ([pid, gid]) => { const db = await import('./js/db.js'); const m = await import('./js/models.js');
              const r = m.normaliseWishlist({ name: '已買過的帽子', category: 'accessory', status: 'purchased', purchasedGarmentId: gid, purchasedAt: new Date().toISOString() }, pid);
              await db.saveWishlist(pid, r.value); }""", [TEST, g0['id']])
            d = await dump(pg); src_w = by(d, 'wishlist', profileId=TEST)
            path = os.path.join(OUT, 'p4_backup_all.zip'); await export(pg, 'expall', path)
            z = zipfile.ZipFile(path); m = json.loads(z.read('manifest.json')); dj = json.loads(z.read('data.json'))
            mp = next(x for x in m['profiles'] if x['id'] == TEST)
            r = await open_import(pg, path); done = await finish_import(pg, 'new') if r == 'preview' else 'REJECTED'
            d2 = await dump(pg); NEWP = one(d2, 'profiles', name='測試衣櫥（匯入）')['id']
            nw = by(d2, 'wishlist', profileId=NEWP); ng = {g['id'] for g in by(d2, 'garments', profileId=NEWP)}; na = {a['id']: a for a in d2['assets'] if a['profileId'] == NEWP}
            img_ok = all((not x['imageAssetId']) or (x['imageAssetId'] in na and na[x['imageAssetId']]['kind'] == 'wishlist') for x in nw)
            link_ok = all((not x['purchasedGarmentId']) or x['purchasedGarmentId'] in ng for x in nw) and any(x['purchasedGarmentId'] for x in nw)
            fresh = not ({x['id'] for x in nw} & {x['id'] for x in src_w})
            record('Q12', '備份格式 v3 含願望清單與圖片；另存匯入時 ID、圖片與購入連結重新對應',
                   m['formatVersion'] >= 3 and mp['wishlist'] == len(src_w) and len(dj['wishlist']) >= len(src_w) and len(nw) == len(src_w) and img_ok and link_ok and fresh and '願望清單' in done,
                   f'manifest v{m["formatVersion"]} wishlist={mp["wishlist"]}；匯入 {len(nw)} 筆、新 ID={fresh}、圖片={img_ok}、連結={link_ok}')
        except Exception as e: record('Q12', '備份 v3', False, repr(e) + traceback.format_exc()[-400:])

        # ---------------- Q13 Older backups still import (v0.1 / v0.2 / Phase 3 v0.1 / v0.2) ----------------
        try:
            res = []
            for f in ['v0.1_backup_all.zip', 'v0.2_backup_all.zip', 'p3v0.1_backup_all.zip', 'p3v0.2_backup_all.zip']:
                r = await open_import(pg, os.path.join(COMPAT, f))
                if r == 'preview': await finish_import(pg, 'new'); res.append((f, 'ok'))
                else: res.append((f, (await pg.inner_text('dialog.kdlg-importerr')).replace('\n', ' ')[:80])); await close_all(pg)
            record('Q13', '舊版備份（Phase 2 v0.1/v0.2、Phase 3 v0.1/v0.2）仍可匯入', all(x == 'ok' for _, x in res), str(res))
        except Exception as e: record('Q13', '舊版備份', False, repr(e) + traceback.format_exc()[-400:])

        # ---------------- Q14 Performance 100 / 200 garments (browser, Web Worker) ----------------
        try:
            details = []
            for n in [100, 200]:
                await new_profile(pg, f'效能{n}')
                d = await dump(pg); P = pid(d, f'效能{n}')
                a0 = by(d, 'assets', profileId=TEST)[:2]
                gs = synth(n, P, [a0[0]['id'], a0[1]['id']])
                await pg.evaluate(PUT_GARMENTS, gs)
                await switch_to(pg, '測試衣櫥'); await switch_to(pg, f'效能{n}')
                await goto_page(pg, 'wardrobe')
                t0 = time.time(); await pg.click('nav [data-a=go][data-v=analysis]')
                await pg.click('[data-a=anatab][data-v=overview]')
                saw_progress = await pg.locator('[data-prog]').count() > 0
                await wait_engine(pg, 60000); t_ana = time.time() - t0
                v = await stat_value(pg, '有效穿搭'); eng = await pg.evaluate(ENGINE_FOR, [P, {}])
                # responsiveness: main thread stays free while the worker computes recommendations
                await goto_page(pg, 'styling'); await pg.click('.tabs [data-a=styletab][data-v=auto]')
                lag = await pg.evaluate("""() => new Promise((r) => { const t = performance.now(); setTimeout(() => r(performance.now() - t), 0); })""")
                t1 = time.time(); await wait_engine(pg, 60000); t_rec = time.time() - t1
                t2 = time.time(); await ana_tab(pg, 'gaps'); t_gap = time.time() - t2
                worker = await pg.evaluate("async () => (await import('./js/engine/client.js')).engineInfo.usesWorker()")
                wa = await pg.evaluate(WORKER_TIME, [P, 'analyze']); wr = await pg.evaluate(WORKER_TIME, [P, 'recommend']); wg = await pg.evaluate(WORKER_TIME, [P, 'gaps'])
                t_ana = wa['ms'] / 1000; t_rec = wr['ms'] / 1000; t_gap = wg['ms'] / 1000; saw_progress = saw_progress or wa['progress'] > 0
                perf[n] = {'ui_note': 'times measured through the worker client without cache', 'analysis_s': round(t_ana, 2), 'recommend_s': round(t_rec, 2), 'gaps_s': round(t_gap, 2), 'theoretical': eng['counts']['theoretical'], 'valid': eng['counts']['valid'], 'main_thread_timer_lag_ms': round(lag, 1), 'worker': worker}
                details.append(f'{n} 件（Worker 冷啟動、不使用快取）：分析 {t_ana:.2f}s、推薦 {t_rec:.2f}s、缺口 {t_gap:.2f}s（理論 {eng["counts"]["theoretical"]}、有效 {v}）')
                ok_n = v == str(eng['counts']['valid']) and worker and lag < 200
                if n == 100: ok_n = ok_n and t_ana < 2.0
                if not ok_n: details.append(f'!! {n} 失敗 v={v} eng={eng["counts"]["valid"]} worker={worker} lag={lag}')
                details.append(f'真實進度回報={saw_progress}')
            record('Q14', '效能：100 件 < 2 秒、200 件可完成；Web Worker 計算、主執行緒不卡頓', not any(x.startswith('!!') for x in details), '；'.join(details))
        except Exception as e: record('Q14', '效能', False, repr(e) + traceback.format_exc()[-400:])

        # ---------------- Q15 Profile-switch race: no cross-profile result ----------------
        try:
            await switch_to(pg, '效能200'); await goto_page(pg, 'analysis'); await pg.click('[data-a=anatab][data-v=overview]')
            await switch_to(pg, '小雅'); await pg.wait_for_timeout(300); await wait_engine(pg, 30000); await pg.wait_for_timeout(1500)
            label = await pg.get_attribute('#profilebtn', 'aria-label')
            v = await stat_value(pg, '有效穿搭'); total = await stat_value(pg, '衣物總數')
            eng = await pg.evaluate(ENGINE_FOR, [REAL, {}])
            record('Q15', '切換衣櫥時中止計算，不顯示其他衣櫥的結果', '小雅' in label and v == str(eng['counts']['valid']) and total == '6',
                   f'目前={label}；有效 {v}（小雅引擎 {eng["counts"]["valid"]}）；衣物 {total}')
        except Exception as e: record('Q15', '切換競態', False, repr(e) + traceback.format_exc()[-400:])

        # ---------------- Q16 Edit / delete → results update ----------------
        try:
            await switch_to(pg, '測試衣櫥（匯入）'); await goto_page(pg, 'home'); await wait_engine(pg); v0 = await stat_value(pg, '有效穿搭')
            IMP = pid(await dump(pg), '測試衣櫥（匯入）')
            await goto_page(pg, 'wardrobe'); await pg.click('#items .item:has-text("米白休閒鞋")'); await pg.click('dialog.kdlg-detail [data-act=del]')
            await pg.wait_for_selector('dialog.kdlg-confirm[open]'); await pg.click('dialog.kdlg-confirm [data-act=yes]'); await pg.wait_for_timeout(600)
            await goto_page(pg, 'home'); await wait_engine(pg); v1 = await stat_value(pg, '有效穿搭'); e1 = await pg.evaluate(ENGINE_FOR, [IMP, {}])
            await switch_to(pg, '小雅'); await goto_page(pg, 'wardrobe'); await pg.click('#items .item:has-text("白球鞋")'); await pg.click('dialog.kdlg-detail [data-act=del]')
            await pg.wait_for_selector('dialog.kdlg-confirm[open]'); await pg.click('dialog.kdlg-confirm [data-act=yes]'); await pg.wait_for_timeout(600)
            await ana_tab(pg, 'overview'); inc = await pg.inner_text('#main')
            record('Q16', '刪除衣物後有效穿搭立即重算；沒有鞋子時只算不完整', int(v1) < int(v0) and v1 == str(e1['counts']['valid']) and '沒有鞋子' in inc, f'刪除一雙鞋：{v0} → {v1}（引擎 {e1["counts"]["valid"]}）；小雅刪除唯一鞋款後提示不完整={"沒有鞋子" in inc}')
        except Exception as e: record('Q16', '同步重算', False, repr(e) + traceback.format_exc()[-400:])

        # ---------------- Q17 Layout 360 / 390 / 1280 ----------------
        try:
            issues = []
            await switch_to(pg, '測試衣櫥')
            for w in [360, 390, 1280]:
                await pg.set_viewport_size({'width': w, 'height': 860})
                for tab in ['overview', 'style', 'gaps', 'sim', 'wish']:
                    await ana_tab(pg, tab)
                    if await overflow(pg): issues.append(f'{w}:{tab}')
                    if w == 390: await pg.screenshot(path=os.path.join(SHOTS, f'p4_m_analysis_{tab}.png'), full_page=True)
                await auto_tab(pg)
                if await overflow(pg): issues.append(f'{w}:auto')
                for pgname in ['home', 'wardrobe', 'archive']:
                    await goto_page(pg, pgname); await pg.wait_for_timeout(300)
                    if await overflow(pg): issues.append(f'{w}:{pgname}')
                    if w == 390: await pg.screenshot(path=os.path.join(SHOTS, f'p4_m_{pgname}.png'), full_page=True)
                if w == 390: await auto_tab(pg); await pg.screenshot(path=os.path.join(SHOTS, 'p4_m_styling_auto.png'), full_page=True)
            await pg.set_viewport_size({'width': 1280, 'height': 900})
            await goto_page(pg, 'wardrobe'); await pg.screenshot(path=os.path.join(SHOTS, 'p4_wardrobe.png'), full_page=True)
            await pg.click('#items .item:has-text("米白針織 Polo")'); await pg.wait_for_selector('dialog.kdlg-detail #g-insight [data-act=autowith]', timeout=15000)
            await pg.screenshot(path=os.path.join(SHOTS, 'p4_wardrobe_detail.png')); await close_all(pg)
            await goto_page(pg, 'archive'); await pg.screenshot(path=os.path.join(SHOTS, 'p4_archive.png'), full_page=True)
            record('Q17', '手機與桌面版面無橫向溢出', not issues, f'360／390／1280 × 分析五分頁＋自動搭配＋首頁／衣櫥／收藏；問題={issues}')
        except Exception as e: record('Q17', '版面', False, repr(e) + traceback.format_exc()[-400:])

        # ---------------- Q18 Offline: engine + worker served from the SW cache ----------------
        try:
            await pg.reload(); await pg.wait_for_selector('#main .intro'); await pg.wait_for_timeout(500)
            keys = await pg.evaluate("async () => { const ks = await caches.keys(); const out = []; for (const k of ks) { const c = await caches.open(k); out.push(...(await c.keys()).map((r) => r.url)); } return out; }")
            await ctx.set_offline(True)
            await pg.reload(); await pg.wait_for_selector('#main .intro', timeout=15000)
            await switch_to(pg, '測試衣櫥'); await ana_tab(pg, 'overview'); v = await stat_value(pg, '有效穿搭')
            await auto_tab(pg); n = await pg.locator('.auto-look').count()
            await ctx.set_offline(False)
            record('Q18', '離線可開啟分析與自動搭配（引擎與 Worker 已快取）', any(k.endswith('/js/engine/worker.js') for k in keys) and v not in (None, '…') and n > 0, f'快取含 worker={any(k.endswith("/js/engine/worker.js") for k in keys)}；離線有效 {v} 套、推薦 {n} 套')
        except Exception as e:
            await ctx.set_offline(False); record('Q18', '離線', False, repr(e) + traceback.format_exc()[-400:])
        await ctx.close()

        # ---------------- Q19 Upgrade Phase 3 v0.2 local data → Phase 4 (IndexedDB untouched) ----------------
        try:
            upg = '/tmp/kasane-upgrade-p4'; shutil.rmtree(upg, ignore_errors=True); shutil.copytree(A.p32, upg)
            port = A.port + 24
            srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(port), '--bind', '127.0.0.1'], cwd=upg, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1)
            pd = os.path.join(OUT, 'profile-upgrade'); shutil.rmtree(pd, ignore_errors=True)
            c4 = await p.chromium.launch_persistent_context(pd, **launch_opts(390, 844)); p4 = c4.pages[0] if c4.pages else await c4.new_page(); attach(p4)
            u = f'http://127.0.0.1:{port}/'
            await p4.goto(u); await p4.wait_for_selector('#ob-name'); await p4.wait_for_function('() => !!navigator.serviceWorker.controller', timeout=15000)
            await new_profile(p4, '舊版衣櫥', first=True)
            r = await open_import(p4, os.path.join(COMPAT, 'p3v0.2_backup_all.zip')); await finish_import(p4, 'merge')
            before = await dump(p4)
            label0 = await p4.inner_text('.footer')
            for item in os.listdir(A.project):
                if item in ('tests', 'docs'): continue
                s_ = os.path.join(A.project, item); d_ = os.path.join(upg, item)
                if os.path.isdir(s_): shutil.rmtree(d_, ignore_errors=True); shutil.copytree(s_, d_)
                else: shutil.copy2(s_, d_)
            await p4.evaluate('async () => { const r = await navigator.serviceWorker.getRegistration(); await r.update(); }')
            await p4.wait_for_selector('#banner:not([hidden])', timeout=20000)
            async with p4.expect_navigation(timeout=20000): await p4.click('#banner button')
            await p4.wait_for_selector('#main .intro', timeout=15000); await p4.wait_for_timeout(800)
            after = await dump(p4); label1 = await p4.inner_text('.footer')
            keep = lambda d: json.dumps({s: sorted(d[s], key=lambda r: r['id']) for s in ('profiles', 'garments', 'assets', 'capsules', 'outfits', 'wearLogs')}, sort_keys=True, ensure_ascii=False)
            await wait_engine(p4); v = await stat_value(p4, '有效穿搭')
            record('Q19', 'Phase 3 v0.2 本機資料升級至 Phase 4：IndexedDB 不清除、逐筆一致、分析可用',
                   keep(before) == keep(after) and after['version'] == before['version'] and re.search(r'PHASE [45]', label1) and v is not None and v != '…',
                   f'IndexedDB v{before["version"]}→v{after["version"]}；逐筆一致={keep(before) == keep(after)}；「{label0}」→「{label1}」；有效穿搭 {v}')
            await c4.close(); srv.terminate()
        except Exception as e: record('Q19', '升級', False, repr(e) + traceback.format_exc()[-500:])

    summary = {'total': len(results), 'passed': sum(r['pass'] for r in results), 'console_errors': console_errors[:30], 'results': results, 'perf': perf,
               'env': 'Chromium (Google Chrome headless) via Playwright on Linux — not iPhone Safari / not macOS Safari'}
    json.dump(summary, open(os.path.join(OUT, 'results_p4.json'), 'w'), ensure_ascii=False, indent=2)
    print(f"\n{summary['passed']}/{summary['total']} passed; console errors: {len(console_errors)}")
    for c in console_errors[:10]: print('  console:', c)

asyncio.run(run())
