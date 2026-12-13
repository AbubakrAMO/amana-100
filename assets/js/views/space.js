// «فضاء الأفكار» (#/space): every idea is a star, every field a galaxy, every link a constellation.
// Canvas 2D, no libraries: parallax starfield, nebulae, the Earth far behind, galaxies on a ring around
// the centenary «sun», smooth flights between stars, wheel / pinch zoom, link mode and an autopilot tour.
import { S, isSup, canAdd, prefs } from '../state.js';
import { act } from '../actions.js';
import { esc, timeAgo, linkify } from '../util.js';
import { icon } from '../icons.js';
import { toast, modal, confirmBox } from '../ui.js';
import { openTask } from './editor.js';
import { createEarth } from '../space-earth.js';

/* ---------- galaxies ---------- */
const ORDER = ['سرد وقصص', 'فعاليات ومجتمع', 'تجارب رقمية', 'هوية وتصميم', 'فيديو وأفلام', 'ذاكرة جدة', 'شراكات وإعلام'];
const GAL = {
  'سرد وقصص': '#ffd166', 'فعاليات ومجتمع': '#ff8f6b', 'تجارب رقمية': '#2ee6d6', 'هوية وتصميم': '#c49bff',
  'فيديو وأفلام': '#ff6fae', 'ذاكرة جدة': '#e9c98b', 'شراكات وإعلام': '#7fb2ff',
};
const SPARE = ['#7ee08a', '#5ce1ff', '#ffa94d', '#b8f35b', '#f78fff', '#9fb4ff'];
const OTHER = 'أفكار عامة';
const STATUS = ['جديدة', 'قيد الدراسة', 'معتمدة', 'مؤجلة', 'ملغاة'];
const ST_KEY = { 'جديدة': 'new', 'قيد الدراسة': 'study', 'معتمدة': 'ok', 'مؤجلة': 'later', 'ملغاة': 'off' };
const KMIN = 0.05, KMAX = 6;
const TILE = 1800;

const norm = (s) => String(s || '').toLowerCase().replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/[ًٌٍَُِّْـ]/g, '');
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const hash = (s) => { let h = 2166136261; for (const c of String(s)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };
const rng = (seed) => () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const ease = (p) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2);
const mod = (a, n) => ((a % n) + n) % n;
const first = (n) => String(n || '').split(' ')[0];
const rgba = (hex, a) => { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; };
/** blends two #rrggbb colours */
const mixHex = (a, b, t) => {
  const x = parseInt(a.slice(1), 16), y = parseInt(b.slice(1), 16);
  const ch = (sh) => Math.round(((x >> sh) & 255) * (1 - t) + ((y >> sh) & 255) * t);
  return `#${((ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).padStart(6, '0')}`;
};
/** how lit a star is: no sparks = a faint ember, each spark lights it more (0 … 1) */
const litOf = (d) => 1 - Math.exp(-(d.sparks?.length || 0) / 2);
/** soft shadow under canvas text instead of an outline */
function softText(ctx, on) {
  ctx.shadowColor = on ? 'rgba(2,1,8,0.95)' : 'transparent';
  ctx.shadowBlur = on ? 10 : 0;
}
const mine = (d) => !!S.me && (d.by === S.me.name || isSup());

/* ---------- module state ---------- */
const SP = {
  el: null, cv: null, ctx: null, W: 0, H: 0, dpr: 1, font: 'sans-serif', ro: null,
  data: { ideas: [], links: [] }, loaded: false, failed: false, legacy: false, loadedAt: 0, req: 0,
  gals: [], stars: new Map(), links: [], core: { r: 70 },
  cam: { x: 0, y: 0, k: 0.12 }, fly: null, vel: { x: 0, y: 0 }, warp: { x: 0, y: 0, z: 0 }, follow: '',
  t: 0, last: 0, raf: 0, frame: 0, motion: true, visible: true,
  hover: '', hoverGal: null, sel: '', linkFrom: '', ptr: { x: -1e4, y: -1e4 }, ptrs: new Map(), drag: null, pinch: null,
  f: { q: '', st: '' }, auto: { on: false, at: 0, i: -1 }, births: [], off: [],
  bg: null, neb: [], glows: new Map(), earth: null, earthImg: null, intro: true,
};

/* ================================================================ data */
async function load(quiet = false) {
  const req = ++SP.req;
  const r = await act('mind', {}, { reload: false, quiet });
  if (req !== SP.req || !SP.el) return;
  if (!r) { SP.failed = !SP.loaded; paintChrome(); return; }
  SP.data.ideas = r.ideas || [];
  SP.data.links = (r.links || []).filter((l) => l.a.startsWith('i:') && l.b.startsWith('i:'));
  SP.legacy = SP.data.ideas.length > 0 && !('cat' in SP.data.ideas[0]);
  SP.loaded = true; SP.failed = false; SP.loadedAt = Date.now();
  rebuild();
  if (SP.intro) { SP.intro = false; overview(true); }
  paintChrome();
  if (SP.sel) paintPanel();
}

const catOf = (d) => String(d.cat || '').trim() || OTHER;
const shown = (d) => (SP.f.st ? d.status === SP.f.st : (d.status || 'جديدة') !== 'ملغاة')
  && (!SP.f.q || norm(`${d.title} ${d.body} ${d.cat} ${d.by}`).includes(norm(SP.f.q)));

/** galaxies on a ring around the centenary sun; ideas spiral out from each galaxy's heart */
function rebuild() {
  const groups = new Map();
  for (const d of SP.data.ideas) {
    const g = catOf(d);
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(d);
  }
  const rank = (n) => { const i = ORDER.indexOf(n); return i < 0 ? 100 + (n === OTHER ? 50 : 0) : i; };
  const names = [...groups.keys()].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b, 'ar'));
  const old = new Map(SP.gals.map((g) => [g.name, g]));
  let spare = 0;
  SP.gals = names.map((name) => {
    const list = groups.get(name).sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
    const seed = hash(name);
    const prev = old.get(name);
    const g = prev || { name, seed, color: GAL[name] || SPARE[spare++ % SPARE.length], dust: [], neb: null };
    g.list = list;
    g.r = 56 * Math.sqrt(list.length + 0.6) + 110;
    g.spin = (seed % 2 ? 1 : -1) * (0.008 + (seed % 7) * 0.0012);
    if (!prev || Math.abs((prev.dustR || 0) - g.r) > 1) makeDust(g);
    return g;
  });
  const tot = SP.gals.reduce((a, g) => a + g.r * 2 + 260, 0);
  const ring = SP.gals.length <= 1 ? 0 : Math.max(760, tot / (2 * Math.PI));
  let ang = -Math.PI / 2;
  for (const g of SP.gals) {
    const share = ((g.r * 2 + 260) / tot) * Math.PI * 2;
    ang += share / 2;
    const wob = 1 + (((g.seed >> 3) % 100) / 100 - 0.5) * 0.16;
    g.x = Math.cos(ang) * ring * wob;
    g.y = Math.sin(ang) * ring * wob;
    ang += share / 2;
  }
  SP.ring = ring;
  // stars
  const deg = new Map();
  for (const l of SP.data.links) { deg.set(l.a, (deg.get(l.a) || 0) + 1); deg.set(l.b, (deg.get(l.b) || 0) + 1); }
  const prev = SP.stars;
  SP.stars = new Map();
  for (const g of SP.gals) {
    const a0 = (g.seed % 628) / 100;
    g.list.forEach((d, j) => {
      const a = j * 2.39996 + a0;
      const rr = 56 * Math.sqrt(j + 0.7);
      const tw = a + rr * 0.0065;
      const R = rng(hash(d.id));
      const old = prev.get(d.id);
      SP.stars.set(d.id, {
        d, g, lx: Math.cos(tw) * rr, ly: Math.sin(tw) * rr, x: old?.x ?? g.x, y: old?.y ?? g.y,
        rw: Math.min(20, 4.6 + Math.min(8, d.sparks?.length || 0) * 1.7 + Math.min(6, deg.get(`i:${d.id}`) || 0) * 0.6),
        lit: old?.lit ?? litOf(d),
        ph: R() * 6.283, sp: 0.6 + R() * 1.8,
      });
    });
  }
  SP.links = SP.data.links.map((l) => ({ ...l, A: SP.stars.get(l.a.slice(2)), B: SP.stars.get(l.b.slice(2)), ph: (hash(String(l.id)) % 1000) / 1000 })).filter((l) => l.A && l.B);
  if (SP.sel && !SP.stars.has(SP.sel)) closePanel();
  place();
}

function makeDust(g) {
  const R = rng(g.seed);
  const arms = 2 + (g.seed % 2);
  g.dust = Array.from({ length: 140 }, () => {
    const dist = Math.pow(R(), 0.65) * g.r * 1.12;
    const arm = Math.floor(R() * arms);
    const a = (arm / arms) * Math.PI * 2 + dist * 0.011 + (R() - 0.5) * 0.7;
    return { lx: Math.cos(a) * dist, ly: Math.sin(a) * dist, s: 0.6 + R() * 1.6, a: 0.15 + R() * 0.5, w: R() < 0.25 };
  });
  g.dustR = g.r;
  g.neb = nebula(g.color, g.seed);
}

/* ---------- sprites ---------- */
function nebula(color, seed) {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const x = c.getContext('2d');
  const R = rng(seed + 11);
  x.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 16; i++) {
    const px = 128 + (R() - 0.5) * 150, py = 128 + (R() - 0.5) * 150, r = 30 + R() * 80;
    const gr = x.createRadialGradient(px, py, 0, px, py, r);
    const tone = i % 4 === 0 ? '#ffffff' : i % 3 === 0 ? '#5a3cff' : color;
    gr.addColorStop(0, rgba(tone, i % 4 === 0 ? 0.05 : 0.14));
    gr.addColorStop(1, rgba(tone, 0));
    x.fillStyle = gr;
    x.fillRect(0, 0, 256, 256);
  }
  // fade to nothing at the edges so the square never shows
  x.globalCompositeOperation = 'destination-in';
  const m = x.createRadialGradient(128, 128, 0, 128, 128, 128);
  m.addColorStop(0, 'rgba(0,0,0,1)'); m.addColorStop(0.55, 'rgba(0,0,0,0.85)'); m.addColorStop(1, 'rgba(0,0,0,0)');
  x.fillStyle = m;
  x.fillRect(0, 0, 256, 256);
  return c;
}
function glow(color) {
  if (SP.glows.has(color)) return SP.glows.get(color);
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const x = c.getContext('2d');
  const gr = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,0.95)');
  gr.addColorStop(0.18, rgba(color, 0.75));
  gr.addColorStop(0.45, rgba(color, 0.18));
  gr.addColorStop(1, rgba(color, 0));
  x.fillStyle = gr;
  x.fillRect(0, 0, 64, 64);
  SP.glows.set(color, c);
  return c;
}
function makeSky() {
  const R = rng(1926);
  SP.bg = [0.035, 0.09, 0.2].map((p, li) => ({
    p,
    stars: Array.from({ length: [340, 170, 70][li] }, () => {
      const h = R();
      return { x: R() * TILE, y: R() * TILE, s: [0.7, 1.1, 1.7][li] * (0.6 + R() * 0.8), a: 0.3 + R() * 0.7, ph: R() * 6.283, sp: 0.4 + R() * 2.2, c: h < 0.12 ? '#bcd4ff' : h < 0.2 ? '#ffe2b8' : '#ffffff' };
    }),
  }));
  // deep, quiet colour that drifts and slowly changes tone
  SP.neb = [
    { x: 0.16, y: 0.2, r: 0.55, c: '#2a1260', c2: '#0f2f66', a: 0.2, sx: 0.021, sy: 0.017, b: 0.11 },
    { x: 0.84, y: 0.28, r: 0.5, c: '#063f4a', c2: '#1d1660', a: 0.17, sx: 0.016, sy: 0.023, b: 0.09 },
    { x: 0.55, y: 0.06, r: 0.42, c: '#3d0f3a', c2: '#2a1260', a: 0.12, sx: 0.013, sy: 0.019, b: 0.13 },
    { x: 0.5, y: 0.52, r: 0.36, c: '#3a2608', c2: '#3d0f3a', a: 0.08, sx: 0.019, sy: 0.011, b: 0.07 },
  ];
  SP.meteors = [];
  SP.nextMeteor = 6;
}

/* ================================================================ camera */
const toScreen = (x, y) => ({ x: (x - SP.cam.x) * SP.cam.k + SP.W / 2, y: (y - SP.cam.y) * SP.cam.k + SP.H / 2 });
const toWorld = (sx, sy) => ({ x: (sx - SP.W / 2) / SP.cam.k + SP.cam.x, y: (sy - SP.H / 2) / SP.cam.k + SP.cam.y });

function flyTo(x, y, k, { dur, done } = {}) {
  const c = SP.cam;
  k = clamp(k, KMIN, KMAX);
  if (!SP.motion) { Object.assign(c, { x, y, k }); done?.(); return; }
  const dist = Math.hypot(x - c.x, y - c.y) * Math.min(c.k, k);
  const dip = clamp(dist / (Math.max(SP.W, SP.H) * 1.1), 0, 0.72);
  SP.fly = { x0: c.x, y0: c.y, k0: c.k, x1: x, y1: y, k1: k, p: 0, dur: dur || clamp(0.8 + dist / 1500, 0.8, 2.2), dip, done };
  SP.vel.x = SP.vel.y = 0;
}
function fitK() {
  if (!SP.gals.length) return { k: 0.6, x: 0, y: 0 };
  let x0 = -SP.core.r, x1 = SP.core.r, y0 = -SP.core.r, y1 = SP.core.r;
  for (const g of SP.gals) { x0 = Math.min(x0, g.x - g.r); x1 = Math.max(x1, g.x + g.r); y0 = Math.min(y0, g.y - g.r); y1 = Math.max(y1, g.y + g.r); }
  // the toolbar covers the top; the planet rises from the bottom: keep the sky a little above it
  const padTop = SP.W < 720 ? 150 : 110, padBot = Math.round(SP.H * (SP.W < 720 ? 0.16 : 0.2));
  const k = clamp(Math.min(SP.W / (x1 - x0 + 160), (SP.H - padTop - padBot) / (y1 - y0 + 120)), KMIN, 1.2);
  return { k, x: (x0 + x1) / 2, y: (y0 + y1) / 2 - (padTop - padBot) / 2 / k };
}
function overview(intro = false) {
  const f = fitK();
  if (intro && SP.motion) { Object.assign(SP.cam, { x: f.x + 40, y: f.y - 60, k: f.k * 0.18 }); flyTo(f.x, f.y, f.k, { dur: 2.4 }); return; }
  flyTo(f.x, f.y, f.k);
}
function zoomAt(sx, sy, factor) {
  const w = toWorld(sx, sy);
  const k = clamp(SP.cam.k * factor, KMIN, KMAX);
  SP.fly = null;
  SP.cam.k = k;
  SP.cam.x = w.x - (sx - SP.W / 2) / k;
  SP.cam.y = w.y - (sy - SP.H / 2) / k;
  SP.follow = '';
}
function flyToStar(id, k) {
  const st = SP.stars.get(id);
  if (!st) return;
  const target = k || Math.max(SP.cam.k, 1.9);
  // the panel covers one side: aim a little away from it so the star stays in the open
  const off = panelOffset();
  flyTo(st.x + off.x / target, st.y + off.y / target, target, { done: () => { SP.follow = id; } });
  SP.follow = '';
}
function panelOffset() {
  if (!SP.sel && !SP.linkFrom) return { x: 0, y: 0 };
  if (SP.W < 720) return { x: 0, y: SP.H * 0.2 };
  return { x: 190, y: 0 }; // RTL: the panel sits on the right, so the star moves left of centre
}
function flyToGal(g) { flyTo(g.x, g.y, clamp(Math.min(SP.W, SP.H) / (g.r * 2.6), 0.35, 1.6)); }

/* ================================================================ loop */
function frame(now) {
  SP.raf = requestAnimationFrame(frame);
  if (!SP.visible) return;
  const dt = Math.min(0.05, (now - (SP.last || now)) / 1000 || 0.016);
  SP.last = now;
  if (SP.motion) SP.t += dt;
  SP.frame++;
  step(dt || 0.016);
  draw();
}

function step(dt) {
  const c = SP.cam;
  const px = c.x, py = c.y, pk = c.k;
  if (SP.fly) {
    const f = SP.fly;
    f.p = Math.min(1, f.p + dt / f.dur);
    const e = ease(f.p);
    c.x = f.x0 + (f.x1 - f.x0) * e;
    c.y = f.y0 + (f.y1 - f.y0) * e;
    c.k = Math.exp(Math.log(f.k0) + (Math.log(f.k1) - Math.log(f.k0)) * e) * (1 - f.dip * Math.sin(Math.PI * f.p));
    if (f.p >= 1) { SP.fly = null; f.done?.(); }
  } else if (!SP.drag && !SP.pinch && Math.abs(SP.vel.x) + Math.abs(SP.vel.y) > 2) {
    c.x -= (SP.vel.x * dt) / c.k;
    c.y -= (SP.vel.y * dt) / c.k;
    const fr = Math.exp(-dt * 4.2);
    SP.vel.x *= fr; SP.vel.y *= fr;
  }
  if (!Number.isFinite(c.x + c.y + c.k)) { SP.fly = null; SP.follow = ''; Object.assign(c, fitK()); }
  place();
  // keep a selected star in view while its galaxy turns
  if (SP.follow && !SP.fly && !SP.drag) {
    const st = SP.stars.get(SP.follow);
    if (st) {
      const off = panelOffset();
      const tx = st.x + off.x / c.k, ty = st.y + off.y / c.k;
      const a = 1 - Math.exp(-dt * 2.5);
      c.x += (tx - c.x) * a; c.y += (ty - c.y) * a;
    }
  }
  // camera speed drives the warp streaks
  const vx = ((c.x - px) * c.k) / dt, vy = ((c.y - py) * c.k) / dt, vz = (Math.log(c.k) - Math.log(pk)) / dt;
  const s = 1 - Math.exp(-dt * 10);
  SP.warp.x += (vx - SP.warp.x) * s; SP.warp.y += (vy - SP.warp.y) * s; SP.warp.z += (vz - SP.warp.z) * s;
  // hover
  if (!SP.drag && !SP.pinch && SP.frame % 2 === 0) {
    const h = hit(SP.ptr.x, SP.ptr.y);
    const id = h?.star?.d.id || '';
    const gal = !id ? h?.gal || null : null;
    if (id !== SP.hover || gal !== SP.hoverGal) {
      SP.hover = id; SP.hoverGal = gal;
      SP.cv.style.cursor = SP.linkFrom ? 'crosshair' : id || gal || h?.core ? 'pointer' : 'grab';
      tip(h);
    }
  }
  // autopilot: a calm tour from star to star
  if (SP.auto.on && !SP.fly && SP.t - SP.auto.at > 5.5) autoNext();
}

function place() {
  const t = SP.t;
  for (const g of SP.gals) g.rot = g.spin * t;
  for (const st of SP.stars.values()) {
    const a = st.g.rot, ca = Math.cos(a), sa = Math.sin(a);
    st.x = st.g.x + st.lx * ca - st.ly * sa;
    st.y = st.g.y + st.lx * sa + st.ly * ca;
  }
}

/* ================================================================ draw */
function draw() {
  const { ctx, W, H, cam } = SP;
  const k = cam.k;
  ctx.setTransform(SP.dpr, 0, 0, SP.dpr, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#010006'); bg.addColorStop(1, '#03020a');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  drawSkyNebulae();
  drawStarfield();
  drawMeteors();
  drawEarth();
  drawVignette();
  // who is near the selected star (for the focus dim)
  SP.near = new Set();
  if (SP.sel) for (const l of SP.links) { if (l.A.d.id === SP.sel) SP.near.add(l.B.d.id); else if (l.B.d.id === SP.sel) SP.near.add(l.A.d.id); }

  // the centenary sun and the orbit that carries the galaxies
  const core = toScreen(0, 0);
  if (SP.ring) {
    ctx.globalAlpha = clamp(0.2 - (k - 0.3) * 0.1, 0.05, 0.16);
    ctx.strokeStyle = '#ffd166';
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 10]);
    ctx.beginPath(); ctx.arc(core.x, core.y, SP.ring * k, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);
  }
  for (const g of SP.gals) drawGalaxy(g);
  drawCore(core);
  drawLinks();
  const labels = [];
  for (const st of SP.stars.values()) drawStar(st, labels);
  drawBirths();
  drawLinking();
  drawLabels(labels);
  drawGalaxyNames();
  drawSelection();
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  if (SP.frame % 10 === 0) hud();
}

function drawSkyNebulae() {
  const { ctx, W, H, cam } = SP;
  const t = SP.motion ? SP.t : 0;
  ctx.globalCompositeOperation = 'lighter';
  SP.neb.forEach((n, i) => {
    const x = (n.x + Math.sin(t * n.sx + i * 1.7) * 0.07) * W - cam.x * cam.k * 0.012;
    const y = (n.y + Math.cos(t * n.sy + i) * 0.05) * H - cam.y * cam.k * 0.012;
    const r = n.r * Math.max(W, H) * (1 + 0.08 * Math.sin(t * n.b * 0.7 + i));
    const c = mixHex(n.c, n.c2, 0.5 + 0.5 * Math.sin(t * 0.035 + i * 1.3));
    const a = n.a * (0.7 + 0.3 * Math.sin(t * n.b + i * 2.1));
    const gr = ctx.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, rgba(c, a)); gr.addColorStop(0.5, rgba(c, a * 0.35)); gr.addColorStop(1, rgba(c, 0));
    ctx.globalAlpha = 1;
    ctx.fillStyle = gr;
    ctx.fillRect(0, 0, W, H);
  });
  ctx.globalCompositeOperation = 'source-over';
}

/** now and then a shooting star crosses the far sky */
function drawMeteors() {
  const { ctx, W, H } = SP;
  if (!SP.motion) return;
  if (SP.t > SP.nextMeteor) {
    const fromLeft = Math.random() < 0.5;
    SP.meteors.push({ t0: SP.t, x: W * (0.1 + Math.random() * 0.8), y: H * (0.05 + Math.random() * 0.35), a: (fromLeft ? 0.35 : Math.PI - 0.35) + (Math.random() - 0.5) * 0.3, len: 120 + Math.random() * 160, sp: 520 + Math.random() * 320 });
    SP.nextMeteor = SP.t + 7 + Math.random() * 11;
  }
  SP.meteors = SP.meteors.filter((m) => SP.t - m.t0 < 1.2);
  ctx.globalCompositeOperation = 'lighter';
  ctx.lineCap = 'round';
  for (const m of SP.meteors) {
    const p = (SP.t - m.t0) / 1.2;
    const d = (SP.t - m.t0) * m.sp;
    const hx = m.x + Math.cos(m.a) * d, hy = m.y + Math.sin(m.a) * d;
    const tl = m.len * Math.min(1, p * 3);
    const tx = hx - Math.cos(m.a) * tl, ty = hy - Math.sin(m.a) * tl;
    const g = ctx.createLinearGradient(hx, hy, tx, ty);
    const a = Math.sin(p * Math.PI) * 0.7;
    g.addColorStop(0, `rgba(220,235,255,${a})`); g.addColorStop(1, 'rgba(160,190,255,0)');
    ctx.globalAlpha = 1;
    ctx.strokeStyle = g;
    ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(tx, ty); ctx.stroke();
  }
  ctx.lineCap = 'butt';
  ctx.globalCompositeOperation = 'source-over';
}

/** darker corners: the eye stays on the ideas */
function drawVignette() {
  const { ctx, W, H } = SP;
  const g = ctx.createRadialGradient(W / 2, H * 0.45, Math.min(W, H) * 0.35, W / 2, H * 0.45, Math.hypot(W, H) * 0.62);
  g.addColorStop(0, 'rgba(1,0,6,0)'); g.addColorStop(1, 'rgba(1,0,6,0.6)');
  ctx.globalAlpha = 1;
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
}

function drawStarfield() {
  const { ctx, W, H, cam, warp } = SP;
  const sp = Math.hypot(warp.x, warp.y);
  for (const L of SP.bg) {
    const z = clamp(Math.pow(cam.k / 0.6, L.p * 1.5), 0.55, 3);
    const T = TILE * z;
    const ox = cam.x * cam.k * L.p, oy = cam.y * cam.k * L.p;
    const nx = Math.ceil(W / 2 / T), ny = Math.ceil(H / 2 / T);
    // streak vector per layer (screen px): pan moves the field against the motion, zoom pushes it outwards
    const sx = -warp.x * L.p * 0.06, sy = -warp.y * L.p * 0.06, sz = warp.z * 0.06 * (L.p * 5);
    const streak = sp * L.p > 40 || Math.abs(warp.z) > 0.4;
    for (const s of L.stars) {
      let u = (s.x - TILE / 2) * z - ox, v = (s.y - TILE / 2) * z - oy;
      u = mod(u + T / 2, T) - T / 2; v = mod(v + T / 2, T) - T / 2;
      const tw = SP.motion ? 0.6 + 0.4 * Math.sin(SP.t * s.sp + s.ph) : 1;
      ctx.globalAlpha = s.a * tw * 0.72;
      ctx.fillStyle = s.c;
      for (let i = -nx; i <= nx; i++) {
        const X = W / 2 + u + i * T;
        if (X < -60 || X > W + 60) continue;
        for (let j = -ny; j <= ny; j++) {
          const Y = H / 2 + v + j * T;
          if (Y < -60 || Y > H + 60) continue;
          if (streak) {
            const dx = clamp(sx + (X - W / 2) * sz, -160, 160), dy = clamp(sy + (Y - H / 2) * sz, -160, 160);
            if (Math.abs(dx) + Math.abs(dy) > 2) {
              ctx.strokeStyle = s.c; ctx.lineWidth = s.s;
              ctx.beginPath(); ctx.moveTo(X, Y); ctx.lineTo(X - dx, Y - dy); ctx.stroke();
              continue;
            }
          }
          ctx.fillRect(X, Y, s.s, s.s);
        }
      }
    }
  }
}

function drawEarth() {
  const { ctx, W, H, cam } = SP;
  if (!SP.earth) SP.earth = createEarth();
  // the planet is far away: it answers the camera only a little (a slight slide, turn and swell)
  const q = (v, step) => Math.round(v / step) * step;
  const view = {
    dx: -clamp(cam.x * cam.k * 0.035, -70, 70),
    dy: -clamp(cam.y * cam.k * 0.025, -40, 40),
    dlon: q(clamp(cam.x * 0.0035, -5, 5), 0.25),
    zoom: q(clamp(Math.pow(cam.k / 0.5, 0.07), 0.9, 1.12), 0.005),
    font: SP.font,
  };
  SP.earth.draw(ctx, W, H, SP.dpr, { view, t: SP.t, motion: SP.motion, frame: SP.frame });
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
}

function drawCore(s) {
  const { ctx, cam } = SP;
  const r = clamp(SP.core.r * cam.k, 8, 120);
  if (s.x < -r * 4 || s.y < -r * 4 || s.x > SP.W + r * 4 || s.y > SP.H + r * 4) return;
  ctx.globalCompositeOperation = 'lighter';
  const g = ctx.createRadialGradient(s.x, s.y, 0, s.x, s.y, r * 3.2);
  g.addColorStop(0, 'rgba(255,240,200,0.95)'); g.addColorStop(0.14, 'rgba(255,209,102,0.7)'); g.addColorStop(0.4, 'rgba(255,170,60,0.18)'); g.addColorStop(1, 'rgba(255,140,40,0)');
  ctx.globalAlpha = 1;
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(s.x, s.y, r * 3.2, 0, Math.PI * 2); ctx.fill();
  // slow corona rays
  ctx.strokeStyle = 'rgba(255,209,102,0.22)';
  ctx.lineWidth = 1;
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2 + SP.t * 0.05;
    const l = r * (1.4 + 0.5 * Math.sin(SP.t * 0.7 + i * 1.7));
    ctx.beginPath(); ctx.moveTo(s.x + Math.cos(a) * r * 0.5, s.y + Math.sin(a) * r * 0.5); ctx.lineTo(s.x + Math.cos(a) * l, s.y + Math.sin(a) * l); ctx.stroke();
  }
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = '#fff6dd';
  ctx.beginPath(); ctx.arc(s.x, s.y, r * 0.32, 0, Math.PI * 2); ctx.fill();
  if (cam.k < 1.4) {
    ctx.globalAlpha = clamp((1.4 - cam.k) / 0.5, 0, 1);
    ctx.textAlign = 'center';
    ctx.font = `700 ${clamp(r * 0.32, 12, 20)}px ${SP.font}`;
    softText(ctx, true);
    ctx.fillStyle = '#ffe7a8';
    ctx.fillText('مئوية العمل البلدي', s.x, s.y + r * 1.25 + 14);
    ctx.font = `600 ${clamp(r * 0.22, 10, 14)}px ${SP.font}`;
    ctx.fillStyle = 'rgba(255,231,168,0.7)';
    ctx.fillText('1926 — 2026', s.x, s.y + r * 1.25 + 32);
    softText(ctx, false);
  }
  ctx.globalAlpha = 1;
}

function drawGalaxy(g) {
  const { ctx, cam } = SP;
  const s = toScreen(g.x, g.y);
  const R = g.r * cam.k;
  if (s.x < -R * 1.8 || s.y < -R * 1.8 || s.x > SP.W + R * 1.8 || s.y > SP.H + R * 1.8) return;
  ctx.globalCompositeOperation = 'lighter';
  const sz = R * 3.1;
  ctx.save();
  ctx.translate(s.x, s.y);
  ctx.rotate(g.rot * 0.6 + (g.seed % 314) / 100);
  ctx.globalAlpha = (SP.hoverGal === g ? 0.75 : 0.42) * (SP.motion ? 0.9 + 0.1 * Math.sin(SP.t * 0.4 + g.seed) : 1);
  ctx.drawImage(g.neb, -sz / 2, -sz / 2, sz, sz);
  ctx.restore();
  // dust in spiral arms
  const a = g.rot, ca = Math.cos(a), sa = Math.sin(a);
  ctx.fillStyle = g.color;
  for (const p of g.dust) {
    const x = s.x + (p.lx * ca - p.ly * sa) * cam.k, y = s.y + (p.lx * sa + p.ly * ca) * cam.k;
    ctx.globalAlpha = p.a * (p.w ? 0.65 : 0.35);
    const z = p.s * clamp(cam.k, 0.5, 1.6);
    ctx.fillRect(x, y, z, z);
  }
  // heart
  const hr = clamp(R * 0.16, 4, 60);
  const gr = ctx.createRadialGradient(s.x, s.y, 0, s.x, s.y, hr);
  gr.addColorStop(0, rgba('#ffffff', 0.32)); gr.addColorStop(0.3, rgba(g.color, 0.22)); gr.addColorStop(1, rgba(g.color, 0));
  ctx.globalAlpha = 1;
  ctx.fillStyle = gr;
  ctx.beginPath(); ctx.arc(s.x, s.y, hr, 0, Math.PI * 2); ctx.fill();
  ctx.globalCompositeOperation = 'source-over';
}

function linkState(l) {
  const focus = SP.sel || SP.hover;
  const hi = !!focus && (l.A.d.id === focus || l.B.d.id === focus);
  const dim = !shown(l.A.d) || !shown(l.B.d);
  return { hi, dim };
}
function drawLinks() {
  const { ctx, cam } = SP;
  for (const l of SP.links) {
    const a = toScreen(l.A.x, l.A.y), b = toScreen(l.B.x, l.B.y);
    if (Math.max(a.x, b.x) < -20 || Math.min(a.x, b.x) > SP.W + 20 || Math.max(a.y, b.y) < -20 || Math.min(a.y, b.y) > SP.H + 20) continue;
    const { hi, dim } = linkState(l);
    const gr = ctx.createLinearGradient(a.x, a.y, b.x, b.y);
    gr.addColorStop(0, l.A.g.color); gr.addColorStop(1, l.B.g.color);
    ctx.strokeStyle = gr;
    const far = l.A.g !== l.B.g; // links between galaxies stay faint until you look at them
    ctx.globalAlpha = dim ? 0.05 : hi ? 0.9 : SP.sel ? 0.1 : far ? 0.12 : 0.32;
    ctx.lineWidth = hi ? 1.8 : 1;
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    if (dim) continue;
    // a pulse of light travels along the constellation
    const p = SP.motion ? mod(SP.t * 0.16 + l.ph, 1) : 0.5;
    const x = a.x + (b.x - a.x) * p, y = a.y + (b.y - a.y) * p;
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = hi ? 1 : far ? 0.25 : 0.55;
    const z = hi ? 14 : 9;
    ctx.drawImage(glow(p < 0.5 ? l.A.g.color : l.B.g.color), x - z / 2, y - z / 2, z, z);
    ctx.globalCompositeOperation = 'source-over';
    if (hi && l.label && cam.k > 0.6 && Math.hypot(b.x - a.x, b.y - a.y) > 150) {
      ctx.globalAlpha = 0.9;
      ctx.font = `500 11px ${SP.font}`;
      ctx.textAlign = 'center';
      const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      softText(ctx, true);
      ctx.fillStyle = 'rgba(255,255,255,0.8)';
      ctx.fillText(l.label, mx, my - 6);
      softText(ctx, false);
    }
  }
  ctx.globalAlpha = 1;
}

function starRadius(st) {
  let r = clamp(st.rw * SP.cam.k, 2.4, 26);
  if (st.d.id === SP.hover) r *= 1.25;
  const b = SP.births.find((x) => x.id === st.d.id);
  if (b) { const p = clamp((SP.t - b.t0) / 1.1, 0, 1); r *= p < 1 ? 1.6 * Math.sin(p * Math.PI * 0.5) + (1 - p) * 0.4 : 1; }
  return r;
}
function drawStar(st, labels) {
  const { ctx, cam } = SP;
  const s = toScreen(st.x, st.y);
  if (s.x < -60 || s.y < -60 || s.x > SP.W + 60 || s.y > SP.H + 60) return;
  const d = st.d;
  const vis = shown(d);
  const status = d.status || 'جديدة';
  const off = status === 'ملغاة';
  const color = off ? '#8d8aa6' : st.g.color;
  const r = starRadius(st);
  // sparks light a star: it warms up smoothly when someone sparks it
  st.lit += (litOf(d) - st.lit) * 0.06;
  const lit = off ? 0 : st.lit;
  const hov = d.id === SP.hover || d.id === SP.sel;
  const focus = SP.sel && d.id !== SP.sel && !SP.near.has(d.id) ? 0.38 : 1;
  const base = (!vis ? 0.12 : status === 'مؤجلة' ? 0.5 : off ? 0.4 : 1) * focus;
  // unlit stars flicker like embers; lit ones breathe slowly
  const tw = !SP.motion ? 1 : lit > 0.3 ? 0.88 + 0.12 * Math.sin(SP.t * 1.1 + st.ph) : 0.7 + 0.3 * Math.sin(SP.t * st.sp * 1.4 + st.ph);
  ctx.globalCompositeOperation = 'lighter';
  // halo in the galaxy's colour: faint for an idea nobody sparked yet
  ctx.globalAlpha = base * tw * (0.3 + 0.55 * lit + (hov ? 0.2 : 0));
  const gz = r * (3.6 + 4.4 * lit);
  ctx.drawImage(glow(color), s.x - gz / 2, s.y - gz / 2, gz, gz);
  // a warm golden corona that only sparks give
  if (lit > 0.05) {
    ctx.globalAlpha = base * tw * lit * 0.6;
    const cz = r * (2.4 + 3.6 * lit);
    ctx.drawImage(glow('#ffc861'), s.x - cz / 2, s.y - cz / 2, cz, cz);
  }
  ctx.globalCompositeOperation = 'source-over';
  // core: a small cool point, white-hot once lit
  ctx.globalAlpha = base * (0.72 + 0.28 * Math.max(lit, hov ? 0.6 : 0)) * (lit > 0.3 ? 1 : 0.8 + 0.2 * tw);
  ctx.fillStyle = lit > 0.3 || hov ? '#fffaf0' : mixHex(color, '#ffffff', 0.45);
  ctx.beginPath(); ctx.arc(s.x, s.y, Math.max(1.3, r * (0.26 + 0.16 * lit)), 0, Math.PI * 2); ctx.fill();
  // light rays only on sparked stars, longer with every spark; the brightest get a second, finer cross
  if (vis && lit > 0.3 && r > 4) {
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = mixHex(color, '#ffe6a8', 0.5);
    ctx.lineWidth = 1;
    const l = r * (1.4 + 2.6 * lit) * (0.92 + 0.08 * tw);
    ctx.globalAlpha = base * 0.55 * lit * tw;
    ctx.beginPath(); ctx.moveTo(s.x - l, s.y); ctx.lineTo(s.x + l, s.y); ctx.moveTo(s.x, s.y - l); ctx.lineTo(s.x, s.y + l); ctx.stroke();
    if (lit > 0.75) {
      const q = l * 0.45;
      ctx.globalAlpha = base * 0.3 * tw;
      ctx.beginPath(); ctx.moveTo(s.x - q, s.y - q); ctx.lineTo(s.x + q, s.y + q); ctx.moveTo(s.x + q, s.y - q); ctx.lineTo(s.x - q, s.y + q); ctx.stroke();
    }
    ctx.globalCompositeOperation = 'source-over';
  }
  if (vis) {
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = color;
    if (status === 'قيد الدراسة') {
      // under study: a dashed ring that turns slowly
      ctx.globalAlpha = 0.75;
      ctx.setLineDash([3, 4]);
      ctx.lineDashOffset = -SP.t * 8;
      ctx.beginPath(); ctx.arc(s.x, s.y, r * 1.35 + 3, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
    } else if (status === 'معتمدة') {
      // approved: the star gets a planet ring
      ctx.globalAlpha = 0.85;
      ctx.beginPath(); ctx.ellipse(s.x, s.y, r * 1.9 + 3, r * 0.55 + 1.5, -0.4, 0, Math.PI * 2); ctx.stroke();
    }
    if (d.task || d.project) {
      // it became work: a small moon in orbit
      const a = SP.t * 1.3 + st.ph;
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#2ee6d6';
      ctx.beginPath(); ctx.arc(s.x + Math.cos(a) * (r * 1.6 + 6), s.y + Math.sin(a) * (r * 0.9 + 4), 2.4, 0, Math.PI * 2); ctx.fill();
    }
    if (d.sparks?.length && cam.k > 0.5) {
      ctx.globalAlpha = 0.9 * focus;
      ctx.fillStyle = '#ffd166';
      ctx.font = `700 10px ${SP.font}`;
      ctx.textAlign = 'center';
      ctx.fillText(`✦${d.sparks.length}`, s.x + r + 8, s.y - r - 2);
    }
  }
  ctx.globalAlpha = 1;
  // labels are drawn later, on top of everything
  const strong = d.id === SP.hover || d.id === SP.sel || d.id === SP.linkFrom;
  const near = SP.near.has(d.id);
  if (vis && (strong || near || cam.k > 1.05 || (SP.f.q && cam.k > 0.25))) labels.push({ s, r, st, strong, dim: focus < 1 });
}

function drawLabels(list) {
  const { ctx } = SP;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  // simple collision pass: strong labels first, skip labels that overlap
  list.sort((a, b) => (b.strong ? 1 : 0) - (a.strong ? 1 : 0));
  const boxes = [];
  for (const L of list) {
    const t = L.st.d.title.length > 38 ? `${L.st.d.title.slice(0, 36)}…` : L.st.d.title;
    const fs = L.strong ? 14 : 12.5;
    ctx.font = `${L.strong ? 700 : 600} ${fs}px ${SP.font}`;
    const w = ctx.measureText(t).width;
    // the selected star wears corner brackets: its name sits below them
    const sel = L.st.d.id === (SP.sel || SP.linkFrom);
    const x = L.s.x, y = L.s.y + (sel ? L.r * 1.6 + 14 : L.r) + fs + 6;
    const box = [x - w / 2 - 4, y - fs, x + w / 2 + 4, y + 4];
    if (!L.strong && boxes.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) continue;
    boxes.push(box);
    ctx.globalAlpha = L.strong ? 1 : L.dim ? 0.45 : 0.86;
    softText(ctx, true);
    ctx.fillStyle = L.strong ? '#ffffff' : 'rgba(240,238,255,0.92)';
    ctx.fillText(t, x, y);
  }
  softText(ctx, false);
  ctx.globalAlpha = 1;
}

function drawGalaxyNames() {
  const { ctx, cam } = SP;
  const a = clamp((1.15 - cam.k) / 0.45, 0, 1);
  if (a <= 0.01) return;
  ctx.textAlign = 'center';
  for (const g of SP.gals) {
    const s = toScreen(g.x, g.y);
    const R = g.r * cam.k;
    if (s.x < -200 || s.x > SP.W + 200 || s.y < -100 || s.y > SP.H + 200) continue;
    const fs = clamp(13 + R * 0.05, 13, 24);
    const y = s.y + R * 0.95 + fs + 4;
    ctx.globalAlpha = a * (SP.hoverGal === g ? 1 : 0.88);
    ctx.font = `800 ${fs}px ${SP.font}`;
    softText(ctx, true);
    ctx.fillStyle = mixHex(g.color, '#ffffff', 0.15);
    ctx.fillText(g.name, s.x, y);
    ctx.font = `600 ${clamp(fs * 0.6, 10, 13)}px ${SP.font}`;
    ctx.fillStyle = 'rgba(255,255,255,0.65)';
    const n = g.list.filter(shown).length;
    ctx.fillText(`${n} ${n === 1 ? 'فكرة' : n === 2 ? 'فكرتان' : n <= 10 ? 'أفكار' : 'فكرة'}`, s.x, y + fs * 0.8 + 4);
  }
  softText(ctx, false);
  ctx.globalAlpha = 1;
}

function drawSelection() {
  const id = SP.sel || SP.linkFrom;
  const st = id && SP.stars.get(id);
  if (!st) return;
  const { ctx } = SP;
  const s = toScreen(st.x, st.y);
  const r = starRadius(st) * 1.6 + 10 + (SP.motion ? Math.sin(SP.t * 3) * 2 : 0);
  // sharp corner brackets, like the rest of the site
  ctx.strokeStyle = SP.linkFrom ? '#2ee6d6' : '#ffffff';
  ctx.lineWidth = 1.6;
  ctx.globalAlpha = 0.95;
  const c = Math.max(6, r * 0.38);
  for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    const x = s.x + sx * r, y = s.y + sy * r;
    ctx.beginPath(); ctx.moveTo(x - sx * c, y); ctx.lineTo(x, y); ctx.lineTo(x, y - sy * c); ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

function drawLinking() {
  if (!SP.linkFrom) return;
  const st = SP.stars.get(SP.linkFrom);
  if (!st) return;
  const { ctx } = SP;
  const a = toScreen(st.x, st.y);
  const h = SP.hover && SP.hover !== SP.linkFrom ? SP.stars.get(SP.hover) : null;
  const b = h ? toScreen(h.x, h.y) : SP.ptr;
  if (b.x < -1000) return;
  ctx.strokeStyle = '#2ee6d6';
  ctx.globalAlpha = 0.9;
  ctx.lineWidth = 1.5;
  ctx.setLineDash([6, 6]);
  ctx.lineDashOffset = -SP.t * 30;
  ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
  ctx.setLineDash([]);
  ctx.globalAlpha = 1;
}

function drawBirths() {
  const { ctx } = SP;
  SP.births = SP.births.filter((b) => SP.t - b.t0 < 2.2);
  for (const b of SP.births) {
    const st = SP.stars.get(b.id);
    if (!st) continue;
    const s = toScreen(st.x, st.y);
    const p = (SP.t - b.t0) / 2.2;
    for (let i = 0; i < 3; i++) {
      const q = clamp(p * 1.4 - i * 0.18, 0, 1);
      if (q <= 0 || q >= 1) continue;
      ctx.globalAlpha = (1 - q) * 0.9;
      ctx.strokeStyle = i === 1 ? '#ffffff' : st.g.color;
      ctx.lineWidth = 2 - q * 1.5;
      ctx.beginPath(); ctx.arc(s.x, s.y, 6 + q * 120, 0, Math.PI * 2); ctx.stroke();
    }
    if (p < 0.25) {
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 1 - p * 4;
      const z = 140 * (1 - p * 2);
      ctx.drawImage(glow(st.g.color), s.x - z / 2, s.y - z / 2, z, z);
      ctx.globalCompositeOperation = 'source-over';
    }
  }
  ctx.globalAlpha = 1;
}

/* ================================================================ picking */
function hit(x, y) {
  if (x < -1000) return null;
  let best = null, bd = Infinity;
  for (const st of SP.stars.values()) {
    if (!shown(st.d)) continue;
    const s = toScreen(st.x, st.y);
    const r = Math.max(14, starRadius(st) + 8);
    const d = Math.hypot(s.x - x, s.y - y);
    if (d < r && d < bd) { bd = d; best = st; }
  }
  if (best) return { star: best };
  const c = toScreen(0, 0);
  if (Math.hypot(c.x - x, c.y - y) < clamp(SP.core.r * SP.cam.k, 8, 120) * 1.2) return { core: true };
  if (SP.cam.k < 0.9) {
    for (const g of SP.gals) {
      const s = toScreen(g.x, g.y);
      if (Math.hypot(s.x - x, s.y - y) < g.r * SP.cam.k * 1.05) return { gal: g };
    }
  }
  return null;
}

function tip(h) {
  const el = SP.el?.querySelector('.sp-tip');
  if (!el) return;
  if (!h || (!h.star && !h.gal) || SP.drag || coarse()) { el.hidden = true; return; }
  if (h.star) {
    const d = h.star.d;
    el.innerHTML = `<b style="color:${esc(h.star.g.color)}">${esc(h.star.g.name)}</b><span>${esc(d.title)}</span><small>${esc(first(d.by))} · ${esc(d.status || 'جديدة')}${d.sparks?.length ? ` · ✦ ${d.sparks.length}` : ''}</small>`;
  } else {
    el.innerHTML = `<b style="color:${esc(h.gal.color)}">مجرة ${esc(h.gal.name)}</b><small>${h.gal.list.length} فكرة · اضغط للغوص فيها</small>`;
  }
  el.hidden = false;
  positionTip();
}
function positionTip() {
  const el = SP.el?.querySelector('.sp-tip');
  if (!el || el.hidden) return;
  el.style.transform = `translate(${Math.round(SP.ptr.x + 16)}px, ${Math.round(SP.ptr.y + 18)}px)`;
}
const coarse = () => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

/* ================================================================ input */
function onDown(e) {
  if (e.button !== undefined && e.button > 0) return;
  SP.cv.setPointerCapture?.(e.pointerId);
  const p = pt(e);
  SP.ptrs.set(e.pointerId, p);
  stopAuto();
  if (SP.ptrs.size === 2) {
    const [a, b] = [...SP.ptrs.values()];
    SP.pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), k: SP.cam.k, w: toWorld((a.x + b.x) / 2, (a.y + b.y) / 2) };
    SP.drag = null;
    return;
  }
  SP.drag = { x: p.x, y: p.y, x0: p.x, y0: p.y, at: performance.now(), moved: false, vx: 0, vy: 0 };
  SP.vel.x = SP.vel.y = 0;
}
function onMove(e) {
  const p = pt(e);
  SP.ptr = p;
  positionTip();
  if (SP.ptrs.has(e.pointerId)) SP.ptrs.set(e.pointerId, p);
  if (SP.pinch && SP.ptrs.size >= 2) {
    const [a, b] = [...SP.ptrs.values()];
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    const k = clamp(SP.pinch.k * (d / SP.pinch.d), KMIN, KMAX);
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    SP.fly = null; SP.follow = '';
    SP.cam.k = k;
    SP.cam.x = SP.pinch.w.x - (mx - SP.W / 2) / k;
    SP.cam.y = SP.pinch.w.y - (my - SP.H / 2) / k;
    return;
  }
  const g = SP.drag;
  if (!g) return;
  const dx = p.x - g.x, dy = p.y - g.y;
  if (!g.moved && Math.hypot(p.x - g.x0, p.y - g.y0) > 5) { g.moved = true; SP.fly = null; SP.follow = ''; SP.el.classList.add('dragging'); }
  if (!g.moved) return;
  SP.cam.x -= dx / SP.cam.k;
  SP.cam.y -= dy / SP.cam.k;
  const now = performance.now(), dt = Math.max(1, now - g.at) / 1000;
  g.vx = g.vx * 0.6 + (dx / dt) * 0.4; g.vy = g.vy * 0.6 + (dy / dt) * 0.4;
  g.x = p.x; g.y = p.y; g.at = now;
}
function onUp(e) {
  SP.ptrs.delete(e.pointerId);
  if (SP.pinch) { if (SP.ptrs.size < 2) SP.pinch = null; SP.drag = null; return; }
  const g = SP.drag;
  SP.drag = null;
  SP.el.classList.remove('dragging');
  if (!g) return;
  if (g.moved) {
    if (performance.now() - g.at < 80) { SP.vel.x = clamp(g.vx, -3000, 3000); SP.vel.y = clamp(g.vy, -3000, 3000); }
    return;
  }
  click(g.x0, g.y0);
}
function click(x, y) {
  const h = hit(x, y);
  if (SP.linkFrom) {
    if (h?.star && h.star.d.id !== SP.linkFrom) finishLink(h.star.d.id);
    else if (!h) cancelLink();
    return;
  }
  if (h?.star) { select(h.star.d.id); return; }
  if (h?.gal) { flyToGal(h.gal); return; }
  if (h?.core) { closePanel(); overview(); return; }
  if (SP.sel) closePanel();
}
function onWheel(e) {
  e.preventDefault();
  stopAuto();
  const p = pt(e);
  const dy = e.deltaMode === 1 ? e.deltaY * 32 : e.deltaY;
  zoomAt(p.x, p.y, Math.exp(-dy * (e.ctrlKey ? 0.012 : 0.0016)));
}
function onDbl(e) {
  const p = pt(e);
  if (hit(p.x, p.y)?.star) return;
  const w = toWorld(p.x, p.y);
  flyTo(w.x, w.y, SP.cam.k * 2.2, { dur: 0.7 });
}
function onKey(e) {
  if (e.target.closest('input,textarea,select,[contenteditable]')) return;
  const c = SP.cam, step = 90 / c.k;
  const k = e.key;
  if (k === 'ArrowLeft') { c.x -= step; SP.follow = ''; }
  else if (k === 'ArrowRight') { c.x += step; SP.follow = ''; }
  else if (k === 'ArrowUp') { c.y -= step; SP.follow = ''; }
  else if (k === 'ArrowDown') { c.y += step; SP.follow = ''; }
  else if (k === '+' || k === '=') zoomAt(SP.W / 2, SP.H / 2, 1.3);
  else if (k === '-' || k === '_') zoomAt(SP.W / 2, SP.H / 2, 1 / 1.3);
  else if (k === '0' || k === 'Home') overview();
  else if (k === 'Escape') { if (SP.linkFrom) cancelLink(); else closePanel(); }
  else if (k === 'n' || k === 'ن') { stopAuto(); autoNext(); }
  else return;
  e.preventDefault();
}
const pt = (e) => { const r = SP.cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };

/* ================================================================ selection + panel */
function select(id, { fly = true } = {}) {
  if (!SP.stars.has(id)) return;
  SP.sel = id;
  paintPanel();
  if (fly) flyToStar(id);
}
function closePanel() {
  SP.sel = '';
  SP.follow = '';
  const p = SP.el?.querySelector('.sp-panel');
  if (p) { p.classList.remove('open'); p.setAttribute('aria-hidden', 'true'); }
}

function panelHTML(d) {
  const st = SP.stars.get(d.id);
  const g = st.g;
  const sup = isSup();
  const status = d.status || 'جديدة';
  const lit = d.sparks?.includes(S.me?.name);
  const linked = SP.links.filter((l) => l.A.d.id === d.id || l.B.d.id === d.id).map((l) => ({ l, o: l.A.d.id === d.id ? l.B : l.A }));
  const proj = d.project ? S.projects.find((p) => p.id === d.project) : null;
  return `
    <header class="sp-ph">
      <span class="sp-gal" style="--c:${esc(g.color)}"><i></i>${esc(g.name)}</span>
      <button type="button" class="icon-btn" data-sp-close aria-label="إغلاق">${icon('x')}</button>
    </header>
    <h2>${esc(d.title)}</h2>
    ${d.body ? `<p class="sp-body">${linkify(d.body)}</p>` : ''}
    <p class="sp-meta">${icon('user')}${esc(d.by)} · ${timeAgo(d.at)}</p>
    <div class="sp-row">
      ${sup && !SP.legacy
        ? `<label class="sp-status st-${ST_KEY[status] || 'new'}"><span>الحالة</span><select data-sp-status>${STATUS.map((s) => `<option${s === status ? ' selected' : ''}>${s}</option>`).join('')}</select></label>`
        : `<span class="sp-pill st-${ST_KEY[status] || 'new'}">${esc(status)}</span>`}
      ${canAdd() ? `<button type="button" class="sp-spark${lit ? ' on' : ''}" data-sp-spark aria-pressed="${!!lit}" title="${d.sparks?.length ? `أشعلها: ${esc(d.sparks.join('، '))}` : 'أشعل الفكرة إذا أعجبتك'}">✦ <span>${lit ? 'أشعلتها' : 'أشعِلها'}</span><b>${d.sparks?.length || 0}</b></button>`
        : d.sparks?.length ? `<span class="sp-spark on">✦ <b>${d.sparks.length}</b></span>` : ''}
    </div>
    ${d.task || proj ? `<div class="sp-work">${d.task ? `<button type="button" class="btn ghost sm" data-sp-task="${esc(d.task)}">${icon('checklist')}صارت المهمة ${esc(d.task)}</button>` : ''}${proj ? `<a class="btn ghost sm" href="#/project/${encodeURIComponent(proj.id)}">${icon('folder')}صارت مشروع «${esc(proj.name)}»</a>` : ''}</div>` : ''}
    <section class="sp-links">
      <h3>${icon('link')}مرتبطة بـ <b>${linked.length}</b></h3>
      ${linked.length ? `<ul>${linked.map(({ l, o }) => `<li><button type="button" data-sp-go="${esc(o.d.id)}"><i style="background:${esc(o.g.color)}"></i><span>${esc(o.d.title)}</span>${l.label ? `<small>${esc(l.label)}</small>` : ''}</button>${sup || l.by === S.me?.name ? `<button type="button" class="icon-btn" data-sp-unlink="${l.id}" aria-label="حذف الرابط">${icon('x')}</button>` : ''}</li>`).join('')}</ul>`
        : '<p class="muted small">نجمة وحيدة. اربطها بفكرة قريبة لتصير كوكبة.</p>'}
    </section>
    <footer class="sp-acts">
      ${canAdd() ? `<button type="button" class="btn sm" data-sp-link>${icon('link')}اربطها بنجمة</button>` : ''}
      ${sup && !d.task ? `<button type="button" class="btn sm" data-sp-totask>${icon('checklist')}حوّلها لمهمة</button>` : ''}
      ${sup && !d.project && !SP.legacy ? `<button type="button" class="btn sm" data-sp-toproj>${icon('folder')}حوّلها لمشروع</button>` : ''}
      ${mine(d) ? `<button type="button" class="btn ghost sm" data-sp-edit>${icon('edit')}تعديل</button><button type="button" class="btn ghost sm danger" data-sp-del>${icon('trash')}حذف</button>` : ''}
    </footer>`;
}
function paintPanel() {
  const p = SP.el?.querySelector('.sp-panel');
  const st = SP.sel && SP.stars.get(SP.sel);
  if (!p) return;
  if (!st) { closePanel(); return; }
  p.innerHTML = panelHTML(st.d);
  p.classList.add('open');
  p.setAttribute('aria-hidden', 'false');
}

/* ---------- actions ---------- */
async function spark(d) {
  const was = [...(d.sparks || [])];
  const me = S.me?.name;
  d.sparks = was.includes(me) ? was.filter((n) => n !== me) : [...was, me];
  rebuild(); paintPanel();
  if (!was.includes(me)) burst(d.id);
  const r = await act('sparkIdea', { id: d.id }, { reload: false, quiet: true });
  if (r?.idea) { d.sparks = r.idea.sparks || d.sparks; }
  else { d.sparks = was; toast(SP.legacy ? 'الإشعال يعمل بعد تحديث قاعدة البيانات (v4)' : 'تعذّر الحفظ، حاول مرة أخرى', 'err'); }
  rebuild(); paintPanel();
}
function burst(id) { SP.births.push({ id, t0: SP.t - 0.9 }); }

function startLink(d) {
  SP.linkFrom = d.id;
  SP.el.classList.add('linking');
  const bar = SP.el.querySelector('.sp-linkbar');
  bar.innerHTML = `${icon('link')}<span>اختر النجمة التي تربطها بـ«${esc(d.title)}»</span><button type="button" class="btn ghost sm" data-sp-cancel-link>إلغاء</button>`;
  bar.hidden = false;
  if (SP.W < 720) closePanel();
  SP.follow = '';
  // zoom out a little so the neighbours are in sight
  const st = SP.stars.get(d.id);
  if (st && SP.cam.k > 1.2) flyTo(st.x, st.y, 0.9);
}
function cancelLink() {
  SP.linkFrom = '';
  SP.el?.classList.remove('linking');
  const bar = SP.el?.querySelector('.sp-linkbar');
  if (bar) bar.hidden = true;
}
async function finishLink(to) {
  const from = SP.linkFrom;
  const A = SP.stars.get(from), B = SP.stars.get(to);
  cancelLink();
  if (!A || !B) return;
  const label = await modal({
    title: 'ربط فكرتين',
    body: `<p class="muted small">«${esc(A.d.title)}» ↔ «${esc(B.d.title)}»</p>
      <label class="field"><span>ما العلاقة بينهما؟ (اختياري)</span><input name="label" maxlength="60" placeholder="مثال: نفس الجمهور، تكمّلها، مادة لها"></label>`,
    actions: [{ label: 'اربط', primary: true, value: (f) => f.label.value.trim() }, { label: 'إلغاء', value: null }],
  });
  if (label === null) return;
  const r = await act('saveLink', { a: `i:${from}`, b: `i:${to}`, label }, { reload: false });
  if (!r) return;
  const exists = SP.data.links.find((l) => (l.a === `i:${from}` && l.b === `i:${to}`) || (l.a === `i:${to}` && l.b === `i:${from}`));
  if (exists) exists.label = label;
  else SP.data.links.push({ id: r.id || Date.now(), a: `i:${from}`, b: `i:${to}`, label, by: S.me?.name || '' });
  rebuild();
  SP.sel = from;
  paintPanel();
  burst(to);
  toast('تكوّنت كوكبة جديدة ✦', 'gold');
}
async function unlink(id) {
  const l = SP.data.links.find((x) => String(x.id) === String(id));
  if (!l || !(await confirmBox('حذف الرابط', 'سيُحذف الرابط بين الفكرتين.', 'حذف', true))) return;
  if (!(await act('deleteLink', { id: l.id }, { reload: false }))) return;
  SP.data.links = SP.data.links.filter((x) => x !== l);
  rebuild(); paintPanel();
}

function cats() {
  const have = SP.gals.map((g) => g.name).filter((n) => n !== OTHER);
  return [...new Set([...ORDER, ...have])];
}
function ideaForm(d, title, cat) {
  const list = cats();
  const cur = d.cat || cat || list[0];
  return modal({
    title,
    body: `<label class="field"><span>الفكرة</span><input name="title" maxlength="140" required value="${esc(d.title || '')}" placeholder="عنوان قصير وواضح"></label>
      <label class="field"><span>التفاصيل (اختياري)</span><textarea name="body" rows="3" maxlength="1500" placeholder="لماذا هي مهمة؟ ولمن؟ وكيف ننفّذها؟">${esc(d.body || '')}</textarea></label>
      ${SP.legacy ? '' : `<label class="field"><span>المجرة (المجال)</span><select name="cat">${list.map((c) => `<option${c === cur ? ' selected' : ''}>${esc(c)}</option>`).join('')}<option value="__new">＋ مجرة جديدة…</option></select></label>
      <label class="field" data-newcat hidden><span>اسم المجرة الجديدة</span><input name="newcat" maxlength="40" placeholder="مثال: استدامة وبيئة"></label>`}`,
    onMount: (dl) => dl.querySelector('[name=cat]')?.addEventListener('change', (e) => {
      const box = dl.querySelector('[data-newcat]');
      box.hidden = e.target.value !== '__new';
      if (!box.hidden) box.querySelector('input').focus();
    }),
    actions: [
      { label: d.id ? 'حفظ' : 'أطلقها في الفضاء', primary: true,
        validate: (f) => (!f.title.value.trim() ? 'اكتب الفكرة أولاً' : f.cat?.value === '__new' && !f.newcat.value.trim() ? 'اكتب اسم المجرة' : ''),
        value: (f) => ({ title: f.title.value.trim(), body: f.body.value.trim(), ...(f.cat ? { cat: f.cat.value === '__new' ? f.newcat.value.trim() : f.cat.value } : {}) }) },
      { label: 'إلغاء', value: null },
    ],
  });
}
function nearestGal() {
  let best = null, bd = Infinity;
  for (const g of SP.gals) { const d = Math.hypot(g.x - SP.cam.x, g.y - SP.cam.y); if (d < bd) { bd = d; best = g; } }
  return SP.cam.k > 0.45 && best && bd < best.r * 2 ? best.name : '';
}
async function addIdea() {
  if (!canAdd()) return;
  stopAuto();
  const sel = SP.sel && SP.stars.get(SP.sel);
  const v = await ideaForm({}, 'فكرة جديدة: نجمة جديدة', sel?.g.name !== OTHER ? sel?.g.name : nearestGal());
  if (!v) return;
  const r = await act('saveIdea', { idea: v }, { reload: false });
  if (!r?.idea) return;
  SP.data.ideas.push(r.idea);
  rebuild();
  SP.births.push({ id: r.idea.id, t0: SP.t });
  select(r.idea.id);
  toast('انطلقت فكرتك نجمةً في الفضاء ✦', 'gold');
}
async function editIdea(d) {
  const v = await ideaForm(d, 'تعديل الفكرة');
  if (!v) return;
  const r = await act('saveIdea', { idea: { id: d.id, ...v, x: d.x, y: d.y } }, { reload: false });
  if (!r) return;
  Object.assign(d, r.idea || v);
  rebuild(); paintPanel();
  toast('حُفظت الفكرة');
}
async function deleteIdea(d) {
  if (!(await confirmBox('حذف الفكرة', `ستنطفئ النجمة «${d.title}» وتُحذف روابطها.`, 'حذف', true))) return;
  if (!(await act('deleteIdea', { id: d.id }, { reload: false }))) return;
  SP.data.ideas = SP.data.ideas.filter((x) => x !== d);
  SP.data.links = SP.data.links.filter((l) => l.a !== `i:${d.id}` && l.b !== `i:${d.id}`);
  closePanel();
  rebuild();
  toast('حُذفت الفكرة');
}
async function setStatus(d, status) {
  const prev = d.status;
  d.status = status;
  rebuild(); paintPanel();
  const r = await act('saveIdea', { idea: { id: d.id, title: d.title, status } }, { reload: false });
  if (!r) { d.status = prev; rebuild(); paintPanel(); return; }
  toast(`الحالة: ${status}`);
}
export async function ideaToTask(d, after) {
  const phases = S.lists.phase?.length ? S.lists.phase : ['أفكار مقترحة'];
  const team = S.team.filter((m) => m.role !== 'client');
  const v = await modal({
    title: 'تحويل الفكرة إلى مهمة',
    body: `<p class="muted small">«${esc(d.title)}»</p>
      <label class="field"><span>المرحلة</span><select name="phase">${phases.map((p) => `<option${p === 'أفكار مقترحة' ? ' selected' : ''}>${esc(p)}</option>`).join('')}</select></label>
      <label class="field"><span>المسؤول</span><select name="assignee"><option value="">⏳ بلا مسؤول (تذهب إلى «التوزيع»)</option>${team.map((m) => `<option value="${esc(m.name)}">${esc(m.name)}</option>`).join('')}</select></label>
      <label class="field"><span>موعد التسليم (اختياري)</span><input type="date" name="due"></label>`,
    actions: [{ label: 'إنشاء المهمة', primary: true, value: (f) => ({ phase: f.phase.value, assignee: f.assignee.value, due: f.due.value }) }, { label: 'إلغاء', value: null }],
  });
  if (!v) return null;
  const r = await act('ideaToTask', { id: d.id, ...v });
  if (!r) return null;
  const id = r.task?.id || '';
  if (id) { d.task = id; d.status = 'معتمدة'; }
  after?.();
  toast(id ? `صارت الفكرة المهمة ${id}${v.assignee ? '' : '، وتنتظر التوزيع'}` : 'أُنشئت المهمة', 'ok', 6000, id ? { label: 'فتح', run: () => openTask(id) } : null);
  return r;
}
export async function ideaToProject(d, after) {
  const team = S.team.filter((m) => m.role !== 'client');
  const v = await modal({
    title: 'تحويل الفكرة إلى مشروع',
    body: `<p class="muted small">«${esc(d.title)}» تصير مشروعاً تُجمع تحته المهام.</p>
      <label class="field"><span>صاحب المشروع (اختياري)</span><select name="owner"><option value="">—</option>${team.map((m) => `<option value="${esc(m.name)}">${esc(m.name)}</option>`).join('')}</select></label>`,
    actions: [{ label: 'إنشاء المشروع', primary: true, value: (f) => ({ owner: f.owner.value }) }, { label: 'إلغاء', value: null }],
  });
  if (!v) return null;
  const r = await act('ideaToProject', { id: d.id, ...v, color: SP.stars.get(d.id)?.g.color || '' });
  if (!r) return null;
  const p = r.project;
  if (p) { d.project = p.id; d.status = 'معتمدة'; if (!S.projects.some((x) => x.id === p.id)) S.projects.push(p); }
  after?.();
  toast(p ? `صار المشروع «${p.name}»` : 'أُنشئ المشروع', 'ok', 6000, p ? { label: 'فتح', run: () => { location.hash = `#/project/${encodeURIComponent(p.id)}`; } } : null);
  return r;
}

/* ---------- autopilot ---------- */
function tourList() {
  return SP.gals.flatMap((g) => g.list.filter(shown).map((d) => d.id));
}
function autoNext() {
  const list = tourList();
  if (!list.length) { stopAuto(); return; }
  SP.auto.i = (list.indexOf(SP.sel) + 1) % list.length;
  SP.auto.at = SP.t;
  select(list[SP.auto.i]);
}
function toggleAuto() {
  if (SP.auto.on) { stopAuto(); return; }
  SP.auto.on = true;
  SP.auto.at = -99;
  syncAuto();
}
function stopAuto() {
  if (!SP.auto.on) return;
  SP.auto.on = false;
  syncAuto();
}
function syncAuto() {
  const b = SP.el?.querySelector('[data-sp-auto]');
  if (!b) return;
  b.classList.toggle('on', SP.auto.on);
  b.setAttribute('aria-pressed', String(SP.auto.on));
  b.innerHTML = `${icon(SP.auto.on ? 'x' : 'rocket')}<span>${SP.auto.on ? 'أوقف الرحلة' : 'رحلة تلقائية'}</span>`;
}
function surprise() {
  stopAuto();
  const list = tourList();
  if (!list.length) return;
  let id = list[Math.floor(Math.random() * list.length)];
  if (id === SP.sel && list.length > 1) id = list[(list.indexOf(id) + 1) % list.length];
  select(id, { fly: false });
  const st = SP.stars.get(id);
  // a longer jump: out to the galaxies, then down onto the star
  const off = panelOffset();
  if (st) { SP.follow = ''; flyTo(st.x + off.x / 2, st.y + off.y / 2, 2, { dur: 2.2, done: () => { SP.follow = id; } }); if (SP.fly) SP.fly.dip = 0.85; }
}

/* ================================================================ chrome */
function hud() {
  const el = SP.el?.querySelector('.sp-hud');
  if (!el) return;
  const n = [...SP.stars.values()].filter((s) => shown(s.d)).length;
  el.textContent = `×${SP.cam.k.toFixed(2)} · ${n} نجمة · ${SP.links.length} رابطاً · ${SP.gals.length} مجرات`;
}
function legendHTML() {
  return SP.gals.map((g) => `<button type="button" data-sp-gal="${esc(g.name)}" style="--c:${esc(g.color)}"><i></i><span>${esc(g.name)}</span><b>${g.list.filter(shown).length}</b></button>`).join('');
}
function paintChrome() {
  if (!SP.el) return;
  const lg = SP.el.querySelector('.sp-legend');
  if (lg) lg.innerHTML = legendHTML();
  const msg = SP.el.querySelector('.sp-msg');
  if (msg) {
    let html = '';
    if (!SP.loaded && !SP.failed) html = `<div class="sp-loading"><span></span>جارِ تحميل المجرات…</div>`;
    else if (SP.failed) html = `<div class="sp-empty">${icon('offline')}<p>تعذّر تحميل الأفكار.</p><button class="btn sm" data-sp-retry>إعادة المحاولة</button></div>`;
    else if (!SP.data.ideas.length) html = `<div class="sp-empty">${icon('star')}<p>الفضاء ينتظر أول فكرة.</p>${canAdd() ? `<button class="btn primary sm" data-sp-add>${icon('plus')}أطلق أول فكرة</button>` : ''}</div>`;
    msg.innerHTML = html;
    msg.hidden = !html;
  }
  const lg2 = SP.el.querySelector('.sp-legacy');
  if (lg2) lg2.hidden = !(SP.legacy && isSup());
}

function render() {
  const can = canAdd();
  const seg = (v, l) => `<button type="button" data-sp-st="${esc(v)}" class="${SP.f.st === v ? 'on' : ''}" aria-pressed="${SP.f.st === v}">${l}</button>`;
  return `<div class="sp" data-sp>
    <canvas class="sp-cv" tabindex="0" role="img" aria-label="فضاء الأفكار: كل فكرة نجمة، وكل مجال مجرة. اسحب للتنقل، والعجلة أو القرص للتكبير."></canvas>
    <header class="sp-top">
      <div class="sp-title"><span class="sp-ico">${icon('orbit')}</span><div><h1>فضاء الأفكار</h1><p>كل فكرة نجمة، وكل مجال مجرة. اربطها، اغُص فيها، وحوّلها لعمل.</p></div></div>
      <div class="sp-tools" role="toolbar" aria-label="أدوات الفضاء">
        <label class="sp-search">${icon('search')}<input type="search" name="sp-q" placeholder="ابحث عن فكرة…" value="${esc(SP.f.q)}" aria-label="بحث في الأفكار"></label>
        <div class="sp-segs" role="group" aria-label="الحالة">${seg('', 'الكل')}${seg('جديدة', 'جديدة')}${seg('قيد الدراسة', 'قيد الدراسة')}${seg('معتمدة', 'معتمدة')}${seg('مؤجلة', 'مؤجلة')}${seg('ملغاة', 'ملغاة')}</div>
        <button type="button" class="sp-btn" data-sp-surprise title="انقلني لفكرة عشوائية">${icon('shuffle')}<span>فاجئني</span></button>
        <button type="button" class="sp-btn" data-sp-auto aria-pressed="false">${icon('rocket')}<span>رحلة تلقائية</span></button>
        ${can ? `<button type="button" class="btn primary shine sp-add" data-sp-add>${icon('plus')}فكرة جديدة</button>` : ''}
      </div>
    </header>
    <p class="sp-legacy" hidden>${icon('alert')}المجرات والإشعال والتحويل لمشروع تعمل بعد تحديث قاعدة البيانات: شغّل <code>supabase/update-v4.sql</code> مرة واحدة في Supabase.</p>
    <div class="sp-linkbar" hidden></div>
    <div class="sp-msg" hidden></div>
    <div class="sp-zoom" role="group" aria-label="التكبير">
      <button type="button" data-sp-zoom="in" aria-label="تكبير">${icon('zoomin')}</button>
      <button type="button" data-sp-zoom="out" aria-label="تصغير">${icon('zoomout')}</button>
      <button type="button" data-sp-zoom="fit" aria-label="نظرة عامة" title="نظرة عامة (0)">${icon('fit')}</button>
    </div>
    <nav class="sp-legend" aria-label="المجرات"></nav>
    <p class="sp-hud" aria-hidden="true"></p>
    <div class="sp-tip" hidden></div>
    <aside class="sp-panel" aria-hidden="true" aria-label="تفاصيل الفكرة"></aside>
  </div>`;
}

function resize() {
  if (!SP.cv) return;
  const r = SP.cv.getBoundingClientRect();
  SP.dpr = Math.min(2, window.devicePixelRatio || 1);
  SP.W = Math.max(1, r.width); SP.H = Math.max(1, r.height);
  SP.cv.width = Math.round(SP.W * SP.dpr);
  SP.cv.height = Math.round(SP.H * SP.dpr);
}

function mount(root) {
  SP.el = root.querySelector('[data-sp]');
  SP.cv = SP.el.querySelector('canvas');
  SP.ctx = SP.cv.getContext('2d');
  SP.font = getComputedStyle(document.body).fontFamily || 'sans-serif';
  SP.motion = prefs.get('motion') !== false && !matchMedia('(prefers-reduced-motion: reduce)').matches;
  SP.intro = true;
  SP.sel = ''; SP.linkFrom = ''; SP.hover = ''; SP.follow = '';
  SP.auto.on = false;
  if (!SP.bg) makeSky();
  resize();
  SP.ro = new ResizeObserver(() => resize());
  SP.ro.observe(SP.cv);
  const on = (el, ev, fn, opt) => { el.addEventListener(ev, fn, opt); SP.off.push(() => el.removeEventListener(ev, fn, opt)); };
  on(SP.cv, 'pointerdown', onDown);
  on(SP.cv, 'pointermove', onMove);
  on(SP.cv, 'pointerup', onUp);
  on(SP.cv, 'pointercancel', onUp);
  on(SP.cv, 'pointerleave', () => { SP.ptr = { x: -1e4, y: -1e4 }; tip(null); });
  on(SP.cv, 'wheel', onWheel, { passive: false });
  on(SP.cv, 'dblclick', onDbl);
  on(window, 'keydown', onKey);
  on(document, 'visibilitychange', () => { SP.visible = !document.hidden; SP.last = 0; });
  let qt = 0;
  on(SP.el, 'input', (e) => {
    if (!e.target.matches('[name=sp-q]')) return;
    clearTimeout(qt);
    qt = setTimeout(() => {
      SP.f.q = e.target.value.trim();
      paintChrome();
      const m = SP.f.q && [...SP.stars.values()].filter((s) => shown(s.d));
      if (m && m.length === 1) select(m[0].d.id);
    }, 160);
  });
  on(SP.el, 'keydown', (e) => {
    if (e.key !== 'Enter' || !e.target.matches('[name=sp-q]')) return;
    e.preventDefault();
    const m = [...SP.stars.values()].filter((s) => shown(s.d));
    if (m.length) select(m[0].d.id);
  });
  on(SP.el, 'change', (e) => {
    if (e.target.matches('[data-sp-status]')) { const st = SP.stars.get(SP.sel); if (st) setStatus(st.d, e.target.value); }
  });
  on(SP.el, 'click', (e) => {
    const t = e.target.closest('button,a');
    if (!t || !SP.el.contains(t)) return;
    const d = SP.sel && SP.stars.get(SP.sel)?.d;
    if (t.matches('[data-sp-close]')) closePanel();
    else if (t.matches('[data-sp-add]')) addIdea();
    else if (t.matches('[data-sp-retry]')) { SP.failed = false; paintChrome(); load(); }
    else if (t.matches('[data-sp-surprise]')) surprise();
    else if (t.matches('[data-sp-auto]')) toggleAuto();
    else if (t.matches('[data-sp-st]')) {
      SP.f.st = t.dataset.spSt;
      SP.el.querySelectorAll('[data-sp-st]').forEach((b) => { const on2 = b === t; b.classList.toggle('on', on2); b.setAttribute('aria-pressed', String(on2)); });
      paintChrome();
    } else if (t.matches('[data-sp-gal]')) { stopAuto(); const g = SP.gals.find((x) => x.name === t.dataset.spGal); if (g) { closePanel(); flyToGal(g); } }
    else if (t.matches('[data-sp-zoom]')) {
      stopAuto();
      const z = t.dataset.spZoom;
      if (z === 'fit') { closePanel(); overview(); } else flyTo(SP.cam.x, SP.cam.y, SP.cam.k * (z === 'in' ? 1.6 : 1 / 1.6), { dur: 0.45 });
    } else if (t.matches('[data-sp-go]')) select(t.dataset.spGo);
    else if (t.matches('[data-sp-unlink]')) unlink(t.dataset.spUnlink);
    else if (t.matches('[data-sp-cancel-link]')) cancelLink();
    else if (t.matches('[data-sp-task]')) openTask(t.dataset.spTask);
    else if (d && t.matches('[data-sp-spark]')) spark(d);
    else if (d && t.matches('[data-sp-link]')) startLink(d);
    else if (d && t.matches('[data-sp-totask]')) ideaToTask(d, () => { rebuild(); paintPanel(); });
    else if (d && t.matches('[data-sp-toproj]')) ideaToProject(d, () => { rebuild(); paintPanel(); });
    else if (d && t.matches('[data-sp-edit]')) editIdea(d);
    else if (d && t.matches('[data-sp-del]')) deleteIdea(d);
  });
  paintChrome();
  syncAuto();
  SP.last = 0;
  SP.raf = requestAnimationFrame(frame);
  // deep link: #/space/<idea id>
  const want = decodeURIComponent((location.hash.split('/')[2] || '').trim());
  load().then(() => { if (want && SP.stars.has(want)) setTimeout(() => select(want), SP.motion ? 2000 : 0); });
  SP.cv.focus({ preventScroll: true });
}

function unmount() {
  cancelAnimationFrame(SP.raf);
  SP.off.forEach((f) => f());
  SP.off = [];
  SP.ro?.disconnect();
  SP.ro = null;
  SP.el = null; SP.cv = null; SP.ctx = null;
  SP.req++;
  SP.fly = null; SP.drag = null; SP.pinch = null; SP.ptrs.clear();
  SP.auto.on = false;
}

/** live updates from the rest of the app: refresh the sky quietly, at most every 20 s */
function soft() {
  if (!SP.el || Date.now() - SP.loadedAt < 20000 || SP.linkFrom) return;
  load(true);
}

export const space = { title: 'فضاء الأفكار', private: true, render, mount, unmount, soft };
