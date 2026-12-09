// Offline outbox for the phone app. Every change is queued here first, then sent when there's a
// connection. IndexedDB (not localStorage) so the service worker can also flush it in the background.
// Replays are safe: tasks/messages carry a client id (cid) and notes their own id, so nothing doubles.
const NAME = 'a100-app';
let dbp = null;

function db() {
  dbp ||= new Promise((resolve, reject) => {
    const r = indexedDB.open(NAME, 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains('outbox')) d.createObjectStore('outbox', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv');
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  return dbp;
}

async function run(store, mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(store, mode);
    const req = fn(t.objectStore(store));
    t.oncomplete = () => resolve(req ? req.result : undefined);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

export const outbox = {
  add: (item) => run('outbox', 'readwrite', (s) => s.put(item)),
  all: async () => ((await run('outbox', 'readonly', (s) => s.getAll())) || []).sort((a, b) => a.at - b.at),
  del: (id) => run('outbox', 'readwrite', (s) => s.delete(id)),
  clear: () => run('outbox', 'readwrite', (s) => s.clear()),
};

export const kv = {
  get: (k) => run('kv', 'readonly', (s) => s.get(k)),
  set: (k, v) => run('kv', 'readwrite', (s) => s.put(v, k)),
  del: (k) => run('kv', 'readwrite', (s) => s.delete(k)),
};

export const uid = (p = '') => p + (crypto.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);
