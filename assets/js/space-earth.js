// The Earth behind «فضاء الأفكار»: a huge night-side planet seen from orbit, its horizon low on the screen,
// centred on the Kingdom. Coastlines are drawn from rough outlines (smoothed, then projected onto a sphere),
// with glowing coasts, city lights, a gold outline of Saudi Arabia, a pulsing Jeddah and a blue atmosphere.
// The land layer is cached and only redrawn when the view turns; the glow and light rays move every frame.

const D2R = Math.PI / 180;
const CENTER = { lon: 45, lat: 23.5 }; // the heart of the Arabian Peninsula
const JEDDAH = { lon: 39.17, lat: 21.54 };

/* ---------- outlines as [lon, lat] pairs (stylised; the Middle East in more detail) ---------- */
const AFRICA = [-17, 21, -16, 12, -12, 7, -8, 4.5, -2, 5, 5, 6, 9, 4, 9.5, 1, 12, -5, 13.5, -11, 12, -17, 15, -27, 18, -34.5, 20, -35, 26, -34, 31, -29, 35, -24, 35.5, -20, 40, -15, 40.5, -10, 39, -5, 42, 0, 46, 3, 48, 5, 50, 8, 51, 10.4, 51.2, 11.8, 49, 11.2, 45, 10.4, 44, 10.5, 43.3, 11.6, 42.6, 13, 41, 14, 39.5, 15.6, 38.5, 18, 37.2, 19.6, 36.9, 22, 35.5, 24, 34.6, 25.8, 33.6, 27.5, 32.6, 29.5, 32.5, 29.9, 32.3, 31.2, 31, 31.6, 29.9, 31.2, 25, 31.7, 20, 31, 15, 32.5, 11, 33.5, 10, 37, 3, 36.8, -2, 35.2, -6, 35.8, -9.5, 32, -13, 27.5];
const SINAI = [32.6, 31.0, 34.2, 31.3, 34.9, 29.5, 34.3, 28.0, 33.6, 28.3, 32.6, 29.9];
const EURASIA = [-9.5, 37, -9, 43, -1.5, 43.5, -4.5, 48.3, 2, 51, 5, 53.5, 8.5, 57, 10.5, 59.5, 5, 62, 12, 66, 18, 70, 26, 71, 33, 69.5, 40, 67, 44, 68.5, 55, 68.5, 60, 69.8, 70, 73, 80, 73.5, 95, 76, 105, 77.7, 113, 73.5, 130, 71, 140, 72.5, 160, 70, 180, 69, 180, 65, 175, 62, 163, 60, 163, 55, 156, 51, 156, 57, 150, 59.5, 142, 59, 135, 54.5, 141, 52, 140, 48, 135, 43.5, 130, 42.5, 129.5, 35, 126.5, 34.5, 126, 37.5, 122, 40, 121, 37, 122, 31, 121.5, 28.5, 119, 25, 114, 22.3, 109, 21.5, 106, 19, 108.8, 15, 109, 11.5, 105, 8.6, 103, 10.5, 100.5, 13.5, 100, 8, 103.5, 1.5, 100.5, 3, 98, 8, 98.5, 13, 97.5, 16.5, 94.5, 16, 92, 21, 89, 22, 86.5, 20, 80.3, 15.5, 80, 10, 77.5, 8, 76, 10.5, 73, 17, 72.5, 21, 70, 22.5, 67, 24.8,
  // Iran's coast, the Gulf, Arabia, the Levant
  61.6, 25.2, 58.8, 25.5, 57.8, 25.7, 57.1, 26.8, 56.3, 27.2, 55.5, 26.8, 54.6, 26.5, 53.4, 26.9, 52.4, 27.6, 51.4, 27.9, 50.8, 28.9, 50.2, 29.9, 49.2, 30.3, 48.6, 29.95, 48.0, 29.95, 47.9, 29.4, 48.2, 28.9, 48.6, 28.1, 49.3, 27.3, 50.0, 26.6, 50.2, 26.0, 50.5, 25.4, 50.8, 24.75, 51.0, 25.6, 51.2, 26.15, 51.6, 25.3, 51.6, 24.6, 52.6, 24.2, 53.8, 24.1, 54.6, 24.5, 55.3, 25.3, 56.0, 26.0, 56.35, 26.35, 56.4, 25.6, 56.35, 24.9, 57.2, 24.0, 58.6, 23.6, 59.8, 22.5, 58.9, 21.2, 58.0, 20.4, 57.7, 19.0, 56.6, 18.2, 55.3, 17.4, 54.0, 16.9, 52.3, 15.9, 50.2, 15.1, 48.7, 14.1, 47.0, 13.4, 45.0, 12.8, 43.5, 12.65, 43.1, 13.7, 42.7, 15.6, 42.6, 16.8, 41.7, 17.9, 40.7, 19.3, 39.8, 20.6, 39.15, 21.5, 39.0, 22.6, 38.4, 23.6, 37.6, 24.4, 36.9, 25.4, 36.4, 26.1, 35.7, 27.2, 35.1, 28.1, 34.8, 28.6, 35.0, 29.55, 34.3, 31.4, 34.9, 32.5, 35.1, 33.1, 35.5, 33.9, 35.9, 35.4, 36.0, 36.0, 36.2, 36.6, 35.5, 36.6, 34.6, 36.8, 33.0, 36.1, 32.0, 36.5, 30.6, 36.8, 29.0, 36.6, 27.4, 37.0,
  26.5, 38.5, 26.2, 40, 23, 40, 22.5, 36.5, 21, 38.5, 19.5, 41.5, 15, 45.5, 12.3, 45, 16, 41, 18.5, 40, 16, 38, 12, 42, 10, 44, 7, 43.5, 3, 43.2, 3.2, 41.9, 0, 39, -0.5, 38.2, -2, 36.7, -5.5, 36, -6.5, 36.8];
const OTHERS = [
  [-168, 66, -162, 70, -156, 71.3, -140, 69.6, -128, 70, -115, 68.5, -95, 72, -82, 73, -80, 63, -94, 59, -92, 57, -82, 55, -79, 52, -77, 60.5, -70, 61, -64, 60, -61, 56, -56, 52, -60, 47.5, -66, 44.5, -70, 41.5, -74, 40.5, -76, 37, -75.5, 35.2, -81, 31.5, -80, 25.5, -82.5, 28, -84, 30, -89, 30.2, -94, 29.5, -97.5, 26, -97.5, 21.5, -95, 18.6, -91, 19, -90.5, 21, -87, 21.5, -88, 16, -83.5, 15, -83.5, 11, -79.5, 9, -77.5, 8.5, -80, 7.3, -85.5, 10.5, -91.5, 14, -96, 15.7, -105.5, 20, -105.5, 23, -112, 29, -114.7, 31.5, -112.5, 27, -110, 23.2, -112, 24.6, -115, 28, -117, 32.5, -120.6, 34.6, -124, 40, -124.5, 47, -123, 49, -127.5, 50.5, -131, 54, -135, 57.5, -140, 59.8, -147, 60.5, -152, 59, -158, 56.5, -164, 54.5, -158, 58, -162, 60, -165, 62.5],
  [-77.5, 8.5, -72, 12, -64, 10.6, -60, 8.5, -52, 5, -50, 0, -44, -2.5, -35, -5.5, -35, -9, -39, -13.5, -39, -17.5, -41, -22, -48, -25.5, -48.5, -28.5, -53, -33.7, -58, -34.5, -57, -38.5, -62, -39, -65, -41, -63.5, -42.6, -67.5, -46, -66, -48, -69, -51.5, -68.5, -55, -72, -53.5, -75, -48, -73.5, -42, -73.5, -37, -71.5, -30, -70.5, -18, -76, -14, -81, -6, -80, -2, -80, 1, -77.5, 4],
  [114, -22, 113.5, -26, 115, -34, 118, -35, 123, -33.8, 129, -31.6, 134, -32.5, 138, -35, 140, -38, 146, -39, 150, -37.5, 153, -31, 153.5, -25, 149, -20, 145.5, -15, 143, -11, 141.5, -13, 141.5, -17, 139.5, -17.5, 136, -15, 137, -12, 132, -11.3, 129, -15, 125, -14, 121.5, -19],
  [-73, 78, -60, 82, -35, 83.5, -20, 82, -18, 76, -22, 70.5, -32, 68, -40, 65, -43, 60, -48, 61, -52, 65, -54, 69, -58, 75.5],
  [44, -25, 47, -25, 50, -15, 49.5, -12, 44, -16.5],
  [-5.5, 50, 1.5, 51, 0, 53.5, -2, 57.5, -5, 58.6, -6, 56, -3, 54.5, -4.8, 52.5],
  [130, 31, 132, 34, 136, 34, 140, 35.5, 142, 40, 141.5, 45.5, 144, 43.5, 140.5, 40, 140.5, 37, 137, 36.5, 133, 35.5, 130, 33],
  [109, 1.5, 110, -3, 116, -4, 119, 1, 117, 7, 113, 3],
  [95, 5.5, 98, 4, 104, -2, 106, -6, 103, -5, 98, 0],
  [79.8, 9.8, 81.9, 7.5, 81.2, 6.1, 80.0, 6.0],
  [32.3, 34.7, 33.0, 34.6, 34.0, 35.0, 34.6, 35.7, 33.9, 35.4, 33.0, 35.4, 32.3, 35.1],
  [23.5, 35.3, 26.3, 35.1, 25.0, 34.9],
  [53.0, 12.7, 54.5, 12.5, 54.0, 12.3],
];
const LAKES = [
  [49, 46.5, 51, 47, 53, 46.8, 53.2, 45, 51.3, 44.5, 52.8, 42, 54, 40.8, 53.9, 38.5, 54, 37.3, 51.5, 36.8, 49.5, 37.5, 48.8, 38.5, 49.5, 40.3, 49.0, 41.3, 47.5, 43.0, 47.5, 44.5, 46.8, 45.6],
  [27.9, 42.0, 28.6, 43.8, 29.7, 45.3, 31.0, 46.6, 32.6, 46.0, 33.4, 45.2, 33.6, 44.5, 35.0, 44.8, 36.6, 45.2, 37.6, 44.7, 38.8, 44.2, 40.0, 43.4, 41.6, 41.6, 41.4, 41.3, 40.0, 40.9, 38.0, 40.9, 36.0, 41.7, 34.0, 42.0, 32.0, 41.8, 30.0, 41.2, 29.0, 41.1],
];
// the Kingdom's outline (borders simplified)
const KSA = [34.95, 29.36, 36.07, 29.19, 36.5, 29.5, 37.5, 29.9, 38.0, 30.5, 37.0, 31.5, 39.2, 32.16, 40.4, 31.95, 42.0, 31.1, 44.7, 29.2, 46.55, 29.1, 47.43, 29.0, 47.7, 28.5, 48.42, 28.55, 48.8, 27.7, 49.3, 27.2, 50.15, 26.65, 50.1, 25.95, 50.25, 25.6, 50.8, 24.75, 51.6, 24.25, 52.0, 23.0, 55.2, 22.7, 55.67, 22.0, 55.0, 20.0, 52.0, 19.0, 49.1, 18.6, 48.2, 17.6, 47.5, 17.0, 46.7, 17.3, 45.4, 17.4, 44.0, 17.4, 43.4, 17.5, 43.2, 16.7, 42.8, 16.4, 41.7, 17.9, 40.7, 19.3, 39.8, 20.6, 39.15, 21.5, 39.0, 22.6, 38.4, 23.6, 37.6, 24.4, 36.9, 25.4, 36.4, 26.1, 35.7, 27.2, 35.1, 28.1, 34.8, 28.6];

/* ---------- city lights: [lon, lat, size] ---------- */
const CITIES = [
  // Saudi Arabia
  [39.17, 21.54, 3], [39.83, 21.42, 2.5], [39.61, 24.47, 2], [46.72, 24.69, 3.2], [50.1, 26.43, 2.2], [50.2, 26.28, 1.4], [49.66, 27.0, 1.2], [49.59, 25.38, 1.3],
  [40.42, 21.27, 1.4], [42.5, 18.22, 1.3], [42.55, 16.89, 1], [44.13, 17.49, 1], [36.57, 28.38, 1.3], [41.69, 27.52, 1.2], [43.97, 26.33, 1.5], [38.06, 24.09, 1.1],
  [35.2, 28.0, 0.8], [37.92, 26.62, 0.6], [40.2, 29.97, 0.8], [41.04, 30.98, 0.7], [45.97, 28.43, 0.8], [47.31, 24.15, 0.8], [39.03, 22.8, 0.7], [40.27, 20.15, 0.5],
  [41.08, 19.13, 0.6], [45.0, 20.45, 0.6], [42.6, 20.0, 0.7], [43.5, 25.9, 0.7], [44.8, 26.1, 0.5], [46.1, 25.2, 0.5], [41.4, 19.9, 0.5], [38.5, 26.6, 0.5],
  // the Gulf
  [47.98, 29.37, 2.3], [50.58, 26.22, 1.6], [51.53, 25.29, 2], [54.37, 24.45, 2], [55.27, 25.2, 2.7], [55.4, 25.35, 1.4], [55.76, 24.2, 0.9], [58.4, 23.6, 1.6], [56.7, 24.35, 0.8], [54.1, 17.02, 0.8],
  // Yemen
  [44.2, 15.35, 1.4], [45.03, 12.79, 1.1], [44.02, 13.58, 0.9], [42.95, 14.8, 0.8], [49.12, 14.54, 0.6],
  // Iraq
  [44.37, 33.31, 2.4], [47.78, 30.51, 1.5], [43.13, 36.34, 1.3], [44.01, 36.19, 1], [44.33, 32.0, 0.9], [44.03, 32.6, 0.8], [44.39, 35.47, 0.8], [46.26, 31.04, 0.7], [47.14, 31.84, 0.6], [43.3, 33.42, 0.6],
  // the Levant
  [35.93, 31.95, 1.7], [36.29, 33.51, 1.8], [35.5, 33.89, 1.4], [34.78, 32.08, 1.6], [35.2, 31.77, 1], [37.16, 36.2, 1.4], [36.72, 34.73, 0.8], [35.0, 29.53, 0.6], [34.45, 31.5, 0.9],
  // Egypt and the Nile
  [31.24, 30.04, 3.3], [29.92, 31.2, 1.8], [31.18, 27.18, 0.9], [30.75, 28.1, 0.8], [31.7, 26.55, 0.7], [32.72, 26.16, 0.7], [32.64, 25.69, 0.8], [32.9, 24.09, 0.7], [32.3, 31.26, 1],
  [32.55, 29.97, 0.9], [32.27, 30.6, 0.7], [33.81, 27.26, 0.7], [34.33, 27.91, 0.7], [31.0, 30.79, 1], [31.38, 31.04, 1], [31.5, 30.58, 0.9],
  // Sudan and the Horn
  [32.53, 15.5, 1.6], [37.2, 19.62, 0.7], [33.52, 14.4, 0.6], [38.75, 9.03, 1.4], [38.93, 15.32, 0.7], [43.15, 11.59, 0.7], [39.47, 13.5, 0.5], [45.34, 2.04, 0.8],
  // Iran
  [51.39, 35.69, 3], [51.67, 32.65, 1.6], [52.53, 29.59, 1.4], [48.67, 31.32, 1.2], [59.6, 36.3, 1.8], [46.29, 38.08, 1.4], [56.27, 27.18, 0.9], [57.08, 30.28, 0.9],
  [50.88, 34.64, 1.1], [47.07, 34.31, 0.9], [54.36, 31.9, 0.9], [50.84, 28.97, 0.6], [60.86, 29.5, 0.7],
  // Turkey, the Caucasus, Greece
  [28.98, 41.01, 3], [32.85, 39.93, 2], [27.14, 38.42, 1.6], [35.32, 37.0, 1.3], [37.38, 37.07, 1.2], [30.71, 36.9, 1.1], [32.48, 37.87, 1], [29.06, 40.19, 1.2], [40.22, 37.91, 0.8],
  [39.72, 41.0, 0.6], [35.48, 38.73, 0.8], [49.87, 40.41, 1.2], [44.8, 41.7, 1], [44.51, 40.18, 1], [23.73, 37.98, 1.6], [33.38, 35.18, 0.7],
  // further away
  [67.0, 24.86, 2.4], [74.35, 31.55, 2], [77.2, 28.6, 3], [72.88, 19.08, 2.6], [69.17, 34.53, 1], [13.19, 32.88, 1.2], [20.07, 32.12, 0.8], [36.82, -1.29, 1.2], [12.5, 41.9, 1.8], [2.35, 48.85, 2.2], [37.6, 55.75, 2.4],
];
// roads and rivers, lit like strings of pearls
const STRINGS = [
  [[39.17, 21.54], [39.83, 21.42], [40.42, 21.27]], // Jeddah – Mecca – Taif
  [[39.17, 21.54], [39.03, 22.8], [38.06, 24.09], [39.61, 24.47]], // the coast road to Yanbu and Medina
  [[46.72, 24.69], [49.59, 25.38], [50.1, 26.43]], // Riyadh – Hofuf – Dammam
  [[46.72, 24.69], [43.97, 26.33], [41.69, 27.52]], // Riyadh – Qassim – Hail
  [[39.83, 21.42], [42.5, 18.22]],
  [[32.9, 24.09], [32.64, 25.69], [32.72, 26.16], [31.7, 26.55], [31.18, 27.18], [30.75, 28.1], [31.24, 30.04]], // the Nile
  [[43.13, 36.34], [44.37, 33.31], [46.26, 31.04], [47.78, 30.51]], // Tigris and Euphrates
  [[55.27, 25.2], [54.37, 24.45]],
];

/* ---------- helpers ---------- */
function rng(seed) {
  return () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const pairs = (flat) => { const out = []; for (let i = 0; i < flat.length; i += 2) out.push([flat[i], flat[i + 1]]); return out; };
/** Chaikin corner cutting: rounder, more natural coastlines */
function chaikin(pts) {
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    out.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25], [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
  }
  return out;
}
function prep(flat, seed, rough = 0.22) {
  let p = chaikin(pairs(flat));
  if (rough) {
    const R = rng(seed);
    p = p.map(([x, y]) => [x + (R() - 0.5) * rough * 2, y + (R() - 0.5) * rough * 2]);
  }
  return chaikin(chaikin(p));
}
function glowSprite(color) {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const x = c.getContext('2d');
  const g = x.createRadialGradient(16, 16, 0, 16, 16, 16);
  g.addColorStop(0, 'rgba(255,250,225,1)'); g.addColorStop(0.2, color); g.addColorStop(1, 'rgba(255,180,80,0)');
  x.fillStyle = g; x.fillRect(0, 0, 32, 32);
  return c;
}
function grainPattern(ctx) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const x = c.getContext('2d');
  const img = x.createImageData(128, 128);
  const R = rng(77);
  for (let i = 0; i < 128 * 128; i++) {
    const v = 110 + R() * 90;
    img.data[i * 4] = v; img.data[i * 4 + 1] = v * 0.94; img.data[i * 4 + 2] = v * 0.86; img.data[i * 4 + 3] = 255;
  }
  x.putImageData(img, 0, 0);
  // a few soft ridges and dunes
  for (let i = 0; i < 40; i++) {
    x.strokeStyle = `rgba(${R() < 0.5 ? '255,235,200' : '30,24,20'},${0.08 + R() * 0.1})`;
    x.lineWidth = 1 + R() * 2;
    x.beginPath(); x.moveTo(R() * 128, R() * 128); x.quadraticCurveTo(R() * 128, R() * 128, R() * 128, R() * 128); x.stroke();
  }
  return ctx.createPattern(c, 'repeat');
}

export function createEarth() {
  const land = [prep(AFRICA, 1), prep(SINAI, 2, 0.08), prep(EURASIA, 3), ...OTHERS.map((p, i) => prep(p, 10 + i, p.length > 20 ? 0.22 : 0.06))];
  const lakes = LAKES.map((p, i) => prep(p, 40 + i, 0.12));
  const ksa = chaikin(pairs(KSA));
  // lights: every city plus a scatter of smaller lights around it, and strings along roads and rivers
  const R = rng(1926);
  const lights = [];
  for (const [lon, lat, s] of CITIES) {
    lights.push([lon, lat, s, 1]);
    const n = Math.round(s * 7);
    for (let i = 0; i < n; i++) {
      const r = Math.pow(R(), 1.6) * (0.25 + s * 0.22), a = R() * Math.PI * 2;
      lights.push([lon + Math.cos(a) * r, lat + Math.sin(a) * r * 0.85, 0.15 + R() * 0.35, 0]);
    }
  }
  for (const line of STRINGS) {
    for (let i = 0; i < line.length - 1; i++) {
      const [a, b] = [line[i], line[i + 1]];
      const steps = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) * 5);
      for (let j = 0; j < steps; j++) {
        const t = j / steps;
        if (R() < 0.75) lights.push([a[0] + (b[0] - a[0]) * t + (R() - 0.5) * 0.12, a[1] + (b[1] - a[1]) * t + (R() - 0.5) * 0.12, 0.18 + R() * 0.3, 0]);
      }
    }
  }
  // faint villages across the land masses near the Kingdom
  for (let i = 0; i < 170; i++) {
    const lon = 34 + R() * 26, lat = 15 + R() * 20;
    if (R() < 0.6) lights.push([lon, lat, 0.08 + R() * 0.16, 0]);
  }
  const sprite = glowSprite('rgba(255,205,120,0.85)');
  let cache = null, pattern = null, lastAt = -1;

  /** where things are: a pitched orthographic globe whose cap rises from the bottom of the screen */
  function frameOf(W, H, view) {
    const R = Math.max(W * 1.08, H * 1.25) * view.zoom;
    const horizon = H * (W < 720 ? 0.64 : 0.6) + view.dy;
    const cy = horizon + R;
    // place the Kingdom a little more than halfway down the visible cap
    const yn = (horizon + (H - horizon) * 0.5 - cy) / R;
    const pitch = Math.asin(Math.min(0.98, -yn)) - CENTER.lat * D2R;
    return { R, cx: W / 2 + view.dx, cy, horizon, pitch, lon0: CENTER.lon + view.dlon };
  }
  function projector(f) {
    const ca = Math.cos(f.pitch), sa = Math.sin(f.pitch);
    return (lon, lat) => {
      const la = lat * D2R, lo = (lon - f.lon0) * D2R;
      const cl = Math.cos(la);
      const x = cl * Math.sin(lo), y = -Math.sin(la), z = cl * Math.cos(lo);
      const y2 = y * ca - z * sa, z2 = y * sa + z * ca;
      if (z2 >= 0) return [f.cx + x * f.R, f.cy + y2 * f.R, z2];
      const n = Math.hypot(x, y2) || 1;
      return [f.cx + (x / n) * f.R, f.cy + (y2 / n) * f.R, z2];
    };
  }
  function path(ctx, P, pts) {
    let front = false;
    for (let i = 0; i < pts.length; i++) {
      const [x, y, z] = P(pts[i][0], pts[i][1]);
      if (z > -0.05) front = true;
      if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
    }
    ctx.closePath();
    return front;
  }

  const M = 90; // the layer is painted with a margin, so small slides need no repaint
  function paintLand(W0, H0, q, f) {
    const c = cache?.canvas || document.createElement('canvas');
    const W = W0 + M * 2, H = H0 + M * 2;
    const cw = Math.round(W * q), ch = Math.round(H * q);
    if (c.width !== cw || c.height !== ch) { c.width = cw; c.height = ch; }
    const x = c.getContext('2d');
    x.setTransform(q, 0, 0, q, 0, 0);
    x.clearRect(0, 0, W, H);
    f = { ...f, cx: f.cx + M, cy: f.cy + M, horizon: f.horizon + M };
    pattern ||= grainPattern(x);
    const P = projector(f);
    x.save();
    x.beginPath(); x.arc(f.cx, f.cy, f.R, 0, Math.PI * 2); x.clip();
    // ocean: hazy blue at the horizon, deep navy below
    const sea = x.createLinearGradient(0, f.horizon, 0, H);
    sea.addColorStop(0, '#16478f'); sea.addColorStop(0.18, '#0b2b62'); sea.addColorStop(0.6, '#061a40'); sea.addColorStop(1, '#040f28');
    x.fillStyle = sea;
    x.fillRect(0, f.horizon - 4, W, H - f.horizon + 4);
    // land
    x.beginPath();
    for (const p of land) path(x, P, p);
    const ground = x.createLinearGradient(0, f.horizon, 0, H);
    ground.addColorStop(0, '#6f83ad'); ground.addColorStop(0.12, '#464c5e'); ground.addColorStop(0.45, '#3a342c'); ground.addColorStop(1, '#241f19');
    x.fillStyle = ground;
    x.fill();
    x.save();
    x.clip();
    x.globalCompositeOperation = 'overlay';
    x.globalAlpha = 0.55;
    x.fillStyle = pattern;
    x.fillRect(0, f.horizon, W, H - f.horizon);
    x.restore();
    // inland seas
    x.beginPath();
    for (const p of lakes) path(x, P, p);
    x.fillStyle = '#0b2756';
    x.fill();
    // glowing coasts (teal, like the brand)
    x.beginPath();
    for (const p of land) path(x, P, p);
    for (const p of lakes) path(x, P, p);
    x.lineJoin = 'round';
    x.strokeStyle = 'rgba(46,230,214,0.12)'; x.lineWidth = 7; x.stroke();
    x.strokeStyle = 'rgba(46,230,214,0.22)'; x.lineWidth = 3; x.stroke();
    x.strokeStyle = 'rgba(170,255,245,0.55)'; x.lineWidth = 1; x.stroke();
    // the Kingdom
    x.beginPath();
    path(x, P, ksa);
    x.fillStyle = 'rgba(255,209,102,0.06)';
    x.fill();
    x.setLineDash([7, 5]);
    x.strokeStyle = 'rgba(255,209,102,0.28)'; x.lineWidth = 4; x.stroke();
    x.strokeStyle = 'rgba(255,224,150,0.75)'; x.lineWidth = 1.2; x.stroke();
    x.setLineDash([]);
    // city lights
    x.globalCompositeOperation = 'lighter';
    const scale = f.R / 1500;
    for (const [lon, lat, s, big] of lights) {
      const [px, py, z] = P(lon, lat);
      if (z < 0.02 || py < f.horizon - 2 || py > H + 10 || px < -20 || px > W + 20) continue;
      const fore = 0.3 + 0.7 * z;
      if (big) {
        const g = s * 5.5 * scale * fore + 2;
        x.globalAlpha = 0.75;
        x.drawImage(sprite, px - g, py - g * 0.8, g * 2, g * 1.6);
      } else {
        const g = Math.max(0.7, s * 3.4 * scale * fore);
        x.globalAlpha = 0.6;
        x.fillStyle = '#ffcf7a';
        x.fillRect(px - g / 2, py - g / 2, g, g);
      }
    }
    x.globalAlpha = 1;
    x.globalCompositeOperation = 'source-over';
    // the limb fades into haze; the far side sinks into the dark
    const haze = x.createLinearGradient(0, f.horizon, 0, f.horizon + (H - f.horizon) * 0.35);
    haze.addColorStop(0, 'rgba(110,160,240,0.3)'); haze.addColorStop(0.25, 'rgba(60,105,210,0.1)'); haze.addColorStop(1, 'rgba(40,80,200,0)');
    x.fillStyle = haze;
    x.fillRect(0, f.horizon - 2, W, H - f.horizon + 2);
    const side = x.createRadialGradient(f.cx, f.cy, f.R * 0.86, f.cx, f.cy, f.R);
    side.addColorStop(0, 'rgba(3,8,24,0)'); side.addColorStop(1, 'rgba(3,8,24,0.35)');
    x.fillStyle = side;
    x.fillRect(0, f.horizon - 2, W, H - f.horizon + 2);
    x.restore();
    return c;
  }

  /**
   * draws the planet into the space canvas
   * view: { dx, dy, dlon, zoom } small offsets from the camera (parallax), t: seconds, motion: animate or not
   */
  function draw(ctx, W, H, dpr, { view, t, motion, frame }) {
    const f = frameOf(W, H, view);
    const q = Math.min(dpr, 1.5);
    const key = `${W}x${H}:${q}:${f.R.toFixed(0)}:${f.lon0.toFixed(2)}`;
    const moved = cache ? Math.max(Math.abs(f.cx - cache.f.cx), Math.abs(f.cy - cache.f.cy)) : 0;
    // the land layer is heavy: redraw it only when the view turned, swelled or slid far, at most every other frame
    if (!cache || ((cache.key !== key || moved > M * 0.7) && frame - lastAt >= 2)) {
      cache = { key, canvas: paintLand(W, H, q, f), f };
      lastAt = frame;
    }
    const cf = cache.f;
    ctx.save();
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    // between redraws, slide the cached layer with the camera so the motion stays smooth
    // kept dark and quiet: the ideas are the light in this sky
    ctx.globalAlpha = 0.42;
    ctx.drawImage(cache.canvas, f.cx - cf.cx - M, f.cy - cf.cy - M, W + M * 2, H + M * 2);
    ctx.globalAlpha = 1;
    // atmosphere: a bright thin rim and a wide blue glow above the horizon
    const rim = ctx.createRadialGradient(f.cx, f.cy, f.R * 0.992, f.cx, f.cy, f.R * 1.05);
    rim.addColorStop(0, 'rgba(140,200,255,0)');
    rim.addColorStop(0.14, 'rgba(140,195,255,0.34)');
    rim.addColorStop(0.3, 'rgba(55,120,235,0.14)');
    rim.addColorStop(1, 'rgba(30,80,255,0)');
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = rim;
    ctx.fillRect(0, f.horizon - f.R * 0.06, W, H - f.horizon + f.R * 0.06);
    // light rays rising from the horizon, breathing slowly
    const rays = 12;
    for (let i = 0; i < rays; i++) {
      const u = (i + 0.5) / rays;
      const sx = W * (0.12 + u * 0.76) + Math.sin(i * 7.3) * 30;
      const dxr = (sx - f.cx) / f.R;
      const sy = f.cy - Math.sqrt(Math.max(0, 1 - dxr * dxr)) * f.R;
      const a = motion ? 0.014 + 0.01 * Math.sin(t * 0.18 + i * 1.9) : 0.018;
      const h = H * (0.22 + 0.12 * ((i * 37) % 10) / 10);
      const w = 18 + ((i * 53) % 7) * 6;
      const g = ctx.createLinearGradient(0, sy, 0, sy - h);
      g.addColorStop(0, `rgba(150,200,255,${a * 1.6})`); g.addColorStop(1, 'rgba(120,170,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(sx - w / 2, sy); ctx.lineTo(sx + w / 2, sy); ctx.lineTo(sx + w * 0.15 + dxr * 40, sy - h); ctx.lineTo(sx - w * 0.15 + dxr * 40, sy - h); ctx.closePath();
      ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over';
    // Jeddah: the campaign's home, pulsing in gold
    const [jx, jy, jz] = projector(f)(JEDDAH.lon, JEDDAH.lat);
    if (jz > 0.05 && jy > f.horizon && jy < H) {
      const p = motion ? (t * 0.3) % 1 : 0.4;
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 0.6;
      ctx.drawImage(sprite, jx - 16, jy - 13, 32, 26);
      ctx.globalCompositeOperation = 'source-over';
      ctx.strokeStyle = '#ffd166';
      ctx.lineWidth = 1.4;
      for (const k of [0, 0.5]) {
        const pp = (p + k) % 1;
        ctx.globalAlpha = (1 - pp) * 0.45;
        ctx.beginPath(); ctx.ellipse(jx, jy, 4 + pp * 26, (4 + pp * 26) * (0.35 + 0.65 * jz), 0, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.globalAlpha = 0.7;
      ctx.fillStyle = '#ffe7a8';
      ctx.textAlign = 'center';
      ctx.font = `700 12px ${view.font || 'sans-serif'}`;
      ctx.shadowColor = 'rgba(2,1,8,0.95)'; ctx.shadowBlur = 10;
      ctx.fillText('جدة', jx, jy - 12);
      ctx.shadowBlur = 0; ctx.shadowColor = 'transparent';
    }
    ctx.restore();
    return f;
  }
  return { draw };
}
