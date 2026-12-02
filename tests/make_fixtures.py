"""Generate local test images for KASANE. QA (run: python3 tests/make_fixtures.py <outdir>)."""
import os, sys, random
from PIL import Image, ImageDraw

out = sys.argv[1] if len(sys.argv) > 1 else 'tests/fixtures'
os.makedirs(out, exist_ok=True)
random.seed(7)

def garment(w, h, color, kind, bg=(238, 236, 229, 255), mode='RGB'):
    im = Image.new(mode, (w, h), bg if mode == 'RGBA' else bg[:3])
    d = ImageDraw.Draw(im)
    s = min(w, h)
    cx, cy = w / 2, h / 2
    if kind == 'top':
        pts = [(cx - .3 * s, cy - .3 * s), (cx - .1 * s, cy - .36 * s), (cx + .1 * s, cy - .36 * s), (cx + .3 * s, cy - .3 * s),
               (cx + .42 * s, cy - .1 * s), (cx + .3 * s, cy - .02 * s), (cx + .26 * s, cy + .38 * s), (cx - .26 * s, cy + .38 * s),
               (cx - .3 * s, cy - .02 * s), (cx - .42 * s, cy - .1 * s)]
    elif kind == 'bottom':
        pts = [(cx - .22 * s, cy - .4 * s), (cx + .22 * s, cy - .4 * s), (cx + .26 * s, cy + .42 * s), (cx + .04 * s, cy + .42 * s),
               (cx, cy - .05 * s), (cx - .04 * s, cy + .42 * s), (cx - .26 * s, cy + .42 * s)]
    elif kind == 'shoe':
        pts = [(cx - .38 * s, cy + .1 * s), (cx - .3 * s, cy - .14 * s), (cx - .05 * s, cy - .12 * s), (cx + .1 * s, cy),
               (cx + .38 * s, cy + .06 * s), (cx + .4 * s, cy + .18 * s), (cx - .38 * s, cy + .18 * s)]
    else:
        pts = [(cx - .3 * s, cy - .25 * s), (cx + .3 * s, cy - .25 * s), (cx + .34 * s, cy + .35 * s), (cx - .34 * s, cy + .35 * s)]
    d.polygon(pts, fill=color)
    d.text((10, 10), f'{w}x{h}', fill=(40, 40, 40))
    return im

palette = [(231, 227, 217), (155, 174, 189), (213, 198, 170), (85, 88, 90), (176, 161, 132), (82, 96, 112), (120, 129, 106),
           (65, 75, 85), (54, 55, 53), (221, 215, 201), (136, 102, 77), (197, 188, 167), (110, 45, 53), (227, 184, 181),
           (94, 125, 90), (47, 59, 82), (226, 196, 107), (124, 106, 142), (247, 246, 242), (213, 138, 78)]
kinds = ['top', 'top', 'top', 'bottom', 'bottom', 'bottom', 'outer', 'outer', 'shoe', 'shoe', 'acc', 'acc', 'top', 'top', 'bottom', 'outer', 'top', 'acc', 'top', 'shoe']
for i in range(20):
    w, h = random.choice([(1200, 1500), (900, 900), (1600, 1200), (800, 1000)])
    garment(w, h, palette[i], kinds[i]).save(f'{out}/g{i:02d}.jpg', quality=88)

# large iPhone-like photo (4032x3024) → must be downscaled to ≤1600
garment(4032, 3024, (90, 100, 80), 'top').save(f'{out}/big_4032x3024.jpg', quality=92)
# small image → must NOT be upscaled
garment(300, 400, (176, 70, 63), 'top').save(f'{out}/small_300x400.jpg', quality=90)
# transparent PNG → alpha must be preserved
garment(1200, 1200, (60, 90, 140, 255), 'top', bg=(0, 0, 0, 0), mode='RGBA').save(f'{out}/transparent.png')
# WebP
garment(1000, 1000, (200, 160, 90), 'bottom').save(f'{out}/photo.webp', quality=85)
# EXIF orientation 6: stored landscape 1200x800, displays portrait 800x1200; stored right edge (red) becomes the visual BOTTOM
im = Image.new('RGB', (1200, 800), (230, 230, 225))
d = ImageDraw.Draw(im)
d.rectangle([1100, 0, 1200, 800], fill=(200, 30, 30))   # EXIF 6: column 0 is visual top, so the right edge ends at the bottom
ex = Image.Exif(); ex[0x0112] = 6
im.save(f'{out}/orient6_1200x800.jpg', exif=ex.tobytes(), quality=90)
# corrupt JPEG (valid magic, broken body)
with open(f'{out}/corrupt.jpg', 'wb') as f:
    f.write(b'\xff\xd8\xff\xe0' + os.urandom(5000))
# text file pretending to be a JPEG
with open(f'{out}/fake.jpg', 'w') as f:
    f.write('this is not an image ' * 50)
# oversized file (> 40 MB)
with open(f'{out}/huge.jpg', 'wb') as f:
    f.write(b'\xff\xd8\xff\xe0' + b'\0' * (41 * 1024 * 1024))
print('fixtures written to', out)
