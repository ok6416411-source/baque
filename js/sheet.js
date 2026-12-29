// The beat on paper: draws the grid as A4 pages or as one long picture, and wraps pages into a PDF.
import { byId, COLORS } from './instruments.js';
import { cells } from './audio.js';
import * as M from './model.js';
import { L, lang, sym } from './ui.js';

const PW = 842, PH = 595, PAD = 32, NAME = 96, FONT = 'Figtree, sans-serif', INK = '#161713';

// Stroke symbols from the screen, as canvas paths.
const cache = {};
function shape(name) {
  return cache[name] ||= [...new DOMParser().parseFromString(sym(name).replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" '), 'image/svg+xml').documentElement.children].map(n => {
    const p = new Path2D(n.getAttribute('d') || undefined);
    if (n.tagName === 'circle') p.arc(+n.getAttribute('cx'), +n.getAttribute('cy'), +n.getAttribute('r'), 0, 7);
    return { p, fill: n.hasAttribute('fill'), w: +(n.getAttribute('stroke-width') || 2.4) };
  });
}
function drawSym(g, name, x, y, size) {
  g.save(); g.translate(x - size / 2, y - size / 2); g.scale(size / 24, size / 24);
  g.strokeStyle = g.fillStyle = INK; g.lineCap = g.lineJoin = 'round';
  for (const s of shape(name)) { g.lineWidth = s.w; if (s.fill) g.fill(s.p); g.stroke(s.p); }
  g.restore();
}

// Returns canvases. long: everything in one picture instead of A4 pages.
export async function drawSheets(song, { plain = false, long = false } = {}) {
  await Promise.all([`700 24px Gabarito`, `600 12px Figtree`, `400 12px Figtree`].map(f => document.fonts.load(f).catch(() => {})));
  const spb = M.stepsPerBar(song), beat = Math.max(1, M.stepsPerBeat(song)), n = song.tracks.length;
  const perLine = Math.min(song.length, Math.max(1, Math.floor((PW - 2 * PAD - NAME) / (spb * 17))));
  const w = Math.min(34, (PW - 2 * PAD - NAME) / (spb * perLine));
  const rowH = Math.min(24, (PH - 2 * PAD - 80) / Math.max(1, n)), sysH = 15 + n * rowH + 16, lines = Math.ceil(song.length / perLine);

  // legend: every stroke that is really played, flowing left to right
  const probe = document.createElement('canvas').getContext('2d'), keys = [];
  let kx = PAD, ky = 0;
  const seen = new Set();
  for (const t of song.tracks) {
    if (seen.has(t.inst)) continue; seen.add(t.inst);
    const def = byId[t.inst], used = new Set(song.tracks.filter(x => x.inst === t.inst).flatMap(x => cells(x).map(c => c.s)));
    const strokes = def.strokes.filter(s => used.has(s.id));
    if (!strokes.length) continue;
    probe.font = `600 9px ${FONT}`;
    const head = probe.measureText(def[lang]).width + 7;
    probe.font = `400 9px ${FONT}`;
    const parts = strokes.map(s => ({ s, w: 15 + probe.measureText(s[lang]).width + 8 })), total = head + parts.reduce((a, p) => a + p.w, 0) + 12;
    if (kx + total > PW - PAD && kx > PAD) { kx = PAD; ky += 16; }
    keys.push({ name: def[lang], x: kx, y: ky, head, parts }); kx += total;
  }
  const legendH = keys.length ? ky + 26 : 0;

  // which line goes on which page
  const pages = [[]];
  let y = PAD + 46;
  const room = long ? Infinity : PH - PAD - 10;
  for (let l = 0; l < lines; l++) {
    if (y + sysH - 16 > room && pages.at(-1).length) { pages.push([]); y = PAD + 24; }
    pages.at(-1).push({ l, y }); y += sysH;
  }
  if (y + legendH - 10 > room) { pages.push([]); y = PAD + 24; }
  const legendY = y, H = long ? y + legendH + PAD - 14 : PH;
  const scale = Math.min(3, Math.sqrt(15e6 / (PW * H)));

  return pages.map((list, pi) => {
    const cv = document.createElement('canvas'); cv.width = Math.round(PW * scale); cv.height = Math.round(H * scale);
    const g = cv.getContext('2d');
    g.scale(cv.width / PW, cv.height / H); g.fillStyle = '#fff'; g.fillRect(0, 0, PW, H);
    const text = (s, x, y2, font, color = INK, align = 'left', max) => { g.font = font; g.fillStyle = color; g.textAlign = align; g.textBaseline = 'middle'; g.fillText(s, x, y2, max); };
    const title = song.title || L('Beat ohne Titel', 'Untitled beat');
    if (!pi) {
      text(title, PAD, PAD + 8, `700 24px Gabarito, ${FONT}`, INK, 'left', PW - 2 * PAD);
      text(`${song.ts}   ${song.tempo} bpm   ${song.length} ${song.length === 1 ? L('Takt', 'bar') : L('Takte', 'bars')}${M.stepsPerBeat(song) === 4 ? '   ' + (song.feel === 'samba' ? 'Samba' : L('gerade', 'straight')) : ''}`, PAD, PAD + 31, `400 11px ${FONT}`, '#5f5a49');
    } else text(title, PAD, PAD + 2, `600 11px ${FONT}`, '#5f5a49', 'left', PW - 2 * PAD - 60);
    if (pages.length > 1) text(`${pi + 1} / ${pages.length}`, PW - PAD, PAD + 2, `400 10px ${FONT}`, '#5f5a49', 'right');

    for (const { l, y: top } of list) {
      const b0 = l * perLine, bars = Math.min(perLine, song.length - b0), t0 = b0 * spb, t1 = t0 + bars * spb, X = t => PAD + NAME + (t - t0) * w, gridY = top + 15;
      const count = {};
      song.tracks.forEach((t, r) => {
        const def = byId[t.inst], ry = gridY + r * rowH, color = COLORS[def.color][(count[def.color] = (count[def.color] ?? -1) + 1) % COLORS[def.color].length];
        text(def[lang], PAD, ry + rowH / 2, `600 ${Math.min(11, rowH * 0.62)}px ${FONT}`, INK, 'left', NAME - 8);
        for (const c of cells(t)) {
          if (c.t < t0 - 1e-6 || c.t >= t1 - 1e-6) continue;
          const x = X(c.t), cw = Math.min(X(t1), X(c.t + c.d)) - x, on = def.strokes.find(s => s.id === c.s), odd = Math.floor((c.t + 1e-6) % spb / beat) % 2;
          g.beginPath(); g.roundRect(x + 0.6, ry + 0.8, Math.max(0.5, cw - 1.2), rowH - 1.6, 2);
          g.fillStyle = plain ? '#fff' : on ? color : odd ? '#eee7d4' : '#f8f4e8'; g.fill();
          if (plain || c.pid) { g.lineWidth = c.pid ? 0.9 : 0.5; g.strokeStyle = c.pid ? '#6b634b' : '#bbb'; g.stroke(); }
          if (on) drawSym(g, on.sym, x + cw / 2, ry + rowH / 2, Math.min(cw * 0.86, rowH * 0.72));
        }
      });
      for (let b = 0; b <= bars; b++) {
        g.fillStyle = INK; g.fillRect(X(t0 + b * spb) - 0.6, top + 2, 1.2, 13 + n * rowH);
        if (b < bars) text(String(b0 + b + 1), X(t0 + b * spb) + 5, top + 8, `700 10px ${FONT}`);
        if (b < bars) for (let i = beat; i < spb; i += beat) { g.fillStyle = '#9b9277'; g.fillRect(X(t0 + b * spb + i) - 0.4, gridY - 5, 0.8, 5 + n * rowH); }
      }
    }
    if (pi === pages.length - 1) for (const k of keys) {
      const ly = legendY + k.y + 6;
      text(k.name, k.x, ly, `600 9px ${FONT}`);
      let x = k.x + k.head;
      for (const p of k.parts) { drawSym(g, p.s.sym, x + 5, ly, 10); text(p.s[lang], x + 13, ly, `400 9px ${FONT}`); x += p.w; }
    }
    return cv;
  });
}

// The running order of a set list. rows: { nr, name, song, reps, at, secs, gap }
export async function drawPlan(title, rows, total) {
  await Promise.all([`700 24px Gabarito`, `600 12px Figtree`, `400 12px Figtree`].map(f => document.fonts.load(f).catch(() => {})));
  const pages = [[]]; let y = PAD + 70;
  for (const r of rows) { const h = 26 + (r.gap ? 17 : 0); if (y + h > PH - PAD) { pages.push([]); y = PAD + 30; } pages.at(-1).push({ ...r, y }); y += h; }
  return pages.map((list, pi) => {
    const cv = document.createElement('canvas'), k = 3; cv.width = PW * k; cv.height = PH * k;
    const g = cv.getContext('2d'); g.scale(k, k); g.fillStyle = '#fff'; g.fillRect(0, 0, PW, PH); g.textBaseline = 'middle';
    const text = (s, x, yy, font, color = INK, align = 'left', max) => { g.font = font; g.fillStyle = color; g.textAlign = align; g.fillText(s, x, yy, max); }, soft = '#5f5a49';
    if (!pi) { text(title, PAD, PAD + 8, `700 26px Gabarito, ${FONT}`, INK, 'left', PW - 2 * PAD); text(`${L('Gesamt', 'Total')} ${total}`, PAD, PAD + 36, `400 13px ${FONT}`, soft); }
    else text(title, PAD, PAD + 2, `600 11px ${FONT}`, soft);
    for (const r of list) {
      g.fillStyle = '#dccfae'; g.fillRect(PAD, r.y - 1, PW - 2 * PAD, 0.7);
      const m = r.y + 13;
      text(r.at, PAD, m, `400 13px ${FONT}`, soft); text(r.nr ? `${r.nr}.` : '', PAD + 76, m, `700 15px ${FONT}`, INK, 'right');
      text(r.name, PAD + 84, m, `${r.nr ? 600 : 400} 15px ${FONT}`, r.nr ? INK : soft, 'left', 380);
      text(`${r.song.ts}   ${r.song.tempo} bpm`, PAD + 490, m, `400 13px ${FONT}`, soft); text(`${r.reps}×`, PAD + 660, m, `600 13px ${FONT}`, INK, 'right'); text(r.secs, PW - PAD, m, `400 13px ${FONT}`, soft, 'right');
      if (r.gap) text(r.gap, PAD + 84, r.y + 31, `400 11px ${FONT}`, soft);
    }
    return cv;
  });
}

const jpeg = cv => new Promise((ok, no) => cv.toBlob(b => b ? ok(b) : no(Error('canvas')), 'image/jpeg', 0.92));
export const toJpg = async (song, o) => jpeg((await drawSheets(song, { ...o, long: true }))[0]);

export async function toPdf(sheets) {
  const enc = new TextEncoder(), parts = [], at = [];
  let size = 0;
  const put = d => { const b = typeof d === 'string' ? enc.encode(d) : d; parts.push(b); size += b.length; };
  const obj = (i, head, data) => { at[i] = size; put(`${i} 0 obj\n${head}`); if (data) { put('\nstream\n'); put(data); put('\nendstream'); } put('\nendobj\n'); };
  put('%PDF-1.4\n');
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, `<< /Type /Pages /Count ${sheets.length} /Kids [${sheets.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] >>`);
  for (const [i, cv] of sheets.entries()) {
    const k = 3 + i * 3, img = new Uint8Array(await (await jpeg(cv)).arrayBuffer()), draw = enc.encode(`q ${PW} 0 0 ${PH} 0 0 cm /I Do Q`);
    obj(k, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PW} ${PH}] /Resources << /XObject << /I ${k + 2} 0 R >> >> /Contents ${k + 1} 0 R >>`);
    obj(k + 1, `<< /Length ${draw.length} >>`, draw);
    obj(k + 2, `<< /Type /XObject /Subtype /Image /Width ${cv.width} /Height ${cv.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${img.length} >>`, img);
  }
  const xref = size, n = at.length;
  put(`xref\n0 ${n}\n0000000000 65535 f \n${at.slice(1).map(a => String(a).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${n} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`);
  return new Blob(parts, { type: 'application/pdf' });
}

// Resolves to false when the browser does not open its print window (blocked inside some viewers).
export function printSheets(sheets) {
  document.getElementById('print')?.remove();
  const box = document.createElement('div'); box.id = 'print';
  box.append(...sheets.map(cv => { const i = new Image(); i.src = cv.toDataURL('image/jpeg', 0.92); return i; }));
  document.body.append(box);
  return Promise.all([...box.children].map(i => i.decode().catch(() => {}))).then(() => new Promise(done => {
    let seen = false;
    addEventListener('beforeprint', () => { seen = true; }, { once: true });
    try { print(); } catch { /* blocked */ }
    setTimeout(() => done(seen), 600);
  }));
}
