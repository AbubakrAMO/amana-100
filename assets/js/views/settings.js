// «الإعدادات»: phone notifications (Web Push), sounds and pop-ups, theme, my WhatsApp number,
// the phone app (QR + how to install), my deadlines in the calendar, password.
import { S, prefs, isSup } from '../state.js';
import { api } from '../api.js';
import { esc } from '../util.js';
import { icon } from '../icons.js';
import { faceHTML } from '../faces.js';
import { toast } from '../ui.js';
import { changePassword } from '../actions.js';
import { pushStatus, enablePush, disablePush, isIOS, isAndroid, isStandalone, deviceLabel } from '../push.js';
import { qrSVG } from '../qr.js';
import { appURL } from '../wa.js';
import { chime } from '../celebrate.js';
import { exportICS } from './reports.js';
import { showHelp } from '../palette.js';

const call = (action, payload = {}) => api.call(action, { token: S.token, ...payload });
let status = null; // push status on this device
let myPhone = null;

const PUSH_TEXT = {
  on: ['ok', 'مفعّلة على هذا الجهاز', 'تصلك المهام الجديدة والرسائل والتذكيرات حتى والموقع مغلق.'],
  off: ['', 'غير مفعّلة على هذا الجهاز', 'فعّلها لتصلك المهام الجديدة والرسائل والتذكيرات فوراً.'],
  denied: ['bad', 'محظورة من المتصفح', 'اسمح بالإشعارات لهذا الموقع من إعدادات المتصفح (رمز القفل بجانب العنوان)، ثم أعد المحاولة.'],
  install: ['', 'تحتاج تثبيت التطبيق أولاً', 'على الآيفون: افتح تطبيق الجوال، اضغط زر المشاركة ثم «إضافة إلى الشاشة الرئيسية»، وفعّل الإشعارات من داخله.'],
  unsupported: ['', 'غير مدعومة في هذا المتصفح', 'جرّب Chrome أو Edge أو Safari حديثاً.'],
};

function pushCard() {
  const st = status || 'off';
  const [cls, title, text] = PUSH_TEXT[st] || PUSH_TEXT.off;
  const server = S.pushOn;
  return `<section class="card set-card" data-set-push>
    <h2>${icon('bell')}إشعارات الجوال والكمبيوتر</h2>
    ${status == null ? '<div class="loading"><span class="spinner"></span></div>' : `
    <p class="set-state ${cls}"><i></i><b>${title}</b></p>
    <p class="muted">${text}</p>
    ${!server ? `<p class="note">${icon('alert')}<span>إرسال الإشعارات للجوال لم يُفعَّل بعد${isSup() ? ': يحتاج خطوتين في Supabase مرة واحدة (نشر دالة <code>a100-push</code> وتشغيل ملف <code>push-setup.sql</code>). حتى ذلك تصل التنبيهات داخل الموقع.' : '. سيفعّله المشرف قريباً، وحتى ذلك تصلك التنبيهات داخل الموقع.'}</span></p>` : ''}
    <div class="row">
      ${st === 'on' ? `<button type="button" class="btn primary" data-push-test>${icon('send')}إرسال إشعار تجريبي</button><button type="button" class="btn ghost" data-push-off>إيقاف على هذا الجهاز</button>`
        : st === 'off' || st === 'denied' ? `<button type="button" class="btn primary shine" data-push-on${server ? '' : ' disabled'}>${icon('bell')}تفعيل الإشعارات</button>`
          : st === 'install' ? `<a class="btn primary" href="app.html">${icon('phone')}افتح تطبيق الجوال</a>` : ''}
    </div>`}
  </section>`;
}

function prefsCard() {
  const tog = (k, label, sub) => `<label class="set-tog"><input type="checkbox" data-pref="${k}"${prefs.get(k) ? ' checked' : ''}><span><b>${label}</b><small>${sub}</small></span></label>`;
  const theme = document.documentElement.dataset.theme || 'auto';
  return `<section class="card set-card">
    <h2>${icon('sliders')}التنبيهات داخل الموقع</h2>
    ${tog('sound', 'صوت التنبيه', 'نغمة قصيرة عند وصول تنبيه جديد')}
    ${tog('desk', 'نافذة منبثقة على الكمبيوتر', 'عندما يكون الموقع مفتوحاً في الخلفية')}
    ${tog('motion', 'الحركات والاحتفالات', `حركة الصفحات عند التمرير، والانتقالات، وقصاصات الذهب عند الإنجاز${matchMedia('(prefers-reduced-motion: reduce)').matches ? '. جهازك يطلب حركة أقل، لكن الموقع يتبع هذا المفتاح.' : ''}`)}
    <div class="row"><button type="button" class="btn ghost sm" data-sound-test>${icon('sound')}جرّب الصوت</button></div>
    <h3>${icon('moon')}المظهر</h3>
    <div class="segs" role="group" aria-label="المظهر">
      ${[['auto', 'تلقائي'], ['light', 'فاتح'], ['dark', 'داكن']].map(([k, l]) => `<button type="button" class="${theme === k ? 'on' : ''}" data-theme-set="${k}" aria-pressed="${theme === k}">${l}</button>`).join('')}
    </div>
  </section>`;
}

function phoneCard() {
  return `<section class="card set-card">
    <h2>${icon('wa')}رقم الواتساب</h2>
    <p class="muted">يستخدمه المشرف لإرسال تذكيرات بمهامك على واتساب. لا يظهر لبقية الفريق.</p>
    <form class="row" data-phone-form>
      <label class="field grow"><span>رقم الجوال</span><input type="tel" name="phone" dir="ltr" inputmode="tel" placeholder="05xxxxxxxx" value="${esc(myPhone ? `+${myPhone}` : '')}" autocomplete="tel"></label>
      <button class="btn primary" type="submit">${icon('check')}حفظ</button>
    </form>
  </section>`;
}

/* «إيميل الدخول»: sign in with it instead of picking the name from the list */
function emailCard() {
  const mail = S.me?.email || '';
  return `<section class="card set-card">
    <h2>${icon('mail')}إيميل الدخول</h2>
    <p class="muted">أضف إيميلك لتدخل به بدل اختيار اسمك من القائمة، بنفس كلمة المرور. لا يظهر لبقية الفريق.</p>
    <form class="row" data-email-form>
      <label class="field grow"><span>الإيميل</span><input type="email" name="email" dir="ltr" placeholder="name@example.com" value="${esc(mail)}" autocomplete="email"></label>
      <button class="btn primary" type="submit">${icon('check')}حفظ</button>
    </form>
  </section>`;
}

function appCard() {
  const ios = isIOS();
  const android = isAndroid();
  return `<section class="card set-card app-card" data-set-app>
    <h2>${icon('phone')}تطبيق الجوال</h2>
    <div class="app-in">
      <div class="qr-box sm">${qrSVG(appURL(), { label: 'رابط تطبيق الجوال' })}</div>
      <div>
        <p>نسخة مبسطة للجوال: مهامك وملاحظاتك وإضافة مهمة بضغطة، وتعمل حتى بدون إنترنت ثم تُرسل التعديلات عند عودة الاتصال.</p>
        <ol class="steps">
          ${ios ? '<li>افتح الرابط في Safari.</li><li>اضغط زر المشاركة <b>⎋</b> ثم «إضافة إلى الشاشة الرئيسية».</li><li>افتحه من أيقونته وسجّل الدخول مرة واحدة.</li>'
            : android ? '<li>افتح الرابط في Chrome.</li><li>اضغط «تثبيت التطبيق» أو من القائمة ⋮ «إضافة إلى الشاشة الرئيسية».</li><li>افتحه من أيقونته وسجّل الدخول مرة واحدة.</li>'
              : '<li>امسح الرمز بكاميرا الجوال.</li><li>على الآيفون: مشاركة ← «إضافة إلى الشاشة الرئيسية». على أندرويد: «تثبيت التطبيق».</li><li>سجّل الدخول مرة واحدة، ويبقى مسجلاً 60 يوماً.</li>'}
        </ol>
        <div class="row"><a class="btn primary sm" href="app.html">${icon('external')}افتح التطبيق</a><button type="button" class="btn ghost sm" data-copy-app>${icon('copy')}نسخ الرابط</button></div>
      </div>
    </div>
  </section>`;
}

function moreCard() {
  return `<section class="card set-card">
    <h2>${icon('key')}الحساب والأدوات</h2>
    <div class="set-list">
      <button type="button" data-pw-set>${icon('key')}<span><b>تغيير كلمة المرور</b><small>الجلسة تبقى 60 يوماً على كل جهاز</small></span></button>
      <button type="button" data-ics-mine>${icon('calendar')}<span><b>مواعيدي في التقويم</b><small>ملف .ics لتقويم الآيفون أو Google أو Outlook مع تذكير قبل يوم</small></span></button>
      <button type="button" data-keys>${icon('keyboard')}<span><b>اختصارات لوحة المفاتيح</b><small>Ctrl+K للبحث السريع، N لمهمة جديدة</small></span></button>
    </div>
  </section>`;
}

/* «صورتك»: a photo or a symbol shown next to the name everywhere (the click is handled by the app: data-my-face) */
function faceCard() {
  const n = S.me?.name || '';
  const has = faceHTML(n, 'xl');
  return `<section class="card set-card set-face">
    <h2>${icon('user')}صورتك</h2>
    <div class="sf-row">${has || `<span class="face sym xl none">${esc(n.trim().slice(0, 1))}</span>`}
      <p class="muted small">تظهر بجانب اسمك في المهام والفريق وتطبيق الجوال، فيعرفك الزملاء بسرعة. صورة شخصية أو رمز يعبّر عنك.</p></div>
    <div class="row"><button type="button" class="btn primary sm" data-my-face>${icon('upload')}${has ? 'غيّر الصورة' : 'أضف صورة أو رمزاً'}</button></div>
  </section>`;
}
function body() {
  return `<div class="set-grid">${faceCard()}${pushCard()}${prefsCard()}${phoneCard()}${emailCard()}${moreCard()}</div>${appCard()}`;
}

export const settings = {
  title: 'الإعدادات',
  private: true,
  render() {
    return `<section class="page-head"><div class="wrap ph-in">
        <div><span class="eyebrow"><b>${icon('sliders')}</b>${esc(S.me?.name || '')}</span><h1>الإعدادات والإشعارات</h1>
          <p>كيف تصلك التنبيهات، ورقمك للواتساب، وتطبيق الجوال.</p></div>
      </div></section>
      <div class="wrap" data-set>${body()}</div>`;
  },
  async mount(root) {
    const box = root.querySelector('[data-set]');
    const paint = () => { box.innerHTML = body(); };
    myPhone = S.me?.phone || '';
    paint();
    pushStatus().then((s) => { status = s; if (root.isConnected) paint(); }).catch(() => { status = 'unsupported'; paint(); });
    box.addEventListener('click', async (e) => {
      const t = e.target;
      if (t.closest('[data-push-on]')) {
        const b = t.closest('button');
        b.disabled = true;
        try {
          await enablePush(call, S.pushKey, deviceLabel(isStandalone() ? 'app' : 'web'));
          status = 'on';
          toast('تم تفعيل الإشعارات على هذا الجهاز 🔔');
          paint();
          call('testPush').catch(() => {});
        } catch (err) { toast(err.message, 'err', 6000); status = await pushStatus(); paint(); }
        return;
      }
      if (t.closest('[data-push-off]')) { await disablePush(call); status = await pushStatus(); paint(); toast('أُوقفت الإشعارات على هذا الجهاز'); return; }
      if (t.closest('[data-push-test]')) {
        try { const r = await call('testPush'); toast(r.sent > 0 || r.sent === -1 ? 'أُرسل إشعار تجريبي، سيصلك خلال ثوانٍ' : 'لم يُرسل: لا أجهزة مسجلة بعد', r.sent > 0 ? 'ok' : 'info'); } catch (err) { toast(err.message, 'err'); }
        return;
      }
      if (t.closest('[data-sound-test]')) { chime(); return; }
      const th = t.closest('[data-theme-set]');
      if (th) {
        const v = th.dataset.themeSet;
        if (v === 'auto') { delete document.documentElement.dataset.theme; try { localStorage.removeItem('a100.theme'); } catch { /* ignore */ } }
        else { document.documentElement.dataset.theme = v; try { localStorage.setItem('a100.theme', v); } catch { /* ignore */ } }
        document.dispatchEvent(new CustomEvent('a100:theme'));
        paint();
        return;
      }
      if (t.closest('[data-pw-set]')) { changePassword(); return; }
      if (t.closest('[data-ics-mine]')) { exportICS(true); return; }
      if (t.closest('[data-keys]')) { showHelp(); return; }
      if (t.closest('[data-copy-app]')) { try { await navigator.clipboard.writeText(appURL()); toast('نُسخ رابط التطبيق'); } catch { toast(appURL(), 'info', 8000); } }
    });
    box.addEventListener('change', (e) => {
      const p = e.target.closest('[data-pref]');
      if (p) { prefs.set(p.dataset.pref, p.checked); if (p.dataset.pref === 'desk' && p.checked && 'Notification' in window && Notification.permission === 'default') Notification.requestPermission(); toast('حُفظ'); }
    });
    box.addEventListener('submit', async (e) => {
      const m = e.target.closest('[data-email-form]');
      if (m) {
        e.preventDefault();
        try {
          const r = await call('setEmail', { email: m.email.value.trim() });
          if (S.me) S.me.email = r.email;
          m.email.value = r.email;
          toast(r.email ? 'حُفظ إيميلك: تقدر تدخل به من الآن' : 'حُذف إيميلك');
        } catch (err) { toast(err.message, 'err'); }
        return;
      }
      const f = e.target.closest('[data-phone-form]');
      if (!f) return;
      e.preventDefault();
      try {
        const r = await call('setPhone', { phone: f.phone.value.trim() });
        myPhone = r.phone;
        if (S.me) S.me.phone = r.phone;
        f.phone.value = r.phone ? `+${r.phone}` : '';
        toast(r.phone ? 'حُفظ رقمك' : 'حُذف رقمك');
      } catch (err) { toast(err.message, 'err'); }
    });
  },
  // only the picture card follows the team data (the rest holds what the person is typing)
  soft(root) { const c = root.querySelector('.set-face'); if (c) c.outerHTML = faceCard(); },
};
