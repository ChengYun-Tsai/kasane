"""KASANE. Phase 5 — real model validation on the 40 CC0 photos (Chromium, ONNX Runtime Web WASM).

Runs the app's own AI modules inside the app page (same CSP, same worker, same cache) and compares the
suggestions with the human labels in tests/ai_images/labels.json. Nothing is simulated.

Usage: python3 tests/ai_validation.py --out docs/ai-results.json --sheet docs/screenshots/phase5/ai_cutouts.jpg [--chrome /usr/bin/google-chrome]
"""
import argparse, asyncio, base64, json, os, time
from playwright.async_api import async_playwright

ap = argparse.ArgumentParser()
ap.add_argument('--port', type=int, default=8765)
ap.add_argument('--out', required=True)
ap.add_argument('--sheet', default='')
ap.add_argument('--chrome', default='')
ap.add_argument('--project', default=os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
A = ap.parse_args()
IMG = os.path.join(A.project, 'tests', 'ai_images')
labels = json.load(open(os.path.join(IMG, 'labels.json'), encoding='utf-8'))

RUN = """async ([b64, name]) => {
  const cl = await import('./js/ai/client.js'); const m = await import('./js/models.js');
  const bin = atob(b64); const u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  const bmp = await createImageBitmap(new Blob([u8], { type: 'image/jpeg' }));
  const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height; c.getContext('2d').drawImage(bmp, 0, 0);
  const t0 = performance.now(); const seg = await cl.segment(c); const tSeg = performance.now() - t0;
  const t1 = performance.now(); const cls = await cl.classify(c); const tCls = performance.now() - t1;
  const col = cl.colorsFromMask(c, seg.mask, seg.size, m.COLORS, m.MULTI_COLOR);
  const cut = cl.applyMask(c, seg.mask, seg.size);
  const th = document.createElement('canvas'); const s = 220 / Math.max(c.width, c.height); th.width = Math.round(c.width * s); th.height = Math.round(c.height * s);
  const tx = th.getContext('2d'); for (let y = 0; y < th.height; y += 10) for (let x = 0; x < th.width; x += 10) { tx.fillStyle = ((x + y) / 10) % 2 ? '#ddd' : '#fff'; tx.fillRect(x, y, 10, 10); }
  tx.drawImage(cut, 0, 0, th.width, th.height);
  return { name, segMs: Math.round(tSeg), segInfer: seg.ms.infer, segLoad: seg.ms.load, clsMs: Math.round(tCls), clsInfer: cls.ms.infer,
    cls: { status: cls.status, category: cls.category, subcategory: cls.subcategory, catProb: Math.round(cls.catProb * 1000) / 1000, top: cls.top },
    color: col.color ? { primary: col.color.primary.name, secondary: col.color.secondary.map((x) => x.name), confidence: col.color.confidence } : null,
    pattern: col.pattern.value, foreground: Math.round(col.foreground * 1000) / 1000,
    thumb: th.toDataURL('image/jpeg', 0.8), heap: performance.memory ? performance.memory.usedJSHeapSize : null };
}"""

async def main():
    async with async_playwright() as p:
        o = dict(args=['--no-sandbox'])
        if A.chrome: o['executable_path'] = A.chrome
        b = await p.chromium.launch(**o)
        pg = await b.new_page(); errs = []
        pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
        await pg.goto(f'http://127.0.0.1:{A.port}/'); await pg.wait_for_timeout(500)
        env = await pg.evaluate("""async () => { const st = await import('./js/ai/store.js'); await st.clearModels();
          const sup = st.aiSupport(); let adapter = null; try { adapter = sup.webgpu ? !!(await navigator.gpu.requestAdapter()) : false; } catch (_) { adapter = false; }
          const t0 = performance.now(); await st.downloadAssets(['runtime', 'segment', 'classify']); const dl = performance.now() - t0;
          return { ...sup, webgpuAdapter: adapter, downloadMs: Math.round(dl), crossOriginIsolated: self.crossOriginIsolated, ua: navigator.userAgent }; }""")
        rows = []
        t_all = time.time()
        for im in labels['images']:
            b64 = base64.b64encode(open(os.path.join(IMG, im['file']), 'rb').read()).decode()
            r = await pg.evaluate(RUN, [b64, im['file']])
            cat_ok = None if r['cls']['status'] != 'suggest' else (r['cls']['category'] == im['category'])
            sub_ok = None if not r['cls']['subcategory'] else (r['cls']['subcategory'] in im['subcategories'])
            col_ok = None if not r['color'] else (r['color']['primary'] in im['colors'])
            pat_ok = None if not r['pattern'] else (r['pattern'] == im['pattern'])
            rows.append({**{k: v for k, v in r.items() if k != 'thumb'}, 'label': im, 'catOk': cat_ok, 'subOk': sub_ok, 'colorOk': col_ok, 'patternOk': pat_ok, 'thumb': r['thumb']})
            print(im['file'], r['cls']['status'], r['cls']['category'], cat_ok, '|', r['color'] and r['color']['primary'], col_ok, '|', r['pattern'], pat_ok, '|', r['segInfer'], 'ms')
        await b.close()
    def rate(key):
        vals = [x[key] for x in rows if x[key] is not None]
        return {'suggested': len(vals), 'correct': sum(vals), 'total': len(rows)}
    seg = [x['segInfer'] for x in rows]
    summary = {'env': env, 'images': len(rows), 'category': rate('catOk'), 'subcategory': rate('subOk'), 'colorPrimary': rate('colorOk'),
               'colorHighConfidence': {'suggested': sum(1 for x in rows if x['color'] and x['color']['confidence'] == 'high'), 'correct': sum(1 for x in rows if x['color'] and x['color']['confidence'] == 'high' and x['colorOk'])},
               'pattern': rate('patternOk'), 'segInferMs': {'median': sorted(seg)[len(seg) // 2], 'max': max(seg), 'min': min(seg)},
               'firstLoadMs': rows[0]['segLoad'], 'clsInferMedianMs': sorted(x['clsInfer'] for x in rows)[len(rows) // 2],
               'heapBytesMax': max((x['heap'] or 0) for x in rows), 'totalSeconds': round(time.time() - t_all, 1), 'consoleErrors': errs[:10]}
    json.dump({'summary': summary, 'rows': [{k: v for k, v in x.items() if k != 'thumb'} for x in rows]}, open(A.out, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print(json.dumps(summary, ensure_ascii=False, indent=1))
    if A.sheet:
        from PIL import Image, ImageDraw
        import io
        W = 8; cell = 230; rws = (len(rows) + W - 1) // W
        sheet = Image.new('RGB', (W * cell, rws * cell), 'white'); d = ImageDraw.Draw(sheet)
        for i, x in enumerate(rows):
            im = Image.open(io.BytesIO(base64.b64decode(x['thumb'].split(',')[1])))
            sheet.paste(im, ((i % W) * cell + 5, (i // W) * cell + 5)); d.text(((i % W) * cell + 6, (i // W) * cell + 6), str(i + 1), fill='red')
        os.makedirs(os.path.dirname(A.sheet), exist_ok=True); sheet.save(A.sheet, quality=85)

asyncio.run(main())
