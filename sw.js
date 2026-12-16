/* =====================================================================
   Service worker for «غرفة عمليات المئوية»
   - offline copy of the site and the phone app (network first, cache as fallback)
   - phone/desktop notifications (Web Push) and what happens when one is tapped
   - background sync: changes made offline in the app are sent once there's a connection
   ===================================================================== */
const VERSION = 'a100-v4.6.0';
const SHELL = [
  './', 'index.html', 'app.html', 'app.webmanifest',
  'assets/css/app.css', 'assets/css/v2.css', 'assets/css/v3.css', 'assets/css/v3-home.css', 'assets/css/v3-work.css', 'assets/css/v3-mind.css', 'assets/css/mobile.css', 'assets/css/tour.css', 'assets/css/v4.css',
  'assets/js/app.js', 'assets/js/api.js', 'assets/js/actions.js', 'assets/js/config.js', 'assets/js/fx.js', 'assets/js/icons.js',
  'assets/js/state.js', 'assets/js/ui.js', 'assets/js/util.js', 'assets/js/live.js', 'assets/js/push.js', 'assets/js/outbox.js',
  'assets/js/wa.js', 'assets/js/qr.js', 'assets/js/ics.js', 'assets/js/notify.js', 'assets/js/palette.js', 'assets/js/celebrate.js',
  'assets/js/mobile.js', 'assets/js/faces.js', 'assets/js/xlsx.js', 'assets/js/views/excel.js', 'assets/js/views/atlas.js', 'assets/js/ticker.js', 'assets/js/swarm.js', 'assets/js/tour.js', 'assets/js/tour-steps.js', 'assets/js/start.js',
  'assets/js/views/common.js', 'assets/js/views/editor.js', 'assets/js/views/home.js', 'assets/js/views/pages.js', 'assets/js/views/tasks.js',
  'assets/js/views/notes.js', 'assets/js/views/timeline.js', 'assets/js/views/reports.js', 'assets/js/views/present.js',
  'assets/js/views/remind.js', 'assets/js/views/settings.js', 'assets/js/viz.js',
  'assets/js/views/projects.js', 'assets/js/views/mind.js', 'assets/js/views/suggest.js', 'assets/js/views/library.js', 'assets/js/views/log.js',
  'assets/js/views/space.js', 'assets/js/space-earth.js', 'assets/js/views/assign.js', 'assets/js/views/media.js',
  'assets/img/amana-white.png', 'assets/img/amana-colour.png', 'assets/img/amana-mark.png', 'assets/img/ifocus.png', 'assets/img/ifocus-on-dark.png',
  'assets/img/favicon.png', 'assets/img/pattern-tile.svg', 'assets/img/app-192.png', 'assets/img/apple-touch-icon.png',
  'assets/img/badge-96.png',
  // the 512px icons are only read when the app is installed, so they are not pre-cached
];
const ICON = 'assets/img/app-192.png';
const BADGE = 'assets/img/badge-96.png';

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const cache = await caches.open(VERSION);
    // one missing file must not break the whole install
    await Promise.allSettled(SHELL.map((u) => cache.add(new Request(u, { cache: 'reload' }))));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith('a100-') && k !== VERSION).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

const FONT = /(^|\.)fonts\.(googleapis|gstatic)\.com$/;

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (FONT.test(url.hostname)) { e.respondWith(cacheFirst(req)); return; }
  if (url.origin !== self.location.origin) return;
  if (url.pathname.endsWith('/sw.js')) return;
  e.respondWith(networkFirst(req, e));
});

async function cacheFirst(req) {
  const cache = await caches.open(VERSION);
  const hit = await cache.match(req);
  if (hit) return hit;
  try {
    const res = await fetch(req);
    if (res.ok || res.type === 'opaque') cache.put(req, res.clone());
    return res;
  } catch {
    return Response.error();
  }
}

async function networkFirst(req, e) {
  const cache = await caches.open(VERSION);
  const net = fetch(req).then((res) => {
    if (res.ok && res.type === 'basic') cache.put(req, res.clone()).catch(() => {});
    return res;
  });
  e.waitUntil(net.catch(() => {}));
  const slow = new Promise((resolve) => setTimeout(resolve, 3500, 'slow'));
  try {
    const first = await Promise.race([net, slow]);
    if (first !== 'slow') return first;
    const hit = await cache.match(req, { ignoreSearch: true });
    return hit || await net;
  } catch {
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    if (req.mode === 'navigate') {
      const page = new URL(req.url).pathname.endsWith('app.html') ? 'app.html' : 'index.html';
      return (await cache.match(page)) || (await cache.match('app.html')) || Response.error();
    }
    return Response.error();
  }
}

/* ---------------------------------------------------------------- push */
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data ? e.data.text() : '' }; }
  e.waitUntil((async () => {
    if (typeof d.badge === 'number' && self.navigator.setAppBadge) {
      try { if (d.badge > 0) await self.navigator.setAppBadge(d.badge); else await self.navigator.clearAppBadge(); } catch { /* unsupported */ }
    }
    await self.registration.showNotification(d.title || 'غرفة عمليات المئوية', {
      body: d.body || '',
      icon: ICON,
      badge: BADGE,
      tag: d.tag || undefined,
      renotify: !!d.tag,
      dir: 'rtl',
      lang: 'ar',
      vibrate: [70, 40, 70],
      data: { url: d.url || '', kind: d.kind || '' },
    });
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    wins.forEach((c) => c.postMessage({ type: 'push', kind: d.kind || '' }));
  })());
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const target = new URL(e.notification.data?.url || './', self.registration.scope).href;
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const page = target.split('#')[0];
    const same = wins.find((c) => c.url.split('#')[0] === page) || (page.endsWith('app.html') ? null : wins.find((c) => !c.url.includes('app.html')));
    if (same) {
      await same.focus();
      same.postMessage({ type: 'open', url: target });
      return;
    }
    await self.clients.openWindow(target);
  })());
});

/* ---------------------------------------------------------------- background sync (Android/Chrome) */
function idb() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open('a100-app', 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains('outbox')) d.createObjectStore('outbox', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv');
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
function op(db, store, mode, fn) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const req = fn(t.objectStore(store));
    t.oncomplete = () => resolve(req ? req.result : undefined);
    t.onerror = () => reject(t.error);
  });
}

async function flushOutbox() {
  const db = await idb();
  const conf = await op(db, 'kv', 'readonly', (s) => s.get('conf'));
  const token = await op(db, 'kv', 'readonly', (s) => s.get('token'));
  const owner = await op(db, 'kv', 'readonly', (s) => s.get('owner'));
  if (!conf?.url || !token) return;
  // only the signed-in person's own changes go out with their token
  const items = ((await op(db, 'outbox', 'readonly', (s) => s.getAll())) || [])
    .filter((it) => !it.owner || !owner || it.owner === owner)
    .sort((a, b) => a.at - b.at);
  let sent = 0;
  const failed = [];
  for (const it of items) {
    let res;
    try {
      res = await fetch(`${conf.url}/rest/v1/rpc/api`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: conf.key, Authorization: `Bearer ${conf.key}` },
        body: JSON.stringify({ action: it.action, body: { ...it.body, token, src: 'offline' } }),
      });
    } catch {
      throw new Error('offline'); // the browser retries the sync later
    }
    if (!res.ok) throw new Error(`http ${res.status}`);
    let d = null;
    try { d = await res.json(); } catch { /* treat as done */ }
    if (d && d.ok === false && d.error === 'auth') return; // the app will ask to sign in again
    await op(db, 'outbox', 'readwrite', (s) => s.delete(it.id));
    if (d && d.ok === false) failed.push({ label: it.label || it.action, message: d.message || '' });
    else sent++;
  }
  if (failed.length) {
    const prev = (await op(db, 'kv', 'readonly', (s) => s.get('failed'))) || [];
    await op(db, 'kv', 'readwrite', (s) => s.put([...prev, ...failed].slice(-20), 'failed'));
  }
  const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  wins.forEach((c) => c.postMessage({ type: 'synced', sent, failed: failed.length }));
  if (sent && !wins.length) {
    try {
      await self.registration.showNotification('تمت المزامنة ✅', { body: `أُرسلت ${sent} من التعديلات التي حفظتها دون اتصال.`, icon: ICON, badge: BADGE, tag: 'a100-sync', dir: 'rtl', lang: 'ar', data: { url: 'app.html' } });
    } catch { /* no notification permission */ }
  }
}

self.addEventListener('sync', (e) => {
  if (e.tag === 'a100-outbox') e.waitUntil(flushOutbox());
});
self.addEventListener('message', (e) => {
  if (e.data?.type === 'flush') e.waitUntil(flushOutbox().catch(() => {}));
});
