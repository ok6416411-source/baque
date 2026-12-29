import { INSTRUMENTS, byId, COLORS } from './instruments.js';
import * as M from './model.js';
import { findBeats, ownQuery, planQuery, bananaLink, extTracks } from './codec.js';
import { Player, loadSamples, render as renderAudio, cells } from './audio.js';
import { toWav, toMp3, toMidi, save, embedded } from './export.js';
import { PRESETS } from './presets.js';
import * as P from './plan.js';
import { drawSheets, drawPlan, toPdf, toJpg, printSheets } from './sheet.js';
import { createLibrary } from './library.js';
import { hasLogin, account, signIn, signOut } from './account.js';
import { createSlide } from './slide.js';
import { L, lang, setLang, $, esc, icon, sym, toast, pop, closePop, menu, dialog, closeDialog, copyText, copied, copyNow, store, mod } from './ui.js';

const BASE = new URL('.', document.baseURI);
const nameOf = t => byId[t.inst][lang];
const iconUrl = i => `img/instruments/${byId[i].icon}.svg`;

// ---- state ----

let song = M.newSong();        // the piece on screen: always plan.items[plan.at].song
let plan = P.newPlan(song);    // the whole set list, usually just this one piece
let lid = null;                // its entry in "My beats"
const many = () => plan.items.length > 1;
const here = () => { plan.items[plan.at].song = song; return plan; };
let undoStack = [], redoStack = [], lastKey = '', lastKeyAt = 0;
let sel = null;          // { a, b, t0, t1 } rows a..b, time range in steps
let anchor = null;       // where the selection started: { r, t, d }
let cursor = null;       // { r, t } keyboard cursor / last touched cell
let mouse = [0, 0];      // where the mouse is
let hover = null;        // cell under the mouse
let clip = null, clipFrom = '', clipText = '';
let tool = 'click', pickMode = false, deleteMode = false, pasteArmed = false, polyOpen = '';
let brushRow = 0;
const brush = {};        // instrument → stroke for the pen
// Sound and view settings belong to the beat (song.set) and are saved with it. Only the loop is momentary.
const opt = { loop: null, get click() { return song.set.click; }, get countIn() { return song.set.countIn; }, get speed() { return song.set.speed; }, get trainer() { return song.set.trainer; }, get volume() { return song.set.volume / 100; } };
const setting = (k, v) => { song.set[k] = v; autosave(); };
const player = new Player({ song: () => song, items: () => here().items, at: () => plan.at, get loop() { return opt.loop; } });
const lib = createLibrary(changed => {
  drawNav();
  if (document.querySelector('dialog[open] [data-lib]')) libDialog();
  const x = lid && lib.get(lid);
  if (!lid || !changed.includes(lid)) return;
  if (!x) { lid = null; return; }  // deleted on another device: what is on screen stays
  const f = findBeats(x.q)[0], at = plan.at;
  if (!f?.song || x.q === currentQuery()) return;
  pushUndo(snapAll()); player.stop();
  setPlan(f.plan || P.newPlan(f.song), lid, at);
  toast(L('Neuerer Stand von einem anderen Gerät geladen', 'Loaded a newer version from another device'));
});

// ---- editing and history ----

const snap = () => JSON.stringify(song);
const snapAll = () => JSON.stringify({ plan: here(), lid });
// Undo steps hold either one piece or, after changes to the set list, all of it.
function restore(json) {
  const v = JSON.parse(json);
  if (v.plan) { if (player.playing) player.stop(); return setPlan(v.plan, v.lid, v.plan.at, false); }
  const at = here().items.findIndex(i => i.song.key === v.key);
  if (at >= 0 && at !== plan.at) go(at);
  const keep = new Map(song.tracks.map(t => [t.id, t])), { set } = song;
  song = v; song.set = set;  // settings are not edits
  for (const t of song.tracks) { const k = keep.get(t.id); if (k) { t.mute = k.mute; t.solo = k.solo; } }
  here();
}
// What has to be kept to take back the undoing of `json`.
function counter(json) {
  const v = JSON.parse(json);
  if (v.plan) return snapAll();
  return JSON.stringify(here().items.find(i => i.song.key === v.key)?.song || song);
}
let gesture = null;
function pushUndo(before, key) {
  const now = Date.now(), merge = key && key === lastKey && now - lastKeyAt < 900;
  lastKey = key || ''; lastKeyAt = now;
  if (!merge) { undoStack.push(before); if (undoStack.length > 300) undoStack.shift(); }
  redoStack = [];
}
// Every change goes through here. `key` merges rapid changes such as slider moves into one undo step.
function edit(fn, key) {
  const before = gesture ? null : snap();
  const res = fn(song);
  if (!gesture) { if (before === snap()) return res; pushUndo(before, key); }
  changed();
  return res;
}
const beginGesture = () => { gesture = snap(); };
function endGesture() { const b = gesture; gesture = null; if (b && b !== snap()) { pushUndo(b); changed(); } }
function changed() { clampState(); player.sync(); draw(); autosave(); }
function clampState() {
  const n = M.totalSteps(song);
  if (sel && (sel.b >= song.tracks.length || sel.t0 >= n)) sel = null;
  if (sel) sel.t1 = Math.min(sel.t1, n);
  if (cursor && (cursor.r >= song.tracks.length || cursor.t >= n)) cursor = null;
  if (opt.loop) { opt.loop = [opt.loop[0], Math.min(opt.loop[1], song.length)]; if (opt.loop[0] >= opt.loop[1]) opt.loop = null; }
  brushRow = Math.max(0, Math.min(brushRow, song.tracks.length - 1));
  if (deleteMode && !song.tracks.some(t => t.polys.length)) deleteMode = false;
}
function undo() { if (!undoStack.length) return; redoStack.push(counter(undoStack.at(-1))); restore(undoStack.pop()); lastKey = ''; changed(); }
function redo() { if (!redoStack.length) return; undoStack.push(counter(redoStack.at(-1))); restore(redoStack.pop()); lastKey = ''; changed(); }

let saveTimer;
function autosave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 250);
}
const currentQuery = () => { const p = here(), i = p.items[0]; return many() || p.title || i.reps > 1 ? planQuery(p) : ownQuery(song); };
function saveNow() {
  const q = currentQuery(), cur = `${q} #${lid || ''}#${plan.at}`;
  if (lid) { if (lib.get(lid)) lib.save(q, lid); else lid = null; }  // a saved beat stays up to date by itself
  store.set('baque.current', cur);
  try { sessionStorage.setItem('baque.current', cur); } catch { /* storage blocked */ }
}
addEventListener('pagehide', saveNow);

const openSong = (s, id) => openPlan(P.newPlan(s), id);
function openPlan(p, id = null) {
  if (player.playing) player.stop();
  clearTimeout(saveTimer); saveNow();
  pushUndo(snapAll());
  setPlan(p, id);
}
function setPlan(p, id = null, at = 0, redraw = true) {
  plan = p; lid = id; plan.at = Math.min(at, p.items.length - 1);
  for (const i of plan.items) i.song.key ||= M.newId();
  show();
  if (redraw) { changed(); grid.scrollTo(0, 0); }
}
// Puts the current piece on screen.
function show() { song = plan.items[plan.at].song; sel = null; anchor = null; cursor = null; opt.loop = null; pickMode = false; deleteMode = false; polyOpen = ''; brushRow = 0; closePop(); }
function go(at) {
  if (at === plan.at || !plan.items[at]) return;
  here(); slide.clear(); plan.at = at; show();
  grid.scrollTo(0, 0); clampState(); if (!player.playing) player.sync(); draw(); autosave();
}
// Pressing a piece while something plays carries on playing there.
function visit(at) {
  const was = player.playing, whole = player.show;
  if (was) player.stop();
  go(at);
  if (was) togglePlay(undefined, whole);
}

// ---- set list ----

// Every change to the order, the repeats or the transitions goes through here.
function editPlan(fn, keepPlaying) {
  if (player.playing && !keepPlaying) player.stop();
  const before = snapAll();
  fn(here());
  plan.at = Math.max(0, Math.min(plan.at, plan.items.length - 1));
  const other = song !== plan.items[plan.at].song;
  song = plan.items[plan.at].song;
  if (snapAll() === before) return;
  pushUndo(before);
  if (other) { show(); grid.scrollTo(0, 0); }
  changed();
}
const nameAt = i => plan.items[i].song.title || (plan.items[i].trans ? L('Übergang', 'Transition') : L('Beat ohne Titel', 'Untitled beat'));
const numberOf = i => plan.items.slice(0, i + 1).filter(x => !x.trans).length;
const secsText = s => L(`${s < 10 ? String(Math.round(s * 10) / 10).replace('.', ',') : Math.round(s)} s`, `${s < 10 ? Math.round(s * 10) / 10 : Math.round(s)} s`);
const gapText = g => g.k === 'count' ? L('einzählen', 'count-in') : g.k === 'pause' ? L(`${g.s} s Pause`, `${g.s} s pause`) : L('direkt', 'straight on');
const gapIcon = g => ({ count: 'count', pause: 'pause', direct: 'next' })[g.k];
function addPieces(list) {  // behind everything, the first new one comes on screen
  if (plan.items.length + list.length > P.MAX_ITEMS) return toast(L(`Mehr als ${P.MAX_ITEMS} Stücke gehen nicht`, `No more than ${P.MAX_ITEMS} pieces`));
  editPlan(p => {
    const at = p.items.length;
    p.items.at(-1).gap = { k: 'count', s: 2 };
    p.items.push(...list.map(x => ({ ...x, song: P.copySong(x.song) })));
    p.at = at;
  });
  $('#plan .pc[aria-current=true]')?.scrollIntoView({ inline: 'center', block: 'nearest' });
}
function addPieceMenu(el) {
  menu(el, [
    ['plus', L('Neues leeres Stück', 'New empty piece'), () => addPieces([P.item(P.blankLike(song, 2))])],
    ['book', L('Aus „Meine Beats“ oder fertigen Grooves', 'From My beats or ready-made grooves'), () => libDialog(true)],
    ['open', L('Per Link', 'From a link'), () => importDialog('', true)],
    ['dup', L('Dieses Stück noch einmal', 'This piece once more'), () => addPieces([P.item(song, { reps: plan.items[plan.at].reps })])],
  ], L('Nächstes Stück', 'Next piece'));
}
// The transition behind piece i, which may be a small piece of its own at i + 1.
function setGap(i, k, v) {
  editPlan(p => {
    const x = p.items[i];
    if (p.items[i + 1]?.trans) { p.items.splice(i + 1, 1); if (p.at > i) p.at--; }
    if (k === 'virada' || k === 'own') {
      const s = k === 'own' ? P.blankLike(x.song, 1) : P.virada(x.song, v);
      if (k === 'own') s.title = L('Eigener Übergang', 'My transition'); else s.title = `Virada: ${P.VIRADAS[v][lang]}`;
      x.gap = { k: 'direct', s: 2 };
      p.items.splice(i + 1, 0, P.item(s, { trans: true })); p.at = i + 1;
    } else x.gap = { k, s: v || 2 };
  });
  if (k === 'own') toast(L('Baue hier deinen Übergang. Danach geht es direkt weiter.', 'Build your transition here. The next piece follows straight on.'));
}
function gapMenu(el, i) {
  const trans = plan.items[i + 1]?.trans, g = plan.items[i].gap, next = nameAt(i + (trans ? 2 : 1)), on = k => !trans && g.k === k;
  const b = (k, ic, t, sub, v = '') => `<button class="mi" data-g="${k}" data-v="${v}" aria-pressed="${on(k)}">${icon(ic)}<span>${t}${sub ? `<small>${sub}</small>` : ''}</span></button>`;
  pop(el, `<h3>${L('Übergang zu', 'Transition to')} ${esc(next)}</h3>
    ${b('direct', 'next', L('Direkt weiter', 'Straight on'), L('Ohne Pause', 'No gap'))}${b('count', 'count', L('Einzählen', 'Count-in'), L('Ein Takt im neuen Tempo', 'One bar in the new tempo'))}
    <div class="mi" aria-pressed="${on('pause')}">${icon('pause')}<span>${L('Pause', 'Pause')}</span><input id="gsec" type="number" min="1" max="600" value="${g.s}" aria-label="${L('Sekunden Pause', 'Seconds of pause')}"> s <button class="tb line" data-g="pause">OK</button></div>
    <hr><h3>${L('Virada, ein Takt', 'Virada, one bar')}</h3>${Object.entries(P.VIRADAS).map(([k, v]) => b('virada', 'fill', v[lang], '', k)).join('')}
    <hr>${b('own', 'pen', L('Eigener Übergang', 'My own transition'), L('Leerer Takt zum Selberbauen', 'An empty bar to fill in'))}`, p => {
    const sec = p.querySelector('#gsec'), pause = () => { closePop(); setGap(i, 'pause', Math.max(1, Math.min(600, Math.round(+sec.value) || 2))); };
    sec.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); pause(); } };
    p.onclick = e => { const x = e.target.closest('[data-g]'); if (!x) return; if (x.dataset.g === 'pause') return pause(); closePop(); setGap(i, x.dataset.g, x.dataset.v); };
  });
}
const setReps = (i, n) => editPlan(p => { p.items[i].reps = Math.max(1, Math.min(P.MAX_REPS, n)); }, true);
// A piece moves together with the transition behind it.
function movePiece(i, d) {
  editPlan(p => {
    const now = p.items[p.at], blocks = [];
    for (const x of p.items) if (x.trans && blocks.length) blocks.at(-1).push(x); else blocks.push([x]);
    const b = blocks.findIndex(x => x.includes(p.items[i])), to = b + d;
    if (to < 0 || to >= blocks.length) return;
    [blocks[b], blocks[to]] = [blocks[to], blocks[b]];
    const last = blocks.at(-1); if (last.length > 1) blocks.at(-2).push(...last.splice(1));  // nothing follows the last piece
    p.items = blocks.flat(); p.at = p.items.indexOf(now);
  });
}
function removePiece(i) {
  if (!many()) return;
  const name = nameAt(i);
  editPlan(p => {
    const n = p.items[i + 1]?.trans ? 2 : 1;
    p.items.splice(i, n);
    if (p.at > i) p.at -= Math.min(n, p.at - i);
    while (p.items[0]?.trans) p.items.shift();
    while (p.items.length > 1 && p.items.at(-1).trans) p.items.pop();
  });
  toast(L(`„${name}“ entfernt. Rückgängig holt es zurück.`, `Removed “${name}”. Undo brings it back.`));
}
function pieceMenu(el, i) {
  const x = plan.items[i], solo = !many();
  pop(el, `<h3>${esc(nameAt(i))}</h3><div class="mi">${icon('loop')}<span>${L('Wie oft', 'Times')}</span><div class="num push"><button data-r="-1" aria-label="${L('Weniger', 'Fewer')}">−</button><output id="reps">${x.reps}</output><button data-r="1" aria-label="${L('Mehr', 'More')}">+</button></div></div>
    ${solo ? '' : x.trans ? `<button class="mi" data-m="gap">${icon('next')}<span>${L('Anderen Übergang wählen', 'Choose another transition')}</span></button>` : `<button class="mi" data-m="-1" ${numberOf(i) === 1 ? 'disabled' : ''}>${icon('up')}<span>${L('Früher spielen', 'Play earlier')}</span></button><button class="mi" data-m="1" ${numberOf(i) === numberOf(plan.items.length - 1) ? 'disabled' : ''}>${icon('down')}<span>${L('Später spielen', 'Play later')}</span></button>`}
    ${solo ? '' : `<button class="mi" data-m="keep">${icon('save')}<span>${L('Einzeln in „Meine Beats“ speichern', 'Save on its own in My beats')}</span></button><button class="mi bad" data-m="del">${icon('trash')}<span>${x.trans ? L('Übergang entfernen', 'Remove transition') : L('Stück entfernen', 'Remove piece')}</span></button>`}`, p => {
    p.onclick = e => {
      const r = e.target.closest('[data-r]'), m = e.target.closest('[data-m]')?.dataset.m;
      if (r) { setReps(i, plan.items[i].reps + +r.dataset.r); p.querySelector('#reps').textContent = plan.items[i].reps; return; }
      if (!m) return;
      closePop();
      if (m === 'gap') gapMenu($(`#plan .pc[data-pc="${i}"]`) || el, i - 1);
      else if (m === 'del') removePiece(i);
      else if (m === 'keep') { const id = lib.save(ownQuery(plan.items[i].song)); toast(id ? L('Gespeichert', 'Saved') : L('Der Browser erlaubt hier kein Speichern', 'The browser does not allow saving here')); }
      else movePiece(i, +m);
    };
  });
}
const totalText = s => s < 60 ? secsText(s) : `${Math.round(s)} s (${P.clock(s)})`;
function drawStrip() {
  const { items } = here(), box = $('#plan'), x = box.querySelector('.pcs')?.scrollLeft || 0;
  const chips = items.map((it, i) => {
    const gap = i < items.length - 1 && !items[i + 1].trans && !it.trans ? `<button class="gp" data-gap="${i}" title="${L('Übergang wählen', 'Choose the transition')}" aria-label="${L('Übergang', 'Transition')}: ${gapText(it.gap)}">${icon(gapIcon(it.gap))}${it.gap.k === 'pause' ? `<span>${it.gap.s} s</span>` : ''}</button>` : '';
    return `<div class="pc ${it.trans ? 'tr' : ''}" data-pc="${i}" aria-current="${i === plan.at}"><i class="done"></i><button data-go="${i}">${it.trans ? icon('fill') : `<b>${numberOf(i)}</b>`}<span class="t">${esc(nameAt(i))}</span><small>${it.reps > 1 ? `${it.reps}× · ` : ''}${secsText(P.pieceSecs(it))}</small></button><button class="mo" data-pm="${i}" aria-label="${esc(nameAt(i))}: ${L('Menü', 'menu')}">${icon('more')}</button></div>${gap}`;
  }).join('');
  const arrow = (d, ic, t) => `<button class="pg" data-pg="${d}" hidden aria-label="${t}" title="${t}">${icon(ic)}</button>`;
  box.innerHTML = `${arrow(-1, 'left', L('Frühere Stücke', 'Earlier pieces'))}<div class="pcs">${chips}<button class="tb line add" data-do="addpiece">${icon('plus')}${L('Nächstes Stück', 'Next piece')}</button></div>${arrow(1, 'right', L('Spätere Stücke', 'Later pieces'))}
    ${many() ? `<div class="sum"><button class="tb sunny" data-do="playall" aria-label="${L('Ganzen Auftritt abspielen oder stoppen', 'Play or stop the whole set')}" title="${L('Alles ab dem gewählten Stück spielen (Umschalt + Leertaste)', 'Play everything from the chosen piece (Shift + Space)')}"></button><button class="tb line" data-do="plan">${icon('list')}<span class="hide-s">${L('Auftrittsplan', 'Set list')}</span><output id="total">${totalText(P.planSecs(items))}</output></button></div>` : ''}`;
  const pcs = box.querySelector('.pcs');
  pageStrip(); pcs.scrollLeft = x; drawPlayAll();
  pcs.onscroll = stripEnds; stripEnds();
}
// Arrows appear as soon as the pieces no longer fit side by side.
function pageStrip() {
  const pcs = $('#plan .pcs'), pg = document.querySelectorAll('#plan .pg'), x = pcs?.scrollLeft; if (!pcs) return;
  pg.forEach(b => { b.hidden = true; });
  const more = pcs.scrollWidth > pcs.clientWidth + 1;
  pg.forEach(b => { b.hidden = !more; });
  pcs.scrollLeft = x; stripEnds();
}
function stripEnds() {
  const pcs = $('#plan .pcs'), [a, b] = document.querySelectorAll('#plan .pg');
  a.disabled = pcs.scrollLeft < 2; b.disabled = pcs.scrollLeft > pcs.scrollWidth - pcs.clientWidth - 2;
}
$('#plan').addEventListener('wheel', e => {
  const pcs = $('#plan .pcs'); if (!pcs || pcs.scrollWidth <= pcs.clientWidth + 1 || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
  e.preventDefault(); pcs.scrollLeft += e.deltaMode ? e.deltaY * 30 : e.deltaY;
}, { passive: false });
function drawPlayAll() { const b = $('#plan [data-do=playall]'); if (b) b.innerHTML = player.show ? `${icon('stop')}<span class="hide-s">${L('Stopp', 'Stop')}</span>` : `${icon('play')}<span class="hide-s">${L('Auftritt', 'Play set')}</span>`; }
// Behind the last bar: what comes next.
function drawNext() {
  const box = $('#rows'), it = plan.items[plan.at], next = plan.items[plan.at + 1];
  let el = box.querySelector('.nx');
  if (!next || !song.tracks.length) { el?.remove(); return; }
  if (!el) { el = document.createElement('button'); el.className = 'nx'; box.append(el); el.style.setProperty('--e', M.totalSteps(song)); }
  if (!player.playing) el.style.setProperty('--e', M.totalSteps(song));
  el.dataset.go = plan.at + 1;
  el.innerHTML = `<small>${next.trans ? L('Danach Übergang', 'Then transition') : it.gap.k === 'direct' ? L('Direkt danach', 'Straight after') : `${L('Danach', 'Then')}, ${gapText(it.gap)}`}</small><strong>${next.trans ? '' : `${numberOf(plan.at + 1)}. `}${esc(nameAt(plan.at + 1))}</strong><small>${next.song.ts} · ${next.song.tempo} bpm</small>${icon('next')}`;
}
function planDialog() {
  const { items } = here(), at = P.starts(items), n = items.length;
  dialog(`<h2>${L('Auftrittsplan', 'Set list')}</h2><form><label>${L('Name des Auftritts', 'Name of the set')}<input id="ptitle" maxlength="200" value="${esc(plan.title)}" placeholder="${L('Zum Beispiel Stadtfest', 'For example Summer parade')}"></label></form>
    <p><strong>${L('Gesamt', 'Total')} ${totalText(P.planSecs(items))}</strong></p>
    <ol class="pl">${items.map((x, i) => `<li class="${x.trans ? 'tr' : ''}"><span class="when">${P.clock(at[i])}</span><button class="nm" data-go="${i}">${x.trans ? '' : `${numberOf(i)}. `}${esc(nameAt(i))}<small>${x.song.ts}, ${x.song.tempo} bpm · ${x.reps > 1 ? `${x.reps}× · ` : ''}${secsText(P.pieceSecs(x))}</small></button>
      <div class="num"><button data-r="${i}:-1" aria-label="${L('Weniger', 'Fewer')}">−</button><output>${x.reps}×</output><button data-r="${i}:1" aria-label="${L('Mehr', 'More')}">+</button></div>
      ${x.trans ? '' : `<button class="tb" data-mv="${i}:-1" ${numberOf(i) === 1 ? 'disabled' : ''} aria-label="${L('Früher spielen', 'Play earlier')}">${icon('up')}</button><button class="tb" data-mv="${i}:1" ${numberOf(i) === numberOf(n - 1) ? 'disabled' : ''} aria-label="${L('Später spielen', 'Play later')}">${icon('down')}</button>`}<button class="tb bad" data-rm="${i}" ${n === 1 ? 'disabled' : ''} aria-label="${L('Entfernen', 'Remove')}">${icon('trash')}</button></li>${i < n - 1 && !x.trans && !items[i + 1].trans ? `<li class="gap">${icon(gapIcon(x.gap))}${gapText(x.gap)}</li>` : ''}`).join('')}</ol>
    <div class="acts"><button class="tb fill" data-a="add">${icon('plus')}${L('Aus „Meine Beats“', 'From My beats')}</button><button class="tb line" data-a="new">${icon('plus')}${L('Leeres Stück', 'Empty piece')}</button><button class="tb line" data-a="print">${icon('print')}${L('Drucken, PDF', 'Print, PDF')}</button><button class="tb line" data-a="save">${icon('save')}${L('Speichern', 'Save')}</button></div>`, d => {
    d.querySelector('form').onsubmit = e => { e.preventDefault(); d.querySelector('#ptitle').blur(); };
    d.querySelector('#ptitle').onchange = e => editPlan(p => { p.title = e.target.value.trim(); }, true);
    d.addEventListener('click', e => {
      const g = k => e.target.closest(`[data-${k}]`)?.dataset[k];
      if (g('r')) { const [i, v] = g('r').split(':').map(Number); setReps(i, plan.items[i].reps + v); const y = d.scrollTop; planDialog().scrollTop = y; }
      else if (g('mv')) { const [i, v] = g('mv').split(':').map(Number); movePiece(i, v); planDialog(); }
      else if (g('rm')) { removePiece(+g('rm')); planDialog(); }
      else if (g('go')) closeDialog();  // the click itself is handled for the whole page
      else if (g('a') === 'add') libDialog(true);
      else if (g('a') === 'new') { closeDialog(); addPieces([P.item(P.blankLike(song, 2))]); }
      else if (g('a') === 'print') sheetDialog();
      else if (g('a') === 'save') { keepPlan(); }
    });
  });
  return document.querySelector('dialog');
}

// ---- drawing ----

const rowEls = new Map();  // track id → { el, lane, key, cells, els, now }
let order = [];
const W = () => {  // cell width: the chosen zoom, or wide enough that a short beat fills the view
  if (song.set.zoom) return song.set.zoom;
  const base = innerWidth < 720 ? 34 : 38, view = $('#grid').clientWidth - (order[0]?.head.offsetWidth || 246) - 26 - (plan.items[plan.at + 1] ? Math.min(210, innerWidth * 0.2) : 0);
  return Math.min(64, Math.max(base, Math.floor(view / M.totalSteps(song))));
};
const colorOf = r => {
  const g = byId[song.tracks[r].inst].color, n = song.tracks.slice(0, r).filter(t => byId[t.inst].color === g).length;
  return COLORS[g][n % COLORS[g].length];
};
// Which beat group a grid step belongs to, for the light/dark shading.
function parity(step) {
  const s = M.stepsPerBar(song), bar = Math.floor(step / s), i = step % s;
  if (song.ts === '7/8' && song.res === 8) return i === 0 || i === 2 || i === 4 ? 0 : 1;
  const g = song.ts === '5/4' && song.res === 8 ? 2 : Math.max(1, M.stepsPerBeat(song)), n = Math.ceil(s / g);
  return (Math.floor(i / g) + (n % 2 ? bar : 0)) % 2;
}

function draw() {
  drawTransport(); drawStrip(); drawFoot(); drawRows(); drawNext();
  if (document.activeElement !== $('#title')) $('#title').value = song.title;
  document.title = plan.title || song.title ? `${plan.title || song.title} – Baque` : 'Baque samba sequencer';
}

function drawRows() {
  const box = $('#rows'), n = M.totalSteps(song), solo = song.tracks.some(t => t.solo);
  box.style.setProperty('--w', W() + 'px'); box.style.setProperty('--n', n);
  let ruler = box.querySelector('.ruler');
  if (!ruler) { box.innerHTML = '<div class="row ruler"><div class="head"></div><div class="lane"></div></div><div class="empty" hidden></div>'; ruler = box.firstChild; rowEls.clear(); }
  const s = M.stepsPerBar(song), rk = JSON.stringify([song.ts, song.res, song.length, opt.loop, lang]);
  if (ruler.dataset.k !== rk) {
    ruler.dataset.k = rk;
    ruler.firstChild.textContent = L('Takt', 'Bar');
    ruler.lastChild.innerHTML = Array.from({ length: song.length }, (_, b) => `<button class="rb ${opt.loop && b >= opt.loop[0] && b < opt.loop[1] ? 'loop' : ''}" data-b="${b}" style="--t:${b * s};--d:${s};--bt:${M.stepsPerBeat(song)}" aria-label="${L('Takt', 'Bar')} ${b + 1}, ${L('Menü', 'menu')}">${b + 1}</button>`).join('');
  }
  const empty = box.querySelector('.empty');
  empty.hidden = song.tracks.length > 0;
  if (!song.tracks.length) {
    empty.innerHTML = `<h2>${L('Noch keine Instrumente', 'No instruments yet')}</h2><p>${L('Füge ein Instrument hinzu, starte mit einem fertigen Groove oder füge einen Banana-Drum-Link ein.', 'Add an instrument, start from a ready-made groove or paste a Banana Drum link.')}</p><div class="acts"><button class="tb fill" data-do="add">${icon('plus')}${L('Instrument', 'Instrument')}</button><button class="tb line" data-do="lib">${icon('book')}${L('Grooves', 'Grooves')}</button><button class="tb line" data-do="import">${icon('open')}${L('Link öffnen', 'Open link')}</button></div>`;
  }
  const seen = new Set(), focus = song.tracks.some(t => t.inst === mine);
  let prev = ruler;
  order = song.tracks.map((t, r) => {
    seen.add(t.id);
    let row = rowEls.get(t.id);
    if (!row) {
      const el = document.createElement('div');
      el.className = 'row'; el.innerHTML = '<div class="head"></div><div class="lane"></div>';
      row = { el, head: el.firstChild, lane: el.lastChild, now: -1 };
      rowEls.set(t.id, row);
    }
    const c = colorOf(r);
    row.el.style.setProperty('--c', c);
    row.el.classList.toggle('mine', t.inst === mine); row.el.classList.toggle('small', focus && t.inst !== mine);
    row.el.classList.toggle('off', solo ? !t.solo : t.mute);
    const hk = JSON.stringify([t.mute, t.solo, lang, r]);
    if (row.hk !== hk) {
      row.hk = hk;
      const nm = esc(nameOf(t));
      row.head.innerHTML = `<button class="pic" data-h="pick" title="${nm}: ${L('Reihe auswählen', 'select row')}" aria-label="${nm}: ${L('Reihe auswählen', 'select row')}"><img src="${iconUrl(t.inst)}" alt=""></button><span class="nm">${nm}</span><button class="sm s" data-h="solo" aria-pressed="${t.solo}" title="Solo" aria-label="${nm} Solo">S</button><button class="sm m" data-h="mute" aria-pressed="${t.mute}" title="${L('Stumm', 'Mute')}" aria-label="${nm} ${L('stumm', 'mute')}">M</button><button class="more" data-h="more" aria-label="${nm}: ${L('Lautstärke und mehr', 'volume and more')}" title="${L('Lautstärke und mehr', 'Volume and more')}">${icon('more')}</button>`;
    }
    const list = cells(t), key = JSON.stringify([t.notes, t.polys, song.ts, song.res, deleteMode]);
    if (row.key !== key) {
      row.key = key; row.cells = list; row.now = -1;
      const strokes = Object.fromEntries(byId[t.inst].strokes.map(x => [x.id, x]));
      row.lane.innerHTML = list.map(c => {
        const st = strokes[c.s], cls = `c${c.pid ? ' p' : ''}${parity(Math.floor(c.t + 1e-6)) ? ' e' : ''}${c.t % s === 0 ? ' b' : ''}${st ? ' on' : ''}`;
        return `<div class="${cls}" style="--t:${+c.t.toFixed(5)};--d:${+c.d.toFixed(5)}">${st ? sym(st.sym) : ''}</div>`;
      }).join('');
      row.els = [...row.lane.children];
      row.lane.insertAdjacentHTML('beforeend', polyMarks(t, list));
      row.marked = false;
    }
    if (prev.nextSibling !== row.el) prev.after(row.el);
    prev = row.el;
    return row;
  });
  for (const [id, row] of rowEls) if (!seen.has(id)) { row.el.remove(); rowEls.delete(id); }
  order.forEach(row => { if (row.copies) row.marked = true; });
  drawSelection();
}
function polyMarks(t, list) {
  return t.polys.filter(p => !M.isShrouded(t, p.id)).map(p => {
    const mine = list.filter(c => c.pid === p.id);
    if (!mine.length) return '';
    const a = mine[0].t, d = mine.at(-1).t + mine.at(-1).d - a, pos = `style="--t:${a};--d:${d}"`;
    return deleteMode ? `<button class="px" data-p="${p.id}" ${pos} aria-label="${L('Polyrhythmus löschen', 'Delete polyrhythm')}">${icon('x')}</button>` : `<div class="pb" ${pos}><b>${p.notes.length}</b></div>`;
  }).join('');
}
const inSel = (r, c) => sel && r >= sel.a && r <= sel.b && c.t >= sel.t0 - 1e-6 && c.t < sel.t1 - 1e-6;
function drawSelection() {
  order.forEach((row, r) => {
    const active = (sel && r >= sel.a && r <= sel.b) || (cursor?.r === r);
    if (!active && !row.marked) return;
    row.cells.forEach((c, i) => { const on = !!inSel(r, c), cur = !!cursor?.show && cursor.r === r && Math.abs(cursor.t - c.t) < 1e-6; for (const el of [row.els[i], ...(row.copies || []).map(m => m[i])]) { el?.classList.toggle('sel', on); el?.classList.toggle('cur', cur); } });
    row.marked = active;
  });
  const h = $('.ext') || extHandle, row = sel && !deleteMode && order[sel.b];
  if (!row) return h.remove();
  if (h.parentNode !== row.lane) row.lane.append(h);
  h.style.setProperty('--t', sel.t1); h.classList.toggle('end', sel.t1 >= M.totalSteps(song) - 1e-6);
  h.title = L('Ziehen, um die Auswahl zu wiederholen', 'Drag to repeat the selection');
}
// The grip at the end of a selection: dragging it repeats what is selected.
const extHandle = document.createElement('div'); extHandle.className = 'ext'; extHandle.innerHTML = '<i></i>';
function drawExtend(from, to) {
  order.forEach((row, i) => row.cells.forEach((c, k) => row.els[k].classList.toggle('exp', !!sel && i >= sel.a && i <= sel.b && c.t >= from - 1e-6 && c.t < to - 1e-6 && !inSel(i, c))));
}
function reselect() { drawSelection(); drawFoot(); }

function drawNav() {
  $('#title').placeholder = L('Stück benennen', 'Name this piece');
  $('#title').setAttribute('aria-label', L('Titel', 'Title'));
  $('#nav').innerHTML = `${hasLogin ? `<button class="nb mini" data-do="account" title="${account() ? esc(account().name) : L('Anmelden', 'Sign in')}">${icon('user')}<span>${account() ? L('Konto', 'Account') : L('Anmelden', 'Sign in')}</span></button>` : ''}<button class="nb mini" data-do="lib">${icon('book')}<span>${L('Meine Beats', 'My beats')}</span></button><button class="nb mini" data-do="import" title="${L('Banana-Drum-Link öffnen', 'Open a Banana Drum link')}">${icon('open')}<span>${L('Link öffnen', 'Open link')}</span></button><button class="nb sun" data-do="share">${icon('share')}<span>${L('Teilen', 'Share')}</span></button><button class="nb" data-do="menu" aria-label="${L('Menü', 'Menu')}">${icon('more')}</button>`;
}
const num = (id, val, unit, label) => `<div class="num"><button data-step="${id}:-1" aria-label="${label} −">−</button><input id="${id}" inputmode="numeric" value="${val}" aria-label="${label}" autocomplete="off"><span>${unit}</span><button data-step="${id}:1" aria-label="${label} +">+</button></div>`;
function buildTransport() {
  const tb = (id, ic, label, key, cls = '') => `<button class="tb ${cls}" data-do="${id}" id="b-${id}" title="${label}${key ? ` (${key})` : ''}" aria-label="${label}">${icon(ic)}</button>`;
  $('#transport').innerHTML = `
    <button id="play" data-do="play"></button>
    <div class="grp g-meter"><select class="choose" id="meter" aria-label="${L('Taktart', 'Time signature')}"></select></div>
    <div class="grp g-bpm">${num('bpm', '', 'bpm', L('Tempo', 'Tempo'))}<button class="tb hide-s" data-do="tap" title="${L('Im Tempo tippen', 'Tap the tempo')}">Tap</button></div>
    <div class="grp">${num('bars', '', L('Takte', 'bars'), L('Takte', 'Bars'))}</div>
    <div class="grp">${tb('metro', 'metro', L('Metronom', 'Metronome'), 'M')}${tb('count', 'count', L('Einzähler: ein Takt vorweg', 'Count-in: one bar ahead'), 'E')}${tb('mix', 'sound', L('Klang und Üben', 'Sound and practice'))}</div>
    <div class="grp g-undo">${tb('undo', 'undo', L('Rückgängig', 'Undo'), mod + 'Z')}${tb('redo', 'redo', L('Wiederholen', 'Redo'), mod + (mod === '⌘' ? '⇧Z' : 'Y'))}</div>
    <div class="seg" role="group" aria-label="${L('Werkzeug', 'Tool')}">
      <button class="tb mini" data-tool="click" title="${L('Klicken schaltet die Schläge durch, Ziehen wählt aus', 'Click cycles the strokes, drag selects')} (K)">${icon('click')}<span>${L('Klick', 'Click')}</span></button>
      <button class="tb mini" data-tool="pen" title="${L('Schlag wählen und malen', 'Pick a stroke and paint')} (S)">${icon('pen')}<span>${L('Stift', 'Pen')}</span></button>
      <button class="tb mini" data-tool="select" title="${L('Bereich auswählen', 'Select an area')} (A)">${icon('select')}<span>${L('Auswahl', 'Select')}</span></button></div>
    <div class="grp push hide-s">${tb('zout', 'zout', L('Verkleinern', 'Zoom out'), '−')}${tb('zin', 'zin', L('Vergrößern', 'Zoom in'), '+')}<div class="meter" title="${L('Pegel', 'Level')}"><i id="level"></i></div></div>`;
}
function drawTransport() {
  const p = $('#play');
  if (p.dataset.on !== String(player.playing)) { p.dataset.on = player.playing; p.innerHTML = icon(player.playing ? 'stop' : 'play'); p.setAttribute('aria-label', player.playing ? 'Stop' : 'Play'); p.title = player.playing ? L('Stopp (Leertaste)', 'Stop (space)') : L('Abspielen (Leertaste)', 'Play (space)'); }
  const m = $('#meter'), list = Object.keys(M.METERS);
  if (!list.includes(song.ts)) list.push(song.ts);
  m.innerHTML = list.map(t => `<option ${t === song.ts ? 'selected' : ''}>${t}</option>`).join('');
  if (document.activeElement !== $('#bpm')) $('#bpm').value = song.tempo;
  if (document.activeElement !== $('#bars')) $('#bars').value = song.length;
  $('#bars').nextElementSibling.textContent = song.length === 1 ? L('Takt', 'bar') : L('Takte', 'bars');
  $('#b-metro').setAttribute('aria-pressed', opt.click); $('#b-count').setAttribute('aria-pressed', opt.countIn);
  $('#b-undo').disabled = !undoStack.length; $('#b-redo').disabled = !redoStack.length;
  document.querySelectorAll('[data-tool]').forEach(b => b.setAttribute('aria-pressed', b.dataset.tool === tool));
}

function drawFoot() {
  const f = $('#foot'), b = (id, ic, label, key, cls = '') => `<button class="tb ${cls}" data-do="${id}" title="${label}${key ? ` (${key})` : ''}">${ic ? icon(ic) : ''}<span>${label}</span></button>`;
  f.classList.toggle('on', !!sel || pasteArmed || deleteMode);
  let h;
  if (pasteArmed) h = `<span class="count">${L('Tippe auf die Stelle, an der eingefügt werden soll', 'Tap where you want to paste')}</span>${b('cancel', 'x', L('Abbrechen', 'Cancel'), 'Esc', 'push')}`;
  else if (deleteMode) h = `<span class="count">${L('Tippe auf einen Polyrhythmus, um ihn zu löschen', 'Tap a polyrhythm to delete it')}</span>${b('cancel', '', L('Fertig', 'Done'), 'Esc', 'push sunny')}`;
  else if (sel && polyOpen !== '') h = `<label class="count" for="polyn">${L('Neue Anzahl Noten', 'New number of notes')}</label><input id="polyn" inputmode="numeric" maxlength="3" value="${polyOpen === true ? '' : esc(polyOpen)}">${b('polygo', '', L('Los!', 'Go!'), 'Enter', 'sunny')}${b('polyno', '', L('Zurück', 'Back'))}`;
  else if (sel) {
    let n = 0; order.forEach((row, r) => { if (r >= sel.a && r <= sel.b) n += row.cells.filter(c => inSel(r, c)).length; });
    h = `<span class="count">${n} ${n === 1 ? L('Feld', 'cell') : L('Felder', 'cells')}</span>${b('copy', 'copy', L('Kopieren', 'Copy'), mod + 'C')}${b('cut', 'cut', L('Ausschneiden', 'Cut'), mod + 'X')}${b('paste', 'paste', L('Einfügen', 'Paste'), mod + 'V')}${b('dup', 'dup', L('Verdoppeln', 'Duplicate'), mod + 'D')}${b('repeat', 'loop', L('Wiederholen', 'Repeat'), 'R')}${b('fill', 'pen', L('Füllen', 'Fill'))}${b('poly', 'poly', L('Polyrhythmus', 'Polyrhythm'), '1–9')}${b('clearsel', 'clear', L('Leeren', 'Clear'), L('Entf', 'Del'))}${b('cancel', 'x', L('Abbrechen', 'Cancel'), 'Esc', 'push')}`;
  } else if (tool === 'pen' && song.tracks.length) {
    const t = song.tracks[brushRow], cur = brushOf(t.inst);
    h = `<span class="count">${esc(nameOf(t))}</span>${byId[t.inst].strokes.map(s => `<button class="tb brush" style="--c:${colorOf(brushRow)}" data-brush="${s.id}" aria-pressed="${cur === s.id}">${sym(s.sym)}<span>${s[lang]}</span></button>`).join('')}`;
  } else {
    const polys = song.tracks.some(t => t.polys.length);
    h = `${b('add', 'plus', L('Instrument', 'Instrument'), '', 'fill')}${clip ? b('paste', 'paste', L('Einfügen', 'Paste'), mod + 'V') : ''}<span class="push"></span>${polys ? b('delpoly', 'poly', L('Polyrhythmen löschen', 'Delete polyrhythms'), 'Alt') : ''}${song.tracks.length ? b('clearall', 'clear', L('Alles leeren', 'Clear all sounds')) : ''}`;
  }
  if (f.dataset.h !== h) { f.dataset.h = h; f.innerHTML = h; }
}

// ---- playback visuals ----

let level = 0;
function frame(now) {
  requestAnimationFrame(frame);
  followSet();
  const pos = player.playing ? player.position() : -1, copy = slide.frame(pos, now, !!drag);
  for (const row of order) {
    let k = -1;
    if (pos >= 0) {
      const c = row.cells;
      k = row.now >= 0 && c[row.now] && pos >= c[row.now].t && pos < c[row.now].t + c[row.now].d ? row.now : c.findIndex(x => pos >= x.t - 1e-6 && pos < x.t + x.d - 1e-6);
    }
    const el = k < 0 ? null : copy ? row.copies?.[copy - 1]?.[k] : row.els[k];
    row.now = k;
    if (el !== row.lit) { row.lit?.classList.remove('now'); el?.classList.add('now'); row.lit = el; }
  }
  const bar = $('#level');
  if (bar && (player.playing || level > 0.002)) {
    const d = frame.d ||= new Float32Array(player.meter.fftSize);
    player.meter.getFloatTimeDomainData(d);
    level = Math.max(level * 0.88, d.reduce((a, v) => Math.max(a, Math.abs(v)), 0));
    bar.style.clipPath = `inset(${100 - Math.min(100, level * 100)}% 0 0 0)`;
  }
}
async function togglePlay(from, whole = false) {
  if (player.playing && from === undefined) player.stop();
  else {
    if (whole) opt.loop = null;
    if (player.playing) player.stop();
    slide.jump(from);
    const p = player.start(from, whole);
    await Promise.race([p, new Promise(r => setTimeout(r, 1500))]);
    if (!player.playing) toast(L('Der Browser hat den Ton blockiert. Tippe noch einmal auf Play.', 'The browser blocked sound. Press play again.'));
    drawRows();
  }
  drawTransport(); drawPlayAll();
}
let wasPlaying = false, shownSecs = '';
function followSet() {  // called every frame: the screen moves on with the music
  if (wasPlaying !== player.playing) { wasPlaying = player.playing; drawTransport(); drawPlayAll(); if (!wasPlaying) { $('#count').hidden = true; shownSecs = ''; const t = $('#total'); if (t) t.textContent = totalText(P.planSecs(plan.items)); document.querySelectorAll('#plan .done').forEach(e => { e.style.width = 0; }); } }
  const m = player.playing && player.heard();
  if (!m) return;
  if (player.show && m[3] !== plan.at) { go(m[3]); slide.jump(); $('#plan .pc[aria-current=true]')?.scrollIntoView({ inline: 'center', block: 'nearest' }); }
  const c = $('#count'), gap = m[1] < 0 && m[5] !== undefined;
  if (c.hidden === gap) c.hidden = !gap;
  if (gap) { const t = m[5] || L('Pause', 'Pause'); if (c.textContent !== t) c.textContent = t; }
  if (!player.show) return;
  const it = plan.items[plan.at], n = M.totalSteps(song), part = gap ? 0 : (m[4] * n + m[1] + m.f) / (it.reps * n), bar = $(`#plan .pc[data-pc="${plan.at}"] .done`);
  if (bar) bar.style.width = `${part * 100}%`;
  const total = P.planSecs(plan.items), t = `${Math.floor((gap ? P.starts(plan.items)[plan.at] : P.starts(plan.items)[plan.at] + part * P.pieceSecs(it)))} / ${Math.round(total)} s`;
  if (t !== shownSecs) { shownSecs = t; const o = $('#total'); if (o) o.textContent = t; }
}

// ---- strokes ----

const brushOf = inst => brush[inst] ||= byId[inst].strokes[0].id;
function setStroke(r, c, s, sound = true) {
  const t = song.tracks[r];
  edit(() => M.setNote(t, c.pid, c.i, s));
  if (s !== '0' && sound && !player.playing) player.preview(t, s);
}
function cycle(r, c) {
  const ids = ['0', ...byId[song.tracks[r].inst].strokes.map(s => s.id)];
  setStroke(r, c, ids[(ids.indexOf(c.s) + 1) % ids.length]);
}
function pickStroke(at, r, cs) {
  const t = song.tracks[r], one = cs.length === 1 ? cs[0].s : null;
  const btn = (s, i) => `<button class="pick ${s ? '' : 'none'}" ${s ? `style="--c:${colorOf(r)}"` : ''} data-s="${s ? s.id : 0}" aria-pressed="${one === (s ? s.id : '0')}">${s ? sym(s.sym) : '<svg viewBox="0 0 24 24"><path d="M7 12h10"/></svg>'}${s ? s[lang] : L('Pause', 'rest')}<kbd>${s ? i + 1 : 0}</kbd></button>`;
  pop(at, `<h3>${esc(nameOf(t))}</h3><div class="picks">${byId[t.inst].strokes.map(btn).join('')}${btn(null)}</div>`, el => {
    el.onclick = e => {
      const b = e.target.closest('[data-s]'); if (!b) return;
      closePop();
      edit(() => cs.forEach(c => M.setNote(t, c.pid, c.i, b.dataset.s)));
      if (b.dataset.s !== '0') { brush[t.inst] = b.dataset.s; if (!player.playing) player.preview(t, b.dataset.s); }
    };
  });
}

// ---- pointer input on the grid ----

function locate(x, y, clamp) {
  if (!order.length) return null;
  let r = order.findIndex(o => { const b = o.el.getBoundingClientRect(); return y >= b.top && y < b.bottom; });
  if (r < 0) { if (!clamp) return null; r = y < order[0].el.getBoundingClientRect().top ? 0 : order.length - 1; }
  const n = M.totalSteps(song);
  let t = (x - order[r].lane.getBoundingClientRect().left) / W();
  t = slide.fold(t);
  if (clamp) t = Math.max(0, Math.min(n - 1e-4, t));
  if (t < 0 || t >= n) return null;
  const c = order[r].cells.find(c => t >= c.t - 1e-6 && t < c.t + c.d);
  return c && { r, c };
}
function selectBox(a, b) {
  sel = { a: Math.min(a.r, b.r), b: Math.max(a.r, b.r), t0: Math.min(a.t, b.t), t1: Math.max(a.t + a.d, b.t + b.d) };
  polyOpen = '';
}
const spot = h => ({ r: h.r, t: h.c.t, d: h.c.d });
function deselect() { sel = null; anchor = null; pickMode = false; polyOpen = ''; reselect(); }

let drag = null, raf = 0;
const grid = $('#grid');
const slide = createSlide({ grid, rows: () => order, ruler: () => $('#rows .ruler'), w: () => W(), total: () => M.totalSteps(song), tail: e => { const x = $('#rows .nx'); if (x) { x.style.setProperty('--e', Math.max(0, e)); x.hidden = e < 0; } }, player, on: () => song.set.follow });
// Scrolling by hand wins; the view glides back a moment later.
grid.addEventListener('wheel', () => slide.hold(), { passive: true });
grid.addEventListener('touchmove', () => slide.hold(), { passive: true });
grid.addEventListener('pointerdown', e => { if (e.target === grid) slide.hold(); });
grid.addEventListener('pointerdown', e => {
  if (!e.button && sel && e.target.closest('.ext')) {
    closePop();
    const [a, b] = boxRange(sel);
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, mode: 'extend', touch: e.pointerType !== 'mouse', a, b, from: a, to: b };
    grid.setPointerCapture(e.pointerId);
    return;
  }
  if (e.button || !e.target.closest('.lane') || e.target.closest('.ruler, .px')) return;
  const h = locate(e.clientX, e.clientY);
  if (!h) return;
  closePop();
  drag = { id: e.pointerId, x: e.clientX, y: e.clientY, h, mode: 'tap', touch: e.pointerType !== 'mouse', shift: e.shiftKey };
  if (pasteArmed) return;
  if (tool === 'pen' && !e.shiftKey) {
    brushRow = h.r;
    const s = brushOf(song.tracks[h.r].inst);
    drag.mode = 'paint'; drag.erase = h.c.s === s; drag.done = new Set();
    beginGesture(); paint(h);
  } else if (drag.touch && tool === 'click') {
    drag.timer = setTimeout(() => {  // touch and hold starts selecting, as in Banana Drum
      if (!drag) return;
      drag.mode = 'select'; pickMode = true;
      anchor = spot(drag.h); selectBox(anchor, anchor); reselect(); navigator.vibrate?.(15);
    }, 480);
    return;
  }
  if (drag.mode === 'paint' || tool === 'select' || !drag.touch) grid.setPointerCapture(e.pointerId);
});
function paint(h) {
  const t = song.tracks[h.r], key = `${t.id}:${h.c.pid}:${h.c.i}`;
  if (drag.done.has(key)) return;
  drag.done.add(key);
  setStroke(h.r, h.c, drag.erase ? '0' : brushOf(t.inst), drag.done.size === 1);
}
grid.addEventListener('pointermove', e => {
  if (e.pointerType === 'mouse') mouse = [e.clientX, e.clientY];
  if (e.pointerType === 'mouse' && !drag) { if (cursor) cursor.show = false; hover = e.target.closest('.lane') ? locate(e.clientX, e.clientY) : null; return; }
  if (!drag || e.pointerId !== drag.id) return;
  drag.cx = e.clientX; drag.cy = e.clientY;
  if (drag.mode === 'tap') {
    if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 6) return;
    if (drag.touch && tool === 'click') { clearTimeout(drag.timer); if (!pasteArmed) drag = null; return; }  // that's a scroll
    if (pasteArmed) return;
    const h = locate(e.clientX, e.clientY, true);
    if (!drag.touch && h && h.r === drag.h.r && h.c === drag.h.c) return;
    drag.mode = 'select';
    if (!drag.shift || !anchor) anchor = spot(drag.h);
  }
  if (!raf) raf = requestAnimationFrame(dragStep);
});
function dragStep() {
  raf = 0;
  if (!drag || drag.mode === 'tap' || drag.cx === undefined) return;
  const h = locate(drag.cx, drag.cy, true);
  if (h && drag.mode === 'extend') {
    const t0 = Math.floor(h.c.t + 1e-6), t1 = Math.ceil(h.c.t + h.c.d - 1e-6);
    drag.from = Math.min(drag.a, t0); drag.to = Math.max(drag.b, t1);
    drawExtend(drag.from, drag.to);
    const n = drag.to - drag.from, spb = M.stepsPerBar(song), v = Math.round(n / spb * 100) / 100, c = $('#foot .count');
    if (c) c.textContent = L(`Über ${String(v).replace('.', ',')} ${v === 1 ? 'Takt' : 'Takte'}`, `Across ${v} ${v === 1 ? 'bar' : 'bars'}`);
  } else if (h) { if (drag.mode === 'paint') paint(h); else { selectBox(anchor, spot(h)); reselect(); } }
  const b = grid.getBoundingClientRect(), left = b.left + order[0].head.offsetWidth;  // scroll at the edges
  const dx = drag.cx > b.right - 36 ? 12 : drag.cx < left + 24 && grid.scrollLeft ? -12 : 0, dy = drag.cy > b.bottom - 24 ? 8 : drag.cy < b.top + 40 && grid.scrollTop ? -8 : 0;
  if (dx || dy) { grid.scrollBy(dx, dy); raf = requestAnimationFrame(dragStep); }
}
grid.addEventListener('touchmove', e => { if (drag && (drag.mode === 'select' || drag.mode === 'extend' || drag.mode === 'paint' || tool !== 'click')) e.preventDefault(); }, { passive: false });
grid.addEventListener('pointerup', e => {
  if (!drag || e.pointerId !== drag.id) return;
  const d = drag; drag = null; clearTimeout(d.timer);
  if (d.mode === 'paint') { endGesture(); cursor = { r: d.h.r, t: d.h.c.t }; draw(); return; }
  if (d.mode === 'select') { drawFoot(); return; }
  if (d.mode === 'extend') { drawExtend(0, 0); if (d.from < d.a || d.to > d.b) repeatSel(d.from, d.to); else {
    drawFoot();
    const h = Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6 && locate(e.clientX, e.clientY);  // just a tap: it was meant for the cell below
    if (h) { anchor ||= { r: sel.a, t: sel.t0, d: 1 }; selectBox(anchor, spot(h)); reselect(); }
  } return; }
  const h = d.h;
  cursor = { r: h.r, t: h.c.t };
  if (pasteArmed) { pasteArmed = false; pasteAt(h.r, h.c.t); return; }
  if (d.shift || pickMode || (tool === 'select' && d.touch && anchor)) { anchor ||= spot(h); if (!sel) anchor = spot(h); selectBox(anchor, spot(h)); reselect(); return; }
  if (tool === 'select') { anchor = spot(h); selectBox(anchor, anchor); reselect(); return; }
  if (sel) { deselect(); return; }
  cycle(h.r, h.c);
});
grid.addEventListener('pointercancel', () => { if (!drag) return; clearTimeout(drag.timer); if (drag.mode === 'paint') endGesture(); if (drag.mode === 'extend') { drawExtend(0, 0); drawFoot(); } drag = null; });
grid.addEventListener('pointerleave', () => { hover = null; });
grid.addEventListener('contextmenu', e => {
  if (!e.target.closest('#rows')) return;
  e.preventDefault();
  if (e.pointerType === 'touch' || pickMode) return;
  const bar = e.target.closest('.rb');
  if (bar) return barMenu(bar, +bar.dataset.b);
  const h = e.target.closest('.lane') && locate(e.clientX, e.clientY);
  if (h) pickStroke({ x: e.clientX, y: e.clientY }, h.r, inSel(h.r, h.c) ? order[h.r].cells.filter(c => inSel(h.r, c)) : [h.c]);
});

// bar numbers: click for a menu, drag to loop
let rdrag = null;
grid.addEventListener('pointerdown', e => {
  const b = !e.button && e.target.closest('.rb');
  if (b) rdrag = { b: +b.dataset.b, x: e.clientX };
});
addEventListener('pointermove', e => {
  if (!rdrag || Math.abs(e.clientX - rdrag.x) < 8 || e.pointerType === 'touch') return;
  const x = slide.fold((e.clientX - $('.ruler .lane').getBoundingClientRect().left) / W()) / M.stepsPerBar(song);
  const b = Math.max(0, Math.min(song.length - 1, Math.floor(x)));
  rdrag.moved = true;
  opt.loop = [Math.min(b, rdrag.b), Math.max(b, rdrag.b) + 1];
  drawRows();
});
addEventListener('pointerup', () => { setTimeout(() => { rdrag = null; }); });

function barMenu(el, b) {
  const s = M.stepsPerBar(song), looped = opt.loop && b >= opt.loop[0] && b < opt.loop[1];
  const all = song.tracks.length > 0;
  menu(el, [
    ['play', L('Ab hier abspielen', 'Play from here'), () => { if (opt.loop && !looped) opt.loop = null; player.stop(); togglePlay(b * s); }],
    ['loop', looped ? L('Schleife aufheben', 'Stop looping') : L('Diesen Takt wiederholen', 'Loop this bar'), () => { opt.loop = looped ? null : [b, b + 1]; drawRows(); }],
    null,
    ['select', L('Takt auswählen', 'Select bar'), () => { sel = { a: 0, b: song.tracks.length - 1, t0: b * s, t1: (b + 1) * s }; anchor = { r: 0, t: b * s, d: 1 }; reselect(); }, { off: !all }],
    ['copy', L('Takt kopieren', 'Copy bar'), () => { copyBox({ a: 0, b: song.tracks.length - 1, t0: b * s, t1: (b + 1) * s }); toast(L('Takt kopiert', 'Bar copied')); }, { off: !all }],
    ['paste', L('Hier einfügen', 'Paste here'), () => pasteAt(0, b * s), { off: !clip || !all }],
    null,
    ['dup', L('Takt verdoppeln', 'Duplicate bar'), () => edit(x => M.duplicateBars(x, b))],
    ['left', L('Leeren Takt davor einfügen', 'Insert empty bar before'), () => edit(x => M.insertBars(x, b))],
    ['right', L('Leeren Takt danach einfügen', 'Insert empty bar after'), () => edit(x => M.insertBars(x, b + 1))],
    ['trash', L('Takt löschen', 'Delete bar'), () => edit(x => M.deleteBars(x, b)), { bad: true, off: song.length < 2 }],
  ], `${L('Takt', 'Bar')} ${b + 1}`);
}
// "My instrument" belongs to the person, not to the beat: it stays in this browser and in no link.
let mine = store.get('baque.mine') || '';
function setMine(t) {
  mine = mine === t.inst ? '' : t.inst; store.set('baque.mine', mine); draw();
  if (!mine) return;
  order.find(o => o.el.classList.contains('mine'))?.el.scrollIntoView({ block: 'nearest' });
  toast(L(`${nameOf(t)} ist jetzt groß, in jedem Stück. Mit M stumm schalten und selbst dazu spielen.`, `${nameOf(t)} is now large, in every piece. Mute it with M and play along yourself.`));
}
function trackMenu(el, r) {
  const t = song.tracks[r], id = t.id, find = () => song.tracks.find(x => x.id === id);
  pop(el, `<h3>${esc(nameOf(t))}</h3>
    <label class="sl">${L('Lautstärke', 'Volume')}<output>${t.vol} %</output><input type="range" min="0" max="150" value="${t.vol}" data-m="vol"></label>
    <label class="sl">${L('Links / rechts', 'Left / right')}<output>${t.pan}</output><input type="range" min="-100" max="100" value="${t.pan}" data-m="pan"></label><hr>
    ${[t.inst === mine ? ['user', 'Nicht mehr mein Instrument', 'No longer my instrument', 'mine'] : ['user', 'Mein Instrument: groß zeigen', 'My instrument: show it large', 'mine'], ['sound', 'Anhören', 'Listen', 'hear'], ['dup', 'Instrument verdoppeln', 'Duplicate instrument', 'dup'], ['clear', 'Reihe leeren', 'Clear row', 'clear'], ['trash', 'Instrument entfernen', 'Remove instrument', 'del']].map(([i, de, en, a]) => `<button class="mi ${a === 'del' ? 'bad' : ''}" data-a="${a}">${icon(i)}<span>${L(de, en)}</span></button>`).join('')}`, p => {
    p.oninput = e => { const k = e.target.dataset.m; let v = +e.target.value; if (k === 'pan' && Math.abs(v) < 8) v = 0; e.target.previousElementSibling.textContent = k === 'vol' ? v + ' %' : v; edit(() => { find()[k] = v; }, k + id); };
    p.ondblclick = e => { const k = e.target.dataset.m; if (k) { e.target.value = k === 'vol' ? 100 : 0; e.target.dispatchEvent(new Event('input', { bubbles: true })); } };
    let k = 0;
    p.onclick = e => {
      const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return;
      if (a === 'hear') { const st = byId[t.inst].strokes; player.preview(t, st[k++ % st.length].id); return; }
      closePop();
      if (a === 'mine') setMine(find());
      if (a === 'dup') edit(s => { const c = JSON.parse(JSON.stringify(find())); c.id = M.newId(); s.tracks.splice(s.tracks.indexOf(find()) + 1, 0, c); });
      if (a === 'clear') edit(() => clearTrack(find()));
      if (a === 'del') edit(s => { s.tracks = s.tracks.filter(x => x.id !== id); });
    };
  });
}
const clearTrack = t => { t.notes.fill('0'); t.polys.forEach(p => p.notes.fill('0')); };

// ---- copy and paste ----

function boxRange(box) {  // smallest base-grid range that holds the box without cutting a polyrhythm
  let a = box.t0, b = box.t1;
  for (let i = 0; i < 4; i++) for (let r = box.a; r <= box.b; r++) [a, b] = M.snapRange(song.tracks[r], a, b);
  return [a, b];
}
function copyBox(box, quiet) {
  const [a, b] = boxRange(box);
  clip = { len: b - a, rows: song.tracks.slice(box.a, box.b + 1).map(t => ({ inst: t.inst, ...M.copyRange(t, a, b) })) };
  clipFrom = JSON.stringify(sel);
  clipText = 'baque:' + JSON.stringify(clip);
  if (!quiet) copyNow(clipText);
  return [a, b];
}
function copySel() { if (!sel) return false; copyBox(sel); toast(L('Kopiert. Mit Einfügen an die gewünschte Stelle setzen.', 'Copied. Choose paste to place it.')); drawFoot(); return true; }
function clearBox(box) { order.forEach((row, r) => { if (r >= box.a && r <= box.b) row.cells.forEach(c => { if (inSel(r, c)) M.setNote(song.tracks[r], c.pid, c.i, '0'); }); }); }
function cutSel() {
  if (!sel) return;
  const box = sel, [a, b] = copyBox(box);
  edit(s => { for (let r = box.a; r <= box.b; r++) M.clearRange(s.tracks[r], a, b); });
  deselect();
}
function pasteAt(r, t, fillTo) {
  if (!clip) return;
  const at = Math.floor(t + 1e-6), rows = clip.rows, n = M.totalSteps(song);
  // A block copied across several instruments goes back to the same instruments when it can.
  const same = rows.length > 1 && rows.every((x, i) => song.tracks[r + i]?.inst === x.inst) ? r
    : rows.length > 1 ? song.tracks.findIndex((_, i) => rows.every((x, k) => song.tracks[i + k]?.inst === x.inst)) : -1;
  const r0 = same >= 0 ? same : r;
  const last = Math.min(song.tracks.length - 1, r0 + rows.length - 1);
  let end = at;
  edit(s => {
    for (let x = at; x < n; x += clip.len) {
      rows.forEach((row, i) => { const tr = s.tracks[r0 + i]; if (tr) end = Math.max(end, x + M.pasteRange(tr, x, row, fillTo ? fillTo - x : Infinity)); });
      if (!fillTo || x + clip.len >= fillTo) break;
    }
  });
  sel = { a: r0, b: last, t0: at, t1: Math.min(n, end) }; anchor = { r: r0, t: at, d: 1 }; clipFrom = '';
  if (at + clip.len > n && !fillTo) toast(L('Am Ende abgeschnitten. Mehr Takte schaffen Platz.', 'Cut off at the end. Add bars for more room.'));
  reselect();
}
function pasteSmart() {
  if (!clip) return toast(L('Noch nichts kopiert', 'Nothing copied yet'));
  if (sel && JSON.stringify(sel) !== clipFrom) return pasteAt(sel.a, sel.t0, sel.t1 - sel.t0 > clip.len ? sel.t1 : 0);
  if (hover) return pasteAt(hover.r, hover.c.t);
  if (!sel && cursor) return pasteAt(cursor.r, cursor.t);
  sel = null; pasteArmed = true; reselect();
}
function duplicateSel() {
  if (!sel) return;
  const box = sel, [, b] = copyBox(box, true);
  if (b >= M.totalSteps(song)) return toast(L('Dahinter ist kein Platz mehr. Füge Takte hinzu.', 'No room behind it. Add bars first.'));
  pasteAt(box.a, b);
}
function moveSel(dx) {
  const box = sel, [a, b] = boxRange(box);
  if (a + dx < 0 || b + dx > M.totalSteps(song)) return;
  edit(s => {
    for (let r = box.a; r <= box.b; r++) { const t = s.tracks[r], c = M.copyRange(t, a, b); M.clearRange(t, a, b); M.pasteRange(t, a + dx, c); }
  }, 'move');
  sel = { ...box, t0: a + dx, t1: b + dx }; anchor = null;
  reselect();
}
// Repeats the selected pattern over the steps [from, to), in both directions.
function repeatSel(from, to) {
  const box = sel; if (!box) return;
  const [a, b] = boxRange(box), len = b - a;
  edit(s => {
    for (let r = box.a; r <= box.b; r++) {
      const t = s.tracks[r], clip = M.copyRange(t, a, b);
      for (let x = b; x < to; x += len) M.pasteRange(t, x, clip, to - x);
      for (let x = a; x > from; x -= len) M.pasteRange(t, Math.max(from, x - len), x - len >= from ? clip : M.tailOf(clip, x - from));
    }
  });
  sel = { ...box, t0: Math.min(a, from), t1: Math.max(b, to) }; anchor = null;
  reselect();
}
function repeatMenu(el) {
  if (!sel) return;
  const [a, b] = boxRange(sel), spb = M.stepsPerBar(song), n = M.totalSteps(song), max = Math.ceil((n - a) / spb);
  const least = Math.min(max, Math.floor((b - a) / spb) + 1);
  pop(el, `<h3>${L('Auswahl wiederholen', 'Repeat the selection')}</h3>
    <button class="mi" data-x="all">${icon('loop')}<span>${L('Im ganzen Stück', 'Across the whole piece')}</span></button>
    <button class="mi" data-x="end" ${b >= n ? 'disabled' : ''}>${icon('next')}<span>${L('Bis zum Ende', 'Up to the end')}</span></button>
    <div class="mi">${icon('dup')}<label for="repn">${L('Über', 'Across')}</label><input id="repn" class="nin" type="number" min="1" max="${max}" value="${least}"> ${L('Takte', 'bars')} <button class="tb line" data-x="n">OK</button></div>
    <p class="hint">${L('Oder den blauen Griff am Ende der Auswahl ziehen.', 'Or drag the blue grip at the end of the selection.')}</p>`, p => {
    const inp = p.querySelector('#repn'), go = () => { const v = Math.max(1, Math.min(max, Math.round(+inp.value) || 1)); closePop(); const to = Math.min(n, a + v * spb); if (to > b) repeatSel(a, to); else toast(L('Die Auswahl ist schon so lang', 'The selection is already that long')); };
    inp.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); go(); } };
    p.onclick = e => { const x = e.target.closest('[data-x]')?.dataset.x; if (!x) return; if (x === 'n') return go(); closePop(); repeatSel(x === 'all' ? 0 : a, n); };
  });
}
function fillSel(el) {
  const box = sel;
  menu(el, [1, 2, 3, 4].map(n => ['pen', n === 1 ? L('Jedes Feld', 'Every cell') : L(`Jedes ${n}. Feld`, `Every ${n}${n === 2 ? 'nd' : n === 3 ? 'rd' : 'th'} cell`), () => {
    edit(s => { for (let r = box.a; r <= box.b; r++) { const t = s.tracks[r]; cells(t).filter(c => c.t >= box.t0 - 1e-6 && c.t < box.t1 - 1e-6).forEach((c, i) => M.setNote(t, c.pid, c.i, i % n ? '0' : brushOf(t.inst))); } });
  }]), L('Füllen', 'Fill'));
}
function makePoly(v) {
  const n = Math.floor(Number(v));
  if (!sel || !(n >= 1 && n <= 128)) return toast(L('Gib eine Zahl von 1 bis 128 ein', 'Enter a number from 1 to 128'));
  const box = sel;
  edit(s => {
    for (let r = box.a; r <= box.b; r++) {
      const cs = order[r].cells.filter(c => inSel(r, c));
      if (cs.length) M.addPoly(s.tracks[r], [cs[0].pid, cs[0].i], [cs.at(-1).pid, cs.at(-1).i], n);
    }
  });
  deselect();
}

document.addEventListener('paste', e => {
  if (/INPUT|TEXTAREA/.test(e.target.tagName) || document.querySelector('dialog[open]')) return;
  const text = e.clipboardData?.getData('text/plain') || '';
  e.preventDefault();
  if (text.startsWith('baque:') && text !== clipText) {
    const c = readClip(text);
    if (c) { clip = c; clipFrom = ''; clipText = text; }
  } else if (!text.startsWith('baque:') && findBeats(text).length) return importDialog(text);
  pasteSmart();
});
function readClip(text) {  // cells copied in another tab
  try {
    const c = JSON.parse(text.slice(6)), okS = s => typeof s === 'string' && /^[0-9]$/.test(s), ref = r => Array.isArray(r) && r.length === 2 && r.every(Number.isInteger);
    if (!(Number.isInteger(c.len) && c.len > 0 && c.len <= M.MAX_STEPS) || !c.rows.length) return null;
    for (const r of c.rows) if (!byId[r.inst] || r.notes.length !== c.len || !r.notes.every(okS) || !r.polys.every(p => ref(p.start) && ref(p.end) && p.notes.length && p.notes.every(okS))) return null;
    for (const r of c.rows) if (cells({ ...r }).some(x => !(x.d > 0))) return null;
    return c;
  } catch { return null; }
}

// ---- number fields ----

const setTempo = v => { v = Math.round(v); if (v >= 1) edit(s => { s.tempo = Math.min(400, v); }, 'tempo'); drawTransport(); };
const setBars = v => {
  v = Math.round(v);
  const max = Math.min(256, Math.floor(M.MAX_STEPS / M.stepsPerBar(song)));
  if (v >= 1) edit(s => M.setLength(s, Math.min(max, v)));
  drawTransport();
};
const setters = { bpm: [setTempo, () => song.tempo], bars: [setBars, () => song.length] };
let taps = [];
function tap() {
  const now = performance.now();
  if (taps.length && now - taps.at(-1) > 2000) taps = [];
  taps.push(now); taps = taps.slice(-6);
  if (taps.length > 2) setTempo(60000 * (taps.length - 1) / (now - taps[0]));
  else toast(L('Weiter im Tempo tippen', 'Keep tapping'));
}
const transport = $('#transport');
transport.addEventListener('change', e => {
  if (e.target.id === 'meter') { edit(s => M.setMeter(s, e.target.value)); e.target.blur(); }
  const st = setters[e.target.id];
  if (st) { const v = Number(e.target.value.replace(',', '.')); e.target.blur(); if (v) st[0](v); drawTransport(); }
});
transport.addEventListener('focusin', e => { if (setters[e.target.id]) e.target.select(); });
transport.addEventListener('keydown', e => {
  const st = setters[e.target.id]; if (!st) return;
  if (e.key === 'Enter') e.target.blur();
  if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); st[0](st[1]() + (e.key === 'ArrowUp' ? 1 : -1)); e.target.value = st[1](); }
});
let hold;  // press and hold + or − to repeat
transport.addEventListener('pointerdown', e => {
  const b = e.target.closest('[data-step]'); if (!b || e.button) return;
  const [id, d] = b.dataset.step.split(':'), go = () => setters[id][0](setters[id][1]() + +d);
  clearTimeout(hold);
  if (id === 'bpm') { const rep = () => { go(); hold = setTimeout(rep, 70); }; hold = setTimeout(rep, 450); }
});
addEventListener('pointerup', () => clearTimeout(hold)); addEventListener('pointercancel', () => clearTimeout(hold));

// ---- dialogs ----

function addDialog() {
  const card = i => `<button class="inst" style="--c:${COLORS[i.color][0]}" data-i="${i.id}"><img src="${iconUrl(i.id)}" alt="">${i[lang]}</button>`;
  dialog(`<h2>${L('Instrument hinzufügen', 'Add an instrument')}</h2><p>${L('Mehrere auswählen geht auch.', 'You can pick several.')}</p><div class="insts">${INSTRUMENTS.filter(i => !i.ext).sort((a, b) => a.order - b.order).map(card).join('')}</div>
    <h3>${L('Zusätzlich in Baque', 'Extra in Baque')}</h3><p>${L('Diese kennt Banana Drum nicht. In einem Banana-Drum-Link fehlen sie.', 'Banana Drum does not have these. They are left out of Banana Drum links.')}</p><div class="insts">${INSTRUMENTS.filter(i => i.ext).map(card).join('')}</div><div class="acts"><button class="tb fill" data-ok>${L('Fertig', 'Done')}</button></div>`, d => {
    d.onclick = e => {
      if (e.target.closest('[data-ok]')) return closeDialog();
      const b = e.target.closest('[data-i]'); if (!b) return;
      const t = M.newTrack(b.dataset.i, M.totalSteps(song));
      edit(s => { s.tracks.push(t); M.sortTracks(s); });
      player.preview(t, byId[t.inst].strokes[0].id);
      toast(L(`${nameOf(t)} hinzugefügt`, `${nameOf(t)} added`));
    };
  });
}

const describe = s => `${s.ts}, ${s.tempo} bpm, ${s.length} ${s.length === 1 ? L('Takt', 'bar') : L('Takte', 'bars')}, ${s.tracks.length} ${s.tracks.length === 1 ? L('Instrument', 'instrument') : L('Instrumente', 'instruments')}`;
const planInfo = p => { const n = p.items.filter(i => !i.trans).length; return `${n} ${n === 1 ? L('Stück', 'piece') : L('Stücke', 'pieces')}, ${totalText(P.planSecs(p.items))}`; };
const isEmpty = s => !s.tracks.some(t => cells(t).some(c => c.s !== '0'));

function importDialog(text = '', add = false) {
  dialog(`<h2>${L('Banana-Drum-Link öffnen', 'Open a Banana Drum link')}</h2><p>${L('Füge einen oder mehrere Links ein, auch mitsamt der Nachricht drumherum. Alte und neue Links funktionieren.', 'Paste one or more links, even with the message around them. Old and new links both work.')}</p>
    <textarea id="linkbox" placeholder="https://bananadrum.net/?t=…&a2=…" aria-label="Link"></textarea><div id="found"></div>`, d => {
    const box = d.querySelector('#linkbox'), out = d.querySelector('#found');
    let list = [], plans = [];
    const info = i => plans[i] ? planInfo(plans[i]) : describe(list[i]), named = i => esc(plans[i]?.title || list[i].title || L('Beat ohne Titel', 'Untitled beat'));
    const show = () => {
      const res = findBeats(box.value); list = res.filter(r => r.song); plans = list.map(r => r.plan); list = list.map(r => r.song);
      const bad = res.length - list.length;
      let h = '';
      if (!res.length && box.value.trim()) h = `<p class="note">${/bananadrum\.net/i.test(box.value) ? L('In diesem Link steckt kein Beat. In Banana Drum auf „Share“ und dann „generate link!“ tippen und den ganzen Link kopieren.', 'There is no beat in this link. In Banana Drum press “Share”, then “generate link!”, and copy the whole link.') : L('Hier ist kein Banana-Drum-Link zu erkennen.', 'No Banana Drum link found here.')}</p>`;
      if (bad) h += `<p class="note">${bad === 1 ? L('Ein Link ist unvollständig oder beschädigt. Kopiere ihn noch einmal ganz.', 'One link is incomplete or damaged. Copy it again in full.') : L(`${bad} Links sind unvollständig oder beschädigt.`, `${bad} links are incomplete or damaged.`)}</p>`;
      if (list.length === 1) {
        const s = list[0], fits = song.tracks.length && song.ts === s.ts && song.res === s.res && song.length + s.length <= 256;
        h += `<h3>${named(0)}</h3><p>${info(0)}</p><div class="acts"><button class="tb ${add ? 'line' : 'fill'}" data-k="open">${icon('open')}${L('Öffnen', 'Open')}</button><button class="tb ${add ? 'fill' : 'line'}" data-k="next">${icon('next')}${L('Als nächstes Stück', 'As the next piece')}</button>${fits && !plans[0] ? `<button class="tb line" data-k="append">${icon('right')}${L('Als weitere Takte anhängen', 'Append as more bars')}</button>` : ''}<button class="tb line" data-k="keep">${icon('save')}${L('Nur in „Meine Beats“', 'Only save to My beats')}</button></div>`;
      } else if (list.length) h += `<h3>${list.length} Beats</h3><div class="list">${list.map((s, i) => `<div class="li"><button data-n="${i}">${named(i)}<small>${info(i)}</small></button></div>`).join('')}</div><div class="acts"><button class="tb fill" data-k="next">${icon('next')}${L('Alle der Reihe nach anhängen', 'Add all of them in a row')}</button><button class="tb line" data-k="keep">${icon('save')}${L('Alle in „Meine Beats“ speichern', 'Save all to My beats')}</button></div>`;
      out.innerHTML = h;
    };
    box.value = text; box.oninput = show; show();
    if (!text) box.focus();
    out.onclick = e => {
      const k = e.target.closest('[data-k]')?.dataset.k, n = e.target.closest('[data-n]')?.dataset.n;
      const at = n ?? 0;
      if (k === 'next') { closeDialog(); addPieces(list.flatMap((s, i) => plans[i]?.items || [P.item(s, { gap: { k: 'count', s: 2 } })])); return; }
      if (k === 'open' || n !== undefined) { openPlan(plans[at] || P.newPlan(list[at])); closeDialog(); toast(L('Geöffnet. Rückgängig holt den vorigen Beat zurück.', 'Opened. Undo brings your previous beat back.')); }
      if (k === 'append') { edit(s => M.appendSong(s, list[0])); closeDialog(); toast(L('Angehängt', 'Appended')); }
      if (k === 'keep') { list.forEach((s, i) => lib.save(plans[i] ? planQuery(plans[i]) : ownQuery(s))); libDialog(); }
    };
  });
}

// What lands in a chat: the title, and the link below it.
const message = (title, link) => title ? `${title}\n\n${link}` : link;
// A set list: one short row per piece, below that one link for everything.
function shareSet() {
  const full = q => embedded ? q.slice(1) : BASE.href + q, whole = full(currentQuery()), kind = embedded ? L('Baque-Code', 'Baque code') : 'Baque';
  const rows = plan.items.map((x, i) => ({ x, i })).filter(({ x }) => !x.trans);
  dialog(`<h2>${L('Auftritt teilen', 'Share this set')}</h2>
    <h3>${L('Einzelne Stücke', 'Single pieces')}</h3><p>${L('Tippe an, für welche Seite du den Link kopieren willst.', 'Choose which site to copy the link for.')}</p>
    <div class="shl">${rows.map(({ i }) => `<div><span>${numberOf(i)}. ${esc(nameAt(i))}</span><button class="tb rainbow" data-one="${i}" data-c="own" aria-label="${esc(nameAt(i))}: ${kind}">${icon('copy')}${kind}</button><button class="tb banana" data-one="${i}" data-c="banana" aria-label="${esc(nameAt(i))}: Banana Drum">${icon('copy')}Banana Drum</button></div>`).join('')}</div>
    <h3>${L('Ganzer Auftritt', 'Whole set')}</h3><p>${L('Ein Link mit allen Stücken und Übergängen. Er öffnet sich nur in Baque.', 'One link with all pieces and transitions. It opens in Baque only.')}</p>
    <div class="acts"><button class="tb rainbow" data-c="all">${icon('copy')}${embedded ? L('Code kopieren', 'Copy code') : L('Link kopieren', 'Copy link')}</button>${navigator.share && !embedded ? `<button class="tb line" data-sh>${icon('share')}${L('Senden', 'Send')}</button>` : ''}</div>
    <div class="link" id="l-any" hidden></div>
    <h3>${L('Als Datei', 'As a file')}</h3><div class="acts">${fileButtons()}</div>`, d => {
    d.onclick = async e => {
      const c = e.target.closest('[data-c]'), f = e.target.closest('[data-f]'), box = d.querySelector('#l-any');
      if (c) {
        const one = c.dataset.one && plan.items[c.dataset.one].song, link = !one ? whole : c.dataset.c === 'own' ? full(ownQuery(one)) : bananaLink(one), ok = await copyText(message(one ? one.title : plan.title || L('Auftritt', 'Set'), link));
        copied(c, ok); box.hidden = ok;
        if (!ok) { box.textContent = link; getSelection().selectAllChildren(box); }
        toast(!ok ? L('Kopieren wurde blockiert. Der Link ist markiert, kopiere ihn von Hand.', 'Copying was blocked. The link is selected, copy it by hand.') : one ? L(`Link zu „${nameAt(+c.dataset.one)}“ kopiert`, `Link to “${nameAt(+c.dataset.one)}” copied`) : L('Link zum ganzen Auftritt kopiert', 'Link to the whole set copied'));
      }
      if (e.target.closest('[data-sh]')) navigator.share({ text: message(plan.title || L('Auftritt', 'Set'), whole) }).catch(() => {});
      if (f) exportDialog(f.dataset.f);
    };
  });
}
function shareDialog() {
  if (many()) return shareSet();
  const q = currentQuery(), ext = extTracks(song), own = embedded ? q.slice(1) : BASE.href + q;
  const banana = bananaLink(song);
  const part = (h, p, link, k) => `<h3>${h}</h3><p>${p}</p><div class="link" id="l-${k}">${esc(link)}</div><div class="acts"><button class="tb ${k === 'own' ? 'rainbow' : 'banana'}" data-c="${k}">${icon('copy')}${L('Kopieren', 'Copy')}</button>${navigator.share && !embedded ? `<button class="tb line" data-sh="${k}">${icon('share')}${L('Senden', 'Send')}</button>` : ''}${k === 'banana' ? `<a class="tb line" href="${esc(link)}" target="_blank" rel="noopener" style="color:inherit;text-decoration:none">${L('In Banana Drum öffnen', 'Open in Banana Drum')}</a>` : ''}</div>`;
  const a = part('Banana Drum', (L('Öffnet sich auf bananadrum.net und lässt sich auch hier wieder einfügen. Lautstärken und Groove-Gefühl sind nicht dabei.', 'Opens on bananadrum.net and can be pasted back in here. Volumes and groove feel are not included.')) + (ext.length ? `</p><p class="note">${L('Nicht enthalten, weil Banana Drum sie nicht kennt: ', 'Left out because Banana Drum does not have them: ')}${ext.map(nameOf).map(esc).join(', ')}` : ''), banana, 'banana');
  const b = embedded ? part(L('Baque-Code', 'Baque code'), L('Enthält alles, auch Lautstärken, Groove und Zusatzinstrumente. In Baque unter „Link öffnen“ einfügen.', 'Contains everything, including volumes, groove and extra instruments. Paste it into “Open link” in Baque.'), own, 'own')
    : part('Baque', L('Enthält alles, auch Lautstärken, Groove und Zusatzinstrumente. Alles steckt im Link selbst.', 'Contains everything, including volumes, groove and extra instruments. Everything is inside the link itself.'), own, 'own');
  dialog(`<h2>${L('Beat teilen', 'Share this beat')}</h2>${embedded ? a + b : b + a}<h3>${L('Als Datei', 'As a file')}</h3><div class="acts">${fileButtons()}</div>`, d => {
    d.onclick = async e => {
      const c = e.target.closest('[data-c]'), s = e.target.closest('[data-sh]'), f = e.target.closest('[data-f]');
      if (c) {
        const ok = await copyText(message(song.title, c.dataset.c === 'own' ? own : banana));
        copied(c, ok);
        const box = d.querySelector(`#l-${c.dataset.c}`);
        if (ok) { box.classList.remove('flash'); box.offsetWidth; box.classList.add('flash'); } else getSelection().selectAllChildren(box);
        toast(ok ? L('Link kopiert', 'Link copied') : L('Kopieren wurde blockiert. Der Link ist markiert, kopiere ihn von Hand.', 'Copying was blocked. The link is selected, copy it by hand.'));
      }
      if (s) navigator.share({ text: message(song.title, s.dataset.sh === 'own' ? own : banana) }).catch(() => {});
      if (f) exportDialog(f.dataset.f);
    };
  });
}
const fileButtons = () => `<button class="tb line" data-f="sheet">${icon('print')}${L('Drucken, PDF, JPG', 'Print, PDF, JPG')}</button><button class="tb line" data-f="mp3">${icon('note')}MP3</button>${embedded ? '' : `<button class="tb line" data-f="wav">${icon('note')}WAV</button><button class="tb line" data-f="mid">${icon('file')}MIDI</button>`}`;
const fileName = (ext, whole) => ((whole ? plan.title || L('Auftritt', 'Set') : song.title) || 'beat').replace(/[^\p{L}\p{N} _-]+/gu, '').trim().slice(0, 80).replace(/^$/, 'beat') + '.' + ext;

function exportDialog(kind) {
  if (kind === 'sheet') return sheetDialog();
  if (kind === 'mid') return saveFile(() => toMidi(song), 'mid');
  dialog(`<h2>${L('Als Audio speichern', 'Save as audio')}</h2>${many() ? `<label class="mi"><input type="checkbox" id="whole" checked>${L('Ganzer Auftritt', 'Whole set')}</label>` : ''}<label class="sl" ${many() ? 'hidden' : ''}>${L('Durchläufe', 'Repeats')}<output>2</output><input type="range" id="loops" min="1" max="16" value="2"></label><p id="len"></p><label class="mi"><input type="checkbox" id="wclick">${L('Mit Metronom', 'With metronome')}</label><div class="acts"><button class="tb fill" id="go">${icon('note')}${L(`${kind.toUpperCase()} erstellen`, `Create ${kind.toUpperCase()}`)}</button><progress id="prog" max="1" value="0" hidden></progress></div>`, d => {
    const r = d.querySelector('#loops'), go = d.querySelector('#go'), pr = d.querySelector('#prog');
    const w = d.querySelector('#whole'), list = () => w?.checked ? here().items : [P.item(song, { reps: +r.value })];
    const bar = () => w?.checked ? P.planSecs(plan.items) : P.pieceSecs({ song: { ...song, set: { ...song.set, speed: 100 } }, reps: +r.value });
    if (w) w.onchange = () => { r.parentNode.hidden = w.checked; len(); };
    const len = () => { r.previousElementSibling.textContent = r.value; const s = Math.round(bar()); d.querySelector('#len').textContent = L('Länge etwa ', 'Length about ') + `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
    r.oninput = len; len();
    let blob;
    go.onclick = async () => {
      if (blob) return saveFile(() => blob, kind, w?.checked);
      go.disabled = true; pr.hidden = false; r.disabled = true; if (w) w.disabled = true;
      try {
        const buf = await renderAudio(list(), { click: d.querySelector('#wclick').checked, relative: !!w?.checked });
        blob = kind === 'wav' ? toWav(buf) : await toMp3(buf, BASE, v => { pr.value = v; });
        pr.value = 1; go.disabled = false; go.innerHTML = `${icon('save')}${L('Datei speichern', 'Save file')}`;
        if (!embedded) saveFile(() => blob, kind, w?.checked);
      } catch (err) { console.error(err); toast(L('Das Erstellen hat nicht geklappt. Versuche weniger Durchläufe.', 'That did not work. Try fewer repeats.')); go.disabled = false; r.disabled = false; if (w) w.disabled = false; pr.hidden = true; }
    };
  });
}
async function saveFile(make, ext, whole) {
  try { if (await save(fileName(ext, whole), make())) toast(L('Datei gespeichert', 'File saved')); } catch (e) { console.warn(e); toast(L('Speichern ist in dieser Ansicht nicht möglich', 'Saving is not possible in this view')); }
}

function sheetDialog() {
  dialog(`<h2>${L('Drucken, PDF, JPG', 'Print, PDF, JPG')}</h2>${many() ? `<label class="mi"><input type="checkbox" id="whole" checked>${L('Ganzer Auftritt mit Ablaufplan', 'Whole set with running order')}</label>` : ''}<label class="mi"><input type="checkbox" id="plain">${L('Ohne Farbe, spart Tinte', 'No colour, saves ink')}</label><div id="sheets" aria-busy="true"></div><div class="acts"><button class="tb fill" data-x="pdf">${icon('file')}PDF</button><button class="tb line" data-x="jpg">${icon('image')}JPG${many() ? L(' (nur dieses Stück)', ' (this piece only)') : ''}</button><button class="tb line" data-x="print">${icon('print')}${L('Drucken', 'Print')}</button></div>`, d => {
    const box = d.querySelector('#sheets'), plain = d.querySelector('#plain');
    let sheets = [];
    const w = d.querySelector('#whole');
    let run = 0;
    const show = async () => {
      const my = ++run, o = { plain: plain.checked }, list = [];
      if (w?.checked) { const { items } = here(); list.push(...await drawPlan(plan.title || L('Auftritt', 'Set list'), items.map((x, i) => ({ nr: x.trans ? '' : numberOf(i), name: nameAt(i), song: x.song, reps: x.reps, at: P.clock(P.starts(items)[i]), secs: secsText(P.pieceSecs(x)), gap: i < items.length - 1 && !items[i + 1].trans && !x.trans ? gapText(x.gap) : '' })), totalText(P.planSecs(items)))); for (const [i, x] of items.entries()) if (!isEmpty(x.song)) list.push(...await drawSheets({ ...x.song, title: `${x.trans ? '' : `${numberOf(i)}. `}${nameAt(i)}${x.reps > 1 ? ` (${x.reps}×)` : ''}` }, o)); }
      else list.push(...await drawSheets(song, o));
      if (my !== run) return; sheets = list; box.replaceChildren(...list); box.removeAttribute('aria-busy'); };
    plain.onchange = show; if (w) w.onchange = show; show();
    d.addEventListener('click', async e => {
      const b = e.target.closest('[data-x]'), x = b?.dataset.x;
      if (!x || !sheets.length) return;
      b.disabled = true;
      try {
        if (x === 'print') { if (!await printSheets(sheets)) toast(L('Drucken ist hier blockiert. Speichere das PDF und drucke es.', 'Printing is blocked here. Save the PDF and print that.')); }
        else { const f = x === 'pdf' ? await toPdf(sheets) : await toJpg(song, { plain: plain.checked }); await saveFile(() => f, x, x === 'pdf' && w?.checked); }
      } catch (err) { console.error(err); toast(L('Das hat nicht geklappt. Versuche es noch einmal.', 'That did not work. Try again.')); }
      b.disabled = false;
    });
  });
}

// ---- account ----

const LOGIN_FAIL = e => ({
  UNKNOWN: L('Zu diesem Namen und Passwort gibt es kein Konto. Prüfe beides, auch Groß- und Kleinschreibung im Passwort.', 'There is no account for this name and password. Check both, including upper and lower case in the password.'),
  OFFLINE: L('Die Speicher sind gerade nicht erreichbar. Prüfe dein Internet und versuche es noch einmal.', 'The storage cannot be reached right now. Check your internet and try again.'),
}[e.code] || L('Das hat nicht geklappt. Versuche es später noch einmal.', 'That did not work. Try again later.'));
function accountDialog(create = false) {
  const a = account();
  if (a) return dialog(`<h2>${L('Konto', 'Account')}</h2><p><strong>${esc(a.name)}</strong><br>${lib.state.synced ? L('Deine gespeicherten Beats sind auf allen Geräten gleich.', 'Your saved beats are the same on all devices.') : L('Gerade nicht abgeglichen. Das wird automatisch nachgeholt.', 'Not in step right now. This is caught up automatically.')}</p><div class="acts"><button class="tb fill" id="out">${L('Abmelden', 'Sign out')}</button></div>
    <details><summary>${L('Konto leeren', 'Empty the account')}</summary><p>${L('Löscht alle Beats in diesem Konto, auf allen Geräten.', 'Deletes all beats in this account, on all devices.')}</p><p class="note" hidden></p><button class="tb line bad" id="wipe">${L('Alle Beats löschen', 'Delete all beats')}</button></details>`, d => {
    const leave = msg => { lib.forget(a.uid); lid = null; signOut(); saveNow(); drawNav(); closeDialog(); toast(msg); };
    d.querySelector('#out').onclick = async e => { e.target.disabled = true; saveNow(); await lib.sync(); leave(L('Abgemeldet', 'Signed out')); };
    d.querySelector('#wipe').onclick = async e => { e.target.disabled = true; try { saveNow(); await lib.sync(); await lib.wipe(); leave(L('Konto geleert und abgemeldet', 'Account emptied and signed out')); } catch (err) { const n = d.querySelector('.note'); n.hidden = false; n.textContent = LOGIN_FAIL(err); e.target.disabled = false; } };
  });
  create = create === true;
  dialog(`<h2>${create ? L('Neues Konto', 'New account') : L('Anmelden', 'Sign in')}</h2><p>${create ? L('Denk dir einen Namen und ein Passwort aus. Eine E-Mail brauchst du nicht.', 'Make up a name and a password. No email needed.') : L('Dann sind deine gespeicherten Beats auf allen Geräten da.', 'Then your saved beats are on all your devices.')}</p>
    <form><label>${L('Name', 'Name')}<input name="user" autocomplete="username" autocapitalize="none" minlength="3" maxlength="60" required></label><label>${L('Passwort', 'Password')}<input type="password" name="pw" autocomplete="${create ? 'new' : 'current'}-password" minlength="8" maxlength="200" required></label><label class="mi"><input type="checkbox" id="showpw">${L('Passwort zeigen', 'Show password')}</label>
    ${create ? `<p>${L('Schreib dir beides auf. Ein vergessenes Passwort kann niemand zurücksetzen. Nimm eins, das du sonst nirgends benutzt.', 'Write both down. Nobody can reset a forgotten password. Use one you use nowhere else.')}</p>` : ''}<p class="note" hidden></p><div class="acts"><button class="tb fill" id="go">${create ? L('Konto anlegen', 'Create account') : L('Anmelden', 'Sign in')}</button></div></form><button class="lnk" id="other">${create ? L('Ich habe schon ein Konto', 'I already have an account') : L('Neues Konto anlegen', 'Create a new account')}</button>`, d => {
    const f = d.querySelector('form'), n = d.querySelector('.note'), go = d.querySelector('#go');
    d.querySelector('#showpw').onchange = e => { f.pw.type = e.target.checked ? 'text' : 'password'; };
    d.querySelector('#other').onclick = () => accountDialog(!create);
    f.onsubmit = async e => {
      e.preventDefault();
      const label = go.textContent; go.disabled = true; go.textContent = L('Einen Moment …', 'One moment …'); n.hidden = true;
      try { await signIn(f.user.value, f.pw.value, create); drawNav(); if (d.isConnected) closeDialog(); toast(create ? L('Konto angelegt', 'Account created') : L('Angemeldet', 'Signed in')); lib.sync(); } catch (err) { console.warn(err); n.hidden = false; n.textContent = LOGIN_FAIL(err); go.disabled = false; go.textContent = label; }
    };
  });
}

// ---- library ----

function keepPlan() {
  const id = lib.save(currentQuery(), lid);
  if (id) lid = id;
  toast(id ? L('Gespeichert. Änderungen werden ab jetzt mitgespeichert.', 'Saved. Changes are kept from now on.') : L('Der Browser erlaubt hier kein Speichern', 'The browser does not allow saving here'));
  saveNow();
}
let libAdd = false;
function libDialog(add = libAdd) {  // add: what is chosen joins the set list instead of replacing it
  libAdd = add === true;
  const l = lib.list().map(x => ({ ...x, ...findBeats(x.q)[0] })).filter(x => x.song);
  dialog(`<h2>${libAdd ? L('Nächstes Stück wählen', 'Choose the next piece') : L('Meine Beats', 'My beats')}</h2><p data-lib>${account() ? (lib.state.synced ? L('Auf allen Geräten gleich, auf denen du angemeldet bist.', 'The same on every device you are signed in on.') : L('Gerade nicht mit deinem Konto abgeglichen. Das wird automatisch nachgeholt.', 'Not in step with your account right now. This is caught up automatically.')) : L('Gespeichert in diesem Browser.', 'Saved in this browser.')}${!account() && hasLogin ? ` <button class="lnk" data-k="login">${L('Anmelden, damit sie auf allen Geräten da sind', 'Sign in to have them on all devices')}</button>` : ''}</p>
    ${libAdd ? '' : `<div class="acts"><button class="tb fill" data-k="save">${icon('save')}${lid ? L('Gespeichert', 'Saved') : many() ? L('Diesen Auftritt speichern', 'Save this set') : L('Diesen Beat speichern', 'Save this beat')}</button>${lid ? `<button class="tb line" data-k="copy">${icon('dup')}${L('Als Kopie speichern', 'Save as a copy')}</button>` : ''}<button class="tb line" data-k="new">${icon('plus')}${L('Neuer Beat', 'New beat')}</button>${l.length ? `<button class="tb line" data-k="links">${icon('copy')}${L('Alle Links kopieren', 'Copy all links')}</button>` : ''}</div>`}
    ${l.length ? `<h3>${L('Gespeichert', 'Saved')}</h3><div class="list">${l.map((x, i) => `<div class="li"><button data-n="${i}">${esc(x.plan ? x.plan.title || L('Auftritt', 'Set') : x.song.title || L('Beat ohne Titel', 'Untitled beat'))}<small>${x.plan ? planInfo(x.plan) : describe(x.song)} · ${new Date(x.at).toLocaleDateString(lang)}</small></button>${libAdd ? '' : `<button class="tb" data-del="${i}" aria-label="${L('Löschen', 'Delete')}">${icon('trash')}</button>`}</div>`).join('')}</div>` : ''}
    ${[[true, L('Leichte Grooves für Einsteiger', 'Easy grooves for beginners')], [false, L('Grooves zum Loslegen', 'Grooves to start from')]].map(([easy, h]) => `<h3>${h}</h3><div class="list">${PRESETS.map((p, i) => !!p.easy !== easy ? '' : `<div class="li"><button data-p="${i}">${p[lang]}<small>${describe(p.make())}</small></button></div>`).join('')}</div>`).join('')}`, d => {
    d.addEventListener('close', () => { libAdd = false; });
    d.onclick = async e => {
      const g = k => e.target.closest(`[data-${k}]`)?.dataset[k], k = g('k'), adding = libAdd;
      if (k === 'save') { keepPlan(); libDialog(); }
      else if (k === 'copy') { saveNow(); lid = null; const more = t => t ? t + L(' (Kopie)', ' (copy)') : ''; if (many()) plan.title = more(plan.title || L('Auftritt', 'Set')); else song.title = more(song.title); keepPlan(); draw(); libDialog(); }
      else if (k === 'login') accountDialog();
      else if (k === 'new') { openSong(M.newSong()); closeDialog(); }
      else if (k === 'links') { const ok = await copyText(l.map(x => message(x.plan ? x.plan.title || L('Auftritt', 'Set') : x.song.title, x.plan || extTracks(x.song).length ? (embedded ? x.q.slice(1) : BASE.href + x.q) : bananaLink(x.song))).join('\n\n\n')); copied(e.target.closest('[data-k]'), ok); toast(ok ? L('Links kopiert', 'Links copied') : L('Kopieren wurde blockiert', 'Copying was blocked')); }
      else if (g('del') !== undefined) { const x = l[g('del')]; lib.remove(x.id); if (lid === x.id) lid = null; libDialog(); }
      else if (g('n') !== undefined) { const x = l[g('n')]; closeDialog(); if (adding) addPieces(x.plan?.items || [P.item(x.song)]); else openPlan(x.plan || P.newPlan(x.song), x.id); }
      else if (g('p') !== undefined) { const x = PRESETS[g('p')].make(); closeDialog(); if (adding) addPieces([P.item(x)]); else openSong(x); }
    };
  });
}

function mixPop(el) {
  const sl = (k, label, v, min, max, unit = ' %', note = '') => `<label class="sl">${label}<output>${v}${unit}</output><input type="range" min="${min}" max="${max}" value="${v}" data-k="${k}" data-u="${unit}">${note ? `<small>${note}</small>` : ''}</label>`;
  const samba = song.feel === 'samba', four = M.stepsPerBeat(song) === 4;
  pop(el, `<h3>${L('Klang', 'Sound')}</h3><div class="sl"><span>${L('Stil', 'Feel')}</span><div class="seg">${[['samba', 'Samba'], ['straight', L('Gerade', 'Straight')]].map(([v, n]) => `<button class="tb" data-feel="${v}" aria-pressed="${song.feel === v}">${n}</button>`).join('')}</div>${four ? '' : `<small>${L('Wirkt nur, wenn ein Schlag vier Felder hat, wie im 4/4.', 'Only has an effect when a beat has four cells, as in 4/4.')}</small>`}</div>
    <div id="amt" ${samba ? '' : 'hidden'}>${sl('swing', L('Samba-Stärke', 'Samba amount'), song.swing, 0, 100)}</div>${sl('volume', L('Gesamtlautstärke', 'Master volume'), song.set.volume, 0, 130)}${sl('human', L('Lebendigkeit', 'Human touch'), song.human, 0, 100, ' %', L('Kleine Unterschiede in Zeit und Lautstärke. 0 spielt exakt.', 'Tiny changes in timing and volume. 0 is exact.'))}
    <hr><h3>${L('Üben', 'Practice')}</h3>${sl('speed', L('Übetempo', 'Practice speed'), opt.speed, 40, 100)}${sl('trainer', L('Schneller pro Durchlauf', 'Faster each round'), opt.trainer, 0, 10, ' bpm')}
    <label class="mi"><input type="checkbox" data-b="follow" ${song.set.follow ? 'checked' : ''}>${L('Ansicht folgt der Musik', 'View follows the music')}</label><p class="hint">${L('Alles hier gilt nur für diesen Beat.', 'Everything here applies to this beat only.')}</p>`, p => {
    p.onclick = e => {
      const f = e.target.closest('[data-feel]')?.dataset.feel; if (!f) return;
      edit(s => { s.feel = f; });
      p.querySelectorAll('[data-feel]').forEach(b => b.setAttribute('aria-pressed', b.dataset.feel === f)); p.querySelector('#amt').hidden = f !== 'samba';
    };
    p.oninput = e => {
      const k = e.target.dataset.k, b = e.target.dataset.b, v = +e.target.value;
      if (b) return setting(b, e.target.checked);
      e.target.previousElementSibling.textContent = v + e.target.dataset.u;
      if (k in song.set) { setting(k, v); player.sync(); } else edit(s => { s[k] = v; }, k);
    };
  });
}

function helpDialog() {
  const k = [[L('Abspielen, stoppen', 'Play, stop'), L('Leertaste', 'Space')], [L('Ganzen Auftritt abspielen', 'Play the whole set'), L('Umschalt+Leertaste', 'Shift+Space')], [L('Schlag durchschalten', 'Cycle stroke'), L('Klick', 'Click')], [L('Schlag direkt wählen', 'Pick a stroke'), L('Rechtsklick', 'Right-click')], [L('Auswählen', 'Select'), L('Ziehen oder Umschalt+Klick', 'Drag or Shift+click')], [L('Reihe auswählen', 'Select a row'), L('Klick auf das Instrument', 'Click the instrument')], [L('Alles auswählen', 'Select all'), mod + 'A'], [L('Kopieren, ausschneiden, einfügen', 'Copy, cut, paste'), `${mod}C  ${mod}X  ${mod}V`], [L('Auswahl verdoppeln', 'Duplicate selection'), mod + 'D'], [L('Auswahl verschieben', 'Move selection'), '← →'], [L('Auswahl leeren', 'Clear selection'), L('Entf', 'Delete')], [L('Polyrhythmus aus Auswahl', 'Polyrhythm from selection'), L('Zahl tippen', 'Type a number')], [L('Polyrhythmen löschen', 'Delete polyrhythms'), L('Alt halten', 'Hold Alt')], [L('Zeiger bewegen, Schlag setzen', 'Move cursor, set stroke'), L('Pfeile, Enter', 'Arrows, Enter')], [L('Werkzeuge', 'Tools'), 'K  S  A'], [L('Schlag 1, 2, 3 … auf das Feld unter der Maus', 'Stroke 1, 2, 3 … on the cell under the mouse'), '1–9'], [L('Feld leeren', 'Clear the cell'), '0'], [L('Auswahl wiederholen', 'Repeat the selection'), 'R'], [L('Metronom', 'Metronome'), 'M'], [L('Auswahl als Schleife', 'Loop the selection'), 'L'], [L('Zoom', 'Zoom'), '+  −'], [L('Rückgängig, wiederholen', 'Undo, redo'), `${mod}Z  ${mod}${mod === '⌘' ? '⇧Z' : 'Y'}`], [L('Beat speichern', 'Save beat'), mod + 'S'], [L('Abbrechen', 'Cancel'), 'Esc']];
  dialog(`<h2>${L('Tasten und Bedienung', 'Keys and controls')}</h2><p>${L('Klick, Umschalt+Klick, Leertaste, Zahlen und Alt funktionieren wie in Banana Drum. Am Handy: Feld gedrückt halten, um auszuwählen, dann ein zweites Feld antippen. Ein Tipp auf eine Taktnummer öffnet das Taktmenü, Ziehen über die Nummern setzt eine Schleife.', 'Click, Shift+click, space, numbers and Alt work as in Banana Drum. On a phone: hold a cell to start selecting, then tap a second one. Tap a bar number for the bar menu, drag across the numbers to loop.')}</p><div class="keys">${k.map(([a, b]) => `<div><span>${a}</span><kbd>${esc(b)}</kbd></div>`).join('')}</div>`);
}
function aboutDialog() {
  dialog(`<h2>${L('Über Baque', 'About Baque')}</h2><p>${L('Farben und Einsteiger-Grooves sind auf die Banda ANIMADA de Samba in Chemnitz abgestimmt. Die Seite ist kein offizielles Angebot der Gruppe; mehr über sie steht auf', 'The colors and beginner grooves are made with Banda ANIMADA de Samba in Chemnitz in mind. This is not an official page of the group; read more about them at')} <a href="https://samba-chemnitz.de/" target="_blank" rel="noopener">samba-chemnitz.de</a>.</p><p>${L('Baque ist ein eigenständiges Projekt und gehört nicht zu Banana Drum. Idee, Link-Format, Instrument-Symbole und die Aufnahmen der elf Grundinstrumente stammen aus', 'Baque is an independent project and is not affiliated with Banana Drum. The idea, link format, instrument icons and the recordings of the eleven core instruments come from')} <a href="https://bananadrum.net" target="_blank" rel="noopener" style="color:inherit">Banana Drum</a>, © 2022 James Stevenson, MIT.</p><p>${L('Zusatzinstrumente', 'Extra instruments')}: Versilian Community Sample Library, CC0. MP3: LAME / lamejs, LGPL. ${L('Schriften', 'Fonts')}: Gabarito, Figtree, OFL. <a href="licenses.txt" target="_blank" rel="noopener" style="color:inherit">${L('Lizenztexte', 'License texts')}</a></p>`);
}
function mainMenu(el) {
  menu(el, [
    ['plus', L('Neuer Beat', 'New beat'), () => { openSong(M.newSong()); }],
    ['list', L('Auftrittsplan', 'Set list'), planDialog],
    ['save', L('In „Meine Beats“ speichern', 'Save to My beats'), keepPlan, { key: mod + 'S' }],
    ['print', L('Drucken, PDF, JPG', 'Print, PDF, JPG'), sheetDialog, { off: isEmpty(song) && !many() }],
    ['note', L('Als MP3 speichern', 'Save as MP3'), () => exportDialog('mp3'), { off: isEmpty(song) && !many() }],
    !embedded && ['note', L('Als WAV speichern', 'Save as WAV'), () => exportDialog('wav'), { off: isEmpty(song) && !many() }],
    !embedded && ['file', many() ? L('Dieses Stück als MIDI speichern', 'Save this piece as MIDI') : L('Als MIDI speichern', 'Save as MIDI'), () => exportDialog('mid'), { off: isEmpty(song) }],
    null,
    ['sun', L('Hell / dunkel', 'Light / dark'), () => { const r = document.documentElement, dark = r.dataset.theme ? r.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches; r.dataset.theme = dark ? 'light' : 'dark'; store.set('baque.theme', r.dataset.theme); }],
    ['lang', L('English', 'Deutsch'), () => { setLang(lang === 'de' ? 'en' : 'de'); build(); }],
    ['help', L('Tasten und Bedienung', 'Keys and controls'), helpDialog, { key: '?' }],
    ['book', L('Über Baque', 'About Baque'), aboutDialog],
  ]);
}

// ---- actions ----

const zoom = d => { song.set.zoom = Math.max(18, Math.min(76, Math.round(W() * (d > 0 ? 1.18 : 1 / 1.18)))); autosave(); drawRows(); };
const setTool = t => { tool = t; deselect(); draw(); };
function loopSel() {
  if (opt.loop) opt.loop = null;
  else if (sel) { const s = M.stepsPerBar(song); opt.loop = [Math.floor(sel.t0 / s), Math.ceil(sel.t1 / s - 1e-6)]; }
  else return toast(L('Ziehe über die Taktnummern oder wähle etwas aus', 'Drag across the bar numbers or select something'));
  drawRows();
}
const actions = {
  account: () => accountDialog(), count: () => { setting('countIn', !opt.countIn); drawTransport(); },
  play: () => togglePlay(), playall: () => player.show ? togglePlay() : togglePlay(0, true), addpiece: addPieceMenu, plan: () => planDialog(), undo, redo, add: addDialog, lib: () => libDialog(false), share: shareDialog, import: () => importDialog(), menu: mainMenu, mix: mixPop, tap,
  metro: () => { setting('click', !opt.click); drawTransport(); }, zin: () => zoom(1), zout: () => zoom(-1),
  copy: copySel, cut: cutSel, paste: pasteSmart, dup: duplicateSel, repeat: repeatMenu, fill: fillSel,
  poly: () => { polyOpen = true; drawFoot(); $('#polyn').focus(); }, polygo: () => makePoly($('#polyn').value), polyno: () => { polyOpen = ''; drawFoot(); },
  clearsel: () => { edit(() => clearBox(sel)); deselect(); }, cancel: () => { pasteArmed = false; deleteMode = false; deselect(); drawRows(); },
  delpoly: () => { deleteMode = true; draw(); },
  clearall: el => menu(el, [['clear', L('Ja, alle Schläge löschen', 'Really, clear all sounds'), () => edit(s => s.tracks.forEach(clearTrack)), { bad: true }]]),
};
document.addEventListener('click', e => {
  const el = e.target.closest('button'); if (!el) return;
  const d = el.dataset;
  if (d.do) return actions[d.do]?.(el);
  if (d.go) return +d.go === plan.at && el.closest('.pc') ? pieceMenu(el, plan.at) : visit(+d.go);
  if (d.pm) return pieceMenu(el, +d.pm);
  if (d.gap) return gapMenu(el, +d.gap);
  if (d.pg) { const p = $('#plan .pcs'); return p.scrollBy({ left: d.pg * Math.max(220, p.clientWidth * 0.8), behavior: 'smooth' }); }
  if (d.tool) return setTool(d.tool);
  if (d.brush) { const t = song.tracks[brushRow]; brush[t.inst] = d.brush; player.preview(t, d.brush); return drawFoot(); }
  if (d.step) { const [id, x] = d.step.split(':'); return setters[id][0](setters[id][1]() + +x); }
  if (d.p && el.classList.contains('px')) return edit(s => s.tracks.forEach(t => M.removePoly(t, +d.p)));
  if (el.classList.contains('rb')) { if (!rdrag?.moved) barMenu(el, +d.b); return; }
  if (d.h) {
    const r = order.findIndex(o => o.head.contains(el)), t = song.tracks[r];
    if (d.h === 'solo' || d.h === 'mute') { t[d.h] = !t[d.h]; player.sync(); drawRows(); }
    if (d.h === 'more') trackMenu(el, r);
    if (d.h === 'pick') { brushRow = r; if (e.shiftKey && sel) { sel = { a: Math.min(sel.a, r), b: Math.max(sel.b, r), t0: 0, t1: M.totalSteps(song) }; } else sel = { a: r, b: r, t0: 0, t1: M.totalSteps(song) }; anchor = { r: sel.a, t: 0, d: 1 }; reselect(); }
  }
});
$('#title').addEventListener('input', e => edit(s => { s.title = e.target.value; }, 'title'));
$('#title').addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === 'Escape') e.target.blur(); });
$('#foot').addEventListener('keydown', e => { if (e.target.id === 'polyn' && e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); makePoly(e.target.value); } });
grid.addEventListener('wheel', e => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); zoom(-e.deltaY); } }, { passive: false });

// ---- keyboard ----

let altDown = false;
addEventListener('keydown', e => {
  const typing = /INPUT|TEXTAREA|SELECT/.test(e.target.tagName) && !/range|checkbox/.test(e.target.type), k = e.key, cmd = e.ctrlKey || e.metaKey;
  if (document.querySelector('dialog[open]')) { if (k === 'Escape') { e.preventDefault(); closeDialog(); } return; }
  if (k === 'Escape') { if (closePop()) return; if (typing) e.target.blur(); return actions.cancel(); }
  if (k === ' ' && !(typing && (e.target.id === 'title' || e.target.tagName === 'TEXTAREA'))) { e.preventDefault(); if (!e.repeat) { if (e.shiftKey && many()) actions.playall(); else togglePlay(); } return; }
  if (typing) return;
  if (cmd) {
    const c = k.toLowerCase();
    const f = { z: () => e.shiftKey ? redo() : undo(), y: redo, c: () => sel && copySel(), x: () => sel && cutSel(), d: duplicateSel, s: keepPlan, a: () => { if (song.tracks.length) { sel = { a: 0, b: song.tracks.length - 1, t0: 0, t1: M.totalSteps(song) }; anchor = { r: 0, t: 0, d: 1 }; reselect(); } } }[c];
    if (f && !(c === 'c' && !sel)) { e.preventDefault(); f(); }
    return;
  }
  if (k === 'Alt') { e.preventDefault(); if (!altDown && song.tracks.some(t => t.polys.length)) { altDown = true; sel = null; deleteMode = true; draw(); } return; }
  if (k === 'Delete' || k === 'Backspace') { e.preventDefault(); if (sel) return actions.clearsel(); const h = cursorCell(); if (h) setStroke(h.r, h.c, '0'); return; }
  if (/^\d$/.test(k)) {
    if (sel) { e.preventDefault(); polyOpen = k; drawFoot(); const i = $('#polyn'); i.focus(); i.setSelectionRange(1, 1); return; }
    const pick = $('#pop .picks'); if (pick) { (k === '0' ? pick.lastElementChild : pick.querySelectorAll('.pick:not(.none)')[k - 1])?.click(); return; }
    const h = cursor?.show ? cursorCell() : hover ? locate(...mouse) : cursorCell(); if (!h) return;
    const { inst } = song.tracks[h.r], { strokes } = byId[inst], st = strokes[k - 1];
    if (k !== '0' && !st) return toast(L(`${nameOf(song.tracks[h.r])} hat nur ${strokes.length} ${strokes.length === 1 ? 'Schlag' : 'Schläge'}`, `${nameOf(song.tracks[h.r])} has only ${strokes.length} ${strokes.length === 1 ? 'stroke' : 'strokes'}`));
    if (st) brush[inst] = st.id;
    setStroke(h.r, h.c, st ? st.id : '0');
    return;
  }
  if (k.startsWith('Arrow') && !e.target.closest('#pop')) { e.preventDefault(); return arrow(k.slice(5), e.shiftKey); }
  if (k === 'Enter' && e.target.tagName !== 'BUTTON') { const h = cursorCell(); if (h) cycle(h.r, h.c); return; }
  if (k === '+' || k === '=') zoom(1);
  if (k === '-') zoom(-1);
  if (k === 'm') actions.metro();
  if (k === 'e') actions.count();
  if (k === 'l') loopSel();
  if (k === 'r' && sel) repeatMenu($('#foot [data-do=repeat]'));
  const tl = { k: 'click', s: 'pen', a: 'select' }[k]; if (tl) setTool(tl);
  if (k === '?') helpDialog();
});
addEventListener('keyup', e => { if (e.key === 'Alt' && altDown) { altDown = false; deleteMode = false; draw(); } });
addEventListener('blur', () => { if (altDown) { altDown = false; deleteMode = false; draw(); } });
const cursorCell = () => { if (!cursor || !order[cursor.r]) return null; const c = order[cursor.r].cells.find(c => cursor.t >= c.t - 1e-6 && cursor.t < c.t + c.d - 1e-6); return c && { r: cursor.r, c }; };
function arrow(dir, shift) {
  if (!order.length) return;
  if (sel && !shift && !cursor?.show) { if (dir === 'Left' || dir === 'Right') moveSel(dir === 'Left' ? -1 : 1); return; }
  const h = cursorCell() || { r: 0, c: order[0].cells[0] };
  let { r, c } = h;
  if (cursor?.show) {
    if (dir === 'Up' || dir === 'Down') { r = Math.max(0, Math.min(order.length - 1, r + (dir === 'Up' ? -1 : 1))); c = order[r].cells.find(x => c.t >= x.t - 1e-6 && c.t < x.t + x.d - 1e-6); }
    else { const i = order[r].cells.indexOf(c) + (dir === 'Left' ? -1 : 1); c = order[r].cells[i] || c; }
  }
  if (shift) { if (!sel) anchor = spot(h); selectBox(anchor, { r, t: c.t, d: c.d }); } else { sel = null; anchor = null; }
  cursor = { r, t: c.t, show: true };
  slide.hold();
  const x = c.t * W(), view = grid.clientWidth - order[0].head.offsetWidth;
  if (x < grid.scrollLeft) grid.scrollLeft = x - W(); else if (x + c.d * W() > grid.scrollLeft + view) grid.scrollLeft = x + W() * 2 - view;
  reselect();
}
grid.addEventListener('pointerdown', () => { if (cursor) cursor.show = false; }, true);

// ---- start ----

function build() { document.documentElement.lang = lang; drawNav(); buildTransport(); delete $('#play').dataset.on; draw(); }

function firstPlan() {
  const linked = findBeats(location.search)[0];
  let mine = null;
  try { mine = sessionStorage.getItem('baque.current'); } catch { /* storage blocked */ }
  const cur = mine || store.get('baque.current') || '', [q, tail = ''] = cur.split(' #'), last = findBeats(q)[0], [id, at] = tail.split('#');
  const known = id && lib.get(id) ? id : null, made = f => f.plan || P.newPlan(f.song);
  if (linked) {
    try { history.replaceState(null, '', location.pathname); } catch { /* sandboxed */ }
    if (linked.song) {
      if (last?.song && !(last.plan ? false : isEmpty(last.song)) && q !== (linked.plan ? planQuery(linked.plan) : ownQuery(linked.song))) lib.save(q, known);  // never lose unfinished work
      return [made(linked)];
    }
    setTimeout(() => toast(L('Der Link ist unvollständig oder beschädigt', 'This link is incomplete or damaged')), 600);
  }
  return last?.song ? [made(last), known, +at || 0] : [P.newPlan(PRESETS[0].make())];
}
if (store.get('baque.theme') && !document.documentElement.dataset.theme) document.documentElement.dataset.theme = store.get('baque.theme');
buildTransport();
setPlan(...firstPlan());
build();
lib.sync();
requestAnimationFrame(frame);
addEventListener('resize', () => { drawRows(); drawNext(); pageStrip(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden && player.playing) player.wake(); });
$('#loadmsg').textContent = L('Instrumente werden geladen', 'Loading instruments');
loadSamples(player.ctx, BASE, v => { $('#loadbar').value = v; }).then(failed => {
  $('#loading').remove();
  if (failed) toast(L(`${failed} Klänge konnten nicht geladen werden. Lade die Seite neu.`, `${failed} sounds could not be loaded. Reload the page.`));
});
if (new URLSearchParams(location.search).has('debug')) Object.assign(window, { baque: { get song() { return song; }, get plan() { return here(); }, get lid() { return lid; }, currentQuery, player, M, P, renderAudio: (s, o = {}) => renderAudio([P.item(s, { reps: o.loops || 1 })], o), renderPlan: renderAudio, PRESETS } });
