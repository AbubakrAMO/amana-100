import { CONFIG } from './config.js';

export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/* ---------- dates (all plain yyyy-mm-dd, local time) ---------- */
const pad = (n) => String(n).padStart(2, '0');
export const isoOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const today = () => isoOf(new Date());
export const parseISO = (s) => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, (m || 1) - 1, d || 1); };
export const addDays = (s, n) => { const d = parseISO(s); d.setDate(d.getDate() + n); return isoOf(d); };
export const diffDays = (a, b) => Math.round((parseISO(a) - parseISO(b)) / 864e5);
export const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
export const WEEKDAYS = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
export const fmtDate = (s, withDay = false) => {
  if (!s) return '—';
  const d = parseISO(s);
  return `${withDay ? WEEKDAYS[d.getDay()] + ' ' : ''}${d.getDate()} ${MONTHS[d.getMonth()]}`;
};
export const dateRange = (a, b) => {
  const out = [];
  for (let d = a; d <= b; d = addDays(d, 1)) out.push(d);
  return out;
};

/* Arabic counting */
export const nDays = (n) => (n === 1 ? 'يوم' : n === 2 ? 'يومان' : n <= 10 ? `${n} أيام` : `${n} يوماً`);
export const nTasks = (n) => (n === 0 ? 'لا مهام' : n === 1 ? 'مهمة واحدة' : n === 2 ? 'مهمتان' : n <= 10 ? `${n} مهام` : `${n} مهمة`);
export function relDue(t, ref = today()) {
  if (!t.due) return 'بلا موعد';
  if (t.status === 'منجزة') return 'أُنجزت';
  const n = diffDays(t.due, ref);
  if (n < 0) { const m = -n; return m === 1 ? 'متأخرة بيوم' : m === 2 ? 'متأخرة بيومين' : `متأخرة ${m <= 10 ? m + ' أيام' : m + ' يوماً'}`; }
  if (n === 0) return 'اليوم';
  if (n === 1) return 'غداً';
  if (n === 2) return 'بعد يومين';
  return `بعد ${n <= 10 ? n + ' أيام' : n + ' يوماً'}`;
}
export function timeAgo(iso) {
  if (!iso) return '';
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 45) return 'الآن';
  const m = Math.round(s / 60);
  if (m < 60) return m === 1 ? 'قبل دقيقة' : m === 2 ? 'قبل دقيقتين' : `قبل ${m} ${m <= 10 ? 'دقائق' : 'دقيقة'}`;
  const h = Math.round(m / 60);
  if (h < 24) return h === 1 ? 'قبل ساعة' : h === 2 ? 'قبل ساعتين' : `قبل ${h} ${h <= 10 ? 'ساعات' : 'ساعة'}`;
  const d = Math.round(h / 24);
  return d === 1 ? 'أمس' : d === 2 ? 'قبل يومين' : `قبل ${d} ${d <= 10 ? 'أيام' : 'يوماً'}`;
}

/* ---------- task meta ---------- */
export const STATUS = [
  { name: 'لم تبدأ', k: 'todo', short: 'لم تبدأ' },
  { name: 'قيد التنفيذ', k: 'prog', short: 'قيد التنفيذ' },
  { name: 'مراجعة واعتماد', k: 'rev', short: 'مراجعة' },
  { name: 'منجزة', k: 'done', short: 'منجزة' },
];
export const statusKey = (s) => (STATUS.find((x) => x.name === s) || STATUS[0]).k;
export const nextStatus = (s) => { const i = STATUS.findIndex((x) => x.name === s); return STATUS[Math.min(STATUS.length - 1, i + 1)].name; };
export const isDone = (t) => t.status === 'منجزة';
export const CANCELLED = 'ملغاة';
export const isCancelled = (t) => t?.status === CANCELLED;
/** label for a task that has no owner yet */
export const OPEN_WHO = 'بانتظار التوزيع';
export const isLate = (t, ref = today()) => !isDone(t) && !!t.due && t.due < ref;
export const isCritical = (t) => String(t.priority || '').startsWith('1');

export const ALL_PHASES = [...CONFIG.PHASES, CONFIG.IDEAS_PHASE];
export const phaseMeta = (name) => ALL_PHASES.find((p) => p.name === name) || { name, short: name || '—', color: '#a9a6c4' };

export function roleIcon(title = '') {
  if (/مونت/.test(title)) return 'film';
  if (/من[يى]ر|إضاء|اضاء/.test(title)) return 'bulb';
  if (/مصمم/.test(title)) return 'pen';
  if (/رصد/.test(title)) return 'radar';
  if (/سوشيال|تواصل/.test(title)) return 'hash';
  if (/مصور/.test(title)) return 'camera';
  if (/صحف/.test(title)) return 'news';
  if (/كاتب|محتوى/.test(title)) return 'feather';
  if (/مراسل/.test(title)) return 'mic';
  if (/مشرف/.test(title)) return 'shield';
  return 'user';
}
const ROLE_COLOR = { film: '#ff8f6b', camera: '#ff8f6b', bulb: '#ffd166', pen: '#ffd166', feather: '#2ee6d6', news: '#2ee6d6', hash: '#7fb2ff', radar: '#7fb2ff', mic: '#d79cff', shield: '#d79cff', user: '#b9b2f0' };
export const roleColor = (title) => ROLE_COLOR[roleIcon(title)];

/* ---------- stats ---------- */
export function stats(tasks, ref = today()) {
  const s = { total: tasks.length, todo: 0, prog: 0, rev: 0, done: 0, late: 0, due7: 0, dueSoFar: 0, critOpen: 0 };
  const wk = addDays(ref, 7);
  for (const t of tasks) {
    s[statusKey(t.status)]++;
    if (isLate(t, ref)) s.late++;
    if (!isDone(t) && t.due && t.due >= ref && t.due <= wk) s.due7++;
    if (t.due && t.due < ref) s.dueSoFar++;
    if (!isDone(t) && isCritical(t)) s.critOpen++;
  }
  s.pct = s.total ? Math.round((s.done / s.total) * 100) : 0;
  s.onTime = s.dueSoFar ? Math.round(((s.dueSoFar - s.late) / s.dueSoFar) * 100) : 100;
  s.health = s.late === 0 ? 'ok' : s.late <= 3 ? 'warn' : 'bad';
  return s;
}
export const healthText = (s) => (s.health === 'ok' ? 'الحملة تسير وفق الخطة' : s.health === 'warn' ? `تنبيه: ${nTasks(s.late)} متأخرة` : `تحتاج تدخّلاً: ${nTasks(s.late)} متأخرة`);

/** where we are on the campaign line: station index + fraction inside it */
export function campaignPosition(ref = today()) {
  const P = CONFIG.PHASES;
  if (ref < P[0].from) return { i: 0, f: 0, before: true };
  for (let i = 0; i < P.length; i++) {
    const p = P[i];
    if (ref <= p.to) {
      if (ref < p.from) return { i: i - 1, f: 0.99 };
      const len = diffDays(p.to, p.from) + 1;
      return { i, f: clamp((diffDays(ref, p.from) + 0.5) / len, 0, 1) };
    }
  }
  return { i: P.length - 1, f: 1, after: true };
}

export function linkify(text) {
  return esc(text).replace(/https?:\/\/[^\s<]+/g, (u) => `<a href="${u}" target="_blank" rel="noopener">${u.length > 42 ? u.slice(0, 40) + '…' : u}</a>`);
}
export const initials = (name = '') => name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join(' ');
export const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
