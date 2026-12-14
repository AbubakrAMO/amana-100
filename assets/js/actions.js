import { S, setSession, hooks } from './state.js';
import { api, MODE } from './api.js';
import { toast, modal, setSync, describeActivity, closeDrawer } from './ui.js';
import { esc, today } from './util.js';
import { setMarks, loadFaces } from './faces.js';

let inflight = null;

function apply(d) {
  const prevVer = S.version;
  const prevTop = S.activity[0]?.at || '';
  S.version = d.version;
  // public visitors get no task details; members get their own; supervisors everything
  split(d.scope === 'full' ? d.tasks || [] : []);
  S.pub = (d.pub || d.tasks || []).filter((t) => t.status !== 'ملغاة' && !t.archived);
  S.projects = d.projects || [];
  S.suggestNew = d.suggestNew || 0;
  S.team = d.team || [];
  S.names = d.names || S.team.map((m) => m.name);
  S.approvals = d.approvals || [];
  if (d.lists) S.lists = d.lists;
  S.scope = d.scope;
  if (d.scope === 'full') {
    S.activity = d.activity || [];
    S.threads = d.threads || {};
    S.lastActivity = S.activity[0]?.at || '';
    if (d.me) { S.me = d.me; setSession(S.token, d.me); }
    const before = S.unread;
    S.unread = d.unread ?? 0;
    S.pushOn = !!d.pushOn;
    S.pushKey = d.pushKey || '';
    if (S.unread !== before) document.dispatchEvent(new CustomEvent('a100:unread', { detail: { before, now: S.unread } }));
  } else {
    S.activity = [];
    S.unread = 0;
    S.lastActivity = d.lastActivity || '';
  }
  S.announcements = d.announcements || [];
  // pictures: the lists carry markers; changed photos are fetched once and kept on this device
  if (setMarks(S.team, d.scope === 'full' ? S.me : null) && S.token) {
    loadFaces((a, b) => api.call(a, { token: S.token, ...b })).then((ok) => { if (ok) hooks.rerender({ soft: true }); });
  }
  S.loaded = true;
  S.syncedAt = Date.now();
  setSync(MODE === 'demo' ? 'demo' : 'ok');
  if (prevVer && prevVer !== d.version && d.scope === 'full') {
    const fresh = S.activity.filter((a) => a.at > prevTop && a.by !== S.me?.name);
    if (fresh.length) toast(`${fresh[0].by}: ${describeActivity(fresh[0])}${fresh.length > 1 ? ` (+${fresh.length - 1})` : ''}`, 'info', 5000);
  }
  hooks.rerender({ soft: true });
  if (prevVer !== d.version) document.dispatchEvent(new CustomEvent('a100:synced'));
}

/** pull everything again (full data when signed in, the public summary otherwise) */
export function refresh() {
  if (inflight) return inflight;
  inflight = (async () => {
    try {
      if (S.token) apply(await api.call('data', { token: S.token }));
      else apply(await api.public());
    } catch (e) {
      if (e.code === 'auth') { logout(true); return; }
      setSync('offline');
      if (!S.loaded) hooks.rerender({ soft: true });
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

export async function poll() {
  if (document.hidden || MODE === 'unset') return;
  try {
    const p = await api.ping();
    if (p.version !== S.version) await refresh();
    else { S.syncedAt = Date.now(); setSync(MODE === 'demo' ? 'demo' : 'ok'); }
  } catch {
    setSync('offline');
  }
}

let soon;
const refreshSoon = () => { clearTimeout(soon); soon = setTimeout(refresh, 1200); };

/* ---------- session ---------- */
export async function login(name, password) {
  const r = await api.call('login', { name, password });
  setSession(r.token, r.user);
  await refresh();
  toast(`أهلاً ${r.user.name}`);
  if (r.user.mustChange) await changePassword({ forced: true, old: password });
}

/** any API call with the session; shows the server's message on failure and returns null */
export async function act(action, body = {}, { quiet = false, reload = true } = {}) {
  try {
    const r = await api.call(action, { token: S.token, ...body });
    if (reload) refreshSoon();
    return r;
  } catch (e) {
    if (e.code === 'auth') { logout(true); return null; }
    if (!quiet) toast(e.message || 'تعذّر الاتصال، حاول مرة أخرى', 'err');
    return null;
  }
}
/** quiet usage events for the supervisors' activity log (exports, presentation…) */
export function track(kind, detail = '', ref = '') {
  if (!S.token) return;
  api.call(kind === 'open' ? 'track' : 'track', { token: S.token, kind, detail, ref }).catch(() => {});
}

export function logout(expired = false) {
  const name = S.me?.name || '';
  const token = S.token;
  if (token && !expired) api.call('logout', { token }).catch(() => {});
  setSession('', null);
  document.dispatchEvent(new CustomEvent('a100:logout', { detail: { name, token, expired } }));
  S.scope = 'none';
  S.activity = [];
  closeDrawer();
  if (expired) toast('انتهت الجلسة، سجّل الدخول من جديد', 'info');
  location.hash = '#/';
  refresh();
}

export async function changePassword({ forced = false, old = '' } = {}) {
  const res = await modal({
    title: forced ? 'اختر كلمة مرور خاصة بك' : 'تغيير كلمة المرور',
    body: `${forced ? '<p class="muted">دخلت بكلمة مرور مؤقتة من المشرف. اختر كلمة مرور خاصة بك لتكمل.</p>' : ''}
      <label class="field" ${forced && old ? 'hidden' : ''}><span>كلمة المرور الحالية</span><input type="password" name="old" autocomplete="current-password" value="${esc(old)}"></label>
      <label class="field"><span>كلمة المرور الجديدة</span><input type="password" name="pw" autocomplete="new-password" minlength="6" required></label>
      <label class="field"><span>أعد كتابتها</span><input type="password" name="pw2" autocomplete="new-password" required></label>`,
    actions: [{
      label: 'حفظ', primary: true,
      validate: (f) => (f.pw.value.length < 6 ? 'يجب ألا تقل كلمة المرور عن 6 أحرف' : f.pw.value !== f.pw2.value ? 'الكلمتان غير متطابقتين' : ''),
      value: (f) => ({ old: f.old.value, pw: f.pw.value }),
    }, ...(forced ? [] : [{ label: 'إلغاء', value: null }])],
  });
  if (!res) { if (forced) toast('تقدر تغيّرها لاحقاً من قائمة حسابك', 'info'); return; }
  try {
    const r = await api.call('setPassword', { token: S.token, old: res.old, password: res.pw });
    setSession(r.token, r.user);
    toast('تم حفظ كلمة المرور');
  } catch (e) {
    toast(e.message, 'err');
    if (forced) changePassword({ forced, old: '' });
  }
}

/* ---------- tasks ---------- */
/** the work, «الملغاة» and the archive: archived tasks leave everything, cancelled ones leave the boards */
function split(all) {
  S.archived = all.filter((t) => t.archived);
  const live = all.filter((t) => !t.archived);
  S.tasks = live.filter((t) => t.status !== 'ملغاة');
  S.cancelled = live.filter((t) => t.status === 'ملغاة');
}
/** a task moves between the work and «الملغاة» when its status changes */
export function repartition() {
  split([...S.tasks, ...(S.cancelled || []), ...(S.archived || [])]);
}
export const findTask = (id) => S.tasks.find((x) => x.id === id) || (S.cancelled || []).find((x) => x.id === id) || (S.archived || []).find((x) => x.id === id);

/** archive or restore (supervisors): a task with its subtasks, a project with its tasks, or an idea */
export async function archiveItem(kind, id, on = true) {
  setSync('saving');
  const r = await act('archive', { kind, id, on }, { reload: false });
  if (!r) { setSync('error'); return false; }
  await refresh();
  return true;
}

export async function saveTask(id, patch, { force = false, quiet = false } = {}) {
  const t = findTask(id);
  if (!t) return false;
  const differs = (k) => (typeof patch[k] === 'object' && patch[k] !== null
    ? JSON.stringify(patch[k]) !== JSON.stringify(t[k] ?? [])
    : String(patch[k] ?? '') !== String(t[k] ?? ''));
  const keys = Object.keys(patch).filter(differs);
  if (!keys.length) return true;
  const clean = Object.fromEntries(keys.map((k) => [k, patch[k]]));
  const base = Object.fromEntries(keys.map((k) => [k, t[k] ?? '']));
  const before = { ...t };
  Object.assign(t, clean);
  hooks.rerender({ soft: true });
  setSync('saving');
  try {
    const r = await api.call('updateTask', { token: S.token, id, patch: clean, base, force });
    if (r.error === 'conflict') {
      Object.assign(t, r.task);
      hooks.rerender({ soft: true });
      setSync(MODE === 'demo' ? 'demo' : 'ok');
      const LBL = { repeat: 'التكرار', status: 'الحالة', title: 'المهمة', due: 'موعد التسليم', publish: 'موعد النشر', notes: 'الملاحظات', assignee: 'المسؤول', priority: 'الأولوية', phase: 'المرحلة', needs: 'يحتاج إلى', link: 'رابط التسليم', flag: 'التعثّر', supNote: 'ملاحظات المشرف', with: 'المشاركون', project: 'المشروع', parent: 'المهمة الرئيسية' };
      const rows = r.fields.map((k) => `<tr><th>${LBL[k] || k}</th><td>${esc(r.task[k] || '—')}</td><td>${esc(clean[k] || '—')}</td></tr>`).join('');
      const pick = await modal({
        title: 'تعديل متزامن',
        body: `<p>عدّل شخص آخر هذه المهمة قبل لحظات. أيّ نسخة نعتمد؟</p><table class="mini"><thead><tr><th></th><th>المحفوظ الآن</th><th>تعديلك</th></tr></thead><tbody>${rows}</tbody></table>`,
        actions: [{ label: 'اعتمد تعديلي', value: 'mine', primary: true }, { label: 'أبقِ المحفوظ', value: 'theirs' }],
      });
      if (pick === 'mine') return saveTask(id, clean, { force: true });
      return false;
    }
    Object.assign(t, r.task);
    repartition();
    setSync(MODE === 'demo' ? 'demo' : 'ok');
    S.syncedAt = Date.now();
    if (!quiet) toast(MODE === 'demo' ? 'تم الحفظ (معاينة محلية)' : 'تم الحفظ');
    hooks.rerender({ soft: true });
    refreshSoon();
    return true;
  } catch (e) {
    Object.assign(t, before);
    hooks.rerender({ soft: true });
    setSync('error');
    toast(e.message, 'err', 5000);
    return false;
  }
}

/** a recurring task, one day: 'done' | 'skip' | '' (back to «مطلوبة»). Shows at once, undone if the server refuses */
export async function setDay(id, state, { day = today(), why = '', quiet = false } = {}) {
  const t = findTask(id);
  if (!t) return false;
  const before = JSON.stringify(t.days || {});
  t.days = { ...(t.days || {}) };
  if (state) t.days[day] = { s: state, by: S.me?.name || '', at: new Date().toISOString(), why }; else delete t.days[day];
  hooks.rerender({ soft: true });
  setSync('saving');
  try {
    const r = await api.call('dayTask', { token: S.token, id, day, state, why });
    Object.assign(t, r.task);
    setSync(MODE === 'demo' ? 'demo' : 'ok');
    if (!quiet) toast(state === 'done' ? `${id}: أُنجزت اليوم` : state === 'skip' ? `${id}: مستبعدة اليوم` : `${id}: رجعت مطلوبة`, state === 'done' ? 'gold' : 'ok');
    hooks.rerender({ soft: true });
    return true;
  } catch (e) {
    t.days = JSON.parse(before);
    hooks.rerender({ soft: true });
    setSync('error');
    toast(e.message, 'err', 5000);
    return false;
  }
}

export async function createTask(task) {
  setSync('saving');
  try {
    const r = await api.call('addTask', { token: S.token, task });
    S.tasks.push(r.task);
    setSync(MODE === 'demo' ? 'demo' : 'ok');
    toast(`أُضيفت المهمة ${r.task.id}`);
    hooks.rerender({ soft: true });
    refreshSoon();
    return r.task;
  } catch (e) {
    setSync('error');
    toast(e.message, 'err', 5000);
    return null;
  }
}

export async function removeTask(id) {
  setSync('saving');
  try {
    await api.call('deleteTask', { token: S.token, id });
    S.tasks = S.tasks.filter((x) => x.id !== id);
    setSync(MODE === 'demo' ? 'demo' : 'ok');
    toast(`حُذفت المهمة ${id}`);
    hooks.rerender({ soft: true });
    refreshSoon();
    return true;
  } catch (e) {
    setSync('error');
    toast(e.message, 'err');
    return false;
  }
}

export async function saveApproval(a, patch) {
  const before = { ...a };
  Object.assign(a, patch);
  hooks.rerender({ soft: true });
  setSync('saving');
  try {
    await api.call('updateApproval', { token: S.token, row: a.row, item: a.item, patch });
    setSync(MODE === 'demo' ? 'demo' : 'ok');
    toast('تم تحديث الاعتماد');
    refreshSoon();
  } catch (e) {
    Object.assign(a, before);
    hooks.rerender({ soft: true });
    setSync('error');
    toast(e.message, 'err');
  }
}

export const adminCall = (action, payload = {}) => api.call(action, { token: S.token, ...payload });

/* ---------- task chat ---------- */
export async function loadThread(id) {
  try { return (await api.call('thread', { token: S.token, id })).messages || []; }
  catch (e) { toast(e.message || 'تعذّر تحميل المحادثة', 'err'); return null; }
}
export async function sendMessage(id, text) {
  setSync('saving');
  try {
    const r = await api.call('postMessage', { token: S.token, id, text });
    S.version = r.version;
    const last = r.messages[r.messages.length - 1];
    S.threads[id] = { n: r.messages.length, last: last?.at || '', by: last?.by || '' };
    setSync(MODE === 'demo' ? 'demo' : 'ok');
    hooks.rerender({ soft: true });
    return r.messages;
  } catch (e) {
    setSync('error');
    toast(e.message || 'تعذّر إرسال الرسالة', 'err');
    return null;
  }
}
