// Instant updates over Supabase Realtime (free): after every write the database broadcasts a
// content-free «bump» on the public topic a100, and open screens pull fresh data through api().
// The same channel carries presence (who has the site open right now, names only).
// Polling stays on as the fallback, so nothing breaks if the socket can't connect.
import { CONFIG } from './config.js';

const TOPIC = 'realtime:a100';

export function startLive({ onBump = () => {}, onPresence = () => {}, onState = () => {} } = {}) {
  const base = String(CONFIG.SUPABASE_URL || '').replace(/\/+$/, '');
  const none = { up: false, setMe() {}, stop() {} };
  if (!/^https:\/\//.test(base) || typeof WebSocket === 'undefined') return none;
  const url = `${base.replace(/^http/, 'ws')}/realtime/v1/websocket?apikey=${encodeURIComponent(CONFIG.SUPABASE_KEY)}&vsn=1.0.0`;
  let ws = null;
  let ref = 0;
  let joinRef = null;
  let hb = 0;
  let timer = 0;
  let retry = 0;
  let stopped = false;
  let up = false;
  let me = '';
  const metas = new Map(); // presence key → metas[]

  const send = (event, payload, topic = TOPIC) => {
    if (ws?.readyState !== 1) return;
    ws.send(JSON.stringify({ topic, event, payload, ref: String(++ref), join_ref: topic === TOPIC ? joinRef : null }));
  };
  const emitPresence = () => {
    const names = new Set();
    metas.forEach((list) => list.forEach((m) => m.name && names.add(m.name)));
    onPresence([...names]);
  };
  const track = () => { if (up && me) send('presence', { type: 'presence', event: 'track', payload: { name: me } }); };

  function connect() {
    if (stopped) return;
    try { ws = new WebSocket(url); } catch { later(); return; }
    ws.onopen = () => {
      joinRef = String(++ref);
      ws.send(JSON.stringify({
        topic: TOPIC, event: 'phx_join', ref: joinRef, join_ref: joinRef,
        payload: { config: { broadcast: { self: false, ack: false }, presence: { key: '', enabled: true }, private: false } },
      }));
      clearInterval(hb);
      hb = setInterval(() => send('heartbeat', {}, 'phoenix'), 25000);
    };
    ws.onmessage = (e) => {
      let m;
      try { m = JSON.parse(e.data); } catch { return; }
      if (m.topic !== TOPIC) return;
      switch (m.event) {
        case 'phx_reply':
          if (m.ref !== joinRef) return;
          if (m.payload?.status === 'ok') { up = true; retry = 0; onState(true); track(); } else ws.close();
          return;
        case 'broadcast':
          onBump(m.payload?.payload || {});
          return;
        case 'presence_state':
          metas.clear();
          Object.entries(m.payload || {}).forEach(([k, v]) => metas.set(k, v.metas || []));
          emitPresence();
          return;
        case 'presence_diff': {
          Object.entries(m.payload?.joins || {}).forEach(([k, v]) => metas.set(k, [...(metas.get(k) || []), ...(v.metas || [])]));
          Object.entries(m.payload?.leaves || {}).forEach(([k, v]) => {
            const gone = new Set((v.metas || []).map((x) => x.phx_ref));
            const left = (metas.get(k) || []).filter((x) => !gone.has(x.phx_ref));
            if (left.length) metas.set(k, left); else metas.delete(k);
          });
          emitPresence();
          return;
        }
        case 'phx_error':
        case 'phx_close':
          ws.close();
          return;
        case 'system':
          if (m.payload?.status === 'error') ws.close();
          return;
        default:
      }
    };
    ws.onclose = () => {
      clearInterval(hb);
      if (up) onState(false);
      up = false;
      metas.clear();
      emitPresence();
      later();
    };
    ws.onerror = () => { try { ws.close(); } catch { /* already closed */ } };
  }
  function later() {
    if (stopped) return;
    clearTimeout(timer);
    timer = setTimeout(connect, Math.min(30000, 1500 * 2 ** retry++));
  }
  // a hidden tab may lose the socket; reconnect as soon as it's visible again
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !stopped && (!ws || ws.readyState > 1)) { retry = 0; clearTimeout(timer); connect(); }
  });
  connect();

  return {
    get up() { return up; },
    /** who this screen belongs to (presence); '' when signed out */
    setMe(name) {
      const next = name || '';
      if (next === me) return;
      const had = !!me;
      me = next;
      if (!up) return;
      if (had) send('presence', { type: 'presence', event: 'untrack' });
      track();
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
      clearInterval(hb);
      try { ws?.close(); } catch { /* ignore */ }
    },
  };
}
