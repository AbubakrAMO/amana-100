import { $, esc, timeAgo, today, fmtDate } from './util.js';
import { icon } from './icons.js';
import { S } from './state.js';

/* ---------- toasts ---------- */
/** action: { label, run } adds a button (e.g. «تراجع») */
export function toast(msg, type = 'ok', ms = 3400, action = null) {
  const box = $('#toasts');
  if (!box) return;
  const el = document.createElement('div');
  el.className = `toast t-${type}`;
  el.setAttribute('role', type === 'err' ? 'alert' : 'status');
  el.innerHTML = `${icon(type === 'err' ? 'alert' : type === 'info' ? 'sync' : type === 'gold' ? 'sparkle' : 'check')}<span>${esc(msg)}</span>${action ? `<button type="button" class="toast-act">${esc(action.label)}</button>` : ''}`;
  box.append(el);
  const close = () => { el.classList.remove('in'); setTimeout(() => el.remove(), 450); };
  if (action) el.querySelector('.toast-act').addEventListener('click', () => { close(); action.run(); });
  requestAnimationFrame(() => el.classList.add('in'));
  setTimeout(close, action ? Math.max(ms, 6000) : ms);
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
      // answer at once: some browsers deliver «close» late (a throttled tab), and nothing should wait on it
      resolve(result);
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
    case 'كلمة مرور': return a.field === 'تغيير' ? 'غيّر كلمة المرور الخاصة به' : `أعاد تعيين كلمة مرور ${a.id}`;
    case 'تعديل عضو': return `عدّل صلاحية ${a.id}`;
    case 'رسالة': return `كتب في محادثة ${what}: «${(a.to || '').slice(0, 60)}»`;
    case 'تعميم': return a.field === 'إيقاف' ? `أوقف خبراً من الشريط: «${(a.from || '').slice(0, 60)}»`
      : `نشر ${a.field === 'عاجل' ? 'خبراً عاجلاً' : a.field === 'مهم' ? 'إعلاناً مهماً' : 'تعميماً'}: «${(a.to || '').slice(0, 70)}»`;
    case 'تذكير': return `أرسل تذكيراً إلى ${a.id} عبر ${a.field || 'واتساب'}`;
    case 'دخول': return `سجّل الدخول من ${a.field === 'التطبيق' ? 'تطبيق الجوال' : 'الموقع'}`;
    case 'خروج': return `سجّل الخروج من ${a.field === 'التطبيق' ? 'تطبيق الجوال' : 'الموقع'}`;
    case 'دخول مرفوض': return `محاولة دخول بكلمة مرور خاطئة (${a.field === 'التطبيق' ? 'الجوال' : 'الموقع'})`;
    case 'فتح': return `فتح ${a.field === 'التطبيق' ? 'تطبيق الجوال' : 'الموقع'}`;
    case 'تصدير': return `صدّر ${a.field || 'تقريراً'}${a.id ? ` (${a.id})` : ''}`;
    case 'عرض': return 'فتح وضع العرض للأمانة';
    case 'جوال': return a.id && a.by !== a.id ? `حدّث رقم جوال ${a.id}` : 'حدّث رقم جواله';
    case 'إشعارات': return 'فعّل إشعارات الجوال على جهاز';
    case 'مشروع': return a.field === 'حذف' ? `حذف مشروع «${a.from}»` : a.field === 'إنشاء' ? `أنشأ مشروعاً جديداً «${a.to}»` : `عدّل مشروع «${a.to}»`;
    case 'فكرة': return a.field === 'حذف' ? `حذف فكرة «${(a.from || '').slice(0, 50)}» من الخريطة الذهنية`
      : a.field === 'تحويل لمهمة' ? `حوّل فكرة «${(a.from || '').slice(0, 50)}» إلى المهمة ${a.to}` : `أضاف فكرة إلى الخريطة الذهنية: «${(a.to || '').slice(0, 60)}»`;
    case 'ربط': return `ربط عنصرين في الخريطة الذهنية${a.to ? ` («${a.to}»)` : ''}`;
    case 'صورة': return a.id === a.by ? (a.field === 'إزالة' ? 'أزال صورته' : `غيّر ${a.field === 'رمز' ? 'رمزه' : 'صورته'}`) : `غيّر صورة ${a.id}`;
    case 'يومي': {
      const day = a.field === today() ? 'اليوم' : a.field ? `يوم ${fmtDate(a.field)}` : 'اليوم';
      return a.to === 'أُنجزت' ? `أنجز ${what} ${day}` : a.to === 'مستبعدة' ? `استبعد ${what} ${day}` : `أعاد ${what} مطلوبة ${day}`;
    }
    case 'أرشفة': case 'استرجاع': {
      const kind = a.field === 'المشروع' ? 'مشروع' : a.field === 'الفكرة' ? 'فكرة' : 'المهمة';
      const name = `«${(a.to || a.id || '').slice(0, 50)}»`;
      return a.action === 'أرشفة' ? `أرشف ${kind} ${name}` : `استرجع ${kind} ${name} من الأرشيف`;
    }
    case 'اقتراح': return a.field === 'جديد' ? `أرسل اقتراحاً: «${(a.to || '').slice(0, 70)}»` : a.field === 'رد' ? `ردّ على اقتراح: «${(a.to || '').slice(0, 60)}»` : `غيّر حالة اقتراح إلى «${a.to}»`;
    case 'مكتبة': return a.field === 'حذف' ? `حذف «${a.from}» من المكتبة` : a.field === 'إضافة' ? `أضاف «${a.to}» إلى المكتبة` : `عدّل «${a.to}» في المكتبة`;
    default:
      if (/ملاحظات المشرف/.test(a.field)) return `ترك ملاحظة مشرف على ${what}`;
      if (/قائمة التحقق/.test(a.field)) return `حدّث قائمة التحقق في ${what}${a.to ? ` (${a.to})` : ''}`;
      if (/رابط التسليم/.test(a.field)) return a.to ? `أرفق رابط التسليم في ${what}` : `أزال رابط التسليم من ${what}`;
      if (/التعثّر/.test(a.field)) return a.to ? `أبلغ عن تعثّر في ${what}: «${a.to.slice(0, 60)}»` : `رفع علامة التعثّر عن ${what}`;
      if (/^مهمة فرعية/.test(a.field)) return `أضاف مهمة فرعية ${what} تحت ${a.field.replace('مهمة فرعية من ', '')}`;
      if (/المشروع/.test(a.field)) return a.to ? `نقل ${what} إلى مشروع ${(S.projects.find((p) => p.id === a.to) || {}).name || a.to}` : `أخرج ${what} من مشروعه`;
      if (/المهمة الرئيسية/.test(a.field)) return a.to ? `جعل ${what} مهمة فرعية من ${a.to}` : `جعل ${what} مهمة مستقلة`;
      if (/المشاركون/.test(a.field)) return `حدّث المشاركين في ${what}${a.to ? `: ${a.to}` : ''}`;
      if (/الحالة/.test(a.field)) return `نقل ${what} إلى «${a.to}»`;
      if (/المسؤول|الموظف/.test(a.field)) return `أسند ${what} إلى ${a.to}`;
      if (/التسليم/.test(a.field)) return `غيّر موعد تسليم ${what} إلى ${a.to || '—'}`;
      if (/ملاحظ/.test(a.field)) return `أضاف ملاحظة على ${what}`;
      return `عدّل «${a.field || 'بيانات'}» في ${what}`;
  }
}
