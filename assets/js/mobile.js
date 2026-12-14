/* =====================================================================
   «المئوية» on the phone (app.html)
   A small installable app for the team: today, my tasks, quick add (typing or voice),
   private notes and notifications. Works offline: every change is kept on the device first
   (IndexedDB outbox) and sent as soon as there's a connection, by this page or, on Android,
   by the service worker in the background. Replays are safe (client ids), so nothing doubles.
   ===================================================================== */
import { CONFIG } from './config.js';
import { api, BACKEND } from './api.js';
import { S, setSession, store, prefs, isOn, withList, motionOn } from './state.js';
import { $, $$, esc, today, addDays, diffDays, fmtDate, relDue, timeAgo, STATUS, statusKey, nextStatus, isDone, isLate, isCritical, phaseMeta, ALL_PHASES, linkify, roleColor, isoOf, nTasks, debounce, campaignPosition, WEEKDAYS, isRepeat, repeatsOn, dayState, repeatLabel, repeatHistory, nextRepeat, parseISO, safeTransition } from './util.js';
import { icon } from './icons.js';
import { setMarks, loadFaces, faceOf, pickFace } from './faces.js';
import { toast, modal, confirmBox } from './ui.js';
import { outbox, kv, uid } from './outbox.js';
import { registerSW, pushStatus, enablePush, refreshPush, disablePush, setBadge, isIOS, isStandalone, deviceLabel } from './push.js';
import { burstFrom, buzz, chime } from './celebrate.js';
import { startLive } from './live.js';
import { appURL, shareText } from './wa.js';
import { sqRing } from './views/common.js';
import { maybeTour, startTour, tourOpen } from './tour.js';
import { appSteps } from './tour-steps.js';
import { startItems, startHTML, startHidden, hideStart, showStart, markDone, markAppSeen, askPhone } from './start.js';
import { NOTE_COLORS, loadNotes, putNote, restoreNote, remindChoices, fmtRemind, upcomingNotes } from './views/notes.js';

/* ------------------------------------------------------------------ state */
const M = { tasks: [], pub: [], projects: [], team: [], lists: null, unread: 0, suggestNew: 0, announcements: [], threads: {}, version: '', savedAt: 0, pushOn: false, pushKey: '' };
const ui = { tab: 'today', filter: 'open', scope: 'mine', q: '', notes: 'open', nq: '', sugAll: false };
const sheet = { kind: '', id: '', fromApp: false, miss: false };
const add = { kind: 'task', due: '', dueAuto: false, prAuto: false, pr: '2 - مهمة', phase: '', who: '', color: '', rem: null, task: '', pinned: false, skind: '', anon: false };
let pend = []; // outbox items not sent yet, drawn on top of the server copy
let inbox = null; // notifications
let threads = {}; // task id → messages
let notesCache = null;
let sugs = null; // suggestion box: mine (members) or everyone's (supervisors)
let res = null; // «روابط مهمة» (cached for offline)
const news = { i: 0, timer: 0, key: '' };
let net = navigator.onLine;
let live = null;
let pushState = '';
let installEvt = null;
let painted = '';
let booted = false;
let swiped = 0;
let ticker = 0;

const KINDS = {
  assign: ['target', 'مهمة لك'], note: ['pin', 'ملاحظة مشرف'], review: ['eye', 'بانتظار الاعتماد'], status: ['check', 'تحديث مهمة'],
  chat: ['chat', 'رسالة'], mention: ['users', 'ذكرك أحدهم'], flag: ['hand', 'طلب مساعدة'], announce: ['mega', 'تعميم'],
  due: ['clock', 'موعد'], digest: ['sun', 'ملخص اليوم'], remind: ['note', 'تذكيرك'], test: ['bell', 'تجربة'],
  suggest: ['bulb', 'اقتراح'], library: ['book', 'روابط مهمة'],
};
const SUG_KINDS = ['فكرة محتوى', 'تحسين في الشغل', 'ملاحظة أو مشكلة', 'أخرى'];
const SUG_ST = { 'جديد': 'new', 'قيد الدراسة': 'study', 'تم اعتمادها': 'ok', 'مؤجلة': 'later' };
const OPEN_EVERY = 30 * 60e3; // «فتح» is logged at most once per 30 minutes (the server throttles too)
const QUICK = ['تم ✅', 'جارٍ العمل عليها', 'أرسلت الملف', 'أحتاج وقتاً إضافياً', 'ممكن توضيح؟'];
const OFFLINE = ['offline', 'http', 'bad_reply'];
const SHEET_RE = /^#\/(t|new|note)(\/|$)/;
const ALIAS = { suggest: 'me', library: 'me' }; // links from notifications
const SR = window.SpeechRecognition || window.webkitSpeechRecognition || null;
// the app's «الحركة» switch decides, like the site (see state.js)
const reduced = { get matches() { return !motionOn(); } };

/* ------------------------------------------------------------------ helpers */
// every call from the app says so (the activity log shows web / app / offline)
const call = (action, payload = {}) => api.call(action, { src: 'app', token: S.token, ...payload });
const me = () => S.me?.name || '';
const K = (k) => `a100.m.${k}.${me()}`;
const first = (n) => String(n || '').trim().split(/\s+/)[0] || '';
const sup = () => S.me?.role === 'supervisor';
const client = () => S.me?.role === 'client';
const mine = (t) => isOn(t, me());
const canEdit = (t) => !!t && !!S.me && !client() && !t._new && (sup() || mine(t));
const canChat = (t) => !!t && !t._new && !client() && (sup() || mine(t));
const pad2 = (n) => String(n).padStart(2, '0');
const short = (s, n = 70) => (String(s).length > n ? `${String(s).slice(0, n - 1)}…` : String(s));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hijri = (d = new Date()) => { try { return new Intl.DateTimeFormat('ar-SA-u-ca-islamic-umalqura-nu-latn', { day: 'numeric', month: 'long', year: 'numeric' }).format(d); } catch { return ''; } };
const dateLine = () => `${WEEKDAYS[new Date().getDay()]} ${fmtDate(today())} · ${hijri()}`;
const titleOf = (name) => M.team.find((x) => x.name === name)?.title || (name === me() ? S.me?.title || '' : '');
// a person's photo or symbol if they set one, otherwise their initial on the role colour
const avatar = (name, cls = '') => {
  const f = faceOf(name);
  if (f?.img) return `<span class="m-av pic ${cls}" aria-hidden="true"><img src="${f.img}" alt="" loading="lazy" decoding="async"></span>`;
  if (f?.sym) return `<span class="m-av sym ${cls}" aria-hidden="true">${esc(f.sym)}</span>`;
  return `<span class="m-av ${cls}" style="--c:${roleColor(titleOf(name))}" aria-hidden="true">${esc(first(name).slice(0, 1))}</span>`;
};
/** pictures: markers come with the team list; changed photos are fetched once and kept on the phone */
function syncFaces() {
  if (setMarks(M.team, S.me) && S.token && net) loadFaces(call).then((ok) => { if (ok) paintSoft(); });
}
const doneDay = (t) => (t.doneAt ? isoOf(new Date(t.doneAt)) : '');
const daysLeft = () => Math.max(0, diffDays(CONFIG.CEREMONY.slice(0, 10), today()));
const norm = (s) => String(s || '').replace(/[إأآا]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/[ً-ْـ]/g, '').toLowerCase();
const byDue = (a, b) => {
  const x = a.due || '9999', y = b.due || '9999';
  if (x !== y) return x < y ? -1 : 1;
  return String(a.priority).localeCompare(String(b.priority)) || String(a.id).localeCompare(String(b.id), 'en', { numeric: true });
};
const LOGO = `<svg class="m-100" viewBox="0 0 132 64" aria-hidden="true"><defs><linearGradient id="m100g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f6e3a1"/><stop offset=".5" stop-color="#d9b04a"/><stop offset="1" stop-color="#9b7426"/></linearGradient></defs><text x="66" y="54" text-anchor="middle" fill="url(#m100g)">100</text></svg>`;

function curPhase() {
  const t0 = today();
  const p = CONFIG.PHASES.find((x) => t0 >= x.from && t0 <= x.to) || CONFIG.PHASES.find((x) => x.from > t0);
  return p ? p.name : CONFIG.IDEAS_PHASE.name;
}

/* ------------------------------------------------------------------ cache */
function saveCache() {
  if (!me()) return;
  store.write(K('cache'), M);
  store.write('a100.m.team', M.team.map((x) => x.name));
}
function loadCache() {
  const c = store.read(K('cache'), null);
  if (c) Object.assign(M, c);
  setMarks(M.team, S.me);
  threads = store.read(K('threads'), {}) || {};
  inbox = store.read(K('inbox'), null);
  return !!c;
}
function setThread(id, msgs) {
  delete threads[id];
  threads[id] = msgs;
  const ids = Object.keys(threads);
  ids.slice(0, Math.max(0, ids.length - 30)).forEach((k) => delete threads[k]);
  store.write(K('threads'), threads);
  const last = msgs[msgs.length - 1];
  if (last) M.threads[id] = { n: msgs.length, last: last.at, by: last.by };
}
const upsert = (t) => { const i = M.tasks.findIndex((x) => x.id === t.id); if (i >= 0) M.tasks[i] = t; else M.tasks.push(t); };

/* ------------------------------------------------------------------ outbox (IndexedDB, memory if unavailable) */
const mem = [];
let idb = true;
const box = {
  async add(it) { if (idb) { try { await outbox.add(it); return; } catch { idb = false; } } mem.push(it); },
  async all() { if (idb) { try { return await outbox.all(); } catch { idb = false; } } return [...mem].sort((a, b) => a.at - b.at); },
  async del(id) { if (idb) { try { await outbox.del(id); return; } catch { idb = false; } } const i = mem.findIndex((x) => x.id === id); if (i >= 0) mem.splice(i, 1); },
  async clear() { mem.length = 0; try { await outbox.clear(); } catch { /* nothing stored */ } },
};
const ownItem = (x) => !x.owner || x.owner === me();
async function readPending() { pend = (await box.all()).filter(ownItem); return pend; }

function armBackground() {
  if (BACKEND !== 'supabase' || !S.token) return;
  kv.set('conf', { url: CONFIG.SUPABASE_URL.replace(/\/+$/, ''), key: CONFIG.SUPABASE_KEY }).catch(() => {});
  kv.set('token', S.token).catch(() => {});
  kv.set('owner', me()).catch(() => {});
  navigator.serviceWorker?.ready.then((r) => r.sync?.register('a100-outbox')).catch(() => {});
}

/** every change goes through here: saved on the phone first, then sent */
async function queue(kind, action, body, label) {
  const it = { id: uid('o'), kind, action, body, at: Date.now(), label, owner: me(), off: !net };
  await box.add(it);
  pend.push(it);
  armBackground();
  setTimeout(flush, 20);
  return it;
}

let flushing = null;
function flush() {
  if (flushing) return flushing;
  flushing = (async () => {
    let sent = 0;
    const failed = [];
    const tried = new Set();
    try {
      for (;;) {
        const todo = (await box.all()).filter((x) => ownItem(x) && !tried.has(x.id));
        if (!todo.length || !S.token) break;
        let stop = false;
        for (const it of todo) {
          tried.add(it.id);
          let r = null;
          try {
            // made while offline or waiting a while = a replay from the outbox
            const src = it.off || Date.now() - it.at > 8000 ? 'offline' : 'app';
            r = await api.call(it.action, { ...it.body, src, token: S.token });
          } catch (e) {
            if (OFFLINE.includes(e.code)) { setNet(false); stop = true; break; }
            if (e.code === 'auth') { stop = true; expired(); break; }
            failed.push([it, e.message]);
          }
          await box.del(it.id);
          pend = pend.filter((x) => x.id !== it.id);
          if (r) { setNet(true); settle(it, r); sent++; }
        }
        if (stop) break;
      }
    } finally {
      await readPending().catch(() => {});
      flushing = null;
    }
    if (sent || failed.length) { saveCache(); paintSoft(); }
    failed.forEach(([it, msg]) => toast(`لم يُحفظ «${it.label}»: ${msg}`, 'err', 7000));
    if (sent) pullSoon();
    paintNet();
    return sent;
  })();
  return flushing;
}

/** fold the server's reply into the local copy */
function settle(it, r) {
  if (it.kind === 'task' && r.task) {
    upsert(r.task);
    const temp = `~${it.body.task.cid}`;
    if (sheet.kind === 'task' && sheet.id === temp) {
      sheet.id = r.task.id;
      history.replaceState(null, '', `#/t/${encodeURIComponent(r.task.id)}`);
      chatBox();
    }
    // a new subtask shows under its parent right away (the next pull brings the server's copy)
    const par = r.task.parent && M.tasks.find((x) => x.id === r.task.parent);
    if (par && !(par.subs || []).some((x) => x.id === r.task.id)) {
      par.subs = [...(par.subs || []), { id: r.task.id, title: r.task.title, assignee: r.task.assignee, status: r.task.status, due: r.task.due }];
    }
    if (!r.dup) toast(`أُرسلت المهمة ${r.task.id} ✓`, 'ok', 2500);
  } else if (it.kind === 'suggest' && r.item) {
    if (sugs && !sugs.some((x) => x.id === r.item.id)) { sugs.unshift(r.item); store.write(K('sugs'), sugs); }
    if (!r.dup) toast('وصل اقتراحك، شكراً لك 💡', 'ok', 3000);
  } else if (it.kind === 'update' && r.task) {
    upsert(r.task);
    if (r.error === 'conflict') {
      toast(`عدّل شخص آخر «${r.task.id}» قبلك، فأبقينا نسخته`, 'info', 9000, {
        label: 'اعتمد تعديلي',
        run: () => queue('update', 'updateTask', { ...it.body, force: true }, it.label).then(paintSoft),
      });
    }
  } else if (it.kind === 'day' && r.task) {
    upsert(r.task);
  } else if (it.kind === 'msg' && r.messages) {
    setThread(r.id, r.messages);
  }
}

/* ------------------------------------------------------------------ data */
let pulling = null;
function pull(force = false) {
  if (!S.token) return Promise.resolve(false);
  if (pulling) return pulling;
  pulling = (async () => {
    try {
      await flush();
      if (!S.token) return false;
      if (!force && M.version) {
        const p = await api.ping();
        setNet(true);
        if (p.version === M.version) { M.savedAt = Date.now(); saveCache(); paintNet(); return false; }
      }
      take(await call('data'));
      setNet(true);
      return true;
    } catch (e) {
      if (e.code === 'auth') expired();
      else if (OFFLINE.includes(e.code)) setNet(false);
      return false;
    } finally {
      pulling = null;
    }
  })();
  return pulling;
}
const pullSoon = debounce(() => pull(true), 900);

function take(d) {
  const before = M.unread;
  const was = M.version;
  Object.assign(M, {
    // cancelled tasks stay in the database but leave the lists
    tasks: (d.tasks || []).filter((t) => t.status !== 'ملغاة' && !t.archived), pub: (d.pub || []).filter((t) => t.status !== 'ملغاة' && !t.archived), projects: d.projects || [], suggestNew: d.suggestNew || 0,
    team: d.team || [], lists: d.lists || M.lists, unread: d.unread ?? 0, announcements: d.announcements || [],
    threads: d.threads || {}, version: d.version || '', savedAt: Date.now(), pushOn: !!d.pushOn, pushKey: d.pushKey || '',
  });
  if (d.me) setSession(S.token, d.me);
  syncFaces();
  saveCache();
  setBadge(M.unread);
  if (M.unread !== before) {
    if (M.unread > before && booted) chime();
    if (ui.tab === 'inbox') loadInbox();
  }
  // something changed on the server while «أنا» is open: replies to suggestions, new links
  if (ui.tab === 'me' && booted && was && was !== M.version) { if (!client()) loadSugs(); loadRes(); }
  paintSoft();
}

function view() {
  const list = M.tasks.map((t) => ({ ...t }));
  for (const it of pend) {
    if (it.kind === 'task') {
      const x = it.body.task;
      const par = x.parent ? M.tasks.find((y) => y.id === x.parent) : null;
      list.push({ id: `~${x.cid}`, phase: x.phase, assignee: x.assignee || me(), role: '', title: x.title, priority: x.priority || '2 - مهمة', due: x.due || '', publish: '', needs: '', status: 'لم تبدأ', notes: x.notes || '', supNote: '', with: '', checklist: [], link: '', flag: '', doneAt: '', project: x.project || par?.project || '', parent: x.parent || '', parentTitle: par?.title || '', subs: [], _new: true, _pending: true });
    } else if (it.kind === 'update') {
      const t = list.find((y) => y.id === it.body.id);
      if (!t) continue;
      Object.assign(t, it.body.patch);
      t._pending = true;
      if ('status' in it.body.patch) t.doneAt = it.body.patch.status === 'منجزة' ? t.doneAt || new Date(it.at).toISOString() : '';
    } else if (it.kind === 'day') {
      const t = list.find((y) => y.id === it.body.id);
      if (!t) continue;
      t.days = { ...(t.days || {}) };
      if (it.body.state) t.days[it.body.day] = { s: it.body.state, by: me(), at: new Date(it.at).toISOString() }; else delete t.days[it.body.day];
      t._pending = true;
    }
  }
  return list;
}
const findTask = (id) => view().find((x) => x.id === id);

async function loadInbox() {
  try {
    const r = await call('notifications');
    inbox = r.items || [];
    M.unread = r.unread ?? 0;
    store.write(K('inbox'), inbox);
    setBadge(M.unread);
    setNet(true);
  } catch (e) {
    if (e.code === 'auth') return expired();
    if (OFFLINE.includes(e.code)) setNet(false);
    inbox ||= [];
  }
  if (ui.tab === 'inbox') paintSoft();
}

async function refreshNotes(force = false) {
  notesCache = await loadNotes(force).catch(() => notesCache || []);
  if (ui.tab === 'notes' || ui.tab === 'today') paintSoft();
}

/** suggestion box: members get their own, supervisors everyone's */
async function loadSugs() {
  sugs ||= store.read(K('sugs'), null);
  try {
    const r = await call('suggestions');
    sugs = r.items || [];
    store.write(K('sugs'), sugs);
    if (sup()) M.suggestNew = sugs.filter((x) => x.status === 'جديد').length;
    setNet(true);
  } catch (e) {
    if (e.code === 'auth') return expired();
    if (OFFLINE.includes(e.code)) setNet(false);
    sugs ||= [];
  }
  if (ui.tab === 'me') paintSoft();
}

/** «روابط مهمة»: the last list stays on the phone for offline use */
async function loadRes() {
  res ||= store.read(K('res'), null);
  try {
    const r = await call('resources');
    res = r.items || [];
    store.write(K('res'), res);
    setNet(true);
  } catch (e) {
    if (e.code === 'auth') return expired();
    if (OFFLINE.includes(e.code)) setNet(false);
    res ||= [];
  }
  if (ui.tab === 'me') paintSoft();
}

/** «فتح التطبيق» in the activity log, at most once per 30 minutes */
function trackOpen() {
  if (!S.token || !me()) return;
  const k = K('opened');
  const last = Number(store.read(k, 0)) || 0;
  if (Date.now() - last < OPEN_EVERY) return;
  store.write(k, Date.now());
  call('track', { kind: 'open' }).catch(() => store.write(k, last)); // offline: try again next time
}

async function loadThread(id) {
  try {
    const r = await call('thread', { id });
    setThread(id, r.messages || []);
    setNet(true);
  } catch (e) {
    if (e.code === 'auth') return expired();
    if (OFFLINE.includes(e.code)) setNet(false);
  }
  if (sheet.kind === 'task' && sheet.id === id) paintMsgs(true);
}

function setNet(on) {
  if (net === on) return;
  net = on;
  paintNet();
  const n = $('#m-sheet [data-offnote]');
  if (n) n.hidden = on;
  if (on) setTimeout(flush, 50);
}

/* ------------------------------------------------------------------ task changes */
async function change(t, patch, label) {
  if (!canEdit(t)) { toast(client() ? 'حساب الاطلاع لا يعدّل المهام' : 'يمكنك تعديل مهامك فقط', 'err'); return false; }
  const keys = Object.keys(patch).filter((k) => JSON.stringify(patch[k] ?? '') !== JSON.stringify(t[k] ?? (k === 'checklist' ? [] : '')));
  if (!keys.length) return false;
  const clean = Object.fromEntries(keys.map((k) => [k, patch[k]]));
  // what the person saw when they changed it, so the server can spot a clash (checklist ticks: last write wins)
  const base = Object.fromEntries(keys.filter((k) => k !== 'checklist').map((k) => [k, t[k] ?? '']));
  await queue('update', 'updateTask', { id: t.id, patch: clean, base }, label || `تحديث ${t.id}`);
  paintSoft();
  return true;
}

async function setStatus(t, s, el) {
  if (!t || t.status === s || !canEdit(t)) return;
  const patch = { status: s };
  if (s === 'مراجعة واعتماد' && !sup() && !t.link) {
    const link = await askLink();
    if (link === null) return;
    if (link) patch.link = link;
  }
  const row = el?.closest?.('.m-task');
  if (s === 'منجزة') {
    burstFrom(el && el.isConnected ? el : document.body, { count: 70 });
    buzz([14, 40, 14]);
    if (row && !reduced.matches) { row.classList.add('out'); await sleep(320); }
  } else buzz(10);
  const prev = t.status;
  await change(t, patch, `${t.id}: ${s}`);
  if (s === 'منجزة') {
    toast(`أحسنت! «${short(t.title, 38)}» منجزة`, 'gold', 6000, { label: 'تراجع', run: () => { const x = findTask(t.id); if (x) change(x, { status: prev }, `تراجع ${t.id}`); } });
  }
}
function advance(id, el) {
  const t = findTask(id);
  if (!t || isDone(t)) return;
  if (isRepeat(t)) { if (repeatsOn(t)) setDayM(t, dayState(t) === 'done' ? '' : 'done', el); else toast('ليست مطلوبة اليوم', 'info'); return; }
  setStatus(t, nextStatus(t.status), el);
}
/** a recurring task, today: done / not required / back to required. Kept on the phone first like every change */
async function setDayM(t, state, el, day = today()) {
  if (!canEdit(t)) { toast(client() ? 'حساب الاطلاع لا يعدّل المهام' : 'يمكنك تعديل مهامك فقط', 'err'); return; }
  const prev = dayState(t, day);
  if (prev === state) return;
  if (state === 'done') { burstFrom(el && el.isConnected ? el : document.body, { count: 50 }); buzz([14, 40, 14]); } else buzz(10);
  await queue('day', 'dayTask', { id: t.id, day, state }, `${t.id}: ${state === 'done' ? 'أُنجزت اليوم' : state === 'skip' ? 'مستبعدة اليوم' : 'مطلوبة اليوم'}`);
  paintSoft();
  if (sheet.kind === 'task') paintSheet();
  if (day === today()) {
    toast(state === 'done' ? `أحسنت! «${short(t.title, 38)}» أُنجزت اليوم` : state === 'skip' ? `«${short(t.title, 38)}» مستبعدة اليوم` : `«${short(t.title, 38)}» رجعت مطلوبة اليوم`,
      state === 'done' ? 'gold' : 'ok', 5000, { label: 'تراجع', run: () => { const x = findTask(t.id); if (x) setDayM(x, prev, null, day); } });
  }
}

function askLink() {
  return modal({
    title: 'إرسال للمراجعة',
    body: `<p class="muted">أضف رابط الملف أو التسليم ليراجعه المشرف مباشرة (اختياري).</p>
      <label class="field"><span>الرابط</span><input type="url" name="link" placeholder="https://" dir="ltr" inputmode="url"></label>`,
    actions: [
      { label: 'إرسال للمراجعة', primary: true, validate: (f) => (f.link.value.trim() && !/^https?:\/\//i.test(f.link.value.trim()) ? 'الرابط يجب أن يبدأ بـ https://' : ''), value: (f) => f.link.value.trim() },
      { label: 'إلغاء', value: null },
    ],
  });
}
async function askHelp(t) {
  const why = await modal({
    title: 'أحتاج مساعدة',
    body: `<p class="muted">يصل المشرف تنبيه فوري بطلبك، ويظهر على المهمة حتى يُحل.</p>
      <label class="field"><span>ما الذي يعطّلك؟</span><textarea name="w" rows="3" maxlength="300"></textarea></label>`,
    actions: [{ label: 'أرسل الطلب', primary: true, validate: (f) => (f.w.value.trim() ? '' : 'اكتب السبب باختصار'), value: (f) => f.w.value.trim() }, { label: 'إلغاء', value: null }],
  });
  if (!why) return;
  if (await change(t, { flag: why }, `طلب مساعدة ${t.id}`)) toast('وصل طلبك للمشرف', 'ok');
}
async function review(t, ok, el) {
  if (ok) return setStatus(t, 'منجزة', el);
  const note = await modal({
    title: `طلب تعديل على ${t.id}`,
    body: `<label class="field"><span>ما المطلوب تعديله؟</span><textarea name="n" rows="3"></textarea></label>`,
    actions: [{ label: 'إرسال', primary: true, validate: (f) => (f.n.value.trim() ? '' : 'اكتب المطلوب'), value: (f) => f.n.value.trim() }, { label: 'إلغاء', value: null }],
  });
  if (note) change(t, { status: 'قيد التنفيذ', supNote: note }, `طلب تعديل ${t.id}`);
}
function toggleCk(t, i, el) {
  const list = (t.checklist || []).map((x, j) => (j === i ? { ...x, d: !x.d } : x));
  change(t, { checklist: list }, `قائمة ${t.id}`);
  buzz(8);
  if (list.length && list.every((x) => x.d) && !isDone(t)) {
    burstFrom(el, { count: 40 });
    if (t.status !== 'مراجعة واعتماد') {
      toast('اكتملت كل الخطوات 👏', 'gold', 7000, { label: sup() ? 'اعتبرها منجزة' : 'سلّمها للمراجعة', run: () => { const x = findTask(t.id); if (x) setStatus(x, sup() ? 'منجزة' : 'مراجعة واعتماد'); } });
    }
  }
}
async function sendMsg(t, text) {
  const v = String(text || '').trim();
  if (!v) return;
  if (!canChat(t)) { toast('المحادثة لأصحاب المهمة والمشرفين', 'err'); return; }
  await queue('msg', 'postMessage', { id: t.id, text: v.slice(0, 1500), cid: uid('m') }, `رسالة ${t.id}`);
  paintMsgs(true);
  buzz(6);
}

/* ------------------------------------------------------------------ sharing */
async function shareOut(text, title = 'غرفة عمليات المئوية') {
  if (navigator.share) {
    try { await navigator.share({ title, text }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
}
function myDayText() {
  const t0 = today();
  const my = view().filter(mine);
  const line = (t) => `• ${t._new ? '' : `${t.id}: `}${short(t.title, 70)}`;
  const part = (h, a) => (a.length ? `\n\n${h}\n${a.slice(0, 8).map(line).join('\n')}${a.length > 8 ? `\n… و${a.length - 8} أخرى` : ''}` : '');
  const done = my.filter((t) => isDone(t) && doneDay(t) === t0);
  const prog = my.filter((t) => t.status === 'قيد التنفيذ');
  const rev = my.filter((t) => t.status === 'مراجعة واعتماد');
  const late = my.filter((t) => isLate(t));
  const body = part('✅ أنجزت اليوم:', done) + part('⏳ أعمل عليها:', prog) + part('👀 بانتظار المراجعة:', rev) + part('⚠️ متأخرة:', late);
  return `تقرير اليوم · ${me()}\n${dateLine()}${body || '\n\nلا مستجدات على مهامي اليوم.'}\n\n${appURL()}`;
}

/* ------------------------------------------------------------------ focus session */
const FOCUS_MIN = 25;
let focusTimer = 0;
const focusGet = () => { const f = me() ? store.read(K('focus'), null) : null; return f && f.end > Date.now() - 6 * 3600e3 ? f : null; };
function startFocus(t) {
  store.write(K('focus'), { id: t.id, title: t.title, end: Date.now() + FOCUS_MIN * 60e3, min: FOCUS_MIN });
  buzz(12);
  toast(`بدأت جلسة تركيز ${FOCUS_MIN} دقيقة. أبعد المشتتات وابدأ 💪`, 'info');
  paintFocus();
}
function stopFocus() { store.write(K('focus'), null); paintFocus(); }
function paintFocus() {
  const f = focusGet();
  let bar = $('#m-focus');
  if (!f) { bar?.remove(); clearInterval(focusTimer); focusTimer = 0; return; }
  const left = f.end - Date.now();
  if (left <= 0) {
    store.write(K('focus'), null);
    bar?.remove();
    clearInterval(focusTimer);
    focusTimer = 0;
    focusDone(f);
    return;
  }
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'm-focus';
    bar.className = 'm-focus';
    bar.setAttribute('role', 'timer');
    bar.innerHTML = `${icon('timer')}<button type="button" class="mf-t" data-open="${esc(f.id)}"><b></b><span>تركيز · ${esc(short(f.title, 34))}</span></button><button type="button" class="icon-btn sm" data-focus-stop aria-label="إنهاء الجلسة">${icon('x')}</button><i></i>`;
    document.body.append(bar);
  }
  const s = Math.ceil(left / 1000);
  bar.querySelector('b').textContent = `${pad2(Math.floor(s / 60))}:${pad2(s % 60)}`;
  bar.querySelector('i').style.width = `${Math.min(100, (1 - left / (f.min * 60e3)) * 100)}%`;
  if (!focusTimer) focusTimer = setInterval(paintFocus, 1000);
}
function focusDone(f) {
  chime();
  buzz([30, 60, 30, 60, 30]);
  toast('انتهت جلسة التركيز 👏 خذ استراحة قصيرة', 'gold', 9000, { label: 'حدّث المهمة', run: () => go(`#/t/${encodeURIComponent(f.id)}`) });
  if (document.hidden && 'Notification' in window && Notification.permission === 'granted') {
    navigator.serviceWorker?.ready.then((r) => r.showNotification('انتهت جلسة التركيز', {
      body: f.title, tag: 'a100-focus', dir: 'rtl', lang: 'ar', icon: 'assets/img/app-192.png', badge: 'assets/img/badge-96.png', data: { url: `app.html#/t/${encodeURIComponent(f.id)}` },
    })).catch(() => {});
  }
}

/* ------------------------------------------------------------------ voice */
let rec = null;
function dictate(ta, btn) {
  if (!SR) { toast('الإملاء الصوتي غير مدعوم في هذا المتصفح', 'err'); return; }
  if (rec) { stopMic(); return; }
  const before = ta.value.trim() ? `${ta.value.trimEnd()} ` : '';
  try {
    rec = new SR();
    rec.lang = 'ar-SA';
    rec.interimResults = true;
    rec.continuous = false;
    rec.onresult = (e) => {
      let s = '';
      for (const r of e.results) s += r[0].transcript;
      ta.value = before + s;
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    };
    rec.onerror = (e) => {
      if (e.error === 'aborted' || e.error === 'no-speech') return;
      toast(e.error === 'not-allowed' ? 'اسمح للتطبيق باستخدام الميكروفون من إعدادات المتصفح' : e.error === 'network' ? 'الإملاء الصوتي يحتاج اتصالاً بالإنترنت' : 'تعذّر الإملاء، حاول مجدداً', 'err');
    };
    rec.onend = () => { rec = null; btn?.classList.remove('rec'); };
    rec.start();
    btn?.classList.add('rec');
    buzz(10);
  } catch {
    rec = null;
    toast('تعذّر تشغيل الميكروفون', 'err');
  }
}
function stopMic() {
  try { rec?.stop(); } catch { /* already stopped */ }
  rec = null;
  $$('.qa-mic.rec').forEach((b) => b.classList.remove('rec'));
}

/* «تصميم البوستر بكرة» → due tomorrow. Only at the very start or end of the text, so normal titles stay untouched. */
const DAY_IX = ['الاحد', 'الاثنين', 'الثلاثاء', 'الاربعاء', 'الخميس', 'الجمعه', 'السبت'];
const SMART = [
  { re: 'بعد\\s*بكر[ةها]', n: () => 2, l: 'بعد بكرة', start: true },
  { re: 'بكر[ةها]|غد(?:اً|ًا|ا)?|الغد', n: () => 1, l: 'غداً', start: true },
  { re: 'بعد\\s*يومين', n: () => 2, l: 'بعد يومين', start: true },
  { re: 'بعد\\s*([0-9٠-٩]+)\\s*(?:أيام|ايام|يوم)', n: (m) => Number(String(m[1]).replace(/[٠-٩]/g, (c) => '٠١٢٣٤٥٦٧٨٩'.indexOf(c))), l: null, start: true },
  { re: '(?:الأسبوع|الاسبوع)\\s*(?:القادم|الجاي|المقبل)', n: () => 7, l: 'الأسبوع القادم', start: true },
  { re: '(?:يوم\\s*)?(الأحد|الاحد|الإثنين|الاثنين|الثلاثاء|الأربعاء|الاربعاء|الخميس|الجمعة|الجمعه|السبت)', n: (m) => { const i = DAY_IX.indexOf(norm(m[1])); if (i < 0) return NaN; const d = (i - new Date().getDay() + 7) % 7; return d || 7; }, l: null, start: false },
];
const URGENT = '(?:عاجل|مستعجل|ضروري|حرج[ةه]?)';
/** reads a date and urgency off the first line ("تصميم البوستر بكرة عاجل");
 *  core = the text without an urgency word at either end, clean = core without the date words too */
function smart(text) {
  const all = String(text || '').trim();
  if (!all) return null;
  const [s, ...more] = all.split('\n');
  const tail = more.length ? '\n' + more.join('\n') : '';
  const urgent = new RegExp(`(^|\\s)${URGENT}(?=\\s|$|[.!،:])`).test(s);
  const line = s.trim().replace(new RegExp(`(?:^|\\s+)${URGENT}[\\s.!،]*$`), '').replace(new RegExp(`^${URGENT}(?:\\s*[:،\\-–]\\s*|\\s+)`), '').trim() || s.trim();
  for (const p of SMART) {
    const end = new RegExp(`(?:^|\\s)(?:${p.re})[\\s.!،]*$`);
    const start = new RegExp(`^(?:${p.re})(?:\\s*[:،\\-–]\\s*|\\s+)(?=\\S)`);
    const m = line.match(end) || (p.start ? line.match(start) : null);
    if (!m) continue;
    const n = p.n(m);
    if (!Number.isFinite(n) || n < 0 || n > 90) continue;
    const clean = line.replace(m[0], ' ').replace(/\s{2,}/g, ' ').trim();
    if (!clean) continue;
    const due = addDays(today(), n);
    return { due, label: p.l || fmtDate(due, true), clean: clean + tail, core: line + tail, urgent };
  }
  return urgent ? { urgent, core: line + tail } : null;
}

/* ------------------------------------------------------------------ news bar */
const NEWS_KEY = 'a100.m.annx'; // dismissed items (per item id, on this phone)
const NEWS_ICON = { urgent: 'alert', important: 'mega', info: 'bell' };
const hexColor = (c) => (/^#[0-9a-f]{6}$/i.test(String(c || '')) ? c : '');
const safeLink = (u) => (/^https?:\/\//i.test(String(u || '')) ? String(u) : /^#\//.test(String(u || '')) ? `./${u}` : '');
function liveNews() {
  const gone = new Set(store.read(NEWS_KEY, []) || []);
  const now = Date.now();
  // the cached copy may be old: check the window again here
  return (M.announcements || []).filter((a) => a && a.text
    && (!a.startsAt || new Date(a.startsAt).getTime() <= now)
    && (!a.endsAt || new Date(a.endsAt).getTime() > now)
    && (a.level === 'urgent' || !gone.has(String(a.id))));
}
function paintNews(step = 0) {
  const el = $('#m-news');
  if (!el) return;
  const items = S.token && S.me ? liveNews() : [];
  if (!items.length) {
    el.hidden = true;
    el.innerHTML = '';
    news.key = '';
    clearInterval(news.timer);
    news.timer = 0;
    return;
  }
  news.i = (news.i + step + items.length) % items.length;
  const a = items[news.i];
  const lv = NEWS_ICON[a.level] ? a.level : 'info';
  const key = `${a.id}|${news.i}|${items.length}|${a.text}`;
  el.hidden = false;
  if (key !== news.key) {
    news.key = key;
    const link = safeLink(a.link);
    el.innerHTML = `<div class="mn-in lv-${lv}${step ? ' next' : ''}">
      <span class="mn-ico">${icon(NEWS_ICON[lv])}</span>
      <p>${esc(a.text)}</p>
      ${link ? `<a class="mn-go" href="${esc(link)}" target="_blank" rel="noopener">التفاصيل${icon('external')}</a>` : ''}
      ${items.length > 1 ? `<button type="button" class="mn-n" data-news-next aria-label="الخبر التالي">${news.i + 1}/${items.length}</button>` : ''}
      ${lv !== 'urgent' ? `<button type="button" class="mn-x" data-news-x="${esc(String(a.id))}" aria-label="إخفاء هذا الخبر">${icon('x')}</button>` : ''}
    </div>`;
  }
  if (items.length > 1 && !news.timer) news.timer = setInterval(() => { if (!document.hidden) paintNews(1); }, 7000);
  if (items.length < 2 && news.timer) { clearInterval(news.timer); news.timer = 0; }
}
function dismissNews(id) {
  const arr = (store.read(NEWS_KEY, []) || []).filter((x) => x !== id);
  arr.push(id);
  store.write(NEWS_KEY, arr.slice(-100));
  news.key = '';
  paintNews();
}

/* ------------------------------------------------------------------ screens */
function row(t, i = 0) {
  const k = statusKey(t.status);
  const rep = isRepeat(t) && !isDone(t);
  const ds = rep ? (repeatsOn(t) ? dayState(t) || 'due' : 'off') : '';
  const nx = rep ? (ds === 'done' ? 'تراجع' : 'أُنجزت اليوم') : nextStatus(t.status);
  const can = canEdit(t) && !isDone(t) && (!rep || ds === 'due' || ds === 'done');
  const ck = Array.isArray(t.checklist) && t.checklist.length ? `${t.checklist.filter((x) => x.d).length}/${t.checklist.length}` : '';
  const th = M.threads[t.id];
  const ph = phaseMeta(t.phase);
  const who = !t.assignee ? '<span class="open">⏳ بانتظار التوزيع</span>' : !mine(t) ? `<span>${esc(first(t.assignee))}</span>` : '';
  const subs = Array.isArray(t.subs) ? t.subs : [];
  const sb = subs.length ? `<span>${icon('tree')}${subs.filter(isDone).length}/${subs.length}</span>` : '';
  return `<li class="m-task s-${k}${isLate(t) ? ' late' : ''}${t._pending ? ' pend' : ''}${t.flag && !isDone(t) ? ' flag' : ''}${rep ? ` rep day-${ds}` : ''}" data-id="${esc(t.id)}"${can ? ' data-swipe' : ''} style="--i:${Math.min(i, 12)};--c:${ph.color}">
    ${can ? `<div class="mt-act" aria-hidden="true">${icon(nx === 'منجزة' || rep ? (ds === 'done' ? 'undo' : 'check') : 'arrow')}<span>${esc(nx)}</span></div>` : ''}
    <div class="mt-in" data-open="${esc(t.id)}" role="button" tabindex="0" aria-label="${esc(t.title)}، ${esc(t.status)}، ${esc(relDue(t))}">
      <span class="mt-st" aria-hidden="true"></span>
      <div class="mt-body">
        <b>${esc(t.title)}</b>
        <small><span class="tid">${t._new ? 'جديدة' : esc(t.id)}</span><span class="mt-due">${rep ? icon('repeat') : ''}${esc(relDue(t))}</span>${who}${ck ? `<span>${icon('checklist')}${ck}</span>` : ''}${sb}${th?.n ? `<span>${icon('chat')}${th.n}</span>` : ''}${t.flag && !isDone(t) ? `<span class="mt-flag">${icon('hand')}مساعدة</span>` : ''}${t._pending ? `<span class="mt-pend">${icon('upload')}بانتظار الإرسال</span>` : ''}</small>
      </div>
      ${can ? `<button type="button" class="mt-adv${ds === 'done' ? ' on' : ''}" data-adv="${esc(t.id)}" aria-label="${rep ? (ds === 'done' ? 'أُنجزت اليوم، اضغط للتراجع' : 'أنجزتها اليوم') : `انقلها إلى: ${esc(nx)}`}">${icon(nx === 'منجزة' || rep ? 'check' : 'arrow')}</button>` : ''}
    </div>
  </li>`;
}
const list = (arr) => `<ul class="m-list">${arr.map(row).join('')}</ul>`;

/* «ابدأ هنا»: replaces the install / notifications promos until every step is done */
function startCardM() {
  if (!S.me || startHidden(me())) return '';
  const items = startItems({ me: S.me, where: 'app', push: pushState, installed: isStandalone() });
  return items.every((x) => x.done) ? '' : startHTML(items, { cls: 'm-start' });
}
function startDo(el) {
  const k = el.dataset.startDo;
  if (k === 'tour') startTour('app', me(), appSteps(S.me));
  else if (k === 'pw') changePw().then(() => paintSoft());
  else if (k === 'phone') askPhone(call, S.me).then((ok) => { if (ok) { setSession(S.token, S.me); paintSoft(); } });
  else if (k === 'push') { if (M.pushOn && pushState === 'off') pushOn(el); else go('#/me'); }
  else if (k === 'app') { if (installEvt) doInstall(); else go('#/me'); }
}

function promoHTML() {
  const out = [];
  const later = (k) => store.read(k, 0) > Date.now() - 7 * 864e5;
  if (!isStandalone() && !later('a100.m.noinstall') && (installEvt || isIOS())) {
    out.push(`<div class="m-promo">${icon('download')}<div><b>ثبّت التطبيق على جوالك</b><p>يفتح بلمسة من الشاشة الرئيسية، ويعمل حتى بدون إنترنت.</p></div><div class="m-promo-a"><button type="button" class="btn primary sm" data-install>تثبيت</button><button type="button" class="icon-btn sm" data-later="a100.m.noinstall" aria-label="لاحقاً">${icon('x')}</button></div></div>`);
  }
  if (M.pushOn && pushState === 'off' && !later('a100.m.nopush')) {
    out.push(`<div class="m-promo">${icon('bell')}<div><b>فعّل إشعارات الجوال</b><p>تنبيه فوري عند إسناد مهمة أو رسالة أو اقتراب موعد، حتى والتطبيق مغلق.</p></div><div class="m-promo-a"><button type="button" class="btn primary sm" data-push-on>تفعيل</button><button type="button" class="icon-btn sm" data-later="a100.m.nopush" aria-label="لاحقاً">${icon('x')}</button></div></div>`);
  }
  return out.join('');
}

function todayHTML() {
  const all = view();
  const mineAll = all.filter(mine);
  // recurring work: its own section, never late, never in the progress ring
  const daily = mineAll.filter((t) => isRepeat(t) && !isDone(t) && repeatsOn(t)).sort((a, b) => (!!dayState(a)) - (!!dayState(b)));
  const my = mineAll.filter((t) => !isRepeat(t) || isDone(t));
  const open = my.filter((t) => !isDone(t)).sort(byDue);
  const t0 = today();
  const t1 = addDays(t0, 1);
  const late = open.filter((t) => isLate(t));
  const now = open.filter((t) => t.due === t0);
  const soon = open.filter((t) => t.due === t1);
  const doneN = my.filter(isDone).length;
  const doneToday = my.filter((t) => isDone(t) && doneDay(t) === t0).length + daily.filter((t) => dayState(t) === 'done').length;
  const dailyLeft = daily.filter((t) => !dayState(t)).length;
  const pct = my.length ? Math.round((doneN / my.length) * 100) : 0;
  const left = daysLeft();
  const ph = CONFIG.PHASES[campaignPosition().i];
  const focus = [...late, ...now, ...soon];
  const hi = new Date().getHours() < 12 ? 'صباح الخير' : 'مساء الخير';
  // team progress from the anonymous totals (members only receive their own tasks)
  const pool = M.pub.length ? M.pub : sup() ? M.tasks : [];
  const teamPct = pool.length ? Math.round((pool.filter(isDone).length / pool.length) * 100) : -1;
  const review = sup() ? all.filter((t) => t.status === 'مراجعة واعتماد').sort(byDue) : [];
  const help = sup() ? all.filter((t) => t.flag && !isDone(t)) : [];
  const rem = notesCache ? upcomingNotes(3) : [];
  const unit = left === 1 ? 'يوم' : left === 2 ? 'يومان' : left <= 10 ? 'أيام' : 'يوماً';
  return `
  <section class="m-hero">
    <div class="mh-row">
      <div class="mh-hi"><small>${hi}</small><h1>${esc(first(me()))}</h1><p>${esc(dateLine())}</p></div>
      <div class="mh-ring">${sqRing(pct)}<small>من مهامي</small></div>
    </div>
    <div class="mh-cd">
      ${left ? `<b>${left}</b><span>${unit} على حفل المئوية</span>` : '<span>اليوم يوم الحفل 🎉</span>'}
      ${ph ? `<em style="--c:${ph.color}">${esc(ph.short)}</em>` : ''}
    </div>
    ${teamPct >= 0 ? `<p class="mh-team">${icon('users')}<span>إنجاز الفريق</span><b>${teamPct}%</b><i style="--w:${teamPct}%"></i></p>` : ''}
    ${doneToday ? `<p class="mh-done">${icon('sparkle')} أنجزت اليوم ${nTasks(doneToday)}، أحسنت!</p>` : ''}
  </section>
  <div class="m-tiles">
    <a class="m-tile${late.length ? ' bad' : ''}" href="#/tasks" data-filter="late"><b>${late.length}</b><span>متأخرة</span></a>
    <a class="m-tile${now.length ? ' hot' : ''}" href="#/tasks" data-filter="today"><b>${now.length}</b><span>تسليم اليوم</span></a>
    <a class="m-tile" href="#/tasks" data-filter="open"><b>${open.length}</b><span>مفتوحة</span></a>
  </div>
  ${startCardM() || promoHTML()}
  ${review.length ? `<section class="m-sec"><h2>${icon('eye')} بانتظار اعتمادك <small>${review.length}</small></h2>${list(review.slice(0, 4))}${review.length > 4 ? `<a class="m-more" href="#/tasks" data-filter="review" data-scope="all">عرض الكل (${review.length})</a>` : ''}</section>` : ''}
  ${help.length ? `<section class="m-sec"><h2>${icon('hand')} طلبات مساعدة <small>${help.length}</small></h2>${list(help.slice(0, 4))}</section>` : ''}
  ${daily.length ? `<section class="m-sec m-daily"><h2>${icon('repeat')} مهامك اليومية <small>${dailyLeft ? `باقي ${dailyLeft}` : 'اكتملت ✓'}</small></h2>${list(daily)}</section>` : ''}
  <section class="m-sec">
    <h2>${icon('target')} تركيزك اليوم ${focus.length ? `<small>${focus.length}</small>` : ''}</h2>
    ${focus.length ? `${list(focus.slice(0, 8))}${focus.length > 8 || open.length > focus.length ? `<a class="m-more" href="#/tasks" data-filter="open">كل مهامي المفتوحة (${open.length})</a>` : ''}`
      : `<div class="m-free">${icon('sparkle')}<p>${open.length ? `لا شيء مستعجل اليوم. التالي: <b>${esc(short(open[0].title, 50))}</b>${open[0].due ? ` (${esc(relDue(open[0]))})` : ''}` : 'لا مهام مفتوحة عليك الآن. يوم موفق!'}</p></div>`}
  </section>
  ${rem.length ? `<section class="m-sec"><h2>${icon('note')} تذكيراتك</h2><ul class="m-rem">${rem.map((n) => `<li><button type="button" data-go="#/note/${esc(encodeURIComponent(n.id))}">${icon('clock')}<span>${esc(short(n.text, 60))}</span><small>${esc(fmtRemind(n.remindAt))}</small></button></li>`).join('')}</ul></section>` : ''}
  <section class="m-sec">
    <h2>${icon('bolt')} اختصارات</h2>
    <div class="m-acts">
      ${client() ? '' : `<button type="button" data-go="#/new/task">${icon('plus')}<span>مهمة جديدة</span></button>`}
      <button type="button" data-go="#/new/note">${icon('note')}<span>ملاحظة</span></button>
      ${SR ? `<button type="button" data-go="#/new/note?mic=1">${icon('mic')}<span>ملاحظة بالصوت</span></button>` : ''}
      ${client() ? '' : `<button type="button" data-go="#/new/suggest">${icon('bulb')}<span>اقتراح</span></button>`}
      <button type="button" data-report>${icon('share')}<span>تقريري اليوم</span></button>
    </div>
  </section>`;
}

const FILTERS = [['open', 'مفتوحة'], ['late', 'متأخرة'], ['today', 'اليوم'], ['daily', 'يومية'], ['review', 'مراجعة'], ['done', 'منجزة'], ['all', 'الكل']];
const FILTER_FN = {
  open: (t) => !isDone(t),
  late: (t) => isLate(t),
  today: (t) => !isDone(t) && (t.due === today() || (repeatsOn(t) && !dayState(t))),
  daily: (t) => isRepeat(t) && !isDone(t),
  review: (t) => t.status === 'مراجعة واعتماد',
  done: isDone,
  all: () => true,
};
const EMPTY = { daily: 'لا مهام متكررة عليك', open: 'لا مهام مفتوحة. أحسنت!', late: 'لا متأخرات 👏', today: 'لا تسليمات اليوم', review: 'لا شيء بانتظار المراجعة', done: 'لم تُنجز مهام بعد', all: 'لا مهام بعد' };
const taskPool = () => { const all = view(); return ui.scope === 'all' && sup() ? all : all.filter(mine); };

function tasksHTML() {
  return `<div class="m-bar">
      <label class="m-search">${icon('search')}<input type="search" data-q placeholder="ابحث برقم المهمة أو اسمها…" value="${esc(ui.q)}" enterkeyhint="search" aria-label="بحث في المهام"></label>
      ${sup() ? `<div class="m-seg" role="group" aria-label="نطاق المهام"><button type="button" data-scope="mine" class="${ui.scope === 'mine' ? 'on' : ''}">مهامي</button><button type="button" data-scope="all" class="${ui.scope === 'all' ? 'on' : ''}">الفريق</button></div>` : ''}
    </div>
    <div class="m-chips" data-chips>${chipsHTML()}</div>
    <div data-tlist>${tasksListHTML()}</div>`;
}
function chipsHTML() {
  const pool = taskPool();
  return FILTERS.map(([k, l]) => {
    const n = pool.filter(FILTER_FN[k]).length;
    return `<button type="button" class="m-chip${ui.filter === k ? ' on' : ''}${k === 'late' && n ? ' bad' : ''}" data-f="${k}" aria-pressed="${ui.filter === k}">${l}<b>${n}</b></button>`;
  }).join('');
}
function tasksListHTML() {
  const q = norm(ui.q.trim());
  let arr = taskPool().filter(FILTER_FN[ui.filter] || FILTER_FN.open);
  if (q) arr = arr.filter((t) => norm(`${t.id} ${t.title} ${t.assignee} ${t.with} ${t.phase}`).includes(q));
  if (ui.filter === 'done') arr.sort((a, b) => (doneDay(b) || b.due || '').localeCompare(doneDay(a) || a.due || ''));
  else arr.sort(byDue);
  if (!arr.length) return `<div class="m-empty">${icon(ui.filter === 'late' && !q ? 'check' : 'inbox')}<p>${q ? 'لا نتائج لهذا البحث' : EMPTY[ui.filter]}</p></div>`;
  if (ui.filter === 'done' || ui.filter === 'review' || ui.filter === 'today' || ui.filter === 'daily' || q) return list(arr);
  const t0 = today();
  const t1 = addDays(t0, 1);
  const wk = addDays(t0, 7);
  const gOf = (t) => (isDone(t) ? 'منجزة' : isRepeat(t) ? 'يومية' : isLate(t) ? 'متأخرة' : t.due === t0 ? 'اليوم' : t.due === t1 ? 'غداً' : t.due && t.due <= wk ? 'هذا الأسبوع' : t.due ? 'لاحقاً' : 'بلا موعد');
  return ['يومية', 'متأخرة', 'اليوم', 'غداً', 'هذا الأسبوع', 'لاحقاً', 'بلا موعد', 'منجزة'].map((g) => {
    const part = arr.filter((t) => gOf(t) === g);
    return part.length ? `<h3 class="m-grp${g === 'متأخرة' ? ' bad' : ''}">${g}<small>${part.length}</small></h3>${list(part)}` : '';
  }).join('');
}

const NOTE_TABS = [['open', 'مفتوحة'], ['remind', 'بتذكير'], ['done', 'منجزة'], ['all', 'الكل']];
const NOTE_FN = { open: (n) => !n.done, remind: (n) => !n.done && !!n.remindAt, done: (n) => !!n.done, all: () => true };
function notesHTML() {
  return `<div class="m-lock">${icon('lock')}<p>ملاحظاتك خاصة بك وحدك. لا يراها أحد غيرك، ولا حتى المشرف.</p></div>
    <div class="m-bar">
      <label class="m-search">${icon('search')}<input type="search" data-nq placeholder="ابحث في ملاحظاتي…" value="${esc(ui.nq)}" aria-label="بحث في الملاحظات"></label>
      <button type="button" class="btn primary sm" data-go="#/new/note">${icon('plus')} جديدة</button>
    </div>
    <div class="m-chips" data-nchips>${noteChipsHTML()}</div>
    <div data-nlist>${notesListHTML()}</div>`;
}
function noteChipsHTML() {
  const arr = notesCache || [];
  return NOTE_TABS.map(([k, l]) => `<button type="button" class="m-chip${ui.notes === k ? ' on' : ''}" data-nf="${k}" aria-pressed="${ui.notes === k}">${l}<b>${arr.filter(NOTE_FN[k]).length}</b></button>`).join('');
}
function notesListHTML() {
  if (!notesCache) return `<div class="m-empty"><span class="spinner"></span><p>جارٍ تحميل ملاحظاتك…</p></div>`;
  const q = norm(ui.nq.trim());
  let arr = notesCache.filter(NOTE_FN[ui.notes] || NOTE_FN.open);
  if (q) arr = arr.filter((n) => norm(n.text).includes(q));
  arr = [...arr].sort((a, b) => (Number(!!b.pinned) - Number(!!a.pinned)) || (ui.notes === 'remind' ? String(a.remindAt).localeCompare(String(b.remindAt)) : String(b.updatedAt || b.at).localeCompare(String(a.updatedAt || a.at))));
  if (!arr.length) {
    return `<div class="m-empty">${icon('note')}<p>${q ? 'لا نتائج' : ui.notes === 'done' ? 'لا ملاحظات منجزة بعد' : 'دفترك فارغ. اكتب فكرة أو تذكيراً لنفسك.'}</p>${q ? '' : `<button type="button" class="btn primary sm" data-go="#/new/note">${icon('plus')} ملاحظة جديدة</button>`}</div>`;
  }
  return `<ul class="m-notes">${arr.map(noteHTML).join('')}</ul>`;
}
function noteHTML(n) {
  const due = n.remindAt && !n.done && new Date(n.remindAt) <= new Date();
  const t = n.taskId ? M.tasks.find((x) => x.id === n.taskId) : null;
  return `<li class="m-note c-${esc(n.color || 'none')}${n.done ? ' done' : ''}" data-nid="${esc(n.id)}">
    <label class="nc-done"><input type="checkbox" data-ndone="${esc(n.id)}" ${n.done ? 'checked' : ''} aria-label="${n.done ? 'إرجاعها مفتوحة' : 'تمّت'}"><span></span></label>
    <div class="mn-body" data-go="#/note/${esc(encodeURIComponent(n.id))}" role="button" tabindex="0">
      <p>${linkify(n.text)}</p>
      <div class="mn-meta">
        ${n.pinned ? `<span class="nc-pin">${icon('tack')}</span>` : ''}
        ${n.remindAt ? `<span class="nc-rem${due ? ' due' : ''}">${icon('clock')}${esc(fmtRemind(n.remindAt))}</span>` : ''}
        ${n.taskId ? `<span class="nc-task">${icon('link')}${esc(n.taskId)}${t ? ` · ${esc(short(t.title, 24))}` : ''}</span>` : ''}
        <small>${esc(timeAgo(n.updatedAt || n.at))}</small>
      </div>
    </div>
  </li>`;
}

function inboxHTML() {
  const arr = inbox;
  const unread = (arr || []).filter((x) => !x.read).length;
  const head = `<div class="m-bar m-bar-sp"><p class="m-sub">${unread ? `${unread} غير مقروءة` : 'كل التنبيهات مقروءة'}</p>${unread ? `<button type="button" class="btn ghost sm" data-readall>${icon('check')} قراءة الكل</button>` : ''}</div>`;
  if (!arr) return `${head}<div class="m-empty"><span class="spinner"></span><p>جارٍ التحميل…</p></div>`;
  if (!arr.length) return `${head}<div class="m-empty">${icon('bell')}<p>لا تنبيهات بعد. سيصلك هنا كل جديد على مهامك.</p></div>`;
  const t0 = today();
  const y = addDays(t0, -1);
  const dayOf = (x) => { const d = isoOf(new Date(x.at)); return d === t0 ? 'اليوم' : d === y ? 'أمس' : fmtDate(d, true); };
  const groups = [];
  for (const x of arr) {
    const g = dayOf(x);
    if (groups[groups.length - 1]?.[0] !== g) groups.push([g, []]);
    groups[groups.length - 1][1].push(x);
  }
  return head + groups.map(([g, xs]) => `<h3 class="m-grp">${esc(g)}</h3><ul class="m-inbox">${xs.map((x) => {
    const [ico, label] = KINDS[x.kind] || ['bell', ''];
    return `<li class="n-item k-${esc(x.kind)}${x.read ? '' : ' unread'}" data-n="${x.id}" tabindex="0" role="button"><span class="n-ico">${icon(ico)}</span><div><p>${esc(x.text)}</p><small>${esc(label)}${x.task ? ` · ${esc(x.task)}` : ''} · ${esc(timeAgo(x.at))}</small></div></li>`;
  }).join('')}</ul>`).join('');
}

const iosSteps = () => `<ol class="m-steps"><li>اضغط زر المشاركة ${icon('share')} في شريط سفاري</li><li>اختر «إضافة إلى الشاشة الرئيسية»</li><li>افتح «المئوية» من الأيقونة الجديدة وسجّل الدخول</li></ol>`;
function pushHTML() {
  if (!M.pushOn) return '<p class="muted">إشعارات الجوال لم تُفعَّل في الخادم بعد. التنبيهات تصلك هنا داخل التطبيق.</p>';
  if (pushState === 'on') return `<p class="m-state ok"><i></i>مفعّلة على هذا الجهاز</p><div class="row"><button type="button" class="btn ghost sm" data-push-test>${icon('bell')} إشعار تجريبي</button><button type="button" class="btn ghost sm" data-push-off>إيقاف</button></div>`;
  if (pushState === 'off') return `<p>يصلك تنبيه فوري حتى والتطبيق مغلق.</p><button type="button" class="btn primary sm" data-push-on>${icon('bell')} تفعيل الإشعارات</button>`;
  if (pushState === 'denied') return '<p class="m-state bad"><i></i>الإشعارات محظورة لهذا الموقع. فعّلها من إعدادات المتصفح ثم عد إلى هنا.</p>';
  if (pushState === 'install') return '<p>على الآيفون: ثبّت التطبيق على الشاشة الرئيسية أولاً، ثم افتحه من الأيقونة وفعّل الإشعارات.</p>';
  return '<p class="muted">هذا المتصفح لا يدعم إشعارات الجوال.</p>';
}
/* «اقتراحاتي» (members) or the team's suggestions with a reply (supervisors) */
function sugItem(x) {
  const st = SUG_ST[x.status] || 'new';
  const who = sup() ? (x.anon && !x.by ? 'بدون اسم' : x.by || 'بدون اسم') : '';
  return `<li class="sg-item st-${st}${x._pending ? ' pend' : ''}">
    <div class="sg-top">${x.kind ? `<span class="sg-kind">${esc(x.kind)}</span>` : ''}<span class="sg-st">${x._pending ? `${icon('upload')}بانتظار الإرسال` : esc(x.status || 'جديد')}</span>${x.anon ? `<span class="sg-anon">${icon('lock')}بدون اسم</span>` : ''}</div>
    <p>${esc(x.text)}</p>
    <small>${who ? `${esc(who)} · ` : ''}${esc(timeAgo(x.at))}${x.task ? ` · ${icon('link')}${esc(x.task)}` : ''}</small>
    ${x.reply ? `<div class="sg-reply"><b>${icon('chat')} ردّ ${esc(x.replyBy || 'المشرف')}</b><p>${esc(x.reply)}</p>${x.replyAt ? `<small>${esc(timeAgo(x.replyAt))}</small>` : ''}</div>` : ''}
    ${sup() && !x._pending && x.id ? `<button type="button" class="btn ghost sm" data-sug-reply="${esc(String(x.id))}">${icon('chat')} ${x.reply ? 'تعديل الرد' : 'رد / تغيير الحالة'}</button>` : ''}
  </li>`;
}
function sugsHTML() {
  if (client()) return '';
  const queued = pend.filter((x) => x.kind === 'suggest').map((x) => ({ ...x.body, at: new Date(x.at).toISOString(), status: 'جديد', _pending: true, mine: true }));
  const all = [...queued, ...(sugs || [])];
  const addBtn = `<button type="button" class="btn ghost sm" data-go="#/new/suggest">${icon('plus')} اقتراح</button>`;
  if (!sup()) {
    const arr = all.filter((x) => x.mine !== false);
    return `<section class="m-card m-sugs" id="m-sugs">
      <h2>${icon('bulb')} اقتراحاتي ${addBtn}</h2>
      ${!sugs && !queued.length ? '<p class="muted"><span class="spinner"></span></p>'
        : arr.length ? `<ul class="sg-list">${arr.slice(0, 20).map(sugItem).join('')}</ul>`
        : '<p class="muted">لم ترسل اقتراحات بعد. كل فكرة صغيرة قد تصنع فرقاً، والمشرف يرد على كل اقتراح.</p>'}
    </section>`;
  }
  const fresh = all.filter((x) => x.status === 'جديد');
  const arr = ui.sugAll ? all : fresh;
  return `<section class="m-card m-sugs" id="m-sugs">
    <h2>${icon('bulb')} اقتراحات الفريق ${fresh.length ? `<small class="sg-new">${fresh.length} جديد</small>` : ''} ${addBtn}</h2>
    <div class="m-seg wide" role="group" aria-label="عرض الاقتراحات"><button type="button" data-sug-all="0" class="${ui.sugAll ? '' : 'on'}">الجديدة</button><button type="button" data-sug-all="1" class="${ui.sugAll ? 'on' : ''}">الكل (${all.length})</button></div>
    ${!sugs && !queued.length ? '<p class="muted"><span class="spinner"></span></p>'
      : arr.length ? `<ul class="sg-list">${arr.slice(0, 40).map(sugItem).join('')}</ul>`
      : `<p class="muted">${ui.sugAll ? 'لا اقتراحات بعد.' : 'لا اقتراحات جديدة. كلها رُدّ عليها 👏'}</p>`}
  </section>`;
}
async function replySug(id) {
  const x = (sugs || []).find((y) => String(y.id) === String(id));
  if (!x) return;
  const r = await modal({
    title: 'الرد على الاقتراح',
    body: `<p class="muted" style="white-space:pre-line">${esc(short(x.text, 300))}</p>
      <label class="field"><span>الحالة</span><select name="st">${Object.keys(SUG_ST).map((s) => `<option${s === x.status ? ' selected' : ''}>${esc(s)}</option>`).join('')}</select></label>
      <label class="field"><span>ردّك (يصل لصاحب الاقتراح)</span><textarea name="reply" rows="4" maxlength="2000">${esc(x.reply || '')}</textarea></label>`,
    actions: [{ label: 'حفظ', primary: true, value: (f) => ({ status: f.st.value, reply: f.reply.value.trim() }) }, { label: 'إلغاء', value: null }],
  });
  if (!r) return;
  try {
    const out = await call('replySuggestion', { id: x.id, status: r.status, reply: r.reply });
    if (out.item) Object.assign(x, out.item);
    store.write(K('sugs'), sugs);
    M.suggestNew = sugs.filter((y) => y.status === 'جديد').length;
    toast('حُفظ الرد ووصل تنبيه لصاحب الاقتراح', 'ok');
    paintSoft();
  } catch (e) {
    toast(OFFLINE.includes(e.code) ? 'الرد يحتاج اتصالاً بالإنترنت' : e.message, 'err');
  }
}

/* «روابط مهمة»: pinned first, then by category */
function resHTML() {
  const head = `<h2>${icon('book')} روابط مهمة</h2>`;
  if (!res) return `<section class="m-card m-res" id="m-res">${head}<p class="muted"><span class="spinner"></span></p></section>`;
  if (!res.length) return `<section class="m-card m-res" id="m-res">${head}<p class="muted">لا روابط بعد. يضيفها المشرفون من الموقع.</p></section>`;
  const item = (x) => {
    const url = /^https?:\/\//i.test(x.url || '') ? x.url : '';
    const inner = `${icon(x.pinned ? 'tack' : url ? 'link' : 'note')}<span><b>${esc(x.title)}</b>${x.body ? `<small>${esc(short(x.body, 110))}</small>` : ''}</span>${url ? icon('external') : ''}`;
    return `<li class="${x.pinned ? 'pin' : ''}">${url ? `<a href="${esc(url)}" target="_blank" rel="noopener">${inner}</a>` : `<div>${inner}</div>`}</li>`;
  };
  const pinned = res.filter((x) => x.pinned);
  const cats = [];
  res.filter((x) => !x.pinned).forEach((x) => {
    const c = x.category || 'أخرى';
    let g = cats.find((y) => y[0] === c);
    if (!g) cats.push(g = [c, []]);
    g[1].push(x);
  });
  return `<section class="m-card m-res" id="m-res">${head}
    ${pinned.length ? `<ul class="rs-list">${pinned.map(item).join('')}</ul>` : ''}
    ${cats.map(([c, xs]) => `<h3 class="rs-cat">${esc(c)}<small>${xs.length}</small></h3><ul class="rs-list">${xs.map(item).join('')}</ul>`).join('')}
    ${!net ? `<p class="m-sub">${icon('offline')} آخر نسخة محفوظة على جوالك</p>` : ''}
  </section>`;
}

function meHTML() {
  const u = S.me;
  const n = pend.length;
  const th = document.documentElement.dataset.theme || 'auto';
  return `<section class="m-prof">${client() ? avatar(u.name, 'lg') : `<button type="button" class="m-prof-av" data-my-face aria-label="غيّر صورتك">${avatar(u.name, 'lg')}<i>${icon('upload')}</i></button>`}<div><h1>${esc(u.name)}</h1><p>${esc(u.title || titleOf(u.name) || 'عضو الفريق')}${sup() ? ' · مشرف' : client() ? ' · اطلاع' : ''}</p></div></section>
  ${sugsHTML()}
  ${resHTML()}
  <section class="m-card">
    <h2>${icon('sync')} المزامنة</h2>
    <p class="m-state ${net ? 'ok' : 'bad'}"><i></i>${net ? (live?.up ? 'متصل · تحديث لحظي' : 'متصل') : 'بدون اتصال: تعمل من النسخة المحفوظة على جوالك'}</p>
    <p class="muted">آخر مزامنة: ${M.savedAt ? esc(timeAgo(new Date(M.savedAt).toISOString())) : '—'}${n ? ` · بانتظار الإرسال: <b>${n}</b>` : ''}</p>
    <button type="button" class="btn ghost sm" data-sync>${icon('sync')} زامن الآن</button>
  </section>
  <section class="m-card"><h2>${icon('bell')} الإشعارات</h2>${pushHTML()}</section>
  <section class="m-card">
    <h2>${icon('download')} التطبيق</h2>
    ${isStandalone() ? '<p class="m-state ok"><i></i>مثبّت على جوالك ويعمل دون اتصال.</p>'
      : installEvt ? `<p>ثبّته ليفتح من الشاشة الرئيسية مثل أي تطبيق.</p><button type="button" class="btn primary sm" data-install>${icon('download')} تثبيت التطبيق</button>`
      : isIOS() ? iosSteps() : '<p class="muted">من قائمة المتصفح اختر «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية».</p>'}
    <button type="button" class="btn ghost sm" data-share-app>${icon('share')} أرسل رابط التطبيق لزميل</button>
  </section>
  <section class="m-card">
    <h2>${icon('sliders')} المظهر والتنبيه</h2>
    <div class="m-seg wide" role="group" aria-label="المظهر">${[['auto', 'تلقائي'], ['light', 'فاتح'], ['dark', 'داكن']].map(([k, l]) => `<button type="button" data-set-theme="${k}" class="${th === k ? 'on' : ''}">${l}</button>`).join('')}</div>
    <label class="set-tog"><input type="checkbox" data-pref="sound" ${prefs.get('sound') ? 'checked' : ''}><span>صوت التنبيه<small>نغمة قصيرة عند وصول تنبيه والتطبيق مفتوح</small></span></label>
    <label class="set-tog"><input type="checkbox" data-pref="motion" ${prefs.get('motion') ? 'checked' : ''}><span>الحركة والاحتفال<small>الانتقالات، وتأثير ذهبي عند إنجاز مهمة</small></span></label>
  </section>
  <section class="m-card m-links">
    <button type="button" data-tour>${icon('help')}<span>جولة تعريفية: شرح كل الميزات</span></button>
    ${startHidden(me()) ? `<button type="button" data-start-show>${icon('target')}<span>ابدأ هنا: خطوات تجهيز حسابك</span></button>` : ''}
    <button type="button" data-pw>${icon('key')}<span>تغيير كلمة المرور</span></button>
    <a href="./" target="_blank" rel="noopener">${icon('screen')}<span>فتح الموقع الكامل</span></a>
    <button type="button" class="bad" data-logout>${icon('logout')}<span>تسجيل الخروج</span></button>
  </section>
  <p class="m-ver">غرفة عمليات المئوية · أمانة محافظة جدة × آي فوكس</p>`;
}

const SCREENS = { today: todayHTML, tasks: tasksHTML, notes: notesHTML, inbox: inboxHTML, me: meHTML };
const TITLES = { today: 'اليوم', tasks: 'مهامي', notes: 'ملاحظاتي', inbox: 'التنبيهات', me: 'حسابي' };

/* ------------------------------------------------------------------ painting */
function topHTML() {
  const title = ui.tab === 'tasks' && sup() && ui.scope === 'all' ? 'مهام الفريق' : TITLES[ui.tab];
  return `<a class="m-brand" href="#/today" aria-label="اليوم">${LOGO}<b>${title}</b></a>
    <span id="m-net" class="m-net" role="status" aria-live="polite"></span>
    <a class="m-me${ui.tab === 'me' ? ' on' : ''}" href="#/me" aria-label="حسابي">${avatar(me())}</a>`;
}
function tabsHTML() {
  const T = [['today', 'today', 'اليوم'], ['tasks', 'list', 'المهام'], null, ['notes', 'note', 'ملاحظاتي'], ['inbox', 'bell', 'التنبيهات']];
  return T.map((x) => (x
    ? `<a class="m-tab" href="#/${x[0]}"${ui.tab === x[0] ? ' aria-current="page"' : ''}>${icon(x[1])}<span>${x[2]}</span>${x[0] === 'inbox' && M.unread ? `<b class="m-badge">${M.unread > 99 ? '99+' : M.unread}</b>` : ''}</a>`
    : `<button type="button" class="m-fab${pend.length ? ' pend' : ''}" data-go="#/new/${client() ? 'note' : 'task'}" aria-label="إضافة سريعة">${icon('plus')}</button>`)).join('');
}
function paintNet() {
  const el = $('#m-net');
  if (!el) return;
  const n = pend.length;
  const st = !net ? 'off' : n ? 'pend' : 'on';
  el.dataset.state = st;
  el.innerHTML = st === 'off' ? `${icon('offline')}<span>بدون اتصال${n ? ` · ${n}` : ''}</span>`
    : st === 'pend' ? `${icon('sync')}<span>يرسل ${n}…</span>`
    : `<i></i><span>${live?.up ? 'مباشر' : 'متصل'}</span>`;
  el.title = M.savedAt ? `آخر مزامنة ${timeAgo(new Date(M.savedAt).toISOString())}` : '';
  $('.m-fab')?.classList.toggle('pend', n > 0);
}
function paint(full = false) {
  if (!S.token || !S.me) return;
  $('#m-splash')?.remove();
  document.body.classList.add('m-in');
  $('#m-top').innerHTML = topHTML();
  $('#m-tabs').innerHTML = tabsHTML();
  paintNet();
  paintNews();
  document.title = `${M.unread ? `(${M.unread}) ` : ''}المئوية · ${TITLES[ui.tab]}`;
  const v = $('#m-view');
  if (full || painted !== ui.tab) {
    v.innerHTML = SCREENS[ui.tab]();
    v.dataset.tab = ui.tab;
    painted = ui.tab;
    v.classList.remove('enter');
    void v.offsetWidth;
    v.classList.add('enter');
    window.scrollTo(0, 0);
  } else if (ui.tab === 'tasks') {
    $('[data-chips]', v).innerHTML = chipsHTML();
    $('[data-tlist]', v).innerHTML = tasksListHTML();
  } else if (ui.tab === 'notes') {
    $('[data-nchips]', v).innerHTML = noteChipsHTML();
    $('[data-nlist]', v).innerHTML = notesListHTML();
  } else {
    const y = window.scrollY;
    v.classList.remove('enter');
    v.innerHTML = SCREENS[ui.tab]();
    window.scrollTo(0, y);
  }
  if (sheet.kind === 'task') paintSheet();
}
const paintSoft = () => paint(false);

/* ------------------------------------------------------------------ routing */
function go(h) {
  if (location.hash === h) { route(); return; }
  if (SHEET_RE.test(h)) {
    if (sheet.kind) { location.replace(h); return; } // one sheet at a time in the history
    sheet.fromApp = true;
  }
  location.hash = h;
}
function route() {
  if (!S.token || !S.me) { showLogin(); return; }
  const h = location.hash.replace(/^#\/?/, '');
  const [path, qs = ''] = h.split('?');
  const [a, b] = path.split('/');
  const q = new URLSearchParams(qs);
  if (!painted) paint(true);
  if (a === 't' && b) { openTaskSheet(decodeURIComponent(b)); return; }
  if (a === 'new') { openAddSheet(['note', 'suggest'].includes(b) ? b : 'task', { text: q.get('text') || '', task: q.get('task') || '', mic: q.get('mic') === '1' }); return; }
  if (a === 'note' && b) { openNoteSheet(decodeURIComponent(b)); return; }
  sheet.fromApp = false;
  closeSheet(false);
  const t = SCREENS[ALIAS[a] || a] ? ALIAS[a] || a : 'today';
  const changed = t !== ui.tab || painted !== t;
  ui.tab = t;
  if (changed && !reduced.matches) safeTransition(() => paint(true));
  else paint(changed);
  if (t === 'notes') refreshNotes();
  if (t === 'inbox') loadInbox();
  if (t === 'me') {
    Promise.all([client() ? null : loadSugs(), loadRes()]).then(() => {
      const to = a === 'suggest' ? '#m-sugs' : a === 'library' ? '#m-res' : '';
      if (to && ui.tab === 'me') $(to)?.scrollIntoView({ block: 'start', behavior: reduced.matches ? 'auto' : 'smooth' });
    });
  }
}

/* ------------------------------------------------------------------ sheets */
function showSheet(html, kind, id = '') {
  const boxEl = $('#m-sheet');
  stopMic();
  $('.m-sheet-in', boxEl).innerHTML = html;
  sheet.kind = kind;
  sheet.id = id;
  if (boxEl.hidden || !boxEl.classList.contains('open')) {
    boxEl.hidden = false;
    requestAnimationFrame(() => boxEl.classList.add('open'));
    document.documentElement.classList.add('m-locked');
  }
  $('.m-panel', boxEl).scrollTop = 0;
}
function closeSheet(viaUI = true) {
  const boxEl = $('#m-sheet');
  if (boxEl.hidden) { sheet.kind = ''; return; }
  stopMic();
  sheet.kind = '';
  sheet.id = '';
  boxEl.classList.remove('open');
  document.documentElement.classList.remove('m-locked');
  setTimeout(() => { if (!sheet.kind) { boxEl.hidden = true; $('.m-sheet-in', boxEl).innerHTML = ''; } }, 300);
  if (viaUI && SHEET_RE.test(location.hash)) {
    if (sheet.fromApp) { sheet.fromApp = false; history.back(); } else location.replace(`#/${ui.tab}`);
  }
}

function openTaskSheet(id) {
  const fresh = sheet.kind !== 'task' || sheet.id !== id;
  if (fresh) {
    sheet.miss = false;
    showSheet('<div class="ms"><div data-ms-main></div><section class="ms-chat" data-ms-chat hidden></section></div>', 'task', id);
    chatBox();
  }
  paintSheet();
  const t = findTask(id);
  if (fresh && t && !t._new) {
    loadThread(id);
    if (M.unread) {
      call('readNotifications', { task: id }).then((r) => {
        M.unread = r.unread ?? M.unread;
        (inbox || []).forEach((x) => { if (x.task === id) x.read = true; });
        setBadge(M.unread);
        $('#m-tabs').innerHTML = tabsHTML();
      }).catch(() => {});
    }
  }
  if (!t) {
    pull(true).then((ok) => {
      if (sheet.kind !== 'task' || sheet.id !== id) return;
      sheet.miss = ok || net; // fresh data and still not there: not one of my tasks
      paintSheet();
    });
  }
}
function chatBox() {
  const el = $('#m-sheet [data-ms-chat]');
  if (!el) return;
  el.innerHTML = `<h3>${icon('chat')} محادثة المهمة</h3>
    <ol class="ms-msgs" data-msgs></ol>
    <div data-chat-in>
      <div class="quick">${QUICK.map((q) => `<button type="button" class="qchip" data-qr="${esc(q)}">${esc(q)}</button>`).join('')}</div>
      <form class="ms-send" data-send><textarea name="text" rows="1" placeholder="اكتب رسالة لفريق المهمة…" maxlength="1500" enterkeyhint="send" aria-label="رسالة"></textarea><button class="btn primary" aria-label="إرسال">${icon('send')}</button></form>
    </div>
    <p class="m-sub" data-chat-ro hidden>المحادثة لأصحاب المهمة والمشرفين.</p>`;
}
function msgsHTML(id) {
  const arr = threads[id] || [];
  const mineP = pend.filter((x) => x.kind === 'msg' && x.body.id === id).map((x) => ({ by: me(), text: x.body.text, at: new Date(x.at).toISOString(), p: true }));
  const all = [...arr, ...mineP];
  if (!all.length) return '<li class="ms-empty">لا رسائل بعد. اكتب أول رسالة لفريق المهمة.</li>';
  return all.map((m) => `<li class="${m.by === me() ? 'mine' : ''}${m.p ? ' pend' : ''}">${m.by === me() ? '' : `<b>${esc(m.by)}</b>`}<p>${linkify(m.text)}</p><small>${m.p ? `${icon('clock')} بانتظار الإرسال` : esc(timeAgo(m.at))}</small></li>`).join('');
}
function paintMsgs(toEnd = false) {
  const el = $('#m-sheet [data-msgs]');
  if (!el || sheet.kind !== 'task') return;
  const atEnd = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
  el.innerHTML = msgsHTML(sheet.id);
  if (toEnd || atEnd) el.scrollTop = el.scrollHeight;
}
function paintSheet() {
  if (sheet.kind !== 'task') return;
  const main = $('#m-sheet [data-ms-main]');
  if (!main) return;
  const t = findTask(sheet.id);
  // keep whatever the person is typing (link, new checklist step) across a repaint
  const a = document.activeElement;
  const keep = a && main.contains(a) && a.name ? { name: a.name, value: a.value, s: a.selectionStart, e: a.selectionEnd } : null;
  main.innerHTML = t ? taskMainHTML(t) : `<header class="ms-head"><span class="tid">${esc(sheet.id)}</span><button type="button" class="icon-btn ms-x" data-close aria-label="إغلاق">${icon('x')}</button></header><div class="m-empty">${net && sheet.miss ? `${icon('lock')}<p>هذه المهمة ليست ضمن مهامك، أو لم تعد موجودة. تظهر لك هنا مهامك والمهام المشترك فيها فقط.</p>`
    : net ? '<span class="spinner"></span><p>جارٍ تحميل المهمة…</p>' : `${icon('offline')}<p>هذه المهمة غير محفوظة على جوالك بعد. افتحها عند الاتصال.</p>`}</div>`;
  if (keep) {
    const el = main.querySelector(`[name="${keep.name}"]`);
    if (el) { el.value = keep.value; el.focus(); try { el.setSelectionRange(keep.s, keep.e); } catch { /* not a text field */ } }
  }
  const chat = $('#m-sheet [data-ms-chat]');
  if (chat) {
    chat.hidden = !t || t._new;
    const can = canChat(t);
    $('[data-chat-in]', chat).hidden = !can;
    $('[data-chat-ro]', chat).hidden = can;
  }
  paintMsgs();
}
function taskMainHTML(t) {
  const can = canEdit(t);
  const ph = phaseMeta(t.phase);
  const co = withList(t);
  const ck = Array.isArray(t.checklist) ? t.checklist : [];
  const ckDone = ck.filter((x) => x.d).length;
  const pj = t.project ? M.projects.find((p) => p.id === t.project) : null;
  return `
  <header class="ms-head">
    <span class="tid">${t._new ? 'جديدة' : esc(t.id)}</span>
    <span class="phase-chip" style="--c:${ph.color}">${esc(ph.short)}</span>
    ${t.project ? `<span class="ms-proj" style="--c:${hexColor(pj?.color) || 'var(--act)'}">${icon('folder')}${esc(short(pj?.name || t.project, 24))}</span>` : ''}
    ${t._pending ? `<span class="ms-pend">${icon('upload')} بانتظار الإرسال</span>` : ''}
    <button type="button" class="icon-btn ms-x" data-close aria-label="إغلاق">${icon('x')}</button>
  </header>
  ${t.parent ? crumbHTML(t) : ''}
  <h2 class="ms-title">${esc(t.title)}</h2>
  <div class="ms-meta">
    <span class="${isLate(t) ? 'bad' : ''}">${icon('clock')}${esc(relDue(t))}${t.due ? ` · ${esc(fmtDate(t.due, true))}` : ''}</span>
    ${isCritical(t) ? `<span class="bad">${icon('flag')}حرجة</span>` : ''}
    <span>${t.assignee ? `${avatar(t.assignee, 'xs')}${esc(t.assignee)}${co.length ? ` +${co.length}` : ''}` : '⏳ بانتظار التوزيع'}</span>
  </div>
  ${t._new ? `<p class="note">${icon('offline')}<span>حُفظت على جوالك وستُرسل تلقائياً عند الاتصال، وبعدها تقدر تعدّلها وتراسل عليها.</span></p>` : ''}
  ${t.supNote ? `<div class="ro-box"><b>${icon('pin')} ملاحظة المشرف</b><p>${linkify(t.supNote)}</p></div>` : ''}
  ${t.flag && !isDone(t) ? `<div class="flag-box">${icon('hand')}<div><b>طلب مساعدة</b><p>${esc(t.flag)}</p></div>${can ? '<button type="button" class="btn ghost sm" data-unflag>تم الحل</button>' : ''}</div>` : ''}
  ${sup() && t.status === 'مراجعة واعتماد' && !t._new ? `<div class="review-bar"><span>${icon('eye')} بانتظار اعتمادك${t.link ? ` · <a href="${esc(t.link)}" target="_blank" rel="noopener">${icon('external')}التسليم</a>` : ''}</span><div><button type="button" class="btn primary sm" data-approve>اعتماد</button><button type="button" class="btn ghost sm" data-rework>طلب تعديل</button></div></div>` : ''}
  ${dayHTML(t, can)}
  <div class="ms-st" role="group" aria-label="حالة المهمة"${isRepeat(t) && !isDone(t) ? ' hidden' : ''}>
    ${STATUS.map((s) => `<button type="button" class="s-${s.k}${s.name === t.status ? ' on' : ''}" data-st="${esc(s.name)}" aria-pressed="${s.name === t.status}"${can ? '' : ' disabled'}><i></i>${esc(s.short)}</button>`).join('')}
  </div>
  ${ck.length || can ? `<section class="ms-ck">
    <h3>${icon('checklist')} خطوات العمل${ck.length ? ` <small>${ckDone}/${ck.length}</small><span class="ck-bar"><i style="width:${Math.round((ckDone / ck.length) * 100)}%"></i></span>` : ''}</h3>
    ${ck.length ? `<ul>${ck.map((x, i) => `<li class="${x.d ? 'done' : ''}"><label><input type="checkbox" data-ck="${i}" ${x.d ? 'checked' : ''}${can ? '' : ' disabled'}><span>${esc(x.t)}</span></label></li>`).join('')}</ul>` : ''}
    ${can ? `<form class="ms-ckadd" data-ckadd><input name="step" placeholder="أضف خطوة…" maxlength="200" enterkeyhint="done" aria-label="خطوة جديدة"><button class="icon-btn sm" aria-label="إضافة الخطوة">${icon('plus')}</button></form>` : ''}
  </section>` : ''}
  ${subsHTML(t)}
  ${t.link || can ? `<section class="ms-link">
    <h3>${icon('link')} رابط التسليم</h3>
    ${can ? `<form class="link-row" data-link><input type="url" name="link" value="${esc(t.link || '')}" placeholder="https://drive.google.com/…" inputmode="url" dir="ltr" aria-label="رابط التسليم"><button class="btn ghost sm">حفظ</button>${t.link ? `<a class="icon-btn sm" href="${esc(t.link)}" target="_blank" rel="noopener" aria-label="فتح الرابط">${icon('external')}</a>` : ''}</form>`
      : `<a class="chip-link" href="${esc(t.link)}" target="_blank" rel="noopener">${esc(short(t.link, 44))}</a>`}
  </section>` : ''}
  ${t.notes ? `<section class="ms-notes"><h3>${icon('feather')} تفاصيل</h3><p>${linkify(t.notes)}</p></section>` : ''}
  ${t.needs ? `<section class="ms-notes"><h3>${icon('bulb')} يحتاج إلى</h3><p>${linkify(t.needs)}</p></section>` : ''}
  <div class="ms-tools">
    ${t._new ? '' : `<button type="button" data-share>${icon('share')}<span>مشاركة</span></button>`}
    ${t._new ? '' : `<button type="button" data-tnote>${icon('note')}<span>ملاحظة خاصة</span></button>`}
    ${can && !isDone(t) ? `<button type="button" data-focus>${icon('timer')}<span>جلسة تركيز</span></button>` : ''}
    ${can && !t.flag && !isDone(t) ? `<button type="button" data-flag>${icon('hand')}<span>أحتاج مساعدة</span></button>` : ''}
    ${t._new ? '' : `<a href="./#/t/${encodeURIComponent(t.id)}" target="_blank" rel="noopener">${icon('screen')}<span>في الموقع</span></a>`}
  </div>`;
}

/* a recurring task in the sheet: today's buttons and the last days (tap a day to correct it) */
const DSHORT = ['أحد', 'إثنين', 'ثلاثاء', 'أربعاء', 'خميس', 'جمعة', 'سبت'];
function dayHTML(t, can) {
  if (!isRepeat(t) || t._new) return '';
  const on = repeatsOn(t);
  const st = dayState(t);
  const nx = nextRepeat(t);
  const hist = repeatHistory(t, 7).reverse();
  return `<section class="ms-day st-${st || 'due'}${on ? '' : ' off'}">
    <h3>${icon('repeat')} متكررة · ${esc(repeatLabel(t.repeat))}</h3>
    <p>${on ? `اليوم: <b>${st === 'done' ? 'أُنجزت ✓' : st === 'skip' ? 'مستبعدة' : 'مطلوبة'}</b>` : `ليست مطلوبة اليوم${nx ? ` · تعود ${WEEKDAYS[parseISO(nx).getDay()]}` : ''}`}</p>
    ${can && on ? `<div class="ms-day-act">
      ${st === 'done' ? `<button type="button" class="btn ghost" data-mday="">${icon('undo')}لم أنجزها بعد</button>` : `<button type="button" class="btn primary" data-mday="done">${icon('check')}أنجزتها اليوم</button>`}
      ${st === 'skip' ? `<button type="button" class="btn ghost" data-mday="">${icon('undo')}رجّعها مطلوبة</button>` : `<button type="button" class="btn ghost" data-mday="skip">${icon('x')}مستبعدة اليوم</button>`}
    </div>` : ''}
    ${hist.length > 1 ? `<ol class="day-dots">${hist.map((h) => { const d = parseISO(h.day); return `<li><button type="button" class="dd dd-${h.s || 'none'}${h.today ? ' today' : ''}" ${can ? `data-mdd="${h.day}"` : 'disabled'} aria-label="${esc(`${WEEKDAYS[d.getDay()]} ${d.getDate()}`)}"><i></i><small>${h.today ? 'اليوم' : DSHORT[d.getDay()]}</small></button></li>`; }).join('')}</ol>` : ''}
  </section>`;
}

/* parent breadcrumb: tappable only when the parent is one of my tasks (members only receive their own) */
function crumbHTML(t) {
  const p = findTask(t.parent);
  const gp = p?.parent ? findTask(p.parent) : null;
  const bit = (id, title, ok) => (ok ? `<button type="button" data-sub="${esc(id)}">${esc(short(title, 34))}</button>` : `<span>${esc(short(title, 34))}</span>`);
  return `<nav class="ms-crumb" aria-label="المهمة الأم">${icon('corner')}
    ${p?.parent ? `${bit(p.parent, gp?.title || p.parentTitle || p.parent, !!gp)}<i aria-hidden="true">‹</i>` : ''}
    ${bit(t.parent, p?.title || t.parentTitle || t.parent, !!p)}</nav>`;
}
/** nesting level of a task: 1 = top, max 3 */
function levelOf(t) {
  if (!t.parent) return 1;
  const p = findTask(t.parent);
  return p?.parent ? 3 : 2;
}
/* «المهام الفرعية»: from t.subs (+ ones still waiting in the outbox), add form for owners */
function subsHTML(t) {
  const subs = Array.isArray(t.subs) ? t.subs : [];
  const queued = t._new ? [] : view().filter((x) => x._new && x.parent === t.id);
  const all = [...subs, ...queued];
  const canAdd = !t._new && !client() && (sup() || mine(t)) && levelOf(t) < 3;
  if (!all.length && !canAdd) return '';
  const done = all.filter(isDone).length;
  const pct = all.length ? Math.round((done / all.length) * 100) : 0;
  const li = (x) => {
    const ok = !!findTask(x.id);
    const body = `<span class="mt-st" aria-hidden="true"></span><span class="sb-t"><b>${esc(x.title)}</b><small>${x._new ? `${icon('upload')}بانتظار الإرسال` : esc(x.status)}${x.assignee && x.assignee !== me() ? ` · ${esc(first(x.assignee))}` : ''}${x.due ? ` · ${esc(relDue({ ...x, status: x.status || 'لم تبدأ' }))}` : ''}</small></span>`;
    return `<li class="s-${statusKey(x.status)}${x._new ? ' pend' : ''}">${ok ? `<button type="button" data-sub="${esc(x.id)}">${body}${icon('arrow')}</button>` : `<div>${body}</div>`}</li>`;
  };
  return `<section class="ms-ck ms-subs">
    <h3>${icon('tree')} المهام الفرعية${all.length ? ` <small>${done}/${all.length}</small><span class="ck-bar"><i style="width:${pct}%"></i></span>` : ''}</h3>
    ${all.length ? `<ul class="sb-list">${all.map(li).join('')}</ul>` : ''}
    ${canAdd ? `<form class="ms-ckadd ms-subadd" data-subadd>
      <input name="sub" placeholder="أضف مهمة فرعية…" maxlength="200" enterkeyhint="done" aria-label="مهمة فرعية جديدة">
      <label class="qchip qa-date sb-due" title="الموعد (اختياري)">${icon('calendar')}<input type="date" name="sdue" aria-label="موعد المهمة الفرعية (اختياري)"></label>
      <button class="icon-btn sm" aria-label="إضافة المهمة الفرعية">${icon('plus')}</button>
    </form>` : ''}
  </section>`;
}
async function addSub(t, f) {
  const title = f.sub.value.trim();
  if (!title) { f.sub.focus(); return; }
  const due = f.sdue.value || '';
  const task = { cid: uid('c'), title: title.slice(0, 200), phase: t.phase, parent: t.id, project: t.project || '', due };
  f.sub.value = '';
  f.sdue.value = '';
  await queue('task', 'addTask', { task }, `مهمة فرعية: ${short(title, 30)}`);
  buzz(10);
  if (!net) toast('حُفظت على جوالك وستُرسل عند الاتصال', 'info');
  paintSoft();
}

/* quick add: a task, a private note or a suggestion */
function openAddSheet(kind, pre = {}) {
  const k = client() ? 'note' : kind;
  Object.assign(add, { kind: k, due: '', dueAuto: false, prAuto: false, pr: '2 - مهمة', phase: curPhase(), who: me(), color: '', rem: null, task: pre.task || '', pinned: false, skind: SUG_KINDS[0], anon: false });
  showSheet(`<div class="qa">
    <header class="ms-head">
      <div class="m-seg qa-kind" role="group" aria-label="نوع الإضافة">${client() ? '' : `<button type="button" data-kind="task">${icon('target')} مهمة</button>`}<button type="button" data-kind="note">${icon('lock')} ملاحظة</button>${client() ? '' : `<button type="button" data-kind="suggest">${icon('bulb')} اقتراح</button>`}</div>
      <button type="button" class="icon-btn ms-x" data-close aria-label="إغلاق">${icon('x')}</button>
    </header>
    <p class="qa-cheer" data-cheer hidden>${icon('bulb')}<span>عندك فكرة؟ اكتبها ولا تتردد</span></p>
    <div class="qa-text"><textarea data-text rows="3" maxlength="3000" aria-label="النص">${esc(pre.text || '')}</textarea>${SR ? `<button type="button" class="qa-mic" data-mic aria-label="إملاء صوتي">${icon('mic')}</button>` : ''}</div>
    <p class="qa-hint" data-hint hidden></p>
    <div data-opts></div>
    <button type="button" class="btn primary wide qa-save" data-save>${icon('check')} حفظ</button>
    <p class="qa-off" data-offnote${net ? ' hidden' : ''}>${icon('offline')} بدون اتصال: تُحفظ على جوالك وتُرسل تلقائياً عند عودة الإنترنت.</p>
  </div>`, 'add');
  paintAddOpts();
  onAddText();
  const ta = $('#m-sheet [data-text]');
  ta.focus();
  ta.setSelectionRange(ta.value.length, ta.value.length);
  if (pre.mic) dictate(ta, $('#m-sheet [data-mic]'));
}
function openNoteSheet(id) {
  const n = (notesCache || []).find((x) => x.id === id);
  if (!n) {
    if (!notesCache) refreshNotes().then(() => { if ((notesCache || []).some((x) => x.id === id)) openNoteSheet(id); else closeSheet(); });
    else closeSheet();
    return;
  }
  Object.assign(add, { kind: 'note', color: n.color || '', rem: n.remindAt ? { l: 'custom', iso: n.remindAt } : null, task: n.taskId || '', pinned: !!n.pinned });
  showSheet(`<div class="qa">
    <header class="ms-head"><b class="ms-h">${icon('lock')} ملاحظة خاصة</b><button type="button" class="icon-btn${n.pinned ? ' on' : ''}" data-npin aria-pressed="${!!n.pinned}" aria-label="تثبيت في الأعلى">${icon('tack')}</button><button type="button" class="icon-btn ms-x" data-close aria-label="إغلاق">${icon('x')}</button></header>
    <div class="qa-text"><textarea data-text rows="5" maxlength="4000" aria-label="نص الملاحظة">${esc(n.text)}</textarea>${SR ? `<button type="button" class="qa-mic" data-mic aria-label="إملاء صوتي">${icon('mic')}</button>` : ''}</div>
    <div data-opts></div>
    <div class="row qa-foot"><button type="button" class="btn primary grow" data-nsave>${icon('check')} حفظ</button><button type="button" class="btn danger ghost" data-ndel>${icon('trash')} حذف</button></div>
    <p class="m-sub">آخر تعديل ${esc(timeAgo(n.updatedAt || n.at))}</p>
  </div>`, 'note', id);
  paintAddOpts();
}
function paintAddOpts() {
  const el = $('#m-sheet [data-opts]');
  if (!el) return;
  $$('#m-sheet [data-kind]').forEach((b) => b.classList.toggle('on', b.dataset.kind === add.kind));
  const ta = $('#m-sheet [data-text]');
  if (ta && sheet.kind === 'add') {
    ta.placeholder = add.kind === 'task' ? 'ما المهمة؟ مثال: تصميم بوستر التشويق بكرة'
      : add.kind === 'suggest' ? 'فكرة محتوى، طريقة أسهل للشغل، مشكلة لاحظتها… يقرؤها المشرف ويرد عليك'
      : 'فكرة، تذكير، رقم مهم… لا يراها أحد غيرك';
  }
  const cheer = $('#m-sheet [data-cheer]');
  if (cheer) cheer.hidden = add.kind !== 'suggest';
  el.innerHTML = add.kind === 'task' ? taskOpts() : add.kind === 'suggest' ? suggestOpts() : noteOpts();
}
function taskOpts() {
  const t0 = today();
  const dues = [['', 'بلا موعد'], [t0, 'اليوم'], [addDays(t0, 1), 'غداً'], [addDays(t0, 3), 'بعد 3 أيام'], [addDays(t0, 7), 'بعد أسبوع']];
  const custom = !!add.due && !dues.some(([d]) => d === add.due);
  const phases = M.lists?.phase || ALL_PHASES.map((p) => p.name);
  const prs = M.lists?.priority || ['1 - حرجة', '2 - مهمة', '3 - مقترحة'];
  const team = M.team.filter((x) => x.role !== 'client');
  return `
  <div class="qa-row"><span>${icon('calendar')} الموعد</span><div class="qa-chips">${dues.map(([d, l]) => `<button type="button" class="qchip${add.due === d ? ' on' : ''}" data-due="${d}">${l}</button>`).join('')}<label class="qchip qa-date${custom ? ' on' : ''}">${icon('calendar')}<span>${custom ? esc(fmtDate(add.due, true)) : 'تاريخ…'}</span><input type="date" data-due-pick value="${esc(add.due)}" aria-label="اختر تاريخاً"></label></div></div>
  <div class="qa-row"><span>${icon('flag')} الأولوية</span><div class="qa-chips">${prs.map((p) => `<button type="button" class="qchip pr-${esc(p[0])}${add.pr === p ? ' on' : ''}" data-pr="${esc(p)}">${esc(p.replace(/^\d+\s*-\s*/, ''))}</button>`).join('')}</div></div>
  <div class="qa-row"><span>${icon('gantt')} المرحلة</span><div class="qa-chips">${phases.map((p) => { const m = phaseMeta(p); return `<button type="button" class="qchip qa-ph${add.phase === p ? ' on' : ''}" style="--c:${m.color}" data-ph="${esc(p)}">${esc(m.short)}</button>`; }).join('')}</div></div>
  ${sup() && team.length ? `<div class="qa-row"><span>${icon('user')} المسؤول</span><select class="sel" data-who aria-label="المسؤول">${team.map((x) => `<option value="${esc(x.name)}"${x.name === add.who ? ' selected' : ''}>${esc(x.name)}${x.title ? ` · ${esc(x.title)}` : ''}</option>`).join('')}</select></div>` : ''}`;
}
function suggestOpts() {
  return `
  <div class="qa-row"><span>${icon('bulb')} نوع الاقتراح</span><div class="qa-chips">${SUG_KINDS.map((k) => `<button type="button" class="qchip${add.skind === k ? ' on' : ''}" data-skind="${esc(k)}">${esc(k)}</button>`).join('')}</div></div>
  <label class="set-tog qa-anon"><input type="checkbox" data-anon ${add.anon ? 'checked' : ''}><span>بدون اسم<small>لن يظهر اسمك للمشرفين، وستبقى ترى الرد عليه في «اقتراحاتي»</small></span></label>`;
}
function noteOpts() {
  const mineOpen = view().filter((t) => mine(t) && !isDone(t) && !t._new).sort(byDue);
  const rc = remindChoices();
  return `
  <div class="qa-row"><span>${icon('clock')} ذكّرني</span><div class="qa-chips"><button type="button" class="qchip${!add.rem ? ' on' : ''}" data-rem="">بدون</button>${rc.map(([l, iso]) => `<button type="button" class="qchip${add.rem?.l === l ? ' on' : ''}" data-rem="${esc(iso)}" data-rl="${esc(l)}">${esc(l)}</button>`).join('')}<label class="qchip qa-date${add.rem?.l === 'custom' ? ' on' : ''}">${icon('calendar')}<span>${add.rem?.l === 'custom' ? esc(fmtRemind(add.rem.iso)) : 'وقت…'}</span><input type="datetime-local" data-rem-pick aria-label="اختر وقت التذكير"></label></div></div>
  <div class="qa-row"><span>${icon('sparkle')} اللون</span><div class="swatches sm">${NOTE_COLORS.map(([c, l]) => `<button type="button" class="sw sw-${c || 'none'}${add.color === c ? ' on' : ''}" data-color="${c}" aria-label="${l}" title="${l}"></button>`).join('')}</div></div>
  <div class="qa-row"><span>${icon('link')} مرتبطة بمهمة</span><select class="sel" data-ntask aria-label="مهمة مرتبطة"><option value="">بدون</option>${mineOpen.map((t) => `<option value="${esc(t.id)}"${add.task === t.id ? ' selected' : ''}>${esc(t.id)} · ${esc(short(t.title, 40))}</option>`).join('')}${add.task && !mineOpen.some((t) => t.id === add.task) ? `<option value="${esc(add.task)}" selected>${esc(add.task)}</option>` : ''}</select></div>`;
}
let smartNow = null;
function onAddText() {
  if (sheet.kind !== 'add' || add.kind !== 'task') { const h = $('#m-sheet [data-hint]'); if (h) h.hidden = true; return; }
  const ta = $('#m-sheet [data-text]');
  smartNow = smart(ta?.value);
  const hint = $('#m-sheet [data-hint]');
  if (!hint) return;
  const bits = [];
  if (smartNow?.due && (add.dueAuto || !add.due)) {
    if (add.due !== smartNow.due) { add.due = smartNow.due; add.dueAuto = true; paintAddOpts(); }
    bits.push(`الموعد ${esc(smartNow.label)}`);
  } else if (!smartNow?.due && add.dueAuto) { add.due = ''; add.dueAuto = false; paintAddOpts(); }
  if (smartNow?.urgent && (add.prAuto || add.pr === '2 - مهمة')) {
    if (add.pr !== '1 - حرجة') { add.pr = '1 - حرجة'; add.prAuto = true; paintAddOpts(); }
    bits.push('أولوية حرجة');
  } else if (!smartNow?.urgent && add.prAuto) { add.pr = '2 - مهمة'; add.prAuto = false; paintAddOpts(); }
  hint.hidden = !bits.length;
  hint.innerHTML = bits.length ? `${icon('sparkle')}<span>فهمت: ${bits.join(' · ')}</span><button type="button" data-unsmart>تجاهل</button>` : '';
}
async function saveAdd(btn) {
  const ta = $('#m-sheet [data-text]');
  const text = ta.value.trim();
  if (!text) { ta.focus(); toast(add.kind === 'task' ? 'اكتب اسم المهمة' : add.kind === 'suggest' ? 'اكتب اقتراحك أولاً' : 'اكتب الملاحظة أولاً', 'err'); return; }
  stopMic();
  btn.classList.add('busy');
  onAddText(); // the latest wording decides the date
  if (add.kind === 'task') {
    // words the app acted on ("بكرة", "عاجل") leave the title; ignored hints keep the text as typed
    const src = (add.dueAuto && smartNow?.clean) || (add.prAuto && smartNow?.core) || text;
    const [head, ...rest] = src.split('\n');
    const task = { cid: uid('c'), title: head.trim() || src, notes: rest.join('\n').trim(), phase: add.phase || curPhase(), due: add.due || '', priority: add.pr, status: 'لم تبدأ', ...(sup() ? { assignee: add.who || me() } : {}) };
    await queue('task', 'addTask', { task }, `مهمة: ${short(task.title, 30)}`);
    closeSheet();
    buzz(12);
    toast(net ? 'تمت الإضافة' : 'حُفظت على جوالك وستُرسل عند الاتصال', net ? 'ok' : 'info');
    paintSoft();
    return;
  }
  if (add.kind === 'suggest') {
    // queued like tasks: the cid makes a replay safe (the server ignores a second copy)
    await queue('suggest', 'suggest', { text: text.slice(0, 2000), kind: add.skind || SUG_KINDS[0], anon: !!add.anon, cid: uid('s') }, `اقتراح: ${short(text, 30)}`);
    closeSheet();
    buzz(12);
    toast(net ? 'شكراً لك! وصل اقتراحك للمشرفين 💡' : 'حُفظ اقتراحك على جوالك وسيُرسل عند الاتصال', net ? 'ok' : 'info');
    paintSoft();
    return;
  }
  await flush(); // older note edits go first
  const n = await putNote({ text, color: add.color, remindAt: add.rem?.iso || '', taskId: add.task || '' });
  closeSheet();
  buzz(12);
  const queued = (await readPending()).some((x) => x.kind === 'note' && x.body?.note?.id === n?.id);
  toast(queued ? 'حُفظت على جوالك وستُرسل عند الاتصال' : add.rem ? `حُفظت، وسنذكّرك ${fmtRemind(add.rem.iso)}` : 'حُفظت الملاحظة', queued ? 'info' : 'ok');
  refreshNotes();
}
async function saveNoteEdit(btn) {
  const n = (notesCache || []).find((x) => x.id === sheet.id);
  if (!n) { closeSheet(); return; }
  const text = $('#m-sheet [data-text]').value.trim();
  if (!text) { toast('الملاحظة فارغة. احذفها إن لم تعد تحتاجها', 'err'); return; }
  stopMic();
  const minute = (iso) => (iso ? new Date(iso).toISOString().slice(0, 16) : '');
  const patch = {};
  if (text !== n.text) patch.text = text;
  if ((add.color || '') !== (n.color || '')) patch.color = add.color || '';
  if ((add.task || '') !== (n.taskId || '')) patch.taskId = add.task || '';
  if (!!add.pinned !== !!n.pinned) patch.pinned = !!add.pinned;
  if (minute(add.rem?.iso) !== minute(n.remindAt)) patch.remindAt = add.rem?.iso || '';
  btn.classList.add('busy');
  if (Object.keys(patch).length) { await flush(); await putNote({ id: n.id, ...patch }); toast('حُفظت'); }
  closeSheet();
  refreshNotes();
}
async function deleteNote() {
  const n = (notesCache || []).find((x) => x.id === sheet.id);
  if (!n) return;
  const copy = { ...n };
  closeSheet();
  await flush();
  await putNote({ id: n.id, deleted: true });
  refreshNotes();
  toast('حُذفت الملاحظة', 'ok', 6000, { label: 'تراجع', run: async () => { await restoreNote(copy); refreshNotes(); } });
}

/* ------------------------------------------------------------------ sheet events */
function wireSheet() {
  const boxEl = $('#m-sheet');
  boxEl.addEventListener('click', (e) => {
    if (e.target.matches('.qa-date input')) { try { e.target.showPicker(); } catch { /* the native picker opens anyway */ } return; }
    const el = e.target.closest('button, [data-close]');
    if (!el || el.disabled) return;
    if (el.matches('[data-close]')) { closeSheet(); return; }
    if (sheet.kind === 'task') {
      const t = findTask(sheet.id);
      if (!t) return;
      if (el.dataset.sub) { go(`#/t/${encodeURIComponent(el.dataset.sub)}`); return; }
      if (el.dataset.st) setStatus(t, el.dataset.st, el);
      else if (el.matches('[data-mday]')) setDayM(t, el.dataset.mday, el);
      else if (el.matches('[data-mdd]')) setDayM(t, { '': 'done', done: 'skip', skip: '' }[dayState(t, el.dataset.mdd)], el, el.dataset.mdd);
      else if (el.matches('[data-approve]')) review(t, true, el);
      else if (el.matches('[data-rework]')) review(t, false, el);
      else if (el.matches('[data-flag]')) askHelp(t);
      else if (el.matches('[data-unflag]')) change(t, { flag: '' }, `حل التعثّر ${t.id}`).then((ok) => ok && toast('أُزيل طلب المساعدة'));
      else if (el.matches('[data-share]')) shareOut(shareText(t), t.title);
      else if (el.matches('[data-tnote]')) go(`#/new/note?task=${encodeURIComponent(t.id)}`);
      else if (el.matches('[data-focus]')) startFocus(t);
      else if (el.dataset.qr) sendMsg(t, el.dataset.qr);
      return;
    }
    if (el.dataset.kind) { add.kind = el.dataset.kind; paintAddOpts(); onAddText(); $('#m-sheet [data-text]')?.focus(); return; }
    if (el.matches('[data-mic]')) { dictate($('#m-sheet [data-text]'), el); return; }
    if ('due' in el.dataset) { add.due = el.dataset.due; add.dueAuto = false; paintAddOpts(); onAddText(); return; }
    if (el.dataset.pr) { add.pr = el.dataset.pr; add.prAuto = false; paintAddOpts(); return; }
    if (el.dataset.ph) { add.phase = el.dataset.ph; paintAddOpts(); return; }
    if ('rem' in el.dataset) { add.rem = el.dataset.rem ? { l: el.dataset.rl, iso: el.dataset.rem } : null; paintAddOpts(); return; }
    if ('color' in el.dataset) { add.color = el.dataset.color; paintAddOpts(); return; }
    if (el.dataset.skind) { add.skind = el.dataset.skind; paintAddOpts(); return; }
    if (el.matches('[data-unsmart]')) {
      if (add.dueAuto) { add.due = ''; }
      if (add.prAuto) { add.pr = '2 - مهمة'; }
      add.dueAuto = false; add.prAuto = false; smartNow = null;
      const h = $('#m-sheet [data-hint]'); if (h) h.hidden = true;
      paintAddOpts();
      return;
    }
    if (el.matches('[data-npin]')) { add.pinned = !add.pinned; el.classList.toggle('on', add.pinned); el.setAttribute('aria-pressed', String(add.pinned)); return; }
    if (el.matches('[data-save]')) { saveAdd(el); return; }
    if (el.matches('[data-nsave]')) { saveNoteEdit(el); return; }
    if (el.matches('[data-ndel]')) deleteNote();
  });
  boxEl.addEventListener('change', (e) => {
    const el = e.target;
    if (el.matches('[data-ck]') && sheet.kind === 'task') { const t = findTask(sheet.id); if (t) toggleCk(t, Number(el.dataset.ck), el); return; }
    if (el.matches('[data-due-pick]')) { add.due = el.value; add.dueAuto = false; paintAddOpts(); return; }
    if (el.matches('[data-rem-pick]') && el.value) {
      const d = new Date(el.value);
      if (d <= new Date()) { toast('اختر وقتاً قادماً', 'err'); return; }
      add.rem = { l: 'custom', iso: d.toISOString() };
      paintAddOpts();
      return;
    }
    if (el.matches('[data-who]')) add.who = el.value;
    if (el.matches('[data-anon]')) add.anon = el.checked;
    if (el.matches('[data-ntask]')) add.task = el.value;
  });
  boxEl.addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.target;
    const t = findTask(sheet.id);
    if (!t) return;
    if (f.matches('[data-subadd]')) { addSub(t, f); return; }
    if (f.matches('[data-send]')) { const v = f.text.value; f.text.value = ''; f.text.style.height = ''; sendMsg(t, v); return; }
    if (f.matches('[data-ckadd]')) {
      const v = f.step.value.trim();
      if (!v) return;
      const arr = [...(t.checklist || []), { t: v, d: false }];
      if (arr.length > 40) { toast('قائمة الخطوات تتسع لـ40 بنداً فقط', 'err'); return; }
      f.step.value = '';
      change(t, { checklist: arr }, `خطوة في ${t.id}`);
      return;
    }
    if (f.matches('[data-link]')) {
      const v = f.link.value.trim();
      if (v && !/^https?:\/\//i.test(v)) { toast('الرابط يجب أن يبدأ بـ https://', 'err'); return; }
      f.link.blur();
      change(t, { link: v }, `رابط ${t.id}`).then((ok) => ok && toast(v ? 'حُفظ رابط التسليم' : 'أُزيل الرابط'));
    }
  });
  boxEl.addEventListener('input', (e) => {
    if (e.target.matches('[data-text]')) { if (sheet.kind === 'add') debouncedSmart(); return; }
    if (e.target.matches('.ms-send textarea')) { const ta = e.target; ta.style.height = ''; ta.style.height = `${Math.min(ta.scrollHeight, 140)}px`; }
  });
  boxEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && e.target.matches('.ms-send textarea') && !e.isComposing) { e.preventDefault(); e.target.form.requestSubmit(); }
  });
  // drag the handle down to close
  const panel = $('.m-panel', boxEl);
  let d = null;
  panel.addEventListener('pointerdown', (e) => {
    if (!e.target.closest('.m-grab, .ms-head') || e.target.closest('button, input, select, a, textarea')) return;
    d = { y: e.clientY, id: e.pointerId, dy: 0 };
    try { panel.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    panel.classList.add('drag');
  });
  panel.addEventListener('pointermove', (e) => {
    if (!d || e.pointerId !== d.id) return;
    d.dy = Math.max(0, e.clientY - d.y);
    panel.style.transform = `translateY(${d.dy}px)`;
  });
  const end = () => {
    if (!d) return;
    const { dy } = d;
    d = null;
    panel.classList.remove('drag');
    panel.style.transform = '';
    if (dy > 110) closeSheet();
  };
  panel.addEventListener('pointerup', end);
  panel.addEventListener('pointercancel', end);
}
const debouncedSmart = debounce(onAddText, 220);

/* ------------------------------------------------------------------ page events */
async function doInstall() {
  if (installEvt) {
    installEvt.prompt();
    const r = await installEvt.userChoice.catch(() => null);
    installEvt = null;
    if (r?.outcome === 'accepted') toast('جارٍ التثبيت… ستجد «المئوية» على الشاشة الرئيسية', 'gold');
    paintSoft();
    return;
  }
  if (isIOS()) { modal({ title: 'تثبيت التطبيق على الآيفون', body: iosSteps() }); return; }
  toast('من قائمة المتصفح اختر «تثبيت التطبيق»', 'info');
}
async function pushOn(btn) {
  btn?.classList.add('busy');
  try {
    await enablePush(call, M.pushKey, deviceLabel('app'));
    pushState = 'on';
    toast('فُعّلت الإشعارات على جوالك 🔔');
    call('testPush').catch(() => {});
  } catch (e) {
    toast(e.message, 'err', 6000);
    pushState = await pushStatus();
  }
  paintSoft();
}

const HANDLERS = [
  ['adv', (el) => advance(el.dataset.adv, el)],
  ['myFace', () => pickFace(call, { name: me(), self: true, fallback: avatar(me(), 'lg') }).then((av) => {
    if (av === null) return;
    const m = M.team.find((x) => x.name === me());
    if (m) m.av = av;
    if (S.me) setSession(S.token, { ...S.me, av });
    saveCache();
    paint(true);
  })],
  ['open', (el) => go(`#/t/${encodeURIComponent(el.dataset.open)}`)],
  ['go', (el, e) => { e.preventDefault(); go(el.dataset.go); }],
  ['tour', () => startTour('app', me(), appSteps(S.me))],
  ['startDo', (el) => startDo(el)],
  ['startHide', () => { hideStart(me()); paint(true); toast('أُخفيت القائمة. خطواتها موجودة في «حسابي».', 'info', 5000); }],
  ['startMark', (el) => { markDone(el.dataset.startMark, me()); paintSoft(); }],
  ['startShow', () => { showStart(me()); go('#/today'); }],
  ['filter', (el, e) => {
    ui.filter = el.dataset.filter;
    if (el.dataset.scope) ui.scope = el.dataset.scope;
    if (ui.tab === 'tasks') { e.preventDefault(); paint(true); }
  }],
  ['f', (el) => { ui.filter = el.dataset.f; paintSoft(); }],
  ['scope', (el) => { ui.scope = el.dataset.scope; paint(true); }],
  ['nf', (el) => { ui.notes = el.dataset.nf; paintSoft(); }],
  ['n', (el) => {
    const id = Number(el.dataset.n);
    const x = (inbox || []).find((y) => y.id === id);
    if (x && !x.read) {
      x.read = true;
      M.unread = Math.max(0, M.unread - 1);
      setBadge(M.unread);
      store.write(K('inbox'), inbox);
      call('readNotifications', { ids: [id] }).catch(() => {});
    }
    if (x?.task) go(`#/t/${encodeURIComponent(x.task)}`);
    else if (x?.kind === 'remind') go('#/notes');
    else if (x?.kind === 'suggest') go('#/suggest');
    else if (x?.kind === 'library') go('#/library');
    else paintSoft();
  }],
  ['readall', async () => {
    (inbox || []).forEach((x) => { x.read = true; });
    M.unread = 0;
    setBadge(0);
    paintSoft();
    try { const r = await call('readNotifications', { all: true }); M.unread = r.unread ?? 0; } catch { /* next pull fixes it */ }
  }],
  ['report', () => shareOut(myDayText(), 'تقرير اليوم')],
  ['install', () => doInstall()],
  ['later', (el) => { store.write(el.dataset.later, Date.now()); paintSoft(); }],
  ['pushOn', (el) => pushOn(el)],
  ['pushOff', async () => {
    try { await disablePush(call); } catch { /* ignore */ }
    pushState = await pushStatus();
    toast('أُوقفت الإشعارات على هذا الجهاز');
    paintSoft();
  }],
  ['pushTest', async () => {
    try { const r = await call('testPush'); toast(r.sent ? 'أُرسل إشعار تجريبي، سيصلك خلال ثوانٍ' : 'لم يُرسل: لا أجهزة مفعّلة', r.sent ? 'ok' : 'err'); } catch (e) { toast(e.message, 'err'); }
  }],
  ['sync', async (el) => {
    el.classList.add('busy');
    const ok = await pull(true);
    el.classList.remove('busy');
    toast(net ? (ok ? 'تمت المزامنة' : 'كل شيء محدّث') : 'بدون اتصال الآن، سنزامن تلقائياً عند عودته', net ? 'ok' : 'info');
  }],
  ['setTheme', (el) => {
    const k = el.dataset.setTheme;
    const root = document.documentElement;
    if (k === 'auto') { delete root.dataset.theme; try { localStorage.removeItem('a100.theme'); } catch { /* private mode */ } }
    else { root.dataset.theme = k; try { localStorage.setItem('a100.theme', k); } catch { /* private mode */ } }
    paintSoft();
  }],
  ['pw', () => changePw()],
  ['logout', () => doLogout()],
  ['shareApp', () => shareOut(`تطبيق غرفة عمليات المئوية: مهامك وملاحظاتك وتنبيهاتك على الجوال، ويعمل حتى بدون إنترنت.\n${appURL()}`, 'تطبيق المئوية')],
  ['focusStop', () => { stopFocus(); toast('أُنهيت جلسة التركيز'); }],
  ['newsX', (el) => dismissNews(el.dataset.newsX)],
  ['newsNext', () => { paintNews(1); }],
  ['sugReply', (el) => replySug(el.dataset.sugReply)],
  ['sugAll', (el) => { ui.sugAll = el.dataset.sugAll === '1'; paintSoft(); }],
];
const HSEL = HANDLERS.map(([k]) => `[data-${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}]`).join(',');

function wirePage() {
  // a swipe must not also count as a tap
  document.addEventListener('click', (e) => {
    if (Date.now() - swiped < 400 && e.target.closest('.m-task')) { e.preventDefault(); e.stopPropagation(); }
  }, true);
  document.addEventListener('click', (e) => {
    if (e.target.closest('#m-sheet, dialog')) return;
    const el = e.target.closest(HSEL);
    if (!el) return;
    const link = e.target.closest('a[href]');
    if (link && link !== el && !link.getAttribute('href').startsWith('#')) return; // a real link inside a card
    for (const [k, fn] of HANDLERS) if (k in el.dataset) { fn(el, e); return; }
  });
  document.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[role="button"][tabindex]')) { e.preventDefault(); e.target.click(); }
    if (e.key === 'Escape' && sheet.kind && !document.querySelector('dialog[open]')) closeSheet();
  });
  const v = $('#m-view');
  v.addEventListener('input', (e) => {
    if (e.target.matches('[data-q]')) { ui.q = e.target.value; debouncedList(); }
    if (e.target.matches('[data-nq]')) { ui.nq = e.target.value; debouncedList(); }
  });
  v.addEventListener('change', async (e) => {
    const el = e.target;
    if (el.matches('[data-ndone]')) {
      const n = (notesCache || []).find((x) => x.id === el.dataset.ndone);
      if (!n) return;
      if (el.checked) { burstFrom(el, { count: 26 }); buzz(10); }
      await flush();
      await putNote({ id: n.id, done: el.checked });
      setTimeout(() => refreshNotes(), el.checked ? 350 : 0);
      return;
    }
    if (el.matches('[data-pref]')) { prefs.set(el.dataset.pref, el.checked); if (el.dataset.pref === 'sound' && el.checked) chime(); }
  });
  v.addEventListener('submit', (e) => {
    const f = e.target;
    if (f.matches('[data-login]')) { e.preventDefault(); doLogin(f); }
    if (f.matches('[data-newpw]')) { e.preventDefault(); doNewPw(f); }
  });
  v.addEventListener('click', (e) => {
    const eye = e.target.closest('[data-eye]');
    if (eye) { const inp = eye.parentElement.querySelector('input'); inp.type = inp.type === 'password' ? 'text' : 'password'; eye.setAttribute('aria-pressed', String(inp.type === 'text')); }
    const other = e.target.closest('[data-other]');
    if (other) { other.closest('.field').outerHTML = '<label class="field"><span>الاسم أو الإيميل</span><input name="who" required autocomplete="username" placeholder="اسمك كما سجّله المشرف، أو إيميلك"></label>'; }
  });
  wireSwipe(v);
  wirePull();
}
const debouncedList = debounce(() => paintSoft(), 140);

function wireSwipe(root) {
  let s = null;
  root.addEventListener('pointerdown', (e) => {
    const r = e.target.closest('.m-task[data-swipe]');
    if (!r || e.button > 0 || e.target.closest('button, a, input')) return;
    s = { row: r, id: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, on: false };
  });
  root.addEventListener('pointermove', (e) => {
    if (!s || e.pointerId !== s.id) return;
    const dx = e.clientX - s.x;
    const dy = e.clientY - s.y;
    if (!s.on) {
      if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) { s = null; return; }
      if (dx > -14) return;
      s.on = true;
      try { s.row.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      s.row.classList.add('drag');
    }
    s.dx = Math.max(-150, Math.min(0, dx));
    s.row.style.setProperty('--dx', `${s.dx}px`);
    const arm = s.dx < -76;
    if (arm !== s.row.classList.contains('arm')) { s.row.classList.toggle('arm', arm); if (arm) buzz(6); }
  });
  const end = () => {
    if (!s) return;
    const { row: r, dx, on } = s;
    s = null;
    if (!on) return;
    swiped = Date.now();
    r.classList.remove('drag', 'arm');
    r.style.removeProperty('--dx');
    if (dx < -76) advance(r.dataset.id, r.querySelector('.mt-in') || r);
  };
  root.addEventListener('pointerup', end);
  root.addEventListener('pointercancel', () => { if (s?.on) { s.row.classList.remove('drag', 'arm'); s.row.style.removeProperty('--dx'); } s = null; });
}

function wirePull() {
  const ptr = $('#m-ptr');
  let y0 = null;
  let dy = 0;
  addEventListener('touchstart', (e) => {
    y0 = !S.token || sheet.kind || window.scrollY > 0 || e.touches.length > 1 || e.target.closest('.m-task.drag') ? null : e.touches[0].clientY;
    dy = 0;
  }, { passive: true });
  addEventListener('touchmove', (e) => {
    if (y0 == null) return;
    dy = Math.max(0, e.touches[0].clientY - y0);
    ptr.style.setProperty('--pull', String(Math.min(1, dy / 90)));
    ptr.classList.toggle('arm', dy > 90);
  }, { passive: true });
  addEventListener('touchend', async () => {
    if (y0 == null) return;
    const fire = dy > 90;
    y0 = null;
    ptr.style.removeProperty('--pull');
    ptr.classList.remove('arm');
    if (!fire) return;
    ptr.classList.add('spin');
    buzz(8);
    await pull(true);
    if (ui.tab === 'notes') await refreshNotes(true);
    if (ui.tab === 'inbox') await loadInbox();
    if (ui.tab === 'me') await Promise.all([client() ? null : loadSugs(), loadRes()]);
    ptr.classList.remove('spin');
    if (!net) toast('بدون اتصال: تعرض آخر نسخة محفوظة على جوالك', 'info');
  });
}

/* ------------------------------------------------------------------ sign in / out */
function loginHTML(msg = '') {
  const team = store.read('a100.m.team', []) || [];
  const last = store.read('a100.m.last', '');
  return `<div class="m-login">
    <div class="ml-art">${LOGO}</div>
    <h1>غرفة عمليات المئوية</h1>
    <p class="ml-sub">تطبيق الفريق · مهامك وملاحظاتك في جيبك، حتى بدون إنترنت</p>
    ${msg ? `<p class="ml-msg">${icon('alert')}<span>${esc(msg)}</span></p>` : ''}
    <form class="ml-form" data-login novalidate>
      ${team.length ? `<label class="field"><span>الاسم</span><select name="who" required autocomplete="username"><option value="">اختر اسمك</option>${team.map((n) => `<option${n === last ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select><button type="button" class="link-btn" data-other>اسمي غير موجود أو أدخل بالإيميل</button></label>`
        : `<label class="field"><span>الاسم أو الإيميل</span><input name="who" required autocomplete="username" value="${esc(last)}" placeholder="اسمك كما سجّله المشرف، أو إيميلك"></label>`}
      <label class="field"><span>كلمة المرور</span><div class="ml-pw"><input type="password" name="pw" required autocomplete="current-password"><button type="button" data-eye aria-label="إظهار كلمة المرور" aria-pressed="false">${icon('eye')}</button></div></label>
      <p class="form-err" hidden></p>
      <button class="btn primary wide">دخول</button>
    </form>
    <p class="ml-foot">${icon('lock')} تسجّل مرة واحدة فقط، ويبقى التطبيق مفتوحاً على مهامك.</p>
  </div>`;
}
function showLogin(msg = '') {
  painted = '';
  closeSheet(false);
  document.body.classList.remove('m-in');
  $('#m-top').innerHTML = '';
  $('#m-tabs').innerHTML = '';
  $('#m-focus')?.remove();
  paintNews();
  $('#m-view').innerHTML = loginHTML(msg);
  $('#m-splash')?.remove();
  document.title = 'المئوية · تسجيل الدخول';
  api.public().then((d) => {
    const names = d.names || (d.team || []).map((x) => x.name);
    const had = (store.read('a100.m.team', []) || []).join('|');
    store.write('a100.m.team', names);
    if (had !== names.join('|') && !S.token && $('[data-login]') && !$('[data-login] [name="pw"]').value) $('#m-view').innerHTML = loginHTML(msg);
  }).catch(() => {});
}
async function doLogin(f) {
  const name = String(f.who.value || '').trim();
  const pw = f.pw.value;
  const err = $('.form-err', f);
  const say = (m) => { err.textContent = m; err.hidden = false; };
  if (!name || !pw) { say('اختر اسمك واكتب كلمة المرور'); return; }
  const btn = $('button.primary', f);
  btn.classList.add('busy');
  try {
    const r = await api.call('login', { src: 'app', name, password: pw });
    const last = store.read('a100.m.last', '');
    // never send someone else's offline changes with this person's account
    if (last && last !== r.user.name) { await box.clear(); pend = []; }
    store.write('a100.m.last', r.user.name);
    setSession(r.token, r.user);
    armBackground();
    if (r.user.mustChange) { showNewPw(pw); return; }
    enter();
  } catch (e) {
    say(e.code === 'offline' ? 'لا يوجد اتصال. أول دخول يحتاج إنترنت، وبعدها يعمل التطبيق دون اتصال.' : e.message);
    btn.classList.remove('busy');
  }
}
function showNewPw(old) {
  $('#m-view').innerHTML = `<div class="m-login">
    <div class="ml-art">${LOGO}</div>
    <h1>أهلاً ${esc(first(me()))} 👋</h1>
    <p class="ml-sub">دخلت بكلمة مرور مؤقتة من المشرف. اختر كلمة مرور خاصة بك لتكمل.</p>
    <form class="ml-form" data-newpw novalidate>
      <input type="hidden" name="old" value="${esc(old)}">
      <label class="field"><span>كلمة المرور الجديدة</span><input type="password" name="pw" minlength="6" autocomplete="new-password" required></label>
      <label class="field"><span>أعد كتابتها</span><input type="password" name="pw2" autocomplete="new-password" required></label>
      <p class="form-err" hidden></p>
      <button class="btn primary wide">حفظ والدخول</button>
      <button type="button" class="link-btn" data-go="#/today">لاحقاً</button>
    </form>
  </div>`;
  $('#m-view [data-go]').addEventListener('click', (e) => { e.stopPropagation(); enter(); });
}
async function doNewPw(f) {
  const err = $('.form-err', f);
  const say = (m) => { err.textContent = m; err.hidden = false; };
  if (f.pw.value.length < 6) { say('يجب ألا تقل كلمة المرور عن 6 أحرف'); return; }
  if (f.pw.value !== f.pw2.value) { say('الكلمتان غير متطابقتين'); return; }
  const btn = $('button.primary', f);
  btn.classList.add('busy');
  try {
    const r = await call('setPassword', { old: f.old.value, password: f.pw.value });
    setSession(r.token, r.user);
    toast('تم حفظ كلمة المرور');
    enter();
  } catch (e) {
    say(e.message);
    btn.classList.remove('busy');
  }
}
async function changePw() {
  const res = await modal({
    title: 'تغيير كلمة المرور',
    body: `<label class="field"><span>كلمة المرور الحالية</span><input type="password" name="old" autocomplete="current-password"></label>
      <label class="field"><span>كلمة المرور الجديدة</span><input type="password" name="pw" autocomplete="new-password" minlength="6"></label>
      <label class="field"><span>أعد كتابتها</span><input type="password" name="pw2" autocomplete="new-password"></label>`,
    actions: [{ label: 'حفظ', primary: true, validate: (f) => (!f.old.value ? 'اكتب كلمة المرور الحالية' : f.pw.value.length < 6 ? 'يجب ألا تقل كلمة المرور عن 6 أحرف' : f.pw.value !== f.pw2.value ? 'الكلمتان غير متطابقتين' : ''), value: (f) => ({ old: f.old.value, pw: f.pw.value }) }, { label: 'إلغاء', value: null }],
  });
  if (!res) return;
  try {
    const r = await call('setPassword', { old: res.old, password: res.pw });
    setSession(r.token, r.user);
    toast('تم حفظ كلمة المرور');
  } catch (e) { toast(e.message, 'err'); }
}
function enter() {
  store.write('a100.m.last', me());
  if (!location.hash || /^#\/?$/.test(location.hash)) history.replaceState(null, '', '#/today');
  startApp();
}
async function doLogout() {
  const n = (await readPending()).length;
  const ok = await confirmBox('تسجيل الخروج', n ? `لديك ${n} من التعديلات لم تُرسل بعد، وستُحذف من هذا الجوال إذا خرجت الآن.` : 'ستحتاج إلى كلمة المرور للدخول مجدداً.', 'خروج', !!n);
  if (!ok) return;
  const name = me();
  const token = S.token;
  const callAs = (action, payload = {}) => api.call(action, { src: 'app', token, ...payload });
  // stop push, then end the session on the server too (best effort: never blocks signing out for long)
  await Promise.race([disablePush(callAs).catch(() => {}).then(() => callAs('logout')).catch(() => {}), sleep(3000)]);
  await box.clear();
  pend = [];
  kv.del('token').catch(() => {});
  kv.del('owner').catch(() => {});
  ['cache', 'threads', 'inbox', 'focus', 'sugs', 'res', 'opened'].forEach((k) => store.write(`a100.m.${k}.${name}`, null));
  setSession('', null);
  document.dispatchEvent(new CustomEvent('a100:logout', { detail: { name, token, expired: false } }));
  live?.setMe('');
  Object.assign(M, { tasks: [], pub: [], projects: [], team: [], unread: 0, suggestNew: 0, announcements: [], threads: {}, version: '', savedAt: 0 });
  inbox = null;
  sugs = null;
  res = null;
  threads = {};
  notesCache = null;
  setBadge(0);
  history.replaceState(null, '', '#/today');
  showLogin();
}
function expired() {
  if (!S.token) return;
  store.write('a100.m.last', me());
  setSession('', null);
  live?.setMe('');
  showLogin('انتهت الجلسة. سجّل الدخول مجدداً، وتعديلاتك المحفوظة على الجوال ستُرسل تلقائياً.');
}

/* ------------------------------------------------------------------ start */
async function showFailed() {
  const f = await kv.get('failed').catch(() => null);
  if (!f?.length) return;
  kv.del('failed').catch(() => {});
  toast(`تعذّر حفظ ${f.length === 1 ? 'تعديل' : `${f.length} تعديلات`} أُرسلت في الخلفية: «${f[0].label}»${f[0].message ? ` (${f[0].message})` : ''}`, 'err', 9000);
}
async function startApp() {
  if (!S.token || !S.me) { showLogin(); return; }
  loadCache();
  await readPending();
  painted = '';
  route();
  booted = true;
  pull(true).then(async () => {
    pushState = await pushStatus().catch(() => 'unsupported');
    if (pushState === 'on' && M.pushKey) refreshPush(call, M.pushKey, deviceLabel('app'));
    paintSoft();
  });
  refreshNotes();
  trackOpen();
  if (!live && typeof WebSocket !== 'undefined') live = startLive({ onBump: debounce(() => pull(true), 600), onState: () => paintNet() });
  live?.setMe(me());
  paintFocus();
  showFailed();
  markAppSeen(me());
  // first time on this phone: the «جولة تعريفية» (skippable, can be turned off for good)
  setTimeout(() => { if (S.token && !sheet.kind && !tourOpen() && !document.querySelector('dialog[open]') && document.body.classList.contains('m-in')) maybeTour('app', me(), appSteps(S.me)); }, 900);
  clearInterval(ticker);
  ticker = setInterval(() => {
    if (document.hidden || !S.token) return;
    pull();
    paintNet();
  }, 25000);
}

function shareTarget() {
  // Android «share to» this app lands here with ?title=&text=&url=
  const q = new URLSearchParams(location.search);
  if (!q.has('text') && !q.has('title') && !q.has('url')) return;
  const text = [q.get('title'), q.get('text'), q.get('url')].map((x) => String(x || '').trim()).filter((x, i, a) => x && a.indexOf(x) === i).join('\n');
  history.replaceState(null, '', `${location.pathname}#/new/note?text=${encodeURIComponent(text)}`);
}

function boot() {
  registerSW();
  shareTarget();
  wirePage();
  wireSheet();
  addEventListener('hashchange', route);
  addEventListener('online', () => { setNet(true); pull(true); });
  addEventListener('offline', () => setNet(false));
  document.addEventListener('visibilitychange', () => { if (!document.hidden && S.token) { flush(); pull(); paintFocus(); trackOpen(); } });
  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvt = e; if (S.token) paintSoft(); });
  addEventListener('appinstalled', () => { installEvt = null; toast('تم تثبيت «المئوية» على جوالك 🎉', 'gold'); if (S.token) paintSoft(); });
  navigator.serviceWorker?.addEventListener('message', (e) => {
    const d = e.data || {};
    if (d.type === 'synced') { readPending().then(() => { paintNet(); pull(true); }); showFailed(); }
    if (d.type === 'push' && S.token) { inbox = null; pull(true); if (ui.tab === 'inbox') loadInbox(); }
    if (d.type === 'open' && d.url) {
      const m = /#\/(t\/[^?#]+|notes|me|inbox|tasks|today|suggest|library)/.exec(d.url);
      if (m) go(`#/${m[1]}`);
    }
  });
  document.addEventListener('a100:tourclosed', () => { if (S.token && ui.tab === 'today') paint(true); });
  matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => { if (ui.tab === 'me') paintSoft(); });
  if (S.token && S.me) startApp(); else showLogin();
}
boot();
