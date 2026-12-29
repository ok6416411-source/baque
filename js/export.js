// File exports: WAV, MP3 and MIDI, plus saving in and outside of Claude's artifact viewer.
import { byId } from './instruments.js';
import { cells, warp } from './audio.js';

export function toWav(buf) {
  const n = buf.length, L = buf.getChannelData(0), R = buf.getChannelData(1), v = new DataView(new ArrayBuffer(44 + n * 4));
  const str = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); v.setUint32(4, 36 + n * 4, true); str(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true);
  v.setUint32(24, buf.sampleRate, true); v.setUint32(28, buf.sampleRate * 4, true); v.setUint16(32, 4, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, n * 4, true);
  const q = x => Math.max(-32768, Math.min(32767, Math.round(x * 32767)));
  for (let i = 0; i < n; i++) { v.setInt16(44 + i * 4, q(L[i]), true); v.setInt16(46 + i * 4, q(R[i]), true); }
  return new Blob([v], { type: 'audio/wav' });
}

export async function toMp3(buf, base, onProgress) {
  if (!window.lamejs) await new Promise((ok, no) => {
    const s = document.createElement('script');
    s.src = new URL('vendor/lame.js', base); s.onload = ok; s.onerror = no;
    document.head.append(s);
  });
  const enc = new window.lamejs.Mp3Encoder(2, buf.sampleRate, 192), out = [], size = 1152;
  const int = d => Int16Array.from(d, x => Math.max(-32768, Math.min(32767, x * 32767)));
  const L = int(buf.getChannelData(0)), R = int(buf.getChannelData(1));
  for (let i = 0, k = 0; i < L.length; i += size, k++) {
    const b = enc.encodeBuffer(L.subarray(i, i + size), R.subarray(i, i + size));
    if (b.length) out.push(new Uint8Array(b));
    if (k % 200 === 0) { onProgress?.(i / L.length); await new Promise(r => setTimeout(r)); }
  }
  const end = enc.flush();
  if (end.length) out.push(new Uint8Array(end));
  return new Blob(out, { type: 'audio/mpeg' });
}

export function toMidi(song) {
  const PPQ = 480, tick = t => Math.round(t * PPQ * 4 / song.res);
  const vlq = n => { const b = [n & 127]; while (n >>= 7) b.unshift(n & 127 | 128); return b; };
  const u32 = n => [n >>> 24 & 255, n >>> 16 & 255, n >>> 8 & 255, n & 255], txt = s => [...new TextEncoder().encode(s)];
  const chunk = (id, data) => [...txt(id), ...u32(data.length), ...data];
  const [pn, pd] = song.pulse.split('/').map(Number), [tn, td] = song.ts.split('/').map(Number);
  const usPerQuarter = Math.round(60e6 / song.tempo * (pd / 4) / pn);
  const name = s => { const b = txt(s); return [0, 0xff, 3, ...vlq(b.length), ...b]; };
  const end = [0, 0xff, 0x2f, 0];
  const head = [...name(song.title || 'Beat'), 0, 0xff, 0x51, 3, ...u32(usPerQuarter).slice(1), 0, 0xff, 0x58, 4, tn, Math.log2(td), 24, 8, ...end];
  const tracks = song.tracks.map(t => {
    const def = byId[t.inst], ev = [];
    for (const c of cells(t)) if (c.s !== '0') {
      const st = def.strokes.findIndex(s => s.id === c.s), a = Math.max(0, tick(warp(song, c.t))), note = def.midi[st];
      ev.push([a, 0x99, note, /^(x|dot)$/.test(def.strokes[st].sym) ? 62 : 104], [a + Math.max(1, tick(c.d) >> 1), 0x89, note, 0]);
    }
    ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    let last = 0;
    return chunk('MTrk', [...name(def.en), ...ev.flatMap(([a, ...m]) => { const d = a - last; last = a; return [...vlq(d), ...m]; }), ...end]);
  });
  const bytes = [...chunk('MThd', [0, 1, 0, tracks.length + 1, PPQ >> 8, PPQ & 255]), ...chunk('MTrk', head), ...tracks.flat()];
  return new Blob([new Uint8Array(bytes)], { type: 'audio/midi' });
}

export const embedded = (() => { try { return window.top !== window.self; } catch { return true; } })();

// Resolves to false when the viewer declined; throws when saving is impossible here.
export async function save(filename, blob) {
  if (window.claude?.use) {
    const d = await window.claude.use('downloads');
    if (!d) throw Error('unavailable');
    try { await d.save({ filename, data: blob }); return true; } catch (e) { if (e.code === 'declined') return false; throw e; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = filename;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  return true;
}
