// Motion layer: edge shine that follows the pointer, scroll reveals, count-ups, hero tilt,
// scroll progress bar, section-head line draw, metro train glide and a light hero parallax.
import { motionOn } from './state.js';
import { safeTransition } from './util.js';

// the site's «الحركات» switch decides (see state.js); the OS setting alone no longer stops the motion
const still = () => !motionOn();
const scrollTimeline = CSS.supports?.('animation-timeline: view()');
const counted = new Set();
const setSdl = () => document.documentElement.classList.toggle('sdl', !!scrollTimeline && !still());
setSdl();
document.addEventListener('a100:motion', () => { setSdl(); enhance(document); });

/** pointer position inside every .shine card → --mx/--my (drives the border spotlight + inner glow) */
export function initPointer() {
  let raf = 0, last = null;
  document.addEventListener('pointermove', (e) => {
    last = e;
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      const el = last.target.closest?.('.shine');
      if (el) {
        const r = el.getBoundingClientRect();
        el.style.setProperty('--mx', `${last.clientX - r.left}px`);
        el.style.setProperty('--my', `${last.clientY - r.top}px`);
      }
      const hero = last.target.closest?.('.hero');
      if (hero && !still()) {
        const r = hero.getBoundingClientRect();
        const x = (last.clientX - r.left) / r.width, y = (last.clientY - r.top) / r.height;
        hero.style.setProperty('--hx', `${x * 100}%`);
        hero.style.setProperty('--hy', `${y * 100}%`);
        hero.style.setProperty('--tx', (x - 0.5).toFixed(3));
        hero.style.setProperty('--ty', (y - 0.5).toFixed(3));
      }
    });
  }, { passive: true });
}

let io;
/** reveal on scroll: native scroll-driven CSS where supported, IntersectionObserver otherwise */
export function enhance(root = document) {
  if (!scrollTimeline || still()) {
    io ||= new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { rootMargin: '0px 0px -8% 0px' });
    root.querySelectorAll('.rv:not(.in)').forEach((el) => io.observe(el));
  }
  root.querySelectorAll('[data-count]').forEach(countUp);
  root.querySelectorAll('[data-stagger]').forEach((g) => [...g.children].forEach((c, i) => c.style.setProperty('--i', i)));
  initScroll();
  const replay = !root.classList?.contains('soft'); // data refreshes redraw the page: do not replay entrances
  root.querySelectorAll('.sec-head').forEach((h) => drawLine(h, replay));
  root.querySelectorAll('.metro').forEach((m) => glideTrain(m, replay));
  hero = root.querySelector?.('.hero') || hero;
}

/* ---- section heads: a thin accent line draws under the title when it comes into view */
let lio;
function drawLine(h, replay) {
  if (!replay || still()) { h.classList.add('drawn'); return; }
  lio ||= new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('drawn'); lio.unobserve(e.target); } }), { rootMargin: '0px 0px -12% 0px' });
  lio.observe(h);
}

/* ---- metro: the train starts at the first station and glides to today's position (transform only) */
let mio;
function glideTrain(m, replay) {
  const track = m.querySelector('.metro-track');
  const x = parseFloat(getComputedStyle(m).getPropertyValue('--x')) || 0;
  const w = track?.offsetWidth || 0;
  if (!replay || still() || !w || x < 0.02) return;
  m.style.setProperty('--gx', `${Math.round(x * w)}px`);
  m.classList.add('glide');
  mio ||= new IntersectionObserver((es) => es.forEach((e) => {
    if (!e.isIntersecting) return;
    mio.unobserve(e.target);
    requestAnimationFrame(() => e.target.classList.add('go'));
  }), { threshold: 0.35 });
  mio.observe(m);
}

/* ---- one passive scroll listener: top progress bar (when CSS scroll timelines are missing) + hero parallax */
let bar, hero, sraf = 0;
const desk = matchMedia('(min-width: 981px) and (pointer: fine)');
function initScroll() {
  if (bar) return;
  bar = document.createElement('div');
  bar.className = 'scroll-prog';
  bar.setAttribute('aria-hidden', 'true');
  document.body.append(bar);
  const onScroll = () => { if (!sraf) sraf = requestAnimationFrame(paintScroll); };
  addEventListener('scroll', onScroll, { passive: true });
  addEventListener('resize', onScroll, { passive: true });
  paintScroll();
}
function paintScroll() {
  sraf = 0;
  const y = scrollY;
  if (!scrollTimeline) {
    const max = document.documentElement.scrollHeight - innerHeight;
    bar.style.transform = `scaleX(${max > 0 ? Math.min(1, y / max).toFixed(4) : 0})`;
  }
  if (!hero?.isConnected) return;
  const on = desk.matches && !still() && y < hero.offsetHeight + 80;
  const art = hero.querySelector('.hero-art'), glows = hero.querySelectorAll('.glow');
  if (art) art.style.translate = on ? `0 ${(y * 0.18).toFixed(1)}px` : '';
  glows.forEach((g, i) => { g.style.translate = on ? `0 ${(y * (i ? -0.12 : 0.3)).toFixed(1)}px` : ''; });
}

let cio;
function countUp(el) {
  const key = el.dataset.key || '';
  const to = Number(el.dataset.count) || 0;
  const suffix = el.dataset.suffix || '';
  if (still() || (key && counted.has(key + ':' + to))) { el.textContent = to + suffix; return; }
  el.textContent = '0' + suffix;
  cio ||= new IntersectionObserver((es) => es.forEach((e) => {
    if (!e.isIntersecting) return;
    cio.unobserve(e.target);
    run(e.target);
  }), { threshold: 0.4 });
  cio.observe(el);
  function run(t) {
    const target = Number(t.dataset.count) || 0;
    const k = (t.dataset.key || '') + ':' + target;
    const t0 = performance.now(), dur = 1300;
    const step = (now) => {
      const p = Math.min(1, (now - t0) / dur);
      const v = Math.round(target * (1 - Math.pow(2, -10 * p)));
      t.textContent = (p >= 1 ? target : v) + (t.dataset.suffix || '');
      if (p < 1) requestAnimationFrame(step); else if (t.dataset.key) counted.add(k);
    };
    requestAnimationFrame(step);
  }
}

/** live countdown digits */
export function tickCountdown(root, target) {
  const box = root.querySelector('[data-countdown]');
  if (!box) return;
  const set = (k, v) => {
    const el = box.querySelector(`[data-u="${k}"]`);
    if (!el) return;
    const s = String(v).padStart(2, '0');
    if (el.textContent !== s) {
      el.textContent = s;
      el.classList.remove('flip'); void el.offsetWidth; el.classList.add('flip');
    }
  };
  const ms = Math.max(0, target - Date.now());
  set('d', Math.floor(ms / 864e5));
  set('h', Math.floor((ms % 864e5) / 36e5));
  set('m', Math.floor((ms % 36e5) / 6e4));
  set('s', Math.floor((ms % 6e4) / 1e3));
  box.classList.toggle('over', ms === 0);
}

/** view transitions between pages (falls back to an instant swap) */
/** a page change as a view transition (see safeTransition in util.js) */
export function transition(fn) {
  // the first page of a visit just appears: there is nothing to animate from
  safeTransition(fn, still() || !document.querySelector('#view > .page'));
}
