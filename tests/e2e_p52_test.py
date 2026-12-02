"""KASANE. Phase 5 v0.2 — weather refresh / freshness / cross-day / rain wording / cold mornings (Chromium via Playwright).

Open-Meteo is unreachable from the test environment, so its responses are mocked with Playwright routes in the
documented format  [MOCK]. Time is controlled with Playwright's clock (setSystemTime) — no waiting.

Usage (from project root):
  python3 -m http.server 8765 --bind 127.0.0.1 &
  python3 tests/e2e_p52_test.py --out /tmp/kasane-qa-p52 --p51 /path/to/KASANE_Phase5_v0.1 --chrome /usr/bin/google-chrome
"""
import argparse, asyncio, datetime, json, os, re, shutil, subprocess, sys, time, traceback
from playwright.async_api import async_playwright

ap = argparse.ArgumentParser()
ap.add_argument('--port', type=int, default=8765)
ap.add_argument('--out', required=True)
ap.add_argument('--chrome', default='')
ap.add_argument('--p51', required=True, help='folder of the Phase 5 v0.1 release (local upgrade test)')
ap.add_argument('--project', default=os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
A = ap.parse_args()
# current versions, read from the app itself (the test keeps working after later version bumps)
CUR_SW = re.search(r"const VERSION = '([^']+)'", open(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'service-worker.js')).read()).group(1)
CUR_LABEL = re.search(r'PHASE [0-9.]+( · v[0-9.]+)?', open(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'js', 'app.js')).read()).group(0)
URL = f'http://127.0.0.1:{A.port}/'
OUT = A.out; os.makedirs(os.path.join(OUT, 'screens'), exist_ok=True)
results, console_errors = [], []
TZ = datetime.timezone(datetime.timedelta(hours=8))
T0 = datetime.datetime(2026, 11, 27, 9, 0, tzinfo=TZ)
def ms(dt): return int(dt.timestamp() * 1000)
def record(tid, name, ok, detail=''):
    results.append({'id': tid, 'name': name, 'pass': bool(ok), 'detail': detail}); print(('PASS ' if ok else 'FAIL ') + f'[{tid}] {name} — {detail}', flush=True)

WX = {'mode': 'ok', 'date': '2026-11-27', 'tmax': 23.8, 'tmin': 17.2, 'prob': 20, 'delay': 0, 'hits': []}
async def wx_route(route):
    WX['hits'].append(route.request.url)
    if WX['delay']: await asyncio.sleep(WX['delay'])
    if WX['mode'] == 'abort': return await route.abort('internetdisconnected')
    if WX['mode'] == 'fail': return await route.fulfill(status=503, body='busy', headers={'Access-Control-Allow-Origin': '*'})
    tmax, tmin = (5, 22) if WX['mode'] == 'inverted' else (WX['tmax'], WX['tmin'])
    body = {'latitude': 25.0, 'longitude': 121.5, 'timezone': 'Asia/Taipei', 'utc_offset_seconds': 28800,
            'current': {'time': WX['date'] + 'T09:00', 'temperature_2m': round((tmax + tmin) / 2, 1), 'apparent_temperature': tmin, 'weather_code': 2, 'precipitation': 0},
            'daily': {'time': [WX['date']], 'weather_code': [2], 'temperature_2m_max': [tmax], 'temperature_2m_min': [tmin], 'precipitation_probability_max': [WX['prob']],
                      'apparent_temperature_max': [tmax - 1], 'apparent_temperature_min': [tmin - 1]}}
    await route.fulfill(status=200, content_type='application/json', body=json.dumps(body), headers={'Access-Control-Allow-Origin': '*'})
async def geo_route(route):
    await route.fulfill(status=200, content_type='application/json', headers={'Access-Control-Allow-Origin': '*'},
                        body=json.dumps({'results': [{'name': '臺北市', 'latitude': 25.04776, 'longitude': 121.53185, 'country': '臺灣', 'admin1': '臺灣省', 'timezone': 'Asia/Taipei'}]}))

IDB_PROFILES = """async () => { const db = await import('./js/db.js'); return (await db.listProfiles()).map((p) => ({ name: p.name, loc: p.settings.weather && p.settings.weather.location })); }"""
async def close_all(pg):
    for _ in range(6):
        if not await pg.locator('dialog.kdlg[open]').count(): return
        await pg.locator('dialog.kdlg[open] [data-act=__close]').last.click(); await pg.wait_for_timeout(100)
async def goto(pg, name): await close_all(pg); await pg.click(f'nav [data-a=go][data-v={name}]'); await pg.wait_for_timeout(250)
async def card(pg): return (await pg.inner_text('.wxcard')).replace('\n', ' ')
async def toast_text(pg):
    await pg.wait_for_timeout(250); t = pg.locator('.toast, #toast, [role=status].toast')
    return ' '.join(await t.all_inner_texts()) if await t.count() else ''
async def set_time(pg, dt): await pg.clock.set_system_time(dt)
async def resume(pg):
    """Simulate the app coming back from the background."""
    await pg.evaluate("() => document.dispatchEvent(new Event('visibilitychange'))"); await pg.wait_for_timeout(700)
async def open_settings(pg):
    await close_all(pg); await pg.click('#profilebtn'); await pg.click('dialog.kdlg[open] [data-act=settings]'); await pg.wait_for_selector('dialog.kdlg-settings[open]')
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
async def pick_city(pg):
    await goto(pg, 'home'); await pg.click('[data-a=wxcity]'); await pg.fill('#wx-q', '台北'); await pg.click('dialog.kdlg-city [data-act=find]')
    await pg.wait_for_selector('dialog.kdlg-city [data-act=pick]'); await pg.click('dialog.kdlg-city [data-act=pick]'); await pg.wait_for_timeout(1200)
async def manual(pg, tmax, tmin, rain=False):
    await goto(pg, 'home'); await pg.click('[data-a=wxmanual]'); await pg.fill('#mx-max', str(tmax)); await pg.fill('#mx-min', str(tmin))
    if rain: await pg.check('#mx-rain')
    else: await pg.uncheck('#mx-rain')
    await pg.click('dialog[open] [data-act=ok]'); await today_ready(pg)
async def today_ready(pg, timeout=30000):
    await pg.wait_for_function("() => { const m = document.querySelector('#main'); return m && !m.querySelector('[data-prog]') && (m.querySelector('.today-look') || /沒有完全符合|需要今天的天氣資料|設定天氣/.test(m.innerText)); }", timeout=timeout)
    await pg.wait_for_timeout(200)

async def run():
    async with async_playwright() as p:
        lo = dict(args=['--no-sandbox']); lo.update({'executable_path': A.chrome} if A.chrome else {})
        br = await p.chromium.launch(**lo)
        ctx = await br.new_context(viewport={'width': 1280, 'height': 900}, locale='zh-TW', timezone_id='Asia/Taipei')
        await ctx.route('https://api.open-meteo.com/**', wx_route); await ctx.route('https://geocoding-api.open-meteo.com/**', geo_route)
        pg = await ctx.new_page()
        pg.on('console', lambda m: console_errors.append(m.text) if m.type == 'error' and 'favicon' not in m.text and 'ERR_INTERNET_DISCONNECTED' not in m.text and 'Failed to load resource' not in m.text else None)
        pg.on('pageerror', lambda e: console_errors.append('PAGEERROR ' + str(e)))
        await pg.clock.install(time=T0)
        await pg.goto(URL); await pg.wait_for_selector('#ob-name')
        await new_profile(pg, '小雅', first=True)

        # ---------- W01 manual refresh: 2-min minimum only (v0.1: blocked by the 30-min cache) ----------
        try:
            WX.update(mode='ok', date='2026-11-27'); WX['hits'].clear()
            await pick_city(pg); n0 = len(WX['hits'])
            await set_time(pg, T0 + datetime.timedelta(minutes=1)); await pg.click('[data-a=wxrefresh]'); t1 = await toast_text(pg); n1 = len(WX['hits'])
            await set_time(pg, T0 + datetime.timedelta(minutes=15)); await pg.click('[data-a=wxrefresh]'); await pg.wait_for_timeout(800); t2 = await toast_text(pg); n2 = len(WX['hits'])
            c = await card(pg)
            record('W01', '[MOCK] 2 分鐘內手動更新不重複請求；15 分鐘後手動更新確實發出請求', n0 == 1 and n1 == 1 and '剛更新過' in t1 and n2 == 2 and '09:15' in c,
                   f'請求 {n0}→{n1}→{n2}；提示「{t1[:30]}」「{t2[:20]}」；卡片取得時間 {re.findall(r"取得時間 [0-9/ :]+", c)}')
        except Exception as e: record('W01', '手動更新', False, repr(e) + traceback.format_exc()[-400:])

        # ---------- W02 page switches don't fetch; app resume / re-entering Home after expiry re-checks ----------
        try:
            n0 = len(WX['hits'])
            for name in ['wardrobe', 'home', 'styling', 'home']: await goto(pg, name)
            n1 = len(WX['hits'])
            await set_time(pg, T0 + datetime.timedelta(minutes=15 + 31)); await resume(pg); n2 = len(WX['hits'])
            await resume(pg); n3 = len(WX['hits'])
            await set_time(pg, T0 + datetime.timedelta(minutes=46 + 31)); await goto(pg, 'wardrobe'); await goto(pg, 'home'); await pg.wait_for_timeout(800); n4 = len(WX['hits'])
            record('W02', '[MOCK] 切換頁面不請求；App 從背景恢復或重新進入首頁時，快取過期才重新取得（無背景輪詢）', n1 == n0 and n2 == n0 + 1 and n3 == n2 and n4 == n3 + 1,
                   f'請求：切頁 {n0}→{n1}；過期後恢復 {n2}；再恢復 {n3}；再過期後回首頁 {n4}')
        except Exception as e: record('W02', '恢復', False, repr(e) + traceback.format_exc()[-400:])

        # ---------- W03 stale state recomputed from the clock without network ----------
        try:
            WX['mode'] = 'abort'; base = T0 + datetime.timedelta(minutes=77)
            await set_time(pg, base + datetime.timedelta(minutes=20)); await goto(pg, 'wardrobe'); await goto(pg, 'home'); c1 = await card(pg)
            await set_time(pg, base + datetime.timedelta(hours=3, minutes=10)); await resume(pg); c2 = await card(pg)
            await pg.screenshot(path=os.path.join(OUT, 'screens', 'p52_weather_stale.png'))
            record('W03', '[MOCK] 沒有新資料時依目前時間重新計算過期狀態（3 小時後標示「可能已過期」）', '可能已過期' not in c1 and '可能已過期' in c2 and '無法連線' in c2, f'20 分鐘後「{c1[:40]}」；3 小時後「{c2[:90]}」')
        except Exception as e: record('W03', '過期', False, repr(e) + traceback.format_exc()[-400:])

        # ---------- W04 cross-day: yesterday's forecast is never today's ----------
        try:
            nxt = datetime.datetime(2026, 11, 28, 0, 30, tzinfo=TZ)
            await set_time(pg, nxt); await resume(pg); await today_ready(pg)
            c = await card(pg); main = await pg.inner_text('#main'); looks = await pg.locator('.today-look').count()
            await pg.screenshot(path=os.path.join(OUT, 'screens', 'p52_weather_not_today.png'))
            WX.update(mode='ok', date='2026-11-28', tmax=19, tmin=12)
            await set_time(pg, nxt + datetime.timedelta(minutes=5)); await pg.click('[data-a=wxrefresh]'); await pg.wait_for_timeout(900); c2 = await card(pg)
            record('W04', '[MOCK] 跨日後前一天的天氣不當成今日天氣；不推薦穿搭；更新後恢復', '不是今日資料' in c and '11/27' in c and looks == 0 and '需要今天的天氣資料' in main and '12–19' in c2 and '不是今日' not in c2,
                   f'跨日卡片「{c[:80]}」；推薦卡 {looks}；更新後「{c2[:50]}」')
        except Exception as e: record('W04', '跨日', False, repr(e) + traceback.format_exc()[-400:])

        # ---------- W05 failure back-off in the UI ----------
        try:
            WX['mode'] = 'fail'; n0 = len(WX['hits']); base = datetime.datetime(2026, 11, 28, 1, 0, tzinfo=TZ)
            await set_time(pg, base); await pg.click('[data-a=wxrefresh]'); await pg.wait_for_timeout(700); t1 = await toast_text(pg); n1 = len(WX['hits'])
            await set_time(pg, base + datetime.timedelta(seconds=40)); await pg.click('[data-a=wxrefresh]'); t2 = await toast_text(pg); n2 = len(WX['hits'])
            await set_time(pg, base + datetime.timedelta(seconds=50)); await resume(pg); n3 = len(WX['hits'])
            c = await card(pg)
            record('W05', '[MOCK] 更新失敗後 2 分鐘內不反覆請求（手動或恢復），保留上次資料並說明', n1 == n0 + 1 and n2 == n1 and n3 == n1 and '秒後再試' in t2 and 'HTTP 503' in c and '12–19' in c,
                   f'請求 {n0}→{n1}→{n2}→{n3}；提示「{t1[:30]}」「{t2[:40]}」；卡片「{c[:70]}」')
        except Exception as e: record('W05', '失敗退避', False, repr(e) + traceback.format_exc()[-400:])

        # ---------- W06 clearing the weather cache clears memory state; Home fetches again ----------
        try:
            WX['mode'] = 'ok'; n0 = len(WX['hits'])
            FA = "() => { const c = JSON.parse(localStorage.getItem('kasane-weather-v1') || '{}'); const e = Object.values(c)[0]; return e ? e.data.fetchedAt : null; }"
            f0 = await pg.evaluate(FA)
            await set_time(pg, datetime.datetime(2026, 11, 28, 1, 1, 30, tzinfo=TZ))   # still inside the 2-min back-off and the 30-min cache
            await open_settings(pg); await pg.click('dialog.kdlg-settings [data-act=wxclear]'); await pg.wait_for_timeout(300); await close_all(pg)
            await goto(pg, 'home'); await pg.wait_for_timeout(900); n1 = len(WX['hits']); c = await card(pg); f1 = await pg.evaluate(FA)
            record('W06', '[MOCK] 清除天氣暫存同步清除記憶體狀態（含失敗退避），首頁立即重新取得', n1 == n0 + 1 and f1 and f1 > f0 and 'HTTP 503' not in c and '12–19' in c, f'請求 {n0}→{n1}；取得時間 {f0}→{f1}；卡片「{c[:50]}」')
        except Exception as e: record('W06', '清除快取', False, repr(e) + traceback.format_exc()[-400:])

        # ---------- W07 invalid forecast (max < min) is rejected ----------
        try:
            await new_profile(pg, '異常資料'); WX['mode'] = 'inverted'
            await pg.evaluate("async () => (await import('./js/weather/weather.js')).clearWeatherCache()")
            await pick_city(pg); c = await card(pg); nums = re.findall(r'\d+\s*°C', c)
            record('W07', '[MOCK] 最高溫低於最低溫的資料被拒絕，不顯示任何溫度', '最高溫低於最低溫' in c and not nums, f'卡片「{c[:70]}」')
        except Exception as e: record('W07', '異常資料', False, repr(e) + traceback.format_exc()[-400:])

        # ---------- W08 manual weather set yesterday must be re-confirmed ----------
        try:
            await set_time(pg, datetime.datetime(2026, 11, 28, 21, 0, tzinfo=TZ))
            await open_settings(pg); await pg.click('dialog.kdlg-settings [data-act=demo]')
            await pg.wait_for_selector('#modebadge:not([hidden])', state='attached', timeout=30000); await pg.wait_for_timeout(600)
            await manual(pg, 24, 18); before = await pg.locator('.today-look').count()
            await set_time(pg, datetime.datetime(2026, 11, 29, 7, 0, tzinfo=TZ)); await resume(pg); await today_ready(pg)
            c = await card(pg); after = await pg.locator('.today-look').count()
            await pg.screenshot(path=os.path.join(OUT, 'screens', 'p52_manual_reconfirm.png'))
            await pg.click('[data-a=wxmanualkeep]'); await today_ready(pg); kept = await pg.locator('.today-look').count(); c2 = await card(pg)
            record('W08', '手動天氣跨日後提醒重新確認，確認前不推薦；按「今天沿用」後恢復', before >= 1 and '需要重新確認' in c and '11/28' in c and after == 0 and kept >= 1 and '11/29' in c2,
                   f'設定當天推薦 {before} 套；隔天卡片「{c[:60]}」推薦 {after}；沿用後 {kept} 套')
        except Exception as e: record('W08', '手動跨日', False, repr(e) + traceback.format_exc()[-400:])

        # ---------- W09 22°C / 5°C in the UI ----------
        try:
            await manual(pg, 22, 5); meta = await pg.inner_text('#main .result-meta'); n = await pg.locator('.today-look').count()
            await pg.click('.today-look [data-a=tdwhy] >> nth=0'); why = await pg.inner_text('dialog.kdlg[open]'); await close_all(pg)
            LAYER = """async () => { const s = await import('./js/state.js'); const eng = await import('./js/engine/engine.js'); const db = await import('./js/db.js'); const t = await import('./js/weather/today.js');
              const pid = s.S.profile.id; const [garments, capsules, profile] = await Promise.all([db.listGarments(pid), db.listCapsules(pid), db.getProfile(pid)]);
              const cond = t.conditionsFromWeather({ tmax: 22, tmin: 5, precipProb: 0 }, 10);
              const r = eng.recommend({ garments, capsules, hiddenCategories: profile.settings.hiddenCategories, options: { profileId: pid, season: cond.season } }, { limit: 30 });
              const w = t.applyWeather(r.items, new Map(garments.map((g) => [g.id, g])), cond); return { engine: r.items.length, kept: w.items.length, removed: w.removed.length, cond }; }"""
            lay = await pg.evaluate(LAYER)
            await pg.screenshot(path=os.path.join(OUT, 'screens', 'p52_today_22_5.png'), full_page=True)
            record('W09', '22°C／5°C：顯示早晚偏冷與保暖提醒，不因早晚低溫排除白天適合的穿搭', '早晚偏冷' in meta and n >= 1 and '早晚' in why and lay['removed'] == 0 and lay['kept'] == lay['engine'] and not lay['cond']['cold'],
                   f'頁面「{meta[:40]}」，{n} 套；引擎 {lay["engine"]} 套 → 保留 {lay["kept"]}、排除 {lay["removed"]}')
        except Exception as e: record('W09', '22/5', False, repr(e) + traceback.format_exc()[-400:])

        # ---------- W10 rain wording in the UI: 「不防水」shoes are not promoted ----------
        try:
            await pg.evaluate("""async () => { const s = await import('./js/state.js'); const db = await import('./js/db.js'); const pid = s.S.profile.id;
              for (const g of await db.listGarments(pid)) if (g.category === 'shoes') await db.saveGarment(pid, { ...g, notes: '不防水，雨天不可穿' }); s.emit('data'); }""")
            await pg.wait_for_timeout(500); await manual(pg, 22, 18, rain=True)
            txt = await pg.inner_text('#main .today-grid'); boosted = '有標示防水' in txt
            record('W10', '雨天：鞋子備註「不防水，雨天不可穿」不被當成防水，並顯示提醒', not boosted and '不防水或不適合雨天' in txt, f'推薦卡含提醒={("不防水或不適合雨天" in txt)}；誤判為防水={boosted}')
        except Exception as e: record('W10', '防水否定', False, repr(e) + traceback.format_exc()[-400:])

        # ---------- W11 offline: manual weather keeps today's outfit working ----------
        try:
            await switch_to(pg, '小雅'); await ctx.set_offline(True); WX['mode'] = 'abort'
            await set_time(pg, datetime.datetime(2026, 11, 29, 12, 0, tzinfo=TZ)); await resume(pg); c = await card(pg)
            await switch_to(pg, '測試衣櫥'); await manual(pg, 20, 14); n = await pg.locator('.today-look').count()
            await ctx.set_offline(False)
            record('W11', '[MOCK] 離線且沒有今日資料時明確說明，手動設定氣溫仍可推薦今日穿搭', ('不是今日資料' in c or '無法' in c) and n >= 1, f'離線卡片「{c[:60]}」；手動後推薦 {n} 套')
        except Exception as e: await ctx.set_offline(False); record('W11', '離線替代', False, repr(e) + traceback.format_exc()[-400:])

        # ---------- W12 multi-profile isolation + in-flight request across a profile switch ----------
        try:
            WX.update(mode='ok', date='2026-11-29', tmax=27, tmin=21, delay=2.0)
            await set_time(pg, datetime.datetime(2026, 11, 29, 13, 0, tzinfo=TZ))
            await switch_to(pg, '小雅'); await goto(pg, 'home'); await pg.click('[data-a=wxrefresh]')
            await switch_to(pg, '異常資料'); await goto(pg, 'home'); await pg.wait_for_timeout(2600); cb = await card(pg)
            await switch_to(pg, '測試衣櫥'); await goto(pg, 'home'); ct = await card(pg)
            await switch_to(pg, '小雅'); await goto(pg, 'home'); await pg.wait_for_timeout(800); ca = await card(pg)
            prof = {x['name']: x['loc'] for x in await pg.evaluate(IDB_PROFILES)}
            WX['delay'] = 0
            record('W12', '[MOCK] 多使用者隔離：各衣櫥的城市與天氣分開；切換衣櫥時進行中的請求不顯示在其他衣櫥', '21–27' in ca and '21–27' not in ct and prof.get('測試衣櫥') is None and prof.get('小雅'),
                   f'小雅「{ca[:40]}」；測試衣櫥「{ct[:30]}」；異常資料（同城市，共用天氣暫存）「{cb[:30]}」；城市設定 { {k: (v or {}).get("name") for k, v in prof.items()} }')
        except Exception as e: WX['delay'] = 0; record('W12', '多衣櫥', False, repr(e) + traceback.format_exc()[-400:])
        # ---------- W13 local upgrade Phase 5 v0.1 → v0.2: IndexedDB, model cache and city kept ----------
        try:
            upg = '/tmp/kasane-upgrade-p52'; shutil.rmtree(upg, ignore_errors=True); shutil.copytree(A.p51, upg)
            port = A.port + 26
            srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(port), '--bind', '127.0.0.1'], cwd=upg, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1)
            c2 = await br.new_context(viewport={'width': 390, 'height': 844}, locale='zh-TW', timezone_id='Asia/Taipei')
            await c2.route('https://api.open-meteo.com/**', wx_route); await c2.route('https://geocoding-api.open-meteo.com/**', geo_route)
            WX.update(mode='ok', date=datetime.datetime.now(TZ).strftime('%Y-%m-%d'), delay=0)
            p2 = await c2.new_page(); p2.on('pageerror', lambda e: console_errors.append('[upgrade] PAGEERROR ' + str(e)))
            await p2.goto(f'http://127.0.0.1:{port}/'); await p2.wait_for_selector('#ob-name'); await p2.wait_for_function('() => !!navigator.serviceWorker.controller', timeout=15000)
            await new_profile(p2, '升級衣櫥', first=True); await pick_city(p2)
            await open_settings(p2); await p2.click('dialog.kdlg-settings [data-act=demo]'); await p2.wait_for_selector('#modebadge:not([hidden])', state='attached', timeout=30000)
            await p2.evaluate("async () => { const s = await import('./js/ai/store.js'); await s.downloadAssets(['runtime', 'segment']); }")
            DUMP = """async () => { const db = await new Promise((r) => { const q = indexedDB.open('kasane-wardrobe'); q.onsuccess = () => r(q.result); });
              const get = (st) => new Promise((r) => { const t = db.transaction(st).objectStore(st).getAll(); t.onsuccess = () => r(t.result.map((x) => { const { data, ...rest } = x; return rest; })); });
              const o = { v: db.version }; for (const st of ['profiles', 'garments', 'assets', 'capsules', 'outfits', 'wearLogs', 'wishlist']) o[st] = (await get(st)).sort((a, b) => a.id < b.id ? -1 : 1); db.close();
              const ai = (await caches.has('kasane-ai-models-v1')) ? (await (await caches.open('kasane-ai-models-v1')).keys()).map((r) => new URL(r.url).pathname).sort() : [];
              return { db: o, ai, shells: (await caches.keys()).filter((k) => k.startsWith('kasane-wardrobe-shell-')) }; }"""
            before = await p2.evaluate(DUMP); label0 = await p2.inner_text('.footer')
            for item in os.listdir(A.project):
                if item in ('tests', 'docs'): continue
                s_ = os.path.join(A.project, item); d_ = os.path.join(upg, item)
                if os.path.isdir(s_): shutil.rmtree(d_, ignore_errors=True); shutil.copytree(s_, d_)
                else: shutil.copy2(s_, d_)
            await p2.evaluate('async () => { const r = await navigator.serviceWorker.getRegistration(); await r.update(); }')
            await p2.wait_for_selector('#banner:not([hidden])', timeout=20000)
            async with p2.expect_navigation(timeout=20000): await p2.click('#banner button')
            await p2.wait_for_selector('#main .intro', timeout=15000); await p2.wait_for_timeout(800)
            after = await p2.evaluate(DUMP); label1 = await p2.inner_text('.footer')
            await c2.close(); srv.terminate()
            record('W13', 'Phase 5 v0.1 本機資料升級至目前版本：IndexedDB 逐筆一致、AI 模型快取與城市設定保留', json.dumps(before['db'], sort_keys=True) == json.dumps(after['db'], sort_keys=True) and before['ai'] == after['ai'] and len(after['ai']) == 2 and after['shells'] == [f'kasane-wardrobe-shell-{CUR_SW}'] and CUR_LABEL in label1,
                   f'IndexedDB 一致={json.dumps(before["db"], sort_keys=True) == json.dumps(after["db"], sort_keys=True)}；模型快取 {before["ai"]}→{after["ai"]}；外殼快取 {before["shells"]}→{after["shells"]}；「{label0}」→「{label1}」')
        except Exception as e: record('W13', '升級', False, repr(e) + traceback.format_exc()[-500:])
        await br.close()
    summary = {'total': len(results), 'passed': sum(r['pass'] for r in results), 'console_errors': console_errors[:30], 'results': results,
               'env': 'Chromium (Google Chrome headless) via Playwright on Linux; Open-Meteo responses mocked; time controlled with Playwright clock.'}
    json.dump(summary, open(os.path.join(OUT, 'results_p52.json'), 'w'), ensure_ascii=False, indent=2)
    print(f"\n{summary['passed']}/{summary['total']} passed; console errors: {len(console_errors)}")
    for c in console_errors[:10]: print('  console:', c)
asyncio.run(run())
