/* =====================================================================
   «جولة تعريفية»: explanation cards that point at each part of the page,
   shown once to every person on every device (site and phone app).
   - «تخطَّ» hides it until the next visit; «لا تعرض مرة أخرى» or finishing hides it for good
   - it can be replayed any time (account menu / settings on the site, «حسابي» in the app)
   A step: { el: selector | () => element, title, text, ico }. With no element on screen the
   card shows in the middle without a pointer, so a missing button never breaks the tour.
   ===================================================================== */
import { icon } from './icons.js';
import { esc } from './util.js';

const PAD = 6; // space around the highlighted element
const GAP = 14; // between the element and the card
const EDGE = 12; // card distance from the screen edge

const key = (id, who) => `a100.tour.${id}.${who || '-'}`;
const read = (s, k) => { try { return s.getItem(k); } catch { return null; } };
const write = (s, k, v) => { try { if (v == null) s.removeItem(k); else s.setItem(k, v); } catch { /* private mode */ } };

export const tourDone = (id, who) => read(localStorage, key(id, who)) === 'done';
export const resetTour = (id, who) => { write(localStorage, key(id, who), null); write(sessionStorage, key(id, who), null); };
export const tourOpen = () => !!document.querySelector('.tour');

/** shows the tour unless this person finished it, turned it off, or skipped it in this visit */
export function maybeTour(id, who, steps) {
  if (tourDone(id, who) || read(sessionStorage, key(id, who)) === 'skip' || tourOpen()) return false;
  startTour(id, who, steps);
  return true;
}

export function startTour(id, who, all) {
  document.querySelector('.tour')?.remove();
  const steps = all.filter(Boolean);
  if (!steps.length) return;
  let i = 0;
  let target = null;
  let raf = 0;
  const back = document.activeElement;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

  const root = document.createElement('div');
  root.className = 'tour';
  // four dim panels around the element (a huge box-shadow is not painted reliably everywhere)
  root.innerHTML = `<i class="tour-dim"></i><i class="tour-dim"></i><i class="tour-dim"></i><i class="tour-dim"></i><div class="tour-hole" aria-hidden="true"></div>
    <section class="tour-card" role="dialog" aria-modal="true" aria-labelledby="tour-t" aria-describedby="tour-p" tabindex="-1">
      <i class="tour-arrow" aria-hidden="true"></i>
      <header class="tour-head"><span class="tour-ico"></span><small class="tour-n"></small>
        <button type="button" class="tour-x" data-t="skip" aria-label="إغلاق الشرح">${icon('x')}</button></header>
      <h2 id="tour-t"></h2>
      <p id="tour-p"></p>
      <div class="tour-dots" aria-hidden="true">${steps.map(() => '<i></i>').join('')}</div>
      <label class="tour-never"><input type="checkbox" data-never><span>لا تعرض هذا الشرح مرة أخرى</span></label>
      <footer class="tour-act">
        <button type="button" class="tour-skip" data-t="skip">تخطَّ الشرح</button>
        <span><button type="button" class="btn ghost sm" data-t="prev">السابق</button><button type="button" class="btn primary sm" data-t="next"></button></span>
      </footer>
    </section>`;
  document.body.append(root);
  document.documentElement.classList.add('touring');
  const hole = root.querySelector('.tour-hole');
  const card = root.querySelector('.tour-card');
  const arrow = root.querySelector('.tour-arrow');
  const dims = root.querySelectorAll('.tour-dim');
  const box = (el, x, y, w, h) => Object.assign(el.style, { left: `${x}px`, top: `${y}px`, width: `${Math.max(0, w)}px`, height: `${Math.max(0, h)}px` });
  const $ = (s) => root.querySelector(s);

  const find = (s) => {
    const el = typeof s.el === 'function' ? s.el() : s.el ? document.querySelector(s.el) : null;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden' ? el : null;
  };

  function place() {
    const vw = document.documentElement.clientWidth;
    const vh = window.innerHeight;
    const cw = card.offsetWidth;
    const ch = card.offsetHeight;
    if (!target || !target.isConnected) {
      root.classList.add('solo');
      card.style.left = `${Math.max(EDGE, (vw - cw) / 2)}px`;
      card.style.top = `${Math.max(EDGE, (vh - ch) / 2)}px`;
      return;
    }
    root.classList.remove('solo');
    const r = target.getBoundingClientRect();
    const h = { x: r.left - PAD, y: r.top - PAD, w: r.width + PAD * 2, h: r.height + PAD * 2 };
    box(hole, h.x, h.y, h.w, h.h);
    box(dims[0], 0, 0, vw, h.y);
    box(dims[1], 0, h.y + h.h, vw, vh - h.y - h.h);
    box(dims[2], 0, h.y, h.x, h.h);
    box(dims[3], h.x + h.w, h.y, vw - h.x - h.w, h.h);
    const below = vh - (h.y + h.h) - GAP;
    const above = h.y - GAP;
    const down = below >= ch + EDGE || below >= above;
    let top = down ? h.y + h.h + GAP : h.y - GAP - ch;
    top = Math.min(Math.max(EDGE, top), vh - ch - EDGE);
    const cx = r.left + r.width / 2;
    const left = Math.min(Math.max(EDGE, cx - cw / 2), vw - cw - EDGE);
    card.style.left = `${left}px`;
    card.style.top = `${top}px`;
    card.dataset.side = down ? 'below' : 'above';
    arrow.style.left = `${Math.min(Math.max(18, cx - left), cw - 18)}px`;
  }
  const queue = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(place); };

  function show(n) {
    i = Math.max(0, Math.min(steps.length - 1, n));
    const s = steps[i];
    s.before?.();
    target = find(s);
    $('.tour-ico').innerHTML = icon(s.ico || 'sparkle');
    $('.tour-n').textContent = `${i + 1} من ${steps.length}`;
    $('#tour-t').textContent = s.title;
    $('#tour-p').innerHTML = esc(s.text).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\n/g, '<br>');
    root.querySelectorAll('.tour-dots i').forEach((d, k) => d.classList.toggle('on', k <= i));
    $('[data-t="prev"]').hidden = i === 0;
    $('[data-t="next"]').innerHTML = i === steps.length - 1 ? `${icon('check')}ابدأ الآن` : 'التالي';
    card.classList.remove('in');
    void card.offsetWidth;
    card.classList.add('in');
    if (target) {
      const r = target.getBoundingClientRect();
      // off screen, including a menu bar that scrolls sideways on a phone
      if (r.top < 0 || r.bottom > window.innerHeight || r.left < 0 || r.right > document.documentElement.clientWidth) {
        target.scrollIntoView({ block: 'center', inline: 'center', behavior: reduced ? 'auto' : 'smooth' });
        setTimeout(queue, reduced ? 0 : 380);
      }
    }
    place();
    $('[data-t="next"]').focus({ preventScroll: true });
  }

  function close(finished) {
    const never = finished || $('[data-never]').checked;
    if (never) write(localStorage, key(id, who), 'done');
    else write(sessionStorage, key(id, who), 'skip');
    removeEventListener('resize', queue);
    removeEventListener('scroll', queue, true);
    document.removeEventListener('keydown', onKey, true);
    document.documentElement.classList.remove('touring');
    document.dispatchEvent(new CustomEvent('a100:tourclosed', { detail: { id, finished: never } }));
    root.classList.add('out');
    setTimeout(() => root.remove(), reduced ? 0 : 220);
    back?.focus?.({ preventScroll: true });
  }

  function onKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(false); return; }
    // right-to-left: the left arrow moves forward
    if (e.key === 'ArrowLeft' && !e.target.matches('input')) { e.preventDefault(); if (i < steps.length - 1) show(i + 1); }
    if (e.key === 'ArrowRight' && !e.target.matches('input')) { e.preventDefault(); if (i > 0) show(i - 1); }
    if (e.key === 'Tab') { // keep focus inside the card
      const f = [...card.querySelectorAll('button:not([hidden]), input')];
      const a = f.indexOf(document.activeElement);
      if (e.shiftKey && a <= 0) { e.preventDefault(); f[f.length - 1].focus(); } else if (!e.shiftKey && a === f.length - 1) { e.preventDefault(); f[0].focus(); }
    }
  }

  root.addEventListener('click', (e) => {
    e.stopPropagation();
    const b = e.target.closest('[data-t]');
    if (!b) return;
    const t = b.dataset.t;
    if (t === 'skip') close(false);
    else if (t === 'prev') show(i - 1);
    else if (i === steps.length - 1) close(true);
    else show(i + 1);
  });
  // swipe the card sideways on a phone
  let sx = null;
  card.addEventListener('touchstart', (e) => { sx = e.touches[0].clientX; }, { passive: true });
  card.addEventListener('touchend', (e) => {
    if (sx == null) return;
    const dx = e.changedTouches[0].clientX - sx;
    sx = null;
    if (Math.abs(dx) < 50) return;
    if (dx > 0 && i < steps.length - 1) show(i + 1); else if (dx < 0 && i > 0) show(i - 1);
  }, { passive: true });
  addEventListener('resize', queue);
  addEventListener('scroll', queue, true);
  document.addEventListener('keydown', onKey, true);
  show(0);
  requestAnimationFrame(() => requestAnimationFrame(() => root.classList.add('ready')));
}
