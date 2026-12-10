// Cursor swarm: coloured "multiplayer" cursors with team first names that build a grid of cards.
// Transforms only, one rAF loop that sleeps between moves, paused when hidden or off-screen.
import { S, prefs } from './state.js';

const reduce = matchMedia('(prefers-reduced-motion: reduce)');
const COLORS = ['--sa', '--wo', '--ar', '--vi', '--gu', '--la'];
const ARROW = '<svg viewBox="0 0 16 20" aria-hidden="true"><path d="M1.5 1.5 14 11l-6.2.7-3.4 6z"/></svg>';

/** motion allowed: OS setting + the user's own preference */
export const motionOn = () => !reduce.matches && prefs.get('motion') !== false;

const ease = (p) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2);
const rnd = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/** up to n distinct team first names, shuffled */
function firstNames(n) {
  const all = [...new Set(S.team.map((m) => String(m.name || '').trim().split(/\s+/)[0]).filter(Boolean))];
  for (let i = all.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [all[i], all[j]] = [all[j], all[i]]; }
  return all.slice(0, n);
}

/**
 * Run the swarm over `host`.
 * mode 'build': cards start as dashed wireframes (.sw-wire) and get .sw-built when a cursor clicks them,
 *               then the cursors drift and gather around hovered cards.
 * mode 'intro': cursors click each card once (.sw-hit) and fly away.
 * delay: ms before the cursors enter (lets entrance animations settle).
 * replay:false skips the build (cards shown at once) and goes straight to the idle drift.
 * Returns stop().
 */
export function swarm(host, { cards: sel = '.member', mode = 'build', replay = true, delay = 0, onStart } = {}) {
  const cards = [...host.querySelectorAll(sel)];
  const build = mode === 'build';
  if (!cards.length || !motionOn()) return () => {};
  const narrow = innerWidth < 640;
  const want = build ? (narrow ? 3 : clamp(Math.ceil(cards.length / 2), 3, 6)) : narrow ? 2 : 3;
  const names = firstNames(want);
  if (!names.length) return () => {};

  if (build && replay) host.classList.add('sw-wire');
  host.classList.add('sw-host');
  const layer = document.createElement('div');
  layer.className = 'sw-layer';
  layer.setAttribute('aria-hidden', 'true');
  host.append(layer);
  const curs = names.map((name, i) => {
    const el = document.createElement('div');
    el.className = 'sw-cur';
    el.style.setProperty('--c', `var(${COLORS[i % COLORS.length]})`);
    el.innerHTML = `${ARROW}<span></span>`;
    el.lastChild.textContent = name;
    layer.append(el);
    return { el, i, x: -60, y: -60, tw: null, wake: 0, then: null };
  });

  let raf = 0, tmo = 0, safety = 0, running = false, started = false, dead = false, onScreen = false, pausedAt = 0;
  let queue = [], hovered = null;

  /* ---- geometry (relative to host) */
  const hostBox = () => host.getBoundingClientRect();
  const pointOn = (card) => {
    const r = card.getBoundingClientRect(), h = hostBox();
    return { x: r.left - h.left + r.width * rnd(0.3, 0.7), y: r.top - h.top + r.height * rnd(0.3, 0.6) };
  };
  const near = (card) => {
    const r = card.getBoundingClientRect(), h = hostBox();
    const top = Math.random() < 0.5;
    return {
      x: clamp(r.left - h.left + r.width * rnd(-0.08, 1.02), 4, h.width - 70),
      y: clamp(r.top - h.top + r.height * (top ? rnd(-0.12, 0.12) : rnd(0.85, 1.05)), 4, h.height - 30),
    };
  };
  const visibleCards = () => {
    const vis = cards.filter((c) => { const r = c.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; });
    return vis.length ? vis : cards;
  };
  const place = (c) => { c.el.style.transform = `translate3d(${c.x.toFixed(1)}px,${c.y.toFixed(1)}px,0)`; };

  /* ---- tiny scheduler: tweens run in rAF, waits sleep in setTimeout */
  const moveTo = (c, x, y, dur, then) => { c.tw = { x0: c.x, y0: c.y, x1: x, y1: y, t0: performance.now(), dur }; c.then = then; kick(); };
  const wait = (c, ms, then) => { c.tw = null; c.wake = performance.now() + ms; c.then = then; kick(); };
  const fire = (c) => { const f = c.then; c.then = null; f?.(); };
  function kick() { clearTimeout(tmo); tmo = 0; if (running && !raf) raf = requestAnimationFrame(frame); }
  function frame(now) {
    raf = 0;
    if (!running) return;
    let active = false, soonest = Infinity;
    for (const c of curs) {
      if (c.tw) {
        const p = Math.min(1, (now - c.tw.t0) / c.tw.dur), e = ease(p);
        c.x = c.tw.x0 + (c.tw.x1 - c.tw.x0) * e;
        c.y = c.tw.y0 + (c.tw.y1 - c.tw.y0) * e;
        place(c);
        if (p >= 1) { c.tw = null; fire(c); }
      } else if (c.then && now >= c.wake) fire(c);
      if (c.tw) active = true; else if (c.then) soonest = Math.min(soonest, c.wake);
    }
    if (active) raf = requestAnimationFrame(frame);
    else if (soonest < Infinity) tmo = setTimeout(kick, Math.max(16, soonest - performance.now()));
  }

  /* ---- behaviour */
  const travel = (c, x, y, base) => Math.min(650, Math.max(base, Math.hypot(x - c.x, y - c.y) / 1.5));
  function click(c, card) {
    c.el.classList.remove('press'); void c.el.offsetWidth; c.el.classList.add('press');
    const rip = document.createElement('i');
    rip.className = 'sw-rip';
    rip.style.cssText = `left:${c.x}px;top:${c.y}px;--c:var(${COLORS[c.i % COLORS.length]})`;
    rip.addEventListener('animationend', () => rip.remove(), { once: true });
    layer.append(rip);
    if (build) card.classList.add('sw-built');
    else { card.classList.remove('sw-hit'); void card.offsetWidth; card.classList.add('sw-hit'); }
  }
  let step = 450;
  function work(c) {
    const card = queue.shift();
    if (!card) return build ? idle(c, rnd(200, 700)) : leave(c);
    const p = pointOn(card);
    moveTo(c, p.x, p.y, travel(c, p.x, p.y, step * 0.7), () => { click(c, card); wait(c, step * 0.3, () => work(c)); });
  }
  function idle(c, delay) {
    wait(c, delay + rnd(700, 2600), () => {
      const pool = visibleCards();
      const card = hovered && Math.random() < 0.6 ? hovered : pool[Math.floor(Math.random() * pool.length)];
      const p = near(card);
      moveTo(c, p.x, p.y, rnd(1100, 1900), () => idle(c, 0));
    });
  }
  function leave(c) {
    const h = hostBox();
    moveTo(c, c.i % 2 ? -90 : h.width + 30, c.y - rnd(40, 120), 600, () => {
      c.el.remove();
      if (!layer.querySelector('.sw-cur')) stop();
    });
  }
  function enter(c, k) {
    const h = hostBox();
    const vy0 = clamp(-h.top, 0, h.height), vy1 = clamp(innerHeight - h.top, 0, h.height);
    c.x = c.i % 2 ? -70 : h.width + 20;
    c.y = vy0 + (vy1 - vy0) * rnd(0.1, 0.5);
    place(c);
    c.el.classList.add('on');
    wait(c, delay + k * 90, () => work(c));
  }

  function start() {
    started = true; running = true;
    onStart?.();
    if (build && !replay) {
      // already played once: show the cursors resting near cards
      curs.forEach((c) => { const p = near(visibleCards()[c.i % visibleCards().length]); c.x = p.x; c.y = p.y; place(c); c.el.classList.add('on', 'soft'); idle(c, 0); });
      return;
    }
    // RTL reading order: top rows first, right to left
    queue = cards.map((c) => ({ c, r: c.getBoundingClientRect() }))
      .sort((a, b) => (Math.abs(a.r.top - b.r.top) > 8 ? a.r.top - b.r.top : b.r.left - a.r.left)).map((o) => o.c);
    const per = Math.ceil(queue.length / curs.length);
    step = clamp(2200 / Math.max(1, per), 260, 520);
    curs.forEach((c, k) => enter(c, k));
    if (build) safety = setTimeout(() => cards.forEach((x) => x.classList.add('sw-built')), delay + 3400);
  }
  function pause() {
    if (!running) return;
    running = false; pausedAt = performance.now();
    cancelAnimationFrame(raf); raf = 0; clearTimeout(tmo); tmo = 0;
  }
  function resume() {
    if (running || dead || !started || document.hidden || !onScreen) return;
    const d = performance.now() - pausedAt;
    curs.forEach((c) => { if (c.tw) c.tw.t0 += d; c.wake += d; });
    running = true; kick();
  }

  const io = new IntersectionObserver(([e]) => {
    onScreen = e.isIntersecting;
    if (!onScreen) pause();
    else if (!started) { if (!document.hidden) start(); }
    else resume();
  }, { rootMargin: '0px 0px -22% 0px' });
  io.observe(host);
  const onVis = () => (document.hidden ? pause() : resume());
  document.addEventListener('visibilitychange', onVis);

  // gather around the card under the pointer: the two nearest cursors come over
  const onOver = (e) => {
    const card = e.target.closest?.(sel);
    if (!build || !card || card === hovered || !started || queue.length) return;
    hovered = card;
    const r = card.getBoundingClientRect(), h = hostBox();
    const cx = r.left - h.left + r.width / 2, cy = r.top - h.top + r.height / 2;
    [...curs].filter((c) => c.el.isConnected).sort((a, b) => Math.hypot(a.x - cx, a.y - cy) - Math.hypot(b.x - cx, b.y - cy)).slice(0, 2)
      .forEach((c) => { const p = near(card); moveTo(c, p.x, p.y, 520, () => idle(c, 400)); });
  };
  const onLeave = () => { hovered = null; };
  if (build) { host.addEventListener('pointerover', onOver, { passive: true }); host.addEventListener('pointerleave', onLeave); }

  function stop() {
    if (dead) return;
    dead = true; pause();
    io.disconnect();
    clearTimeout(safety);
    document.removeEventListener('visibilitychange', onVis);
    host.removeEventListener('pointerover', onOver);
    host.removeEventListener('pointerleave', onLeave);
    cards.forEach((x) => x.classList.add('sw-built'));
    layer.remove();
  }
  return stop;
}
