import { $, esc, timeAgo } from './util.js';
import { icon } from './icons.js';
import { S } from './state.js';

/* ---------- toasts ---------- */
export function toast(msg, type = 'ok', ms = 3400) {
  const box = $('#toasts');
  if (!box) return;
  const el = document.createElement('div');
  el.className = `toast t-${type}`;
  el.setAttribute('role', type === 'err' ? 'alert' : 'status');
  el.innerHTML = `${icon(type === 'err' ? 'alert' : type === 'info' ? 'sync' : 'check')}<span>${esc(msg)}</span>`;
  box.append(el);
  requestAnimationFrame(() => el.classList.add('in'));
  setTimeout(() => { el.classList.remove('in'); setTimeout(() => el.remove(), 450); }, ms);
}

/* ---------- modal dialogs ----------
   actions: [{ label, value, primary, danger, validate(form) -> error string }]
   resolves with the chosen action's value (a function value is called with the form) or null */
export function modal({ title, body, actions = [{ label: 'حسناً', value: true, primary: true }], wide = false, onMount }) {
  return new Promise((resolve) => {
    const d = document.createElement('dialog');
    d.className = `modal${wide ? ' wide' : ''}`;
    d.innerHTML = `<form method="dialog" class="modal-in" novalidate>
      <header><h3>${esc(title)}</h3><button type="button" class="icon-btn" data-x aria-label="إغلاق">${icon('x')}</button></header>
      <div class="modal-body">${body}</div>
      <p class="form-err" hidden></p>
      <footer>${actions.map((a, i) => `<button class="btn ${a.primary ? 'primary' : a.danger ? 'danger' : 'ghost'}" value="${i}">${esc(a.label)}</button>`).join('')}</footer>
    </form>`;
    document.body.append(d);
    const form = d.querySelector('form');
    const err = d.querySelector('.form-err');
    let result = null;
    d.querySelector('[data-x]').addEventListener('click', () => d.close());
    form.addEventListener('submit', (e) => {
      const a = actions[Number(e.submitter?.value ?? 0)];
      if (!a) return;
      const msg = a.validate?.(form);
      if (msg) { e.preventDefault(); err.textContent = msg; err.hidden = false; return; }
      result = typeof a.value === 'function' ? a.value(form) : a.value;
    });
    d.addEventListener('close', () => { resolve(result); d.remove(); });
    onMount?.(d);
    d.showModal();
    d.querySelector('input,select,textarea')?.focus();
  });
}
export const confirmBox = (title, text, label = 'تأكيد', danger = false) =>
  modal({ title, body: `<p>${esc(text)}</p>`, actions: [{ label, value: true, primary: !danger, danger }, { label: 'إلغاء', value: false }] });

/* ---------- side drawer ---------- */
export function openDrawer(html, onMount) {
  const dr = $('#drawer');
  const panel = $('.drawer-panel', dr);
  panel.innerHTML = html;
  dr.classList.add('open');
  dr.setAttribute('aria-hidden', 'false');
  document.documentElement.classList.add('locked');
  onMount?.(panel);
  setTimeout(() => panel.querySelector('[autofocus],textarea,input')?.focus({ preventScroll: true }), 220);
}
export function closeDrawer() {
  const dr = $('#drawer');
  if (!dr.classList.contains('open')) return;
  dr.classList.remove('open');
  dr.setAttribute('aria-hidden', 'true');
  document.documentElement.classList.remove('locked');
  dr.dataset.task = '';
}

/* ---------- sync pill ---------- */
const SYNC_TEXT = { idle: 'جارٍ الاتصال…', ok: 'متزامن', saving: 'جارٍ الحفظ…', error: 'لم يُحفظ', offline: 'غير متصل', demo: 'معاينة محلية' };
export function setSync(state) {
  S.sync = state;
  paintSync();
}
export function paintSync() {
  const el = $('#sync');
  if (!el) return;
  el.dataset.state = S.sync;
  const ago = S.syncedAt && S.sync === 'ok' ? ` · ${timeAgo(new Date(S.syncedAt).toISOString())}` : '';
  el.querySelector('span').textContent = SYNC_TEXT[S.sync] + ago;
}

/* ---------- activity sentence ---------- */
export function describeActivity(a) {
  const t = S.tasks.find((x) => x.id === a.id);
  const what = t ? `«${t.title.length > 46 ? t.title.slice(0, 44) + '…' : t.title}»` : a.id ? `«${a.id}»` : '';
  switch (a.action) {
    case 'إضافة': return `أضاف مهمة جديدة ${what}`;
    case 'حذف': return `حذف المهمة «${a.id}»`;
    case 'اعتماد': return `حدّث اعتماد «${a.id}»${a.to ? `: ${a.to}` : ''}`;
    case 'عضو جديد': return `أضاف ${a.id} إلى الفريق`;
    case 'كلمة مرور': return `أعاد تعيين كلمة مرور ${a.id}`;
    case 'تعديل عضو': return `عدّل صلاحية ${a.id}`;
    case 'رسالة': return `كتب في محادثة ${what}: «${(a.to || '').slice(0, 60)}»`;
    default:
      if (/ملاحظات المشرف/.test(a.field)) return `ترك ملاحظة مشرف على ${what}`;
      if (/المشاركون/.test(a.field)) return `حدّث المشاركين في ${what}${a.to ? `: ${a.to}` : ''}`;
      if (/الحالة/.test(a.field)) return `نقل ${what} إلى «${a.to}»`;
      if (/المسؤول|الموظف/.test(a.field)) return `أسند ${what} إلى ${a.to}`;
      if (/التسليم/.test(a.field)) return `غيّر موعد تسليم ${what} إلى ${a.to || '—'}`;
      if (/ملاحظ/.test(a.field)) return `أضاف ملاحظة على ${what}`;
      return `عدّل «${a.field || 'بيانات'}» في ${what}`;
  }
}
