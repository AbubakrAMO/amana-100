import { CONFIG } from './config.js';
import { S, hooks, isSup, canEdit } from './state.js';
import { MODE, BACKEND, ON_SHEET, resetDemo, api } from './api.js';
import { $, esc, nextStatus, isRepeat, repeatsOn, dayState } from './util.js';
import { icon } from './icons.js';
import { faceHTML, pickFace } from './faces.js';
import { closeDrawer, paintSync, setSync, toast } from './ui.js';
import { refresh, poll, logout, changePassword, saveTask, track, findTask, setDay } from './actions.js';
import * as fx from './fx.js';
import { initNotify, setTitle, liveUp, onSessionChange, announce } from './notify.js';
import { initPalette, openPalette } from './palette.js';
import { burstFrom } from './celebrate.js';
import { home } from './views/home.js';
import { tasks } from './views/tasks.js';
import { me, person, team, calendar, approvals, admin, loginView } from './views/pages.js';
import { notesView, quickNote } from './views/notes.js';
import { timeline } from './views/timeline.js';
import { reports, exportCSV, exportICS } from './views/reports.js';
import { present } from './views/present.js';
import { remind } from './views/remind.js';
import { settings } from './views/settings.js';
import { openTask, newTask } from './views/editor.js';
import { projects, project } from './views/projects.js';
import { mind } from './views/mind.js';
import { space } from './views/space.js';
import { assign, waitingCount } from './views/assign.js';
import { inspo, archive } from './views/media.js';
import { suggest } from './views/suggest.js';
import { library } from './views/library.js';
import { log } from './views/log.js';
import { atlas } from './views/atlas.js';
import { paintTicker } from './ticker.js';
import { maybeTour, startTour, tourOpen } from './tour.js';
import { siteSteps } from './tour-steps.js';

const ROUTES = {
  '': home, tasks, me, p: person, team, calendar, approvals, admin, login: loginView,
  notes: notesView, timeline, reports, present, remind, settings,
  projects, project, mind, suggest, library, log, space, assign, inspo, archive, atlas,
};
// main bar + «المزيد» menu (more: true). sup: supervisors only
const NAV = [
  { r: '', label: 'الرئيسية', ico: 'home' },
  { r: 'me', label: 'مهامي', ico: 'target', priv: true },
  { r: 'tasks', label: 'المهام', ico: 'board', priv: true },
  { r: 'projects', label: 'المشاريع', ico: 'folder', priv: true, also: ['project'] },
  { r: 'space', label: 'فضاء الأفكار', ico: 'orbit', priv: true },
  { r: 'assign', label: 'التوزيع', ico: 'hand', sup: true, badge: waitingCount },
  { r: 'team', label: 'الفريق', ico: 'users', also: ['p'] },
  { r: 'atlas', label: 'أطلس الإلهام', ico: 'star' },
  { r: 'calendar', label: 'التقويم', ico: 'calendar', priv: true, more: true },
  { r: 'timeline', label: 'الخط الزمني', ico: 'gantt', priv: true, more: true },
  { r: 'approvals', label: 'الاعتمادات', ico: 'flag', priv: true, more: true },
  { r: 'mind', label: 'الخريطة الذهنية', ico: 'tree', priv: true, more: true },
  { r: 'inspo', label: 'الإلهام', ico: 'sparkle', priv: true, more: true },
  { r: 'archive', label: 'الأرشيف', ico: 'archive', priv: true, more: true },
  { r: 'library', label: 'المكتبة', ico: 'book', priv: true, more: true },
  { r: 'suggest', label: 'الاقتراحات', ico: 'bulb', priv: true, more: true, badge: () => (isSup() ? S.suggestNew : 0) },
  { r: 'reports', label: 'التقارير', ico: 'chart', sup: true, more: true },
  { r: 'log', label: 'سجل النشاط', ico: 'history', sup: true, more: true },
  { r: 'remind', label: 'المتابعة والتذكير', ico: 'wa', sup: true, more: true },
  { r: 'present', label: 'وضع العرض', ico: 'screen', sup: true, more: true },
];

let current = null; // { r, arg, view, el }

function parse() {
  const h = decodeURIComponent(location.hash.replace(/^#\/?/, ''));
  const [r = '', ...rest] = h.split('/');
  return { r: ROUTES[r] ? r : '', arg: rest.join('/'), raw: r };
}

/** #/t/B5 (links in notifications, WhatsApp and the palette) opens that task over the current page */
let pendingTask = '';
function openWhenReady(id) {
  if (S.scope === 'full' && S.tasks.length) {
    if (findTask(id)) openTask(id); else toast(`المهمة ${id} غير موجودة`, 'err');
    return;
  }
  pendingTask = id;
}
document.addEventListener('a100:synced', () => {
  if (pendingTask && S.scope === 'full') { const id = pendingTask; pendingTask = ''; setTimeout(() => openWhenReady(id), 60); }
});

/** full page render (route change) */
function go() {
  const { r, arg, raw } = parse();
  if (raw === 't' && arg) {
    if (!S.token) { sessionStorage.setItem('a100.next', location.hash); location.replace('#/login'); return; }
    const back = current ? `#/${current.r}${current.arg ? `/${current.arg}` : ''}` : '#/me';
    history.replaceState(null, '', back);
    if (!current) go();
    openWhenReady(arg);
    return;
  }
  const view = ROUTES[r];
  if (view.private && !S.token) {
    sessionStorage.setItem('a100.next', location.hash);
    location.replace('#/login');
    return;
  }
  if (view.supervisor && !isSup() && S.scope === 'full') { location.replace('#/'); return; }
  if (!view.bare) sessionStorage.setItem('a100.back', location.hash || '#/');
  closeDrawer();
  fx.transition(() => {
    current?.view.unmount?.();
    const placeholder = !!view.private && S.scope !== 'full';
    const el = document.createElement('div');
    el.className = `page page-${r || 'home'}`;
    el.innerHTML = placeholder ? loading() : view.render(arg);
    $('#view').replaceChildren(el);
    document.body.classList.toggle('bare', !!view.bare);
    current = { r, arg, view, el, placeholder };
    if (!placeholder) view.mount?.(el, arg);
    fx.enhance(el);
    if (!view.bare) window.scrollTo({ top: 0 });
    setTitle(`${view.title} | ${CONFIG.SITE_NAME}`);
    paintHeader();
  });
}

const loading = () => `<div class="wrap loading"><span class="spinner"></span><p>جارٍ جلب البيانات…</p></div>`;

let pendingSoft = false;
/** redraw after data changes without losing the user's place */
function soft() {
  if (!current) return;
  const { view, arg } = current;
  if (view.private && S.scope !== 'full') { if (!S.token) go(); return; }
  if (current.placeholder) { go(); return; }
  const a = document.activeElement;
  const typing = a && current.el.contains(a) && /INPUT|TEXTAREA|SELECT/.test(a.tagName) && a.type !== 'checkbox' && a.type !== 'radio';
  if (view.soft) { view.soft(current.el, arg); fx.enhance(current.el); paintHeader(); return; }
  if (typing) { pendingSoft = true; return; }
  const y = window.scrollY;
  const el = document.createElement('div');
  el.className = current.el.className;
  el.classList.add('soft');
  el.innerHTML = view.render(arg);
  current.el.replaceWith(el);
  current.el = el;
  view.mount?.(el, arg);
  el.querySelectorAll('.rv').forEach((x) => x.classList.add('in'));
  fx.enhance(el);
  window.scrollTo({ top: y });
  paintHeader();
}
document.addEventListener('focusout', () => { if (pendingSoft) { pendingSoft = false; setTimeout(soft, 50); } });

hooks.rerender = () => { soft(); if (!toured) setTimeout(tour, 900); };
hooks.refresh = refresh;

/* ---------- header ---------- */
function paintHeader() {
  const { r } = parse();
  const logged = !!S.token;
  const sup = isSup();
  const shown = NAV.filter((n) => (!n.priv || logged) && (!n.sup || sup));
  const isOnRoute = (n) => n.r === r || (n.also || []).includes(r);
  const link = (n) => { const b = n.badge?.() || 0; return `<a href="#/${n.r}" class="${isOnRoute(n) ? 'on' : ''}">${icon(n.ico)}<span>${n.label}</span>${b ? `<em class="nav-badge">${b}</em>` : ''}</a>`; };
  const more = shown.filter((n) => n.more);
  const moreOn = more.some(isOnRoute);
  const moreBadge = more.reduce((a, n) => a + (n.badge?.() || 0), 0);
  $('#nav').innerHTML = shown.filter((n) => !n.more).map(link).join('') + (more.length ? `
    <div class="nav-more"><button type="button" class="${moreOn ? 'on' : ''}" data-more aria-haspopup="true">${icon('menu')}<span>المزيد</span>${moreBadge ? `<em class="nav-badge">${moreBadge}</em>` : ''}</button>
      <div class="nav-menu" hidden>${more.map(link).join('')}</div></div>` : '');
  $('#account').innerHTML = logged && S.me
    ? `<button class="acct" data-menu aria-haspopup="true">${faceHTML(S.me.name, 'xs') || icon('user')}<span>${esc(S.me.name)}</span></button>
       <div class="menu" hidden>
         <p><b>${esc(S.me.name)}</b><small>${esc(S.me.title || '')} · ${S.me.role === 'supervisor' ? 'مشرف' : S.me.role === 'client' ? 'عميل' : 'عضو'}</small></p>
         <a href="#/me">${icon('target')}مهامي</a>
         <a href="#/notes">${icon('note')}ملاحظاتي الخاصة</a>
         <a href="#/suggest">${icon('bulb')}أرسل اقتراحاً</a>
         <a href="app.html">${icon('phone')}تطبيق الجوال</a>
         <button data-my-face>${icon('user')}صورتي</button>
         <a href="#/settings">${icon('sliders')}الإعدادات والإشعارات</a>
         ${sup ? `<a href="#/admin">${icon('key')}الإدارة والصلاحيات</a>` : ''}
         <button data-palette>${icon('search')}البحث السريع<kbd>Ctrl K</kbd></button>
         <button data-tour>${icon('help')}جولة تعريفية</button>
         <button data-pw>${icon('key')}تغيير كلمة المرور</button>
         ${ON_SHEET && sup ? `<a href="${CONFIG.SHEET_URL}" target="_blank" rel="noopener">${icon('sheet')}فتح الشيت</a>` : ''}
         ${MODE === 'demo' ? `<button data-reset-demo>${icon('sync')}إعادة بيانات المعاينة</button>` : ''}
         <button data-logout>${icon('logout')}تسجيل الخروج</button>
       </div>`
    : `<a class="btn primary sm shine login-btn" href="#/login" aria-label="دخول الفريق">${icon('lock')}<span>دخول الفريق</span></a>`;
  $('[data-palette-btn]')?.toggleAttribute('hidden', !logged);
}

/* ---------- global clicks ---------- */
document.addEventListener('click', (e) => {
  const t = e.target;
  if (t.closest('[data-close]') && t.closest('#drawer')) { closeDrawer(); return; }
  if (t.closest('.drawer-scrim')) { closeDrawer(); return; }
  const adv = t.closest('[data-advance]');
  if (adv) {
    e.stopPropagation();
    advance(adv.dataset.advance, adv);
    return;
  }
  if (t.closest('[data-excel]')) { import('./views/excel.js').then((m) => m.excelMenu()); return; }
  const nw = t.closest('[data-new]');
  if (nw) { newTask({ assignee: nw.dataset.assignee }); return; }
  const open = t.closest('[data-open]');
  if (open && !t.closest('select,input,textarea,a[href],button:not([data-open])')) {
    if (S.scope === 'full') openTask(open.dataset.open); else location.hash = '#/login';
    return;
  }
  const moreBtn = t.closest('[data-more]');
  const moreMenu = $('#nav .nav-menu');
  if (moreBtn && moreMenu) { moreMenu.hidden = !moreMenu.hidden; if (!moreMenu.hidden) placeMenu(moreBtn, moreMenu); return; }
  if (moreMenu && !moreMenu.hidden && !t.closest('.nav-menu')) moreMenu.hidden = true;
  if (moreMenu && t.closest('.nav-menu a')) moreMenu.hidden = true;
  const menuBtn = t.closest('[data-menu]');
  const menu = $('#account .menu');
  if (menuBtn && menu) { menu.hidden = !menu.hidden; return; }
  if (menu && !t.closest('.menu')) menu.hidden = true;
  if (menu && t.closest('.menu a')) menu.hidden = true;
  if (t.closest('[data-palette],[data-palette-btn]')) { if (menu) menu.hidden = true; openPalette(); return; }
  if (t.closest('[data-tour]')) { if (menu) menu.hidden = true; tour(true); return; }
  if (t.closest('[data-logout]')) { logout(); onSessionChange(); return; }
  if (t.closest('[data-pw]')) { changePassword(); return; }
  const fb = t.closest('[data-my-face],[data-face]');
  if (fb && S.me) {
    if (menu) menu.hidden = true;
    const who = fb.dataset.face || S.me.name;
    pickFace((a, b) => api.call(a, { token: S.token, ...b }), { name: who, self: who === S.me.name })
      .then((av) => { if (av !== null) { const m = S.team.find((x) => x.name === who); if (m) m.av = av; if (who === S.me.name) S.me.av = av; paintHeader(); soft(); } });
    return;
  }
  if (t.closest('[data-reset-demo]')) { resetDemo(); location.reload(); return; }
  if (t.closest('[data-theme-toggle]')) toggleTheme();
});

/* «المزيد»: the top bar scrolls sideways on smaller screens and would clip the menu, so it floats (fixed)
   under its button and is kept inside the window */
function placeMenu(btn, menu) {
  const r = btn.getBoundingClientRect();
  menu.classList.add('float');
  const w = menu.offsetWidth;
  const h = menu.offsetHeight;
  const pad = 8;
  // RTL: line the menu's left edge up with the button's left edge, then keep it on screen
  const left = Math.min(Math.max(pad, r.left), innerWidth - w - pad);
  const below = r.bottom + 6;
  const top = below + h > innerHeight - pad && r.top - h - 6 > pad ? r.top - h - 6 : below;
  Object.assign(menu.style, { left: `${Math.max(pad, left)}px`, top: `${top}px`, maxHeight: `${innerHeight - top - pad}px` });
}
// follows its button when the page or the bar scrolls, or the window (or a phone's address bar) resizes
const keepMore = () => { const m = $('#nav .nav-menu'); const b = $('[data-more]'); if (m && b && !m.hidden) placeMenu(b, m); };
addEventListener('resize', keepMore);
document.addEventListener('scroll', keepMore, { capture: true, passive: true });

/** one-click «next status», with a gold burst on done and an undo */
async function advance(id, el) {
  const task = S.tasks.find((x) => x.id === id);
  if (!task || !canEdit(task)) return;
  // a recurring task: the check is «أنجزتها اليوم» (and a second click takes it back)
  if (isRepeat(task)) {
    if (!repeatsOn(task)) { toast('ليست مطلوبة اليوم', 'info'); return; }
    const prev = dayState(task);
    const st = prev === 'done' ? '' : 'done';
    if (st) burstFrom(el);
    if (await setDay(id, st, { quiet: true })) {
      toast(st ? `${id}: أُنجزت اليوم 🎉` : `${id}: رجعت مطلوبة اليوم`, st ? 'gold' : 'ok', 5000, { label: 'تراجع', run: () => setDay(id, prev, { quiet: true }) });
    }
    return;
  }
  const nxt = nextStatus(task.status);
  if (nxt === task.status) { toast('المهمة منجزة بالفعل', 'info'); return; }
  const prev = task.status;
  if (nxt === 'منجزة') burstFrom(el);
  const ok = await saveTask(task.id, { status: nxt }, { quiet: true });
  if (ok) {
    toast(`${task.id}: ${nxt}${nxt === 'منجزة' ? ' 🎉' : ''}`, nxt === 'منجزة' ? 'gold' : 'ok', 5000,
      { label: 'تراجع', run: () => saveTask(task.id, { status: prev }, { quiet: true }) });
  }
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { closeDrawer(); const m = $('#account .menu'); if (m) m.hidden = true; }
  if (e.key === 'Enter' && e.target.matches('[data-open]')) e.target.click();
  if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) && !document.querySelector('dialog[open]')) {
    const s = $('.toolbar input[type=search]');
    if (s) { e.preventDefault(); s.focus(); }
  }
});
document.addEventListener('redraw', () => soft());
document.addEventListener('a100:new', () => { if (S.scope === 'full') newTask({}); });
document.addEventListener('a100:note', (e) => { if (S.scope === 'full') quickNote(e.detail || {}); });
document.addEventListener('a100:announce', () => announce());
document.addEventListener('a100:ics', () => exportICS(true));
document.addEventListener('a100:csv', () => exportCSV());

/* ---------- «جولة تعريفية» ---------- */
// shown once to every person on every device, after the first full sync; replay from the account menu or Ctrl+K
let toured = false;
function tour(force = false) {
  if (!S.token || !S.me || S.scope !== 'full' || tourOpen()) return;
  if (current?.view.bare || document.querySelector('dialog[open]') || $('#drawer')?.classList.contains('open')) { if (force) toast('أغلق النافذة المفتوحة أولاً', 'info'); return; }
  if (force) { closeDrawer(); startTour('site', S.me.name, siteSteps(S.me)); return; }
  if (toured) return;
  toured = true;
  maybeTour('site', S.me.name, siteSteps(S.me));
}
document.addEventListener('a100:tour', () => tour(true));
document.addEventListener('a100:tourclosed', () => soft());
document.addEventListener('a100:logout', () => { toured = false; });

/* ---------- theme ---------- */
function toggleTheme() {
  const root = document.documentElement;
  const dark = root.dataset.theme ? root.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  root.dataset.theme = dark ? 'light' : 'dark';
  try { localStorage.setItem('a100.theme', root.dataset.theme); } catch { /* ignore */ }
  paintTheme();
}
function paintTheme() {
  const root = document.documentElement;
  const dark = root.dataset.theme ? root.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  $('[data-theme-toggle]').innerHTML = icon(dark ? 'sun' : 'moon');
  $('[data-theme-toggle]').setAttribute('aria-label', dark ? 'الوضع الفاتح' : 'الوضع الداكن');
}

/* ---------- boot ---------- */
function banner() {
  const b = $('#mode-banner');
  if (MODE === 'demo') {
    b.hidden = false;
    b.innerHTML = `${icon('eye')}<span><b>معاينة محلية</b> على نسخة من الشيت، والتعديلات تُحفظ في هذا المتصفح فقط. الربط الحي يبدأ بعد إضافة بيانات Supabase في <code>config.js</code>.</span>`;
  } else if (MODE === 'unset') {
    b.hidden = false;
    b.innerHTML = `${icon('alert')}<span>الموقع غير مربوط بقاعدة البيانات بعد: أضف بيانات Supabase في <code>assets/js/config.js</code>.</span>`;
  }
}

function boot() {
  $('#site-name').textContent = CONFIG.SITE_NAME;
  $('#site-sub').textContent = CONFIG.SITE_SUB;
  $('#year').textContent = new Date().getFullYear();
  banner();
  paintTheme();
  paintHeader();
  fx.initPointer();
  initPalette();
  if (BACKEND === 'supabase') initNotify();
  setSync(MODE === 'unset' ? 'offline' : 'idle');
  window.addEventListener('hashchange', go);
  go();
  if (MODE !== 'unset') refresh();
  // with the live socket up, changes arrive instantly and polling is only the safety net
  let lastPoll = Date.now();
  setInterval(() => {
    const every = BACKEND === 'supabase' ? (liveUp() ? 30000 : 6000) : CONFIG.POLL_MS;
    if (Date.now() - lastPoll >= every - 200) { lastPoll = Date.now(); poll(); }
  }, 2000);
  setInterval(paintSync, 5000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });
  window.addEventListener('focus', () => poll());
  window.addEventListener('online', () => refresh());
  window.addEventListener('scroll', () => document.documentElement.classList.toggle('scrolled', window.scrollY > 8), { passive: true });
  document.addEventListener('a100:synced', () => { paintHeader(); paintTicker(); });
  // one quiet «opened the site» line in the supervisors' log (the server keeps one per 30 minutes)
  if (S.token) track('open');
  document.addEventListener('a100:login', () => track('open'));
  document.addEventListener('a100:theme', paintTheme);
}
boot();
