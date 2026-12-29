// Reads and writes Banana Drum share links (version 1 `a=` and version 2 `a2=`).
// Our own links use the same a2 string plus an optional `x=` with mix settings that Banana Drum ignores.
import { byId } from './instruments.js';
import { walk, newTrack, newId, totalSteps, newSong, SETTINGS, sortTracks, MAX_STEPS } from './model.js';

const ALPHA = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ~_';
const POLY = '0123456789-';
const BANANA = 'https://bananadrum.net/';

const toBig = (digits, base) => { const b = BigInt(base); return digits.reduce((n, d) => n * b + BigInt(d), 0n); };
function fromBig(n, base) { const b = BigInt(base), out = []; do { out.push(Number(n % b)); n /= b; } while (n > 0n); return out.reverse(); }
const enc64 = n => fromBig(n, 64).map(d => ALPHA[d]).join('');
function dec64(str) {
  return toBig([...str].map(c => { const d = ALPHA.indexOf(c); if (d < 0) throw Error('char'); return d; }), 64);
}

function encodeTrack(track) {
  const base = byId[track.inst].strokes.length + 1;
  const notes = [...walk(track)].map(({ p, i }) => ALPHA.indexOf((p ? p.notes : track.notes)[i]));
  let out = track.inst + enc64(toBig(notes, base));
  if (track.polys.length) {
    const parts = track.polys.map((P, k) => {
      let n = 0, a, b;
      for (const { p, i } of walk(track, k)) {
        const pid = p ? p.id : 0;
        if (pid === P.start[0] && i === P.start[1]) a = n;
        if (pid === P.end[0] && i === P.end[1]) { b = n; break; }
        n++;
      }
      return `${a}-${b - a}-${P.notes.length}`;
    });
    out += '-' + enc64(toBig([...parts.join('-')].map(c => POLY.indexOf(c)), 11));
  }
  return out;
}

function decodeTrack(str, base, version) {
  const inst = str[0], def = byId[inst];
  if (!def) throw Error('instrument');
  const cut = str.indexOf('-'), noteStr = cut < 0 ? str.slice(1) : str.slice(1, cut);
  const track = newTrack(inst, base);
  if (cut >= 0 && cut + 1 < str.length) {
    let text = str.slice(cut + 1), num = c => Number(dec64(c));
    if (version >= 2) {
      text = fromBig(dec64(text), 11).map(d => POLY[d]).join('');
      if (text[0] === '-') text = '0' + text;  // a leading zero is lost in the packed number
      num = Number;
    }
    const v = text.split('-').map(num);
    for (let k = 0; k + 2 < v.length; k += 3) {
      const [s, diff, len] = [v[k], v[k + 1], v[k + 2]], seq = [...walk(track)];
      if (!(diff >= 0 && len >= 1 && len <= MAX_STEPS) || !seq[s + diff]) throw Error('poly');
      const ref = ({ p, i }) => [p ? p.id : 0, i];
      track.polys.push({ id: newId(), start: ref(seq[s]), end: ref(seq[s + diff]), notes: Array(len).fill('0') });
    }
  }
  const seq = [...walk(track)], digits = fromBig(dec64(noteStr), def.strokes.length + 1);
  while (digits.length > seq.length && digits[0] === 0) digits.shift();
  if (digits.length > seq.length) throw Error('notes');
  const pad = seq.length - digits.length;
  digits.forEach((d, k) => { const { p, i } = seq[pad + k]; (p ? p.notes : track.notes)[i] = ALPHA[d]; });
  return track;
}

export const encodeComposition = (song, tracks = song.tracks) =>
  [song.ts.replace('/', '-'), song.tempo, song.length, song.pulse.replace('/', '-'), song.res, ...tracks.map(encodeTrack)].join('.');

export function decodeComposition(str, version = 2) {
  const c = str.split('.');
  if (c.length < 5) throw Error('short');
  const song = { ...newSong(), feel: 'straight', ts: c[0].replace('-', '/'), tempo: Number(c[1]), length: Number(c[2]), pulse: c[3].replace('-', '/'), res: Number(c[4]) };
  const n = totalSteps(song);
  if (!/^\d+\/\d+$/.test(song.ts) || !/^\d+\/\d+$/.test(song.pulse) || !(song.tempo >= 1) || !(song.length >= 1) || !Number.isInteger(n) || n < 1 || n > MAX_STEPS) throw Error('time');
  song.tracks = c.slice(5).filter(Boolean).map(t => decodeTrack(t, n, version));
  return song;
}

// ---- links ----

const FEELS = ['straight', 'swing', 'samba'];
const mixOf = s => [[FEELS.indexOf(s.feel), s.swing, s.human, 0].join('-'), ...s.tracks.map(t => `${t.vol}-${t.pan + 100}`)].join('.');
function applyMix(song, x) {
  const n = (v, lo, hi, d) => v === undefined || v === '' || isNaN(v) ? d : Math.min(hi, Math.max(lo, Math.round(Number(v))));
  const [g, ...tr] = x.split('.'), [f, s, h, r] = g.split('-');
  song.feel = Number(f) ? 'samba' : 'straight';  // 1 was a plain swing, which is gone
  song.swing = n(s, 0, 100, 50); song.human = Number(r) ? 0 : n(h, 0, 100, 0);  // a value in the last slot marks the first version, which had it on by default
  song.tracks.forEach((t, i) => { const [v, p] = (tr[i] || '').split('-'); t.vol = n(v, 0, 150, 100); t.pan = n(p, 0, 200, 100) - 100; });
}
// The beat's own settings, only what differs from the defaults: p=c1-v80
const SET = { c: ['click', 0, 1], e: ['countIn', 0, 1], v: ['volume', 0, 130], s: ['speed', 40, 100], t: ['trainer', 0, 10], f: ['follow', 0, 1], z: ['zoom', 0, 76] };
const setOf = s => { const p = Object.entries(SET).filter(([, [k]]) => s.set[k] !== SETTINGS[k]).map(([c, [k]]) => c + Number(s.set[k])).join('-'); return p ? '&p=' + p : ''; };
function applySet(song, p) {
  for (const w of p.split('-')) { const d = Object.hasOwn(SET, w[0]) && SET[w[0]], v = Number(w.slice(1)); if (d && Number.isFinite(v)) { const x = Math.min(d[2], Math.max(d[1], Math.round(v))); song.set[d[0]] = typeof SETTINGS[d[0]] === 'boolean' ? !!x : x; } }
}
const titleParam = s => s.title ? `t=${encodeURIComponent(s.title)}&` : '';
export const ownQuery = s => `?${titleParam(s)}a2=${encodeComposition(s)}&x=${mixOf(s)}${setOf(s)}`;
export const bananaLink = s => `${BANANA}?${titleParam(s)}a2=${encodeComposition(s, s.tracks.filter(t => !byId[t.inst].ext))}`;
// A set list: ?pl=title, then per piece i=repeats-gap-seconds-isTransition followed by the piece as in a normal link.
const GAPS = { direct: 'd', count: 'c', pause: 'p' };
export const planQuery = p => `?pl=${encodeURIComponent(p.title)}` + p.items.map(x => `&i=${x.reps}-${GAPS[x.gap.k]}-${x.gap.s}-${+x.trans}&${ownQuery(x.song).slice(1)}`).join('');
function readPlan(word) {
  const [head, ...parts] = word.replace(/&amp;/g, '&').split(/[?&]i=/), items = [];
  for (const p of parts.slice(0, 60)) {
    const [r, g, s, t] = p.split('&')[0].split('-'), song = findBeats('?' + p.slice(p.indexOf('&') + 1))[0]?.song;
    if (!song) throw Error('piece');
    const num = (v, lo, hi, d) => v !== undefined && Number.isFinite(+v) ? Math.min(hi, Math.max(lo, Math.round(+v))) : d;
    items.push({ song, reps: num(r, 1, 32, 1), gap: { k: Object.keys(GAPS).find(k => GAPS[k] === g) || 'direct', s: num(s, 1, 600, 2) }, trans: t === '1' });
  }
  if (!items.length) throw Error('empty');
  return { title: safeDecode(/[?&]pl=([^&#]*)/.exec(head)?.[1] || '').slice(0, 200), at: 0, items };
}
export const extTracks = s => s.tracks.filter(t => byId[t.inst].ext);

const safeDecode = s => { try { return decodeURIComponent(s.replace(/\+/g, ' ')); } catch { return s; } };

// Finds every beat in a piece of text: full links, bare queries or bare compositions. Returns [{song}|{error}].
export function findBeats(text) {
  const out = [];
  const read = (comp, version, title, x, p) => {
    try {
      const song = decodeComposition(comp.replace(/[.\-]+$/, ''), version);
      song.title = title;
      if (x) applyMix(song, x);
      if (x && p) applySet(song, p);
      sortTracks(song);
      out.push({ song });
    } catch (e) { out.push({ error: e.message, title }); }
  };
  for (const word of text.split(/[\s<>"']+/)) {
    if (/[?&]pl=/.test(word) && /[?&;]i=/.test(word)) { try { const plan = readPlan(word); out.push({ plan, song: plan.items[0].song }); } catch (e) { out.push({ error: e.message }); } continue; }
    const m = /(?:^|[?&]|&amp;)(a2|a)=([^&#]+)/.exec(word);
    if (m) {
      const get = k => new RegExp(`(?:^|[?&;])${k}=([^&#]*)`).exec(word)?.[1] || '';
      read(safeDecode(m[2]), m[1] === 'a2' ? 2 : 1, safeDecode(get('t')).slice(0, 200), get('x'), get('p'));
    } else if (/^\d+-\d+\.\d+(\.\d+)*\.\d+-\d+\.\d+(\.[\w~-]+)*$/.test(word)) read(word, 2, '');
  }
  return out;
}
