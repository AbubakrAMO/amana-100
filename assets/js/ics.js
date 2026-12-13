// Calendar export (.ics) for iPhone Calendar, Google Calendar and Outlook, plus CSV for Excel.
// Everything is generated in the browser: free and works offline.
import { taskURL } from './wa.js';

const pad = (n) => String(n).padStart(2, '0');
const stamp = (d = new Date()) => `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
const day = (iso) => iso.replace(/-/g, '');
const nextDay = (iso) => {
  const [y, m, d] = iso.split('-').map(Number);
  const x = new Date(Date.UTC(y, m - 1, d + 1));
  return `${x.getUTCFullYear()}${pad(x.getUTCMonth() + 1)}${pad(x.getUTCDate())}`;
};
const text = (s) => String(s ?? '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const enc = new TextEncoder();
/** RFC 5545: lines over 75 octets are folded, never inside a UTF-8 character */
function fold(line) {
  if (enc.encode(line).length <= 75) return line;
  const out = [];
  let cur = '';
  let len = 0;
  for (const ch of line) {
    const b = enc.encode(ch).length;
    if (len + b > (out.length ? 74 : 75)) { out.push(cur); cur = ''; len = 0; }
    cur += ch;
    len += b;
  }
  out.push(cur);
  return out.join('\r\n ');
}

/** events: [{ uid, date: 'yyyy-mm-dd', title, desc, url }] → all-day events with a 9:00 reminder the day before */
export function buildICS(events, name) {
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//iFocus//Amana Centenary Ops Room//AR', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', `X-WR-CALNAME:${text(name)}`, 'X-WR-TIMEZONE:Asia/Riyadh'];
  const now = stamp();
  events.forEach((e) => {
    L.push('BEGIN:VEVENT', `UID:${e.uid}`, `DTSTAMP:${now}`, `DTSTART;VALUE=DATE:${day(e.date)}`, `DTEND;VALUE=DATE:${nextDay(e.date)}`, `SUMMARY:${text(e.title)}`);
    if (e.desc) L.push(`DESCRIPTION:${text(e.desc)}`);
    if (e.url) L.push(`URL:${e.url}`);
    L.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${text(e.title)}`, 'TRIGGER:-PT15H', 'END:VALARM', 'END:VEVENT');
  });
  L.push('END:VCALENDAR');
  return `${L.map(fold).join('\r\n')}\r\n`;
}

export function tasksToEvents(tasks) {
  const ev = [];
  tasks.forEach((t) => {
    if (t.due) ev.push({ uid: `${t.id}-due@amana-100`, date: t.due, title: `📌 تسليم ${t.id}: ${t.title}`, desc: `${t.phase} · ${t.assignee}\n${t.status}${t.supNote ? `\nملاحظة المشرف: ${t.supNote}` : ''}\n${taskURL(t.id)}`, url: taskURL(t.id) });
    if (t.publish && t.publish !== t.due) ev.push({ uid: `${t.id}-pub@amana-100`, date: t.publish, title: `📣 نشر ${t.id}: ${t.title}`, desc: `${t.phase} · ${t.assignee}\n${taskURL(t.id)}`, url: taskURL(t.id) });
  });
  return ev;
}

/** CSV that opens correctly in Excel (UTF-8 BOM, quoted cells) */
export function buildCSV(rows) {
  const cell = (v) => {
    const s = String(v ?? '');
    return /[",\n\r]/.test(s) || /^[=+\-@]/.test(s) ? `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"` : s;
  };
  return `\ufeff${rows.map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;
}

/** save a generated file; on phones that can share files, offer the share sheet instead */
export async function saveFile(name, content, type) {
  const file = typeof File === 'function' ? new File([content], name, { type }) : null;
  if (file && navigator.canShare?.({ files: [file] }) && matchMedia('(pointer: coarse)').matches) {
    try { await navigator.share({ files: [file], title: name }); return; } catch (e) { if (e?.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = name;
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
}
