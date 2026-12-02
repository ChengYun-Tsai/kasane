"""Screenshots of the main screens changed in Phase 5.1, for one app version (run once per version).
Usage: python3 tests/capture_before_after.py --url http://127.0.0.1:8765/ --out docs/screenshots/phase5.1/after --chrome /usr/bin/google-chrome"""
import argparse, asyncio, os
from playwright.async_api import async_playwright
ap = argparse.ArgumentParser(); ap.add_argument('--url', required=True); ap.add_argument('--out', required=True); ap.add_argument('--chrome', default='')
ap.add_argument('--photo', default=os.path.join(os.path.dirname(os.path.abspath(__file__)), 'ai_images', 'p21_shirt.jpg'))
A = ap.parse_args(); os.makedirs(A.out, exist_ok=True)
async def main():
    async with async_playwright() as p:
        br = await p.chromium.launch(**({'executable_path': A.chrome} if A.chrome else {}), args=['--no-sandbox'])
        for w, h in ((390, 844), (1280, 900)):
            ctx = await br.new_context(viewport={'width': w, 'height': h}, locale='zh-TW', timezone_id='Asia/Taipei', device_scale_factor=2 if w < 500 else 1)
            await ctx.route('https://geocoding-api.open-meteo.com/**', lambda r: r.fulfill(status=200, content_type='application/json', headers={'Access-Control-Allow-Origin': '*'}, body='{"results":[{"name":"东京都","admin1":"东京都","country":"日本","country_code":"JP","latitude":35.69,"longitude":139.69,"timezone":"Asia/Tokyo"}]}'))
            pg = await ctx.new_page(); await pg.goto(A.url); await pg.wait_for_selector('#ob-name'); await pg.fill('#ob-name', '小雅'); await pg.click('[data-a=obcreate]'); await pg.wait_for_timeout(800)
            await pg.click('#profilebtn'); await pg.click('dialog.kdlg[open] [data-act=settings]'); await pg.click('dialog.kdlg-settings [data-act=demo]')
            await pg.wait_for_selector('#modebadge:not([hidden])', state='attached', timeout=30000); await pg.wait_for_timeout(800)
            await pg.click('nav [data-a=go][data-v=wardrobe]'); await pg.wait_for_timeout(800)
            await pg.screenshot(path=os.path.join(A.out, f'wardrobe_{w}.png'), full_page=True)
            await pg.click('#main .intro [data-a=add]'); await pg.wait_for_selector('dialog.kdlg-form[open]')
            await pg.set_input_files('dialog.kdlg-form #in-upload', A.photo); await pg.wait_for_selector('.crop-box'); await pg.wait_for_timeout(400)
            await pg.screenshot(path=os.path.join(A.out, f'form_photo_{w}.png'))
            await pg.click('dialog.kdlg-form [data-act=cat][data-v=top]'); await pg.select_option('#g-sub', 'shirt')
            await pg.locator('#g-pcolor').scroll_into_view_if_needed(); await pg.wait_for_timeout(200)
            await pg.screenshot(path=os.path.join(A.out, f'form_basic_{w}.png'))
            if await pg.locator('details.more').count():
                await pg.click('details.more summary'); await pg.locator('details.more').scroll_into_view_if_needed(); await pg.wait_for_timeout(200)
                await pg.screenshot(path=os.path.join(A.out, f'form_advanced_{w}.png'))
            await pg.locator('dialog.kdlg[open] [data-act=__close]').last.click(); await pg.wait_for_timeout(200)
            if await pg.locator('dialog.kdlg-confirm[open]').count(): await pg.click('dialog.kdlg-confirm [data-act=yes]')
            await pg.locator('#items .item').first.click(); await pg.wait_for_selector('dialog.kdlg-detail'); await pg.wait_for_timeout(500)
            await pg.screenshot(path=os.path.join(A.out, f'detail_{w}.png'))
            await pg.locator('dialog.kdlg[open] [data-act=__close]').last.click()
            await pg.click('nav [data-a=go][data-v=home]'); await pg.wait_for_timeout(300); await pg.click('[data-a=wxcity]'); await pg.wait_for_selector('dialog.kdlg-city')
            await pg.fill('#wx-q', 'Tokyo'); await pg.click('dialog.kdlg-city [data-act=find]'); await pg.wait_for_timeout(600)
            await pg.screenshot(path=os.path.join(A.out, f'city_picker_{w}.png'))
            await ctx.close()
        await br.close()
asyncio.run(main())
