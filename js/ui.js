// Small shared UI helpers: language, icons, popovers, dialogs, toast.
const store = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); return true; } catch { return false; } } };
export { store };

export let lang = store.get('baque.lang') || ((navigator.language || 'de').startsWith('de') ? 'de' : 'en');
export function setLang(l) { lang = l; store.set('baque.lang', l); document.documentElement.lang = l; }
export const L = (de, en) => lang === 'de' ? de : en;
export const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
export const $ = s => document.querySelector(s);
export const isMac = /Mac|iP(hone|ad)/.test(navigator.platform);
export const mod = isMac ? '⌘' : (lang === 'de' ? 'Strg+' : 'Ctrl+');

const I = { check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  play: '<path d="M7 4.500v15l12-7.500z"/>', stop: '<rect x="6" y="6" width="12" height="12" rx="1.500"/>',
  undo: '<path d="M8 5 4 9l4 4M4 9h10a6 6 0 0 1 0 12h-3"/>', redo: '<path d="m16 5 4 4-4 4M20 9H10a6 6 0 0 0 0 12h3"/>',
  metro: '<path d="M8 3h8l4 18H4zM12 15l6-9M6 15h12"/>', loop: '<path d="M17 3l3 3-3 3M4 11V9a3 3 0 0 1 3-3h13M7 21l-3-3 3-3M20 13v2a3 3 0 0 1-3 3H4"/>',
  click: '<path d="M9 4v9M9 13l-2-2c-2-1-3 1-2 2l5 7h6c2 0 3-2 3-4v-4c0-2-3-2-3-1 0-2-3-2-3-1 0-1.500-2-1.500-2-.500"/>', pen: '<path d="M4 20l1-5L16 4l4 4L9 19zM13.500 6.500l4 4"/>',
  select: '<path d="M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M12 9v6M9 12h6"/>', sound: '<path d="M5 4v7M5 15v5M12 4v3M12 11v9M19 4v10M19 18v2M2.500 13h5M9.500 9h5M16.500 16h5"/>',
  share: '<path d="M12 15V3M8 7l4-4 4 4M5 12v8h14v-8"/>', open: '<path d="M12 3v12M8 11l4 4 4-4M5 17v4h14v-4"/>', book: '<path d="M5 4h6v16H5zM11 4h4v16h-4zM15.500 5l3.500-1 3 15.500-4 .800z"/>',
  more: '<path d="M12 5h.01M12 12h.01M12 19h.01" stroke-width="3.500"/>', copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V4H4v12h4"/>',
  cut: '<circle cx="6" cy="18" r="3"/><circle cx="18" cy="18" r="3"/><path d="M8 15.500 17 3M16 15.500 7 3"/>', paste: '<path d="M8 4H5v17h14V4h-3"/><rect x="8" y="2.500" width="8" height="4" rx="1"/><path d="M12 10v7M9 14l3 3 3-3"/>',
  dup: '<rect x="3" y="7" width="8" height="10" rx="1.500"/><path d="M15 9h4M15 15h4M17 7v10" /><rect x="13" y="7" width="8" height="10" rx="1.500" stroke-dasharray="2 3"/>', clear: '<path d="M5 19h14M8 19l-4-5 9-10 7 6-8 9"/>',
  trash: '<path d="M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7"/>', x: '<path d="M5 5l14 14M19 5 5 19"/>', plus: '<path d="M12 4v16M4 12h16"/>', zin: '<circle cx="10" cy="10" r="6"/><path d="M15 15l6 6M10 7.500v5M7.500 10h5"/>', zout: '<circle cx="10" cy="10" r="6"/><path d="M15 15l6 6M7.500 10h5"/>',
  file: '<path d="M6 2h8l5 5v15H6zM14 2v5h5M9 13h6M9 17h6"/>', note: '<path d="M9 18V5l11-2v13"/><circle cx="6.500" cy="18" r="2.500"/><circle cx="17.500" cy="16" r="2.500"/>', sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2"/>',
  help: '<rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M8 14h8"/>', lang: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c-5 5-5 13 0 18M12 3c5 5 5 13 0 18"/>', left: '<path d="M10 5l-6 7 6 7M4 12h16"/>', right: '<path d="M14 5l6 7-6 7M20 12H4"/>',
  list: '<path d="M9 6h12M9 12h12M9 18h12M3.500 6h.01M3.500 12h.01M3.500 18h.01"/>', next: '<path d="M4 12h15M13 6l6 6-6 6"/>', pause: '<path d="M8 5v14M16 5v14"/>', fill: '<path d="M4 18l5-9 4 6 3-9 4 12"/>', up: '<path d="M12 20V5M6 11l6-6 6 6"/>', down: '<path d="M12 4v15M6 13l6 6 6-6"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-5 3.500-7 8-7s8 2 8 7"/>', image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="1.500"/><path d="M4 18l5-4 3 2 4-5 5 6"/>', print: '<path d="M7 9V3h10v6M7 17H3V9h18v8h-4M7 14h10v7H7z"/>', count: '<path d="M3 8l2-1.500V17M9 8.500c0-3 4-2.500 4 0 0 2-4 5.500-4 8.500h4M17 7.500c4-2.500 5 3 1.500 4 4 .5 3 7-2 5"/>',
  save: '<path d="M4 4h13l3 3v13H4zM8 4v5h7V4M8 20v-6h8v6"/>', poly: '<path d="M4 9V6h16v3M12 3v3"/><circle cx="5" cy="15" r="2"/><circle cx="12" cy="15" r="2"/><circle cx="19" cy="15" r="2"/>',
};
export const icon = n => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${I[n]}</svg>`;

// Stroke symbols: same visual language as Banana Drum.
const S = {
  X: '<path d="M4 4l16 16M20 4 4 20"/>', x: '<path d="M8.500 8.500l7 7M15.500 8.500l-7 7"/>', o: '<circle cx="12" cy="12" r="8"/>', dot: '<circle cx="12" cy="12" r="7.500" fill="currentColor"/>',
  up: '<path d="M12 20V4M5.500 10.500 12 4l6.500 6.500"/>', dn: '<path d="M12 4v16M5.500 13.500 12 20l6.500-6.500"/>', up1: '<path d="M5 15.500l7-7 7 7"/>', dn1: '<path d="M5 8.500l7 7 7-7"/>',
  up2: '<path d="M12 21V8M5.500 13.500 12 7l6.500 6.500M5 3h14"/>', dn2: '<path d="M12 3v13M5.500 10.500 12 17l6.500-6.500M5 21h14"/>',
  buzz: '<path d="M3 18l7-12M8.500 18l7-12M14 18l7-12"/>', rise: '<path d="M12 5v6M4.500 8l3.500 4.500M19.500 8 16 12.500M3 18h5M21 18h-5"/>', rays: '<path d="M12 3v5M12 16v5M3 12h5M16 12h5M5.500 5.500 9 9M15 15l3.500 3.500M18.500 5.500 15 9M9 15l-3.500 3.500"/>',
  rim: '<path d="M19 6A14 14 0 0 1 6 19" stroke-width="4"/>',
};
export const sym = n => `<svg viewBox="0 0 24 24" aria-hidden="true">${S[n]}</svg>`;

let toastTimer;
export function toast(msg) { const t = $('#toast'); t.textContent = msg; try { if (t.matches(':popover-open')) t.hidePopover(); t.showPopover(); t.offsetWidth; } catch { /* old browser: shown below dialogs */ } t.classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), 2600); }

// ---- popover ----
let popEl = null, popFrom = null;
export function closePop() { if (!popEl) return false; popEl.remove(); popEl = null; if (popFrom?.isConnected && document.activeElement === document.body) popFrom.focus?.(); return true; }
export function pop(anchor, html, wire) {
  const same = popEl && popFrom === anchor && anchor instanceof Element;
  closePop();
  if (same) return;
  popFrom = anchor;
  popEl = document.createElement('div');
  popEl.id = 'pop'; popEl.innerHTML = html;
  document.body.append(popEl);
  const r = anchor instanceof Element ? anchor.getBoundingClientRect() : { left: anchor.x, right: anchor.x, top: anchor.y, bottom: anchor.y };
  const w = popEl.offsetWidth, h = popEl.offsetHeight;
  let y = r.bottom + 6;
  if (y + h > innerHeight - 8) y = r.top - h - 6 >= 8 ? r.top - h - 6 : Math.max(8, innerHeight - h - 8);
  popEl.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + 'px';
  popEl.style.top = y + 'px';
  wire?.(popEl);
  return popEl;
}
addEventListener('pointerdown', e => { if (popEl && !popEl.contains(e.target) && !(popFrom instanceof Element && popFrom.contains(e.target))) closePop(); }, true);

// items: [icon, label, fn, {key, bad, off}] or null for a divider
export function menu(anchor, items, title) {
  items = items.filter(i => i !== false);
  pop(anchor, (title ? `<h3>${esc(title)}</h3>` : '') + items.map((it, i) => it ? `<button class="mi ${it[3]?.bad ? 'bad' : ''}" data-i="${i}" ${it[3]?.off ? 'disabled' : ''}>${icon(it[0])}<span>${esc(it[1])}</span>${it[3]?.key ? `<kbd>${esc(it[3].key)}</kbd>` : ''}</button>` : '<hr>').join(''), el => {
    el.onclick = e => { const b = e.target.closest('.mi'); if (!b) return; const it = items[b.dataset.i]; closePop(); it[2](); };
    el.onkeydown = e => { if (!/^Arrow(Up|Down)$/.test(e.key)) return; const all = [...el.querySelectorAll('.mi:enabled')], k = all.indexOf(document.activeElement); all[(k + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length].focus(); e.preventDefault(); e.stopPropagation(); };
    if (!matchMedia('(pointer: coarse)').matches) el.querySelector('.mi:enabled')?.focus({ focusVisible: false });
  });
}

// ---- dialog ----
export function dialog(html, wire) {
  closePop(); closeDialog();
  const d = document.createElement('dialog');
  d.innerHTML = `<button class="x" aria-label="${L('Schließen', 'Close')}">${icon('x')}</button>${html}`;
  document.body.append(d);
  d.querySelector('.x').onclick = closeDialog;
  d.addEventListener('close', () => d.remove());
  d.addEventListener('pointerdown', e => { if (e.target === d) { const r = d.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) closeDialog(); } });
  d.showModal();
  wire?.(d);
  return d;
}
export function closeDialog() { document.querySelectorAll('dialog').forEach(d => { d.close(); d.remove(); }); }

// The pressed button itself says that it worked.
export function copied(btn, ok) {
  if (!btn?.isConnected) return;
  btn.dataset.was ??= btn.innerHTML; btn.style.minWidth = `${btn.offsetWidth}px`;
  btn.innerHTML = `${icon(ok ? 'check' : 'x')}${ok ? L('Kopiert', 'Copied') : L('Nicht kopiert', 'Not copied')}`;
  btn.classList.toggle('okay', ok);
  clearTimeout(btn.timer); btn.timer = setTimeout(() => { btn.innerHTML = btn.dataset.was; btn.classList.remove('okay'); }, 2200);
}
export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* try the old way */ }
  const t = document.createElement('textarea');
  t.value = text; (document.querySelector('dialog') || document.body).append(t); t.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { /* blocked */ }
  t.remove();
  return ok;
}
// Puts text on the system clipboard inside a key press, without a permission prompt.
export function copyNow(text) {
  const h = e => { e.clipboardData.setData('text/plain', text); e.preventDefault(); e.stopImmediatePropagation(); };
  document.addEventListener('copy', h, true);
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { /* blocked */ }
  document.removeEventListener('copy', h, true);
  if (!ok) navigator.clipboard?.writeText(text).catch(() => {});
}
