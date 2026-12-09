// Notification centre (the bell), instant updates over Realtime, who's online right now,
// desktop pop-ups while the tab is in the background, team announcements, and the app badge.
import { S, hooks, isSup, prefs, store } from './state.js';
import { api } from './api.js';
import { $, esc, timeAgo, linkify, debounce } from './util.js';
import { icon } from './icons.js';
import { toast, modal, confirmBox } from './ui.js';
import { startLive } from './live.js';
import { registerSW, refreshPush, disablePush, setBadge, deviceLabel } from './push.js';
import { chime } from './celebrate.js';

export const KINDS = {
  assign: ['target', 'مهمة لك'],
  note: ['pin', 'ملاحظة مشرف'],
  review: ['eye', 'بانتظار الاعتماد'],
  status: ['check', 'تحديث مهمة'],
  chat: ['chat', 'رسالة'],
  mention: ['users', 'ذكرك أحدهم'],
  flag: ['alert', 'تعثّر'],
  announce: ['mega', 'تعميم'],
  due: ['clock', 'موعد'],
  digest: ['sun', 'ملخص اليوم'],
  remind: ['note', 'تذكيرك'],
  test: ['bell', 'تجربة'],
};
const TITLES = { assign: 'مهمة جديدة لك', note: 'ملاحظة من المشرف', review: 'بانتظار اعتمادك', status: 'تحديث على مهمتك', chat: 'رسالة جديدة', mention: 'ذكرك أحدهم', flag: 'تنبيه تعثّر', announce: 'تعميم للفريق', due: 'تذكير بالتسليم', digest: 'ملخص اليوم', remind: 'تذكيرك', test: 'تجربة الإشعارات' };

let items = null;
let open = false;
let live = null;
let baseTitle = document.title;
let pushHere = false; // this device already gets system notifications from the service worker
const call = (action, payload = {}) => api.call(action, { token: S.token, ...payload });

/* ---------------------------------------------------------------- list */
export async function loadNotifications() {
  if (!S.token || S.scope !== 'full') return [];
  try {
    const r = await call('notifications');
    items = r.items || [];
    S.unread = r.unread;
  } catch { items ||= []; }
  paintBell();
  paintTitle();
  return items;
}

const row = (x) => {
  const [ico, label] = KINDS[x.kind] || ['bell', ''];
  return `<li class="n-item k-${esc(x.kind)}${x.read ? '' : ' unread'}" data-n="${x.id}" data-task="${esc(x.task)}" data-kind="${esc(x.kind)}" tabindex="0" role="button">
    <span class="n-ico">${icon(ico)}</span>
    <div><p>${esc(x.text)}</p><small>${esc(label)}${x.task ? ` · ${esc(x.task)}` : ''} · ${timeAgo(x.at)}</small></div>
  </li>`;
};

export function paintBell() {
  const el = $('#bell');
  if (!el) return;
  if (!S.token || S.scope !== 'full') { el.innerHTML = ''; return; }
  const n = S.unread || 0;
  el.innerHTML = `
    <button class="icon-btn on-dark bell-btn${n ? ' has' : ''}" data-bell type="button" aria-haspopup="true" aria-expanded="${open}" aria-label="التنبيهات${n ? `: ${n} جديدة` : ''}">${icon('bell')}${n ? `<b>${n > 99 ? '99+' : n}</b>` : ''}</button>
    <div class="bell-panel" role="dialog" aria-label="التنبيهات"${open ? '' : ' hidden'}>
      <header><b>${icon('bell')}التنبيهات</b>${n ? `<button type="button" class="link-btn" data-read-all>${icon('check')}تعليم الكل كمقروء</button>` : ''}</header>
      <ol class="nlist">${items == null ? '<li class="n-empty"><span class="spinner"></span></li>'
        : items.length ? items.map(row).join('')
          : `<li class="n-empty">${icon('bell')}<p>لا تنبيهات بعد. ستصلك هنا المهام الجديدة والرسائل والتذكيرات.</p></li>`}</ol>
      <footer><a href="#/settings" data-bell-close>${icon('sliders')}الإشعارات على الجوال</a>${isSup() ? `<button type="button" class="link-btn" data-announce>${icon('mega')}تعميم للفريق</button>` : ''}</footer>
    </div>`;
}

function paintTitle() {
  document.title = (S.unread ? `(${S.unread}) ` : '') + baseTitle;
  setBadge(S.unread || 0);
}
export function setTitle(t) { baseTitle = t; paintTitle(); }

function target(x) {
  if (x.task) return `#/t/${x.task}`;
  return { announce: '#/', remind: '#/notes', digest: '#/me', due: '#/me' }[x.kind] || '';
}

async function markRead(payload) {
  try {
    const r = await call('readNotifications', payload);
    S.unread = r.unread;
  } catch { /* next sync fixes it */ }
  paintBell();
  paintTitle();
}

/* ---------------------------------------------------------------- new arrivals */
const lastKey = () => `a100.nlast.${S.me?.name || ''}`;
async function arrivals({ now, before }) {
  if (now <= before || !S.token) return;
  const list = await loadNotifications();
  const seen = store.read(lastKey(), null);
  const top = list.reduce((m, x) => Math.max(m, x.id), 0);
  store.write(lastKey(), top);
  if (seen == null) return; // first visit on this browser: don't replay history
  const fresh = list.filter((x) => x.id > seen && !x.read).slice(0, 3);
  if (!fresh.length) return;
  chime();
  if (pushHere) return; // the service worker already showed them on this device
  fresh.reverse().forEach((x) => {
    const go = () => { markRead({ ids: [x.id] }); const h = target(x); if (h) location.hash = h; };
    if (document.hidden && prefs.get('desk') && 'Notification' in window && Notification.permission === 'granted') {
      try {
        const n = new Notification(TITLES[x.kind] || 'غرفة عمليات المئوية', { body: x.text, tag: `a100-${x.task || x.id}`, icon: 'assets/img/app-192.png', lang: 'ar', dir: 'rtl' });
        n.onclick = () => { window.focus(); go(); n.close(); };
      } catch { /* some browsers only allow this from a service worker */ }
    } else {
      toast(x.text, 'info', 6500, target(x) ? { label: 'فتح', run: go } : null);
    }
  });
}

/* ---------------------------------------------------------------- announcements */
export function announceBar() {
  const a = S.announcements?.[0];
  if (!a) return '';
  const more = S.announcements.length - 1;
  return `<aside class="ann rv" role="note">
    <span class="ann-ico">${icon('mega')}</span>
    <div><p>${linkify(a.text)}</p><small>${esc(a.by)} · ${timeAgo(a.at)}${more > 0 ? ` · و${more} ${more === 1 ? 'تعميم سابق' : 'تعميمات سابقة'}` : ''}</small></div>
    ${isSup() ? `<button type="button" class="icon-btn" data-ann-del="${a.id}" title="إخفاء التعميم" aria-label="إخفاء التعميم">${icon('x')}</button>` : ''}
  </aside>`;
}

export async function announce() {
  if (!isSup()) return;
  const text = await modal({
    title: 'تعميم للفريق',
    body: `<p class="muted">يظهر في أعلى الصفحة الرئيسية وصفحة «مهامي»، ويصل تنبيهاً لكل الفريق${S.pushOn ? '، وعلى جوالاتهم لمن فعّل الإشعارات' : ''}.</p>
      <label class="field"><span>نص التعميم</span><textarea name="text" rows="4" maxlength="1000" placeholder="مثال: اجتماع الفريق اليوم الساعة 4 عصراً في القاعة الرئيسية"></textarea></label>`,
    actions: [
      { label: 'نشر التعميم', primary: true, validate: (f) => (f.text.value.trim() ? '' : 'اكتب نص التعميم'), value: (f) => f.text.value.trim() },
      { label: 'إلغاء', value: null },
    ],
  });
  if (!text) return;
  try { await call('postAnnouncement', { text }); toast('نُشر التعميم وأُبلغ الفريق'); hooks.refresh(); } catch (e) { toast(e.message, 'err'); }
}

/* ---------------------------------------------------------------- who's online */
const AV = ['#2ee6d6', '#7fb2ff', '#ff8f6b', '#ffd166', '#d79cff', '#b9b2f0'];
export const avColor = (name) => AV[[...String(name)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % AV.length];
function paintOnline() {
  const el = $('#online');
  if (!el) return;
  if (!S.token || S.scope !== 'full' || !S.live) { el.innerHTML = ''; return; }
  const others = S.online.filter((n) => n !== S.me?.name && S.team.some((m) => m.name === n));
  const tip = others.length ? `متصل الآن: ${others.join('، ')}` : 'متصل لحظياً · لا أحد غيرك الآن';
  el.innerHTML = `<span class="online-in" title="${esc(tip)}" aria-label="${esc(tip)}"><i class="live-dot"></i>${others.slice(0, 4).map((n) => `<b class="av" style="--c:${avColor(n)}">${esc(n.trim()[0] || '')}</b>`).join('')}${others.length > 4 ? `<b class="av more">+${others.length - 4}</b>` : ''}</span>`;
}

/* ---------------------------------------------------------------- start */
export const liveUp = () => !!live?.up;

export function initNotify() {
  registerSW();
  live = startLive({
    onBump: debounce(() => hooks.refresh(), 250),
    onPresence: (names) => { S.online = names; paintOnline(); },
    onState: (up) => { S.live = up; paintOnline(); },
  });
  document.addEventListener('a100:unread', (e) => { paintBell(); paintTitle(); arrivals(e.detail); });
  // this device must stop receiving the previous person's notifications
  document.addEventListener('a100:logout', (e) => {
    pushHere = false;
    onSessionChange();
    const tok = e.detail?.token;
    disablePush((action, payload = {}) => api.call(action, { token: tok, ...payload })).catch(() => {});
  });
  let first = true;
  document.addEventListener('a100:synced', () => {
    live?.setMe(S.scope === 'full' ? S.me?.name : '');
    paintBell();
    paintTitle();
    paintOnline();
    if (open) loadNotifications();
    if (first && S.scope === 'full' && S.token) {
      first = false;
      if (store.read(lastKey(), null) == null) loadNotifications().then((l) => store.write(lastKey(), l.reduce((m, x) => Math.max(m, x.id), 0)));
      refreshPush(call, S.pushKey, deviceLabel('web')).then((on) => { pushHere = on; });
    }
  });
  navigator.serviceWorker?.addEventListener('message', (e) => {
    if (e.data?.type === 'push') hooks.refresh();
    if (e.data?.type === 'open' && e.data.url) {
      const h = new URL(e.data.url).hash;
      if (h) location.hash = h;
    }
  });

  document.addEventListener('click', async (e) => {
    const t = e.target;
    if (t.closest('[data-bell]')) {
      open = !open;
      paintBell();
      if (open) loadNotifications();
      return;
    }
    const li = t.closest('#bell [data-n]');
    if (li) {
      const x = items?.find((i) => String(i.id) === li.dataset.n);
      open = false;
      if (x && !x.read) { x.read = true; S.unread = Math.max(0, S.unread - 1); markRead({ ids: [x.id] }); } else paintBell();
      const h = x ? target(x) : '';
      if (h) location.hash = h;
      return;
    }
    if (t.closest('[data-read-all]')) { items?.forEach((x) => { x.read = true; }); S.unread = 0; markRead({ all: true }); return; }
    if (t.closest('[data-announce]')) { open = false; paintBell(); announce(); return; }
    if (t.closest('[data-bell-close]')) { open = false; paintBell(); return; }
    const del = t.closest('[data-ann-del]');
    if (del && await confirmBox('إخفاء التعميم', 'سيختفي التعميم من الصفحة الرئيسية لكل الفريق.', 'إخفاء')) {
      try { await call('deleteAnnouncement', { id: +del.dataset.annDel }); hooks.refresh(); } catch (err) { toast(err.message, 'err'); }
      return;
    }
    if (open && !t.closest('#bell')) { open = false; paintBell(); }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && open) { open = false; paintBell(); $('#bell [data-bell]')?.focus(); }
    if (e.key === 'Enter' && e.target.matches?.('#bell [data-n]')) e.target.click();
  });
}

export function onSessionChange() {
  items = null;
  open = false;
  live?.setMe(S.token ? S.me?.name : '');
  paintBell();
  paintTitle();
  paintOnline();
}
