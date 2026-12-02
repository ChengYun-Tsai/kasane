"""KASANE. Phase 3 v0.2 — garment category ↔ outfit slot consistency regression tests (Chromium/Playwright).

Usage (from project root):
  python3 -m http.server 8765 --bind 127.0.0.1 &
  python3 tests/make_fixtures.py /tmp/kasane-fixtures
  python3 tests/e2e_p32_test.py --fixtures /tmp/kasane-fixtures --out /tmp/kasane-qa-p32 --p31 /path/to/KASANE_Phase3_v0.1
"""
import argparse, asyncio, copy, hashlib, io, json, os, re, shutil, subprocess, sys, time, traceback, zipfile
from playwright.async_api import async_playwright

ap = argparse.ArgumentParser()
ap.add_argument('--port', type=int, default=8765)
ap.add_argument('--fixtures', required=True)
ap.add_argument('--out', required=True)
ap.add_argument('--p31', required=True, help='folder of the Phase 3 v0.1 release (upgrade/repair test)')
ap.add_argument('--chrome', default='')
ap.add_argument('--project', default=os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
A = ap.parse_args()
URL = f'http://127.0.0.1:{A.port}/'
FX = lambda n: os.path.join(A.fixtures, n)
OUT = A.out; os.makedirs(OUT, exist_ok=True)
SHOTS = os.path.join(OUT, 'screens'); os.makedirs(SHOTS, exist_ok=True)
COMPAT_P31 = os.path.join(A.project, 'tests', 'compat', 'p3v0.1_backup_all.zip')
results, console_errors = [], []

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
SLOT_CAT = {'outer': 'outer', 'top': 'top', 'bottom': 'bottom', 'onepiece': 'onepiece', 'shoes': 'shoes', 'accessories': 'accessory'}
TPL = {'top-bottom-shoes': ['outer', 'top', 'bottom', 'shoes'], 'onepiece-shoes': ['outer', 'onepiece', 'shoes']}

def launch_opts():
    o = dict(args=['--no-sandbox'], accept_downloads=True, viewport={'width': 390, 'height': 844}, device_scale_factor=2, locale='zh-TW')
    if A.chrome: o['executable_path'] = A.chrome
    return o
def attach(pg):
    pg.on('console', lambda m: console_errors.append(m.text) if m.type == 'error' and 'favicon' not in m.text else None)
    pg.on('pageerror', lambda e: console_errors.append('PAGEERROR ' + str(e)))
async def dump(pg): return await pg.evaluate(IDB_DUMP)
def canon(x): return json.dumps(x, sort_keys=True, ensure_ascii=False)
def by(d, store, **kw): return [r for r in d[store] if all(r.get(k) == v for k, v in kw.items())]
def one(d, store, **kw): return by(d, store, **kw)[0]
def pid(d, name): return one(d, 'profiles', name=name)['id']
def ids_of(o): return [o['slots'][k] for k in TPL[o['templateId']] if o['slots'][k]] + list(o['slots']['accessories'])
def sig(o): return f"{o['templateId']}|{','.join(sorted(ids_of(o)))}"
def consistent(d, profile_id):
    gm = {g['id']: g for g in d['garments'] if g['profileId'] == profile_id}
    bad = []
    for o in by(d, 'outfits', profileId=profile_id):
        for k in TPL[o['templateId']]:
            if o['slots'][k] and (o['slots'][k] not in gm or gm[o['slots'][k]]['category'] != SLOT_CAT[k]): bad.append((o['name'], k))
        for a in o['slots']['accessories']:
            if a not in gm or gm[a]['category'] != 'accessory': bad.append((o['name'], 'acc'))
    return bad
def profile_slice(d, p):
    return canon({s: sorted([r for r in d[s] if r.get('profileId') == p], key=lambda r: r['id']) for s in ('garments', 'outfits', 'wearLogs', 'assets', 'capsules')})

async def close_all(pg):
    for _ in range(8):
        if not await pg.locator('dialog.kdlg[open]').count(): return
        await pg.locator('dialog.kdlg[open] [data-act=__close]').last.click(); await pg.wait_for_timeout(80)
        if await pg.locator('dialog.kdlg-confirm[open]').count(): await pg.click('dialog.kdlg-confirm [data-act=yes]')
async def confirm_if(pg):
    await pg.wait_for_timeout(200)
    if await pg.locator('dialog.kdlg-confirm[open]').count(): await pg.click('dialog.kdlg-confirm [data-act=yes]'); await pg.wait_for_timeout(300)
async def goto_page(pg, name): await pg.click(f'nav [data-a=go][data-v={name}]'); await pg.wait_for_timeout(200)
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
async def styling(pg):
    await close_all(pg); await goto_page(pg, 'styling')
    if await pg.locator('.tabs [data-a=styletab][data-v=manual]:not(.on)').count(): await pg.click('.tabs [data-a=styletab][data-v=manual]')
async def end_edit(pg):
    if await pg.locator('[data-a=draftcancel]').count():
        await pg.click('[data-a=draftcancel]'); await confirm_if(pg)
async def pick(pg, slot, name):
    if slot == 'accessories': await pg.locator('[data-a=accadd]').first.click()
    else: await pg.click(f'.board [data-a=slotpick][data-k={slot}]')
    await pg.wait_for_selector('dialog.kdlg-slotpicker[open]'); await pg.click(f'dialog.kdlg-slotpicker .item:has-text("{name}")'); await pg.wait_for_timeout(150)
async def build(pg, name, top, bottom, shoes, accs=(), lock=()):
    await styling(pg); await end_edit(pg); await styling(pg)
    await pg.click('[data-a=stemplate][data-v=top-bottom-shoes]')
    await pick(pg, 'top', top); await pick(pg, 'bottom', bottom); await pick(pg, 'shoes', shoes)
    for a in accs: await pick(pg, 'accessories', a)
    for k in lock: await pg.click(f'.slotrow [data-a=lock][data-key="{k}"]')
    await pg.click('.studio-actions .primary[data-a=draftsave]'); await pg.wait_for_selector('dialog.kdlg-osave[open]')
    await pg.fill('dialog.kdlg-osave #os-name', name); await pg.click('dialog.kdlg-osave [data-act=save]')
    await pg.wait_for_function("() => !document.querySelector('dialog.kdlg-osave[open]')", timeout=10000)
    await end_edit(pg)
async def archive_saved(pg):
    await close_all(pg); await goto_page(pg, 'archive')
    if await pg.locator('.tabs [data-a=archtab][data-v=saved]:not(.on)').count(): await pg.click('.tabs [data-a=archtab][data-v=saved]')
async def record_log(pg, date, outfit_name, photo=None):
    await close_all(pg); await goto_page(pg, 'archive')
    if await pg.locator('.tabs [data-a=archtab][data-v=cal]:not(.on)').count(): await pg.click('.tabs [data-a=archtab][data-v=cal]')
    await pg.click('[data-a=wnew]'); await pg.wait_for_selector('dialog.kdlg-wlform[open]'); await pg.fill('dialog.kdlg-wlform #wl-date', date)
    await pg.locator('dialog.kdlg-wlform .orow', has=pg.locator('strong', has_text=re.compile('^' + re.escape(outfit_name) + '$'))).locator('input').check()
    if photo: await pg.set_input_files('dialog.kdlg-wlform #wl-lib', photo); await pg.wait_for_selector('dialog.kdlg-wlform .wl-photo img', timeout=15000)
    await pg.click('dialog.kdlg-wlform [data-act=save]'); await pg.wait_for_function("() => !document.querySelector('dialog.kdlg-wlform[open]')", timeout=15000)
async def edit_garment(pg, name, cat=None, sub=None, answer='yes', uncheck_outfits=False):
    """Returns the impact dialog text ('' when none appeared)."""
    await close_all(pg); await goto_page(pg, 'wardrobe')
    await pg.click(f'#items .item:has-text("{name}")'); await pg.click('dialog.kdlg-detail [data-act=edit]'); await pg.wait_for_selector('dialog.kdlg-form[open]')
    if cat: await pg.click(f'dialog.kdlg-form [data-act=cat][data-v={cat}]')
    if sub: await pg.select_option('dialog.kdlg-form #g-sub', sub)
    if uncheck_outfits:
        if not await pg.locator('dialog.kdlg-form #an-out').is_visible(): await pg.click('dialog.kdlg-form details.more summary')
        await pg.uncheck('dialog.kdlg-form #an-out')
    await pg.click('dialog.kdlg-form [data-act=save]'); await pg.wait_for_timeout(400)
    txt = ''
    if await pg.locator('dialog.kdlg-confirm[open]').count():
        txt = (await pg.inner_text('dialog.kdlg-confirm .kdlg-body')).replace('\n', ' ')
        await pg.screenshot(path=os.path.join(SHOTS, f'impact_{name}.png'))
        await pg.click(f'dialog.kdlg-confirm [data-act={answer}]'); await pg.wait_for_timeout(400)
    if answer == 'no':
        still_open = await pg.locator('dialog.kdlg-form[open]').count() == 1
        await pg.click('dialog.kdlg-form [data-act=cancel]'); await confirm_if(pg)
        return txt, still_open
    await pg.wait_for_function("() => !document.querySelector('dialog.kdlg-form[open]')", timeout=15000)
    return txt, None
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
def zload(raw): z = zipfile.ZipFile(io.BytesIO(raw)); return {n: z.read(n) for n in z.namelist()}
def craft(raw, mutate):
    files = zload(raw); m = json.loads(files['manifest.json']); d = json.loads(files['data.json']); mutate(m, d)
    files['data.json'] = json.dumps(d, ensure_ascii=False).encode()
    m['data']['bytes'] = len(files['data.json']); m['data']['sha256'] = hashlib.sha256(files['data.json']).hexdigest()
    files['manifest.json'] = json.dumps(m, ensure_ascii=False).encode()
    buf = io.BytesIO(); z = zipfile.ZipFile(buf, 'w', zipfile.ZIP_DEFLATED)
    for n, b in files.items(): z.writestr(n, b)
    z.close(); return buf.getvalue()

async def run():
    async with async_playwright() as p:
        prof = os.path.join(OUT, 'profile'); shutil.rmtree(prof, ignore_errors=True)
        ctx = await p.chromium.launch_persistent_context(prof, **launch_opts())
        pg = ctx.pages[0] if ctx.pages else await ctx.new_page(); attach(pg)
        await pg.goto(URL); await pg.wait_for_selector('#ob-name')

        # ---------------- setup ----------------
        await new_profile(pg, '阿明', first=True)
        for f, c, col, n in [('g00.jpg', 'top', '白色', '明T'), ('g03.jpg', 'bottom', '炭灰', '明褲'), ('g08.jpg', 'shoes', '黑色', '明鞋')]: await add_garment(pg, FX(f), c, col, n)
        await build(pg, '阿明穿搭', '明T', '明褲', '明鞋')
        await new_profile(pg, '小雅')
        for f, c, col, n, sub in [('g01.jpg', 'top', '淺藍', '藍襯衫', 'shirt'), ('g02.jpg', 'top', '米白', '米白針織', 'knit'),
                                  ('g04.jpg', 'bottom', '卡其', '卡其褲', 'chinos'), ('g05.jpg', 'bottom', '丹寧', '牛仔褲', 'jeans'),
                                  ('g09.jpg', 'shoes', '米白', '白球鞋', 'sneakers'), ('g11.jpg', 'accessory', '卡其', '托特包', 'bag'),
                                  ('g17.jpg', 'accessory', '紫色', '紫帽子', 'hat'), ('g10.jpg', 'accessory', '棕色', '棕圍巾', 'scarf')]:
            await add_garment(pg, FX(f), c, col, n, sub)
        await build(pg, '通勤', '藍襯衫', '卡其褲', '白球鞋', accs=('紫帽子', '棕圍巾'), lock=('top',))
        await build(pg, '週末', '藍襯衫', '牛仔褲', '白球鞋')
        await build(pg, '約會', '米白針織', '卡其褲', '白球鞋', accs=('托特包',))
        await record_log(pg, '2026-11-20', '通勤', photo=FX('g07.jpg'))
        await record_log(pg, '2026-11-21', '週末')
        D0 = await dump(pg); A_ID, B_ID = pid(D0, '小雅'), pid(D0, '阿明')
        old_backup = os.path.join(OUT, 'before_change_all.zip'); await export(pg, 'expall', old_backup)
        B_SLICE = profile_slice(D0, B_ID)

        # ---------------- R1: top → outer, referenced by two outfits (#1 #3 #5 #6 #7) ----------------
        try:
            d0 = await dump(pg); shirt = one(d0, 'garments', name='藍襯衫')
            o_before = {o['name']: o for o in by(d0, 'outfits', profileId=A_ID)}
            logs_before = canon(sorted(by(d0, 'wearLogs', profileId=A_ID), key=lambda r: r['id']))
            txt, _ = await edit_garment(pg, '藍襯衫', cat='outer', answer='yes')
            d1 = await dump(pg)
            com, wk, date = one(d1, 'outfits', name='通勤'), one(d1, 'outfits', name='週末'), one(d1, 'outfits', name='約會')
            ok_slots = com['slots']['top'] is None and wk['slots']['top'] is None and com['slots']['bottom'] == o_before['通勤']['slots']['bottom'] and len(com['slots']['accessories']) == 2
            rm = com['removedItems'][-1] if com['removedItems'] else {}
            ok_rm = rm.get('reason') == 'category-changed' and rm.get('name') == '藍襯衫' and rm.get('role') == 'top' and rm.get('category') == 'outer'
            ok_lock = 'top' not in com['locked'] and com['signature'] == sig(com) and wk['signature'] == sig(wk) and com['updatedAt'] > o_before['通勤']['updatedAt']
            untouched = canon(date) == canon(o_before['約會'])
            assets_ok = all(any(a['id'] == x for a in d1['assets']) for x in (shirt['imageAssetId'], shirt['thumbAssetId']))
            logs_ok = canon(sorted(by(d1, 'wearLogs', profileId=A_ID), key=lambda r: r['id'])) == logs_before
            photo_ok = all(any(a['id'] == w['photoAssetId'] for a in d1['assets']) for w in by(d1, 'wearLogs', profileId=A_ID) if w['photoAssetId'])
            record('R01', '已收藏上衣改為外套：儲存前顯示受影響穿搭並可取消', '2 套' in txt and '取消修改' in txt and one(d1, 'garments', name='藍襯衫')['category'] == 'outer', f'提示「{txt[:110]}…」')
            record('R03', '同一衣物被多套穿搭引用時修改類別', ok_slots and untouched and len(consistent(d1, A_ID)) == 0, f'通勤與週末的上衣已移除、其他單品保留={ok_slots}；未引用的「約會」不變={untouched}；類別一致性問題={consistent(d1, A_ID)}')
            record('R05', '修改類別後鎖定狀態、signature、updatedAt 正確更新', ok_lock and ok_rm, f"locked={com['locked']}、signature 正確={com['signature'] == sig(com)}、移除摘要={ {k: rm.get(k) for k in ('role', 'name', 'category', 'reason')} }")
            record('R06', '歷史穿著紀錄及圖片保持完整', logs_ok and assets_ok and photo_ok, f'穿著紀錄逐筆不變={logs_ok}、衣物圖片保留={assets_ok}、實拍照片保留={photo_ok}')
            await archive_saved(pg)
            pills = {n: await pg.locator('.look', has=pg.locator('h3', has_text=re.compile(f'^{n}$'))).locator('.pill').first.inner_text() for n in ('通勤', '週末', '約會')}
            await pg.locator('.look', has=pg.locator('h3', has_text=re.compile('^通勤$'))).locator('[data-a=odetail]').click(); await pg.wait_for_selector('dialog.kdlg-odetail[open]')
            det = await pg.inner_text('dialog.kdlg-odetail .kdlg-body'); ph = await pg.locator('dialog.kdlg-odetail .zone-empty.missing').count()
            await pg.screenshot(path=os.path.join(SHOTS, 'r07_outfit_needs_adjust.png')); await close_all(pg)
            await pg.click('[data-a=ashow][data-v=incomplete]'); flt = await pg.locator('#olist .look h3').all_inner_texts(); await pg.click('[data-a=ashow][data-v=all]')
            await pg.screenshot(path=os.path.join(SHOTS, 'r07_archive.png'), full_page=True)
            record('R07', '修改後的穿搭正確顯示需要調整', '需要調整' in pills['通勤'] and '需要調整' in pills['週末'] and pills['約會'] == '完整穿搭' and '類別已變更' in det and ph == 1 and set(flt) == {'通勤', '週末'},
                   f'標示={pills}；詳情含「類別已變更」、預覽缺位 {ph}；篩選「未完成／需調整」={flt}')
        except Exception as e: record('R01', '上衣改外套', False, repr(e) + traceback.format_exc()[-500:])

        # ---------------- R4: cancel keeps data unchanged (#4) ----------------
        try:
            before = canon(await dump(pg))
            txt, still = await edit_garment(pg, '卡其褲', cat='onepiece', answer='no')
            after = canon(await dump(pg))
            record('R04', '取消類別修改時原始資料保持不變', '2 套' in txt and still and before == after, f'提示「{txt[:70]}…」；取消後表單仍開啟={still}；資料庫一致={before == after}')
        except Exception as e: record('R04', '取消修改', False, repr(e) + traceback.format_exc()[-300:])

        # ---------------- R2: bottom → accessory (#2) ----------------
        try:
            d0 = await dump(pg)
            txt, _ = await edit_garment(pg, '卡其褲', cat='accessory', answer='yes')
            d1 = await dump(pg)
            com, date = one(d1, 'outfits', name='通勤'), one(d1, 'outfits', name='約會')
            pants = one(d1, 'garments', name='卡其褲')
            record('R02', '已收藏下身改為其他類別（配件）', pants['category'] == 'accessory' and com['slots']['bottom'] is None and date['slots']['bottom'] is None and pants['id'] not in com['slots']['accessories'] and not consistent(d1, A_ID) and date['slots']['top'] and date['slots']['accessories'],
                   f'提示「{txt[:60]}…」；通勤／約會的下身已移除，其他單品保留；不會被自動放進配件')
        except Exception as e: record('R02', '下身改類別', False, repr(e) + traceback.format_exc()[-300:])

        # ---------------- R4b: accessory sub-category conflict ----------------
        try:
            d0 = await dump(pg)
            txt, _ = await edit_garment(pg, '棕圍巾', sub='hat', answer='yes')
            d1 = await dump(pg); com = one(d1, 'outfits', name='通勤')
            await archive_saved(pg); pill = await pg.locator('.look', has=pg.locator('h3', has_text=re.compile('^通勤$'))).locator('.pill').first.inner_text()
            record('R04b', '子類別修改造成同類配件衝突時提示並標示', '同類配件' in txt and len(com['slots']['accessories']) == 2 and '配件類型重複' in pill, f'提示「{txt[:70]}」；配件保留 {len(com["slots"]["accessories"])} 件；標示「{pill}」')
        except Exception as e: record('R04b', '配件衝突', False, repr(e) + traceback.format_exc()[-300:])

        # ---------------- R10: saving mismatched outfits is refused (#10) ----------------
        try:
            d0 = await dump(pg)
            res = await pg.evaluate("""async ([pid]) => {
              const db = await import('./js/db.js');
              const all = await db.listOutfits(pid); const gs = await db.listGarments(pid);
              const o = all.find((x) => x.name === '約會');
              const bottomAsTop = gs.find((g) => g.category === 'bottom');
              try { await db.saveOutfit(pid, { ...o, slots: { ...o.slots, top: bottomAsTop.id } }); return 'SAVED'; } catch (e) { return e.name + ':' + e.message; }
            }""", [A_ID])
            same = canon(await dump(pg)) == canon(d0)
            # draft sync: garment in the studio draft whose category changes leaves the draft
            await styling(pg); await end_edit(pg); await styling(pg); await pg.click('[data-a=stemplate][data-v=top-bottom-shoes]'); await pick(pg, 'top', '米白針織')
            await edit_garment(pg, '米白針織', cat='outer', answer='yes')
            await styling(pg); draft_top = await pg.locator('.board .z-top.filled').count()
            record('R10', '儲存位置與衣物類別不符的穿搭時正確拒絕；暫存搭配同步更新', res.startswith('InvalidOutfit') and same and draft_top == 0, f'saveOutfit 結果「{res}」；資料庫未變更={same}；工作室暫存的上衣已移出={draft_top == 0}')
        except Exception as e: record('R10', '拒絕不符的穿搭', False, repr(e) + traceback.format_exc()[-300:])

        # ---------------- R11a: hiding a category / opting out does not damage outfits ----------------
        try:
            d0 = await dump(pg); before_o = canon(sorted(by(d0, 'outfits', profileId=A_ID), key=lambda r: r['id']))
            await open_settings(pg); await pg.click('dialog.kdlg-settings [data-act=catvis][data-v=accessory]'); await pg.wait_for_timeout(300); await close_all(pg)
            await edit_garment(pg, '白球鞋', uncheck_outfits=True)
            d1 = await dump(pg); after_o = canon(sorted(by(d1, 'outfits', profileId=A_ID), key=lambda r: r['id']))
            await archive_saved(pg); pill = await pg.locator('.look', has=pg.locator('h3', has_text=re.compile('^週末$'))).locator('.pill').first.inner_text()
            await open_settings(pg); await pg.click('dialog.kdlg-settings [data-act=catvis][data-v=accessory]'); await pg.wait_for_timeout(300); await close_all(pg)
            record('R11a', '隱藏類別或關閉參與穿搭不會刪改既有穿搭', before_o == after_o and '配件類型重複' not in pill, f'既有穿搭逐筆不變={before_o == after_o}；週末標示「{pill}」（只反映實際缺少的上衣）')
        except Exception as e: record('R11a', '隱藏類別', False, repr(e) + traceback.format_exc()[-300:])

        # ---------------- R8: export after changes restores cleanly (#8) ----------------
        try:
            after_backup = os.path.join(OUT, 'after_change_all.zip'); await export(pg, 'expall', after_backup)
            r = await open_import(pg, after_backup)
            ok_box = await pg.locator('dialog.kdlg-import .verify-box.ok').count() == 1 if r == 'preview' else False
            warns = await pg.locator('dialog.kdlg-import .warn-list li').all_inner_texts() if r == 'preview' else []
            done = await finish_import(pg, 'new') if r == 'preview' else 'REJECTED'
            d = await dump(pg); imp = one(d, 'profiles', name='小雅（匯入）')['id']
            record('R08', '修改類別後匯出的備份可以正常還原', r == 'preview' and ok_box and not warns and not consistent(d, imp) and len(by(d, 'outfits', profileId=imp)) == 3, f'完整驗證={ok_box}、警告={warns}；{done[:90]}')
        except Exception as e: record('R08', '修改後備份還原', False, repr(e) + traceback.format_exc()[-300:])

        # ---------------- R9: merge old/new backups — final state stays consistent (#9) ----------------
        try:
            raw = open(old_backup, 'rb').read()
            # (a) imported outfit newer, but local garment (newer, now outer) is kept → outfit repaired
            def a_mut(m, d):
                o = next(x for x in d['outfits'] if x['name'] == '週末'); o['updatedAt'] = '2030-01-01T00:00:00.000Z'
            pa = os.path.join(OUT, 'merge_outfit_newer.zip'); open(pa, 'wb').write(craft(raw, a_mut))
            r = await open_import(pg, pa); done_a = await finish_import(pg, 'merge') if r == 'preview' else 'REJECTED'
            d = await dump(pg); wk = one(d, 'outfits', name='週末', profileId=A_ID)
            ok_a = wk['updatedAt'].startswith('20') and wk['slots']['top'] is None and any(x.get('reason') == 'import-conflict' for x in wk['removedItems']) and not consistent(d, A_ID)
            # (b) imported garment newer with another category, local outfit uses it → local outfit repaired
            def b_mut(m, d_):
                g = next(x for x in d_['garments'] if x['name'] == '牛仔褲'); g['category'] = 'outer'; g['subcategory'] = None; g['updatedAt'] = '2030-01-02T00:00:00.000Z'
            pb = os.path.join(OUT, 'merge_garment_newer.zip'); open(pb, 'wb').write(craft(raw, b_mut))
            r2 = await open_import(pg, pb); done_b = await finish_import(pg, 'merge') if r2 == 'preview' else 'REJECTED'
            d2 = await dump(pg); jeans = one(d2, 'garments', name='牛仔褲', profileId=A_ID); wk2 = one(d2, 'outfits', name='週末', profileId=A_ID)
            ok_b = jeans['category'] == 'outer' and wk2['slots']['bottom'] is None and not consistent(d2, A_ID)
            # (c) round-trip after merges is clean
            pc = os.path.join(OUT, 'after_merge_all.zip'); await export(pg, 'expall', pc)
            r3 = await open_import(pg, pc); ok_c = await pg.locator('dialog.kdlg-import .verify-box.ok').count() == 1 and not await pg.locator('dialog.kdlg-import .warn-list li').count() if r3 == 'preview' else False
            await close_all(pg)
            record('R09', '合併新舊備份時衣物類別與穿搭引用不會衝突', ok_a and ok_b and ok_c and '類別不一致' in done_a and '類別不一致' in done_b,
                   f'(a) 匯入較新穿搭但保留本機較新衣物→已修復={ok_a}；(b) 匯入較新衣物改類別→本機穿搭已修復={ok_b}；(c) 合併後再匯出可完整驗證={ok_c}；{done_a[-60:]}')
        except Exception as e: record('R09', '合併衝突', False, repr(e) + traceback.format_exc()[-400:])

        # ---------------- R11: other profile untouched (#11) ----------------
        try:
            d = await dump(pg)
            record('R11', '不同使用者之間的資料不受影響', profile_slice(d, B_ID) == B_SLICE, '阿明的衣物、穿搭、穿著紀錄、圖片、膠囊逐筆與開始時一致')
        except Exception as e: record('R11', '其他使用者', False, repr(e))

        # ---------------- compat: Phase 3 v0.1 normal backup ----------------
        try:
            r = await open_import(pg, COMPAT_P31); ok = await pg.locator('dialog.kdlg-import .verify-box.ok').count() == 1 if r == 'preview' else False
            warns = await pg.locator('dialog.kdlg-import .warn-list li').all_inner_texts() if r == 'preview' else ['REJECTED']
            done = await finish_import(pg, 'new') if r == 'preview' else ''
            record('R12', 'Phase 3 v0.1 正常備份仍可匯入（完整驗證、無修復）', r == 'preview' and ok and not warns, done[:90])
        except Exception as e: record('R12', 'P3 v0.1 備份', False, repr(e))
        await ctx.close()

        # ---------------- R13: Phase 3 v0.1 local data with the bug → upgrade → non-destructive repair ----------------
        try:
            upg = '/tmp/kasane-upgrade-p32'; shutil.rmtree(upg, ignore_errors=True); shutil.copytree(A.p31, upg)
            port = A.port + 23
            srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(port), '--bind', '127.0.0.1'], cwd=upg, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1)
            pd = os.path.join(OUT, 'profile-upgrade'); shutil.rmtree(pd, ignore_errors=True)
            c4 = await p.chromium.launch_persistent_context(pd, **launch_opts()); p4 = c4.pages[0] if c4.pages else await c4.new_page(); attach(p4)
            u = f'http://127.0.0.1:{port}/'
            await p4.goto(u); await p4.wait_for_selector('#ob-name'); await p4.wait_for_function('() => !!navigator.serviceWorker.controller', timeout=15000)
            await new_profile(p4, '舊版衣櫥', first=True)
            for f, c, col, n in [('g01.jpg', 'top', '淺藍', '舊襯衫'), ('g04.jpg', 'bottom', '卡其', '舊褲'), ('g09.jpg', 'shoes', '米白', '舊鞋')]: await add_garment(p4, FX(f), c, col, n)
            await build(p4, '舊穿搭', '舊襯衫', '舊褲', '舊鞋')
            await record_log(p4, '2026-11-10', '舊穿搭')
            # reproduce the v0.1 bug: edit the referenced top into outerwear (v0.1 does not adjust outfits)
            await edit_garment(p4, '舊襯衫', cat='outer', answer='yes')
            dbug = await dump(p4)
            bug_present = bool(consistent(dbug, pid(dbug, '舊版衣櫥')))
            buggy_backup = os.path.join(OUT, 'p31_buggy_backup.zip'); await export(p4, 'expall', buggy_backup)
            for item in os.listdir(A.project):
                if item in ('tests', 'docs'): continue
                s_ = os.path.join(A.project, item); d_ = os.path.join(upg, item)
                if os.path.isdir(s_): shutil.rmtree(d_, ignore_errors=True); shutil.copytree(s_, d_)
                else: shutil.copy2(s_, d_)
            await p4.evaluate('async () => { const r = await navigator.serviceWorker.getRegistration(); await r.update(); }')
            await p4.wait_for_selector('#banner:not([hidden])', timeout=20000)
            async with p4.expect_navigation(timeout=20000): await p4.click('#banner button')
            await p4.wait_for_selector('#main .intro', timeout=15000); await p4.wait_for_timeout(800)
            dup = await dump(p4); untouched_on_upgrade = canon(dup['outfits']) == canon(dbug['outfits'])
            await archive_saved(p4)
            notice = await p4.locator('.notice[role=alert]').inner_text() if await p4.locator('.notice[role=alert]').count() else ''
            pill = await p4.locator('.look .pill').first.inner_text()
            await p4.screenshot(path=os.path.join(SHOTS, 'r13_repair_notice.png'), full_page=True)
            await p4.click('[data-a=orepair]'); await p4.wait_for_selector('dialog.kdlg-confirm[open]'); await p4.click('dialog.kdlg-confirm [data-act=yes]'); await p4.wait_for_timeout(600)
            dfix = await dump(p4); op = pid(dfix, '舊版衣櫥'); o = one(dfix, 'outfits', profileId=op)
            kept = len(dfix['garments']) == len(dbug['garments']) and len(dfix['assets']) == len(dbug['assets']) and canon(dfix['wearLogs']) == canon(dbug['wearLogs'])
            repaired = o['slots']['top'] is None and o['slots']['bottom'] and any(x.get('reason') == 'category-mismatch' for x in o['removedItems']) and not consistent(dfix, op)
            notice_gone = await p4.locator('.notice[role=alert]').count() == 0
            record('R13', 'Phase 3 v0.1 既有類別不一致資料：升級不改動、提示並可非破壞性修復',
                   bug_present and untouched_on_upgrade and '類別與位置不符' in notice and '類別不符' in pill and repaired and kept and notice_gone,
                   f'v0.1 重現問題={bug_present}；升級時不自動改資料={untouched_on_upgrade}；提示「{notice[:40]}…」；修復後只移除不符位置={repaired}；衣物／圖片／穿著紀錄保留={kept}')
            # the buggy v0.1 backup is still restorable (repaired with an explicit warning)
            r = await open_import(p4, buggy_backup)
            warns = await p4.locator('dialog.kdlg-import .warn-list li').all_inner_texts() if r == 'preview' else []
            done = await finish_import(p4, 'new') if r == 'preview' else 'REJECTED'
            d2 = await dump(p4); np_ = one(d2, 'profiles', name='舊版衣櫥（匯入）')['id']
            record('R13b', '含類別不一致的 v0.1 備份可還原：明確警告並修復', r == 'preview' and any('類別與位置不符' in w for w in warns) and not consistent(d2, np_), f'警告={warns[:1]}；匯入後一致性問題={consistent(d2, np_)}')
            # after repair, a fresh export is clean
            fresh = os.path.join(OUT, 'p32_after_repair.zip'); await export(p4, 'expall', fresh)
            r = await open_import(p4, fresh); clean = (await p4.locator('dialog.kdlg-import .verify-box.ok').count() == 1 and not await p4.locator('dialog.kdlg-import .warn-list li').count()) if r == 'preview' else False
            await close_all(p4)
            record('R13c', '修復後匯出的備份可完整驗證、無警告', clean, f'結果={r}')
            await c4.close(); srv.terminate()
        except Exception as e: record('R13', 'v0.1 資料修復', False, repr(e) + traceback.format_exc()[-500:])

    summary = {'total': len(results), 'passed': sum(r['pass'] for r in results), 'console_errors': console_errors[:30], 'results': results,
               'env': 'Chromium (Google Chrome headless) via Playwright on Linux — not iPhone Safari / not macOS Safari'}
    json.dump(summary, open(os.path.join(OUT, 'results_p32.json'), 'w'), ensure_ascii=False, indent=2)
    print(f"\n{summary['passed']}/{summary['total']} passed; console errors: {len(console_errors)}")
    for c in console_errors[:10]: print('  console:', c)

asyncio.run(run())
