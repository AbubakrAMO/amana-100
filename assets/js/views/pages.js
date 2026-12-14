import { CONFIG } from '../config.js';
import { S, isSup, canAdd, isOn, canEdit, statTasks } from '../state.js';
import {
  esc, today, addDays, isLate, isDone, stats, nTasks, fmtDate, parseISO, MONTHS, WEEKDAYS, phaseMeta, timeAgo,
  STATUS, relDue, isoOf, isRepeat, repeatsOn, dayState, repeatLabel,
} from '../util.js';
import { icon } from '../icons.js';
import { sqRing, taskCard, roleBadge, empty, sectionHead, statusStack, memberTitle, personBadge } from './common.js';
import { pickFace } from '../faces.js';
import { memberCard } from './home.js';
import { login, saveApproval, adminCall, changePassword } from '../actions.js';
import { modal, toast } from '../ui.js';
import { MODE, ON_SHEET, api } from '../api.js';
import { pushStatus } from '../push.js';
import { startItems, startHTML, startHidden, hideStart, markDone, appSeen, askPhone } from '../start.js';
import { loadNotes, upcomingNotes, fmtRemind } from './notes.js';

const pageHead = (eyebrow, ico, title, sub = '', side = '') => `
  <section class="page-head"><div class="wrap ph-in">
    <div><span class="eyebrow"><b>${icon(ico)}</b>${eyebrow}</span><h1>${title}</h1>${sub ? `<p>${sub}</p>` : ''}</div>${side}
  </div></section>`;

/* ------------------------------------------------------------------ my tasks */
function personBody(name, mine) {
  const t0 = today();
  const everything = S.tasks.filter((t) => isOn(t, name));
  // recurring work has its own group: it is never late and never «لاحقاً»
  const daily = everything.filter((t) => isRepeat(t) && !isDone(t));
  const all = everything.filter((t) => !isRepeat(t) || isDone(t));
  const s = stats(all);
  const groups = [
    ['يومية ومتكررة', 'repeat', daily, 'rep'],
    ['متأخرة', 'alert', all.filter((t) => isLate(t)), 'bad'],
    ['اليوم وغداً', 'bolt', all.filter((t) => !isDone(t) && t.due >= t0 && t.due <= addDays(t0, 1)), 'hot'],
    ['هذا الأسبوع', 'calendar', all.filter((t) => !isDone(t) && t.due > addDays(t0, 1) && t.due <= addDays(t0, 7)), ''],
    ['لاحقاً', 'clock', all.filter((t) => !isDone(t) && (!t.due || t.due > addDays(t0, 7))), ''],
    ['منجزة', 'check', all.filter(isDone), 'done'],
  ];
  // daily: today's still-required first, then done/not required today
  const rank = (t) => (repeatsOn(t) ? { '': 0, done: 1, skip: 2 }[dayState(t)] : 3);
  const sort = (l) => l.sort((a, b) => (isRepeat(a) ? rank(a) - rank(b) : ((a.due || '9') < (b.due || '9') ? -1 : 1)));
  return `
    <div class="wrap">
      <div class="me-stats rv">
        ${sqRing(s.pct, 'xl')}
        <div class="me-nums">
          <div><b>${s.total}</b><span>المهام</span></div>
          <div><b>${s.prog}</b><span>قيد التنفيذ</span></div>
          <div><b>${s.rev}</b><span>في المراجعة</span></div>
          <div><b>${s.done}</b><span>منجزة</span></div>
          <div class="${s.late ? 'bad' : ''}"><b>${s.late}</b><span>متأخرة</span></div>
        </div>
        ${statusStack(all)}
      </div>
      ${groups.map(([label, ico, list, cls]) => list.length ? `
        <section class="me-group ${cls}">
          <h2>${icon(ico)}${label}<span class="count">${list.length}</span></h2>
          <div class="cards" data-stagger>${sort(list).map((t) => taskCard(t, { showWho: !mine && false, drag: false })).join('')}</div>
        </section>` : '').join('')}
      ${!everything.length ? empty(mine ? 'لا مهام مسندة لك بعد. أضف مهمتك الأولى.' : 'لا مهام مسندة بعد', 'target') : ''}
    </div>`;
}

/* «خطة اليوم»: what is late, due today and tomorrow, my reminders, and shortcuts */
const hijri = () => {
  try { return new Intl.DateTimeFormat('ar-SA-u-ca-islamic-umalqura-nu-latn', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date()); } catch { return ''; }
};
export const greeting = () => { const h = new Date().getHours(); return h < 12 ? 'صباح الخير' : 'مساء الخير'; };
function notesBlock() {
  const list = upcomingNotes(3);
  return list.length ? `<ul class="tp-notes">${list.map((n) => `<li class="${new Date(n.remindAt) < new Date() ? 'due' : ''}"><a href="#/notes">${icon('clock')}<span>${esc(n.text.slice(0, 70))}</span><small>${fmtRemind(n.remindAt)}</small></a></li>`).join('')}</ul>`
    : `<p class="muted small">لا تذكيرات قادمة. <a href="#/notes">ملاحظاتي الخاصة</a></p>`;
}
function todayPlan(name) {
  const t0 = today();
  const d = parseISO(t0);
  const mine = S.tasks.filter((t) => isOn(t, name) && !isDone(t));
  // today's recurring tasks: still required ones lead the plan; done / not required show ticked
  const daily = mine.filter((t) => repeatsOn(t, t0)).sort((a, b) => (!!dayState(a, t0)) - (!!dayState(b, t0)));
  const late = mine.filter((t) => isLate(t)).sort((a, b) => (a.due < b.due ? -1 : 1));
  const now = mine.filter((t) => t.due === t0);
  const tom = mine.filter((t) => t.due === addDays(t0, 1));
  const focus = [...late, ...now, ...tom].slice(0, 6);
  const next = mine.filter((t) => t.due > addDays(t0, 1)).sort((a, b) => (a.due < b.due ? -1 : 1))[0];
  const left = Math.max(0, Math.round((new Date(CONFIG.CEREMONY) - Date.now()) / 864e5));
  const doneToday = S.tasks.filter((t) => isOn(t, name) && isDone(t) && t.doneAt && t.doneAt.slice(0, 10) === t0).length
    + daily.filter((t) => dayState(t, t0) === 'done').length;
  const dRow = (t) => {
    const st = dayState(t, t0);
    return `<li class="rep day-${st || 'due'}" data-open="${esc(t.id)}" tabindex="0" style="--c:${phaseMeta(t.phase).color}">
      ${canEdit(t) ? `<button class="tp-adv${st === 'done' ? ' on' : ''}" data-advance="${esc(t.id)}" title="${st === 'done' ? 'أُنجزت اليوم · اضغط للتراجع' : 'أنجزتها اليوم'}" aria-label="${esc(t.id)}: أنجزتها اليوم">${icon('check')}</button>` : ''}
      <span class="tid">${esc(t.id)}</span><p>${esc(t.title)}</p><small>${icon('repeat')}${st === 'done' ? 'أُنجزت اليوم' : st === 'skip' ? 'مستبعدة اليوم' : `يومية · ${esc(repeatLabel(t.repeat))}`}</small>
    </li>`;
  };
  const row = (t) => `<li class="${isLate(t) ? 'late' : ''}" data-open="${esc(t.id)}" tabindex="0" style="--c:${phaseMeta(t.phase).color}">
      ${canEdit(t) ? `<button class="tp-adv" data-advance="${esc(t.id)}" title="الخطوة التالية: ${esc(t.status === 'لم تبدأ' ? 'قيد التنفيذ' : t.status === 'قيد التنفيذ' ? 'مراجعة واعتماد' : 'منجزة')}" aria-label="نقل ${esc(t.id)} للحالة التالية">${icon('check')}</button>` : ''}
      <span class="tid">${esc(t.id)}</span><p>${esc(t.title)}</p><small class="${isLate(t) ? 'bad' : ''}">${relDue(t)} · ${esc(t.status)}</small>
    </li>`;
  return `<section class="today-plan rv">
    <div class="tp-date">
      <b>${WEEKDAYS[d.getDay()]}</b><span class="tp-day">${d.getDate()} ${MONTHS[d.getMonth()]}</span><small>${hijri()}</small>
      <span class="tp-left">${icon('timer')}باقي <b>${left}</b> يوماً على الحفل</span>
      ${doneToday ? `<span class="tp-done">${icon('sparkle')}أنجزت اليوم ${doneToday}</span>` : ''}
    </div>
    <div class="tp-focus">
      <h2>${icon('today')}خطة اليوم</h2>
      ${daily.length ? `<ol class="tp-daily" aria-label="مهام اليوم المتكررة">${daily.map(dRow).join('')}</ol>` : ''}
      ${focus.length ? `<ol>${focus.map(row).join('')}</ol>` : daily.length ? '' : `<p class="tp-free">${icon('check')}لا شيء مستحق اليوم أو غداً.${next ? ` التالي: <a href="#/t/${esc(next.id)}">${esc(next.id)}</a> ${relDue(next)}.` : ''}</p>`}
    </div>
    <aside class="tp-side">
      <h3>${icon('note')}تذكيراتي</h3>
      <div data-tp-notes>${notesBlock()}</div>
      <div class="tp-tiles">
        <button type="button" data-quick-note>${icon('note')}<span>ملاحظة سريعة</span></button>
        <a href="app.html">${icon('phone')}<span>تطبيق الجوال</span></a>
        <a href="#/settings">${icon('bell')}<span>الإشعارات</span></a>
      </div>
    </aside>
  </section>`;
}

/* «ابدأ هنا» on top of «مهامي» until every step is done (or the person hides it) */
let pushSt = null; // notifications on this device
const meCall = (action, payload = {}) => api.call(action, { token: S.token, ...payload });
function startBlock() {
  const m = S.me;
  if (!m || startHidden(m.name)) return '';
  const items = startItems({ me: m, where: 'site', push: pushSt, installed: appSeen(m.name) });
  return items.every((x) => x.done) ? '' : startHTML(items, { cls: 'rv' });
}
function startClick(e, root) {
  const redraw = () => root.dispatchEvent(new CustomEvent('redraw', { bubbles: true }));
  const who = S.me?.name;
  if (e.target.closest('[data-start-hide]')) {
    hideStart(who);
    redraw();
    toast('أُخفيت القائمة. تعيدها من البحث السريع (Ctrl+K) ← «ابدأ هنا»', 'info', 6000);
    return;
  }
  const mk = e.target.closest('[data-start-mark]');
  if (mk) { markDone(mk.dataset.startMark, who); redraw(); return; }
  const b = e.target.closest('[data-start-do]');
  if (!b) return;
  const k = b.dataset.startDo;
  if (k === 'tour') document.dispatchEvent(new Event('a100:tour'));
  else if (k === 'pw') changePassword().then(redraw);
  else if (k === 'phone') askPhone(meCall, S.me).then((ok) => { if (ok) redraw(); });
  else if (k === 'push' || k === 'app') {
    pushSt = null; // checked again on the way back
    location.hash = '#/settings';
    if (k === 'app') setTimeout(() => document.querySelector('[data-set-app]')?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 450);
  }
}

export const me = {
  title: 'مهامي',
  private: true,
  render() {
    const m = S.me;
    const title = S.team.find((x) => x.name === m.name)?.title || m.title || '';
    return pageHead('مهامي', 'target', `${greeting()}، ${esc(m.name.split(' ')[0])}`, `${esc(title)} · ${m.role === 'supervisor' ? 'مشرف: تعدّل وتوزّع كل المهام' : m.role === 'client' ? 'حساب عرض' : 'تعدّل مهامك وتضيف مهام لنفسك'}`,
      canAdd() ? `<button class="btn primary shine" data-new>${icon('plus')}مهمة جديدة</button>` : '')
      + `<div class="wrap">${startBlock()}${m.role !== 'client' ? todayPlan(m.name) : ''}</div>` + personBody(m.name, true);
  },
  mount(root) {
    if (pushSt == null && !startHidden(S.me?.name)) pushStatus().then((s) => { pushSt = s; if (root.isConnected) root.dispatchEvent(new CustomEvent('redraw', { bubbles: true })); }).catch(() => {});
    root.querySelector('[data-start]')?.addEventListener('click', (e) => startClick(e, root));
    loadNotes().then(() => { const b = root.querySelector('[data-tp-notes]'); if (b) b.innerHTML = notesBlock(); });
    root.querySelector('[data-quick-note]')?.addEventListener('click', () => document.dispatchEvent(new CustomEvent('a100:note', { detail: {} })));
  },
  soft: null,
};

export const person = {
  title: 'عضو الفريق',
  private: true,
  render(name) {
    const m = S.team.find((x) => x.name === name);
    if (!m) return pageHead('الفريق', 'users', 'غير موجود', 'هذا الاسم ليس في الفريق الحالي.');
    // colleagues' work is for supervisors only; members see their own page in full
    if (!isSup() && name !== S.me?.name) {
      return pageHead('الفريق', 'users', `${personBadge(m.name, m.title, 'lg')} ${esc(m.name)}`, esc(m.title)) + `
        <div class="wrap"><div class="empty-note">${icon('lock')}<p>تفاصيل مهام الزملاء تظهر للمشرفين فقط. تقدر تتواصل مع ${esc(m.name.split(' ')[0])} من محادثة أي مهمة مشتركة بينكم.</p>
        <a class="btn" href="#/me">${icon('target')}مهامي</a></div></div>`;
    }
    return pageHead('الفريق', 'users', `${personBadge(m.name, m.title, 'lg')} ${esc(m.name)}`, esc(m.title),
      isSup() ? `<button class="btn primary shine" data-new data-assignee="${esc(m.name)}">${icon('plus')}مهمة لـ${esc(m.name.split(' ')[0])}</button>` : '') + personBody(m.name, false);
  },
};

/* ------------------------------------------------------------------ team (public) */
export const team = {
  title: 'الفريق',
  render() {
    const full = isSup();
    const s = stats(statTasks());
    const roles = {};
    S.team.forEach((m) => { roles[m.title] = (roles[m.title] || 0) + 1; });
    return pageHead('الفريق', 'users', 'فريق التشغيل', `${S.team.length} متخصصاً · ${nTasks(s.total)} · ${s.pct}٪ إنجاز`) + `
      <div class="wrap">
        <div class="roles rv">${Object.entries(roles).map(([r, n]) => `<span class="role-chip">${roleBadge(r, 'xs')}${esc(r)}<b>${n}</b></span>`).join('')}</div>
        <div class="team-grid big" data-stagger>${S.team.map((m) => memberCard(m, full)).join('')}</div>
        ${full ? '' : `<p class="center muted">${S.scope === 'full' ? 'تفاصيل مهام كل عضو تظهر للمشرفين فقط.' : 'تفاصيل الفريق متاحة للمشرفين بعد تسجيل الدخول.'}</p>`}
      </div>`;
  },
};

/* ------------------------------------------------------------------ calendar */
export const calendar = {
  title: 'التقويم',
  private: true,
  render() {
    const [a, b] = CONFIG.RANGE;
    const months = [];
    for (let d = parseISO(a); d <= parseISO(b); d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) months.push(new Date(d.getFullYear(), d.getMonth(), 1));
    const t0 = today();
    const cer = CONFIG.CEREMONY.slice(0, 10);
    const mineOnly = S.ui.calMine;
    const list = S.tasks.filter((t) => !mineOnly || isOn(t, S.me?.name));
    return pageHead('التقويم', 'calendar', 'تقويم التسليم والنشر', 'كل مهمة في يوم تسليمها، ونقطة لكل موعد نشر. اضغط أي مهمة لفتحها.',
      `<label class="tog"><input type="checkbox" data-cal-mine${mineOnly ? ' checked' : ''}><span>مهامي فقط</span></label>`) + `
      <div class="wrap">${months.map((m) => {
        const first = new Date(m);
        const lead = first.getDay();
        const days = new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate();
        const cells = [];
        for (let i = 0; i < lead; i++) cells.push('<div class="cal-d pad"></div>');
        for (let d = 1; d <= days; d++) {
          const iso = isoOf(new Date(m.getFullYear(), m.getMonth(), d));
          const due = list.filter((t) => t.due === iso);
          const pub = list.filter((t) => t.publish === iso);
          const ph = CONFIG.PHASES.find((p) => iso >= p.from && iso <= p.to);
          cells.push(`<div class="cal-d${iso === t0 ? ' today' : ''}${iso === cer ? ' cer' : ''}${iso < t0 ? ' past' : ''}" style="--c:${ph ? ph.color : 'transparent'}">
            <span class="cal-n">${d}${iso === cer ? '<em>الحفل</em>' : iso === t0 ? '<em>اليوم</em>' : ''}</span>
            ${pub.length ? `<span class="cal-pub" title="${pub.length} نشر">${icon('send')}${pub.length}</span>` : ''}
            <div class="cal-items">${due.slice(0, 4).map((t) => `<button class="cal-t st-${isLate(t) ? 'late' : isDone(t) ? 'done' : 'open'}" data-open="${esc(t.id)}" style="--c:${phaseMeta(t.phase).color}" title="${esc(t.title)} · ${esc(t.assignee)}"><b>${esc(t.id)}</b>${esc(t.title)}</button>`).join('')}${due.length > 4 ? `<span class="cal-more">+${due.length - 4}</span>` : ''}</div>
          </div>`);
        }
        return `<section class="cal rv"><h2>${MONTHS[m.getMonth()]} ${m.getFullYear()}</h2>
          <div class="cal-grid">${WEEKDAYS.map((w) => `<div class="cal-w">${w}</div>`).join('')}${cells.join('')}</div></section>`;
      }).join('')}</div>`;
  },
  mount(root) {
    root.querySelector('[data-cal-mine]')?.addEventListener('change', (e) => { S.ui.calMine = e.target.checked; root.dispatchEvent(new CustomEvent('redraw', { bubbles: true })); });
  },
};

/* ------------------------------------------------------------------ approvals */
export const approvals = {
  title: 'الاعتمادات',
  private: true,
  render() {
    const sup = isSup();
    const t0 = today();
    const L = S.lists.approval?.length ? S.lists.approval : ['معلّق', 'تم الاعتماد', 'مرفوض/يحتاج تعديل'];
    const list = [...S.approvals].sort((a, b) => ((a.status === 'تم الاعتماد') - (b.status === 'تم الاعتماد')) || (a.before < b.before ? -1 : 1));
    return pageHead('الاعتمادات', 'flag', 'الاعتمادات والموافقات', 'كل قرار مطلوب من خارج الفريق، ومتى يجب أن يصل، وماذا يوقف إن تأخر.' + (sup ? '' : ' تحديث الحالة للمشرفين.')) + `
      <div class="wrap"><ul class="appr-list full" data-stagger>${list.map((a, i) => {
        const late = a.status !== 'تم الاعتماد' && a.before && a.before < t0;
        const k = a.status === 'تم الاعتماد' ? 'ok' : /مرفوض/.test(a.status) ? 'bad' : 'wait';
        return `<li class="shine rv ap-${k}${late ? ' late' : ''}">
          <span class="ap-date"><b>${a.before ? parseISO(a.before).getDate() : '—'}</b><small>${a.before ? MONTHS[parseISO(a.before).getMonth()] : ''}</small></span>
          <div><p>${esc(a.item)}</p><small>يوقف: ${esc(a.blocks || '—')} · المسؤول: ${esc(a.owner || '—')}${late ? ' · <b class="bad">تجاوز موعده</b>' : ''}</small>
            ${sup ? `<input class="ap-note" data-ap-note="${i}" value="${esc(a.notes)}" placeholder="ملاحظة">` : a.notes ? `<small class="ap-n">${esc(a.notes)}</small>` : ''}</div>
          ${sup ? `<select class="ap-sel ap-${k}" data-ap="${i}">${L.map((v) => `<option${v === a.status ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select>` : `<span class="pill ap ap-${k}">${esc(a.status)}</span>`}
        </li>`;
      }).join('')}</ul></div>`;
  },
  mount(root) {
    const list = () => [...S.approvals].sort((a, b) => ((a.status === 'تم الاعتماد') - (b.status === 'تم الاعتماد')) || (a.before < b.before ? -1 : 1));
    root.addEventListener('change', (e) => {
      const s = e.target.closest('[data-ap]');
      if (s) saveApproval(list()[+s.dataset.ap], { status: s.value });
      const n = e.target.closest('[data-ap-note]');
      if (n) saveApproval(list()[+n.dataset.apNote], { notes: n.value.trim() });
    });
  },
};

/* ------------------------------------------------------------------ admin */
let usersCache = null;
let appUsers = null; // who opened the phone app recently (from the activity log)
/* «جاهزية»: has each member finished «ابدأ هنا»? (own password, WhatsApp, notifications on a device, the phone app) */
const READY = [
  ['key', 'كلمة مرور خاصة', (u) => !u.mustChange],
  ['wa', 'رقم واتساب', (u) => !!u.phone || u.role === 'client'],
  ['bell', 'الإشعارات على جهاز', (u) => (u.devices || 0) > 0],
  ['phone', 'فتح تطبيق الجوال', (u) => !!appUsers?.has(u.name)],
];
const readyOf = (u) => READY.map(([, , ok]) => ok(u));
const readyCell = (u) => `<span class="rdy">${READY.map(([ico, label, ok]) => {
  const on = ok(u);
  return `<i class="${on ? 'on' : ''}" title="${label}: ${on ? 'تم' : 'لم يتم بعد'}" aria-label="${label}: ${on ? 'تم' : 'لم يتم بعد'}">${icon(ico)}</i>`;
}).join('')}</span>`;
function readySummary() {
  if (!usersCache?.length) return '';
  const act = usersCache.filter((u) => u.active);
  const all = act.filter((u) => readyOf(u).every(Boolean)).length;
  return `<p class="ready-sum"><span><b>${all} من ${act.length}</b> أكملوا خطوات «ابدأ هنا»</span>
    ${READY.map(([ico, label]) => `<span class="rdy"><i class="on">${icon(ico)}</i>${label}</span>`).join('')}</p>`;
}
export const admin = {
  title: 'الإدارة',
  private: true,
  supervisor: true,
  render() {
    const ROLE = { member: 'عضو', supervisor: 'مشرف', client: 'عميل (عرض فقط)' };
    return pageHead('الإدارة', 'key', 'الفريق والصلاحيات', 'أضف أعضاء، غيّر الصلاحيات، وأصدر كلمة مرور مؤقتة لمن نسي كلمته.',
      `<button class="btn primary shine" data-add-user>${icon('plus')}عضو جديد</button>`) + `
      <div class="wrap">
        ${readySummary()}
        <div class="table-wrap"><table class="ttable admin">
          <thead><tr><th>الاسم</th><th>المسمى</th><th>الصلاحية</th><th>آخر دخول</th><th>الجاهزية</th><th>الحالة</th><th></th></tr></thead>
          <tbody id="users">${usersCache ? usersCache.map((u) => `<tr class="${u.active ? '' : 'off'}">
            <td><button type="button" class="who face-btn" data-face="${esc(u.name)}" title="تغيير صورة ${esc(u.name)}">${personBadge(u.name, u.title, 'xs')}${esc(u.name)}</button></td>
            <td>${esc(u.title)}</td>
            <td><select data-role="${esc(u.name)}">${Object.entries(ROLE).map(([k, v]) => `<option value="${k}"${u.role === k ? ' selected' : ''}>${v}</option>`).join('')}</select></td>
            <td class="nowrap">${u.lastLogin ? timeAgo(u.lastLogin) : '<span class="muted">لم يدخل بعد</span>'}${u.mustChange ? '<small>بكلمة مؤقتة</small>' : ''}</td>
            <td>${readyCell(u)}</td>
            <td><label class="tog sm"><input type="checkbox" data-active="${esc(u.name)}"${u.active ? ' checked' : ''}><span>${u.active ? 'نشط' : 'موقوف'}</span></label></td>
            <td><button class="btn ghost sm" data-reset="${esc(u.name)}">${icon('key')}كلمة مؤقتة</button></td>
          </tr>`).join('') : `<tr><td colspan="7">${empty('جارٍ تحميل الفريق…', 'sync')}</td></tr>`}</tbody>
        </table></div>
        ${ON_SHEET ? `<div class="admin-help rv">
          <h3>${icon('sheet')}كيف يعمل الربط مع الشيت</h3>
          <ul>
            <li>كل تعديل في الموقع يُكتب في ورقة «المهام الرئيسية» فوراً، ويُسجَّل في ورقة «سجل النشاط».</li>
            <li>أي تعديل يدوي في الشيت يظهر في الموقع خلال ${Math.round(CONFIG.POLL_MS / 1000)} ثانية تقريباً.</li>
            <li>كلمات المرور محفوظة مشفّرة في ورقة مخفية «_المستخدمين»، ولا تظهر لأحد.</li>
            <li>العضو الجديد يُضاف لقائمة المسؤولين في الشيت تلقائياً.</li>
          </ul>
          <a class="btn ghost sm" href="${CONFIG.SHEET_URL}" target="_blank" rel="noopener">${icon('sheet')}فتح الشيت</a>
        </div>` : `<div class="admin-help rv">
          <h3>${icon('key')}الحسابات والبيانات</h3>
          <ul>
            <li>كل تعديل يُحفظ في قاعدة البيانات فوراً ويظهر عند الفريق خلال ثوانٍ، ويُسجَّل في «النشاط».</li>
            <li>كلمات المرور محفوظة مشفّرة، ولا يراها أحد حتى المشرفون.</li>
            <li>«كلمة مؤقتة» تولّد رسالة جاهزة بالاسم وكلمة المرور لترسلها للعضو.</li>
          </ul>
        </div>`}
      </div>`;
  },
  async mount(root) {
    const load = async () => {
      const opens = adminCall('log', { action: 'فتح', q: 'التطبيق', limit: 300 }).then((r) => new Set((r.items || []).map((x) => x.by))).catch(() => new Set());
      try { usersCache = (await adminCall('users')).users; } catch (e) { toast(e.message, 'err'); usersCache = []; }
      appUsers = await opens;
      root.dispatchEvent(new CustomEvent('redraw', { bubbles: true }));
    };
    if (!usersCache) load();
    const site = location.origin + location.pathname;
    const shareMsg = (name, temp) => `أهلاً ${name}،
هذه بيانات دخولك إلى «غرفة عمليات المئوية»:
${site}
الاسم: ${name}
كلمة المرور المؤقتة: ${temp}
سيُطلب منك اختيار كلمة مرور جديدة عند أول دخول.`;
    const showTemp = (name, temp) => modal({
      title: 'كلمة مرور مؤقتة',
      body: `<p>انسخ الرسالة وأرسلها إلى <b>${esc(name)}</b> بشكل خاص. سيُطلب منه اختيار كلمة خاصة عند أول دخول.</p><div class="temp-pw"><code>${esc(temp)}</code></div><textarea class="share-msg" readonly rows="6">${esc(shareMsg(name, temp))}</textarea><button type="button" class="btn primary sm" data-copy>${icon('sheet')}نسخ الرسالة</button>`,
      onMount: (d) => d.querySelector('[data-copy]').addEventListener('click', (e) => { navigator.clipboard?.writeText(shareMsg(name, temp)); e.currentTarget.textContent = 'نُسخت ✓'; }),
    });
    root.addEventListener('click', async (e) => {
      const r = e.target.closest('[data-reset]');
      if (r) {
        try { const x = await adminCall('resetPassword', { name: r.dataset.reset }); showTemp(x.name, x.temp); load(); } catch (err) { toast(err.message, 'err'); }
      }
      if (e.target.closest('[data-add-user]')) {
        const v = await modal({
          title: 'عضو جديد',
          body: `<label class="field"><span>الاسم (كما سيظهر في الموقع)</span><input name="name" required></label>
            <label class="field"><span>المسمى الوظيفي</span><input name="title" placeholder="مثال: مصمم موشن"></label>
            <label class="field"><span>الصلاحية</span><select name="role"><option value="member">عضو</option><option value="supervisor">مشرف</option><option value="client">عميل (عرض فقط)</option></select></label>`,
          actions: [{ label: 'إضافة', primary: true, validate: (f) => (f.name.value.trim() ? '' : 'اكتب الاسم'), value: (f) => ({ name: f.name.value.trim(), title: f.title.value.trim(), role: f.role.value }) }, { label: 'إلغاء', value: null }],
        });
        if (!v) return;
        try { const x = await adminCall('saveUser', v); if (x.temp) showTemp(v.name, x.temp); load(); } catch (err) { toast(err.message, 'err'); }
      }
    });
    root.addEventListener('change', async (e) => {
      const s = e.target.closest('[data-role],[data-active]');
      if (!s) return;
      const name = s.dataset.role || s.dataset.active;
      const u = usersCache.find((x) => x.name === name);
      try {
        await adminCall('saveUser', { name, title: u.title, role: s.dataset.role ? s.value : u.role, active: s.dataset.active ? s.checked : u.active });
        toast('تم الحفظ');
        load();
      } catch (err) { toast(err.message, 'err'); load(); }
    });
  },
  unmount() { usersCache = null; appUsers = null; },
};

/* ------------------------------------------------------------------ login */
export const loginView = {
  title: 'دخول الفريق',
  render() {
    if (S.token && S.me) {
      return `<section class="auth"><div class="auth-card shine"><h1>أنت مسجّل الدخول</h1><p>${esc(S.me.name)}</p>
        <div class="row"><a class="btn primary" href="#/me">مهامي</a><button class="btn ghost" data-pw>تغيير كلمة المرور</button></div></div></section>`;
    }
    return `
    <section class="auth">
      <div class="hero-bg" aria-hidden="true"><div class="grid"></div><div class="pat"></div><div class="glow g1"></div><div class="noise"></div></div>
      <form class="auth-card shine" id="login" autocomplete="on">
        <div class="auth-logos"><img src="assets/img/amana-white.png" alt="أمانة محافظة جدة"><i></i><img src="assets/img/ifocus-on-dark.png" alt="آي فوكس"></div>
        <h1>دخول الفريق</h1>
        <p>${esc(CONFIG.SITE_NAME)}: كل عضو يدخل باسمه ليعدّل مهامه ويتابع الحملة.</p>
        <label class="field" data-who><span>الاسم</span><select name="name" required autocomplete="username">
          <option value="">اختر اسمك</option>${(S.names?.length ? S.names : S.team.map((m) => m.name)).map((n) => `<option>${esc(n)}</option>`).join('')}
        </select><button type="button" class="link-btn" data-by-mail>الدخول بالإيميل</button></label>
        <label class="field"><span>كلمة المرور</span><input type="password" name="password" required autocomplete="current-password"></label>
        <p class="form-err" hidden></p>
        <button class="btn primary shine wide" type="submit">${icon('lock')}دخول</button>
        <p class="muted small">${MODE === 'demo' ? 'معاينة محلية: كلمة المرور لأي اسم هي <b>demo</b>.' : 'أول مرة؟ اطلب كلمة مرور مؤقتة من المشرف، وستختار كلمتك عند أول دخول.'}</p>
      </form>
    </section>`;
  },
  mount(root) {
    root.querySelector('[data-pw]')?.addEventListener('click', () => changePassword());
    const f = root.querySelector('#login');
    if (!f) return;
    // sign in with the email saved in الإعدادات instead of picking a name
    f.addEventListener('click', (e) => {
      if (!e.target.closest('[data-by-mail]')) return;
      f.querySelector('[data-who]').outerHTML = `<label class="field" data-who><span>الإيميل</span><input type="email" name="name" dir="ltr" required autocomplete="username" placeholder="name@example.com"></label>`;
      f.name.focus();
    });
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = f.querySelector('.form-err');
      const btn = f.querySelector('[type=submit]');
      err.hidden = true;
      if (!f.name.value.trim()) { err.textContent = f.name.type === 'email' ? 'اكتب إيميلك' : 'اختر اسمك من القائمة'; err.hidden = false; return; }
      btn.disabled = true; btn.classList.add('busy');
      try {
        await login(f.name.value.trim(), f.password.value);
        const next = sessionStorage.getItem('a100.next') || '#/me';
        sessionStorage.removeItem('a100.next');
        location.hash = next;
      } catch (x) {
        err.textContent = x.message; err.hidden = false;
        f.classList.remove('shake'); void f.offsetWidth; f.classList.add('shake');
      } finally {
        btn.disabled = false; btn.classList.remove('busy');
      }
    });
  },
};
