/* =====================================================================
   «ابدأ هنا»: the first steps for every new member, ticked as they are done.
   Shown on «مهامي» (site) and «اليوم» (phone app) until all is done or the person hides it.
   What the server knows (own password, WhatsApp number) is checked there; notifications and
   the installed app are per device, so they are checked on this device.
   Supervisors see every member's progress on «الإدارة».
   ===================================================================== */
import { icon } from './icons.js';
import { esc } from './util.js';
import { modal, toast } from './ui.js';
import { tourDone } from './tour.js';

const read = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* private mode */ } };
const K = (what, who) => `a100.start.${what}.${who || '-'}`;

/** the phone app was opened on this browser (the site in the same browser can see it) */
export const markAppSeen = (who) => write(K('app', who), '1');
export const appSeen = (who) => read(K('app', who)) === '1';
export const startHidden = (who) => read(K('hide', who)) === '1';
export const hideStart = (who) => write(K('hide', who), '1');
export const showStart = (who) => write(K('hide', who), null);

/**
 * @param {object} o  me (S.me), where ('site' | 'app'), push ('on' | 'off' | …), installed (bool)
 * @returns {{k:string, ico:string, title:string, hint:string, done:boolean, act:string}[]}
 */
export function startItems({ me, where, push, installed }) {
  if (!me) return [];
  const client = me.role === 'client';
  const app = where === 'app';
  return [
    { k: 'tour', ico: 'sparkle', title: app ? 'تعرّف على التطبيق في دقيقة' : 'تعرّف على الموقع في دقيقة',
      hint: 'جولة سريعة تشرح كل الميزات', act: 'ابدأ الجولة',
      done: tourDone(app ? 'app' : 'site', me.name) },
    { k: 'pw', ico: 'key', title: 'اختر كلمة مرور خاصة بك', hint: 'بدل الكلمة المؤقتة التي أرسلها المشرف', act: 'غيّرها',
      done: !me.mustChange },
    !client && { k: 'phone', ico: 'wa', title: 'أضف رقم الواتساب', hint: 'ليصلك تذكير المهام ورسائل المشرف', act: 'أضف رقمك',
      done: !!me.phone },
    { k: 'push', ico: 'bell', title: 'فعّل الإشعارات على هذا الجهاز', hint: 'تصلك المهام الجديدة والرسائل فوراً حتى والتطبيق مغلق', act: 'فعّلها',
      done: push === 'on' },
    { k: 'app', ico: app ? 'download' : 'phone', title: app ? 'ثبّت التطبيق على الشاشة الرئيسية' : 'ثبّت تطبيق الجوال',
      hint: 'مهامك وملاحظاتك في جيبك، وتعمل حتى بدون إنترنت', act: app ? 'ثبّته' : 'افتحه',
      done: !!installed || read(K('appok', me.name)) === '1' },
  ].filter(Boolean);
}
/** for steps this device cannot check (the app installed on another phone) */
export const markDone = (k, who) => write(K(`${k}ok`, who), '1');

/** «أضف رقم الواتساب» in a small window, saved straight to the account */
export async function askPhone(call, me) {
  const res = await modal({
    title: 'رقم الواتساب',
    body: `<p class="muted">يستخدمه المشرفون لإرسال تذكير المهام لك برسالة واتساب جاهزة. لا يظهر لباقي الفريق.</p>
      <label class="field"><span>رقم الجوال</span><input type="tel" name="phone" dir="ltr" inputmode="tel" placeholder="05xxxxxxxx" autocomplete="tel" value="${esc(me?.phone ? `+${me.phone}` : '')}"></label>`,
    actions: [{ label: 'حفظ', primary: true, validate: (f) => (f.phone.value.replace(/\D/g, '').length < 9 ? 'اكتب رقماً صحيحاً، مثل 05xxxxxxxx' : ''), value: (f) => f.phone.value.trim() }, { label: 'إلغاء', value: null }],
  });
  if (!res) return false;
  try {
    const r = await call('setPhone', { phone: res });
    if (me) me.phone = r.phone;
    toast('حُفظ رقمك ✓');
    return true;
  } catch (e) { toast(e.message, 'err'); return false; }
}

/** the card (same markup on the site and in the app; each page styles and wires it) */
export function startHTML(items, { cls = '' } = {}) {
  const n = items.filter((x) => x.done).length;
  const next = items.find((x) => !x.done)?.k;
  return `<section class="start ${cls}" data-start aria-labelledby="start-t">
    <header class="start-head">
      <span class="start-ico">${icon('target')}</span>
      <div><h2 id="start-t">ابدأ هنا</h2><p>${n ? `أنجزت ${n} من ${items.length}، باقي القليل` : `${items.length} خطوات سريعة لتجهّز حسابك`}</p></div>
      <button type="button" class="start-x" data-start-hide aria-label="إخفاء القائمة" title="إخفاء القائمة">${icon('x')}</button>
    </header>
    <div class="start-bar" role="progressbar" aria-valuemin="0" aria-valuemax="${items.length}" aria-valuenow="${n}" aria-label="التقدّم"><i style="width:${(n / items.length) * 100}%"></i></div>
    <ol class="start-list">${items.map((x, i) => `<li class="${x.done ? 'done' : ''}${x.k === next ? ' next' : ''}">
      <span class="start-n" aria-hidden="true">${x.done ? icon('check') : i + 1}</span>
      <div class="start-txt"><b>${esc(x.title)}</b><small>${esc(x.hint)}</small></div>
      ${x.done ? '<span class="start-ok">تم</span>' : `<button type="button" class="btn ${x.k === next ? 'primary' : 'ghost'} sm" data-start-do="${x.k}">${esc(x.act)}</button>`}
      ${!x.done && x.k === 'app' ? `<button type="button" class="start-skip" data-start-mark="${x.k}">ثبّته بالفعل</button>` : ''}
    </li>`).join('')}</ol>
  </section>`;
}
