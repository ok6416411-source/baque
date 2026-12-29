// Sound engine: sample voices → track strip (volume, pan) → safety limiter.
import { INSTRUMENTS, strokeOf } from './instruments.js';
import { layout, stepsPerBar, stepsPerBeat, totalSteps } from './model.js';

const LOOKAHEAD = 0.18;      // seconds scheduled in advance
const TICK = 40;             // ms between scheduler runs
const samples = new Map();   // file → { buf, onset }

const layouts = new WeakMap();
// Layouts are cached per track object; the app replaces or `touch`es a track when its notes change.
export function cells(track) {
  const key = JSON.stringify([track.notes, track.polys]);
  const hit = layouts.get(track);
  if (hit?.key === key) return hit.cells;
  const c = layout(track);
  layouts.set(track, { key, cells: c });
  return c;
}

// Tempo counts pulses (a quarter in 4/4, a dotted quarter in 6/8), exactly like Banana Drum.
export function stepSeconds(song, speed = 1) {
  const [n, d] = song.pulse.split('/').map(Number);
  return 60 / (song.tempo * speed) / (song.res * n / d);
}

// ---- groove ----

// Moves a position (in steps) off the straight grid.
// The samba feel pulls the second to fourth sixteenth of each beat forward; other divisions stay straight.
export function warp(song, t) {
  if (song.feel !== 'samba' || !song.swing || stepsPerBeat(song) !== 4) return t;
  const bar = stepsPerBar(song), off = i => [0, -0.02, -0.12, -0.22][i % bar % 4] * song.swing / 100;
  const i = Math.floor(t + 1e-9), f = t - i;
  return t + off(i) * (1 - f) + off(i + 1) * f;
}

// ---- loading ----

export async function loadSamples(ctx, base, onProgress) {
  const files = [...new Set(INSTRUMENTS.flatMap(i => i.strokes.flatMap(s => s.files)))];
  let done = 0, failed = 0;
  await Promise.all(files.map(async file => {
    try {
      const res = await fetch(new URL(`sounds/${encodeURIComponent(file)}.mp3`, base));
      if (!res.ok) throw Error(res.status);
      const raw = await res.arrayBuffer();
      const buf = await new Promise((ok, no) => ctx.decodeAudioData(raw, ok, no));
      samples.set(file, { buf, onset: findOnset(buf) });
    } catch (e) { failed++; console.warn('sample failed', file, e); }
    onProgress?.(++done / files.length);
  }));
  return failed;
}

// Some recordings start with up to 40 ms of silence. Skipping it puts every instrument on the beat.
function findOnset(buf) {
  const d = buf.getChannelData(0);
  let peak = 0;
  for (let i = 0; i < d.length; i++) peak = Math.max(peak, Math.abs(d[i]));
  let i = 0;
  while (i < d.length && Math.abs(d[i]) < peak * 0.1) i++;
  return Math.max(0, i / buf.sampleRate - 0.003);
}

// ---- signal graph ----

// As plain as Banana Drum: samples go straight through. The limiter only catches peaks that would distort.
export function createGraph(ctx, out = ctx.destination) {
  const master = ctx.createGain(), limit = ctx.createDynamicsCompressor(), trim = ctx.createGain();
  Object.entries({ threshold: -2, knee: 0, ratio: 20, attack: 0.001, release: 0.08 }).forEach(([k, v]) => { limit[k].value = v; });
  trim.gain.value = 0.877;  // undoes the make-up gain browsers add to a compressor
  master.connect(limit).connect(trim).connect(out);
  const strips = new Map();
  const strip = id => {
    if (!strips.has(id)) {
      const input = ctx.createGain(), pan = ctx.createStereoPanner ? ctx.createStereoPanner() : ctx.createGain();
      input.channelCount = 2; input.channelCountMode = 'explicit';  // a panner turns mono down by 3 dB but not stereo
      input.connect(pan); pan.connect(master);
      strips.set(id, { input, pan });
    }
    return strips.get(id);
  };
  const set = (param, v, now) => now ? param.setTargetAtTime(v, ctx.currentTime, 0.015) : (param.value = v);
  return {
    ctx, master, out: trim, strip, voices: [],
    // Several songs at once: around a change of piece both still sound. Each has its own volume and solo.
    apply(songs, live, volume = () => 1) {
      const all = new Set();
      for (const song of songs) {
        const solo = song.tracks.some(t => t.solo), v = volume(song);
        for (const t of song.tracks) {
          const s = strip(t.id), on = solo ? t.solo : !t.mute;
          all.add(t.id);
          set(s.input.gain, on ? v * (t.vol / 100) ** 1.6 : 0, live);
          if (s.pan.pan) set(s.pan.pan, t.pan / 100, live);
        }
      }
      for (const [id, s] of strips) if (!all.has(id)) { s.input.disconnect(); s.pan.disconnect(); strips.delete(id); }
    },
  };
}

// ---- voices ----

const rr = new Map();
export function playStroke(g, track, sid, when, human = 0) {
  const stroke = strokeOf(track.inst, sid);
  if (!stroke) return;
  const n = (rr.get(stroke) || 0) + 1; rr.set(stroke, n);
  const s = samples.get(stroke.files[n % stroke.files.length]) || samples.get(stroke.files[0]);
  if (!s) return;
  const h = human / 100, r = () => Math.random() * 2 - 1;
  const at = Math.max(g.ctx.currentTime, when + r() * 0.012 * h);
  const src = g.ctx.createBufferSource(), amp = g.ctx.createGain();
  src.buffer = s.buf;
  amp.gain.value = (stroke.gain || 1) * (1 + r() * 0.28 * h);
  src.connect(amp).connect(g.strip(track.id).input);
  // Surdos and other ringing instruments are damped by the next stroke, like a hand on the skin.
  if (stroke.mute) for (const v of g.voices) {
    const cross = stroke.cross && v.inst === stroke.cross && v.grid < when - 0.004;
    if ((v.track === track.id || cross) && v.at < at) { v.amp.gain.setTargetAtTime(0, at, 0.022); try { v.src.stop(at + 0.2); } catch { /* already over */ } }
  }
  const voice = { src, amp, at, grid: when, track: track.id, inst: track.inst };
  g.voices.push(voice);
  src.onended = () => { const i = g.voices.indexOf(voice); if (i >= 0) g.voices.splice(i, 1); amp.disconnect(); };
  src.start(at, s.onset);
}

function click(g, when, strong, volume = 1) {
  const o = g.ctx.createOscillator(), a = g.ctx.createGain();
  o.type = 'triangle'; o.frequency.value = strong ? 1760 : 1175;
  a.gain.setValueAtTime(0.0001, when);
  a.gain.exponentialRampToValueAtTime(Math.max(0.0002, (strong ? 0.3 : 0.18) * volume), when + 0.001);
  a.gain.exponentialRampToValueAtTime(0.0001, when + 0.05);
  o.connect(a).connect(g.out);
  o.start(when); o.stop(when + 0.06);
}

// Everything that sounds in one grid step starting at `pos`; `sec` is that step's straight time.
function playStep(g, song, pos, sec, dur, opt) {
  const solo = song.tracks.some(t => t.solo), hits = [];
  for (const t of song.tracks) {
    if (solo ? !t.solo : t.mute) continue;
    for (const c of cells(t)) {
      if (c.t >= pos + 1 - 1e-6) break;
      if (c.s !== '0' && c.t >= pos - 1e-6) hits.push([sec + (warp(song, c.t) - pos) * dur, t, c.s]);
    }
  }
  hits.sort((a, b) => a[0] - b[0]);
  for (const [at, t, s] of hits) playStroke(g, t, s, at, song.human);
  const beat = stepsPerBeat(song);
  if (opt.click && (pos % stepsPerBar(song)) % beat === 0) click(g, sec, pos % stepsPerBar(song) === 0, opt.volume);
}

// ---- transport ----

const volumeOf = s => s.set.volume / 100;

export class Player {
  // host: { song(), items(), at(), loop: [a, b] | null }. Every piece brings its own settings along in song.set.
  constructor(host) {
    this.host = host;
    this.playing = false; this.show = false; this.marks = []; this.bump = 0;
    const AC = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AC({ latencyHint: 'interactive' });
    this.graph = createGraph(this.ctx);
    this.meter = this.ctx.createAnalyser(); this.meter.fftSize = 1024;
    this.graph.out.connect(this.meter);
    try { navigator.audioSession.type = 'playback'; } catch { /* only iOS has this: play with the ringer off */ }
  }
  wake() { if (this.ctx.state !== 'running') return this.ctx.resume(); }
  sync() { this.graph.apply(this.show ? this.host.items().map(i => i.song) : [this.host.song()], true, volumeOf); }
  preview(track, s) { this.wake(); this.sync(); playStroke(this.graph, track, s, this.ctx.currentTime + 0.005); }

  // For the screen: the part of the shown piece that plays, and how long a step lasts.
  range() {
    const s = this.host.song(), n = totalSteps(s), l = this.show ? null : this.host.loop, b = stepsPerBar(s);
    return l && l[0] * b < n ? [l[0] * b, Math.min(n, l[1] * b)] : [0, n];
  }
  secs(s) { return stepSeconds({ ...s, tempo: s.tempo + this.bump }, s.set.speed / 100); }
  stepDur() { return this.secs(this.host.song()); }
  // How many more rounds follow the one that is audible.
  left() { const m = this.show && this.heard(); return m ? this.host.items()[m[3]].reps - 1 - m[4] : Infinity; }

  // show: the whole set list from the current piece on, otherwise the current piece round and round.
  async start(from, show = false) {
    await this.wake();
    if (this.playing) this.stop();
    this.show = show; this.i = this.host.at(); this.rep = 0; this.over = 0;
    const [a, b] = this.range();
    this.bump = 0;
    this.pos = from >= a && from < b ? from : a;
    this.sec = this.ctx.currentTime + 0.08;
    this.playing = true; this.marks = [];
    this.sync();
    if (this.host.song().set.countIn) this.count(this.host.song());
    this.timer = ticker(() => this.run());
    this.run();
  }
  count(song) {
    const beat = stepsPerBeat(song), bar = stepsPerBar(song), d = this.secs(song);
    for (let i = 0; i < bar; i += beat) { click(this.graph, this.sec + i * d, i === 0, volumeOf(song)); this.marks.push([this.sec + i * d, -1, d * beat, this.i, 0, String(i / beat + 1)]); }
    this.sec += bar * d;
  }
  run() {
    if (!this.playing) return;
    const now = this.ctx.currentTime;
    if (this.over) { if (now > this.over) this.stop(); return; }
    if (this.sec < now - 0.25) this.sec = now + 0.05;  // the tab was asleep: carry on instead of rushing to catch up
    while (this.sec < now + LOOKAHEAD) {
      const it = this.show ? this.host.items()[this.i] : null, song = it ? it.song : this.host.song(), [a, b] = it ? [0, totalSteps(song)] : this.range();
      if (this.pos >= b || this.pos < a) {
        this.pos = a;
        if (!it) this.bump += song.set.trainer;
        else if (++this.rep >= it.reps) {
          const next = this.host.items()[this.i + 1];
          if (!next) { this.over = this.sec + 1.6; return; }  // let the last strokes ring
          this.i++; this.rep = 0;
          if (it.gap.k === 'count') this.count(next.song);
          else if (it.gap.k === 'pause') { this.marks.push([this.sec, -1, it.gap.s, this.i, 0, '']); this.sec += it.gap.s; }
          continue;
        }
      }
      const d = this.secs(song);
      playStep(this.graph, song, this.pos, this.sec, d, { click: song.set.click, volume: volumeOf(song) });
      this.marks.push([this.sec, this.pos, d, this.show ? this.i : this.host.at(), this.rep]);
      this.pos++; this.sec += d;
    }
    if (this.marks.length > 64) this.marks.splice(0, this.marks.length - 64);
  }
  stop() {
    this.playing = false; this.timer?.(); this.timer = null;
    const t = this.ctx.currentTime;
    for (const v of this.graph.voices) { v.amp.gain.cancelScheduledValues(t); v.amp.gain.setTargetAtTime(0, t, 0.03); try { v.src.stop(Math.max(t, v.at) + 0.2); } catch { /* over */ } }
    this.marks = []; this.show = false; this.over = 0;
  }
  // What is audible right now: [time, step or -1 between pieces, duration, item, round, count], or undefined.
  heard() {
    const now = this.ctx.currentTime - Math.min(0.3, this.ctx.outputLatency || 0);
    for (let i = this.marks.length - 1; i >= 0; i--) if (this.marks[i][0] <= now) return Object.assign([...this.marks[i]], { f: Math.min(0.999, (now - this.marks[i][0]) / this.marks[i][2]) });
  }
  position() { const m = this.heard(); return !m || m[1] < 0 ? -1 : m[1] + m.f; }
}

// Timers in hidden tabs are throttled; a worker's are not.
function ticker(fn) {
  try {
    const url = URL.createObjectURL(new Blob([`setInterval(()=>postMessage(0),${TICK})`], { type: 'text/javascript' }));
    const w = new Worker(url), slow = setInterval(fn, TICK * 2);
    w.onmessage = fn;
    return () => { w.terminate(); clearInterval(slow); URL.revokeObjectURL(url); };
  } catch { const t = setInterval(fn, TICK); return () => clearInterval(t); }
}

// ---- offline render ----

// items as in plan.js. relative: keep the pieces' own volumes and practice speeds.
export async function render(items, { click: withClick = false, relative = false } = {}) {
  const rate = 44100, todo = [], secs = s => stepSeconds(s, relative ? s.set.speed / 100 : 1), vol = s => relative ? volumeOf(s) : 1;
  let t = 0.05;
  items.forEach(({ song, reps, gap }, k) => {
    const d = secs(song), n = totalSteps(song), next = items[k + 1]?.song;
    for (let i = 0; i < n * reps; i++) { todo.push(['step', song, i % n, t, d]); t += d; }
    if (next && gap.k === 'pause') t += gap.s;
    if (next && gap.k === 'count') { const e = secs(next), beat = stepsPerBeat(next), bar = stepsPerBar(next); for (let i = 0; i < bar; i += beat) todo.push(['count', next, i, t + i * e]); t += bar * e; }
  });
  const ctx = new OfflineAudioContext(2, Math.ceil((t + 2.2) * rate), rate), g = createGraph(ctx);
  g.apply(items.map(i => i.song), false, vol);
  for (const [k, song, i, at, d] of todo) k === 'step' ? playStep(g, song, i, at, d, { click: withClick, volume: vol(song) }) : click(g, at, i === 0, vol(song));
  return ctx.startRendering();
}
