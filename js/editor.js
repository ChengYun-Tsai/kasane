// KASANE. — crop / rotate / aspect editor (pointer + keyboard). Pure local canvas work.
import { renderEdit } from './image.js';

export const ASPECTS = [
  ['orig', '原始'], ['1:1', '1:1'], ['3:4', '3:4'], ['4:5', '4:5'], ['free', '自由'],
];
const MIN = 0.06;

export function createCropEditor(host, srcCanvas, initial = null) {
  const st = { rot: 0, aspect: 'orig', crop: { x: 0, y: 0, w: 1, h: 1 } };
  host.innerHTML = `<div class="crop-stage" aria-label="裁切區域">
      <canvas class="crop-canvas" aria-hidden="true"></canvas>
      <div class="crop-box" tabindex="0" role="slider" aria-label="裁切框（可拖曳，方向鍵微調）" aria-valuetext="">
        <span class="crop-grid"></span>
        <span class="h h-nw" data-h="nw"></span><span class="h h-ne" data-h="ne"></span>
        <span class="h h-sw" data-h="sw"></span><span class="h h-se" data-h="se"></span>
      </div></div>`;
  const stage = host.querySelector('.crop-stage');
  const canvas = host.querySelector('.crop-canvas');
  const box = host.querySelector('.crop-box');

  const rotDims = () => {
    const swap = st.rot === 90 || st.rot === 270;
    return swap ? [srcCanvas.height, srcCanvas.width] : [srcCanvas.width, srcCanvas.height];
  };
  /** aspect ratio (w/h in pixels) or null */
  const ratio = () => {
    const [rw, rh] = rotDims();
    if (st.aspect === 'free') return null;
    if (st.aspect === 'orig') return rw / rh;
    const [a, b] = st.aspect.split(':').map(Number);
    return a / b;
  };

  function layout() {
    const [rw, rh] = rotDims();
    const availW = Math.max(160, host.clientWidth || 320);
    const availH = Math.max(200, Math.min(window.innerHeight * 0.48, 440));
    const s = Math.min(availW / rw, availH / rh);
    const dw = Math.round(rw * s);
    const dh = Math.round(rh * s);
    stage.style.width = dw + 'px';
    stage.style.height = dh + 'px';
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(dw * dpr);
    canvas.height = Math.round(dh * dpr);
    const preview = renderEdit(srcCanvas, st.rot, { x: 0, y: 0, w: 1, h: 1 });
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(preview, 0, 0, canvas.width, canvas.height);
    paintBox();
  }

  function paintBox() {
    const c = st.crop;
    box.style.left = c.x * 100 + '%';
    box.style.top = c.y * 100 + '%';
    box.style.width = c.w * 100 + '%';
    box.style.height = c.h * 100 + '%';
    const [rw, rh] = rotDims();
    box.setAttribute('aria-valuetext', `${Math.round(c.w * rw)} × ${Math.round(c.h * rh)} px`);
  }

  /** Largest centred crop for the current aspect. */
  function fitCrop() {
    const r = ratio();
    const [rw, rh] = rotDims();
    if (!r) { st.crop = { x: 0, y: 0, w: 1, h: 1 }; return; }
    let w = 1;
    let h = (rw / r) / rh;
    if (h > 1) { h = 1; w = (rh * r) / rw; }
    st.crop = { x: (1 - w) / 2, y: (1 - h) / 2, w, h };
  }

  function clamp(c) {
    c.w = Math.min(1, Math.max(MIN, c.w));
    c.h = Math.min(1, Math.max(MIN, c.h));
    c.x = Math.min(1 - c.w, Math.max(0, c.x));
    c.y = Math.min(1 - c.h, Math.max(0, c.y));
    return c;
  }

  let drag = null;
  function onDown(ev) {
    if (ev.button !== undefined && ev.button !== 0) return;
    const handle = ev.target.dataset && ev.target.dataset.h;
    drag = { handle: handle || 'move', sx: ev.clientX, sy: ev.clientY, start: { ...st.crop }, rect: stage.getBoundingClientRect() };
    box.setPointerCapture && box.setPointerCapture(ev.pointerId);
    ev.preventDefault();
  }
  function onMove(ev) {
    if (!drag) return;
    const dx = (ev.clientX - drag.sx) / drag.rect.width;
    const dy = (ev.clientY - drag.sy) / drag.rect.height;
    const s = drag.start;
    let c = { ...s };
    if (drag.handle === 'move') {
      c.x = s.x + dx; c.y = s.y + dy;
      st.crop = clamp(c); paintBox(); return;
    }
    const r = ratio();
    const [rw, rh] = rotDims();
    const west = drag.handle.includes('w');
    const north = drag.handle.includes('n');
    const ax = west ? s.x + s.w : s.x;          // anchor (opposite corner)
    const ay = north ? s.y + s.h : s.y;
    let px = Math.min(1, Math.max(0, (west ? s.x : s.x + s.w) + dx));
    let py = Math.min(1, Math.max(0, (north ? s.y : s.y + s.h) + dy));
    let w = Math.max(MIN, Math.abs(px - ax));
    let h = Math.max(MIN, Math.abs(py - ay));
    if (r) {
      const nr = r * rh / rw; // normalised w/h
      if (w / h > nr) w = h * nr; else h = w / nr;
      const maxW = west ? ax : 1 - ax;
      const maxH = north ? ay : 1 - ay;
      if (w > maxW) { w = maxW; h = w / nr; }
      if (h > maxH) { h = maxH; w = h * nr; }
    } else {
      w = Math.min(w, west ? ax : 1 - ax);
      h = Math.min(h, north ? ay : 1 - ay);
    }
    c = { x: west ? ax - w : ax, y: north ? ay - h : ay, w, h };
    st.crop = clamp(c); paintBox();
  }
  function onUp() { drag = null; }
  function onKey(ev) {
    const step = ev.shiftKey ? 0.05 : 0.01;
    const c = { ...st.crop };
    if (ev.key === 'ArrowLeft') c.x -= step; else if (ev.key === 'ArrowRight') c.x += step;
    else if (ev.key === 'ArrowUp') c.y -= step; else if (ev.key === 'ArrowDown') c.y += step;
    else return;
    ev.preventDefault();
    st.crop = clamp(c); paintBox();
  }

  box.addEventListener('pointerdown', onDown);
  box.addEventListener('pointermove', onMove);
  box.addEventListener('pointerup', onUp);
  box.addEventListener('pointercancel', onUp);
  box.addEventListener('keydown', onKey);
  let lastW = 0;
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => {
    const w = host.clientWidth;
    if (w && Math.abs(w - lastW) > 1) { lastW = w; requestAnimationFrame(layout); }
  }) : null;
  if (ro) ro.observe(host); else window.addEventListener('resize', layout);

  fitCrop();
  // re-editing a saved garment: start from the stored rotation and crop (relative coordinates)
  if (initial && [0, 90, 180, 270].includes(initial.rotation)) {
    st.rot = initial.rotation;
    const c = initial.crop;
    if (c && [c.x, c.y, c.w, c.h].every(Number.isFinite)) { st.aspect = 'free'; st.crop = clamp({ ...c }); } else fitCrop();
  }
  layout();

  return {
    rotate(dir) { st.rot = (st.rot + (dir > 0 ? 90 : 270)) % 360; fitCrop(); layout(); },
    setAspect(a) { st.aspect = a; fitCrop(); paintBox(); },
    reset() { st.rot = 0; st.aspect = 'orig'; fitCrop(); layout(); },
    get aspect() { return st.aspect; },
    get rotation() { return st.rot; },
    state() { return { rotation: st.rot, crop: { ...st.crop }, aspect: st.aspect }; },
    isIdentity() { return st.rot === 0 && st.crop.x < 0.001 && st.crop.y < 0.001 && st.crop.w > 0.999 && st.crop.h > 0.999; },
    output() { return renderEdit(srcCanvas, st.rot, st.crop); },
    outputSize() { const [rw, rh] = rotDims(); return [Math.round(st.crop.w * rw), Math.round(st.crop.h * rh)]; },
    destroy() { if (ro) ro.disconnect(); else window.removeEventListener('resize', layout); host.innerHTML = ''; },
  };
}
