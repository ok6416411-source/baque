// The set list: pieces in a row, each a complete beat of its own, and what happens between them.
// item: { song, reps, gap: { k: 'direct' | 'count' | 'pause', s }, trans }  gap leads to the next item;
// trans marks a short transition (a virada or one's own bars) that is edited and played like any other piece.
import * as M from './model.js';
import { stepSeconds } from './audio.js';
import { byId } from './instruments.js';

export const MAX_ITEMS = 60, MAX_REPS = 32;
export const item = (song, more) => ({ song, reps: 1, gap: { k: 'direct', s: 2 }, trans: false, ...more });
export const newPlan = song => ({ title: '', at: 0, items: [item(song)] });

export const pieceSecs = i => i.reps * M.totalSteps(i.song) * stepSeconds(i.song, i.song.set.speed / 100);
// Seconds between item i and the one after it.
export function gapSecs(items, i) {
  const g = items[i].gap, next = items[i + 1]?.song;
  if (!next || g.k === 'direct') return 0;
  return g.k === 'pause' ? g.s : M.stepsPerBar(next) * stepSeconds(next, next.set.speed / 100);
}
export function starts(items) {
  let t = 0;
  return items.map((x, i) => { const a = t; t += pieceSecs(x) + gapSecs(items, i); return a; });
}
export const planSecs = items => items.reduce((a, x, i) => a + pieceSecs(x) + gapSecs(items, i), 0);
export const clock = s => { s = Math.round(s); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

export function copySong(song) {
  const s = structuredClone(song); s.key = M.newId();
  for (const t of s.tracks) t.id = M.newId();
  return s;
}
// A blank piece with the same instruments, tempo and sound.
export function blankLike(song, bars = song.length) {
  const s = copySong(song); s.title = ''; s.length = bars;
  for (const t of s.tracks) { t.notes = Array(M.totalSteps(s)).fill('0'); t.polys = []; t.solo = false; }
  return s;
}

// Three one-bar fills on a grid of 16, stretched to other time signatures. L: loud, s: soft.
//                       call (repinique)     answer: everyone else  surdos
export const VIRADAS = {
  all:  { de: 'Alle zusammen', en: 'All together', call: 'L--L--L---L-L---', rest: 'L--L--L---L-L---', low: 'L--L--L---L-L---' },
  call: { de: 'Ruf und Antwort', en: 'Call and response', call: 'LssLssLsL-L-L---', rest: '--------L-L-L---', low: '--------L-L-L---' },
  roll: { de: 'Wirbel bis zum Schluss', en: 'Roll to the end', call: 'ssssssssLsLsL---', rest: 'ssssssssLsLsL---', low: 'L---L---L---L---' },
};
export function virada(from, kind) {
  const s = blankLike(from, 1), v = VIRADAS[kind], n = M.totalSteps(s);
  s.title = `Virada: ${v.de}`;
  const lead = s.tracks.find(t => t.inst === '3') || s.tracks.find(t => t.inst === '4') || s.tracks.find(t => t.inst === '5') || s.tracks[0];
  for (const t of s.tracks) {
    const def = byId[t.inst], line = v[t === lead ? 'call' : def.color === 'purple' ? 'low' : 'rest'];
    const loud = (def.strokes.find(x => x.sym === 'X') || def.strokes[0]).id, soft = def.strokes.find(x => x.sym === 'x')?.id || (t === lead ? loud : '0');
    for (let i = 0; i < 16; i++) { const k = Math.floor(i * n / 16); if (line[i] === 'L') t.notes[k] = loud; else if (line[i] === 's' && t.notes[k] === '0') t.notes[k] = soft; }
  }
  return s;
}
