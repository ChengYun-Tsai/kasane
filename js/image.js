// KASANE. — local image pipeline (no uploads, no external services)
// decode -> orientation fix -> working canvas -> rotate/crop -> compress main (≤1600px) + thumb (≤480px)
import { uid, nowISO } from './util.js';
import { SCHEMA_VERSION } from './models.js';

export const MAX_INPUT_BYTES = 40 * 1024 * 1024;   // 40 MB
export const MAX_PIXELS = 120 * 1000 * 1000;        // 120 MP decoded
export const WORK_MAX = 2400;                       // editor working copy long edge
export const MAIN_MAX = 1600;                       // stored main image long edge
export const THUMB_MAX = 480;                       // grid thumbnail long edge
export const AVATAR_MAX = 256;

export class ImageError extends Error {
  constructor(msg, code) { super(msg); this.name = 'ImageError'; this.code = code; }
}

/** Identify a file by its magic bytes (never trust extension or reported MIME). */
export function sniff(bytes) {
  const b = bytes;
  if (b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return 'image/gif';
  if (b[0] === 0x42 && b[1] === 0x4d) return 'image/bmp';
  if (b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) {
    const brand = String.fromCharCode(b[8], b[9], b[10], b[11]);
    if (/^(heic|heix|hevc|hevx|heim|heis|mif1|msf1|heif)$/.test(brand)) return 'image/heic';
    if (/^avi[fs]$/.test(brand)) return 'image/avif';
  }
  return null;
}

/** Read EXIF orientation (1–8) from a JPEG; returns 1 when absent. */
export function jpegOrientation(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint16(0) !== 0xffd8) return 1;
  let off = 2;
  while (off + 4 < view.byteLength) {
    const marker = view.getUint16(off);
    if ((marker & 0xff00) !== 0xff00) break;
    const len = view.getUint16(off + 2);
    if (marker === 0xffe1 && off + 10 < view.byteLength && view.getUint32(off + 4) === 0x45786966) {
      const tiff = off + 10;
      const little = view.getUint16(tiff) === 0x4949;
      const ifd = tiff + view.getUint32(tiff + 4, little);
      if (ifd + 2 > view.byteLength) return 1;
      const n = view.getUint16(ifd, little);
      for (let i = 0; i < n; i++) {
        const e = ifd + 2 + i * 12;
        if (e + 10 > view.byteLength) return 1;
        if (view.getUint16(e, little) === 0x0112) {
          const v = view.getUint16(e + 8, little);
          return v >= 1 && v <= 8 ? v : 1;
        }
      }
      return 1;
    }
    if (marker === 0xffda) break;
    off += 2 + len;
  }
  return 1;
}

// 2×1 JPEG tagged orientation=6. If the browser auto-applies EXIF, it decodes as 1×2.
const ORIENT_TEST = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/4QAiRXhpZgAATU0AKgAAAAgAAQESAAMAAAABAAYAAAAAAAD/2wBDABALDA4MChAODQ4SERATGCgaGBYWGDEjJR0oOjM9PDkzODdASFxOQERXRTc4UG1RV19iZ2hnPk1xeXBkeFxlZ2P/2wBDARESEhgVGC8aGi9jQjhCY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2P/wAARCAABAAIDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDFoooryz7w/9k=';
let autoOrientPromise = null;
export function browserAutoOrients() {
  if (!autoOrientPromise) {
    autoOrientPromise = new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img.naturalWidth === 1 && img.naturalHeight === 2);
      img.onerror = () => resolve(true);
      img.src = ORIENT_TEST;
    });
  }
  return autoOrientPromise;
}

function loadImage(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => { resolve({ img, url }); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new ImageError('無法解析此圖片', 'decode')); };
    img.src = url;
  });
}

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

/** Detect meaningful transparency by sampling a downscaled copy. */
export function detectAlpha(canvas) {
  const s = Math.min(1, 160 / Math.max(canvas.width, canvas.height));
  const c = makeCanvas(canvas.width * s, canvas.height * s);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(canvas, 0, 0, c.width, c.height);
  const d = ctx.getImageData(0, 0, c.width, c.height).data;
  for (let i = 3; i < d.length; i += 4) if (d[i] < 250) return true;
  return false;
}

/**
 * Decode a user File/Blob into a working canvas (long edge ≤ WORK_MAX, never upscaled),
 * with EXIF orientation applied exactly once.
 */
export async function decodeFile(file) {
  if (!file) throw new ImageError('沒有選取檔案', 'empty');
  if (file.size === 0) throw new ImageError('檔案是空的', 'empty');
  if (file.size > MAX_INPUT_BYTES) throw new ImageError(`圖片超過 ${Math.round(MAX_INPUT_BYTES / 1024 / 1024)} MB，請先縮小或改用截圖`, 'too-large');
  const head = new Uint8Array(await file.slice(0, 64 * 1024).arrayBuffer());
  const type = sniff(head);
  if (!type) throw new ImageError('不支援的檔案格式，請選擇 JPEG、PNG、WebP 或 HEIC 圖片', 'format');
  let loaded;
  try {
    loaded = await loadImage(file.type === type ? file : new Blob([file], { type }));
  } catch (e) {
    if (type === 'image/heic') throw new ImageError('此瀏覽器無法讀取 HEIC 照片。請改用 iPhone「相簿」選取（會自動轉為 JPEG），或在「設定 › 相機 › 格式」選擇「最相容」。', 'heic');
    throw new ImageError('圖片已損毀或無法讀取', 'decode');
  }
  const { img, url } = loaded;
  try {
    let w = img.naturalWidth;
    let h = img.naturalHeight;
    if (!w || !h) throw new ImageError('圖片尺寸無效', 'decode');
    if (w * h > MAX_PIXELS) throw new ImageError('圖片解析度過高，請先縮小後再上傳', 'too-large');
    let orient = 1;
    if (type === 'image/jpeg' && !(await browserAutoOrients())) orient = jpegOrientation(head);
    const swap = orient >= 5;
    const ow = swap ? h : w;
    const oh = swap ? w : h;
    const scale = Math.min(1, WORK_MAX / Math.max(ow, oh));
    const cw = ow * scale;
    const ch = oh * scale;
    const c = makeCanvas(cw, ch);
    const ctx = c.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    const dw = (swap ? c.height : c.width);
    const dh = (swap ? c.width : c.height);
    switch (orient) {
      case 2: ctx.transform(-1, 0, 0, 1, c.width, 0); break;
      case 3: ctx.transform(-1, 0, 0, -1, c.width, c.height); break;
      case 4: ctx.transform(1, 0, 0, -1, 0, c.height); break;
      case 5: ctx.transform(0, 1, 1, 0, 0, 0); break;
      case 6: ctx.transform(0, 1, -1, 0, c.width, 0); break;
      case 7: ctx.transform(0, -1, -1, 0, c.width, c.height); break;
      case 8: ctx.transform(0, -1, 1, 0, 0, c.height); break;
      default: break;
    }
    ctx.drawImage(img, 0, 0, dw, dh);
    const mayAlpha = type === 'image/png' || type === 'image/webp' || type === 'image/gif' || type === 'image/avif' || type === 'image/heic';
    return {
      canvas: c, type, orientation: orient,
      originalWidth: ow, originalHeight: oh,
      hasAlpha: mayAlpha ? detectAlpha(c) : false,
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Load a stored asset (Blob) back into a working canvas, e.g. for re-cropping. */
export async function decodeBlob(blob) {
  return decodeFile(blob);
}

/** Apply rotation (0/90/180/270) and a normalised crop {x,y,w,h} in rotated space. */
export function renderEdit(src, rotation = 0, crop = { x: 0, y: 0, w: 1, h: 1 }) {
  const r = ((rotation % 360) + 360) % 360;
  const swap = r === 90 || r === 270;
  const rw = swap ? src.height : src.width;
  const rh = swap ? src.width : src.height;
  const sx = Math.max(0, Math.round(crop.x * rw));
  const sy = Math.max(0, Math.round(crop.y * rh));
  const sw = Math.max(1, Math.min(rw - sx, Math.round(crop.w * rw)));
  const sh = Math.max(1, Math.min(rh - sy, Math.round(crop.h * rh)));
  const out = makeCanvas(sw, sh);
  const ctx = out.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.translate(-sx, -sy);
  ctx.translate(rw / 2, rh / 2);
  ctx.rotate((r * Math.PI) / 180);
  ctx.drawImage(src, -src.width / 2, -src.height / 2);
  return out;
}

function toBlob(canvas, type, quality) {
  return new Promise((resolve) => {
    try { canvas.toBlob((b) => resolve(b), type, quality); } catch (_) { resolve(null); }
  });
}

/** Downscale (never upscale) using progressive halving for quality. */
export function fitCanvas(src, maxEdge) {
  const scale = Math.min(1, maxEdge / Math.max(src.width, src.height));
  if (scale >= 1) return src;
  let cur = src;
  let w = src.width;
  let h = src.height;
  const tw = Math.max(1, Math.round(src.width * scale));
  const th = Math.max(1, Math.round(src.height * scale));
  while (w / 2 > tw && h / 2 > th) {
    w = Math.round(w / 2); h = Math.round(h / 2);
    const c = makeCanvas(w, h);
    const ctx = c.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(cur, 0, 0, w, h);
    cur = c;
  }
  const out = makeCanvas(tw, th);
  const ctx = out.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(cur, 0, 0, tw, th);
  return out;
}

/** Encode a canvas: transparency → WebP (fallback PNG); opaque → JPEG. */
export async function encode(canvas, maxEdge, hasAlpha, quality = 0.86) {
  const c = fitCanvas(canvas, maxEdge);
  let blob = null;
  if (hasAlpha) {
    blob = await toBlob(c, 'image/webp', 0.9);
    if (!blob || blob.type !== 'image/webp') blob = await toBlob(c, 'image/png');
  } else {
    blob = await toBlob(c, 'image/jpeg', quality);
  }
  if (!blob || !blob.size) throw new ImageError('圖片壓縮失敗，可能是記憶體不足，請改用較小的圖片', 'encode');
  return { blob, width: c.width, height: c.height, mime: blob.type, bytes: blob.size };
}

export async function makeAssetRecord(profileId, kind, enc) {
  const data = await enc.blob.arrayBuffer();
  const t = nowISO();
  return {
    id: uid(), profileId, kind,
    mime: enc.mime, width: enc.width, height: enc.height, bytes: enc.bytes,
    data, createdAt: t, updatedAt: t, schemaVersion: SCHEMA_VERSION,
  };
}

/** Produce main + thumbnail asset records from an edited canvas. */
export async function buildGarmentAssets(profileId, canvas, hasAlpha) {
  const alpha = hasAlpha ? detectAlpha(canvas) : false;
  const main = await encode(canvas, MAIN_MAX, alpha, 0.86);
  const thumb = await encode(canvas, THUMB_MAX, alpha, 0.8);
  return {
    main: await makeAssetRecord(profileId, 'garment-main', main),
    thumb: await makeAssetRecord(profileId, 'garment-thumb', thumb),
    info: { alpha, mainW: main.width, mainH: main.height, mainBytes: main.bytes, thumbBytes: thumb.bytes },
  };
}

/** Wear-log photo: main (≤1600px) + thumbnail (≤480px), same compression rules as garments. */
export async function buildPhotoAssets(profileId, canvas, hasAlpha) {
  const alpha = hasAlpha ? detectAlpha(canvas) : false;
  const main = await encode(canvas, MAIN_MAX, alpha, 0.85);
  const thumb = await encode(canvas, THUMB_MAX, alpha, 0.8);
  return { main: await makeAssetRecord(profileId, 'wearlog-photo', main), thumb: await makeAssetRecord(profileId, 'wearlog-thumb', thumb) };
}

/** Wishlist reference image (kinds wishlist / wishlist-thumb), kept only while the wish references it. */
export async function buildWishAssets(profileId, canvas, hasAlpha) {
  const alpha = hasAlpha ? detectAlpha(canvas) : false;
  const main = await encode(canvas, MAIN_MAX, alpha, 0.85);
  const thumb = await encode(canvas, THUMB_MAX, alpha, 0.8);
  return { main: await makeAssetRecord(profileId, 'wishlist', main), thumb: await makeAssetRecord(profileId, 'wishlist-thumb', thumb) };
}

/** Single stored image of a given kind (e.g. 'outfit' = saved inspiration reference). */
export async function buildPhotoAssetsKind(profileId, canvas, hasAlpha, kind) {
  const alpha = hasAlpha ? detectAlpha(canvas) : false;
  return { main: await makeAssetRecord(profileId, kind, await encode(canvas, MAIN_MAX, alpha, 0.82)) };
}

/** Square centre-crop avatar asset. */
export async function buildAvatarAsset(profileId, file) {
  const d = await decodeFile(file);
  const s = Math.min(d.canvas.width, d.canvas.height);
  const crop = { x: (d.canvas.width - s) / 2 / d.canvas.width, y: (d.canvas.height - s) / 2 / d.canvas.height, w: s / d.canvas.width, h: s / d.canvas.height };
  const sq = renderEdit(d.canvas, 0, crop);
  const enc = await encode(sq, AVATAR_MAX, false, 0.85);
  return makeAssetRecord(profileId, 'avatar', enc);
}

export function assetToBlob(rec) {
  if (!rec) return null;
  if (rec.data instanceof Blob) return rec.data;
  return new Blob([rec.data], { type: rec.mime || 'application/octet-stream' });
}

/* ---- Phase 5.1: original photo + background-removed version are both kept ---- */
export const ORIGINAL_MAX = 2048; // long edge of the kept original / cut-out (enough to re-crop later)
/** The photo as uploaded (oriented, before crop / background removal) — kind 'garment-original'. */
export async function buildOriginalAsset(profileId, canvas) {
  const alpha = detectAlpha(canvas);
  return makeAssetRecord(profileId, 'garment-original', await encode(canvas, ORIGINAL_MAX, alpha, 0.9));
}
/** Full-frame background-removed version (transparent) — kind 'garment-cutout'. */
export async function buildCutoutAsset(profileId, canvas) {
  return makeAssetRecord(profileId, 'garment-cutout', await encode(canvas, ORIGINAL_MAX, true, 0.9));
}

/**
 * Average colour around (x, y) in canvas pixels, ignoring transparent pixels (alpha < 128) such as a removed
 * background. radius in pixels. → { hex, r, g, b, samples } or null when every sampled pixel is transparent.
 */
export function sampleColor(canvas, x, y, radius = 3) {
  const cx = Math.round(x); const cy = Math.round(y);
  if (cx < 0 || cy < 0 || cx >= canvas.width || cy >= canvas.height) return null;
  const x0 = Math.max(0, cx - radius); const y0 = Math.max(0, cy - radius);
  const w = Math.min(canvas.width, cx + radius + 1) - x0; const h = Math.min(canvas.height, cy + radius + 1) - y0;
  const d = canvas.getContext('2d', { willReadFrequently: true }).getImageData(x0, y0, w, h).data;
  let r = 0; let g = 0; let b = 0; let n = 0;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] < 128) continue;
    r += d[i]; g += d[i + 1]; b += d[i + 2]; n += 1;
  }
  if (!n) return null;
  r = Math.round(r / n); g = Math.round(g / n); b = Math.round(b / n);
  const hex = '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase();
  return { hex, r, g, b, samples: n };
}
