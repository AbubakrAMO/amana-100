import { CONFIG } from './config.js';
import { S, hooks, isSup, canEdit } from './state.js';
import { MODE, BACKEND, ON_SHEET, resetDemo } from './api.js';
import { $, $$, esc, nextStatus } from './util.js';
import { icon } from './icons.js';
import { closeDrawer, paintSync, setSync, toast } from './ui.js';
import { refresh, poll, logout, changePassword, saveTask } from './actions.js';
import * as fx from './fx.js';
import { home } from './views/home.js';
import { tasks } from './views/tasks.js';
import { me, person, team, calendar, approvals, admin, loginView } from './views/pages.js';
import { openTask, newTask } from './views/editor.js';

const ROUTES = { '': home, tasks, me, p: person, team, calendar, approvals, admin, login: loginView };
const NAV = [
  { r: '', label: 'الرئيسية', ico: 'home' },
  { r: 'tasks', label: 'المهام', ico: 'board', priv: true },
  { r: 'me', label: 'مهامي', ico: 'target', priv: true },
  { r: 'team', label: 'الفريق', ico: 'users' },
  { r: 'calendar', label: 'التقويم', ico: 'calendar', priv: true },
  { r: 'approvals', label: 'الاعتمادات', ico: 'flag', priv: true },
  { r: 'admin', label: 'الإدارة', ico: 'key', sup: true },
];

let current = null; // { r, arg, view, el }

function parse() {
  const h = decodeURIComponent(location.hash.replace(/^#\/?/, ''));
  const [r = '', ...rest] = h.split('/');
  return { r: ROUTES[r] ? r : '', arg: rest.join('/') };
}

/** full page render (route change) */
function go() {
  const { r, arg } = parse();
  let view = ROUTES[r];
  if (view.private && !S.token) {
    sessionStorage.setItem('a100.next', location.hash);
    location.replace('#/login');
    return;
  }
  if (view.supervisor && !isSup() && S.scope === 'full') { location.replace('#/'); return; }
  closeDrawer();
  fx.transition(() => {
    current?.view.unmount?.();
    const placeholder = !!view.private && S.scope !== 'full';
    const el = document.createElement('div');
    el.className = `page page-${r || 'home'}`;
    el.innerHTML = placeholder ? loading() : view.render(arg);
    $('#view').replaceChildren(el);
    current = { r, arg, view, el, placeholder };
    if (!placeholder) view.mount?.(el, arg);
    fx.enhance(el);
    window.scrollTo({ top: 0 });
    document.title = `${view.title} | ${CONFIG.SITE_NAME}`;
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

hooks.rerender = () => soft();
hooks.refresh = refresh;

/* ---------- header ---------- */
function paintHeader() {
  const { r } = parse();
  const logged = !!S.token;
  $('#nav').innerHTML = NAV.filter((n) => (!n.priv || logged) && (!n.sup || isSup()))
    .map((n) => `<a href="#/${n.r}" class="${n.r === r || (n.r === 'team' && r === 'p') ? 'on' : ''}">${icon(n.ico)}<span>${n.label}</span></a>`).join('');
  $('#account').innerHTML = logged && S.me
    ? `<button class="acct" data-menu aria-haspopup="true">${icon('user')}<span>${esc(S.me.name)}</span></button>
       <div class="menu" hidden>
         <p><b>${esc(S.me.name)}</b><small>${esc(S.me.title || '')} · ${S.me.role === 'supervisor' ? 'مشرف' : S.me.role === 'client' ? 'عميل' : 'عضو'}</small></p>
         <a href="#/me">${icon('target')}مهامي</a>
         <button data-pw>${icon('key')}تغيير كلمة المرور</button>
         ${ON_SHEET && isSup() ? `<a href="${CONFIG.SHEET_URL}" target="_blank" rel="noopener">${icon('sheet')}فتح الشيت</a>` : ''}
         ${MODE === 'demo' ? `<button data-reset-demo>${icon('sync')}إعادة بيانات المعاينة</button>` : ''}
         <button data-logout>${icon('logout')}تسجيل الخروج</button>
       </div>`
    : `<a class="btn primary sm shine login-btn" href="#/login" aria-label="دخول الفريق">${icon('lock')}<span>دخول الفريق</span></a>`;
}

/* ---------- global clicks ---------- */
document.addEventListener('click', (e) => {
  const t = e.target;
  if (t.closest('[data-close]') && t.closest('#drawer')) { closeDrawer(); return; }
  if (t.closest('.drawer-scrim')) { closeDrawer(); return; }
  const adv = t.closest('[data-advance]');
  if (adv) {
    e.stopPropagation();
    const task = S.tasks.find((x) => x.id === adv.dataset.advance);
    if (task && canEdit(task)) {
      const nxt = nextStatus(task.status);
      if (nxt !== task.status) saveTask(task.id, { status: nxt }); else toast('المهمة منجزة بالفعل', 'info');
    }
    return;
  }
  const nw = t.closest('[data-new]');
  if (nw) { newTask({ assignee: nw.dataset.assignee }); return; }
  const open = t.closest('[data-open]');
  if (open && !t.closest('select,input,textarea,a[href],button:not([data-open])')) {
    if (S.scope === 'full') openTask(open.dataset.open); else location.hash = '#/login';
    return;
  }
  const menuBtn = t.closest('[data-menu]');
  const menu = $('#account .menu');
  if (menuBtn && menu) { menu.hidden = !menu.hidden; return; }
  if (menu && !t.closest('.menu')) menu.hidden = true;
  if (t.closest('[data-logout]')) { logout(); return; }
  if (t.closest('[data-pw]')) { changePassword(); return; }
  if (t.closest('[data-reset-demo]')) { resetDemo(); location.reload(); return; }
  if (t.closest('[data-theme-toggle]')) toggleTheme();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { closeDrawer(); const m = $('#account .menu'); if (m) m.hidden = true; }
  if (e.key === 'Enter' && e.target.matches('[data-open]')) e.target.click();
  if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) {
    const s = $('.toolbar input[type=search]');
    if (s) { e.preventDefault(); s.focus(); }
  }
});
document.addEventListener('redraw', () => soft());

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
  setSync(MODE === 'unset' ? 'offline' : 'idle');
  window.addEventListener('hashchange', go);
  go();
  if (MODE !== 'unset') refresh();
  setInterval(poll, BACKEND === 'supabase' ? 6000 : CONFIG.POLL_MS);
  setInterval(paintSync, 5000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });
  window.addEventListener('focus', () => poll());
  window.addEventListener('scroll', () => document.documentElement.classList.toggle('scrolled', window.scrollY > 8), { passive: true });
}
boot();
