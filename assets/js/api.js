import { CONFIG } from './config.js';
import { today, addDays } from './util.js';

const host = location.hostname;
const LOCAL = host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host.endsWith('.localhost');
/** live = connected to the Google Sheet · demo = local preview on a snapshot · unset = published without API_URL */
// on this computer only: ?demo switches the tab to the local snapshot (data/demo.json), ?demo=0 back to live
const DEMO = LOCAL && (() => {
  try {
    const q = new URLSearchParams(location.search);
    if (q.has('demo')) sessionStorage.setItem('a100.demo', q.get('demo') === '0' ? '' : '1');
    return sessionStorage.getItem('a100.demo') === '1';
  } catch { return false; }
})();
const SUPA = !DEMO && !!(CONFIG.SUPABASE_URL && CONFIG.SUPABASE_KEY);
export const MODE = SUPA || CONFIG.API_URL ? 'live' : LOCAL ? 'demo' : 'unset';
export const BACKEND = SUPA ? 'supabase' : CONFIG.API_URL ? 'sheet' : 'demo';
/** the sheet is the store only with the Apps Script backend (or its local snapshot) */
export const ON_SHEET = BACKEND !== 'supabase';

export class ApiError extends Error {
  constructor(code, message) { super(message || 'حدث خطأ'); this.code = code; }
}

async function live(action, payload = {}) {
  let r;
  try {
    r = await fetch(CONFIG.API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' }, // simple request: no CORS preflight
      body: JSON.stringify({ action, ...payload }),
      redirect: 'follow',
      cache: 'no-store',
    });
  } catch {
    throw new ApiError('offline', 'تعذّر الاتصال بالشيت. تحقّق من الإنترنت.');
  }
  if (!r.ok) throw new ApiError('http', `الشيت لم يستجب (${r.status})`);
  let d;
  try { d = await r.json(); } catch { throw new ApiError('bad_reply', 'ردّ غير مفهوم من الشيت. تأكّد من رابط Apps Script.'); }
  return d;
}
async function liveGet(action) {
  let r;
  try {
    r = await fetch(`${CONFIG.API_URL}${CONFIG.API_URL.includes('?') ? '&' : '?'}action=${action}&t=${Date.now()}`, { cache: 'no-store', redirect: 'follow' });
  } catch {
    throw new ApiError('offline', 'تعذّر الاتصال بالشيت.');
  }
  return r.json();
}

/** Supabase: everything goes through one Postgres function, api(action, body). */
async function supa(action, payload = {}) {
  let r;
  try {
    r = await fetch(`${CONFIG.SUPABASE_URL.replace(/\/+$/, '')}/rest/v1/rpc/api`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: CONFIG.SUPABASE_KEY, Authorization: `Bearer ${CONFIG.SUPABASE_KEY}` },
      body: JSON.stringify({ action, body: payload }),
      cache: 'no-store',
    });
  } catch {
    throw new ApiError('offline', 'تعذّر الاتصال بالخادم. تحقّق من الإنترنت.');
  }
  let d;
  try { d = await r.json(); } catch { throw new ApiError('bad_reply', 'ردّ غير مفهوم من الخادم.'); }
  if (!r.ok) throw new ApiError('http', d?.message ? `خطأ في الخادم: ${d.message}` : `الخادم لم يستجب (${r.status})`);
  return d;
}

function unwrap(d) {
  if (d && d.ok) return d;
  if (d && d.error === 'conflict') return d;
  throw new ApiError(d?.error || 'server', d?.message);
}

export const api = {
  async ping() { return this.call('ping', {}); },
  async public() { return this.call('public', {}); },
  async call(action, payload = {}) {
    // every call says where it came from; the activity log shows it (web / app / offline)
    if (BACKEND === 'supabase') return unwrap(await supa(action, action === 'ping' ? payload : { src: 'web', ...payload }));
    if (BACKEND === 'demo') return unwrap(await demo.route(action, payload));
    return unwrap(action === 'ping' || action === 'public' ? await liveGet(action) : await live(action, payload));
  },
};

/* ======================================================================
   Local preview backend: the same API, run in the browser on a snapshot
   of the sheet (data/demo.json, never published). Password for everyone: demo
   ====================================================================== */
const demo = (() => {
  const KEY = 'a100.demo.v3';
  let db = null;
  const fail = (code, message) => ({ ok: false, error: code, message });
  const hashId = (s) => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);

  function seed(d) {
    const t0 = today();
    const users = d.team.map((m) => ({ ...m, pw: 'demo', mustChange: false, active: true, lastLogin: '' }));
    const activity = [];
    const now = Date.now();
    d.tasks.forEach((t) => {
      const h = hashId(t.id) % 10;
      if (t.due && t.due < t0) t.status = 'منجزة';
      else if (t.due === t0) t.status = h < 4 ? 'منجزة' : h < 8 ? 'مراجعة واعتماد' : 'قيد التنفيذ';
      else if (t.due && t.due <= addDays(t0, 4)) t.status = h < 6 ? 'قيد التنفيذ' : 'لم تبدأ';
      if (t.status !== 'لم تبدأ') {
        activity.push({ at: new Date(now - (h * 47 + 6) * 60000).toISOString(), by: t.assignee, action: 'تعديل', id: t.id, field: 'الحالة', from: 'لم تبدأ', to: t.status });
      }
    });
    activity.sort((a, b) => (a.at < b.at ? 1 : -1));
    d.tasks.forEach((t) => { t.supNote = t.supNote || ''; t.with = t.with || ''; });
    // a little sample so the preview shows every feature
    const sample = d.tasks.find((t) => t.id === 'B5') || d.tasks[0];
    const sup = users.find((x) => x.role === 'supervisor')?.name || '';
    if (sample && sup) {
      sample.supNote = 'ركّزوا على أسماء المؤثرين المحليين أولًا، والقائمة النهائية تعتمد قبل 12 ديسمبر.';
      const other = users.find((x) => x.name !== sample.assignee && x.role === 'member');
      if (other) sample.with = other.name;
      const at = (m) => new Date(now - m * 60000).toISOString();
      const chat = [
        { at: at(190), id: sample.id, by: sup, text: 'صباح الخير، أرسلوا لي المسودة الأولى قبل نهاية اليوم.' },
        { at: at(120), id: sample.id, by: sample.assignee, text: 'تمام، المسودة جاهزة تقريبًا وسأرفعها خلال ساعة.' },
      ];
      return { tasks: d.tasks, approvals: d.approvals, team: d.team, users, activity, chat, ver: String(Date.now()) };
    }
    return { tasks: d.tasks, approvals: d.approvals, team: d.team, users, activity, chat: [], ver: String(Date.now()) };
  }
  async function load() {
    if (db) return db;
    try { db = JSON.parse(localStorage.getItem(KEY)); } catch { db = null; }
    if (!db) {
      const r = await fetch('data/demo.json', { cache: 'no-store' });
      db = seed(await r.json());
      save();
    }
    return db;
  }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch { /* ignore */ } };
  const bump = () => { db.ver = String(Date.now()); save(); };
  const lists = () => ({
    status: ['لم تبدأ', 'قيد التنفيذ', 'مراجعة واعتماد', 'منجزة'],
    priority: ['1 - حرجة', '2 - مهمة', '3 - مقترحة'],
    phase: ['تجهيز', '1. التشويق', '2. الإعلان', '3. الحكاية', '4. يوم الحفل', '5. الإرث', 'أفكار مقترحة'],
    approval: ['معلّق', 'تم الاعتماد', 'مرفوض/يحتاج تعديل'],
  });
  const LETTER = { 'تجهيز': 'A', '1. التشويق': 'B', '2. الإعلان': 'C', '3. الحكاية': 'D', '4. يوم الحفل': 'E', '5. الإرث': 'F', 'أفكار مقترحة': 'G' };
  const log = (by, action, id, field, from, to) => { db.activity.unshift({ at: new Date().toISOString(), by, action, id, field, from: from || '', to: to || '' }); db.activity = db.activity.slice(0, 200); };
  const withList = (t) => String(t.with || '').split(/[،,]/).map((x) => x.trim()).filter(Boolean);
  const isOn = (t, name) => t.assignee === name || withList(t).includes(name);
  const threads = () => {
    const o = {};
    for (const m of db.chat) { const x = o[m.id] || (o[m.id] = { n: 0, last: '', by: '' }); x.n++; x.last = m.at; x.by = m.by; }
    return o;
  };
  const LABEL = { supNote: 'ملاحظات المشرف', with: 'المشاركون', phase: 'المرحلة', assignee: 'المسؤول', title: 'المهمة', priority: 'الأولوية', due: 'موعد التسليم', publish: 'موعد النشر', needs: 'يحتاج إلى', status: 'الحالة', notes: 'الملاحظات' };
  const me = (token) => {
    const name = String(token || '').startsWith('demo.') ? decodeURIComponent(token.slice(5)) : '';
    const u = db.users.find((x) => x.name === name && x.active);
    return u || null;
  };
  const pub = (u) => ({ name: u.name, title: u.title, role: u.role, mustChange: !!u.mustChange, phone: u.phone || '' });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  async function route(action, b) {
    await load();
    await wait(action === 'ping' ? 60 : 260); // feel like a network
    const team = db.users.filter((u) => u.active && u.role !== 'client').map((u) => ({ name: u.name, title: u.title, role: u.role }));
    switch (action) {
      case 'ping': return { ok: true, version: db.ver };
      case 'public': return {
        ok: true, version: db.ver, scope: 'public', team: team.map(({ name, title }) => ({ name, title })),
        tasks: db.tasks.map(({ assignee, role, phase, status, priority, due, publish }) => ({ assignee, role, phase, status, priority, due, publish })),
        approvals: db.approvals.map(({ status, before }) => ({ status, before })), lists: lists(), lastActivity: db.activity[0]?.at || '',
      };
      case 'login': {
        const u = db.users.find((x) => x.name === b.name && x.active);
        if (!u || b.password !== u.pw) return fail('bad_login', 'الاسم أو كلمة المرور غير صحيحة (المعاينة: demo)');
        u.lastLogin = new Date().toISOString(); save();
        return { ok: true, token: 'demo.' + encodeURIComponent(u.name), user: pub(u) };
      }
    }
    const u = me(b.token);
    if (!u) return fail('auth', 'سجّل الدخول أولاً');
    const sup = u.role === 'supervisor';
    switch (action) {
      case 'data': return { ok: true, version: db.ver, scope: 'full', me: pub(u), tasks: db.tasks, approvals: db.approvals, team, lists: lists(), activity: db.activity.slice(0, 60), threads: threads() };
      case 'setPassword': {
        if (b.old !== u.pw) return fail('bad_login', 'كلمة المرور الحالية غير صحيحة');
        if (String(b.password || '').length < 6) return fail('weak', 'يجب ألا تقل كلمة المرور عن 6 أحرف');
        u.pw = b.password; u.mustChange = false; save();
        return { ok: true, token: b.token, user: pub(u) };
      }
      case 'updateTask': {
        if (u.role === 'client') return fail('forbidden', 'حساب العميل للعرض فقط');
        const t = db.tasks.find((x) => x.id === b.id);
        if (!t) return fail('not_found', 'المهمة غير موجودة');
        if (!sup && !isOn(t, u.name)) return fail('forbidden', 'يمكنك تعديل مهامك فقط');
        const patch = b.patch || {}, base = b.base || {};
        if (!sup && ('with' in patch || 'supNote' in patch)) return fail('forbidden', 'هذا الحقل للمشرفين فقط');
        if ('with' in patch) patch.with = [...new Set((Array.isArray(patch.with) ? patch.with : String(patch.with).split(/[،,]/)).map((x) => x.trim()).filter(Boolean))].join('، ');
        if ('with' in patch || 'assignee' in patch) {
          const main = patch.assignee ?? t.assignee;
          const w = String(patch.with ?? t.with ?? '').split('، ').filter((n) => n && n !== main).join('، ');
          if ('with' in patch || w !== (t.with || '')) patch.with = w;
        }
        const conflicts = Object.keys(patch).filter((k) => k in base && String(base[k] ?? '') !== String(t[k] ?? '') && String(patch[k]) !== String(t[k] ?? ''));
        if (conflicts.length && !b.force) return { ok: false, error: 'conflict', fields: conflicts, task: { ...t } };
        for (const k of Object.keys(patch)) {
          if (!sup && k === 'assignee') return fail('forbidden', 'نقل المهمة للمشرفين فقط');
          if (String(patch[k]) === String(t[k] ?? '')) continue;
          log(u.name, 'تعديل', t.id, LABEL[k] || k, t[k], patch[k]);
          t[k] = patch[k];
          if (k === 'assignee') t.role = db.users.find((x) => x.name === patch[k])?.title || t.role;
        }
        bump();
        return { ok: true, task: { ...t }, version: db.ver };
      }
      case 'addTask': {
        if (u.role === 'client') return fail('forbidden', 'حساب العميل للعرض فقط');
        const s = b.task || {};
        if (!String(s.title || '').trim()) return fail('bad_value', 'اكتب اسم المهمة');
        const letter = LETTER[s.phase] || 'N';
        const n = Math.max(0, ...db.tasks.map((x) => (x.id.match(/^([A-Z]+)(\d+)$/) || [])).filter((m) => m[1] === letter).map((m) => +m[2])) + 1;
        const assignee = sup ? s.assignee || u.name : u.name;
        const w = sup ? [...new Set((Array.isArray(s.with) ? s.with : String(s.with || '').split(/[،,]/)).map((x) => x.trim()).filter((x) => x && x !== assignee))].join('، ') : '';
        const t = { id: letter + n, phase: s.phase, assignee, role: db.users.find((x) => x.name === assignee)?.title || '', title: s.title.trim(), priority: s.priority || '2 - مهمة', due: s.due || '', publish: s.publish || '', needs: s.needs || '', status: s.status || 'لم تبدأ', notes: s.notes || '', supNote: sup ? String(s.supNote || '').trim() : '', with: w };
        db.tasks.push(t);
        log(u.name, 'إضافة', t.id, 'المهمة', '', t.title);
        bump();
        return { ok: true, task: t, version: db.ver };
      }
      case 'deleteTask': {
        if (!sup) return fail('forbidden', 'الحذف للمشرفين فقط');
        const i = db.tasks.findIndex((x) => x.id === b.id);
        if (i < 0) return fail('not_found', 'المهمة غير موجودة');
        log(u.name, 'حذف', b.id, 'المهمة', db.tasks[i].title, '');
        db.tasks.splice(i, 1); bump();
        return { ok: true, version: db.ver };
      }
      case 'updateApproval': {
        if (!sup) return fail('forbidden', 'للمشرفين فقط');
        const a = db.approvals.find((x) => x.item === b.item);
        if (!a) return fail('not_found', 'البند غير موجود');
        for (const k of Object.keys(b.patch || {})) { log(u.name, 'اعتماد', a.item, k === 'status' ? 'الحالة' : 'ملاحظات', a[k], b.patch[k]); a[k] = b.patch[k]; }
        bump();
        return { ok: true, approval: a, version: db.ver };
      }
      case 'thread': return { ok: true, id: b.id, messages: db.chat.filter((m) => m.id === b.id), version: db.ver };
      case 'postMessage': {
        if (u.role === 'client') return fail('forbidden', 'حساب العميل للاطلاع فقط');
        const t = db.tasks.find((x) => x.id === b.id);
        if (!t) return fail('not_found', 'المهمة غير موجودة');
        if (!sup && !isOn(t, u.name)) return fail('forbidden', 'المحادثة لأصحاب المهمة والمشرفين');
        const text = String(b.text || '').trim().slice(0, 1500);
        if (!text) return fail('bad_value', 'اكتب الرسالة أولًا');
        db.chat.push({ at: new Date().toISOString(), id: t.id, by: u.name, text });
        log(u.name, 'رسالة', t.id, 'المحادثة', '', text.slice(0, 120));
        bump();
        return { ok: true, id: t.id, messages: db.chat.filter((m) => m.id === t.id), version: db.ver };
      }
      case 'users': {
        if (!sup) return fail('forbidden', 'للمشرفين فقط');
        return { ok: true, users: db.users.map(({ name, title, role, active, mustChange, lastLogin, phone }) => ({ name, title, role, active, mustChange, lastLogin, phone: phone || '', devices: 0 })) };
      }
      case 'setPhone': {
        const d = String(b.phone || '').replace(/\D/g, '').replace(/^0/, '966');
        u.phone = d; save();
        return { ok: true, name: u.name, phone: d };
      }
      case 'resetPassword': {
        if (!sup) return fail('forbidden', 'للمشرفين فقط');
        const x = db.users.find((v) => v.name === b.name);
        if (!x) return fail('not_found', 'العضو غير موجود');
        x.pw = 'demo'; x.mustChange = true; save();
        return { ok: true, name: x.name, temp: 'demo' };
      }
      case 'saveUser': {
        if (!sup) return fail('forbidden', 'للمشرفين فقط');
        let x = db.users.find((v) => v.name === b.name);
        if (!x) { x = { name: b.name, title: b.title, role: b.role || 'member', pw: 'demo', mustChange: true, active: true, lastLogin: '' }; db.users.push(x); bump(); return { ok: true, temp: 'demo' }; }
        Object.assign(x, { title: b.title || x.title, role: b.role || x.role, active: b.active !== false }); bump();
        return { ok: true, temp: '' };
      }
    }
    return fail('bad_action', 'طلب غير معروف');
  }
  // copies in and out, like a real network: the page must never hold the backend's own objects
  const isolated = async (action, b) => structuredClone(await route(action, structuredClone(b || {})));
  return { route: isolated, reset: () => { localStorage.removeItem(KEY); db = null; } };
})();

export const resetDemo = () => demo.reset();
