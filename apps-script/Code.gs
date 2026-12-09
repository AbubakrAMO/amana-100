/**
 * غرفة عمليات المئوية: خادم الشيت (Google Apps Script)
 * ------------------------------------------------------------------
 * يربط موقع المهام بجوجل شيت «مئوية العمل البلدي» في الاتجاهين:
 *   - الموقع يقرا المهام والاعتمادات والفريق من الشيت.
 *   - أي تعديل من الموقع يتكتب في الشيت فوراً، وأي تعديل في الشيت يظهر في الموقع خلال ثواني.
 *
 * التركيب (مرة واحدة، من حساب صاحب الشيت):
 *   1) من الشيت: Extensions › Apps Script، امسح الموجود والصق الملف ده كله، واحفظ.
 *   2) شغّل الدالة setup مرة (أو من قائمة «غرفة العمليات» في الشيت بعد ما تعمل Refresh).
 *      هتطلع كلمات مرور مؤقتة لكل أعضاء الفريق: ادّي كل واحد بتاعه.
 *   3) Deploy › New deployment › Web app:
 *        Execute as: Me      Who has access: Anyone
 *      وانسخ الرابط اللي بيخلص بـ /exec وحطه في assets/js/config.js في الموقع (API_URL).
 *   4) لو عدّلت الكود بعد كده: Deploy › Manage deployments › Edit › Version: New version.
 */

const CFG = {
  TASKS: 'المهام الرئيسية',
  APPROVALS: 'الاعتمادات والموافقات',
  SUMMARY: 'ملخص المشروع',
  USERS: '_المستخدمين',
  LOG: 'سجل النشاط',
  HEADER_ROW: 3,                                   // صف العناوين في ورقتي المهام والاعتمادات
  SUPERVISORS: ['افنان حيات', 'سعود', 'خالد'],    // صلاحية كاملة (أول مرة بس؛ بعد كده من صفحة الإدارة)
  PUBLIC_NAMES: true,                              // الصفحة الرئيسية العامة تعرض أسماء الفريق؟
  TOKEN_DAYS: 30,                                  // مدة بقاء الدخول
  MIN_PASSWORD: 6,
  CHAT: 'محادثات المهام',                          // ورقة رسائل المهام (تُنشأ تلقائياً)
  SITE_URL: '',                                    // رابط الموقع بعد النشر: يظهر في رسائل كلمات المرور
  RENAMES: { 'سعودي': 'سعود' },                    // تصحيح أسماء في الشيت كله (يشتغل مع «إعداد / تحديث الشيت»)
  CEREMONY: { from: 'DATE(2026,12,31)', to: 'DATE(2027,1,8)', textFrom: '31 ديسمبر 2026', textTo: '8 يناير 2027' },
};

// مفاتيح أعمدة المهام: [المفتاح، أول كلمات العنوان في الشيت]
const T_FIELDS = [
  ['id', 'الرقم'], ['phase', 'المرحلة'], ['assignee', 'الموظف'], ['role', 'الدور'], ['title', 'المهمة'],
  ['priority', 'الأولوية'], ['due', 'موعد التسليم'], ['publish', 'موعد النشر'], ['needs', 'يحتاج'],
  ['status', 'الحالة'], ['notes', 'ملاحظات'], ['late', 'متأخرة'], ['left', 'أيام متبقية'],
  ['supNote', 'ملاحظات المشرف'], ['with', 'مشاركون'],
];
// أعمدة جديدة يضيفها السكربت لو مش موجودة (بعد آخر عمود)
const OPTIONAL_T = ['supNote', 'with'];
const A_FIELDS = [['item', 'المطلوب'], ['before', 'مطلوب قبل'], ['blocks', 'يوقف'], ['owner', 'المسؤول'], ['status', 'الحالة'], ['notes', 'ملاحظات']];
const LABELS = {
  phase: 'المرحلة', assignee: 'المسؤول', title: 'المهمة', priority: 'الأولوية', due: 'موعد التسليم',
  publish: 'موعد النشر', needs: 'يحتاج إلى', status: 'الحالة', notes: 'الملاحظات',
  item: 'المطلوب', before: 'مطلوب قبل', blocks: 'يوقف', owner: 'المسؤول',
  supNote: 'ملاحظات المشرف', with: 'المشاركون',
};
const EDIT_MEMBER = ['phase', 'title', 'priority', 'due', 'publish', 'needs', 'status', 'notes'];
const EDIT_SUPERVISOR = EDIT_MEMBER.concat(['assignee', 'with', 'supNote']);
const DATE_FIELDS = ['due', 'publish', 'before'];
const DEFAULT_LISTS = {
  status: ['لم تبدأ', 'قيد التنفيذ', 'مراجعة واعتماد', 'منجزة'],
  priority: ['1 - حرجة', '2 - مهمة', '3 - مقترحة'],
  phase: ['تجهيز', '1. التشويق', '2. الإعلان', '3. الحكاية', '4. يوم الحفل', '5. الإرث', 'أفكار مقترحة'],
  approval: ['معلّق', 'تم الاعتماد', 'مرفوض/يحتاج تعديل'],
};
const PHASE_LETTER = { 'تجهيز': 'A', '1. التشويق': 'B', '2. الإعلان': 'C', '3. الحكاية': 'D', '4. يوم الحفل': 'E', '5. الإرث': 'F', 'أفكار مقترحة': 'G' };
const U_HEAD = ['الاسم', 'المسمى الوظيفي', 'الصلاحية', 'salt', 'hash', 'تغيير كلمة المرور', 'آخر دخول', 'نشط'];
const ROLES = ['member', 'supervisor', 'client'];

/* ============================== HTTP ============================== */

function doGet(e) {
  const action = (e && e.parameter && e.parameter.action) || 'public';
  return respond_(() => {
    if (action === 'ping') return { ok: true, version: version_() };
    if (action === 'public') return publicData_();
    throw err_('bad_action', 'طلب غير معروف');
  });
}

function doPost(e) {
  let body = {};
  try { body = JSON.parse((e && e.postData && e.postData.contents) || '{}'); } catch (x) { return json_({ ok: false, error: 'bad_json' }); }
  const routes = {
    ping: () => ({ ok: true, version: version_() }),
    public: publicData_,
    login: login_,
    setPassword: setPassword_,
    data: data_,
    updateTask: updateTask_,
    addTask: addTask_,
    deleteTask: deleteTask_,
    updateApproval: updateApproval_,
    users: users_,
    saveUser: saveUser_,
    resetPassword: resetPassword_,
    thread: thread_,
    postMessage: postMessage_,
  };
  return respond_(() => {
    const fn = routes[body.action];
    if (!fn) throw err_('bad_action', 'طلب غير معروف');
    return fn(body);
  });
}

function respond_(fn) {
  try { return json_(fn()); }
  catch (x) { return json_({ ok: false, error: x.code || 'server', message: String((x && x.message) || x) }); }
}
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function err_(code, msg) { const e = new Error(msg); e.code = code; return e; }

/* ============================== helpers ============================== */

function ss_() { return SpreadsheetApp.getActive(); }
function tz_() { return ss_().getSpreadsheetTimeZone() || 'Asia/Riyadh'; }
function sheet_(name) {
  const s = ss_().getSheetByName(name);
  if (!s) throw err_('no_sheet', 'لم يتم العثور على ورقة «' + name + '» في الشيت');
  return s;
}
function str_(v, tz) {
  if (v instanceof Date) return Utilities.formatDate(v, tz || tz_(), 'yyyy-MM-dd');
  return v == null ? '' : String(v).trim();
}
function norm_(v) { return v == null ? '' : String(v).trim(); }
/** نص آمن للكتابة في خلية: يمنع تحوله لمعادلة */
function safe_(v) {
  const s = norm_(v).slice(0, 2000);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}
function toDate_(s) {
  s = norm_(s);
  if (!s) return '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw err_('bad_date', 'يجب أن يكون التاريخ بالصيغة 2027-01-08');
  return Utilities.parseDate(s, tz_(), 'yyyy-MM-dd');
}
function colMap_(sh, defs) {
  const width = Math.max(sh.getLastColumn(), defs.length);
  const head = sh.getRange(CFG.HEADER_ROW, 1, 1, width).getValues()[0].map(norm_);
  const map = {};
  defs.forEach((d, i) => {
    const idx = head.findIndex(h => h && h.indexOf(d[1]) === 0);
    map[d[0]] = idx >= 0 ? idx + 1 : (OPTIONAL_T.indexOf(d[0]) >= 0 ? 0 : i + 1);
  });
  return map;
}
function listFrom_(sh, row, col, fallback) {
  try {
    const dv = sh.getRange(row, col).getDataValidation();
    if (dv && dv.getCriteriaType() === SpreadsheetApp.DataValidationCriteria.VALUE_IN_LIST) {
      const v = dv.getCriteriaValues()[0];
      if (v && v.length) return v.map(norm_).filter(Boolean);
    }
  } catch (x) { /* fall back */ }
  return fallback.slice();
}

/* ============================== version + cache ============================== */

function version_() { return PropertiesService.getScriptProperties().getProperty('ver') || '1'; }
function bump_() { PropertiesService.getScriptProperties().setProperty('ver', String(Date.now())); }
function cacheGet_(k) { try { const v = CacheService.getScriptCache().get(k); return v ? JSON.parse(v) : null; } catch (x) { return null; } }
function cachePut_(k, o, sec) { try { CacheService.getScriptCache().put(k, JSON.stringify(o), sec || 300); } catch (x) { /* too big: skip */ } }

/* ============================== users + auth ============================== */

function usersSheet_() {
  let s = ss_().getSheetByName(CFG.USERS);
  if (!s) {
    s = ss_().insertSheet(CFG.USERS);
    s.getRange(1, 1, 1, U_HEAD.length).setValues([U_HEAD]).setFontWeight('bold');
    s.setFrozenRows(1);
    s.hideSheet();
  }
  return s;
}
function readUsers_() {
  const s = usersSheet_();
  const n = s.getLastRow() - 1;
  if (n < 1) return [];
  return s.getRange(2, 1, n, U_HEAD.length).getValues().map((r, i) => ({
    row: i + 2,
    name: norm_(r[0]), title: norm_(r[1]), role: ROLES.indexOf(norm_(r[2])) >= 0 ? norm_(r[2]) : 'member',
    salt: norm_(r[3]), hash: norm_(r[4]),
    mustChange: r[5] === true || norm_(r[5]).toUpperCase() === 'TRUE',
    lastLogin: r[6] instanceof Date ? r[6].toISOString() : '',
    active: !(r[7] === false || norm_(r[7]).toUpperCase() === 'FALSE'),
  })).filter(u => u.name);
}
function findUser_(name) { name = norm_(name); return readUsers_().find(u => u.name === name) || null; }
function pubUser_(u) { return { name: u.name, title: u.title, role: u.role, mustChange: u.mustChange }; }

function secret_() {
  const p = PropertiesService.getScriptProperties();
  let s = p.getProperty('secret');
  if (!s) { s = Utilities.getUuid() + Utilities.getUuid(); p.setProperty('secret', s); }
  return s;
}
function hash_(salt, pw) {
  let h = salt + '|' + pw;
  for (let i = 0; i < 200; i++) {
    h = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, h, Utilities.Charset.UTF_8));
  }
  return h;
}
function sig_(body) { return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(body, secret_())); }
function sign_(u) {
  const body = Utilities.base64EncodeWebSafe(JSON.stringify({ n: u.name, s: u.hash.slice(0, 12), e: Date.now() + CFG.TOKEN_DAYS * 864e5 }), Utilities.Charset.UTF_8);
  return body + '.' + sig_(body);
}
function auth_(token, roles) {
  const parts = norm_(token).split('.');
  if (parts.length !== 2 || sig_(parts[0]) !== parts[1]) throw err_('auth', 'يرجى تسجيل الدخول أولًا');
  let p;
  try { p = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(parts[0], Utilities.Charset.UTF_8)).getDataAsString('UTF-8')); }
  catch (x) { throw err_('auth', 'يرجى تسجيل الدخول أولًا'); }
  if (!p.e || p.e < Date.now()) throw err_('auth', 'انتهت الجلسة، يرجى تسجيل الدخول مجددًا');
  const u = findUser_(p.n);
  if (!u || !u.active || u.hash.slice(0, 12) !== p.s) throw err_('auth', 'الجلسة غير صالحة، يرجى تسجيل الدخول مجددًا');
  if (roles && roles.indexOf(u.role) < 0) throw err_('forbidden', 'هذا الإجراء متاح للمشرفين فقط');
  return u;
}
function tempPassword_() {
  const a = 'abcdefghjkmnpqrstuvwxyz23456789';
  let s = '';
  for (let i = 0; i < 8; i++) s += a.charAt(Math.floor(Math.random() * a.length));
  return s.slice(0, 4) + '-' + s.slice(4);
}

function login_(b) {
  const name = norm_(b.name), pw = String(b.password || '');
  const cache = CacheService.getScriptCache();
  const fk = 'fail:' + name;
  const fails = Number(cache.get(fk) || 0);
  if (fails >= 8) throw err_('locked', 'محاولات خاطئة كثيرة. يرجى الانتظار 10 دقائق ثم المحاولة مجددًا');
  const u = findUser_(name);
  if (!u || !u.active || !u.hash || hash_(u.salt, pw) !== u.hash) {
    cache.put(fk, String(fails + 1), 600);
    Utilities.sleep(300);
    throw err_('bad_login', 'الاسم أو كلمة المرور غير صحيحة');
  }
  cache.remove(fk);
  usersSheet_().getRange(u.row, 7).setValue(new Date());
  return { ok: true, token: sign_(u), user: pubUser_(u) };
}

function setPassword_(b) {
  const u = auth_(b.token);
  if (hash_(u.salt, String(b.old || '')) !== u.hash) throw err_('bad_login', 'كلمة المرور الحالية غير صحيحة');
  const pw = String(b.password || '');
  if (pw.length < CFG.MIN_PASSWORD) throw err_('weak', 'يجب ألا تقل كلمة المرور عن ' + CFG.MIN_PASSWORD + ' أحرف');
  const salt = Utilities.getUuid();
  const hash = hash_(salt, pw);
  usersSheet_().getRange(u.row, 4, 1, 3).setValues([[salt, hash, false]]);
  u.salt = salt; u.hash = hash; u.mustChange = false;
  return { ok: true, token: sign_(u), user: pubUser_(u) };
}

/* ============================== reading ============================== */

function tasksCtx_() {
  const sh = sheet_(CFG.TASKS);
  const cm = colMap_(sh, T_FIELDS);
  const tz = tz_();
  const last = sh.getLastRow();
  const n = Math.max(0, last - CFG.HEADER_ROW);
  const width = Math.max(sh.getLastColumn(), 13);
  const vals = n ? sh.getRange(CFG.HEADER_ROW + 1, 1, n, width).getValues() : [];
  const tasks = [];
  vals.forEach((r, i) => {
    const id = str_(r[cm.id - 1], tz);
    if (!id) return;
    const t = { row: CFG.HEADER_ROW + 1 + i };
    T_FIELDS.forEach(f => { if (f[0] !== 'late' && f[0] !== 'left') t[f[0]] = cm[f[0]] ? str_(r[cm[f[0]] - 1], tz) : ''; });
    if (!t.status) t.status = 'لم تبدأ';
    tasks.push(t);
  });
  return { sh, cm, tz, tasks };
}
function cleanTask_(t) { const o = Object.assign({}, t); delete o.row; return o; }
function withList_(t) { return norm_(t.with).split(/[،,]/).map(norm_).filter(Boolean); }
function isOn_(t, name) { return t.assignee === name || withList_(t).indexOf(name) >= 0; }
/** يضيف أعمدة «ملاحظات المشرف» و«مشاركون» لو مش موجودة، ويرجّع سياق المهام */
function tasksCtxW_() {
  let ctx = tasksCtx_();
  const missing = OPTIONAL_T.filter(k => !ctx.cm[k]);
  if (missing.length) {
    let col = ctx.sh.getLastColumn();
    missing.forEach(k => {
      col += 1;
      const head = T_FIELDS.filter(f => f[0] === k)[0][1];
      ctx.sh.getRange(CFG.HEADER_ROW, col).setValue(head).setFontWeight('bold');
    });
    ctx = tasksCtx_();
  }
  return ctx;
}

function approvalsCtx_() {
  const sh = ss_().getSheetByName(CFG.APPROVALS);
  if (!sh) return { sh: null, cm: {}, items: [] };
  const cm = colMap_(sh, A_FIELDS);
  const tz = tz_();
  const last = sh.getLastRow();
  const n = Math.max(0, last - CFG.HEADER_ROW);
  const vals = n ? sh.getRange(CFG.HEADER_ROW + 1, 1, n, Math.max(sh.getLastColumn(), 6)).getValues() : [];
  const items = [];
  vals.forEach((r, i) => {
    const item = str_(r[cm.item - 1], tz);
    if (!item) return;
    const a = { row: CFG.HEADER_ROW + 1 + i };
    A_FIELDS.forEach(f => { a[f[0]] = str_(r[cm[f[0]] - 1], tz); });
    if (!a.status) a.status = 'معلّق';
    items.push(a);
  });
  return { sh, cm, tz, items };
}

function lists_() {
  const sh = sheet_(CFG.TASKS);
  const cm = colMap_(sh, T_FIELDS);
  const r = CFG.HEADER_ROW + 1;
  const ap = ss_().getSheetByName(CFG.APPROVALS);
  return {
    status: listFrom_(sh, r, cm.status, DEFAULT_LISTS.status),
    priority: listFrom_(sh, r, cm.priority, DEFAULT_LISTS.priority),
    phase: listFrom_(sh, r, cm.phase, DEFAULT_LISTS.phase),
    approval: ap ? listFrom_(ap, r, colMap_(ap, A_FIELDS).status, DEFAULT_LISTS.approval) : DEFAULT_LISTS.approval,
  };
}

function team_() {
  return readUsers_().filter(u => u.active && u.role !== 'client').map(u => ({ name: u.name, title: u.title, role: u.role }));
}

function logSheet_() {
  let s = ss_().getSheetByName(CFG.LOG);
  if (!s) {
    s = ss_().insertSheet(CFG.LOG);
    s.getRange(1, 1, 1, 7).setValues([['الوقت', 'بواسطة', 'الإجراء', 'رقم المهمة', 'الحقل', 'من', 'إلى']]).setFontWeight('bold');
    s.setFrozenRows(1);
  }
  return s;
}
function log_(by, action, id, field, from, to) {
  try { logSheet_().appendRow([new Date(), safe_(by), safe_(action), safe_(id), safe_(field), safe_(from), safe_(to)]); } catch (x) { /* never block a save */ }
}
function readLog_(n) {
  const s = ss_().getSheetByName(CFG.LOG);
  if (!s) return [];
  const last = s.getLastRow();
  if (last < 2) return [];
  const k = Math.min(n, last - 1);
  const tz = tz_();
  return s.getRange(last - k + 1, 1, k, 7).getValues().reverse().map(r => ({
    at: r[0] instanceof Date ? r[0].toISOString() : norm_(r[0]),
    by: norm_(r[1]), action: norm_(r[2]), id: norm_(r[3]), field: norm_(r[4]), from: str_(r[5], tz), to: str_(r[6], tz),
  }));
}

function publicData_() {
  const v = version_();
  const hit = cacheGet_('pub:' + v);
  if (hit) return hit;
  const team = team_();
  const alias = {};
  team.forEach((m, i) => { alias[m.name] = CFG.PUBLIC_NAMES ? m.name : (m.title + ' ' + (i + 1)); });
  const tasks = tasksCtx_().tasks.map(t => ({
    assignee: alias[t.assignee] || (CFG.PUBLIC_NAMES ? t.assignee : ''), role: t.role, phase: t.phase,
    status: t.status, priority: t.priority, due: t.due, publish: t.publish,
  }));
  const log = readLog_(1);
  const out = {
    ok: true, version: v, scope: 'public',
    team: team.map(m => ({ name: alias[m.name], title: m.title })),
    tasks,
    approvals: approvalsCtx_().items.map(a => ({ status: a.status, before: a.before })),
    lists: lists_(),
    lastActivity: log.length ? log[0].at : '',
  };
  cachePut_('pub:' + v, out, 300);
  return out;
}

function data_(b) {
  const u = auth_(b.token);
  const v = version_();
  let base = cacheGet_('data:' + v);
  if (!base) {
    base = {
      tasks: tasksCtx_().tasks.map(cleanTask_),
      approvals: approvalsCtx_().items,
      team: team_(),
      lists: lists_(),
      activity: readLog_(60),
      threads: threadSummary_(),
    };
    cachePut_('data:' + v, base, 300);
  }
  return Object.assign({ ok: true, version: v, scope: 'full', me: pubUser_(u) }, base);
}

/* ============================== writing ============================== */

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try { return fn(); } finally { lock.releaseLock(); }
}

function validate_(k, v, lists, users) {
  if (k === 'with') {
    const arr = (Array.isArray(v) ? v : norm_(v).split(/[،,]/)).map(norm_).filter(Boolean);
    const out = [];
    arr.forEach(n => {
      if (!users.some(u => u.name === n && u.active)) throw err_('bad_value', 'هذا العضو ليس ضمن الفريق: ' + n);
      if (out.indexOf(n) < 0) out.push(n);
    });
    return out.join('، ');
  }
  v = norm_(v);
  if (k === 'status' && lists.status.indexOf(v) < 0) throw err_('bad_value', 'حالة غير معروفة: ' + v);
  if (k === 'priority' && v && lists.priority.indexOf(v) < 0) throw err_('bad_value', 'أولوية غير معروفة: ' + v);
  if (k === 'phase' && lists.phase.indexOf(v) < 0) throw err_('bad_value', 'مرحلة غير معروفة: ' + v);
  if (k === 'assignee' && !users.some(u => u.name === v && u.active)) throw err_('bad_value', 'هذا العضو ليس ضمن الفريق: ' + v);
  if (k === 'title' && !v) throw err_('bad_value', 'يرجى كتابة اسم المهمة');
  if (DATE_FIELDS.indexOf(k) >= 0 && v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw err_('bad_date', 'يجب أن يكون التاريخ بالصيغة 2027-01-08');
  return v;
}
function cellValue_(k, v) { return DATE_FIELDS.indexOf(k) >= 0 ? toDate_(v) : safe_(v); }

function updateTask_(b) {
  const u = auth_(b.token);
  if (u.role === 'client') throw err_('forbidden', 'حساب العميل للاطلاع فقط');
  return withLock_(() => {
    const ctx = tasksCtxW_();
    const t = ctx.tasks.find(x => x.id === norm_(b.id));
    if (!t) throw err_('not_found', 'حُذفت هذه المهمة أو تغيّر رقمها. يرجى تحديث الصفحة');
    const sup = u.role === 'supervisor';
    if (!sup && !isOn_(t, u.name)) throw err_('forbidden', 'يمكنك تعديل مهامك فقط. تواصل مع المشرف لبقية المهام');
    const allowed = sup ? EDIT_SUPERVISOR : EDIT_MEMBER;
    const patch = b.patch || {}, base = b.base || {};
    const lists = lists_(), users = readUsers_();
    const keys = Object.keys(patch);
    if (!keys.length) return { ok: true, task: cleanTask_(t), version: version_() };
    const conflicts = [];
    keys.forEach(k => {
      if (allowed.indexOf(k) < 0) throw err_('forbidden', 'لا تملك صلاحية تعديل «' + (LABELS[k] || k) + '»');
      patch[k] = validate_(k, patch[k], lists, users);
      if (Object.prototype.hasOwnProperty.call(base, k) && norm_(base[k]) !== norm_(t[k]) && patch[k] !== norm_(t[k])) conflicts.push(k);
    });
    if (keys.indexOf('with') >= 0 || keys.indexOf('assignee') >= 0) {
      const main = keys.indexOf('assignee') >= 0 ? patch.assignee : t.assignee;
      const w = (keys.indexOf('with') >= 0 ? patch.with : norm_(t.with)).split('، ').filter(n => n && n !== main).join('، ');
      if (keys.indexOf('with') >= 0 || w !== norm_(t.with)) { patch.with = w; if (keys.indexOf('with') < 0) keys.push('with'); }
    }
    if (conflicts.length && !b.force) {
      return { ok: false, error: 'conflict', message: 'عدّل شخص آخر هذه المهمة في الوقت نفسه', fields: conflicts, task: cleanTask_(t) };
    }
    keys.forEach(k => {
      if (patch[k] === norm_(t[k])) return;
      ctx.sh.getRange(t.row, ctx.cm[k]).setValue(cellValue_(k, patch[k]));
      if (k === 'assignee') {
        const nu = users.find(x => x.name === patch[k]);
        if (nu && nu.title) ctx.sh.getRange(t.row, ctx.cm.role).setValue(safe_(nu.title));
      }
      log_(u.name, 'تعديل', t.id, LABELS[k] || k, t[k], patch[k]);
      t[k] = patch[k];
    });
    bump_();
    return { ok: true, task: cleanTask_(t), version: version_() };
  });
}

function nextId_(tasks, phase) {
  const letter = PHASE_LETTER[phase] || 'N';
  let max = 0;
  tasks.forEach(t => {
    const m = /^([A-Z]+)(\d+)$/.exec(t.id);
    if (m && m[1] === letter) max = Math.max(max, Number(m[2]));
  });
  return letter + (max + 1);
}

function addTask_(b) {
  const u = auth_(b.token);
  if (u.role === 'client') throw err_('forbidden', 'حساب العميل للاطلاع فقط');
  return withLock_(() => {
    const ctx = tasksCtxW_();
    const lists = lists_(), users = readUsers_();
    const src = b.task || {};
    const t = {};
    ['phase', 'title', 'priority', 'due', 'publish', 'needs', 'notes'].forEach(k => { t[k] = validate_(k, src[k], lists, users); });
    t.status = validate_('status', src.status || lists.status[0], lists, users);
    t.assignee = validate_('assignee', u.role === 'supervisor' ? (src.assignee || u.name) : u.name, lists, users);
    t.with = u.role === 'supervisor' ? validate_('with', src.with || '', lists, users).split('، ').filter(n => n && n !== t.assignee).join('، ') : '';
    t.supNote = u.role === 'supervisor' ? validate_('supNote', src.supNote || '', lists, users) : '';
    const who = users.find(x => x.name === t.assignee);
    t.role = (who && who.title) || '';
    t.id = nextId_(ctx.tasks, t.phase);
    const sh = ctx.sh, cm = ctx.cm;
    let row;
    if (ctx.tasks.length) {
      // insert inside the table (before its last row) so the table, dropdowns and summary ranges all grow with it
      const lastRow = ctx.tasks.reduce((m, x) => Math.max(m, x.row), 0);
      sh.insertRowBefore(lastRow);
      row = lastRow;
      [cm.late, cm.left].forEach(c => {
        const from = sh.getRange(row + 1, c);
        if (from.getFormula()) from.copyTo(sh.getRange(row, c));
      });
    } else {
      row = CFG.HEADER_ROW + 1;
      sh.getRange(row, cm.late).setFormulaR1C1('=IF(AND(R[0]C' + cm.status + '<>"منجزة",R[0]C' + cm.due + '<>"",R[0]C' + cm.due + '<TODAY()),"متأخرة","")');
      sh.getRange(row, cm.left).setFormulaR1C1('=IF(R[0]C' + cm.due + '="","",R[0]C' + cm.due + '-TODAY())');
    }
    ['id', 'phase', 'assignee', 'role', 'title', 'priority', 'due', 'publish', 'needs', 'status', 'notes', 'supNote', 'with'].forEach(k => {
      if (cm[k]) sh.getRange(row, cm[k]).setValue(cellValue_(k, t[k]));
    });
    log_(u.name, 'إضافة', t.id, 'المهمة', '', t.title);
    bump_();
    return { ok: true, task: t, version: version_() };
  });
}

function deleteTask_(b) {
  const u = auth_(b.token, ['supervisor']);
  return withLock_(() => {
    const ctx = tasksCtx_();
    const t = ctx.tasks.find(x => x.id === norm_(b.id));
    if (!t) throw err_('not_found', 'المهمة غير موجودة');
    ctx.sh.deleteRow(t.row);
    log_(u.name, 'حذف', t.id, 'المهمة', t.title, '');
    bump_();
    return { ok: true, version: version_() };
  });
}

function updateApproval_(b) {
  const u = auth_(b.token, ['supervisor']);
  return withLock_(() => {
    const ctx = approvalsCtx_();
    if (!ctx.sh) throw err_('no_sheet', 'لم يتم العثور على ورقة الاعتمادات');
    let a = ctx.items.find(x => x.row === Number(b.row) && x.item === norm_(b.item));
    if (!a) a = ctx.items.find(x => x.item === norm_(b.item));
    if (!a) throw err_('not_found', 'تغيّر هذا البند في الشيت. يرجى تحديث الصفحة');
    const lists = lists_();
    const patch = b.patch || {};
    Object.keys(patch).forEach(k => {
      if (['status', 'notes', 'before', 'owner'].indexOf(k) < 0) throw err_('forbidden', 'غير مسموح');
      let v = norm_(patch[k]);
      if (k === 'status' && lists.approval.indexOf(v) < 0) throw err_('bad_value', 'حالة غير معروفة');
      if (k === 'before' && v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw err_('bad_date', 'يجب أن يكون التاريخ بالصيغة 2027-01-08');
      if (v === a[k]) return;
      ctx.sh.getRange(a.row, ctx.cm[k]).setValue(cellValue_(k, v));
      log_(u.name, 'اعتماد', a.item, LABELS[k] || k, a[k], v);
      a[k] = v;
    });
    bump_();
    return { ok: true, approval: a, version: version_() };
  });
}

/* ============================== admin ============================== */

function users_(b) {
  auth_(b.token, ['supervisor']);
  return { ok: true, users: readUsers_().map(u => ({ name: u.name, title: u.title, role: u.role, active: u.active, mustChange: u.mustChange, lastLogin: u.lastLogin })) };
}

function resetPassword_(b) {
  const me = auth_(b.token, ['supervisor']);
  const u = findUser_(b.name);
  if (!u) throw err_('not_found', 'العضو غير موجود');
  const temp = tempPassword_();
  const salt = Utilities.getUuid();
  usersSheet_().getRange(u.row, 4, 1, 3).setValues([[salt, hash_(salt, temp), true]]);
  log_(me.name, 'كلمة مرور', u.name, 'إعادة تعيين', '', '');
  return { ok: true, name: u.name, temp };
}

function saveUser_(b) {
  const me = auth_(b.token, ['supervisor']);
  return withLock_(() => {
    const s = usersSheet_();
    const name = norm_(b.name), title = norm_(b.title);
    const role = ROLES.indexOf(norm_(b.role)) >= 0 ? norm_(b.role) : 'member';
    const active = b.active !== false;
    if (!name) throw err_('bad_value', 'يرجى كتابة الاسم');
    const users = readUsers_();
    const u = users.find(x => x.name === name);
    const after = users.map(x => x.name === name ? Object.assign({}, x, { role, active }) : x);
    if (!u) after.push({ name, role, active: true });
    if (!after.some(x => x.role === 'supervisor' && x.active)) throw err_('bad_value', 'يجب أن يبقى مشرف نشط واحد على الأقل');
    let temp = '';
    if (!u) {
      temp = tempPassword_();
      const salt = Utilities.getUuid();
      s.appendRow([safe_(name), safe_(title), role, salt, hash_(salt, temp), true, '', true]);
      if (role !== 'client') addToAssigneeList_(name);
      log_(me.name, 'عضو جديد', name, 'الفريق', '', title);
    } else {
      s.getRange(u.row, 2, 1, 2).setValues([[safe_(title || u.title), role]]);
      s.getRange(u.row, 8).setValue(active);
      log_(me.name, 'تعديل عضو', name, 'الصلاحية', u.role, role);
    }
    bump_();
    return { ok: true, temp };
  });
}

function addToAssigneeList_(name) {
  const sh = sheet_(CFG.TASKS);
  const cm = colMap_(sh, T_FIELDS);
  const r = CFG.HEADER_ROW + 1;
  const dv = sh.getRange(r, cm.assignee).getDataValidation();
  if (!dv || dv.getCriteriaType() !== SpreadsheetApp.DataValidationCriteria.VALUE_IN_LIST) return;
  const list = dv.getCriteriaValues()[0].slice();
  if (list.indexOf(name) >= 0) return;
  list.push(name);
  const rule = dv.copy().requireValueInList(list, true).build();
  sh.getRange(r, cm.assignee, Math.max(1, sh.getMaxRows() - CFG.HEADER_ROW), 1).setDataValidation(rule);
}

/* ============================== task chat ============================== */

function chatSheet_() {
  let s = ss_().getSheetByName(CFG.CHAT);
  if (!s) {
    s = ss_().insertSheet(CFG.CHAT);
    s.getRange(1, 1, 1, 4).setValues([['الوقت', 'رقم المهمة', 'بواسطة', 'الرسالة']]).setFontWeight('bold');
    s.setFrozenRows(1);
  }
  return s;
}
function readChat_() {
  const s = ss_().getSheetByName(CFG.CHAT);
  if (!s || s.getLastRow() < 2) return [];
  return s.getRange(2, 1, s.getLastRow() - 1, 4).getValues().map(r => ({
    at: r[0] instanceof Date ? r[0].toISOString() : norm_(r[0]), id: norm_(r[1]), by: norm_(r[2]), text: norm_(r[3]),
  })).filter(m => m.id && m.text);
}
function threadSummary_() {
  const out = {};
  readChat_().forEach(m => {
    const o = out[m.id] || (out[m.id] = { n: 0, last: '', by: '' });
    o.n += 1; o.last = m.at; o.by = m.by;
  });
  return out;
}
function thread_(b) {
  auth_(b.token);
  const id = norm_(b.id);
  return { ok: true, id, messages: readChat_().filter(m => m.id === id), version: version_() };
}
function postMessage_(b) {
  const u = auth_(b.token);
  if (u.role === 'client') throw err_('forbidden', 'حساب العميل للاطلاع فقط');
  const text = norm_(b.text).slice(0, 1500);
  if (!text) throw err_('bad_value', 'اكتب الرسالة أولًا');
  return withLock_(() => {
    const t = tasksCtx_().tasks.find(x => x.id === norm_(b.id));
    if (!t) throw err_('not_found', 'المهمة غير موجودة');
    if (u.role !== 'supervisor' && !isOn_(t, u.name)) throw err_('forbidden', 'المحادثة لأصحاب المهمة والمشرفين');
    chatSheet_().appendRow([new Date(), safe_(t.id), safe_(u.name), safe_(text)]);
    log_(u.name, 'رسالة', t.id, 'المحادثة', '', text.slice(0, 120));
    bump_();
    return { ok: true, id: t.id, messages: readChat_().filter(m => m.id === t.id), version: version_() };
  });
}

/* ============================== one-time sheet updates ============================== */

/** تصحيح الأسماء، موعد الحفل، وإضافة الأعمدة الجديدة. آمنة لو اتشغّلت أكتر من مرة */
function migrate_() {
  const ss = ss_();
  const done = [];
  Object.keys(CFG.RENAMES || {}).forEach(from => {
    const to = CFG.RENAMES[from];
    let n = 0;
    n += ss.createTextFinder(from).matchEntireCell(true).replaceAllWith(to);           // خلايا فيها الاسم بس
    n += ss.createTextFinder('"' + from + '"').matchFormulaText(true).replaceAllWith('"' + to + '"'); // داخل المعادلات
    n += ss.createTextFinder(from + ' - ').replaceAllWith(to + ' - ');                 // عنوان الورقة الشخصية
    const tab = ss.getSheetByName(from);
    if (tab && !ss.getSheetByName(to)) { tab.setName(to); n += 1; }
    renameInAssigneeList_(from, to);
    if (n) done.push(from + ' ← ' + to + ' (' + n + ')');
  });
  const c = CFG.CEREMONY;
  const sum = ss.getSheetByName(CFG.SUMMARY);
  if (c && sum) {
    const n = sum.createTextFinder(c.from).matchFormulaText(true).replaceAllWith(c.to)
      + sum.createTextFinder('الحفل الختامي: ' + c.textFrom).replaceAllWith('الحفل الختامي: ' + c.textTo);
    if (n) done.push('موعد الحفل ← ' + c.textTo);
  }
  const before = tasksCtx_().cm;
  tasksCtxW_();
  OPTIONAL_T.forEach(k => { if (!before[k]) done.push('عمود جديد: ' + LABELS[k]); });
  chatSheet_();
  bump_();
  return done;
}
function renameInAssigneeList_(from, to) {
  const sh = sheet_(CFG.TASKS);
  const cm = colMap_(sh, T_FIELDS);
  const r = CFG.HEADER_ROW + 1;
  const dv = sh.getRange(r, cm.assignee).getDataValidation();
  if (!dv || dv.getCriteriaType() !== SpreadsheetApp.DataValidationCriteria.VALUE_IN_LIST) return;
  const list = dv.getCriteriaValues()[0].slice();
  const i = list.indexOf(from);
  if (i < 0) return;
  if (list.indexOf(to) >= 0) list.splice(i, 1); else list[i] = to;
  const rule = dv.copy().requireValueInList(list, true).build();
  sh.getRange(r, cm.assignee, Math.max(1, sh.getMaxRows() - CFG.HEADER_ROW), 1).setDataValidation(rule);
}

/** رسالة جاهزة لكل عضو فيها اسمه وكلمة مروره المؤقتة */
function shareText_(name, temp) {
  return 'أهلاً ' + name + '،\n'
    + 'هذه بيانات دخولك إلى «غرفة عمليات المئوية»' + (CFG.SITE_URL ? ':\n' + CFG.SITE_URL : '.') + '\n'
    + 'الاسم: ' + name + '\n'
    + 'كلمة المرور المؤقتة: ' + temp + '\n'
    + 'سيُطلب منك اختيار كلمة مرور جديدة عند أول دخول.';
}
function showShare_(title, items) {
  const esc = x => String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const blocks = items.map(it => '<div class="m"><b>' + esc(it.name) + '</b><textarea readonly rows="6">' + esc(shareText_(it.name, it.temp)) + '</textarea>'
    + '<button onclick="var t=this.previousSibling;t.select();document.execCommand(\'copy\');this.textContent=\'تم النسخ ✓\'">نسخ الرسالة</button></div>').join('');
  const html = '<div dir="rtl" style="font:14px Tahoma,sans-serif"><style>.m{border:1px solid #ddd;padding:10px;margin:0 0 10px}textarea{width:100%;box-sizing:border-box;font:13px Tahoma;margin:6px 0}button{background:#303085;color:#fff;border:0;padding:7px 14px;cursor:pointer}</style>'
    + '<p>انسخ رسالة كل عضو وأرسلها له بشكل خاص (واتساب أو إيميل). كلمات المرور لا تُحفظ في أي مكان، فانسخها الآن.</p>' + blocks + '</div>';
  try {
    SpreadsheetApp.getUi().showModalDialog(HtmlService.createHtmlOutput(html).setWidth(560).setHeight(620), title);
  } catch (x) { Logger.log(items.map(it => shareText_(it.name, it.temp)).join('\n\n')); }
}

/** كلمة مرور مؤقتة جديدة لكل الفريق (لما تحب تبعت للكل من الأول) */
function resetAllPasswords() {
  const ui = SpreadsheetApp.getUi();
  if (ui.alert('كلمات مرور جديدة للجميع', 'ستتوقف كلمات المرور الحالية لكل الأعضاء، وتظهر كلمة مؤقتة جديدة لكل واحد. متابعة؟', ui.ButtonSet.YES_NO) !== ui.Button.YES) return;
  const s = usersSheet_();
  const items = [];
  readUsers_().filter(u => u.active).forEach(u => {
    const temp = tempPassword_();
    const salt = Utilities.getUuid();
    s.getRange(u.row, 4, 1, 3).setValues([[salt, hash_(salt, temp), true]]);
    items.push({ name: u.name, temp });
  });
  bump_();
  showShare_('كلمات المرور المؤقتة', items);
}

/* ============================== sheet side ============================== */

/** يشتغل لوحده مع أي تعديل يدوي في الشيت: يخلي الموقع يعرف إن فيه جديد، ويسجّل التعديل */
function onEdit(e) {
  try {
    const sh = e.range.getSheet();
    const name = sh.getName();
    if (name === CFG.CHAT) { bump_(); return; }
    if (name !== CFG.TASKS && name !== CFG.APPROVALS && name !== CFG.USERS) return;
    bump_();
    if (name === CFG.USERS || e.range.getRow() <= CFG.HEADER_ROW) return;
    if (e.range.getNumRows() === 1 && e.range.getNumColumns() === 1) {
      const head = norm_(sh.getRange(CFG.HEADER_ROW, e.range.getColumn()).getValue());
      const key = norm_(sh.getRange(e.range.getRow(), 1).getDisplayValue());
      log_('من الشيت', name === CFG.TASKS ? 'تعديل' : 'اعتماد', key, head, e.oldValue, e.value);
    } else {
      log_('من الشيت', 'تعديل', '', 'عدة خلايا', '', e.range.getA1Notation());
    }
  } catch (x) { /* never break the sheet */ }
}

function onOpen() {
  SpreadsheetApp.getUi().createMenu('غرفة العمليات')
    .addItem('إعداد / تحديث الشيت (المستخدمين والأعمدة)', 'setup')
    .addItem('كلمة مرور مؤقتة لعضو', 'resetFromMenu')
    .addItem('كلمات مرور جديدة لكل الفريق', 'resetAllPasswords')
    .addToUi();
}

/** شغّلها مرة: تعمل ورقة المستخدمين من جدول الفريق وتطلع كلمات مرور مؤقتة */
function setup() {
  secret_();
  usersSheet_();
  logSheet_();
  const changes = migrate_();
  const have = readUsers_().map(u => u.name);
  const out = [];
  summaryTeam_().forEach(m => {
    if (have.indexOf(m.name) >= 0) return;
    const temp = tempPassword_();
    const salt = Utilities.getUuid();
    const role = CFG.SUPERVISORS.indexOf(m.name) >= 0 ? 'supervisor' : 'member';
    usersSheet_().appendRow([m.name, m.title, role, salt, hash_(salt, temp), true, '', true]);
    out.push({ name: m.name, temp });
  });
  bump_();
  if (out.length) { showShare_('كلمات المرور المؤقتة', out); return out; }
  const msg = 'الشيت محدّث.' + (changes.length ? '\n\n' + changes.join('\n') : '')
    + '\n\nكل أعضاء الفريق مسجّلون بالفعل. لإرسال كلمات جديدة: القائمة › كلمات مرور جديدة لكل الفريق.';
  Logger.log(msg);
  try { SpreadsheetApp.getUi().alert('غرفة العمليات', msg, SpreadsheetApp.getUi().ButtonSet.OK); } catch (x) { /* run from the editor */ }
  return out;
}

function resetFromMenu() {
  const ui = SpreadsheetApp.getUi();
  const r = ui.prompt('كلمة مرور مؤقتة', 'اكتب اسم العضو كما هو في الشيت:', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  const u = findUser_(r.getResponseText());
  if (!u) { ui.alert('هذا الاسم غير موجود في ورقة ' + CFG.USERS); return; }
  const temp = tempPassword_();
  const salt = Utilities.getUuid();
  usersSheet_().getRange(u.row, 4, 1, 3).setValues([[salt, hash_(salt, temp), true]]);
  bump_();
  showShare_('كلمة مرور مؤقتة', [{ name: u.name, temp }]);
}

/** الفريق من جدول «ملخص المشروع» (الاسم + المسمى)، أو من قائمة المسؤولين لو الجدول مش موجود */
function summaryTeam_() {
  const out = [];
  const s = ss_().getSheetByName(CFG.SUMMARY);
  if (s) {
    const v = s.getRange(1, 1, Math.min(s.getLastRow(), 80), 2).getValues();
    let on = false;
    for (let i = 0; i < v.length; i++) {
      const a = norm_(v[i][0]);
      if (a === 'اسم الموظف') { on = true; continue; }
      if (!on) continue;
      if (!a || a === 'الإجمالي') break;
      out.push({ name: a, title: norm_(v[i][1]) });
    }
  }
  if (!out.length) {
    const sh = sheet_(CFG.TASKS);
    const cm = colMap_(sh, T_FIELDS);
    listFrom_(sh, CFG.HEADER_ROW + 1, cm.assignee, []).forEach(n => out.push({ name: n, title: '' }));
  }
  return out;
}
