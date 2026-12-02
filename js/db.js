// KASANE. — IndexedDB data layer
// Database is isolated by name ("kasane-wardrobe") so other apps on the same origin are unaffected.
// All private records carry profileId; every read/write here verifies ownership.
// Transactions use request callbacks only (no awaits inside a transaction) for Safari safety.

import { outfitSignature, displayName, stripInvalidSlots, invalidRefs } from './models.js';

export const DB_NAME = 'kasane-wardrobe';
export const DB_VERSION = 1;

export const STORES = ['profiles', 'garments', 'assets', 'capsules', 'outfits', 'wearLogs', 'wishlist', 'styleRules'];
export const PROFILE_SCOPED = STORES.filter((s) => s !== 'profiles');

/** Ordered migrations: index i upgrades from version i to i+1. Never remove entries. */
const MIGRATIONS = [
  // v0 -> v1: initial schema
  (db) => {
    db.createObjectStore('meta', { keyPath: 'key' });
    db.createObjectStore('profiles', { keyPath: 'id' });
    for (const name of PROFILE_SCOPED) {
      const s = db.createObjectStore(name, { keyPath: 'id' });
      s.createIndex('profileId', 'profileId', { unique: false });
    }
  },
  // Future example:
  // (db, tx) => { tx.objectStore('garments').createIndex('category', ['profileId','category']); }
];

export class ProfileMismatch extends Error {
  constructor(msg = 'profile mismatch') { super(msg); this.name = 'ProfileMismatch'; }
}
export class InvalidOutfit extends Error {
  constructor(msg = '穿搭位置與衣物類別不符') { super(msg); this.name = 'InvalidOutfit'; }
}
export class AlreadyPurchased extends Error {
  constructor(garmentId) { super('wishlist item already purchased'); this.name = 'AlreadyPurchased'; this.garmentId = garmentId; }
}
export class DuplicateOutfit extends Error {
  constructor(existing) { super('duplicate outfit'); this.name = 'DuplicateOutfit'; this.existing = existing; }
}

let dbPromise = null;
let dbHandle = null;
const listeners = { versionchange: [] };
export function onDbEvent(type, fn) { (listeners[type] = listeners[type] || []).push(fn); }

export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (!('indexedDB' in globalThis)) { reject(new Error('此瀏覽器不支援 IndexedDB')); return; }
    let req;
    try { req = indexedDB.open(DB_NAME, DB_VERSION); } catch (e) { reject(e); return; }
    req.onupgradeneeded = (ev) => {
      const db = req.result;
      const tx = req.transaction;
      for (let v = ev.oldVersion; v < DB_VERSION; v++) MIGRATIONS[v](db, tx);
    };
    req.onblocked = () => { listeners.versionchange.forEach((f) => f('blocked')); };
    req.onsuccess = () => {
      dbHandle = req.result;
      dbHandle.onversionchange = () => {
        dbHandle.close();
        dbPromise = null; dbHandle = null;
        listeners.versionchange.forEach((f) => f('versionchange'));
      };
      dbHandle.onclose = () => { dbPromise = null; dbHandle = null; };
      resolve(dbHandle);
    };
    req.onerror = () => { dbPromise = null; reject(req.error); };
  });
  return dbPromise;
}

/**
 * Run a transaction. `body(tx, done)` queues requests synchronously (or from request callbacks)
 * and may call `done(value)` to set the resolved result. Resolves on `complete`, rejects on error/abort.
 */
async function run(storeNames, mode, body) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    let result;
    let failure = null;
    let tx;
    try { tx = db.transaction(storeNames, mode, mode === 'readwrite' ? { durability: 'strict' } : undefined); } catch (e) {
      try { tx = db.transaction(storeNames, mode); } catch (e2) { reject(e2); return; }
    }
    const fail = (err) => { if (!failure) failure = err; try { tx.abort(); } catch (_) { /* already finished */ } };
    tx.oncomplete = () => (failure ? reject(failure) : resolve(result));
    tx.onerror = (ev) => { if (!failure) failure = tx.error || (ev.target && ev.target.error) || new Error('transaction error'); };
    tx.onabort = () => reject(failure || tx.error || new Error('transaction aborted'));
    try {
      body(tx, (v) => { result = v; }, fail);
    } catch (e) { fail(e); }
  });
}

const reqP = (r, cb, fail) => { r.onsuccess = () => { try { cb(r.result); } catch (e) { fail(e); } }; };

/* ------------------------------ meta ------------------------------ */
export function getMeta(key) {
  return run(['meta'], 'readonly', (tx, done, fail) => reqP(tx.objectStore('meta').get(key), (r) => done(r ? r.value : undefined), fail));
}
export function setMeta(key, value) {
  return run(['meta'], 'readwrite', (tx) => { tx.objectStore('meta').put({ key, value }); });
}

/* ---------------------------- profiles ---------------------------- */
export function listProfiles() {
  return run(['profiles'], 'readonly', (tx, done, fail) => reqP(tx.objectStore('profiles').getAll(), (r) => done(r.sort((a, b) => a.createdAt.localeCompare(b.createdAt))), fail));
}
export function getProfile(id) {
  return run(['profiles'], 'readonly', (tx, done, fail) => reqP(tx.objectStore('profiles').get(id), (r) => done(r || null), fail));
}

/** Save a profile together with avatar asset changes atomically. */
export function saveProfile(profile, newAssets = [], removeAssetIds = []) {
  if (profile.profileId !== profile.id) return Promise.reject(new ProfileMismatch());
  for (const a of newAssets) if (a.profileId !== profile.id) return Promise.reject(new ProfileMismatch());
  return run(['profiles', 'assets'], 'readwrite', (tx, done, fail) => {
    const assets = tx.objectStore('assets');
    for (const a of newAssets) assets.put(a);
    for (const id of removeAssetIds) {
      reqP(assets.get(id), (rec) => { if (rec && rec.profileId === profile.id) assets.delete(id); }, fail);
    }
    tx.objectStore('profiles').put(profile);
    done(profile);
  });
}

/** Counts & image bytes for a profile (used by the delete confirmation and profile list). */
export function profileStats(profileId) {
  return run(PROFILE_SCOPED, 'readonly', (tx, done, fail) => {
    const out = { garments: 0, assets: 0, assetBytes: 0, capsules: 0, outfits: 0, wearLogs: 0, wishlist: 0, styleRules: 0 };
    let pending = PROFILE_SCOPED.length;
    const fin = () => { if (--pending === 0) done(out); };
    for (const s of PROFILE_SCOPED) {
      const idx = tx.objectStore(s).index('profileId');
      if (s === 'assets') {
        const c = idx.openCursor(IDBKeyRange.only(profileId));
        c.onsuccess = () => {
          const cur = c.result;
          if (cur) { out.assets++; out.assetBytes += cur.value.bytes || 0; cur.continue(); } else fin();
        };
      } else {
        reqP(idx.count(IDBKeyRange.only(profileId)), (n) => { out[s] = n; fin(); }, fail);
      }
    }
  });
}

export function countGarmentsAll() {
  return run(['garments'], 'readonly', (tx, done) => {
    const out = {};
    const c = tx.objectStore('garments').index('profileId').openKeyCursor();
    c.onsuccess = () => {
      const cur = c.result;
      if (cur) { out[cur.key] = (out[cur.key] || 0) + 1; cur.continue(); } else done(out);
    };
  });
}

/** Delete a profile and every record it owns, in one transaction. */
export function deleteProfile(profileId) {
  return run(['profiles', 'meta', ...PROFILE_SCOPED], 'readwrite', (tx, done, fail) => {
    for (const s of PROFILE_SCOPED) {
      const store = tx.objectStore(s);
      reqP(store.index('profileId').getAllKeys(IDBKeyRange.only(profileId)), (keys) => { for (const k of keys) store.delete(k); }, fail);
    }
    tx.objectStore('profiles').delete(profileId);
    const meta = tx.objectStore('meta');
    reqP(meta.get('lastProfileId'), (r) => { if (r && r.value === profileId) meta.delete('lastProfileId'); }, fail);
    done(true);
  });
}

/* ---------------------------- generic ----------------------------- */
export function getAllByProfile(store, profileId) {
  return run([store], 'readonly', (tx, done, fail) => reqP(tx.objectStore(store).index('profileId').getAll(IDBKeyRange.only(profileId)), done, fail));
}
export function getAll(store) {
  return run([store], 'readonly', (tx, done, fail) => reqP(tx.objectStore(store).getAll(), done, fail));
}
/** Read many records by key from several stores in one readonly transaction. */
export function getMany(store, keys) {
  return run([store], 'readonly', (tx, done, fail) => {
    const out = new Map();
    if (!keys.length) { done(out); return; }
    let pending = keys.length;
    for (const k of keys) reqP(tx.objectStore(store).get(k), (r) => { if (r) out.set(k, r); if (--pending === 0) done(out); }, fail);
  });
}

/* ---------------------------- garments ---------------------------- */
export function listGarments(profileId) { return getAllByProfile('garments', profileId); }

export function getGarment(profileId, id) {
  return run(['garments'], 'readonly', (tx, done, fail) => reqP(tx.objectStore('garments').get(id), (r) => {
    if (r && r.profileId !== profileId) throw new ProfileMismatch();
    done(r || null);
  }, fail));
}

/**
 * Inside an open transaction: collect every asset id still referenced by the profile
 * (garment images, avatar, wear-log photos and frozen snapshot thumbnails, outfit try-on images),
 * then delete the candidate assets that are no longer referenced. Requests are queued after any
 * writes already issued in the same transaction, so they observe those writes.
 */
function gcAssets(tx, profileId, candidates, fail, done) {
  const cand = [...new Set(candidates.filter(Boolean))];
  if (!cand.length) { done(0); return; }
  const refs = new Set();
  let pending = 5;
  const fin = () => {
    if (--pending) return;
    const as = tx.objectStore('assets');
    let deleted = 0;
    let left = cand.length;
    for (const id of cand) {
      if (refs.has(id)) { if (--left === 0) done(deleted); continue; }
      reqP(as.get(id), (rec) => {
        if (rec && rec.profileId === profileId) { as.delete(id); deleted++; }
        if (--left === 0) done(deleted);
      }, fail);
    }
  };
  const byP = (store, cb) => reqP(tx.objectStore(store).index('profileId').getAll(IDBKeyRange.only(profileId)), (rows) => { rows.forEach(cb); fin(); }, fail);
  byP('garments', (g) => { refs.add(g.imageAssetId); refs.add(g.thumbAssetId); refs.add(g.originalAssetId); refs.add(g.cutoutAssetId); });
  byP('wearLogs', (w) => {
    refs.add(w.photoAssetId); refs.add(w.photoThumbAssetId);
    for (const it of (w.snapshot && w.snapshot.items) || []) refs.add(it.thumbAssetId);
  });
  byP('outfits', (o) => { refs.add(o.tryOnAssetId); refs.add(o.referenceAssetId); });
  byP('wishlist', (w) => { refs.add(w.imageAssetId); refs.add(w.thumbAssetId); });
  reqP(tx.objectStore('profiles').get(profileId), (p) => { if (p && p.avatar) refs.add(p.avatar.assetId); fin(); }, fail);
}
const GC_STORES = ['garments', 'assets', 'wearLogs', 'outfits', 'profiles', 'wishlist'];

/**
 * Atomically save a garment and its image assets. Replaced assets (removeAssetIds) are deleted
 * only when no garment, wear-log snapshot, photo, avatar or outfit still references them.
 */
export function saveGarment(profileId, garment, newAssets = [], removeAssetIds = [], opts = {}) {
  if (garment.profileId !== profileId) return Promise.reject(new ProfileMismatch());
  const wishId = opts.purchaseWishId || null;
  for (const a of newAssets) if (a.profileId !== profileId) return Promise.reject(new ProfileMismatch());
  return run(GC_STORES, 'readwrite', (tx, done, fail) => {
    const gs = tx.objectStore('garments');
    const as = tx.objectStore('assets');
    reqP(tx.objectStore('profiles').get(profileId), (p) => {
      if (!p) throw new ProfileMismatch('衣櫥不存在');
      reqP(gs.get(garment.id), (existing) => {
        if (existing && existing.profileId !== profileId) throw new ProfileMismatch();
        const write = () => {
        for (const a of newAssets) as.put(a);
        gs.put(garment);
        // Same transaction: outfits that now hold this garment in a slot it no longer fits
        // (category edited) lose only that reference, with a frozen summary + reason.
        const os = tx.objectStore('outfits');
        reqP(gs.index('profileId').getAll(IDBKeyRange.only(profileId)), (all) => {
          const gm = new Map(all.map((x) => [x.id, x]));
          reqP(os.index('profileId').getAll(IDBKeyRange.only(profileId)), (outfits) => {
            const at = new Date().toISOString();
            let adjusted = 0;
            for (const o of outfits) {
              const s2 = o.slots || {};
              if (![s2.outer, s2.top, s2.bottom, s2.onepiece, s2.shoes, ...(s2.accessories || [])].includes(garment.id)) continue;
              const res = stripInvalidSlots(o, gm, 'category-changed', at);
              if (res.removed.length) { adjusted++; os.put(res.outfit); }
            }
            gcAssets(tx, profileId, removeAssetIds, fail, () => done({ garment, outfitsAdjusted: adjusted }));
          }, fail);
        }, fail);
        };
        if (!wishId) { write(); return; }
        // Purchase from the wishlist: the garment write and the wishlist status change are one
        // transaction, so the wish is marked purchased only if the garment is really stored, and a
        // wish that was already purchased can never create a second garment.
        const ws = tx.objectStore('wishlist');
        reqP(ws.get(wishId), (wish) => {
          if (!wish || wish.profileId !== profileId) throw new ProfileMismatch('願望清單項目不存在');
          if (wish.status === 'purchased') throw new AlreadyPurchased(wish.purchasedGarmentId);
          const t = new Date().toISOString();
          ws.put({ ...wish, status: 'purchased', purchasedGarmentId: garment.id, purchasedAt: t, updatedAt: t });
          write();
        }, fail);
      }, fail);
    }, fail);
  });
}

/* ---------------------------- wishlist ---------------------------- */
export function listWishlist(profileId) { return getAllByProfile('wishlist', profileId); }

/** Save a wishlist item with its (optional) image assets; replaced images are GC'd if unreferenced. */
export function saveWishlist(profileId, item, newAssets = [], removeAssetIds = []) {
  if (item.profileId !== profileId) return Promise.reject(new ProfileMismatch());
  for (const a of newAssets) if (a.profileId !== profileId) return Promise.reject(new ProfileMismatch());
  return run(GC_STORES, 'readwrite', (tx, done, fail) => {
    const ws = tx.objectStore('wishlist');
    reqP(tx.objectStore('profiles').get(profileId), (p) => {
      if (!p) throw new ProfileMismatch('衣櫥不存在');
      reqP(ws.get(item.id), (existing) => {
        if (existing && existing.profileId !== profileId) throw new ProfileMismatch();
        for (const a of newAssets) tx.objectStore('assets').put(a);
        ws.put(item);
        gcAssets(tx, profileId, removeAssetIds, fail, () => done(item));
      }, fail);
    }, fail);
  });
}

export function deleteWishlist(profileId, id) {
  return run(GC_STORES, 'readwrite', (tx, done, fail) => {
    const ws = tx.objectStore('wishlist');
    reqP(ws.get(id), (w) => {
      if (!w) { done(false); return; }
      if (w.profileId !== profileId) throw new ProfileMismatch();
      ws.delete(id);
      gcAssets(tx, profileId, [w.imageAssetId, w.thumbAssetId], fail, () => done(true));
    }, fail);
  });
}

/** How many capsules / outfits / wear logs reference a garment (for the delete confirmation). */
export function garmentImpact(profileId, id) {
  return run(['capsules', 'outfits', 'wearLogs'], 'readonly', (tx, done, fail) => {
    const out = { capsules: 0, outfits: 0, wearLogs: 0 };
    let pending = 3;
    const fin = () => { if (--pending === 0) done(out); };
    const byP = (store, cb) => reqP(tx.objectStore(store).index('profileId').getAll(IDBKeyRange.only(profileId)), (rows) => { rows.forEach(cb); fin(); }, fail);
    byP('capsules', (c) => { if (c.garmentIds.includes(id)) out.capsules++; });
    byP('outfits', (o) => { const s = o.slots || {}; if ([s.outer, s.top, s.bottom, s.onepiece, s.shoes, ...(s.accessories || [])].includes(id)) out.outfits++; });
    byP('wearLogs', (w) => { if (((w.snapshot && w.snapshot.items) || []).some((it) => it.garmentId === id)) out.wearLogs++; });
  });
}

/**
 * Delete a garment safely:
 *  • removed from capsules;
 *  • outfits keep existing, the slot is emptied and a frozen summary goes to outfit.removedItems
 *    (shown as "missing item" so the user can replace it);
 *  • wear logs are untouched (they hold their own frozen snapshot);
 *  • image assets are deleted only when nothing references them any more — a thumbnail used by a
 *    wear-log snapshot is kept so history keeps its picture.
 */
export function deleteGarment(profileId, id) {
  return run(['capsules', ...GC_STORES], 'readwrite', (tx, done, fail) => {
    const gs = tx.objectStore('garments');
    const cs = tx.objectStore('capsules');
    const os = tx.objectStore('outfits');
    reqP(gs.get(id), (g) => {
      if (!g) { done({ deleted: false }); return; }
      if (g.profileId !== profileId) throw new ProfileMismatch();
      const t = new Date().toISOString();
      const res = { deleted: true, capsulesTouched: 0, outfitsTouched: 0, assetsDeleted: 0 };
      reqP(cs.index('profileId').getAll(IDBKeyRange.only(profileId)), (caps) => {
        for (const c of caps) {
          if (!c.garmentIds.includes(id)) continue;
          res.capsulesTouched++;
          cs.put({ ...c, garmentIds: c.garmentIds.filter((x) => x !== id), updatedAt: t });
        }
        reqP(os.index('profileId').getAll(IDBKeyRange.only(profileId)), (outfits) => {
          const summary = (role) => ({ role, name: displayName(g), category: g.category, subcategory: g.subcategory || null, primaryColor: g.primaryColor, deletedAt: t });
          for (const o of outfits) {
            const slots = { ...o.slots, accessories: [...(o.slots.accessories || [])] };
            const removed = [];
            for (const k of ['outer', 'top', 'bottom', 'onepiece', 'shoes']) if (slots[k] === id) { slots[k] = null; removed.push(summary(k)); }
            if (slots.accessories.includes(id)) { slots.accessories = slots.accessories.filter((x) => x !== id); removed.push(summary('accessories')); }
            if (!removed.length) continue;
            res.outfitsTouched++;
            const locked = (o.locked || []).filter((x) => x !== `acc:${id}` && !(removed.some((r) => r.role === x)));
            const next = { ...o, slots, locked, removedItems: [...(o.removedItems || []), ...removed].slice(-20), updatedAt: t };
            next.signature = outfitSignature(next);
            os.put(next);
          }
          gs.delete(id);
          gcAssets(tx, profileId, [g.imageAssetId, g.thumbAssetId, g.originalAssetId, g.cutoutAssetId].filter(Boolean), fail, (n) => { res.assetsDeleted = n; done(res); });
        }, fail);
      }, fail);
    }, fail);
  });
}

/* ----------------------------- assets ----------------------------- */
export function getAsset(profileId, id) {
  return run(['assets'], 'readonly', (tx, done, fail) => reqP(tx.objectStore('assets').get(id), (r) => {
    if (r && r.profileId !== profileId) throw new ProfileMismatch();
    done(r || null);
  }, fail));
}

/* ---------------------------- capsules ---------------------------- */
export function listCapsules(profileId) { return getAllByProfile('capsules', profileId); }

/** Save a capsule; garmentIds are filtered to garments that actually belong to the profile. */
export function saveCapsule(profileId, capsule) {
  if (capsule.profileId !== profileId) return Promise.reject(new ProfileMismatch());
  return run(['capsules', 'garments', 'profiles'], 'readwrite', (tx, done, fail) => {
    reqP(tx.objectStore('profiles').get(profileId), (p) => {
      if (!p) throw new ProfileMismatch('衣櫥不存在');
      reqP(tx.objectStore('capsules').get(capsule.id), (existing) => {
        if (existing && existing.profileId !== profileId) throw new ProfileMismatch();
        reqP(tx.objectStore('garments').index('profileId').getAllKeys(IDBKeyRange.only(profileId)), (keys) => {
          const own = new Set(keys);
          const clean = { ...capsule, garmentIds: [...new Set(capsule.garmentIds)].filter((x) => own.has(x)) };
          tx.objectStore('capsules').put(clean);
          done(clean);
        }, fail);
      }, fail);
    }, fail);
  });
}

/** Delete a capsule only — garments are never touched. */
export function deleteCapsule(profileId, id) {
  return run(['capsules'], 'readwrite', (tx, done, fail) => {
    const cs = tx.objectStore('capsules');
    reqP(cs.get(id), (c) => {
      if (!c) { done(false); return; }
      if (c.profileId !== profileId) throw new ProfileMismatch();
      cs.delete(id);
      done(true);
    }, fail);
  });
}

/* ----------------------------- outfits ----------------------------- */
export function listOutfits(profileId) { return getAllByProfile('outfits', profileId); }
export function listWearLogs(profileId) { return getAllByProfile('wearLogs', profileId); }

/**
 * Save an outfit. Every referenced garment must exist and belong to the profile, and no other
 * outfit of the profile may have the same signature (template + sorted garment ids).
 */
export function saveOutfit(profileId, outfit, newAssets = []) {
  if (outfit.profileId !== profileId) return Promise.reject(new ProfileMismatch());
  for (const a of newAssets) if (a.profileId !== profileId) return Promise.reject(new ProfileMismatch());
  const o = { ...outfit, signature: outfitSignature(outfit) };
  return run(newAssets.length ? ['outfits', 'garments', 'profiles', 'assets'] : ['outfits', 'garments', 'profiles'], 'readwrite', (tx, done, fail) => {
    const os = tx.objectStore('outfits');
    reqP(tx.objectStore('profiles').get(profileId), (p) => {
      if (!p) throw new ProfileMismatch('衣櫥不存在');
      reqP(os.get(o.id), (existing) => {
        if (existing && existing.profileId !== profileId) throw new ProfileMismatch();
        reqP(tx.objectStore('garments').index('profileId').getAll(IDBKeyRange.only(profileId)), (garments) => {
          const gm = new Map(garments.map((g) => [g.id, g]));
          const bad = invalidRefs(o, gm);
          if (bad.some((x) => x.reason === 'missing')) throw new ProfileMismatch('穿搭包含不屬於此衣櫥或已刪除的衣物');
          if (bad.length) throw new InvalidOutfit();
          reqP(os.index('profileId').getAll(IDBKeyRange.only(profileId)), (all) => {
            const dup = all.find((x) => x.id !== o.id && (x.signature || outfitSignature(x)) === o.signature);
            if (dup) throw new DuplicateOutfit({ id: dup.id, name: dup.name });
            for (const a of newAssets) tx.objectStore('assets').put(a); // e.g. a saved inspiration reference image
            os.put(o);
            done(o);
          }, fail);
        }, fail);
      }, fail);
    }, fail);
  });
}

/**
 * Non-destructive repair: for every outfit of the profile, remove only references whose garment no
 * longer exists or whose category no longer fits the slot. Outfits, garments, images and wear logs
 * are never deleted; each removed piece is kept as a summary with its reason.
 */
export function repairOutfits(profileId) {
  return run(['outfits', 'garments'], 'readwrite', (tx, done, fail) => {
    reqP(tx.objectStore('garments').index('profileId').getAll(IDBKeyRange.only(profileId)), (garments) => {
      const gm = new Map(garments.map((g) => [g.id, g]));
      const os = tx.objectStore('outfits');
      reqP(os.index('profileId').getAll(IDBKeyRange.only(profileId)), (outfits) => {
        const at = new Date().toISOString();
        let repaired = 0;
        for (const o of outfits) {
          const res = stripInvalidSlots(o, gm, 'category-mismatch', at);
          if (res.removed.length) { repaired++; os.put(res.outfit); }
        }
        done({ repaired });
      }, fail);
    }, fail);
  });
}

/** Delete an outfit. Wear logs that used it are kept (their snapshot stays); only the link is cleared. */
export function deleteOutfit(profileId, id) {
  return run(['outfits', 'wearLogs', 'assets', 'garments', 'profiles'], 'readwrite', (tx, done, fail) => {
    const os = tx.objectStore('outfits');
    const ws = tx.objectStore('wearLogs');
    reqP(os.get(id), (o) => {
      if (!o) { done({ deleted: false, wearLogsKept: 0 }); return; }
      if (o.profileId !== profileId) throw new ProfileMismatch();
      reqP(ws.index('profileId').getAll(IDBKeyRange.only(profileId)), (logs) => {
        let kept = 0;
        const t = new Date().toISOString();
        for (const w of logs) if (w.outfitId === id) { kept++; ws.put({ ...w, outfitId: null, updatedAt: t }); }
        os.delete(id);
        gcAssets(tx, profileId, [o.tryOnAssetId, o.referenceAssetId], fail, () => done({ deleted: true, wearLogsKept: kept }));
      }, fail);
    }, fail);
  });
}

/* ----------------------------- wear logs ----------------------------- */
export function saveWearLog(profileId, log, newAssets = [], removeAssetIds = []) {
  if (log.profileId !== profileId) return Promise.reject(new ProfileMismatch());
  for (const a of newAssets) if (a.profileId !== profileId) return Promise.reject(new ProfileMismatch());
  return run(GC_STORES, 'readwrite', (tx, done, fail) => {
    const ws = tx.objectStore('wearLogs');
    reqP(tx.objectStore('profiles').get(profileId), (p) => {
      if (!p) throw new ProfileMismatch('衣櫥不存在');
      reqP(ws.get(log.id), (existing) => {
        if (existing && existing.profileId !== profileId) throw new ProfileMismatch();
        const write = () => {
          for (const a of newAssets) tx.objectStore('assets').put(a);
          ws.put(log);
          gcAssets(tx, profileId, removeAssetIds, fail, () => done(log));
        };
        if (!log.outfitId) { write(); return; }
        reqP(tx.objectStore('outfits').get(log.outfitId), (o) => {
          if (!o || o.profileId !== profileId) throw new ProfileMismatch('穿搭不屬於此衣櫥');
          write();
        }, fail);
      }, fail);
    }, fail);
  });
}

export function deleteWearLog(profileId, id) {
  return run(GC_STORES, 'readwrite', (tx, done, fail) => {
    const ws = tx.objectStore('wearLogs');
    reqP(ws.get(id), (w) => {
      if (!w) { done(false); return; }
      if (w.profileId !== profileId) throw new ProfileMismatch();
      ws.delete(id);
      const cand = [w.photoAssetId, w.photoThumbAssetId, ...((w.snapshot && w.snapshot.items) || []).map((x) => x.thumbAssetId)];
      gcAssets(tx, profileId, cand, fail, () => done(true));
    }, fail);
  });
}

/* ------------------------- atomic batch ops ------------------------- */
/**
 * Execute a batch in ONE readwrite transaction over all stores.
 * ops: {clearProfile: [profileId...], deletes: [{store,key}], puts: [{store,value}]}
 * Order is guaranteed: clears -> deletes -> puts. Any failure aborts everything.
 */
export function atomicBatch({ clearProfiles = [], deletes = [], puts = [], meta = [] }) {
  return run(['meta', ...STORES], 'readwrite', (tx, done, fail) => {
    const toDelete = [];
    let pending = 0;
    const issueWrites = () => {
      for (const d of toDelete) tx.objectStore(d.store).delete(d.key);
      for (const d of deletes) tx.objectStore(d.store).delete(d.key);
      for (const p of puts) tx.objectStore(p.store).put(p.value);
      for (const m of meta) tx.objectStore('meta').put(m);
      done({ cleared: toDelete.length, written: puts.length });
    };
    for (const pid of clearProfiles) {
      toDelete.push({ store: 'profiles', key: pid });
      for (const s of PROFILE_SCOPED) {
        pending++;
        reqP(tx.objectStore(s).index('profileId').getAllKeys(IDBKeyRange.only(pid)), (keys) => {
          for (const k of keys) toDelete.push({ store: s, key: k });
          if (--pending === 0) issueWrites();
        }, fail);
      }
    }
    if (pending === 0) issueWrites();
  });
}

/* ------------------------- storage helpers ------------------------- */
export async function storageEstimate() {
  try {
    if (navigator.storage && navigator.storage.estimate) return await navigator.storage.estimate();
  } catch (_) { /* unsupported */ }
  return null;
}
export async function requestPersistence() {
  try {
    if (navigator.storage && navigator.storage.persist) {
      if (await navigator.storage.persisted()) return true;
      return await navigator.storage.persist();
    }
  } catch (_) { /* unsupported */ }
  return false;
}
export async function isPersisted() {
  try { return navigator.storage && navigator.storage.persisted ? await navigator.storage.persisted() : false; } catch (_) { return false; }
}
