// «المتابعة والتذكير» (supervisors): who needs a nudge today, one-click WhatsApp reminders with a
// ready message, a «remind everyone late» queue, the team digest for the WhatsApp group, and phone numbers.
// WhatsApp opens with the text filled in; the supervisor presses send (free, no WhatsApp Business API).
import { S, isOn } from '../state.js';
import { esc, today, addDays, isLate, isDone, timeAgo } from '../util.js';
import { icon } from '../icons.js';
import { roleBadge, memberTitle, empty } from './common.js';
import { toast } from '../ui.js';
import { adminCall } from '../actions.js';
import { openWA, personMessage, teamDigest, normPhone } from '../wa.js';
import { forgetPhones } from './editor.js';

let users = null; // from the admin list: phone, lastLogin, lastAction, devices
let queue = [];
let qi = 0;

const first = (n) => String(n || '').split(' ')[0];
function rowsData() {
  const t0 = today();
  const u = Object.fromEntries((users || []).map((x) => [x.name, x]));
  return S.team.filter((m) => m.role !== 'client').map((m) => {
    const open = S.tasks.filter((t) => isOn(t, m.name) && !isDone(t));
    const late = open.filter((t) => isLate(t, t0));
    const now = open.filter((t) => t.due === t0 || t.due === addDays(t0, 1));
    const rev = open.filter((t) => t.status === 'مراجعة واعتماد');
    const flag = open.filter((t) => t.flag);
    const info = u[m.name] || {};
    const score = late.length * 3 + flag.length * 2 + now.length;
    return { m, open, late, now, rev, flag, info, score };
  }).sort((a, b) => b.score - a.score || a.m.name.localeCompare(b.m.name, 'ar'));
}

function card(r) {
  const { m, open, late, now, flag, info } = r;
  const phone = info.phone || '';
  const state = late.length ? 'bad' : now.length ? 'hot' : open.length ? '' : 'calm';
  return `<article class="rm-card ${state}" data-name="${esc(m.name)}">
    <header>
      <span class="who">${roleBadge(m.title || memberTitle(m.name), 'sm')}<span><b>${esc(m.name)}</b><small>${esc(m.title || '')}</small></span></span>
      <span class="rm-seen" title="آخر نشاط">${info.lastAction ? `${icon('history')}${timeAgo(info.lastAction)}` : info.lastLogin ? `${icon('lock')}${timeAgo(info.lastLogin)}` : '<span class="muted">لم يدخل بعد</span>'}${info.devices ? ` · ${icon('bell')}${info.devices}` : ''}</span>
    </header>
    <ul class="rm-nums">
      <li class="${late.length ? 'bad' : ''}"><b>${late.length}</b><span>متأخرة</span></li>
      <li class="${now.length ? 'hot' : ''}"><b>${now.length}</b><span>اليوم وغداً</span></li>
      <li><b>${open.length}</b><span>مفتوحة</span></li>
      <li class="${flag.length ? 'bad' : ''}"><b>${flag.length}</b><span>متعثّرة</span></li>
    </ul>
    ${late.length || flag.length ? `<p class="rm-what">${[...late, ...flag.filter((t) => !late.includes(t))].slice(0, 3).map((t) => `<button type="button" class="chip-link" data-open="${esc(t.id)}">${esc(t.id)}</button>`).join('')}</p>` : ''}
    <div class="rm-phone">
      <label>${icon('phone')}<input type="tel" dir="ltr" inputmode="tel" placeholder="05xxxxxxxx" value="${esc(phone ? `+${phone}` : '')}" data-phone="${esc(m.name)}" aria-label="جوال ${esc(m.name)}"></label>
    </div>
    <footer>
      <button type="button" class="btn wa sm" data-wa-one="${esc(m.name)}"${open.length ? '' : ' disabled'}>${icon('wa')}تذكير واتساب</button>
      <button type="button" class="icon-btn" data-copy-one="${esc(m.name)}" title="نسخ الرسالة" aria-label="نسخ رسالة ${esc(m.name)}">${icon('copy')}</button>
      <a class="icon-btn" href="#/p/${encodeURIComponent(m.name)}" title="مهام ${esc(first(m.name))}" aria-label="مهام ${esc(m.name)}">${icon('target')}</a>
    </footer>
  </article>`;
}

function body() {
  const rows = rowsData();
  const needs = rows.filter((r) => r.late.length || r.flag.length || r.now.length);
  const missing = rows.filter((r) => !r.info.phone).length;
  return `
    <section class="rm-top">
      <div class="rm-digest card">
        <h2>${icon('sun')}ملخص اليوم لقروب الفريق</h2>
        <p class="muted">رسالة جاهزة بالإنجاز والمتأخر وتسليمات اليوم. أرسلها لقروب الواتساب كل صباح.</p>
        <textarea class="share-msg" rows="8" readonly data-digest>${esc(teamDigest(S.tasks, S.approvals))}</textarea>
        <div class="row"><button type="button" class="btn wa" data-wa-digest>${icon('wa')}إرسال للقروب</button><button type="button" class="btn ghost" data-copy-digest>${icon('copy')}نسخ</button></div>
      </div>
      <div class="rm-queue card">
        <h2>${icon('bolt')}تذكير سريع</h2>
        <p class="muted">${needs.length ? `${needs.length} من الفريق لديهم متأخر أو تسليم اليوم/غداً. افتح محادثاتهم واحداً تلو الآخر.` : 'لا أحد يحتاج تذكيراً الآن 👏'}</p>
        ${needs.length ? `<ol class="rm-q">${needs.map((r) => `<li>${esc(r.m.name)}<small>${r.late.length ? `${r.late.length} متأخرة` : `${r.now.length} قريبة`}${r.info.phone ? '' : ' · بلا رقم'}</small></li>`).join('')}</ol>
          <button type="button" class="btn primary shine" data-q-start>${icon('play')}ابدأ التذكير (${needs.length})</button>` : ''}
        ${missing ? `<p class="small muted">${icon('phone')}${missing} بلا رقم جوال: أضف الأرقام في البطاقات أدناه ليفتح واتساب على محادثتهم مباشرة.</p>` : ''}
      </div>
    </section>
    <h2 class="rm-h">${icon('users')}الفريق، الأحوج للمتابعة أولاً</h2>
    <div class="rm-grid">${rows.length ? rows.map(card).join('') : empty('لا أعضاء بعد', 'users')}</div>
    <p class="muted small">آخر نشاط = آخر تحديث سجّله في الموقع. ${icon('bell')} = أجهزة فعّل عليها الإشعارات.</p>`;
}

function sendOne(name) {
  const r = rowsData().find((x) => x.m.name === name);
  if (!r) return;
  openWA(r.info.phone || '', personMessage(name, r.open));
  if (!r.info.phone) toast(`لا رقم لـ${first(name)}: اختر المحادثة يدوياً في واتساب`, 'info', 5000);
  adminCall('logReminder', { name, via: 'واتساب', text: `${r.late.length} متأخرة، ${r.now.length} قريبة` }).catch(() => {});
}

export const remind = {
  title: 'المتابعة والتذكير',
  private: true,
  supervisor: true,
  render() {
    return `<section class="page-head"><div class="wrap ph-in">
        <div><span class="eyebrow"><b>${icon('wa')}</b>للمشرفين</span><h1>المتابعة والتذكير</h1>
          <p>من يحتاج تذكيراً اليوم، ورسائل واتساب جاهزة بمهام كل شخص ورابط تطبيق الجوال. مجاني: يفتح واتساب والرسالة مكتوبة، وأنت تضغط إرسال.</p></div>
      </div></section>
      <div class="wrap" data-rm>${users ? body() : '<div class="loading"><span class="spinner"></span></div>'}</div>`;
  },
  async mount(root) {
    const box = root.querySelector('[data-rm]');
    const paint = () => { box.innerHTML = body(); };
    root._rmPaint = paint;
    const load = async () => {
      try { users = (await adminCall('users')).users; } catch (e) { toast(e.message, 'err'); users ||= []; }
      if (root.isConnected) paint();
    };
    load();
    box.addEventListener('click', async (e) => {
      const t = e.target;
      const one = t.closest('[data-wa-one]');
      if (one) { sendOne(one.dataset.waOne); return; }
      const cp = t.closest('[data-copy-one]');
      if (cp) {
        const r = rowsData().find((x) => x.m.name === cp.dataset.copyOne);
        try { await navigator.clipboard.writeText(personMessage(r.m.name, r.open)); toast('نُسخت الرسالة'); } catch { toast('تعذّر النسخ', 'err'); }
        return;
      }
      if (t.closest('[data-wa-digest]')) { openWA('', teamDigest(S.tasks, S.approvals)); adminCall('logReminder', { name: 'قروب الفريق', via: 'واتساب', text: 'ملخص اليوم' }).catch(() => {}); return; }
      if (t.closest('[data-copy-digest]')) {
        try { await navigator.clipboard.writeText(teamDigest(S.tasks, S.approvals)); toast('نُسخ الملخص، الصقه في القروب'); } catch { toast('تعذّر النسخ', 'err'); }
        return;
      }
      if (t.closest('[data-q-start]') || t.closest('[data-q-next]')) {
        if (t.closest('[data-q-start]')) { queue = rowsData().filter((r) => r.late.length || r.flag.length || r.now.length).map((r) => r.m.name); qi = 0; }
        if (qi >= queue.length) { toast('انتهى التذكير ✅', 'gold'); paint(); return; }
        const name = queue[qi++];
        sendOne(name);
        const q = box.querySelector('.rm-queue');
        q.querySelectorAll('.rm-q li').forEach((li, i) => li.classList.toggle('sent', i < qi));
        const btn = q.querySelector('[data-q-start],[data-q-next]');
        if (btn) {
          btn.outerHTML = qi < queue.length
            ? `<button type="button" class="btn primary shine" data-q-next>${icon('arrow')}التالي: ${esc(queue[qi])} (${qi + 1}/${queue.length})</button>`
            : `<button type="button" class="btn ghost" data-q-next>${icon('check')}تم، إنهاء</button>`;
        }
      }
    });
    box.addEventListener('change', async (e) => {
      const inp = e.target.closest('[data-phone]');
      if (!inp) return;
      const raw = inp.value.trim();
      const n = normPhone(raw);
      if (raw && !/^9665\d{8}$/.test(n) && n.length < 8) { toast('رقم غير صالح. مثال: 0501234567', 'err'); return; }
      try {
        const r = await adminCall('setPhone', { name: inp.dataset.phone, phone: raw });
        const u = users.find((x) => x.name === r.name);
        if (u) u.phone = r.phone;
        inp.value = r.phone ? `+${r.phone}` : '';
        forgetPhones();
        toast(r.phone ? `حُفظ رقم ${first(r.name)}` : `حُذف رقم ${first(r.name)}`);
      } catch (err) { toast(err.message, 'err'); }
    });
  },
  soft(root) {
    const a = document.activeElement;
    if (a?.matches?.('[data-phone]')) return; // don't wipe a number being typed
    root._rmPaint?.();
  },
  unmount() { users = null; queue = []; qi = 0; },
};

