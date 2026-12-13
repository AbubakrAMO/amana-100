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
      <footer><a href="#/settings" data-bell-close>${icon('sliders')}الإشعارات على الجوال</a>${isSup() ? `<button type="button" class="link-btn" data-announce>${icon('mega')}شريط الأخبار</button>` : ''}</footer>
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
/** retired in v3: the global news bar (ticker.js) shows announcements on every page */
export function announceBar() { return ''; }

const localInput = (d) => { const z = new Date(d.getTime() - d.getTimezoneOffset() * 60000); return z.toISOString().slice(0, 16); };
const LEVELS = [
  ['urgent', 'عاجل', 'شريط أحمر لا يُخفى حتى ينتهي وقته — للضروريات فقط'],
  ['important', 'مهم', 'شريط ذهبي، يقدر كل عضو يخفيه بعد قراءته'],
  ['info', 'خبر عام', 'شريط هادئ للأخبار والتهاني'],
];
const LEVEL_NAME = { urgent: 'عاجل', important: 'مهم', info: 'خبر' };

/** supervisors: post a news-bar item (level, time window, public or team only, optional link) and manage live ones */
export async function announce() {
  if (!isSup()) return;
  let list = [];
  try { list = (await call('announcements')).items || []; } catch { /* the form still works */ }
  const now = Date.now();
  const live = list.filter((a) => a.active && (!a.endsAt || Date.parse(a.endsAt) > now));
  const res = await modal({
    title: 'شريط الأخبار والتعميمات',
    wide: true,
    body: `<p class="muted">يظهر الخبر شريطاً أعلى كل الصفحات وفي تطبيق الجوال خلال الوقت الذي تحدده، ويصل تنبيهاً للفريق${S.pushOn ? ' وعلى جوالاتهم' : ''}.</p>
      <label class="field"><span>نص الخبر</span><textarea name="text" rows="3" maxlength="1000" placeholder="مثال: اجتماع طارئ للفريق اليوم الساعة 8 مساءً في القاعة الرئيسية"></textarea></label>
      <fieldset class="field lv-pick"><span>الأهمية</span>${LEVELS.map(([v, l, d], i) => `
        <label class="lv-opt" data-lv="${v}"><input type="radio" name="level" value="${v}" ${i === 2 ? 'checked' : ''}><b>${l}</b><small>${d}</small></label>`).join('')}</fieldset>
      <div class="grid2">
        <label class="field"><span>يبدأ</span><input type="datetime-local" name="starts" value="${localInput(new Date())}"></label>
        <label class="field"><span>ينتهي</span><input type="datetime-local" name="ends" value="${localInput(new Date(now + 24 * 3600e3))}"></label>
      </div>
      <div class="chips-row">${[['3 ساعات', 3], ['اليوم', 'eod'], ['يومين', 48], ['أسبوع', 168], ['بدون نهاية', 0]].map(([l, h]) => `<button type="button" class="chip" data-dur="${h}">${l}</button>`).join('')}</div>
      <label class="field"><span>رابط (اختياري)</span><input type="url" name="link" placeholder="https://"></label>
      <label class="check"><input type="checkbox" name="public"> يظهر للزوار أيضاً (بدون تسجيل دخول)</label>
      <label class="check"><input type="checkbox" name="notify" checked> أرسل تنبيهاً للفريق</label>
      ${live.length ? `<h4 class="mt">الأخبار الظاهرة الآن</h4><ul class="ann-list">${live.map((a) => `
        <li data-level="${esc(a.level)}"><b>${LEVEL_NAME[a.level] || 'خبر'}</b><span>${esc(a.text)}</span>
          <small>${a.endsAt ? `حتى ${new Date(a.endsAt).toLocaleString('ar-SA-u-nu-latn', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}` : 'بدون نهاية'}${a.public ? ' · للجميع' : ''}</small>
          <button type="button" class="btn sm ghost" data-ann-del="${a.id}">${icon('x')}إيقاف</button></li>`).join('')}</ul>` : ''}`,
    onMount(dlg) {
      const form = dlg.querySelector('form');
      form.addEventListener('click', (e) => {
        const d = e.target.closest('[data-dur]');
        if (!d) return;
        const h = d.dataset.dur;
        const start = form.starts.value ? new Date(form.starts.value) : new Date();
        if (h === '0') form.ends.value = '';
        else if (h === 'eod') { const x = new Date(start); x.setHours(23, 59, 0, 0); form.ends.value = localInput(x); }
        else form.ends.value = localInput(new Date(start.getTime() + Number(h) * 3600e3));
      });
    },
    actions: [
      {
        label: 'نشر الخبر', primary: true,
        validate: (f) => (!f.text.value.trim() ? 'اكتب نص الخبر'
          : f.ends.value && f.starts.value && new Date(f.ends.value) <= new Date(f.starts.value) ? 'وقت النهاية قبل البداية'
            : f.link.value && !/^https?:\/\//i.test(f.link.value) ? 'الرابط يبدأ بـ https://' : ''),
        value: (f) => ({
          text: f.text.value.trim(), level: f.level.value,
          startsAt: f.starts.value ? new Date(f.starts.value).toISOString() : '',
          endsAt: f.ends.value ? new Date(f.ends.value).toISOString() : '',
          link: f.link.value.trim(), public: f.public.checked, notify: f.notify.checked,
        }),
      },
      { label: 'إغلاق', value: null },
    ],
  });
  if (!res) return;
  try {
    await call('postAnnouncement', res);
    toast(res.level === 'urgent' ? 'نُشر الخبر العاجل' : 'نُشر الخبر في الشريط');
    hooks.refresh();
  } catch (e) { toast(e.message, 'err'); }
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
    if (del && await confirmBox('إيقاف الخبر', 'سيختفي الخبر من الشريط عند كل الفريق.', 'إيقاف')) {
      try { await call('deleteAnnouncement', { id: +del.dataset.annDel }); del.closest('li')?.remove(); toast('أُوقف الخبر'); hooks.refresh(); } catch (err) { toast(err.message, 'err'); }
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
