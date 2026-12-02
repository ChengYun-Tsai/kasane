// KASANE. — ZIP backup / restore (fflate 0.8.2, MIT, vendored locally)
import { zipSync, unzipSync, strToU8, strFromU8 } from './vendor/fflate-0.8.2.esm.js';
import * as db from './db.js';
import { sniff } from './image.js';
import { APP_VERSION, sha256Hex, nowISO, uid, UUID_RE, stamp, safeFileName } from './util.js';
import { SCHEMA_VERSION, normaliseGarment, normaliseCapsule, normaliseProfile, normaliseReserved, normaliseOutfit, normaliseWearLog, normaliseWishlist, outfitSignature, stripInvalidSlots } from './models.js';

export const BACKUP_FORMAT = 'kasane-backup';
export const BACKUP_FORMAT_VERSION = 5; // v5 (Phase 5.1): garments keep the original photo and the background-removed version; v4 (Phase 5): outfits may reference a saved inspiration image; v3 (Phase 4): wishlist; v2 (Phase 3): outfits & wearLogs
const MAX_BACKUP_BYTES = 1024 * 1024 * 1024;        // 1 GB zip
const MAX_TOTAL_UNZIPPED = 1.2 * 1024 * 1024 * 1024; // hard cap on declared uncompressed total
const MAX_ENTRIES = 50000;
const RESERVED = ['outfits', 'wearLogs', 'wishlist', 'styleRules'];
const FUTURE = ['styleRules']; // still reserved: built-in rules live in versioned code, custom rules are not offered yet
const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const ALLOWED_IMG = new Set(Object.keys(EXT));

export class BackupError extends Error {
  constructor(msg, details = []) { super(msg); this.name = 'BackupError'; this.details = details; }
}

/* =============================== EXPORT =============================== */

/** Build a ZIP backup for the given profile ids. Returns {blob, filename, summary}. */
export async function exportProfiles(profileIds, scope) {
  if (!profileIds.length) throw new BackupError('沒有可備份的衣櫥');
  const data = { profiles: [], garments: [], capsules: [], assets: [] };
  for (const s of RESERVED) data[s] = [];
  const files = {};
  const fileMeta = {};
  for (const pid of profileIds) {
    const p = await db.getProfile(pid);
    if (!p) continue;
    data.profiles.push(p);
    const [garments, capsules, assets] = await Promise.all([
      db.getAllByProfile('garments', pid), db.getAllByProfile('capsules', pid), db.getAllByProfile('assets', pid),
    ]);
    data.garments.push(...garments);
    data.capsules.push(...capsules);
    for (const s of RESERVED) data[s].push(...(await db.getAllByProfile(s, pid)));
    for (const a of assets) {
      const bytes = new Uint8Array(a.data instanceof Blob ? await a.data.arrayBuffer() : a.data);
      const path = `images/${pid}/${a.id}.${EXT[a.mime] || 'bin'}`;
      files[path] = [bytes, { level: 0 }];
      fileMeta[path] = { bytes: bytes.byteLength, sha256: await sha256Hex(bytes) };
      const { data: _omit, ...meta } = a;
      data.assets.push({ ...meta, path });
    }
  }
  const dataJson = strToU8(JSON.stringify(data));
  const exportedAt = nowISO();
  const manifest = {
    format: BACKUP_FORMAT,
    formatVersion: BACKUP_FORMAT_VERSION,
    app: 'KASANE.',
    appVersion: APP_VERSION,
    schemaVersion: SCHEMA_VERSION,
    exportedAt,
    scope,
    profiles: data.profiles.map((p) => ({
      id: p.id, name: p.name, isTest: !!p.isTest,
      garments: data.garments.filter((g) => g.profileId === p.id).length,
      capsules: data.capsules.filter((c) => c.profileId === p.id).length,
      assets: data.assets.filter((a) => a.profileId === p.id).length,
      outfits: data.outfits.filter((o) => o.profileId === p.id).length,
      wearLogs: data.wearLogs.filter((w) => w.profileId === p.id).length,
      wishlist: data.wishlist.filter((w) => w.profileId === p.id).length,
    })),
    checksums: globalThis.crypto && crypto.subtle ? 'sha256' : 'none',
    data: { path: 'data.json', bytes: dataJson.byteLength, sha256: await sha256Hex(dataJson) },
    files: fileMeta,
  };
  const readme = [
    'KASANE. 衣櫥備份檔',
    `建立時間：${exportedAt}`,
    `格式版本：${BACKUP_FORMAT}/${BACKUP_FORMAT_VERSION}（App ${APP_VERSION}）`,
    '請在 KASANE. 的「設定與備份 › 匯入備份」還原此檔案。',
    '請勿手動修改檔案內容，否則完整性檢查將失敗。',
  ].join('\n');
  const zipped = zipSync({
    'manifest.json': [strToU8(JSON.stringify(manifest, null, 2)), { level: 6 }],
    'data.json': [dataJson, { level: 6 }],
    'README.txt': [strToU8(readme), { level: 6 }],
    ...files,
  }, { mtime: new Date() });
  const blob = new Blob([zipped], { type: 'application/zip' });
  const label = scope === 'all' ? 'all' : safeFileName(data.profiles[0] ? data.profiles[0].name : 'wardrobe');
  return { blob, filename: `KASANE-backup-${label}-${stamp()}.zip`, summary: manifest, exportedAt };
}

/** Record lastBackupAt for exported profiles (best effort, never blocks the download). */
export async function markBackedUp(profileIds, when) {
  for (const id of profileIds) {
    const p = await db.getProfile(id);
    if (p) await db.saveProfile({ ...p, lastBackupAt: when });
  }
}

/* =============================== IMPORT =============================== */
//
// v0.2 hardening. A backup is accepted only when ALL of the following hold; otherwise it is
// rejected before anything is written to IndexedDB:
//  • ZIP: only known entry names, no duplicates, bounded entry/total sizes (fflate inflates into a
//    fixed buffer of the pre-checked declared size, so a lying header cannot exhaust memory)
//  • manifest: required fields, supported versions, scope/profile list consistent with data.json
//  • data.json: byte length and SHA-256 match the manifest; every store is an array
//  • IDs: valid UUIDs, unique per store across the whole backup (all profiles)
//  • images: every asset has exactly one listed file with matching size, SHA-256, magic bytes,
//    successful decode and matching dimensions; no unlisted or unreferenced image files
//  • references: garments → own main/thumb (+ original / cut-out, v5) assets, avatar → own avatar asset, capsules → own garments
//  • counts per profile equal the manifest
// When SHA-256 cannot be computed (non-HTTPS) or the backup recorded no checksums, the result is
// flagged verification.sha256=false and the UI must show that limitation and require consent.

const PATH_RE = /^images\/([0-9a-f-]{36})\/([0-9a-f-]{36})\.(jpg|png|webp)$/i;
const ROOT_LIMITS = { 'manifest.json': 5 * 1024 * 1024, 'data.json': 150 * 1024 * 1024, 'README.txt': 64 * 1024 };
const MAX_IMAGE_ENTRY = 40 * 1024 * 1024;
const HEX64 = /^[0-9a-f]{64}$/i;
const STORES_IN_DATA = ['profiles', 'garments', 'assets', 'capsules', ...RESERVED];
const ASSET_KINDS = ['garment-main', 'garment-thumb', 'garment-original', 'garment-cutout', 'avatar', 'wearlog-photo', 'wearlog-thumb', 'wishlist', 'wishlist-thumb', 'outfit'];
const STORE_LABEL = { profiles: '衣櫥', garments: '衣物', assets: '圖片', capsules: '膠囊衣櫥', outfits: '穿搭（預留）', wearLogs: '穿著紀錄（預留）', wishlist: '願望清單', styleRules: '風格規則（預留）' };
const isIso = (s) => typeof s === 'string' && !Number.isNaN(Date.parse(s));
const isNonNegInt = (n) => Number.isInteger(n) && n >= 0;

/** Actually decode an image (catches files whose header is valid but body is not). */
async function decodeSize(bytes, mime) {
  const blob = new Blob([bytes], { type: mime });
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(blob);
      const r = { w: bmp.width, h: bmp.height };
      if (bmp.close) bmp.close();
      return r;
    } catch (_) { /* fall through to <img> for engines with partial createImageBitmap support */ }
  }
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => { const r = { w: img.naturalWidth, h: img.naturalHeight }; URL.revokeObjectURL(url); resolve(r.w && r.h ? r : null); };
    img.onerror = () => { URL.revokeObjectURL(url); resolve(null); };
    img.src = url;
  });
}

function validateManifest(m, problems) {
  if (!m || typeof m !== 'object' || Array.isArray(m)) { problems.push('manifest.json 不是有效的物件'); return; }
  if (m.format !== BACKUP_FORMAT) problems.push('manifest.format 不是 kasane-backup');
  if (m.app !== 'KASANE.') problems.push('manifest.app 缺少或不正確');
  if (typeof m.appVersion !== 'string' || !m.appVersion) problems.push('manifest.appVersion 缺少');
  if (!Number.isInteger(m.schemaVersion) || m.schemaVersion < 1) problems.push('manifest.schemaVersion 缺少或無效');
  if (!isIso(m.exportedAt)) problems.push('manifest.exportedAt 缺少或日期無效');
  if (m.scope !== 'profile' && m.scope !== 'all') problems.push('manifest.scope 缺少或無效');
  if (!Array.isArray(m.profiles) || !m.profiles.length) problems.push('manifest.profiles 缺少或為空');
  else {
    for (const p of m.profiles) {
      if (!p || !UUID_RE.test(p.id || '') || !isNonNegInt(p.garments) || !isNonNegInt(p.capsules) || !isNonNegInt(p.assets)) { problems.push('manifest.profiles 內容不完整（需含 id 與各項數量）'); break; }
    }
    if (m.formatVersion >= 2 && m.profiles.some((p) => !p || !isNonNegInt(p.outfits) || !isNonNegInt(p.wearLogs))) problems.push('manifest.profiles 缺少穿搭或穿著紀錄數量');
    if (m.formatVersion >= 3 && m.profiles.some((p) => !p || !isNonNegInt(p.wishlist))) problems.push('manifest.profiles 缺少願望清單數量');
    if (m.scope === 'profile' && m.profiles.length !== 1) problems.push('單一衣櫥備份卻列出多個衣櫥');
  }
  if (!m.data || typeof m.data !== 'object' || m.data.path !== 'data.json' || !isNonNegInt(m.data.bytes)) problems.push('manifest.data 缺少或不完整（需含 path 與 bytes）');
  if (!m.files || typeof m.files !== 'object' || Array.isArray(m.files)) problems.push('manifest.files 缺少');
  else {
    for (const [k, v] of Object.entries(m.files)) {
      if (!PATH_RE.test(k) || !v || !isNonNegInt(v.bytes)) { problems.push(`manifest.files 項目不完整：${k}`); break; }
    }
  }
  if (m.checksums !== undefined && m.checksums !== 'sha256' && m.checksums !== 'none') problems.push('manifest.checksums 值無效');
}

/** Decide checksum mode: 'sha256' (all present), 'none' (backup recorded none) or throw-worthy 'mixed'. */
function checksumMode(m) {
  const all = [m.data.sha256, ...Object.values(m.files).map((f) => f.sha256)];
  const present = all.filter((x) => typeof x === 'string' && HEX64.test(x)).length;
  const invalid = all.filter((x) => x !== null && x !== undefined && !(typeof x === 'string' && HEX64.test(x))).length;
  if (m.checksums === 'none') return present === 0 && invalid === 0 ? 'none' : 'mixed';
  if (invalid) return 'mixed';
  if (present === all.length) return 'sha256';
  if (present === 0 && all.every((x) => x === null)) return 'none'; // v0.1 export made on a non-HTTPS page
  return 'missing';
}

export async function readBackup(file) {
  if (!file || !file.size) throw new BackupError('檔案是空的');
  if (file.size > MAX_BACKUP_BYTES) throw new BackupError('備份檔過大，無法在瀏覽器中安全匯入');
  const buf = new Uint8Array(await file.arrayBuffer());
  if (!(buf[0] === 0x50 && buf[1] === 0x4b)) throw new BackupError('這不是 ZIP 備份檔');

  // Declared-size budget: images are stored (ratio ≈ 1); JSON compresses well. A total far above
  // the archive size means a forged header or a decompression bomb.
  const budget = Math.min(MAX_TOTAL_UNZIPPED, Math.max(file.size * 40, 64 * 1024 * 1024));
  let total = 0;
  let count = 0;
  const seen = new Set();
  const rejected = [];
  let entries;
  try {
    entries = unzipSync(buf, {
      filter(f) {
        if (++count > MAX_ENTRIES) throw new BackupError('備份內檔案數量異常');
        if (f.name.endsWith('/')) return false;
        if (seen.has(f.name)) throw new BackupError(`備份內有重複的檔案名稱：${f.name}`);
        seen.add(f.name);
        const limit = ROOT_LIMITS[f.name] || (PATH_RE.test(f.name) ? MAX_IMAGE_ENTRY : 0);
        if (!limit) { rejected.push(f.name); return false; }
        if (f.originalSize > limit) throw new BackupError(`檔案 ${f.name} 宣告的大小超過上限`);
        if (f.compression === 0 && f.size !== f.originalSize) throw new BackupError(`檔案 ${f.name} 的大小資訊不一致`);
        total += f.originalSize;
        if (total > budget) throw new BackupError('備份解壓後容量異常（可能是損毀或惡意壓縮檔），已停止讀取');
        return true;
      },
    });
  } catch (e) {
    if (e instanceof BackupError) throw e;
    throw new BackupError('ZIP 檔案已損毀或不完整，無法讀取');
  }
  if (rejected.length) throw new BackupError('備份內含不屬於 KASANE. 備份格式的檔案，已拒絕匯入', rejected.slice(0, 20).map((n) => `未知檔案：${n}`));
  if (!entries['manifest.json']) throw new BackupError('缺少 manifest.json，這不是 KASANE. 備份檔');
  if (!entries['data.json']) throw new BackupError('缺少 data.json，備份不完整');

  let manifest;
  try { manifest = JSON.parse(strFromU8(entries['manifest.json'])); } catch (_) { throw new BackupError('manifest.json 格式錯誤'); }
  if (manifest && manifest.format === BACKUP_FORMAT && Number.isInteger(manifest.formatVersion) && manifest.formatVersion > BACKUP_FORMAT_VERSION) {
    throw new BackupError(`此備份由較新版本（格式 v${manifest.formatVersion}）建立，請先更新 App 再匯入`);
  }
  if (manifest && Number.isInteger(manifest.schemaVersion) && manifest.schemaVersion > SCHEMA_VERSION) throw new BackupError('此備份的資料結構版本較新，請先更新 App');
  const mp = [];
  if (manifest && manifest.format === BACKUP_FORMAT && !(Number.isInteger(manifest.formatVersion) && manifest.formatVersion >= 1)) mp.push('manifest.formatVersion 缺少或無效');
  validateManifest(manifest, mp);
  if (mp.length) throw new BackupError(manifest && manifest.format === BACKUP_FORMAT ? 'manifest.json 缺少必要欄位或內容無效，已拒絕匯入' : '這不是 KASANE. 備份檔', mp);

  const warnings = [];
  const canHash = !!(globalThis.crypto && crypto.subtle);
  const mode = checksumMode(manifest);
  if (mode === 'mixed') throw new BackupError('備份的檢查碼格式無效，已拒絕匯入');
  if (mode === 'missing') throw new BackupError('備份缺少部分檢查碼，無法確認完整性，已拒絕匯入');
  const verifyHash = canHash && mode === 'sha256';
  const verification = {
    sha256: verifyHash,
    reason: verifyHash ? '' : (!canHash ? 'environment' : 'not-recorded'),
    images: 0,
  };

  // data.json length + checksum
  if (entries['data.json'].byteLength !== manifest.data.bytes) throw new BackupError('data.json 大小與 manifest 不符，備份可能已損毀');
  if (verifyHash && (await sha256Hex(entries['data.json'])) !== manifest.data.sha256) throw new BackupError('data.json 檢查碼不符，備份可能已損毀或遭修改');
  let data;
  try { data = JSON.parse(strFromU8(entries['data.json'])); } catch (_) { throw new BackupError('data.json 格式錯誤，備份可能已損毀'); }
  if (!data || typeof data !== 'object') throw new BackupError('data.json 結構不完整');
  const missingStores = STORES_IN_DATA.filter((s) => !Array.isArray(data[s]));
  if (missingStores.length) throw new BackupError('data.json 缺少必要的資料表', missingStores.map((s) => `缺少：${s}（${STORE_LABEL[s]}）`));

  const problems = [];

  // ---- 1. IDs: valid and unique per store across the WHOLE backup (all profiles) ----
  for (const s of STORES_IN_DATA) {
    const ids = new Map();
    for (const r of data[s]) {
      const id = r && r.id;
      if (typeof id !== 'string' || !UUID_RE.test(id)) { problems.push(`${STORE_LABEL[s]}：有紀錄缺少有效 ID`); continue; }
      const owner = r.profileId;
      if (ids.has(id)) {
        const prev = ids.get(id);
        problems.push(prev === owner
          ? `${STORE_LABEL[s]}：同一衣櫥內 ID 重複（${id.slice(0, 8)}…）`
          : `${STORE_LABEL[s]}：不同衣櫥使用相同 ID（${id.slice(0, 8)}…），匯入會互相覆蓋`);
      } else ids.set(id, owner);
    }
  }

  // ---- 2. Profiles vs manifest ----
  const profiles = new Map();
  for (const raw of data.profiles) {
    if (raw && raw.profileId !== undefined && raw.profileId !== raw.id) problems.push('衣櫥資料的 profileId 與 id 不一致');
    const p = normaliseProfile(raw);
    if (!p || profiles.has(p.id)) continue; // invalid / duplicate already reported
    profiles.set(p.id, { profile: p, garments: [], capsules: [], assets: [], outfits: [], wearLogs: [], wishlist: [], reserved: Object.fromEntries(FUTURE.map((s) => [s, []])) });
  }
  if (!profiles.size) throw new BackupError('備份中沒有任何有效的衣櫥', problems);
  const mIds = manifest.profiles.map((p) => p.id);
  if (mIds.length !== profiles.size || mIds.some((id) => !profiles.has(id)) || new Set(mIds).size !== mIds.length) {
    problems.push('manifest 列出的衣櫥與 data.json 不一致');
  }
  if (manifest.scope === 'profile' && profiles.size !== 1) problems.push('單一衣櫥備份卻包含多個衣櫥');

  // ---- 3. Image files ↔ manifest.files ↔ asset records ----
  const imageEntries = Object.keys(entries).filter((n) => PATH_RE.test(n));
  const listed = new Set(Object.keys(manifest.files));
  for (const n of imageEntries) if (!listed.has(n)) problems.push(`圖片檔未列於 manifest：${n}`);
  for (const n of listed) if (!entries[n]) problems.push(`manifest 列出的圖片檔不存在：${n}`);
  if (data.assets.length !== listed.size) problems.push(`圖片數量不一致：data.json ${data.assets.length} 筆、manifest ${listed.size} 筆、實際檔案 ${imageEntries.length} 個`);

  const assetById = new Map();
  const usedPaths = new Set();
  for (const raw of data.assets) {
    if (!raw || !UUID_RE.test(raw.id || '')) continue;
    if (assetById.has(raw.id)) continue; // duplicate reported above
    if (!profiles.has(raw.profileId)) { problems.push(`圖片不屬於備份中的衣櫥：${raw.id.slice(0, 8)}…`); continue; }
    const path = raw.path;
    const m = typeof path === 'string' ? path.match(PATH_RE) : null;
    if (!m || m[1] !== raw.profileId || m[2] !== raw.id) { problems.push(`圖片路徑與資料不符：${path || raw.id}`); continue; }
    if (usedPaths.has(path)) { problems.push(`多筆圖片資料指向同一個檔案：${path}`); continue; }
    usedPaths.add(path);
    const bytes = entries[path];
    const fm = manifest.files[path];
    if (!bytes || !fm) continue; // reported above
    if (fm.bytes !== bytes.byteLength) { problems.push(`圖片大小與 manifest 不符：${path}`); continue; }
    if (verifyHash && (await sha256Hex(bytes)) !== fm.sha256) { problems.push(`圖片檢查碼不符：${path}`); continue; }
    const mime = sniff(bytes);
    if (!ALLOWED_IMG.has(mime) || EXT[mime] !== m[3].toLowerCase()) { problems.push(`圖片格式不安全或與副檔名不符：${path}`); continue; }
    if (!ASSET_KINDS.includes(raw.kind)) { problems.push(`圖片類型無效：${path}`); continue; }
    const size = await decodeSize(bytes, mime);
    if (!size || !size.w || !size.h) { problems.push(`圖片無法解碼（檔頭正確但內容損毀）：${path}`); continue; }
    if (Number(raw.width) !== size.w || Number(raw.height) !== size.h) { problems.push(`圖片尺寸與資料不符：${path}`); continue; }
    verification.images++;
    const rec = {
      id: raw.id, profileId: raw.profileId, kind: raw.kind, mime, width: size.w, height: size.h, bytes: bytes.byteLength,
      data: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
      createdAt: isIso(raw.createdAt) ? raw.createdAt : nowISO(),
      updatedAt: isIso(raw.updatedAt) ? raw.updatedAt : nowISO(),
      schemaVersion: SCHEMA_VERSION,
    };
    assetById.set(rec.id, rec);
  }

  // ---- 4. Garments → assets (same profile, right kind, used once) ----
  const refCount = new Map();
  const ref = (id) => refCount.set(id, (refCount.get(id) || 0) + 1);
  const garmentById = new Map();
  for (const raw of data.garments) {
    if (!raw || !UUID_RE.test(raw.id || '') || garmentById.has(raw.id)) continue;
    if (!profiles.has(raw.profileId)) { problems.push(`衣物不屬於備份中的衣櫥：${raw.id.slice(0, 8)}…`); continue; }
    const res = normaliseGarment(raw, { profileId: raw.profileId });
    const g = res.value;
    const label = g.name || g.id.slice(0, 8);
    if (!res.ok) { problems.push(`衣物資料不完整：${label}（${Object.values(res.errors).join('、')}）`); continue; }
    const img = assetById.get(g.imageAssetId);
    const th = assetById.get(g.thumbAssetId);
    if (!img || !th || img.profileId !== g.profileId || th.profileId !== g.profileId) { problems.push(`衣物圖片遺失或屬於其他衣櫥：${label}`); continue; }
    if (img.kind !== 'garment-main' || th.kind !== 'garment-thumb' || g.imageAssetId === g.thumbAssetId) { problems.push(`衣物圖片引用類型錯誤：${label}`); continue; }
    // v5: kept original (kind garment-original, or the former main image of a garment saved before v5) and cut-out
    if (g.originalAssetId) {
      const o = assetById.get(g.originalAssetId);
      if (!o || o.profileId !== g.profileId || !['garment-original', 'garment-main'].includes(o.kind) || [g.imageAssetId, g.thumbAssetId].includes(g.originalAssetId)) { problems.push(`衣物原圖遺失或類型錯誤：${label}`); continue; }
    }
    if (g.cutoutAssetId) {
      const c = assetById.get(g.cutoutAssetId);
      if (!c || c.profileId !== g.profileId || c.kind !== 'garment-cutout' || [g.imageAssetId, g.thumbAssetId, g.originalAssetId].includes(g.cutoutAssetId)) { problems.push(`衣物去背圖遺失或類型錯誤：${label}`); continue; }
    }
    ref(g.imageAssetId); ref(g.thumbAssetId);
    if (g.originalAssetId) ref(g.originalAssetId);
    if (g.cutoutAssetId) ref(g.cutoutAssetId);
    garmentById.set(g.id, g);
    profiles.get(g.profileId).garments.push(g);
  }

  // ---- 5. Avatars ----
  for (const b of profiles.values()) {
    const a = b.profile.avatar;
    const rawP = data.profiles.find((x) => x && x.id === b.profile.id);
    const rawA = rawP && rawP.avatar;
    if (rawA && rawA.type === 'image' && a.type !== 'image') { problems.push(`「${b.profile.name}」的頭像引用無效`); continue; }
    if (a.type !== 'image') continue;
    const asset = assetById.get(a.assetId);
    if (!asset || asset.profileId !== b.profile.id || asset.kind !== 'avatar') { problems.push(`「${b.profile.name}」的頭像圖片遺失或屬於其他衣櫥`); continue; }
    ref(a.assetId);
  }
  // ---- 6. Capsules → garments of the same profile ----
  for (const raw of data.capsules) {
    if (!raw || !UUID_RE.test(raw.id || '')) continue;
    if (!profiles.has(raw.profileId)) { problems.push(`膠囊衣櫥不屬於備份中的衣櫥：${raw.id.slice(0, 8)}…`); continue; }
    if (!Array.isArray(raw.garmentIds)) { problems.push(`膠囊衣櫥缺少衣物清單：${raw.name || raw.id.slice(0, 8)}`); continue; }
    if (new Set(raw.garmentIds).size !== raw.garmentIds.length) { problems.push(`膠囊衣櫥內有重複的衣物引用：${raw.name || raw.id.slice(0, 8)}`); continue; }
    const bad = raw.garmentIds.filter((gid) => { const g = garmentById.get(gid); return !g || g.profileId !== raw.profileId; });
    if (bad.length) { problems.push(`膠囊衣櫥「${raw.name || raw.id.slice(0, 8)}」引用了不存在或其他衣櫥的衣物（${bad.length} 筆）`); continue; }
    const c = normaliseCapsule(raw, raw.profileId);
    if (!c) { problems.push('膠囊衣櫥資料無效'); continue; }
    profiles.get(c.profileId).capsules.push(c);
  }

  // ---- 6b. Outfits → garments of the same profile (owner ref: optional try-on image) ----
  const rawGarmentOwner = new Map(data.garments.filter((g) => g && typeof g.id === 'string').map((g) => [g.id, g.profileId]));
  const outfitById = new Map();
  let repairedInBackup = 0;
  for (const raw of data.outfits) {
    if (!raw || !UUID_RE.test(raw.id || '')) continue;
    if (!profiles.has(raw.profileId)) { problems.push(`穿搭不屬於備份中的衣櫥：${raw.id.slice(0, 8)}…`); continue; }
    const res = normaliseOutfit(raw, raw.profileId);
    const label = (res.value && res.value.name) || raw.id.slice(0, 8);
    if (!res.ok) { problems.push(`穿搭資料無效：${label}（${res.errors.join('、')}）`); continue; }
    const o = res.value;
    const ids = [o.slots.outer, o.slots.top, o.slots.bottom, o.slots.onepiece, o.slots.shoes, ...o.slots.accessories].filter(Boolean);
    const cross = ids.filter((id) => rawGarmentOwner.has(id) && rawGarmentOwner.get(id) !== o.profileId);
    if (cross.length) { problems.push(`穿搭「${label}」引用了其他衣櫥的衣物（${cross.length} 筆）`); continue; }
    const missing = ids.filter((id) => !garmentById.has(id));
    if (missing.length) { problems.push(`穿搭「${label}」引用了不存在的衣物（${missing.length} 筆）`); continue; }
    // Category no longer fitting the slot (could be produced by Phase 3 v0.1 when a garment's category
    // was edited) is repaired, never silently: only that reference is removed, kept as a summary with
    // reason, and the user is told. Missing / cross-profile references above stay fatal.
    let outfitFixed = o;
    { const r = stripInvalidSlots(o, garmentById, 'category-mismatch', o.updatedAt);
      if (r.removed.length) { outfitFixed = r.outfit; repairedInBackup++; } }
    if (o.tryOnAssetId) {
      const a = assetById.get(o.tryOnAssetId);
      if (!a || a.profileId !== o.profileId || a.kind !== 'outfit') { problems.push(`穿搭「${label}」的試穿圖遺失或屬於其他衣櫥`); continue; }
      ref(o.tryOnAssetId);
    }
    if (o.referenceAssetId) {
      const a = assetById.get(o.referenceAssetId);
      if (!a || a.profileId !== o.profileId || a.kind !== 'outfit') { problems.push(`穿搭「${label}」的參考圖片遺失或屬於其他衣櫥`); continue; }
      ref(o.referenceAssetId);
    }
    outfitById.set(o.id, outfitFixed);
    profiles.get(o.profileId).outfits.push(outfitFixed);
  }

  if (repairedInBackup) warnings.push(`有 ${repairedInBackup} 套穿搭的單品類別與位置不符：匯入時只會移除不符合的位置並標示「需要調整」，其他資料保留`);

  // ---- 6c. Wear logs → outfit (optional), frozen snapshot, photos ----
  const shared = new Set(); // snapshot thumbnails: may share a garment's thumb, kept for history
  for (const raw of data.wearLogs) {
    if (!raw || !UUID_RE.test(raw.id || '')) continue;
    if (!profiles.has(raw.profileId)) { problems.push(`穿著紀錄不屬於備份中的衣櫥：${raw.id.slice(0, 8)}…`); continue; }
    const res = normaliseWearLog(raw, raw.profileId);
    const label = raw.date || raw.id.slice(0, 8);
    if (!res.ok) { problems.push(`穿著紀錄資料無效：${label}（${res.errors.join('、')}）`); continue; }
    const w = res.value;
    if (w.outfitId) {
      const o = outfitById.get(w.outfitId);
      const rawO = data.outfits.find((x) => x && x.id === w.outfitId);
      if (!o) { problems.push(rawO && rawO.profileId !== w.profileId ? `穿著紀錄 ${label} 引用了其他衣櫥的穿搭` : `穿著紀錄 ${label} 引用了不存在的穿搭`); continue; }
      if (o.profileId !== w.profileId) { problems.push(`穿著紀錄 ${label} 引用了其他衣櫥的穿搭`); continue; }
    }
    let bad = false;
    for (const it of w.snapshot.items) {
      if (it.garmentId && rawGarmentOwner.has(it.garmentId) && rawGarmentOwner.get(it.garmentId) !== w.profileId) { problems.push(`穿著紀錄 ${label} 的摘要引用了其他衣櫥的衣物`); bad = true; break; }
      if (it.thumbAssetId) {
        const a = assetById.get(it.thumbAssetId);
        if (!a || a.profileId !== w.profileId || a.kind !== 'garment-thumb') { problems.push(`穿著紀錄 ${label} 的摘要縮圖遺失或屬於其他衣櫥`); bad = true; break; }
      }
    }
    if (bad) continue;
    if (w.photoAssetId) {
      const ph = assetById.get(w.photoAssetId);
      const pt = assetById.get(w.photoThumbAssetId);
      if (!ph || !pt || ph.profileId !== w.profileId || pt.profileId !== w.profileId || ph.kind !== 'wearlog-photo' || pt.kind !== 'wearlog-thumb') { problems.push(`穿著紀錄 ${label} 的照片遺失或屬於其他衣櫥`); continue; }
      ref(w.photoAssetId); ref(w.photoThumbAssetId);
    }
    for (const it of w.snapshot.items) if (it.thumbAssetId) shared.add(it.thumbAssetId);
    profiles.get(w.profileId).wearLogs.push(w);
  }
  // ---- 6d. Wishlist → own images (kind wishlist / wishlist-thumb); purchased link is optional ----
  let wishLinksDropped = 0;
  let legacyWishSkipped = 0;
  for (const raw of data.wishlist) {
    if (!raw || !UUID_RE.test(raw.id || '')) continue;
    if (!profiles.has(raw.profileId)) { problems.push(`願望清單不屬於備份中的衣櫥：${raw.id.slice(0, 8)}…`); continue; }
    const res = normaliseWishlist(raw, raw.profileId);
    const label = (res.value && res.value.name) || raw.id.slice(0, 8);
    if (!res.ok) {
      // Before format v3 the wishlist store was reserved and never written by the app: skip, don't fail.
      if (manifest.formatVersion < 3) { legacyWishSkipped++; continue; }
      problems.push(`願望清單資料無效：${label}（${Object.values(res.errors).join('、')}）`); continue;
    }
    const w = res.value;
    if (w.imageAssetId) {
      const im = assetById.get(w.imageAssetId); const th = assetById.get(w.thumbAssetId);
      if (!im || !th || im.profileId !== w.profileId || th.profileId !== w.profileId || im.kind !== 'wishlist' || th.kind !== 'wishlist-thumb') { problems.push(`願望清單「${label}」的圖片遺失或屬於其他衣櫥`); continue; }
      ref(w.imageAssetId); ref(w.thumbAssetId);
    }
    if (w.purchasedGarmentId) {
      const owner = rawGarmentOwner.get(w.purchasedGarmentId);
      if (owner && owner !== w.profileId) { problems.push(`願望清單「${label}」連結到其他衣櫥的衣物`); continue; }
      if (!garmentById.has(w.purchasedGarmentId)) { w.purchasedGarmentId = null; wishLinksDropped++; } // garment deleted since purchase
    }
    profiles.get(w.profileId).wishlist.push(w);
  }
  if (legacyWishSkipped) warnings.push(`舊版備份中有 ${legacyWishSkipped} 筆預留的願望清單資料格式不完整，已略過`);
  if (wishLinksDropped) warnings.push(`有 ${wishLinksDropped} 筆已購入的願望清單項目，對應的衣物已不在備份中；項目保留、連結移除`);
  for (const [id, n] of refCount) if (n > 1) problems.push(`同一張圖片被多筆資料引用：${id.slice(0, 8)}…`);

  // ---- 7. Still-reserved stores ----
  for (const s of FUTURE) {
    for (const raw of data[s]) {
      if (!raw || !UUID_RE.test(raw.id || '')) continue;
      if (!profiles.has(raw.profileId)) { problems.push(`${STORE_LABEL[s]}：資料不屬於備份中的衣櫥`); continue; }
      const r = normaliseReserved(raw, raw.profileId);
      if (!r) { problems.push(`${STORE_LABEL[s]}：資料無效`); continue; }
      profiles.get(r.profileId).reserved[s].push(r);
    }
  }

  // ---- 8. Unreferenced images (kept out of the import, reported) ----
  let orphans = 0;
  for (const a of assetById.values()) {
    if (refCount.has(a.id) || shared.has(a.id)) { profiles.get(a.profileId).assets.push(a); continue; }
    orphans++;
  }
  if (orphans) warnings.push(`有 ${orphans} 張圖片未被任何衣物、頭像、穿著紀錄或願望清單使用，將不會匯入`);

  // ---- 9. Per-profile counts must equal the manifest ----
  for (const mpf of manifest.profiles) {
    const b = profiles.get(mpf.id);
    if (!b) continue;
    const rawG = data.garments.filter((g) => g && g.profileId === mpf.id).length;
    const rawC = data.capsules.filter((c) => c && c.profileId === mpf.id).length;
    const rawA = data.assets.filter((a) => a && a.profileId === mpf.id).length;
    if (rawG !== mpf.garments || rawC !== mpf.capsules || rawA !== mpf.assets) {
      problems.push(`「${b.profile.name}」的數量與 manifest 不符（衣物 ${rawG}/${mpf.garments}、膠囊 ${rawC}/${mpf.capsules}、圖片 ${rawA}/${mpf.assets}）`);
    }
    const rawO = data.outfits.filter((o) => o && o.profileId === mpf.id).length;
    const rawW = data.wearLogs.filter((w) => w && w.profileId === mpf.id).length;
    if ((mpf.outfits !== undefined || manifest.formatVersion >= 2) && (rawO !== mpf.outfits || rawW !== mpf.wearLogs)) {
      problems.push(`「${b.profile.name}」的穿搭／穿著紀錄數量與 manifest 不符（穿搭 ${rawO}/${mpf.outfits}、紀錄 ${rawW}/${mpf.wearLogs}）`);
    }
    const rawWi = data.wishlist.filter((w) => w && w.profileId === mpf.id).length;
    if ((mpf.wishlist !== undefined || manifest.formatVersion >= 3) && rawWi !== mpf.wishlist) {
      problems.push(`「${b.profile.name}」的願望清單數量與 manifest 不符（${rawWi}/${mpf.wishlist}）`);
    }
  }

  if (problems.length) throw new BackupError('備份完整性檢查未通過，已停止匯入，現有資料未變更。', [...new Set(problems)]);
  if (!verifyHash) {
    warnings.unshift(verification.reason === 'environment'
      ? '此連線不是 HTTPS 或 localhost，瀏覽器無法計算 SHA-256 檢查碼。已完成結構、數量、大小、引用與圖片解碼檢查，但無法確認檔案內容未被更動。'
      : '此備份建立時沒有記錄 SHA-256 檢查碼（可能是在非 HTTPS 環境匯出）。已完成結構、數量、大小、引用與圖片解碼檢查，但無法確認檔案內容未被更動。');
  }
  return { manifest, profiles: [...profiles.values()], warnings, verification };
}

/** Compare a bundle with local data for the preview screen. */
export async function previewImport(bundle) {
  const local = await db.listProfiles();
  const localIds = new Set(local.map((p) => p.id));
  return bundle.profiles.map((b) => ({
    id: b.profile.id,
    name: b.profile.name,
    isTest: b.profile.isTest,
    garments: b.garments.length,
    capsules: b.capsules.length,
    outfits: b.outfits.length,
    wearLogs: b.wearLogs.length,
    wishlist: b.wishlist.length,
    images: b.assets.length,
    bytes: b.assets.reduce((n, a) => n + a.bytes, 0),
    existsLocally: localIds.has(b.profile.id),
    localName: (local.find((p) => p.id === b.profile.id) || {}).name || null,
  }));
}

/**
 * Apply an import. mode: 'merge' | 'new' | 'replace'. selected: Set of profile ids to import.
 *
 * ID policy (per store, independent maps):
 *  • An ID is "free for profile P" when no local record uses it, or the local record already belongs
 *    to P (merge: same record; replace: it is cleared first), and no other record in this import
 *    has already claimed it.
 *  • Otherwise a fresh UUID is generated and every reference (asset, garment, capsule) is rewritten.
 *  • A final guard re-checks every put against local owners and pending puts; any write that could
 *    overwrite another profile's record aborts the whole import before the transaction starts.
 * All writes then happen in ONE IndexedDB transaction; on any failure nothing changes.
 */
export async function applyImport(bundle, mode, selected) {
  if (!['merge', 'new', 'replace'].includes(mode)) throw new BackupError('匯入模式無效');
  const chosen = bundle.profiles.filter((b) => selected.has(b.profile.id));
  if (!chosen.length) throw new BackupError('沒有選擇要匯入的衣櫥');

  const local = {};
  for (const s of db.STORES) local[s] = new Map((await db.getAll(s)).map((r) => [r.id, r]));
  const claimed = Object.fromEntries(db.STORES.map((s) => [s, new Map()])); // store -> id -> profileId (this import)
  const puts = [];
  const deletes = [];
  const clearProfiles = [];
  const report = { profiles: 0, garments: 0, capsules: 0, outfits: 0, wearLogs: 0, wishlist: 0, images: 0, skippedOlder: 0, remapped: 0, dedupedOutfits: 0 };

  for (const b of chosen) {
    // ---- target profile id ----
    let pid = b.profile.id;
    const lp = local.profiles.get(pid);
    if (mode === 'new' || claimed.profiles.has(pid)) pid = uid();
    const localProf = mode !== 'new' ? local.profiles.get(pid) || null : null;
    if (pid !== b.profile.id && mode !== 'new') report.remapped++;
    claimed.profiles.set(pid, pid);
    if (mode === 'replace' && localProf) clearProfiles.push(pid);
    const mergeMode = mode === 'merge' && !!localProf;

    // ---- per-store id maps for THIS profile ----
    const maps = Object.fromEntries(db.STORES.map((s) => [s, new Map()]));
    const assign = (store, oldId) => {
      const m = maps[store];
      if (m.has(oldId)) return m.get(oldId);
      let id = oldId;
      const owner = local[store].get(id);
      const ownerOk = !owner || (owner.profileId === pid && mode !== 'new');
      if (mode === 'new' || !ownerOk || claimed[store].has(id)) {
        if (mode !== 'new') report.remapped++;
        do { id = uid(); } while (local[store].has(id) || claimed[store].has(id));
      }
      claimed[store].set(id, pid);
      m.set(oldId, id);
      return id;
    };
    // records of this profile that still exist locally (merge only; replace clears them first)
    const ownLocal = (store, id) => {
      const r = local[store].get(id);
      return r && r.profileId === pid && mode === 'merge' ? r : null;
    };

    for (const a of b.assets) assign('assets', a.id);
    const putAsset = (oldId) => {
      const nid = maps.assets.get(oldId);
      const a = b.assets.find((x) => x.id === oldId);
      if (!nid || !a || puts.some((p) => p.store === 'assets' && p.value.id === nid)) return;
      puts.push({ store: 'assets', value: { ...a, id: nid, profileId: pid } });
      report.images++;
    };

    // ---- profile record ----
    const prof = { ...b.profile, id: pid, profileId: pid };
    if (mode === 'new') { prof.name = `${b.profile.name}（匯入）`.slice(0, 24); prof.createdAt = nowISO(); }
    const origAvatarId = prof.avatar.type === 'image' ? prof.avatar.assetId : null;
    if (origAvatarId) prof.avatar = { ...prof.avatar, assetId: maps.assets.get(origAvatarId) };
    const writeProfile = !mergeMode || b.profile.updatedAt > localProf.updatedAt;
    if (writeProfile) {
      const keepBackupDate = localProf ? (localProf.lastBackupAt || prof.lastBackupAt) : prof.lastBackupAt;
      puts.push({ store: 'profiles', value: localProf ? { ...prof, lastBackupAt: keepBackupDate } : prof });
      if (origAvatarId) putAsset(origAvatarId);
      if (mergeMode && localProf.avatar && localProf.avatar.type === 'image' && localProf.avatar.assetId !== prof.avatar.assetId) {
        deletes.push({ store: 'assets', key: localProf.avatar.assetId, ifOrphanIn: pid });
      }
    } else report.skippedOlder++;
    report.profiles++;

    // ---- garments ----
    for (const g of b.garments) {
      const nid = assign('garments', g.id);
      const lg = ownLocal('garments', nid);
      if (mergeMode && lg && lg.updatedAt >= g.updatedAt) { report.skippedOlder++; continue; }
      const mapOpt = (id) => (id ? maps.assets.get(id) || null : null);
      const ng = { ...g, id: nid, profileId: pid, imageAssetId: maps.assets.get(g.imageAssetId), thumbAssetId: maps.assets.get(g.thumbAssetId), originalAssetId: mapOpt(g.originalAssetId), cutoutAssetId: mapOpt(g.cutoutAssetId) };
      if ((g.originalAssetId && !ng.originalAssetId) || (g.cutoutAssetId && !ng.cutoutAssetId)) throw new BackupError('衣物原圖或去背圖無法對應，已停止匯入');
      puts.push({ store: 'garments', value: ng });
      putAsset(g.imageAssetId); putAsset(g.thumbAssetId);
      if (g.originalAssetId) putAsset(g.originalAssetId);
      if (g.cutoutAssetId) putAsset(g.cutoutAssetId);
      report.garments++;
      if (lg) for (const old of [lg.imageAssetId, lg.thumbAssetId, lg.originalAssetId, lg.cutoutAssetId]) {
        if (old && ![ng.imageAssetId, ng.thumbAssetId, ng.originalAssetId, ng.cutoutAssetId].includes(old)) deletes.push({ store: 'assets', key: old, ifOrphanIn: pid });
      }
    }

    // ---- capsules (garment refs rewritten through the garment map) ----
    for (const c of b.capsules) {
      const nid = assign('capsules', c.id);
      const lc = ownLocal('capsules', nid);
      if (mergeMode && lc && lc.updatedAt >= c.updatedAt) { report.skippedOlder++; continue; }
      const gids = c.garmentIds.map((x) => maps.garments.get(x));
      if (gids.some((x) => !x)) throw new BackupError('膠囊衣櫥引用的衣物無法對應，已停止匯入');
      puts.push({ store: 'capsules', value: { ...c, id: nid, profileId: pid, garmentIds: gids } });
      report.capsules++;
    }

    // ---- outfits (garment refs rewritten; merge never creates a duplicate signature) ----
    const localSig = new Map();
    if (mergeMode) for (const [, lo] of local.outfits) if (lo.profileId === pid) localSig.set(lo.signature || outfitSignature(lo), lo.id);
    for (const o of b.outfits) {
      const mapId = (x) => { if (!x) return null; const n = maps.garments.get(x); if (!n) throw new BackupError('穿搭引用的衣物無法對應，已停止匯入'); return n; };
      const slots = { outer: mapId(o.slots.outer), top: mapId(o.slots.top), bottom: mapId(o.slots.bottom), onepiece: mapId(o.slots.onepiece), shoes: mapId(o.slots.shoes), accessories: o.slots.accessories.map(mapId) };
      const locked = (o.locked || []).map((k) => (k.startsWith('acc:') ? (maps.garments.has(k.slice(4)) ? `acc:${maps.garments.get(k.slice(4))}` : null) : k)).filter(Boolean);
      const draft = { ...o, slots, locked };
      const sig = outfitSignature(draft);
      const sameLocal = localSig.get(sig);
      if (sameLocal && !(local.outfits.get(o.id) && local.outfits.get(o.id).profileId === pid)) {
        maps.outfits.set(o.id, sameLocal); claimed.outfits.set(sameLocal, pid);
        report.dedupedOutfits = (report.dedupedOutfits || 0) + 1;
        continue;
      }
      const nid = assign('outfits', o.id);
      const lo = ownLocal('outfits', nid);
      if (mergeMode && lo && lo.updatedAt >= o.updatedAt) { report.skippedOlder++; continue; }
      const next = { ...draft, id: nid, profileId: pid, signature: sig, tryOnAssetId: o.tryOnAssetId ? maps.assets.get(o.tryOnAssetId) : null, referenceAssetId: o.referenceAssetId ? maps.assets.get(o.referenceAssetId) : null };
      if (o.tryOnAssetId) putAsset(o.tryOnAssetId);
      if (o.referenceAssetId) putAsset(o.referenceAssetId);
      puts.push({ store: 'outfits', value: next });
      report.outfits = (report.outfits || 0) + 1;
    }

    // ---- wear logs (outfit link + frozen snapshot + photos) ----
    for (const w of b.wearLogs) {
      const nid = assign('wearLogs', w.id);
      const lw = ownLocal('wearLogs', nid);
      if (mergeMode && lw && lw.updatedAt >= w.updatedAt) { report.skippedOlder++; continue; }
      let outfitId = null;
      if (w.outfitId) {
        outfitId = maps.outfits.get(w.outfitId);
        if (!outfitId) throw new BackupError('穿著紀錄引用的穿搭無法對應，已停止匯入');
      }
      const items = w.snapshot.items.map((it) => {
        const thumb = it.thumbAssetId ? maps.assets.get(it.thumbAssetId) : null;
        if (it.thumbAssetId && !thumb) throw new BackupError('穿著紀錄的縮圖無法對應，已停止匯入');
        if (it.thumbAssetId) putAsset(it.thumbAssetId);
        return { ...it, garmentId: it.garmentId ? maps.garments.get(it.garmentId) || null : null, thumbAssetId: thumb };
      });
      const photo = w.photoAssetId ? maps.assets.get(w.photoAssetId) : null;
      const photoThumb = w.photoThumbAssetId ? maps.assets.get(w.photoThumbAssetId) : null;
      if (w.photoAssetId) { putAsset(w.photoAssetId); putAsset(w.photoThumbAssetId); }
      puts.push({ store: 'wearLogs', value: { ...w, id: nid, profileId: pid, outfitId, snapshot: { ...w.snapshot, items }, photoAssetId: photo, photoThumbAssetId: photoThumb } });
      report.wearLogs = (report.wearLogs || 0) + 1;
    }

    // ---- wishlist (own images + optional purchased-garment link, rewritten through the maps) ----
    for (const w of b.wishlist) {
      const nid = assign('wishlist', w.id);
      const lw = ownLocal('wishlist', nid);
      if (mergeMode && lw && lw.updatedAt >= w.updatedAt) { report.skippedOlder++; continue; }
      const img = w.imageAssetId ? maps.assets.get(w.imageAssetId) : null;
      const th = w.thumbAssetId ? maps.assets.get(w.thumbAssetId) : null;
      if ((w.imageAssetId && !img) || (w.thumbAssetId && !th)) throw new BackupError('願望清單的圖片無法對應，已停止匯入');
      if (w.imageAssetId) { putAsset(w.imageAssetId); putAsset(w.thumbAssetId); }
      const gid = w.purchasedGarmentId ? maps.garments.get(w.purchasedGarmentId) || null : null;
      puts.push({ store: 'wishlist', value: { ...w, id: nid, profileId: pid, imageAssetId: img, thumbAssetId: th, purchasedGarmentId: gid } });
      report.wishlist++;
      if (lw) for (const old of [lw.imageAssetId, lw.thumbAssetId]) if (old && old !== img && old !== th) deletes.push({ store: 'assets', key: old, ifOrphanIn: pid });
    }

    // ---- still-reserved stores ----
    for (const s of FUTURE) {
      for (const r of b.reserved[s]) {
        const nid = assign(s, r.id);
        const lr = ownLocal(s, nid);
        if (mergeMode && lr && (lr.updatedAt || '') >= (r.updatedAt || '')) continue;
        puts.push({ store: s, value: { ...r, id: nid, profileId: pid } });
      }
    }
  }

  // ---- final-state consistency: the merged result (local records kept + records written) must have
  // every outfit slot pointing at an existing garment of that profile whose category fits the slot.
  // E.g. merge keeps a newer local garment whose category changed → the imported outfit is repaired.
  report.repairedOutfits = 0;
  {
    const cleared = new Set(clearProfiles);
    const targets = new Set(puts.filter((p) => p.store === 'profiles').map((p) => p.value.id));
    for (const p of puts) if (p.store === 'outfits' || p.store === 'garments') targets.add(p.value.profileId);
    for (const tpid of targets) {
      const gm = new Map();
      if (!cleared.has(tpid)) for (const [, g] of local.garments) if (g.profileId === tpid) gm.set(g.id, g);
      for (const p of puts) if (p.store === 'garments' && p.value.profileId === tpid) gm.set(p.value.id, p.value);
      const finalOutfits = new Map();
      if (!cleared.has(tpid)) for (const [, o] of local.outfits) if (o.profileId === tpid) finalOutfits.set(o.id, { o, put: null });
      for (const p of puts) if (p.store === 'outfits' && p.value.profileId === tpid) finalOutfits.set(p.value.id, { o: p.value, put: p });
      const at = nowISO();
      for (const { o, put } of finalOutfits.values()) {
        const r = stripInvalidSlots(o, gm, 'import-conflict', at);
        if (!r.removed.length) continue;
        report.repairedOutfits++;
        if (put) put.value = r.outfit; else puts.push({ store: 'outfits', value: r.outfit });
      }
    }
  }

  // ---- final guard: never overwrite another profile's record, never write one key twice ----
  const cleared = new Set(clearProfiles);
  const pending = Object.fromEntries(db.STORES.map((s) => [s, new Set()]));
  for (const p of puts) {
    const id = p.value.id;
    const owner = local[p.store].get(id);
    if (pending[p.store].has(id)) throw new BackupError(`匯入計畫內 ${STORE_LABEL[p.store] || p.store} ID 重複，已停止匯入，現有資料未變更`);
    pending[p.store].add(id);
    if (owner && owner.profileId !== p.value.profileId && !cleared.has(owner.profileId)) {
      throw new BackupError(`偵測到可能覆蓋其他衣櫥的 ${STORE_LABEL[p.store] || p.store}，已停止匯入，現有資料未變更`);
    }
    if (owner && cleared.has(owner.profileId) && owner.profileId !== p.value.profileId) {
      throw new BackupError('ID 對應錯誤，已停止匯入，現有資料未變更');
    }
  }

  // Conditional asset deletes: only when no final garment/avatar of that profile references them.
  const finalDeletes = [];
  if (deletes.length) {
    const replacedG = new Set(puts.filter((p) => p.store === 'garments').map((p) => p.value.id));
    const replacedP = new Set(puts.filter((p) => p.store === 'profiles').map((p) => p.value.id));
    const refs = new Set();
    for (const [id, g] of local.garments) if (!replacedG.has(id)) { refs.add(g.imageAssetId); refs.add(g.thumbAssetId); refs.add(g.originalAssetId); refs.add(g.cutoutAssetId); }
    for (const [id, p] of local.profiles) if (!replacedP.has(id) && p.avatar && p.avatar.assetId) refs.add(p.avatar.assetId);
    const replacedW = new Set(puts.filter((p) => p.store === 'wearLogs').map((p) => p.value.id));
    const wRefs = (w) => { refs.add(w.photoAssetId); refs.add(w.photoThumbAssetId); for (const it of (w.snapshot && w.snapshot.items) || []) refs.add(it.thumbAssetId); };
    for (const [id, w] of local.wearLogs) if (!replacedW.has(id)) wRefs(w);
    for (const [, o] of local.outfits) { refs.add(o.tryOnAssetId); refs.add(o.referenceAssetId); }
    const replacedWi = new Set(puts.filter((p) => p.store === 'wishlist').map((p) => p.value.id));
    for (const [id, w] of local.wishlist) if (!replacedWi.has(id)) { refs.add(w.imageAssetId); refs.add(w.thumbAssetId); }
    for (const p of puts) {
      if (p.store === 'wishlist') { refs.add(p.value.imageAssetId); refs.add(p.value.thumbAssetId); }
      if (p.store === 'garments') { refs.add(p.value.imageAssetId); refs.add(p.value.thumbAssetId); refs.add(p.value.originalAssetId); refs.add(p.value.cutoutAssetId); }
      if (p.store === 'profiles' && p.value.avatar && p.value.avatar.assetId) refs.add(p.value.avatar.assetId);
      if (p.store === 'wearLogs') wRefs(p.value);
      if (p.store === 'outfits') { refs.add(p.value.tryOnAssetId); refs.add(p.value.referenceAssetId); }
    }
    for (const d of deletes) {
      const a = local.assets.get(d.key);
      if (a && a.profileId === d.ifOrphanIn && !refs.has(d.key) && !pending.assets.has(d.key)) finalDeletes.push({ store: 'assets', key: d.key });
    }
  }

  await db.atomicBatch({ clearProfiles, deletes: finalDeletes, puts });
  return report;
}
