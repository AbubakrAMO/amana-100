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
  const KEY = 'a100.demo.v5';
  let db = null;
  const fail = (code, message) => ({ ok: false, error: code, message });
  const hashId = (s) => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);

  function seed(d, v4 = {}) {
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
      return extra({ tasks: d.tasks, approvals: d.approvals, team: d.team, users, activity, chat, ver: String(Date.now()) }, v4, sup);
    }
    return extra({ tasks: d.tasks, approvals: d.approvals, team: d.team, users, activity, chat: [], ver: String(Date.now()) }, v4, sup);
  }
  /** v4 preview data: ideas in galaxies, the archive, inspiration and a few tasks waiting for an owner */
  function extra(db0, v4, sup) {
    const t0 = today();
    (v4.openTasks || []).forEach((s, i) => {
      const letter = LETTER[s.phase] || 'N';
      const n = Math.max(0, ...db0.tasks.map((x) => (x.id.match(/^([A-Z]+)(\d+)$/) || [])).filter((m) => m[1] === letter).map((m) => +m[2])) + 1;
      db0.tasks.push({ id: letter + n, phase: s.phase, assignee: '', role: '', title: s.title, priority: s.priority, due: addDays(t0, 5 + i * 2), publish: '', needs: '', status: 'لم تبدأ', notes: s.notes || '', supNote: '', with: '', createdBy: sup });
    });
    return { ...db0, ideas: v4.ideas || [], links: v4.links || [], projects: [],
      resources: (v4.resources || []).map((r, i) => ({ id: i + 1, by: 'ابوبكر محسن', at: new Date(Date.now() - i * 3600e3).toISOString(), ...r })) };
  }
  async function load() {
    if (db) return db;
    try { db = JSON.parse(localStorage.getItem(KEY)); } catch { db = null; }
    if (!db) {
      const r = await fetch('data/demo.json', { cache: 'no-store' });
      const v4 = await fetch('data/demo-v4.json', { cache: 'no-store' }).then((x) => (x.ok ? x.json() : {})).catch(() => ({}));
      db = seed(await r.json(), v4);
      save();
    }
    return db;
  }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch { /* ignore */ } };
  const bump = () => { db.ver = String(Date.now()); save(); };
  const lists = () => ({
    status: ['لم تبدأ', 'قيد التنفيذ', 'مراجعة واعتماد', 'منجزة', 'ملغاة'],
    ideaStatus: ['جديدة', 'قيد الدراسة', 'معتمدة', 'مؤجلة', 'ملغاة'],
    projectStatus: ['نشط', 'مكتمل', 'مؤرشف', 'ملغي'],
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
  const normRep = (r) => [...new Set(String(r || '').replace(/[^0-6]/g, ''))].sort().join('');
  const LABEL = { repeat: 'التكرار', supNote: 'ملاحظات المشرف', with: 'المشاركون', phase: 'المرحلة', assignee: 'المسؤول', title: 'المهمة', priority: 'الأولوية', due: 'موعد التسليم', publish: 'موعد النشر', needs: 'يحتاج إلى', status: 'الحالة', notes: 'الملاحظات' };
  const me = (token) => {
    const name = String(token || '').startsWith('demo.') ? decodeURIComponent(token.slice(5)) : '';
    const u = db.users.find((x) => x.name === name && x.active);
    return u || null;
  };
  const pub = (u) => ({ name: u.name, title: u.title, role: u.role, mustChange: !!u.mustChange, phone: u.phone || '', email: u.email || '', av: String(u.avatar || '').startsWith('data:') ? `i:${u.avatarAt || 1}` : u.avatar || '' });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  async function route(action, b) {
    await load();
    await wait(action === 'ping' ? 60 : 260); // feel like a network
    const av = (u) => (String(u.avatar || '').startsWith('data:') ? `i:${u.avatarAt || 1}` : u.avatar || '');
    const team = db.users.filter((u) => u.active && u.role !== 'client').map((u) => ({ name: u.name, title: u.title, role: u.role, av: av(u) }));
    switch (action) {
      case 'ping': return { ok: true, version: db.ver };
      case 'public': return {
        ok: true, version: db.ver, scope: 'public', team: team.map(({ name, title }) => ({ name, title })), names: db.users.filter((x) => x.active).map((x) => x.name),
        tasks: db.tasks.filter((t) => !t.archived && !t.repeat).map(({ assignee, role, phase, status, priority, due, publish }) => ({ assignee, role, phase, status, priority, due, publish })),
        approvals: db.approvals.map(({ status, before }) => ({ status, before })), lists: lists(), lastActivity: db.activity[0]?.at || '',
      };
      case 'login': {
        const key = String(b.name || '').trim();
        const u = db.users.find((x) => x.active && (x.name === key || (key.includes('@') && x.email && x.email === key.toLowerCase())));
        if (!u || b.password !== u.pw) return fail('bad_login', 'الاسم أو كلمة المرور غير صحيحة (المعاينة: demo)');
        u.lastLogin = new Date().toISOString(); save();
        return { ok: true, token: 'demo.' + encodeURIComponent(u.name), user: pub(u) };
      }
    }
    const u = me(b.token);
    if (!u) return fail('auth', 'سجّل الدخول أولاً');
    const sup = u.role === 'supervisor';
    switch (action) {
      case 'data': return { ok: true, version: db.ver, scope: 'full', me: pub(u), tasks: sup ? db.tasks : db.tasks.filter((t) => isOn(t, u.name) || (!t.assignee && t.createdBy === u.name)), pub: db.tasks.filter((t) => !t.archived && !t.repeat).map(({ assignee, role, phase, status, priority, due, publish }) => ({ assignee, role, phase, status, priority, due, publish })), projects: db.projects || [], approvals: db.approvals, team, lists: lists(), activity: db.activity.slice(0, 60), threads: threads() };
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
        if (!sup && !isOn(t, u.name) && !(!t.assignee && t.createdBy === u.name)) return fail('forbidden', 'يمكنك تعديل مهامك فقط');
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
        if ('repeat' in patch) patch.repeat = normRep(patch.repeat);
        for (const k of Object.keys(patch)) {
          if (!sup && k === 'assignee') return fail('forbidden', 'نقل المهمة للمشرفين فقط');
          if (String(patch[k]) === String(t[k] ?? '')) continue;
          log(u.name, 'تعديل', t.id, LABEL[k] || k, t[k], patch[k]);
          const wasRep = !!t.repeat;
          t[k] = patch[k];
          if (k === 'repeat' && !wasRep) t.repeatSince = '';
          if (k === 'assignee') t.role = db.users.find((x) => x.name === patch[k])?.title || t.role;
          // a recurring task drops its due date (never late) and comes back from «منجزة»
          if (k === 'repeat' && t.repeat) { t.due = ''; t.doneAt = ''; if (t.status === 'منجزة') t.status = 'قيد التنفيذ'; t.days = t.days || {}; }
          if (k === 'repeat') t.repeatSince = !t.repeat ? '' : t.repeatSince || today();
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
        const open = s.open === true || (sup && 'assignee' in s && !s.assignee);
        const assignee = open ? '' : sup ? s.assignee || u.name : u.name;
        const w = sup ? [...new Set((Array.isArray(s.with) ? s.with : String(s.with || '').split(/[،,]/)).map((x) => x.trim()).filter((x) => x && x !== assignee))].join('، ') : '';
        const t = { id: letter + n, phase: s.phase, assignee, role: db.users.find((x) => x.name === assignee)?.title || '', title: s.title.trim(), priority: s.priority || '2 - مهمة', due: normRep(s.repeat) ? '' : s.due || '', publish: s.publish || '', needs: s.needs || '', status: s.status || 'لم تبدأ', notes: s.notes || '', supNote: sup ? String(s.supNote || '').trim() : '', with: w, project: s.project || '', checklist: Array.isArray(s.checklist) ? s.checklist.filter((x) => x && String(x.t || '').trim()).map((x) => ({ t: String(x.t).trim(), d: !!x.d })) : [], createdBy: u.name, repeat: normRep(s.repeat), repeatSince: normRep(s.repeat) ? today() : '', days: {} };
        db.tasks.push(t);
        log(u.name, 'إضافة', t.id, 'المهمة', '', t.title);
        bump();
        return { ok: true, task: t, version: db.ver };
      }
      case 'setAvatar': {
        const who = b.name || u.name;
        if (who !== u.name && !sup) return fail('forbidden', 'تغيّر صورتك أنت فقط');
        const x = db.users.find((y) => y.name === who);
        if (!x) return fail('not_found', 'العضو غير موجود');
        const v = String(b.avatar || '');
        if (v && !(/^e:.{1,16}$/u.test(v) || (/^data:image\/(jpeg|png|webp);base64,/.test(v) && v.length <= 90000))) return fail('bad_value', 'الصورة غير صالحة أو كبيرة. جرّب صورة أخرى');
        x.avatar = v; x.avatarAt = Math.floor(Date.now() / 1000);
        log(u.name, 'صورة', who, !v ? 'إزالة' : v.startsWith('e:') ? 'رمز' : 'صورة', '', '');
        bump();
        return { ok: true, av: av(x), version: db.ver };
      }
      case 'faces': {
        const want = Array.isArray(b.names) ? b.names : null;
        const faces = {};
        for (const x of db.users) if (String(x.avatar || '').startsWith('data:') && (!want || want.includes(x.name))) faces[x.name] = x.avatar;
        return { ok: true, faces };
      }
      case 'dayTask': {
        if (u.role === 'client') return fail('forbidden', 'حساب العميل للعرض فقط');
        const t = db.tasks.find((x) => x.id === b.id);
        if (!t) return fail('not_found', 'المهمة غير موجودة');
        if (!sup && !isOn(t, u.name)) return fail('forbidden', 'يمكنك تعديل مهامك فقط');
        if (!t.repeat) return fail('bad_value', 'هذه المهمة ليست متكررة');
        const st = b.state || '';
        const day = b.day || today();
        if (day < addDays(today(), -14)) return fail('bad_date', 'يمكن تسجيل آخر أسبوعين فقط');
        if (day > addDays(today(), st === 'done' ? 0 : 7)) return fail('bad_date', 'لا يمكن تسجيل إنجاز يوم لم يأتِ بعد');
        t.days = t.days || {};
        const cur = t.days[day]?.s || '';
        if (cur === st) return { ok: true, task: { ...t }, version: db.ver };
        if (st) t.days[day] = { s: st, by: u.name, at: new Date().toISOString(), why: String(b.why || '').slice(0, 200) }; else delete t.days[day];
        const L = { done: 'أُنجزت', skip: 'مستبعدة', '': '' };
        log(u.name, 'يومي', t.id, day, L[cur], L[st]);
        bump();
        return { ok: true, task: { ...t }, version: db.ver };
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
        return { ok: true, users: db.users.map(({ name, title, role, active, mustChange, lastLogin, phone, email }) => ({ name, title, role, active, mustChange, lastLogin, phone: phone || '', email: email || '', devices: 0 })) };
      }
      case 'setEmail': {
        const who = b.name || u.name;
        if (who !== u.name && !sup) return fail('forbidden', 'تعدّل إيميلك فقط');
        const x = db.users.find((y) => y.name === who);
        if (!x) return fail('not_found', 'العضو غير موجود');
        const e = String(b.email || '').trim().toLowerCase();
        if (e && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) return fail('bad_value', 'اكتب إيميلاً صحيحاً مثل name@example.com');
        if (e && db.users.some((y) => y.email === e && y.name !== who)) return fail('bad_value', 'هذا الإيميل مسجّل لعضو آخر');
        x.email = e; save();
        return { ok: true, name: x.name, email: e };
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
    // ---------- v4: idea space, projects, inspiration, archive
    const ideaOf = (id) => db.ideas.find((x) => x.id === id && !x.deleted);
    // a project archives with its live tasks; restoring brings back those archived with it (same stamp)
    const projArch = (pj, on, at) => {
      if (on && !pj.archived) { pj.archived = at; db.tasks.forEach((t) => { if (t.project === pj.id && !t.archived) t.archived = at; }); }
      else if (!on && pj.archived) { db.tasks.forEach((t) => { if (t.project === pj.id && t.archived === pj.archived) t.archived = ''; }); pj.archived = ''; }
    };
    const linkOnce = (a, c, label) => { if (!db.links.some((l) => (l.a === a && l.b === c) || (l.a === c && l.b === a))) db.links.push({ id: Math.max(0, ...db.links.map((l) => l.id)) + 1, a, b: c, label, by: u.name }); };
    switch (action) {
      case 'mind': return { ok: true, ideas: db.ideas.filter((x) => !x.deleted), links: db.links, pos: {} };
      case 'saveIdea': {
        if (u.role === 'client') return fail('forbidden', 'حساب العميل للاطلاع فقط');
        const s = b.idea || {};
        let d = s.id ? db.ideas.find((x) => x.id === s.id) : null;
        if (d && d.by !== u.name && !sup) return fail('forbidden', 'تعدّل أفكارك فقط');
        if (!String(s.title ?? d?.title ?? '').trim()) return fail('bad_value', 'اكتب الفكرة أولاً');
        if ('status' in s && !sup && s.status !== (d?.status || 'جديدة')) return fail('forbidden', 'حالة الفكرة يقرّرها المشرف');
        const at = new Date().toISOString();
        if (!d) { d = { id: 'd' + Date.now().toString(36), title: '', body: '', color: '', x: 0, y: 0, by: u.name, cat: '', status: 'جديدة', sparks: [], project: '', task: '', at, updatedAt: at }; db.ideas.push(d); log(u.name, 'فكرة', d.id, 'إضافة', '', s.title); }
        for (const k of ['title', 'body', 'color', 'x', 'y', 'cat', 'status', 'project']) if (k in s) d[k] = typeof s[k] === 'string' ? s[k].trim() : s[k];
        d.updatedAt = at; bump();
        return { ok: true, idea: { ...d }, version: db.ver };
      }
      case 'deleteIdea': {
        const d = ideaOf(b.id);
        if (!d) return fail('not_found', 'الفكرة غير موجودة');
        if (d.by !== u.name && !sup) return fail('forbidden', 'تحذف أفكارك فقط');
        d.deleted = true; db.links = db.links.filter((l) => l.a !== 'i:' + d.id && l.b !== 'i:' + d.id); bump();
        return { ok: true, version: db.ver };
      }
      case 'sparkIdea': {
        if (u.role === 'client') return fail('forbidden', 'حساب العميل للاطلاع فقط');
        const d = ideaOf(b.id);
        if (!d) return fail('not_found', 'الفكرة غير موجودة');
        d.sparks = d.sparks.includes(u.name) ? d.sparks.filter((n) => n !== u.name) : [...d.sparks, u.name]; bump();
        return { ok: true, idea: { ...d }, version: db.ver };
      }
      case 'saveLink': {
        if (u.role === 'client') return fail('forbidden', 'حساب العميل للاطلاع فقط');
        if (!b.a || !b.b || b.a === b.b) return fail('bad_value', 'ربط غير صالح');
        const l = db.links.find((x) => (x.a === b.a && x.b === b.b) || (x.a === b.b && x.b === b.a));
        if (l) l.label = String(b.label || ''); else linkOnce(b.a, b.b, String(b.label || ''));
        bump();
        return { ok: true, id: (l || db.links[db.links.length - 1]).id, version: db.ver };
      }
      case 'deleteLink': {
        const i = db.links.findIndex((l) => l.id === +b.id && (sup || l.by === u.name));
        if (i < 0) return fail('forbidden', 'تحذف روابطك فقط');
        db.links.splice(i, 1); bump();
        return { ok: true, version: db.ver };
      }
      case 'saveProject': {
        if (!sup) return fail('forbidden', 'المشاريع يديرها المشرفون');
        const s = b.project || {};
        let pj = db.projects.find((x) => x.id === s.id);
        if (!pj) { pj = { id: 'P' + (db.projects.length + 1), name: '', descr: '', color: '', owner: '', status: 'نشط', sort: db.projects.length + 1 }; db.projects.push(pj); }
        Object.assign(pj, { name: s.name ?? pj.name, descr: s.descr ?? pj.descr, color: s.color ?? pj.color, owner: s.owner ?? pj.owner, status: s.status || pj.status });
        projArch(pj, pj.status === 'مؤرشف', new Date().toISOString());
        bump();
        return { ok: true, project: { ...pj }, version: db.ver };
      }
      case 'archive': {
        if (!sup) return fail('forbidden', 'الأرشفة للمشرفين');
        const on = b.on !== false, at = new Date().toISOString(), verb = on ? 'أرشفة' : 'استرجاع';
        if (b.kind === 'task') {
          const t = db.tasks.find((x) => x.id === b.id);
          if (!t) return fail('not_found', 'المهمة غير موجودة');
          const tree = new Set([t.id]);
          for (let grew = true; grew;) { grew = false; for (const x of db.tasks) if (x.parent && tree.has(x.parent) && !tree.has(x.id)) { tree.add(x.id); grew = true; } }
          const was = t.archived;
          for (const x of db.tasks) if (tree.has(x.id)) { if (on && !x.archived) x.archived = at; else if (!on && was && x.archived === was) x.archived = ''; }
          log(u.name, verb, t.id, 'المهمة', '', t.title);
        } else if (b.kind === 'project') {
          const pj = (db.projects || []).find((x) => x.id === b.id);
          if (!pj) return fail('not_found', 'المشروع غير موجود');
          pj.status = on ? 'مؤرشف' : pj.status === 'مؤرشف' ? 'نشط' : pj.status;
          projArch(pj, on, at);
          log(u.name, verb, pj.id, 'المشروع', '', pj.name);
        } else if (b.kind === 'idea') {
          const d = ideaOf(b.id);
          if (!d) return fail('not_found', 'الفكرة غير موجودة');
          d.archived = on ? d.archived || at : '';
          log(u.name, verb, d.id, 'الفكرة', '', d.title);
        } else return fail('bad_value', 'نوع غير معروف');
        bump();
        return { ok: true, version: db.ver };
      }
      case 'ideaToTask': case 'ideaToProject': {
        if (!sup) return fail('forbidden', 'للمشرفين فقط');
        const d = ideaOf(b.id);
        if (!d) return fail('not_found', 'الفكرة غير موجودة');
        if (action === 'ideaToTask') {
          const r = await route('addTask', { token: b.token, task: { title: d.title, notes: d.body, phase: b.phase || 'أفكار مقترحة', assignee: b.assignee || '', due: b.due || '', priority: b.priority || '3 - مقترحة' } });
          if (r.ok) { d.task = r.task.id; d.status = 'معتمدة'; linkOnce('i:' + d.id, 't:' + r.task.id, 'صارت مهمة'); bump(); }
          return r;
        }
        const r = await route('saveProject', { token: b.token, project: { name: d.title, descr: d.body, color: b.color || '', owner: b.owner || '' } });
        if (r.ok) { d.project = r.project.id; d.status = 'معتمدة'; linkOnce('i:' + d.id, 'p:' + r.project.id, 'صارت مشروعاً'); bump(); }
        return r;
      }
      case 'resources': return { ok: true, items: db.resources.filter((r) => !r.deleted && (r.kind || 'link') === (b.kind || 'link')) };
      case 'saveResource': {
        const s = b.item || {};
        let r = s.id ? db.resources.find((x) => x.id === +s.id && !x.deleted) : null;
        const kind = r?.kind || s.kind || 'link';
        if (u.role === 'client') return fail('forbidden', 'حساب العميل للاطلاع فقط');
        if (!sup && (kind !== 'inspo' || (r && r.by !== u.name))) return fail('forbidden', kind === 'inspo' ? 'تعدّل ما أضفته فقط' : 'هذا القسم يديره المشرفون');
        if (!String(s.title || '').trim()) return fail('bad_value', 'اكتب العنوان');
        if (!r) { r = { id: Math.max(0, ...db.resources.map((x) => x.id)) + 1, by: u.name, at: new Date().toISOString(), kind }; db.resources.unshift(r); }
        Object.assign(r, { title: s.title.trim(), url: (s.url || '').trim(), category: s.category || 'أخرى', body: s.body || '', pinned: sup ? !!s.pinned : !!r.pinned, thumb: s.thumb ?? r.thumb ?? '' });
        bump();
        return { ok: true, item: { ...r }, version: db.ver };
      }
      case 'deleteResource': {
        const r = db.resources.find((x) => x.id === +b.id && !x.deleted && (sup || (x.kind === 'inspo' && x.by === u.name)));
        if (!r) return fail('not_found', 'العنصر غير موجود أو لا تملك حذفه');
        r.deleted = true; bump();
        return { ok: true, version: db.ver };
      }
    }
    return fail('bad_action', 'طلب غير معروف');
  }
  // copies in and out, like a real network: the page must never hold the backend's own objects
  const isolated = async (action, b) => structuredClone(await route(action, structuredClone(b || {})));
  return { route: isolated, reset: () => { localStorage.removeItem(KEY); db = null; } };
})();

export const resetDemo = () => demo.reset();
