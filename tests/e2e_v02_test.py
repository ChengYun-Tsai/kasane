"""KASANE. Phase 2 v0.2 — backup safety regression tests (Chromium via Playwright).

Covers: duplicate IDs (cross-profile / same profile / reserved stores), manifest required fields,
missing & mismatched checksums, header-valid-but-undecodable images, manifest↔data count mismatch,
unlisted / missing files, dangling references, local-vs-import ID conflicts (merge & replace),
DB unchanged after every rejected import, v0.1 backup compatibility, non-HTTPS limited verification,
the pre-overwrite backup flow (download, share failure, snapshot failure) and a real v0.1 → v0.2
upgrade of a stored local wardrobe through the service-worker update path.

Usage (from project root):
  python3 -m http.server 8765 --bind 127.0.0.1 &
  python3 tests/make_fixtures.py /tmp/kasane-fixtures
  python3 tests/e2e_v02_test.py --fixtures /tmp/kasane-fixtures --out /tmp/kasane-qa-v02 --v01 /path/to/KASANE_Phase2_v0.1
"""
import argparse, asyncio, copy, hashlib, io, json, os, re, shutil, subprocess, sys, time, traceback, uuid, zipfile
from playwright.async_api import async_playwright

ap = argparse.ArgumentParser()
ap.add_argument('--port', type=int, default=8765)
ap.add_argument('--fixtures', required=True)
ap.add_argument('--out', required=True)
ap.add_argument('--v01', required=True, help='folder of the v0.1 release (for the upgrade test)')
ap.add_argument('--chrome', default='')
ap.add_argument('--project', default=os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
A = ap.parse_args()
URL = f'http://127.0.0.1:{A.port}/'
INSECURE_URL = f'http://kasane.test:{A.port}/'
FX = lambda n: os.path.join(A.fixtures, n)
OUT = A.out; os.makedirs(OUT, exist_ok=True)
SHOTS = os.path.join(OUT, 'screens'); os.makedirs(SHOTS, exist_ok=True)
COMPAT = os.path.join(A.project, 'tests', 'compat', 'v0.1_backup_all.zip')
APP_VER = re.search(r"APP_VERSION = '([^']+)'", open(os.path.join(A.project, 'js', 'util.js'), encoding='utf-8').read()).group(1)
APP_LABEL = re.search(r"APP_LABEL = '([^']+)'", open(os.path.join(A.project, 'js', 'util.js'), encoding='utf-8').read()).group(1)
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

def launch_opts(extra_args=()):
    o = dict(args=['--no-sandbox', *extra_args], accept_downloads=True, viewport={'width': 390, 'height': 844}, device_scale_factor=2, locale='zh-TW')
    if A.chrome: o['executable_path'] = A.chrome
    return o

def attach(pg):
    # errors deliberately induced by the tests (simulated share / storage failures) are excluded
    pg.on('console', lambda m: console_errors.append(f'{pg.url} {m.text}') if m.type == 'error' and 'favicon' not in m.text and '模擬' not in m.text else None)
    pg.on('pageerror', lambda e: console_errors.append('PAGEERROR ' + str(e)))

async def dump(pg): return await pg.evaluate(IDB_DUMP)
def canon(d): return json.dumps({k: sorted(v, key=lambda r: json.dumps(r, sort_keys=True)) if isinstance(v, list) else v for k, v in d.items()}, sort_keys=True, ensure_ascii=False)

async def goto_page(pg, name):
    await pg.click(f'nav [data-a=go][data-v={name}]'); await pg.wait_for_timeout(150)

async def close_all(pg):
    for _ in range(8):
        if not await pg.locator('dialog.kdlg[open]').count(): return
        await pg.locator('dialog.kdlg[open] [data-act=__close]').last.click()
        await pg.wait_for_timeout(80)

async def open_settings(pg):
    await close_all(pg)
    await pg.click('#profilebtn')
    await pg.wait_for_selector('dialog.kdlg[open] [data-act=settings]')
    await pg.click('dialog.kdlg[open] [data-act=settings]')
    await pg.wait_for_selector('dialog.kdlg-settings[open]')

async def add_garment(pg, file, cat, color, name):
    await goto_page(pg, 'wardrobe')
    await pg.click('#main .intro [data-a=add]')
    await pg.wait_for_selector('dialog.kdlg-form[open]')
    await pg.set_input_files('dialog.kdlg-form #in-upload', file)
    await pg.wait_for_selector('dialog.kdlg-form .crop-box', timeout=15000)
    await pg.click(f'dialog.kdlg-form [data-act=cat][data-v={cat}]')
    await pg.click(f'dialog.kdlg-form #g-pcolor [data-act=pcolor][data-name="{color}"]')
    await pg.fill('dialog.kdlg-form #g-name', name)
    await pg.click('dialog.kdlg-form [data-act=save]')
    await pg.wait_for_function("() => !document.querySelector('dialog.kdlg-form[open]')", timeout=15000)

async def make_capsule(pg, name, items):
    await goto_page(pg, 'wardrobe')
    await pg.click('#main [data-a=capnew]')
    await pg.fill('dialog.kdlg[open] #cp-name', name)
    await pg.click('dialog.kdlg[open] [data-act=save]')
    await pg.wait_for_selector('dialog.kdlg-picker[open]')
    for it in items: await pg.click(f'dialog.kdlg-picker .item:has-text("{it}")')
    await pg.click('dialog.kdlg-picker [data-act=save]')
    await pg.wait_for_function("() => !document.querySelector('dialog.kdlg-picker[open]')")

async def new_profile(pg, name, first=False):
    if first:
        await pg.fill('#ob-name', name); await pg.click('[data-a=obcreate]')
    else:
        await close_all(pg)
        await pg.click('#profilebtn'); await pg.click('dialog.kdlg[open] [data-act=new]')
        await pg.fill('dialog.kdlg[open] #pf-name', name); await pg.click('dialog.kdlg[open] [data-act=save]')
    await pg.wait_for_function(f"() => (document.getElementById('profilebtn').getAttribute('aria-label')||'').includes({json.dumps(name)})", timeout=10000)

async def switch_to(pg, name):
    await close_all(pg)
    await pg.click('#profilebtn'); await pg.wait_for_selector('dialog.kdlg[open] .plist')
    row = pg.locator('dialog.kdlg[open] .plist-row').filter(has=pg.locator('.pl-name', has_text=re.compile('^' + re.escape(name) + r'(\s*測試)?\s*$')))
    if await row.locator('[data-act=switch]').count(): await row.locator('[data-act=switch]').click()
    else: await pg.click('dialog.kdlg[open] [data-act=__close]')
    await pg.wait_for_timeout(400)

async def export(pg, which, path):
    await open_settings(pg)
    async with pg.expect_download() as dl:
        await pg.click(f'dialog.kdlg-settings [data-act={which}]')
        await pg.wait_for_selector('dialog.kdlg[open] [data-act=dl]', timeout=20000)
        await pg.click('dialog.kdlg[open] [data-act=dl]')
    await (await dl.value).save_as(path)
    await close_all(pg)

async def open_import(pg, path):
    """Returns 'error' (rejection dialog), or 'preview'."""
    await open_settings(pg)
    await pg.set_input_files('dialog.kdlg-settings #imp-file', path)
    await pg.wait_for_selector('dialog.kdlg-importerr[open], dialog.kdlg-import[open]', timeout=30000)
    return 'error' if await pg.locator('dialog.kdlg-importerr[open]').count() else 'preview'

async def finish_import(pg, mode, snap=None):
    await pg.check(f'dialog.kdlg-import input[name=imode][value={mode}]')
    if snap is False and await pg.locator('dialog.kdlg-import #imp-snap').count(): await pg.uncheck('dialog.kdlg-import #imp-snap')
    if await pg.locator('dialog.kdlg-import #imp-ack').count(): await pg.check('dialog.kdlg-import #imp-ack')
    await pg.click('dialog.kdlg-import [data-act=go]')
    await pg.wait_for_timeout(300)
    if await pg.locator('dialog.kdlg-confirm[open]').count(): await pg.click('dialog.kdlg-confirm [data-act=yes]')
    await pg.wait_for_selector('dialog.kdlg-importdone[open]', timeout=30000)
    txt = await pg.inner_text('dialog.kdlg-importdone .kdlg-body')
    await close_all(pg)
    return txt

# ----------------------------- backup crafting -----------------------------
def zload(raw):
    z = zipfile.ZipFile(io.BytesIO(raw)); return {n: z.read(n) for n in z.namelist()}

def zpack(files):
    buf = io.BytesIO(); z = zipfile.ZipFile(buf, 'w', zipfile.ZIP_DEFLATED)
    for n, b in files.items(): z.writestr(n, b)
    z.close(); return buf.getvalue()

def craft(raw, mutate, rehash=True, post=None):
    """mutate(manifest, data, files) edits in place. rehash=True recomputes sizes and SHA-256,
    rehash='sizes' recomputes sizes only (so a checksum defect stays isolated), False touches nothing.
    post(manifest) runs after rehashing (to plant defects the rehash would otherwise repair)."""
    files = zload(raw)
    m = json.loads(files['manifest.json']); d = json.loads(files['data.json'])
    d_orig = copy.deepcopy(d)
    mutate(m, d, files)
    if d != d_orig:  # keep data.json byte-identical unless the case actually edits it
        files['data.json'] = json.dumps(d, ensure_ascii=False).encode()
    dj = files['data.json']
    if rehash:
        if isinstance(m.get('data'), dict):
            m['data']['bytes'] = len(dj)
            if m['data'].get('sha256') and rehash is True: m['data']['sha256'] = hashlib.sha256(dj).hexdigest()
        if isinstance(m.get('files'), dict):
            for k, v in m['files'].items():
                if k in files and isinstance(v, dict):
                    v['bytes'] = len(files[k])
                    if v.get('sha256') and rehash is True: v['sha256'] = hashlib.sha256(files[k]).hexdigest()
    if post: post(m)
    files['manifest.json'] = json.dumps(m, ensure_ascii=False).encode()
    return zpack(files)

def pid(d, name): return next(p['id'] for p in d['profiles'] if p['name'] == name)

# =============================== main ===============================
async def run():
    async with async_playwright() as p:
        prof_dir = os.path.join(OUT, 'profile-secure'); shutil.rmtree(prof_dir, ignore_errors=True)
        ctx = await p.chromium.launch_persistent_context(prof_dir, **launch_opts())
        pg = ctx.pages[0] if ctx.pages else await ctx.new_page(); attach(pg)
        await pg.goto(URL); await pg.wait_for_selector('#ob-name')

        # ---------- setup: two wardrobes with capsules and an avatar ----------
        await new_profile(pg, 'Alice', first=True)
        await add_garment(pg, FX('g01.jpg'), 'top', '淺藍', 'A 襯衫')
        await add_garment(pg, FX('g04.jpg'), 'bottom', '卡其', 'A 長褲')
        await make_capsule(pg, 'A 膠囊', ['A 襯衫', 'A 長褲'])
        await close_all(pg)
        await pg.click('#profilebtn'); await pg.click('dialog.kdlg[open] .plist-row.current [data-act=edit]')
        await pg.set_input_files('dialog.kdlg[open] #pf-file', FX('g02.jpg'))
        await pg.wait_for_selector('dialog.kdlg[open] #pf-preview img'); await pg.click('dialog.kdlg[open] [data-act=save]'); await pg.wait_for_timeout(500)
        await new_profile(pg, 'Ben')
        await add_garment(pg, FX('g03.jpg'), 'bottom', '炭灰', 'B 寬褲')
        await add_garment(pg, FX('g08.jpg'), 'shoes', '黑色', 'B 鞋')
        await make_capsule(pg, 'B 膠囊', ['B 寬褲', 'B 鞋'])
        await switch_to(pg, 'Alice')
        base_all = os.path.join(OUT, 'base_all.zip'); base_a = os.path.join(OUT, 'base_alice.zip')
        await export(pg, 'expall', base_all); await export(pg, 'exp1', base_a)
        RAW_ALL = open(base_all, 'rb').read(); RAW_A = open(base_a, 'rb').read()
        D0 = await dump(pg)
        A_ID, B_ID = pid(D0, 'Alice'), pid(D0, 'Ben')
        m0 = json.loads(zload(RAW_ALL)['manifest.json'])
        record('V00', '目前版本備份格式（含 checksums 欄位）', m0['formatVersion'] >= 1 and m0.get('checksums') == 'sha256' and m0['appVersion'] == APP_VER, f"formatVersion={m0['formatVersion']} checksums={m0.get('checksums')} appVersion={m0['appVersion']}")

        # ---------- abnormal backups: each must be rejected, DB unchanged ----------
        def cap_of(d, owner): return next(c for c in d['capsules'] if c['profileId'] == owner)
        def m_prof(m, owner): return next(x for x in m['profiles'] if x['id'] == owner)
        def first_img(files, ext=('.jpg',)): return next(n for n in files if n.startswith('images/') and n.endswith(ext))
        X = str(uuid.uuid4())
        cases = {}
        def c_cross_caps(m, d, f): cap_of(d, B_ID)['id'] = cap_of(d, A_ID)['id']
        cases['N01 不同衣櫥使用相同膠囊 ID'] = craft(RAW_ALL, c_cross_caps)
        def c_same_caps(m, d, f):
            c = copy.deepcopy(cap_of(d, A_ID)); c['name'] = '重複膠囊'; d['capsules'].append(c); m_prof(m, A_ID)['capsules'] += 1
        cases['N02 同一衣櫥重複膠囊 ID'] = craft(RAW_ALL, c_same_caps)
        def c_res_dup(m, d, f):
            t = '2026-11-27T00:00:00.000Z'
            d['outfits'] = [{'id': X, 'profileId': A_ID, 'createdAt': t, 'updatedAt': t, 'schemaVersion': 1}, {'id': X, 'profileId': A_ID, 'createdAt': t, 'updatedAt': t, 'schemaVersion': 1}]
        cases['N03a 預留資料表（outfits）同衣櫥重複 ID'] = craft(RAW_ALL, c_res_dup)
        def c_res_cross(m, d, f):
            t = '2026-11-27T00:00:00.000Z'
            d['wishlist'] = [{'id': X, 'profileId': A_ID, 'createdAt': t, 'updatedAt': t}, {'id': X, 'profileId': B_ID, 'createdAt': t, 'updatedAt': t}]
        cases['N03b 預留資料表（wishlist）跨衣櫥重複 ID'] = craft(RAW_ALL, c_res_cross)
        def c_res_orphan(m, d, f):
            d['styleRules'] = [{'id': X, 'profileId': str(uuid.uuid4())}]
        cases['N03c 預留資料指向不存在的衣櫥'] = craft(RAW_ALL, c_res_orphan)
        def c_garment_dup(m, d, f):
            g = next(x for x in d['garments'] if x['profileId'] == B_ID); g['id'] = next(x for x in d['garments'] if x['profileId'] == A_ID)['id']
        cases['N03d 不同衣櫥使用相同衣物 ID'] = craft(RAW_ALL, c_garment_dup)
        for field in ['data', 'files', 'exportedAt', 'profiles', 'schemaVersion', 'app', 'scope', 'formatVersion', 'appVersion']:
            def c_missing(m, d, f, field=field): m.pop(field, None)
            cases[f'N04 manifest 缺少 {field}'] = craft(RAW_ALL, c_missing)
        def c_no_data_sha(m, d, f): m['data'].pop('sha256')
        cases['N05a 缺少 data.json 檢查碼'] = craft(RAW_ALL, c_no_data_sha)
        def c_no_img_sha(m, d, f): m['files'][first_img(f)].pop('sha256')
        cases['N05b 缺少單張圖片檢查碼'] = craft(RAW_ALL, c_no_img_sha)
        def c_bad_img_sha(m, d, f): m['files'][first_img(f)]['sha256'] = 'a' * 64
        cases['N05c 圖片檢查碼不符'] = craft(RAW_ALL, c_bad_img_sha, rehash='sizes')
        def c_bad_data_sha(m, d, f): d['garments'][0]['brand'] = 'TAMPER'
        cases['N05d data.json 檢查碼不符'] = craft(RAW_ALL, c_bad_data_sha, rehash='sizes')
        def c_bad_fmt_sha(m, d, f): m['data']['sha256'] = 'not-a-hash'
        cases['N05e 檢查碼格式無效'] = craft(RAW_ALL, lambda m, d, f: None, post=lambda m: m['data'].update({'sha256': 'not-a-hash'}))
        def c_undecodable(m, d, f):
            k = first_img(f); good = f[k]; f[k] = good[:400] + os.urandom(len(good) - 400)
        cases['N06 圖片標頭正確但無法解碼'] = craft(RAW_ALL, c_undecodable)
        def c_count_g(m, d, f): m_prof(m, A_ID)['garments'] += 1
        cases['N07a manifest 衣物數量與資料不符'] = craft(RAW_ALL, c_count_g)
        def c_count_files(m, d, f): m['files'][f'images/{A_ID}/{uuid.uuid4()}.jpg'] = {'bytes': 10, 'sha256': 'b' * 64}
        cases['N07b manifest 圖片清單多出不存在的檔案'] = craft(RAW_ALL, c_count_files)
        def c_unlisted(m, d, f): f[f'images/{A_ID}/{uuid.uuid4()}.jpg'] = f[first_img(f)]
        cases['N07c ZIP 內有未列於 manifest 的圖片'] = craft(RAW_ALL, c_unlisted)
        def c_profiles_mismatch(m, d, f): m['profiles'] = [x for x in m['profiles'] if x['id'] == A_ID]
        cases['N07d manifest 衣櫥清單與 data.json 不一致'] = craft(RAW_ALL, c_profiles_mismatch)
        def c_dangling(m, d, f): cap_of(d, A_ID)['garmentIds'].append(str(uuid.uuid4()))
        cases['N08a 膠囊引用不存在的衣物'] = craft(RAW_ALL, c_dangling)
        def c_cross_ref(m, d, f): cap_of(d, A_ID)['garmentIds'].append(next(x for x in d['garments'] if x['profileId'] == B_ID)['id'])
        cases['N08b 膠囊引用其他衣櫥的衣物'] = craft(RAW_ALL, c_cross_ref)
        def c_avatar(m, d, f):
            p0 = next(x for x in d['profiles'] if x['id'] == A_ID); p0['avatar']['assetId'] = str(uuid.uuid4())
        cases['N08c 頭像引用不存在的圖片'] = craft(RAW_ALL, c_avatar)
        def c_shared(m, d, f):
            gs = [x for x in d['garments'] if x['profileId'] == A_ID]; gs[1]['imageAssetId'] = gs[0]['imageAssetId']
        cases['N08d 兩件衣物共用同一張圖片'] = craft(RAW_ALL, c_shared)
        def c_dims(m, d, f): d['assets'][0]['width'] = 1
        cases['N08e 圖片尺寸與資料不符'] = craft(RAW_ALL, c_dims)
        def c_missing_store(m, d, f): d.pop('wearLogs')
        cases['N08f data.json 缺少資料表'] = craft(RAW_ALL, c_missing_store)
        # decompression bomb: declared tiny, real data huge (python zipfile writes true sizes, so forge sizes manually)
        def bomb():
            files = zload(RAW_ALL)
            big = b'\0' * (90 * 1024 * 1024)
            files['README.txt'] = big
            return zpack(files)
        cases['N09 異常壓縮比（壓縮炸彈）'] = bomb()
        def dupname():
            buf = io.BytesIO(); z = zipfile.ZipFile(buf, 'w')
            for n, b in zload(RAW_ALL).items(): z.writestr(n, b)
            import warnings; warnings.simplefilter('ignore'); z.writestr('data.json', b'{}'); z.close(); return buf.getvalue()
        cases['N09b ZIP 內重複檔名'] = dupname()

        def forged():
            raw = bytearray(zpack(zload(RAW_ALL)))
            name = b'data.json'
            for sig, off in ((b'PK\x01\x02', 24), (b'PK\x03\x04', 22)):
                i = 0
                while True:
                    i = raw.find(sig, i)
                    if i < 0: break
                    nlen_off = 28 if sig == b'PK\x01\x02' else 26
                    nlen = int.from_bytes(raw[i + nlen_off:i + nlen_off + 2], 'little')
                    fstart = i + (46 if sig == b'PK\x01\x02' else 30)
                    if bytes(raw[fstart:fstart + nlen]) == name:
                        raw[i + off:i + off + 4] = (100).to_bytes(4, 'little')
                    i += 4
            return bytes(raw)
        cases['N09c ZIP 宣告的解壓大小造假'] = forged()

        outcome = {}
        unchanged = True
        for name, raw in cases.items():
            path = os.path.join(OUT, re.sub(r'[^A-Za-z0-9]+', '_', name.split(' ')[0]) + '.zip')
            open(path, 'wb').write(raw)
            before = canon(await dump(pg))
            r = await open_import(pg, path)
            msg = (await pg.inner_text('dialog.kdlg-importerr .kdlg-body')).replace('\n', ' ')[:140] if r == 'error' else 'ACCEPTED'
            if name.startswith('N01'): await pg.screenshot(path=os.path.join(SHOTS, 'v02_reject_cross_capsule.png'))
            if name.startswith('N06'): await pg.screenshot(path=os.path.join(SHOTS, 'v02_reject_undecodable.png'))
            await close_all(pg)
            same = canon(await dump(pg)) == before
            unchanged = unchanged and same
            outcome[name] = (r == 'error' and same, msg)
        for name, (ok, msg) in outcome.items():
            record(name.split(' ')[0], name.split(' ', 1)[1] + '（應拒絕）', ok, msg)
        record('N10', '所有異常匯入前後資料庫內容完全一致', unchanged and canon(await dump(pg)) == canon(D0), f'{len(cases)} 個異常備份逐一比對 IndexedDB 全部資料表')

        # ---------- local vs import ID conflict ----------
        try:
            dB = await dump(pg)
            ben_g = [g for g in dB['garments'] if g['profileId'] == B_ID]
            ben_c = next(c for c in dB['capsules'] if c['profileId'] == B_ID)
            ben_a = [a for a in dB['assets'] if a['profileId'] == B_ID]
            P2 = str(uuid.uuid4())
            def foreign(m, d, f):
                # Alice-only backup re-labelled as a new wardrobe whose garment/capsule/asset IDs equal Ben's local IDs
                amap = {}
                ga = [a for a in d['assets'] if a['kind'] != 'avatar']
                for a, b in zip(ga, ben_a): amap[a['id']] = b['id']
                for a in d['assets']:
                    old = a['id']; new = amap.get(old, old)
                    oldp = a['path']; newp = f'images/{P2}/{new}.' + oldp.rsplit('.', 1)[1]
                    f[newp] = f.pop(oldp); m['files'][newp] = m['files'].pop(oldp)
                    a['id'] = new; a['profileId'] = P2; a['path'] = newp
                gmap = {}
                for g, bg in zip(d['garments'], ben_g):
                    gmap[g['id']] = bg['id']; g['id'] = bg['id']; g['profileId'] = P2
                    g['imageAssetId'] = amap.get(g['imageAssetId'], g['imageAssetId']); g['thumbAssetId'] = amap.get(g['thumbAssetId'], g['thumbAssetId'])
                    for k_ in ('originalAssetId', 'cutoutAssetId'):  # Phase 5.1: garments also reference their kept original / cut-out
                        if g.get(k_): g[k_] = amap.get(g[k_], g[k_])
                for c in d['capsules']:
                    c['id'] = ben_c['id']; c['profileId'] = P2; c['garmentIds'] = [gmap[x] for x in c['garmentIds']]
                for pr in d['profiles']: pr['id'] = P2; pr['profileId'] = P2; pr['name'] = '外來衣櫥'
                for mp in m['profiles']: mp['id'] = P2; mp['name'] = '外來衣櫥'
            fpath = os.path.join(OUT, 'foreign_conflict.zip'); open(fpath, 'wb').write(craft(RAW_A, foreign))
            ben_before = canon({k: [r for r in dB[k] if isinstance(r, dict) and r.get('profileId') == B_ID] for k in ['profiles', 'garments', 'assets', 'capsules']})
            r = await open_import(pg, fpath)
            done = await finish_import(pg, 'merge') if r == 'preview' else 'REJECTED'
            d1 = await dump(pg)
            ben_after = canon({k: [r_ for r_ in d1[k] if isinstance(r_, dict) and r_.get('profileId') == B_ID] for k in ['profiles', 'garments', 'assets', 'capsules']})
            fg = [g for g in d1['garments'] if g['profileId'] == P2]
            fc = [c for c in d1['capsules'] if c['profileId'] == P2]
            fa = [a for a in d1['assets'] if a['profileId'] == P2]
            ids_new = not ({g['id'] for g in fg} & {g['id'] for g in ben_g}) and fc and fc[0]['id'] != ben_c['id'] and not ({a['id'] for a in fa} & {a['id'] for a in ben_a})
            refs_ok = fc and set(fc[0]['garmentIds']) == {g['id'] for g in fg} and all(any(a['id'] == g['imageAssetId'] for a in fa) for g in fg)
            await switch_to(pg, '外來衣櫥'); await goto_page(pg, 'wardrobe')
            imgs = await pg.evaluate("async () => { await new Promise(r=>setTimeout(r,700)); const im=[...document.querySelectorAll('#items img')]; im.forEach(i=>i.loading='eager'); await new Promise(r=>setTimeout(r,500)); return [im.length, im.every(i=>i.complete&&i.naturalWidth>0)]; }")
            record('N11a', '匯入與本機 ID 衝突（合併）：自動改用新 ID，不覆蓋其他衣櫥', r == 'preview' and ben_before == ben_after and len(fg) == 2 and ids_new and refs_ok and imgs == [2, True] and '重新產生 ID' in done,
                   f'Ben 資料不變={ben_before == ben_after}；外來衣櫥 {len(fg)} 件、ID 全部重新產生={bool(ids_new)}、膠囊與圖片引用正確={bool(refs_ok)}、縮圖載入={imgs}；完成畫面：{done.replace(chr(10), " ")[:120]}')
            await pg.screenshot(path=os.path.join(SHOTS, 'v02_conflict_imported.png'))
            # replace the same wardrobe from the same conflicting backup
            r2 = await open_import(pg, fpath)
            done2 = await finish_import(pg, 'replace', snap=False) if r2 == 'preview' else 'REJECTED'
            d2 = await dump(pg)
            ben_after2 = canon({k: [r_ for r_ in d2[k] if isinstance(r_, dict) and r_.get('profileId') == B_ID] for k in ['profiles', 'garments', 'assets', 'capsules']})
            fg2 = [g for g in d2['garments'] if g['profileId'] == P2]
            orphans = [a for a in d2['assets'] if a['profileId'] == P2 and not any(a['id'] in (g['imageAssetId'], g['thumbAssetId'], g.get('originalAssetId'), g.get('cutoutAssetId')) for g in d2['garments']) and not any(pp['avatar'].get('assetId') == a['id'] for pp in d2['profiles'])]
            alice_same = canon({k: [r_ for r_ in d2[k] if isinstance(r_, dict) and r_.get('profileId') == A_ID] for k in ['garments', 'assets', 'capsules']}) == canon({k: [r_ for r_ in D0[k] if isinstance(r_, dict) and r_.get('profileId') == A_ID] for k in ['garments', 'assets', 'capsules']})
            record('N11b', '匯入與本機 ID 衝突（覆蓋）：只取代目標衣櫥', r2 == 'preview' and ben_after2 == ben_before and alice_same and len(fg2) == 2 and not orphans,
                   f'Ben 不變={ben_after2 == ben_before}、Alice 不變={alice_same}、外來衣櫥 {len(fg2)} 件、孤立圖片 {len(orphans)}')
            await switch_to(pg, 'Alice')
        except Exception as e:
            record('N11a', '匯入與本機 ID 衝突', False, repr(e) + traceback.format_exc()[-600:])

        # ---------- v0.1 backup compatibility ----------
        try:
            r = await open_import(pg, COMPAT)
            ok_box = await pg.locator('dialog.kdlg-import .verify-box.ok').count() == 1 if r == 'preview' else False
            await pg.screenshot(path=os.path.join(SHOTS, 'v02_import_preview_verified.png'))
            done = await finish_import(pg, 'new') if r == 'preview' else 'REJECTED'
            d = await dump(pg)
            imp = [p_ for p_ in d['profiles'] if p_['name'].endswith('（匯入）')]
            ng = sum(1 for g in d['garments'] if g['profileId'] in {x['id'] for x in imp})
            mz = json.loads(zload(open(COMPAT, 'rb').read())['manifest.json'])
            record('N12', 'v0.1 正常備份仍可匯入（含完整驗證）', r == 'preview' and ok_box and len(imp) == 2 and ng == sum(x['garments'] for x in mz['profiles']),
                   f"v0.1 備份（App {mz['appVersion']}）預覽顯示「完整性檢查已通過」={ok_box}；匯入 {len(imp)} 個衣櫥、{ng} 件衣物")
        except Exception as e:
            record('N12', 'v0.1 正常備份仍可匯入', False, repr(e))

        # ---------- overwrite flow ----------
        try:
            dl_dir = os.path.join(OUT, 'snap'); os.makedirs(dl_dir, exist_ok=True)
            # (a) share fails → cannot continue; cancel leaves DB unchanged
            before = canon(await dump(pg))
            await pg.evaluate("() => { window.__origShare = navigator.share; navigator.canShare = () => true; navigator.share = () => Promise.reject(Object.assign(new Error('模擬分享失敗'), { name: 'NotAllowedError' })); }")
            await open_import(pg, base_a)
            await pg.check('dialog.kdlg-import input[name=imode][value=replace]')
            await pg.click('dialog.kdlg-import [data-act=go]'); await pg.click('dialog.kdlg-confirm [data-act=yes]')
            await pg.wait_for_selector('dialog.kdlg-snapshot[open]', timeout=20000)
            go_disabled0 = await pg.locator('dialog.kdlg-snapshot [data-act=go]').is_disabled()
            await pg.check('dialog.kdlg-snapshot #snap-ok')
            go_disabled1 = await pg.locator('dialog.kdlg-snapshot [data-act=go]').is_disabled()
            await pg.click('dialog.kdlg-snapshot [data-act=share]'); await pg.wait_for_timeout(300)
            share_msg = await pg.inner_text('dialog.kdlg-snapshot #snap-status')
            go_disabled2 = await pg.locator('dialog.kdlg-snapshot [data-act=go]').is_disabled()
            await pg.screenshot(path=os.path.join(SHOTS, 'v02_snapshot_share_failed.png'))
            await pg.click('dialog.kdlg-snapshot [data-act=cancel]'); await pg.wait_for_timeout(300)
            await close_all(pg)
            same_a = canon(await dump(pg)) == before
            record('N13a', '覆蓋前備份分享失敗：不宣稱成功、不可繼續覆蓋', go_disabled0 and go_disabled1 and go_disabled2 and '分享失敗' in share_msg and same_a,
                   f'未保存前「繼續覆蓋」停用={go_disabled0}；只勾確認仍停用={go_disabled1}；分享失敗訊息「{share_msg}」後仍停用={go_disabled2}；取消後資料庫不變={same_a}')
            await pg.evaluate("() => { navigator.share = window.__origShare; delete navigator.canShare; }")
            # (b) snapshot cannot be built → paused, cancel → unchanged
            before = canon(await dump(pg))
            await open_import(pg, base_a)
            await pg.evaluate("() => { window.__origDigest = crypto.subtle.digest.bind(crypto.subtle); crypto.subtle.digest = () => Promise.reject(new Error('模擬儲存空間不足')); }")
            await pg.check('dialog.kdlg-import input[name=imode][value=replace]')
            await pg.click('dialog.kdlg-import [data-act=go]'); await pg.click('dialog.kdlg-confirm [data-act=yes]')
            await pg.wait_for_selector('dialog.kdlg-snapfail[open]', timeout=20000)
            fail_txt = (await pg.inner_text('dialog.kdlg-snapfail .kdlg-body')).replace('\n', ' ')
            await pg.screenshot(path=os.path.join(SHOTS, 'v02_snapshot_build_failed.png'))
            await pg.click('dialog.kdlg-snapfail [data-act=cancel]'); await pg.wait_for_timeout(300)
            await pg.evaluate("() => { crypto.subtle.digest = window.__origDigest; }")
            await close_all(pg)
            same_b = canon(await dump(pg)) == before
            record('N13b', '覆蓋前備份無法建立：暫停覆蓋並明確提示', '未變更' in fail_txt and same_b, f'訊息「{fail_txt[:90]}」；取消後資料庫不變={same_b}')
            # (c) happy path: download, confirm, overwrite
            await switch_to(pg, 'Alice'); await goto_page(pg, 'wardrobe')
            await pg.click('#items .item:has-text("A 長褲")'); await pg.click('dialog.kdlg-detail [data-act=edit]')
            await pg.fill('dialog.kdlg-form #g-name', 'A 長褲（覆蓋前修改）'); await pg.click('dialog.kdlg-form [data-act=save]')
            await pg.wait_for_function("() => !document.querySelector('dialog.kdlg-form[open]')")
            await open_import(pg, base_a)
            await pg.check('dialog.kdlg-import input[name=imode][value=replace]')
            await pg.click('dialog.kdlg-import [data-act=go]'); await pg.click('dialog.kdlg-confirm [data-act=yes]')
            await pg.wait_for_selector('dialog.kdlg-snapshot[open]', timeout=20000)
            await pg.screenshot(path=os.path.join(SHOTS, 'v02_snapshot_dialog.png'))
            async with pg.expect_download() as dl:
                await pg.click('dialog.kdlg-snapshot [data-act=dl]')
            snap_path = os.path.join(dl_dir, (await dl.value).suggested_filename); await (await dl.value).save_as(snap_path)
            dis_after_dl = await pg.locator('dialog.kdlg-snapshot [data-act=go]').is_disabled()
            await pg.check('dialog.kdlg-snapshot #snap-ok')
            await pg.click('dialog.kdlg-snapshot [data-act=go]')
            await pg.wait_for_selector('dialog.kdlg-importdone[open]', timeout=30000); await close_all(pg)
            d = await dump(pg)
            names = [g['name'] for g in d['garments'] if g['profileId'] == A_ID]
            sz = zipfile.ZipFile(snap_path); sm = json.loads(sz.read('manifest.json')); sd = json.loads(sz.read('data.json'))
            snap_has_edit = any(g['name'] == 'A 長褲（覆蓋前修改）' for g in sd['garments'])
            record('N13c', '覆蓋前備份可確實取得、確認後才覆蓋', dis_after_dl and 'A 長褲' in names and 'A 長褲（覆蓋前修改）' not in names and snap_has_edit and sm['format'] == 'kasane-backup' and sz.testzip() is None,
                   f'下載後未勾確認仍停用={dis_after_dl}；下載檔 {os.path.basename(snap_path)} 為有效備份且含覆蓋前資料={snap_has_edit}；覆蓋後已還原={("A 長褲" in names)}')
        except Exception as e:
            record('N13', '覆蓋匯入流程', False, repr(e) + traceback.format_exc()[-600:])

        # export from secure context for later cross-check
        d_final_secure = await dump(pg)
        await ctx.close()

        # ---------- non-HTTPS: limited verification must be explicit ----------
        try:
            prof2 = os.path.join(OUT, 'profile-insecure'); shutil.rmtree(prof2, ignore_errors=True)
            ctx2 = await p.chromium.launch_persistent_context(prof2, **launch_opts([f'--host-resolver-rules=MAP kasane.test 127.0.0.1']))
            pg2 = ctx2.pages[0] if ctx2.pages else await ctx2.new_page(); attach(pg2)
            await pg2.goto(INSECURE_URL); await pg2.wait_for_selector('#ob-name')
            secure = await pg2.evaluate('() => [window.isSecureContext, !!(window.crypto && crypto.subtle)]')
            await new_profile(pg2, '非 HTTPS', first=True)
            await add_garment(pg2, FX('g05.jpg'), 'bottom', '丹寧', '牛仔褲')
            before = canon(await dump(pg2))
            r = await open_import(pg2, COMPAT)
            box = await pg2.inner_text('dialog.kdlg-import .verify-box') if r == 'preview' else ''
            claims_full = '完整性檢查已通過' in (await pg2.inner_text('dialog.kdlg-import .kdlg-body')) if r == 'preview' else True
            await pg2.screenshot(path=os.path.join(SHOTS, 'v02_insecure_limited.png'))
            await pg2.click('dialog.kdlg-import [data-act=go]'); await pg2.wait_for_timeout(400)
            still = await pg2.locator('dialog.kdlg-import[open]').count() == 1 and canon(await dump(pg2)) == before
            await pg2.check('dialog.kdlg-import #imp-ack'); await pg2.check('dialog.kdlg-import input[name=imode][value=new]')
            await pg2.click('dialog.kdlg-import [data-act=go]')
            await pg2.wait_for_selector('dialog.kdlg-importdone[open]', timeout=30000)
            done = await pg2.inner_text('dialog.kdlg-importdone .kdlg-body'); await close_all(pg2)
            n = len((await dump(pg2))['garments'])
            record('N14a', '非 HTTPS 無法計算 SHA-256：明確顯示限制、需同意才匯入', secure == [False, False] and r == 'preview' and 'SHA-256' in box and not claims_full and still and '未經 SHA-256' in done and n == 27,
                   f'isSecureContext/crypto.subtle={secure}；提示「{box.replace(chr(10), " ")[:80]}…」；未宣稱完整驗證={not claims_full}；未勾同意不匯入={still}；同意後匯入 {n - 1} 件')
            # tampering is still caught by size checks without hashing
            tam = os.path.join(OUT, 'insecure_tampered.zip')
            open(tam, 'wb').write(craft(open(COMPAT, 'rb').read(), lambda m, d, f: d['garments'][0].update({'brand': 'TAMPERED-BRAND'}), rehash=False))
            r3 = await open_import(pg2, tam); await close_all(pg2)
            # export without checksums, then re-import in a secure context later
            nos = os.path.join(OUT, 'insecure_export.zip'); await export(pg2, 'exp1', nos)
            nm = json.loads(zload(open(nos, 'rb').read())['manifest.json'])
            record('N14b', '非 HTTPS 下竄改仍可由大小檢查擋下；匯出標示未記錄檢查碼', r3 == 'error' and nm.get('checksums') == 'none' and nm['data'].get('sha256') is None, f'竄改備份={r3}；非 HTTPS 匯出 checksums={nm.get("checksums")}')
            await ctx2.close()
            ctx3 = await p.chromium.launch(**{k: v for k, v in launch_opts().items() if k in ('args', 'executable_path')})
            pg3 = await (await ctx3.new_context(viewport={'width': 390, 'height': 844})).new_page(); attach(pg3)
            await pg3.goto(URL); await pg3.wait_for_selector('#ob-name'); await new_profile(pg3, '安全環境', first=True)
            r4 = await open_import(pg3, nos)
            box4 = await pg3.inner_text('dialog.kdlg-import .verify-box') if r4 == 'preview' else ''
            record('N14c', '未記錄檢查碼的備份在 HTTPS 環境：標示僅部分驗證', r4 == 'preview' and '沒有記錄 SHA-256' in box4 and await pg3.locator('dialog.kdlg-import #imp-ack').count() == 1, box4.replace('\n', ' ')[:100])
            await ctx3.close()
        except Exception as e:
            record('N14', '非 HTTPS 驗證限制', False, repr(e) + traceback.format_exc()[-600:])

        # ---------- v0.1 local wardrobe → v0.2 upgrade ----------
        try:
            upg = '/tmp/kasane-upgrade-app'; shutil.rmtree(upg, ignore_errors=True); shutil.copytree(A.v01, upg)
            port = A.port + 16
            srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(port), '--bind', '127.0.0.1'], cwd=upg, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            time.sleep(1)
            prof3 = os.path.join(OUT, 'profile-upgrade'); shutil.rmtree(prof3, ignore_errors=True)
            ctx4 = await p.chromium.launch_persistent_context(prof3, **launch_opts())
            pg4 = ctx4.pages[0] if ctx4.pages else await ctx4.new_page(); attach(pg4)
            u = f'http://127.0.0.1:{port}/'
            await pg4.goto(u)
            # v0.1 reloads once when its service worker first takes control (bug fixed in v0.2); let it settle
            await pg4.wait_for_function('() => !!navigator.serviceWorker.controller', timeout=15000)
            await pg4.wait_for_timeout(1500); await pg4.wait_for_selector('#ob-name')
            await new_profile(pg4, 'v0.1 衣櫥', first=True)
            await add_garment(pg4, FX('g00.jpg'), 'top', '白色', '舊版白T')
            await add_garment(pg4, FX('transparent.png'), 'top', '藍色', '舊版透明圖')
            await add_garment(pg4, FX('g18.jpg'), 'intimate', '裸膚', '舊版內衣')
            await make_capsule(pg4, '舊版膠囊', ['舊版白T', '舊版內衣'])
            await new_profile(pg4, 'v0.1 第二衣櫥'); await add_garment(pg4, FX('g14.jpg'), 'lounge', '綠色', '舊版睡衣')
            v01_backup = os.path.join(OUT, 'live_v01_backup.zip'); await export(pg4, 'expall', v01_backup)
            await pg4.reload(); await pg4.wait_for_selector('#main .intro'); await pg4.wait_for_timeout(800)
            before = await dump(pg4)
            label_before = await pg4.inner_text('.footer')
            # deploy v0.2 over v0.1 (same folder, like a GitHub Pages update)
            for item in os.listdir(A.project):
                if item in ('tests', 'docs'): continue
                s_ = os.path.join(A.project, item); d_ = os.path.join(upg, item)
                if os.path.isdir(s_): shutil.rmtree(d_, ignore_errors=True); shutil.copytree(s_, d_)
                else: shutil.copy2(s_, d_)
            await pg4.evaluate('async () => { const r = await navigator.serviceWorker.getRegistration(); await r.update(); }')
            await pg4.wait_for_selector('#banner:not([hidden])', timeout=20000)
            await pg4.screenshot(path=os.path.join(SHOTS, 'v02_upgrade_banner.png'))
            async with pg4.expect_navigation(timeout=20000): await pg4.click('#banner button')
            await pg4.wait_for_selector('#main .intro', timeout=15000); await pg4.wait_for_timeout(800)
            after = await dump(pg4)
            label_after = await pg4.inner_text('.footer')
            caches = await pg4.evaluate('async () => caches.keys()')
            keep = lambda d: canon({k: d[k] for k in ['profiles', 'garments', 'assets', 'capsules']})
            await goto_page(pg4, 'wardrobe')
            imgs = await pg4.evaluate("async () => { await new Promise(r=>setTimeout(r,600)); const im=[...document.querySelectorAll('#items img')]; return [im.length, im.every(i=>i.complete&&i.naturalWidth>0)]; }")
            await add_garment(pg4, FX('g09.jpg'), 'shoes', '米白', '升級後新增')
            n_after = len((await dump(pg4))['garments'])
            bra = next(g for g in after['garments'] if g['name'] == '舊版內衣'); lounge = next(g for g in after['garments'] if g['name'] == '舊版睡衣')
            record('N15', f'v0.1 本機衣櫥升級至目前版本（{APP_LABEL}）：資料完整保留', keep(before) == keep(after) and after['version'] == 1 and 'v0.1' in label_before and label_after != label_before and caches == [f'kasane-wardrobe-shell-{SW_VER}'] and imgs[1] and n_after == len(after['garments']) + 1
                   and bra['analysis']['includeInOutfits'] is False and bra['analysis']['includeInTryOn'] is False and lounge['analysis']['includeInOutfits'] is False and lounge['analysis']['includeInTryOn'] is True,
                   f'IndexedDB 版本 {before["version"]}→{after["version"]}（未重建）；衣櫥／衣物／圖片／膠囊逐筆一致={keep(before) == keep(after)}；頁尾「{label_before}」→「{label_after}」；快取={caches}；縮圖 {imgs}；升級後可新增；貼身衣物／居家服分析預設保留')
            r5 = await open_import(pg4, v01_backup)
            ok5 = await pg4.locator('dialog.kdlg-import .verify-box.ok').count() == 1 if r5 == 'preview' else False
            done5 = await finish_import(pg4, 'merge') if r5 == 'preview' else 'REJECTED'
            same5 = keep(await dump(pg4)) != '' and len((await dump(pg4))['garments']) == n_after
            record('N15b', '升級後匯入 v0.1 現場產生的備份（合併）', r5 == 'preview' and ok5 and same5, f'完整驗證={ok5}；合併後件數不變={same5}；{done5.replace(chr(10), " ")[:80]}')
            await ctx4.close(); srv.terminate()
        except Exception as e:
            record('N15', 'v0.1 → v0.2 升級', False, repr(e) + traceback.format_exc()[-600:])

    summary = {'total': len(results), 'passed': sum(r['pass'] for r in results), 'console_errors': console_errors[:30], 'results': results,
               'env': 'Chromium (Google Chrome headless) via Playwright on Linux — not iPhone Safari / not macOS Safari'}
    json.dump(summary, open(os.path.join(OUT, 'results_v02.json'), 'w'), ensure_ascii=False, indent=2)
    print(f"\n{summary['passed']}/{summary['total']} passed; console errors: {len(console_errors)}")
    for c in console_errors[:10]: print('  console:', c)

asyncio.run(run())
