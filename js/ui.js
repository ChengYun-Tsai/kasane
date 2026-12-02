// KASANE. — shared UI: line icons, dialog stack, template helpers (v0.4 design system)
import { esc } from './util.js';

// 24px line icons. The five page icons are copied verbatim from the v0.4 master.
const P = {
  home: '<path d="M3 10 12 3l9 7v10h-6v-6H9v6H3z"/>',
  wardrobe: '<path d="m8 4 4 2 4-2 5 4-3 5-2-1v9H8v-9l-2 1-3-5z"/>',
  styling: '<path d="m12 3 9 5-9 5-9-5zM3 12l9 5 9-5M3 16l9 5 9-5"/>',
  analysis: '<path d="M4 20V4m0 16h17M8 16v-5m5 5V7m5 9V3"/>',
  archive: '<path d="M4 4h7a3 3 0 0 1 3 3v14a4 4 0 0 0-4-3H4zM14 7a3 3 0 0 1 3-3h3v14h-3a3 3 0 0 0-3 3"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  camera: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
  image: '<rect x="3.5" y="4.5" width="17" height="15" rx="1.5"/><path d="m4 17 5-5 4 4 3-3 4 4"/><circle cx="15.5" cy="9" r="1.5"/>',
  upload: '<path d="M12 16V4m0 0-4 4m4-4 4 4M4 15v5h16v-5"/>',
  download: '<path d="M12 4v12m0 0-4-4m4 4 4-4M4 15v5h16v-5"/>',
  screenshot: '<rect x="7" y="2.5" width="10" height="19" rx="2"/><path d="M10 5.5h4M9.5 9h5v6h-5z"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  rotl: '<path d="M4 5v5h5"/><path d="M5 10a8 8 0 1 1 2 6"/>',
  rotr: '<path d="M20 5v5h-5"/><path d="M19 10a8 8 0 1 0-2 6"/>',
  crop: '<path d="M7 3v14h14M3 7h14v14"/>',
  dropper: '<path d="M16.5 3.5l4 4-2.2 2.2-4-4zM14.3 5.7L5 15v4h4l9.3-9.3M5 19l-2 2"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16zM13 7l4 4"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4"/>',
  filter: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
  check: '<path d="m5 12 4.5 4.5L19 7"/>',
  capsule: '<rect x="4" y="6" width="16" height="13" rx="1.5"/><path d="M9 6V4h6v2M4 11h16"/>',
  user: '<circle cx="12" cy="8" r="3.5"/><path d="M5 20a7 7 0 0 1 14 0"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>',
  eyeoff: '<path d="M4 4l16 16M10 6a9.6 9.6 0 0 1 2-.5c6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-3 3.6M6.4 7.6A17 17 0 0 0 2.5 12S6 18.5 12 18.5a9 9 0 0 0 4-.9"/>',
  alert: '<path d="M12 4 2.8 19.5h18.4zM12 10v4.5M12 17v.2"/>',
  sparkle: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6"/>',
  lock: '<rect x="5" y="10.5" width="14" height="10" rx="1.5"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/>',
  unlock: '<rect x="5" y="10.5" width="14" height="10" rx="1.5"/><path d="M8 10.5V7.5a4 4 0 0 1 7.6-1.7"/>',
  chevl: '<path d="m14.5 6-6 6 6 6"/>',
  chevr: '<path d="m9.5 6 6 6-6 6"/>',
  heart: '<path d="M12 19.5s-7.5-4.4-7.5-10A4.2 4.2 0 0 1 12 7a4.2 4.2 0 0 1 7.5 2.5c0 5.6-7.5 10-7.5 10z"/>',
  heartfill: '<path fill="currentColor" d="M12 19.5s-7.5-4.4-7.5-10A4.2 4.2 0 0 1 12 7a4.2 4.2 0 0 1 7.5 2.5c0 5.6-7.5 10-7.5 10z"/>',
  calendar: '<rect x="4" y="5.5" width="16" height="14.5" rx="1.5"/><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4"/>',
  copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="1.5"/><path d="M15.5 8.5V5.5a1 1 0 0 0-1-1h-9a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h3"/>',
  swap: '<path d="M5 8h13m0 0-3.5-3.5M18 8l-3.5 3.5M19 16H6m0 0 3.5-3.5M6 16l3.5 3.5"/>',
};
export function icon(name, cls = '') {
  return `<svg class="ico ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name] || ''}</svg>`;
}

/* --------------------------- page templates --------------------------- */
// Page header exactly as v0.4: [icon] | English subtitle (no period), then Chinese sub line.
export function intro(key, en, zh, sub, action = '') {
  return `<div class="intro"><div class="intro-copy"><div class="page-heading"><h1 aria-label="${esc(zh)}"><span class="page-icon" aria-hidden="true">${icon(key)}</span></h1><span class="page-en" lang="en">${esc(en)}</span></div><p class="sub">${sub}</p></div>${action}</div>`;
}
export function section(en, zh, action = '') {
  return `<div class="sectionhead"><div><span class="eyebrow">${esc(en)}</span><h2>${esc(zh)}</h2></div>${action}</div>`;
}
export function stats(vals) {
  return `<div class="stats">${vals.map(([n, v, u, note]) => `<div class="stat"><div class="muted">${esc(n)}</div><div class="num">${esc(v)} <small>${esc(u)}</small></div>${note ? `<div class="stat-note">${esc(note)}</div>` : ''}</div>`).join('')}</div>`;
}
export function note(t) { return `<p class="note">${t}</p>`; }
export function pending(phase, title, text) {
  return `<div class="panel pending"><div class="pending-mark" aria-hidden="true">${icon('lock')}</div><div><span class="eyebrow">${esc(phase)}</span><h3>${esc(title)}</h3><p class="muted">${text}</p></div></div>`;
}
export function colorDot(hex, multi = false) {
  if (multi) return '<i class="dot dot-multi" aria-hidden="true"></i>';
  return `<i class="dot" style="background:${/^#[0-9a-f]{6}$/i.test(hex) ? hex : '#ccc'}" aria-hidden="true"></i>`;
}
export function avatarHtml(p, url, cls = '') {
  if (!p) return `<span class="avatar ${cls}">${icon('user')}</span>`;
  const a = p.avatar || {};
  if (a.type === 'image' && url) return `<span class="avatar img ${cls}"><img src="${esc(url)}" alt=""></span>`;
  const tone = /^#[0-9a-f]{6}$/i.test(a.tone) ? a.tone : '#DFE1D5';
  return `<span class="avatar ${cls}" style="background:${tone}">${esc(a.text || '?')}</span>`;
}

/* ----------------------------- dialogs ----------------------------- */
const stack = [];

/**
 * Open a modal dialog. Returns a handle {el, body, close(force), setBusy(bool)}.
 * onRequestClose may return false (or a Promise<false>) to keep it open (unsaved changes).
 */
export function openDialog({ title, body = '', size = 'md', cls = '', onMount, onRequestClose, onClosed, actions = {}, footer = '' }) {
  const d = document.createElement('dialog');
  d.className = `kdlg kdlg-${size} ${cls}`;
  d.setAttribute('aria-label', title);
  d.innerHTML = `<div class="kdlg-head"><h2>${esc(title)}</h2><button type="button" class="icon-btn" data-act="__close" aria-label="關閉">${icon('close')}</button></div><div class="kdlg-body">${body}</div>${footer ? `<div class="kdlg-foot">${footer}</div>` : ''}`;
  document.body.appendChild(d);
  let closed = false;
  let busy = false;
  const handle = {
    el: d,
    get body() { return d.querySelector('.kdlg-body'); },
    get open() { return !closed; },
    async close(force = false) {
      if (closed) return;
      if (!force) {
        if (busy) return;
        if (onRequestClose) { const ok = await onRequestClose(); if (ok === false) return; }
      }
      closed = true;
      const i = stack.indexOf(handle);
      if (i >= 0) stack.splice(i, 1);
      try { d.close(); } catch (_) { /* noop */ }
      d.remove();
      if (onClosed) onClosed();
    },
    setBusy(v) { busy = v; d.classList.toggle('busy', v); },
  };
  d.addEventListener('cancel', (e) => { e.preventDefault(); handle.close(); });
  d.addEventListener('click', (e) => {
    if (e.target === d) { // backdrop click (outside the dialog box)
      const r = d.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) handle.close();
      return;
    }
    const t = e.target.closest('[data-act]');
    if (!t || !d.contains(t)) return;
    const act = t.dataset.act;
    if (act === '__close') { e.preventDefault(); handle.close(); return; }
    if (actions[act]) { e.preventDefault(); actions[act](t, e, handle); }
  });
  stack.push(handle);
  d.showModal();
  if (onMount) onMount(handle);
  return handle;
}

export function closeAllDialogs() {
  for (const h of [...stack].reverse()) h.close(true);
}
export function topDialog() { return stack[stack.length - 1] || null; }

export function confirmDialog({ title, message, confirmLabel = '確定', cancelLabel = '取消', danger = false }) {
  return new Promise((resolve) => {
    let answered = false;
    const h = openDialog({
      title, size: 'sm', cls: 'kdlg-confirm',
      body: `<div class="confirm-msg">${message}</div>`,
      footer: `<button type="button" data-act="no">${esc(cancelLabel)}</button><button type="button" class="${danger ? 'danger' : 'primary'}" data-act="yes">${esc(confirmLabel)}</button>`,
      actions: {
        yes: () => { answered = true; resolve(true); h.close(true); },
        no: () => { answered = true; resolve(false); h.close(true); },
      },
      onClosed: () => { if (!answered) resolve(false); },
    });
  });
}

export function chipsHtml(items, selected, act, { multi = false, name = '' } = {}) {
  const sel = multi ? new Set(selected) : null;
  return `<div class="chips" role="group"${name ? ` aria-label="${esc(name)}"` : ''}>${items.map(([v, label]) => {
    const on = multi ? sel.has(v) : v === selected;
    return `<button type="button" class="${on ? 'active' : ''}" aria-pressed="${on}" data-act="${act}" data-v="${esc(v)}">${esc(label)}</button>`;
  }).join('')}</div>`;
}
