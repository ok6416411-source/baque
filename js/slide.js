// The playhead. The needle starts on the left; early on, the view gently starts to move until it runs as fast as
// the music, and the needle comes to rest in the middle. The view never has to catch up, so nothing jerks.
// Copies of the loop behind its end keep it seamless when it starts over.

const SOFT = 1.8, RETURN = 1.8, HOLD = 2500;

// Where the needle is on screen, s seconds into a glide from x0 to the middle. u: speed of the music in px/s.
function glide(g, s) {
  const p = Math.min(1, s / g.T);
  if (p === 1) return g.half;
  if (g.soft) return g.x0 + g.u * g.T * (p - p ** 3 + p ** 4 / 2);
  return g.x0 * (1 + 2 * p) * (1 - p) ** 2 + g.u * g.T * p * (1 - p) ** 2 + g.half * p * p * (3 - 2 * p);
}

// host: { grid, rows(), ruler(), w(), total(), player, on() }
export function createSlide(host) {
  const { grid, player } = host, needle = document.createElement('div');
  needle.id = 'needle'; needle.hidden = true; grid.append(needle);
  let run = null;  // v: needle position in steps, counting on into the copies; k: which copy it is in (0 = the real beat)
  let holdUntil = 0;

  const view = () => grid.clientWidth - (host.ruler()?.firstChild.offsetWidth || 0);

  // Puts copies of the loop [a, b) behind b, enough to fill the view.
  // more: how many of them really follow; behind the last one the next piece is announced.
  function copies(a, b, w, room, more) {
    const len = b - a, all = b + more * len <= b + room / w, end = all ? b + more * len : b + room / w, key = [a, b, w, Math.round(room), end].join();
    host.tail(all ? end : -1);
    for (const row of [{ el: host.ruler(), isRuler: true }, ...host.rows()]) {
      const lane = row.el.lastChild, k = `${key}|${row.isRuler ? lane.parentNode.dataset.k : row.key}`;
      if (lane.dataset.g === k && (end <= b || lane.querySelector('.ghost'))) continue;
      lane.querySelectorAll('.ghost').forEach(g => g.remove());
      const nodes = [...lane.children].filter(n => !n.matches('.ext')), from = nodes.map(n => parseFloat(n.style.getPropertyValue('--t')));
      const box = document.createDocumentFragment();
      if (b < host.total()) { const c = document.createElement('div'); c.className = 'ghost cover'; c.style.cssText = `left:${b * w}px;width:${end * w - b * w}px`; box.append(c); }
      if (!row.isRuler) row.copies = [];
      for (let j = 1; a + j * len < end; j++) {
        const g = document.createElement('div'), map = [];
        g.className = 'ghost'; g.style.left = `${j * len * w}px`; g.setAttribute('aria-hidden', 'true');
        nodes.forEach((n, i) => {
          if (from[i] < a - 1e-6 || from[i] >= b - 1e-6 || from[i] + j * len >= end) return;
          const c = n.cloneNode(true);
          c.classList.remove('now');
          if (c.tagName === 'BUTTON') c.tabIndex = -1;
          map[i] = c; g.append(c);
        });
        box.append(g);
        if (!row.isRuler) row.copies.push(map);
      }
      lane.append(box);
      lane.dataset.g = k;
      lane.style.marginRight = `${Math.max(24, all ? room : (end - host.total()) * w)}px`;
    }
  }
  function clear() {
    needle.hidden = true; grid.classList.remove('run');
    if (!run) return;
    host.tail(host.total());
    const back = run.k * run.len * run.w, left = grid.scrollLeft;
    for (const row of [{ el: host.ruler() }, ...host.rows()]) {
      const lane = row.el?.lastChild; if (!lane) continue;
      lane.querySelectorAll('.ghost').forEach(g => g.remove());
      delete lane.dataset.g; lane.style.marginRight = ''; row.copies = null;
    }
    if (back) grid.scrollLeft = Math.max(0, left - back);
    run = null;
  }

  // Called once per frame. pos: what is audible, in steps. Returns which copy the needle is in.
  function frame(pos, now, busy) {
    if (pos < 0 || !player.playing || !host.on() || !host.rows().length) { if (!player.playing || !host.on() || !host.rows().length) clear(); return 0; }
    const w = host.w(), wide = view(), half = wide / 2, [a, b] = player.range(), len = b - a;
    if (run && (run.a !== a || run.b !== b || run.w !== w)) { const s = run.sliding; clear(); run = null; if (s) holdUntil = 0; }
    if (!run) run = { a, b, len, w, v: pos, k: 0, sliding: false, at: now };
    const dt = Math.min(0.1, (now - run.at) / 1000); run.at = now;
    // The audio clock moves in small jerks: run on evenly and only lean towards it.
    const next = run.v + dt / player.stepDur();
    const inside = pos >= a && pos < b;
    if (inside) run.k = Math.max(0, Math.round((next - pos) / len)); else run.k = 0;
    const heard = pos + run.k * len;
    run.v = Math.abs(heard - next) > 1 ? heard : next + (heard - next) * (1 - Math.exp(-dt * 2.5));
    const more = Math.max(0, player.left() + run.k);
    run.v = Math.min(run.v, b + more * len);
    copies(a, b, w, wide * 1.5, more);

    if (busy) holdUntil = Math.max(holdUntil, now + 250);
    const free = now > holdUntil, x = run.v * w;
    const early = Math.max(0, half - w / player.stepDur() * SOFT / 2);  // leaves SOFT seconds to come to rest; narrow screens start at once
    if (!run.sliding && free && (x - grid.scrollLeft > early || x < grid.scrollLeft)) { run.sliding = true; run.g = null; }
    if (!free) run.g = null;
    let sx = x - grid.scrollLeft;
    if (run.sliding && free) {
      if (!run.g || run.g.half !== half) {
        const u = w / player.stepDur(), x0 = Math.max(-wide, Math.min(2 * wide, sx)), T = 2 * (half - x0) / u;
        run.g = x0 >= 0 && T > 0.3 && T < 6 ? { x0, half, u, T, soft: true, s: 0 } : { x0, half, u, T: RETURN, s: 0 };
      } else run.g.s += dt;
      sx = glide(run.g, run.g.s);
      let back = false;
      // Step back by one loop as soon as both places look the same.
      while (run.k > 0 && (run.v - len) * w - Math.max(sx, half) >= a * w) { run.v -= len; run.k--; back = true; }
      if (back) copies(a, b, w, wide * 1.5, Math.max(0, player.left() + run.k));
      const dpr = devicePixelRatio || 1;
      grid.scrollLeft = Math.round(Math.max(0, run.v * w - sx) * dpr) / dpr;
      if (run.v * w < sx) sx = run.v * w;
    } else while (run.k > 0 && run.v * w > b * w + wide) { run.v -= len; run.k--; sx -= len * w; }
    const left = grid.scrollLeft;  // placed relative to it, so the needle stands perfectly still
    grid.classList.add('run');
    needle.hidden = sx < 0;
    needle.style.height = `${host.ruler().offsetHeight + host.rows().reduce((h, r) => h + r.el.offsetHeight, 0)}px`;
    needle.style.transform = `translateX(${left + sx + (grid.clientWidth - wide)}px)`;
    return run.k;
  }
  return {
    frame, clear,
    // Pressing play goes straight to where the music starts; only then does the view slide.
    jump(from) {
      clear(); holdUntil = 0;
      if (!host.on()) return;
      const w = host.w(), [a, b] = player.range(), x = (from >= a && from < b ? from : a) * w;
      grid.scrollLeft = x < view() * 0.1 ? 0 : x;
    },
    hold() { holdUntil = performance.now() + HOLD; },
    // Maps a place in a copy back to the real beat.
    fold(t) { return run && t >= run.b ? run.a + (t - run.a) % run.len : t; },
  };
}
