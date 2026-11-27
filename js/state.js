// KASANE. — application state, profile-scoped data cache and image URL cache
import * as db from './db.js';
import { CATEGORIES, emptySlots, localDateStr, OUTFIT_SLOTS } from './models.js';

const SLOT_CAT = Object.fromEntries(Object.entries(OUTFIT_SLOTS).map(([k, v]) => [k, v.cat]));
import { assetToBlob } from './image.js';

export function defaultDraft() {
  return { templateId: 'top-bottom-shoes', slots: emptySlots(), locked: [], editingId: null, copyOf: null, scope: 'all', dirty: false };
}
/** Everything here is per-profile session state; switching profile replaces it wholesale. */
export function defaultUI() {
  const today = localDateStr();
  return {
    search: '', cat: 'all', capsuleId: 'all', sort: 'new', filters: { colors: [], seasons: [], styles: [], subs: [] },
    styleTab: 'manual', archiveTab: 'saved',
    draft: defaultDraft(),
    archive: { q: '', show: 'all', styles: [], seasons: [], occasions: [] },
    cal: { month: today.slice(0, 7), selected: today },
    // Phase 4
    auto: { scope: 'all', style: '', season: '', occasion: '', include: [], seen: [], shown: 6 },
    anaTab: 'overview',
    ana: { scope: 'all', season: '', occasion: '', focus: '' },
    sim: { wish: [], gaps: [] },
  };
}

export const S = {
  ready: false,
  page: 'home',
  profiles: [],
  counts: {},            // profileId -> garment count
  profile: null,
  garments: [],
  capsules: [],
  outfits: [],
  wearLogs: [],
  wishlist: [],
  ui: defaultUI(),
  gen: 0,                // bumps on every profile switch; async work checks it before applying results
};

/* --------------------------- image URL cache --------------------------- */
const urlCache = new Map(); // assetId -> objectURL (only for the active profile)
export function clearUrlCache() {
  for (const u of urlCache.values()) URL.revokeObjectURL(u);
  urlCache.clear();
}
export function dropUrl(assetId) {
  const u = urlCache.get(assetId);
  if (u) { URL.revokeObjectURL(u); urlCache.delete(assetId); }
}
export function cachedUrl(assetId) { return urlCache.get(assetId) || null; }

/** Resolve object URLs for asset ids that belong to profileId. */
export async function assetUrls(profileId, ids) {
  const need = [...new Set(ids.filter((id) => id && !urlCache.has(id)))];
  const gen = S.gen;
  if (need.length) {
    const recs = await db.getMany('assets', need);
    if (gen !== S.gen) return new Map();
    for (const [id, rec] of recs) {
      if (rec.profileId !== profileId) continue; // never show another profile's images
      urlCache.set(id, URL.createObjectURL(assetToBlob(rec)));
    }
  }
  return new Map(ids.map((id) => [id, urlCache.get(id) || null]));
}

/** Fill <img data-asset> elements inside root. */
export async function hydrateImages(root = document) {
  if (!S.profile) return;
  const imgs = [...root.querySelectorAll('img[data-asset]')].filter((i) => !i.getAttribute('src'));
  if (!imgs.length) return;
  const pid = S.profile.id;
  const gen = S.gen;
  const map = await assetUrls(pid, imgs.map((i) => i.dataset.asset));
  if (gen !== S.gen) return;
  for (const img of imgs) {
    const u = map.get(img.dataset.asset);
    if (u) img.src = u; else img.classList.add('missing');
  }
}

/* --------------------------- derived helpers --------------------------- */
export function hiddenSet() {
  return new Set(S.profile && S.profile.settings ? S.profile.settings.hiddenCategories : []);
}
export function visibleCategories() {
  const h = hiddenSet();
  return CATEGORIES.filter((c) => !h.has(c.key));
}
export function visibleGarments() {
  const h = hiddenSet();
  return S.garments.filter((g) => !h.has(g.category));
}

/* ------------------------------ loaders ------------------------------ */
export async function refreshProfiles() {
  const [profiles, counts] = await Promise.all([db.listProfiles(), db.countGarmentsAll()]);
  S.profiles = profiles;
  S.counts = counts;
  if (S.profile) {
    const p = profiles.find((x) => x.id === S.profile.id);
    if (p) S.profile = p;
  }
}

/** Reload the active profile's garments and capsules (guarded by generation). */
export async function reloadProfileData() {
  if (!S.profile) { S.garments = []; S.capsules = []; S.outfits = []; S.wearLogs = []; S.wishlist = []; return true; }
  const gen = S.gen;
  const pid = S.profile.id;
  const [garments, capsules, outfits, wearLogs, wishlist, counts] = await Promise.all([db.listGarments(pid), db.listCapsules(pid), db.listOutfits(pid), db.listWearLogs(pid), db.listWishlist(pid), db.countGarmentsAll()]);
  if (gen !== S.gen) return false;
  S.garments = garments.filter((g) => g.profileId === pid);
  S.capsules = capsules.filter((c) => c.profileId === pid).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  S.outfits = outfits.filter((o) => o.profileId === pid).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  S.wearLogs = wearLogs.filter((w) => w.profileId === pid).sort((a, b) => (b.date + b.createdAt).localeCompare(a.date + a.createdAt));
  S.wishlist = wishlist.filter((w) => w.profileId === pid).sort((a, b) => (a.status === b.status ? b.createdAt.localeCompare(a.createdAt) : a.status === 'wanted' ? -1 : 1));
  // drop draft references to garments that no longer exist (e.g. deleted from the wardrobe)
  // …and to garments whose category no longer fits the slot (e.g. a top edited into outerwear)
  const gm = new Map(S.garments.map((g) => [g.id, g]));
  const d = S.ui.draft;
  const fits = (k, id) => { const g = gm.get(id); return !!(g && g.category === SLOT_CAT[k]); };
  for (const k of ['outer', 'top', 'bottom', 'onepiece', 'shoes']) if (d.slots[k] && !fits(k, d.slots[k])) { d.slots[k] = null; d.locked = d.locked.filter((x) => x !== k); }
  const keep = d.slots.accessories.filter((x) => fits('accessories', x));
  d.locked = d.locked.filter((x) => !x.startsWith('acc:') || keep.includes(x.slice(4)));
  d.slots.accessories = keep;
  if (d.editingId && !S.outfits.some((o) => o.id === d.editingId)) d.editingId = null;
  if (d.scope !== 'all' && !S.capsules.some((c) => c.id === d.scope)) d.scope = 'all';
  S.counts = counts;
  if (S.ui.capsuleId !== 'all' && !S.capsules.some((c) => c.id === S.ui.capsuleId)) S.ui.capsuleId = 'all';
  if (S.ui.cat !== 'all' && hiddenSet().has(S.ui.cat)) S.ui.cat = 'all';
  // Phase 4 option state: drop references that no longer exist
  const au = S.ui.auto;
  if (au.scope !== 'all' && !S.capsules.some((c) => c.id === au.scope)) au.scope = 'all';
  au.include = au.include.filter((id) => gm.has(id));
  if (S.ui.ana.scope !== 'all' && !S.capsules.some((c) => c.id === S.ui.ana.scope)) S.ui.ana.scope = 'all';
  const wishIds = new Set(S.wishlist.filter((w) => w.status === 'wanted').map((w) => w.id));
  S.ui.sim.wish = S.ui.sim.wish.filter((id) => wishIds.has(id));
  return true;
}

export function garmentMap() { return new Map(S.garments.map((g) => [g.id, g])); }

/* --------------------- cross-module action registries --------------------- */
// Page modules register click actions (data-a), change handlers (data-change), page renderers and
// post-render hooks here, so app.js stays the single event dispatcher without circular imports.
export const registry = { actions: {}, changes: {}, pages: {}, after: {}, fns: {} };

/* ------------------------------ event bus ------------------------------ */
// 'navigate': {page}  → app switches page and renders
// 'data'   : garments/capsules of the active profile changed → re-render
// 'profiles': profile list changed
export const bus = new EventTarget();
export function emit(type, detail) { bus.dispatchEvent(new CustomEvent(type, { detail })); }
