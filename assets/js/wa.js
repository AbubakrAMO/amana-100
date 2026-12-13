// WhatsApp, free: wa.me links open WhatsApp with a ready message and the sender just presses send.
// (Sending automatically needs Meta's paid WhatsApp Business API, so that is deliberately left out.)
import { CONFIG } from './config.js';
import { today, addDays, isLate, isDone, relDue, fmtDate, diffDays, stats, WEEKDAYS, parseISO, MONTHS } from './util.js';

const base = () => location.href.split('#')[0].split('?')[0].replace(/(index|app)\.html$/, '');
export const siteURL = () => base();
export const appURL = () => `${base()}app.html`;
export const taskURL = (id) => `${appURL()}#/t/${encodeURIComponent(id)}`;

/** digits only; Saudi 05… numbers become 9665… */
export function normPhone(p) {
  let d = String(p || '').replace(/[٠-٩]/g, (c) => '٠١٢٣٤٥٦٧٨٩'.indexOf(c)).replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (/^05\d{8}$/.test(d)) d = `966${d.slice(1)}`;
  else if (/^5\d{8}$/.test(d)) d = `966${d}`;
  return d;
}
export const waLink = (phone, text) => `https://wa.me/${normPhone(phone)}?text=${encodeURIComponent(text)}`;
export function openWA(phone, text) { window.open(waLink(phone, text), '_blank', 'noopener'); }

const first = (name) => String(name || '').trim().split(/\s+/)[0] || '';
const short = (s, n = 64) => (String(s).length > n ? `${String(s).slice(0, n - 1)}…` : String(s));
const line = (t, who = false) => `• ${t.id}: ${short(t.title)}${who ? ` (${first(t.assignee)})` : ''}`;
const list = (arr, max = 6, who = false) => arr.slice(0, max).map((t) => line(t, who)).join('\n') + (arr.length > max ? `\n… و${arr.length - max} أخرى` : '');
const daysLeft = () => Math.max(0, diffDays(CONFIG.CEREMONY.slice(0, 10), today()));

/** reminder for one person (their open tasks) */
export function personMessage(name, open) {
  const t0 = today();
  const late = open.filter((t) => isLate(t));
  const now = open.filter((t) => t.due === t0);
  const tom = open.filter((t) => t.due === addDays(t0, 1));
  const week = open.filter((t) => t.due > addDays(t0, 1) && t.due <= addDays(t0, 7));
  const rev = open.filter((t) => t.status === 'مراجعة واعتماد');
  const parts = [`مرحباً ${first(name)} 👋`, 'تذكير سريع من غرفة عمليات المئوية:'];
  if (late.length) parts.push(`\n⛔ متأخرة (${late.length}):\n${list(late)}`);
  if (now.length) parts.push(`\n📌 للتسليم اليوم (${now.length}):\n${list(now)}`);
  if (tom.length) parts.push(`\n🗓️ غداً (${tom.length}):\n${list(tom)}`);
  if (week.length) parts.push(`\n⏳ هذا الأسبوع: ${week.length} ${week.length <= 10 ? 'مهام' : 'مهمة'}`);
  if (rev.length) parts.push(`\n👀 في المراجعة: ${rev.map((t) => t.id).join('، ')}`);
  if (!late.length && !now.length && !tom.length && !week.length) parts.push('\nلا تسليمات قريبة، شكراً على جهودك 🌟');
  parts.push(`\nمهامك على الجوال:\n${appURL()}`);
  return parts.join('\n');
}

/** about one task, to its owner */
export function taskMessage(t, to = t.assignee) {
  return [
    `مرحباً ${first(to)} 👋`,
    `بخصوص المهمة ${t.id}: ${short(t.title, 120)}`,
    `الموعد: ${t.due ? `${fmtDate(t.due, true)} (${relDue(t)})` : 'بلا موعد'}`,
    `الحالة: ${t.status}`,
    t.supNote ? `ملاحظة المشرف: ${short(t.supNote, 200)}` : '',
    t.flag ? `⚠️ تعثّر: ${short(t.flag, 160)}` : '',
    `\nافتحها من هنا:\n${taskURL(t.id)}`,
  ].filter(Boolean).join('\n');
}

/** to share a task with anyone (no greeting) */
export function shareText(t) {
  return `${t.id}: ${short(t.title, 140)}\nالموعد: ${t.due ? fmtDate(t.due, true) : 'بلا موعد'} · ${t.status}\n${taskURL(t.id)}`;
}

/** the whole team's day, for the WhatsApp group */
export function teamDigest(tasks, approvals = []) {
  const t0 = today();
  const s = stats(tasks);
  const d = parseISO(t0);
  const dueNow = tasks.filter((t) => !isDone(t) && t.due === t0);
  const late = tasks.filter((t) => isLate(t)).sort((a, b) => (a.due < b.due ? -1 : 1));
  const flagged = tasks.filter((t) => !isDone(t) && t.flag);
  const pend = approvals.filter((a) => a.status !== 'تم الاعتماد');
  const parts = [
    `☀️ ملخص غرفة عمليات المئوية · ${WEEKDAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`,
    `الإنجاز ${s.pct}٪ (${s.done} من ${s.total}) · باقي ${daysLeft()} يوماً على الحفل`,
    `⛔ متأخرة: ${s.late} · 📌 اليوم: ${dueNow.length} · 👀 بانتظار الاعتماد: ${s.rev}`,
  ];
  if (dueNow.length) parts.push(`\nللتسليم اليوم:\n${list(dueNow, 8, true)}`);
  if (late.length) parts.push(`\nالمتأخرة:\n${list(late, 8, true)}`);
  if (flagged.length) parts.push(`\n⚠️ متعثّرة:\n${flagged.slice(0, 5).map((t) => `• ${t.id} (${first(t.assignee)}): ${short(t.flag, 60)}`).join('\n')}`);
  if (pend.length) parts.push(`\n📝 اعتمادات معلّقة: ${pend.length}`);
  parts.push(`\nالتفاصيل:\n${siteURL()}`);
  return parts.join('\n');
}
