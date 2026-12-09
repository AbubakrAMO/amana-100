// Gold burst when a task is done, plus a soft chime for new notifications.
// Both respect the visitor's settings (reduced motion, sound off).
import { prefs } from './state.js';

const reduce = matchMedia('(prefers-reduced-motion: reduce)');
const COLORS = ['#f0d47c', '#d9b04a', '#fff3bf', '#e6c35c', '#2ee6d6', '#7fb2ff', '#ff8f6b'];

export function burst(x = innerWidth / 2, y = innerHeight / 2, { count = 64, power = 1 } = {}) {
  if (reduce.matches || prefs.get('motion') === false) return;
  const c = document.createElement('canvas');
  const dpr = Math.min(2, devicePixelRatio || 1);
  c.width = innerWidth * dpr;
  c.height = innerHeight * dpr;
  c.className = 'burst';
  c.setAttribute('aria-hidden', 'true');
  document.body.append(c);
  const g = c.getContext('2d');
  g.scale(dpr, dpr);
  const parts = Array.from({ length: count }, () => {
    const a = Math.random() * Math.PI * 2;
    const v = (3.5 + Math.random() * 7) * power;
    return { x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 4.5 * power, s: 3 + Math.random() * 6, r: Math.random() * 3, vr: (Math.random() - 0.5) * 0.35, c: COLORS[(Math.random() * COLORS.length) | 0] };
  });
  const t0 = performance.now();
  const dur = 1.7;
  const step = (now) => {
    const t = (now - t0) / 1000;
    g.clearRect(0, 0, innerWidth, innerHeight);
    const life = Math.max(0, 1 - t / dur);
    for (const p of parts) {
      p.vy += 0.26;
      p.vx *= 0.986;
      p.x += p.vx;
      p.y += p.vy;
      p.r += p.vr;
      g.save();
      g.globalAlpha = life;
      g.translate(p.x, p.y);
      g.rotate(p.r);
      g.fillStyle = p.c;
      g.fillRect(-p.s / 2, -p.s / 3, p.s, p.s * 0.66);
      g.restore();
    }
    if (t < dur) requestAnimationFrame(step); else c.remove();
  };
  requestAnimationFrame(step);
}

export function burstFrom(el, opts) {
  const r = el?.getBoundingClientRect?.();
  if (!r || !r.width) { burst(undefined, undefined, opts); return; }
  burst(r.left + r.width / 2, r.top + r.height / 2, opts);
}

let ctx = null;
/** two soft notes; browsers only allow sound after the visitor has interacted with the page */
export function chime() {
  if (prefs.get('sound') === false) return;
  try {
    ctx ||= new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
    const now = ctx.currentTime;
    [[880, 0], [1318.5, 0.12]].forEach(([f, d]) => {
      const o = ctx.createOscillator();
      const v = ctx.createGain();
      o.type = 'sine';
      o.frequency.value = f;
      v.gain.setValueAtTime(0.0001, now + d);
      v.gain.exponentialRampToValueAtTime(0.07, now + d + 0.02);
      v.gain.exponentialRampToValueAtTime(0.0001, now + d + 0.42);
      o.connect(v).connect(ctx.destination);
      o.start(now + d);
      o.stop(now + d + 0.45);
    });
  } catch { /* no audio */ }
}

/** tiny vibration on phones that support it */
export const buzz = (p = 12) => { try { navigator.vibrate?.(p); } catch { /* ignore */ } };
