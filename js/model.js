// Pure data model. A song is plain JSON; every edit below mutates the song it is given.
//
// A track holds `notes` (one stroke id per grid step, '0' = rest) and `polys`, in the order they were created.
// A polyrhythm replaces everything from `start` to `end` with its own evenly spaced notes. Both ends are
// refs [polyId, index]; polyId 0 is the base grid, so polyrhythms can nest. Semantics follow Banana Drum.
import { byId } from './instruments.js';

let lastId = Date.now();
export const newId = () => ++lastId;
export const METERS = { '4/4': [16, '1/4'], '6/8': [8, '3/8'], '5/4': [8, '1/2'], '7/8': [8, '1/2'], '3/4': [16, '1/4'], '2/4': [16, '1/4'], '12/8': [8, '3/8'], '9/8': [8, '3/8'] };
export const MAX_STEPS = 8192;

export const stepsPerBar = s => { const [a, b] = s.ts.split('/').map(Number); return a * s.res / b; };
export const totalSteps = s => stepsPerBar(s) * s.length;
export function stepsPerBeat(s) {
  const [a, b] = s.ts.split('/').map(Number);
  if (b === 8 && a % 3 === 0) return 3 * s.res / 8;
  return Math.max(1, s.res / b);
}

export const newTrack = (inst, n) => ({ id: newId(), inst, notes: Array(n).fill('0'), polys: [], vol: 100, pan: 0, mute: false, solo: false });
export const SETTINGS = { click: false, countIn: false, volume: 100, speed: 100, trainer: 0, follow: true, zoom: 0 };
export const newSong = () => ({ title: '', ts: '4/4', tempo: 110, length: 2, pulse: '1/4', res: 16, feel: 'samba', swing: 50, human: 0, set: { ...SETTINGS }, tracks: [] });

export function sortTracks(song) { song.tracks.sort((a, b) => byId[a.inst].order - byId[b.inst].order); }

// Visible notes in playing order, looking only at the first `upto` polyrhythms.
export function* walk(track, upto = track.polys.length) {
  const starts = new Map(), polys = new Map();
  for (let k = 0; k < upto; k++) {
    const p = track.polys[k], key = p.start.join(':');
    polys.set(p.id, p);
    if (!starts.has(key)) starts.set(key, p);
  }
  let p = null, i = 0;
  while (i < (p ? p.notes : track.notes).length) {
    const q = starts.get(`${p ? p.id : 0}:${i}`);
    if (q) { p = q; i = 0; continue; }
    yield { p, i };
    while (p && i === p.notes.length - 1) { const e = p.end; p = e[0] ? polys.get(e[0]) : null; i = e[1]; }
    i++;
  }
}

// Visible notes with time and duration, both measured in grid steps.
export function layout(track) {
  const total = track.notes.length, times = new Map();
  const at = (p, i) => p ? times.get(p.id)[i] : i;
  track.polys.forEach((P, k) => {
    let found = false, end = total;
    for (const n of walk(track, k + 1)) {
      if (n.p === P) found = true;
      else if (found) { end = at(n.p, n.i); break; }
    }
    const [sp, si] = P.start, t0 = sp ? times.get(sp)[si] : si;
    times.set(P.id, P.notes.map((_, i) => t0 + (end - t0) * i / P.notes.length));
  });
  const cells = [...walk(track)].map(({ p, i }) => ({ pid: p ? p.id : 0, i, t: at(p, i), s: (p ? p.notes : track.notes)[i] }));
  cells.forEach((c, k) => { c.d = (cells[k + 1]?.t ?? total) - c.t; });
  return cells;
}

export const polyById = (track, id) => track.polys.find(p => p.id === id);
export function setNote(track, pid, i, s) { (pid ? polyById(track, pid).notes : track.notes)[i] = s; }

// First and last base-grid step a polyrhythm covers.
export function baseRange(track, p) {
  let a = p.start, b = p.end;
  while (a[0]) a = polyById(track, a[0]).start;
  while (b[0]) b = polyById(track, b[0]).end;
  return [a[1], b[1]];
}

export function addPoly(track, start, end, n) { track.polys.push({ id: newId(), start, end, notes: Array(n).fill('0') }); }
export function isShrouded(track, id) { return track.polys.some(p => p.start[0] === id || p.end[0] === id); }
export function removePoly(track, id) {
  const gone = new Set([id]);
  track.polys = track.polys.filter(p => {
    if (gone.has(p.id) || gone.has(p.start[0]) || gone.has(p.end[0])) { gone.add(p.id); return false; }
    return true;
  });
}

// Move base notes to new positions; polyrhythms that lose an end disappear.
function remap(track, len, f) {
  const notes = Array(len).fill('0'), ok = new Set();
  const m = i => { const j = f(i); return j >= 0 && j < len ? j : -1; };
  track.notes.forEach((s, i) => { const j = m(i); if (j >= 0) notes[j] = s; });
  track.notes = notes;
  track.polys = track.polys.filter(p => {
    const fix = r => r[0] ? (ok.has(r[0]) ? r : null) : (m(r[1]) >= 0 ? [0, m(r[1])] : null);
    const a = fix(p.start), b = fix(p.end);
    if (!a || !b) return false;
    p.start = a; p.end = b; ok.add(p.id);
    return true;
  });
}

// ---- ranges on the base grid, [a, b) ----

// Grow a range so it never cuts through a polyrhythm.
export function snapRange(track, a, b) {
  a = Math.floor(a + 1e-6); b = Math.ceil(b - 1e-6);
  for (let again = true; again;) {
    again = false;
    for (const p of track.polys) {
      const [x, y] = baseRange(track, p);
      if (x < b && y >= a && (x < a || y >= b)) { a = Math.min(a, x); b = Math.max(b, y + 1); again = true; }
    }
  }
  return [a, b];
}
export function copyRange(track, a, b) {
  const shift = r => r[0] ? [...r] : [0, r[1] - a];
  return {
    notes: track.notes.slice(a, b),
    polys: track.polys.filter(p => { const [x, y] = baseRange(track, p); return x >= a && y < b; })
      .map(p => ({ id: p.id, start: shift(p.start), end: shift(p.end), notes: [...p.notes] })),
  };
}
export function clearRange(track, a, b) {
  for (const p of [...track.polys]) {
    if (!track.polys.includes(p)) continue;
    const [x, y] = baseRange(track, p);
    if (x < b && y >= a) removePoly(track, p.id);
  }
  for (let i = a; i < Math.min(b, track.notes.length); i++) track.notes[i] = '0';
}
export function pasteRange(track, a, clip, limit = Infinity) {
  const has = new Set(byId[track.inst].strokes.map(s => s.id));
  const fit = s => s === '0' || has.has(s) ? s : '1';
  const n = Math.min(clip.notes.length, track.notes.length - a, limit);
  if (n <= 0) return 0;
  clearRange(track, a, a + n);
  for (let i = 0; i < n; i++) track.notes[a + i] = fit(clip.notes[i]);
  const ids = new Map();
  for (const p of clip.polys) {
    if (baseRange(clip, p)[1] >= n) continue;
    const re = r => r[0] ? [ids.get(r[0]), r[1]] : [0, r[1] + a];
    const id = newId(); ids.set(p.id, id);
    track.polys.push({ id, start: re(p.start), end: re(p.end), notes: p.notes.map(fit) });
  }
  return n;
}

// The last n steps of a copied range; polyrhythms that would be cut are left out.
export function tailOf(clip, n) {
  const off = clip.notes.length - n, keep = clip.polys.filter(p => baseRange(clip, p)[0] >= off), shift = r => r[0] ? [...r] : [0, r[1] - off];
  return { notes: clip.notes.slice(off), polys: keep.map(p => ({ ...p, start: shift(p.start), end: shift(p.end) })) };
}

// ---- song-level edits ----

export function setLength(song, bars) {
  const old = totalSteps(song);
  song.length = bars;
  const len = totalSteps(song);
  for (const t of song.tracks) {
    const clip = len > old ? copyRange(t, 0, old) : null;
    remap(t, len, i => i);
    if (clip) for (let a = old; a < len; a += old) pasteRange(t, a, clip);  // longer: repeat what is there
  }
}
export function setMeter(song, ts) {
  const o = stepsPerBar(song);
  song.ts = ts;
  [song.res, song.pulse] = METERS[ts];
  const n = stepsPerBar(song);
  for (const t of song.tracks) remap(t, n * song.length, i => i % o < n ? Math.floor(i / o) * n + i % o : -1);
}
export function insertBars(song, at, count = 1) {
  const s = stepsPerBar(song), cut = at * s;
  song.length += count;
  for (const t of song.tracks) remap(t, totalSteps(song), i => i < cut ? i : i + count * s);
}
export function deleteBars(song, at, count = 1) {
  const s = stepsPerBar(song), a = at * s, b = (at + count) * s;
  song.length -= count;
  for (const t of song.tracks) remap(t, totalSteps(song), i => i < a ? i : i < b ? -1 : i - (b - a));
}
export function duplicateBars(song, at, count = 1) {
  const s = stepsPerBar(song);
  const clips = song.tracks.map(t => copyRange(t, at * s, (at + count) * s));
  insertBars(song, at + count, count);
  song.tracks.forEach((t, i) => pasteRange(t, (at + count) * s, clips[i]));
}
// Put another song's bars behind this one, matching tracks by instrument.
export function appendSong(song, other) {
  if (stepsPerBar(song) !== stepsPerBar(other) || song.res !== other.res) return false;
  const off = totalSteps(song), n = totalSteps(other);
  insertBars(song, song.length, other.length);
  const used = new Set();
  for (const o of other.tracks) {
    let t = song.tracks.find(t => t.inst === o.inst && !used.has(t.id));
    if (!t) { t = newTrack(o.inst, totalSteps(song)); t.vol = o.vol; t.pan = o.pan; song.tracks.push(t); }
    used.add(t.id);
    pasteRange(t, off, copyRange(o, 0, n));
  }
  sortTracks(song);
  return true;
}
