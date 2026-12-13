// «سجل النشاط» (supervisors): everything that happened on the site and the phone app —
// sign-ins, edits, chats, exports… with filters, per-person last seen, daily chart and CSV export.
import { S } from '../state.js';
import { esc, timeAgo } from '../util.js';
import { icon } from '../icons.js';
import { act, track } from '../actions.js';
import { describeActivity } from '../ui.js';
import { empty } from './common.js';

const F = { by: '', action: '', q: '', from: '', to: '', hideOpen: true };
let items = [];
let more = false;
let stats = null;
let busy = false;

const SRC = { web: ['screen', 'الموقع'], app: ['phone', 'الجوال'], offline: ['offline', 'بدون نت'], '': ['history', 'النظام'] };
const GROUPS = [
  ['', 'كل الأنواع'], ['دخول', 'تسجيل دخول'], ['دخول مرفوض', 'دخول مرفوض'], ['خروج', 'خروج'], ['فتح', 'فتح الموقع'],
  ['تعديل', 'تعديل مهمة'], ['إضافة', 'مهمة جديدة'], ['حذف', 'حذف'], ['رسالة', 'رسائل'], ['اعتماد', 'اعتمادات'],
  ['تعميم', 'أخبار وتعميمات'], ['اقتراح', 'اقتراحات'], ['فكرة', 'أفكار'], ['مشروع', 'مشاريع'], ['مكتبة', 'المكتبة'],
  ['تصدير', 'تصدير وطباعة'], ['كلمة مرور', 'كلمات المرور'],
];
const fmt = (iso) => new Date(iso).toLocaleString('ar-SA-u-nu-latn', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const dayKey = (iso) => new Date(iso).toLocaleDateString('ar-SA-u-nu-latn', { weekday: 'long', day: 'numeric', month: 'long' });

function row(a) {
  const [ico, label] = SRC[a.src] || SRC[''];
  const item = { ...a, id: a.ref };
  let text;
  try { text = describeActivity(item); } catch { text = `${a.action} ${a.ref}`; }
  const detail = a.from || a.to ? `<small class="lg-diff">${a.from ? `<del>${esc(String(a.from).slice(0, 140))}</del>` : ''}${a.to ? `<ins>${esc(String(a.to).slice(0, 140))}</ins>` : ''}</small>` : '';
  return `<li class="lg-row" data-act="${esc(a.action)}">
    <time title="${esc(fmt(a.at))}">${new Date(a.at).toLocaleTimeString('ar-SA-u-nu-latn', { hour: 'numeric', minute: '2-digit' })}</time>
    <div><p><b>${esc(a.by)}</b> ${esc(text)}</p>${detail}</div>
    <span class="lg-src" title="${label}">${icon(ico)}</span>
  </li>`;
}

function list() {
  if (!items.length) return busy ? '<div class="sk sk-card"></div>'.repeat(4) : empty('لا نشاط يطابق الفلتر', 'history');
  let last = '';
  let out = '';
  items.forEach((a) => {
    const d = dayKey(a.at);
    if (d !== last) { out += `${last ? '</ul>' : ''}<h4 class="lg-day">${d}</h4><ul class="lg-list">`; last = d; }
    out += row(a);
  });
  return `${out}</ul>${more ? `<button class="btn ghost lg-more" data-lg-more>${icon('arrow')}أقدم</button>` : ''}`;
}

function people() {
  if (!stats) return '';
  const now = Date.now();
  return `<div class="lg-people">${stats.people.map((p) => {
    const on = p.seen && now - Date.parse(p.seen) < 5 * 60e3;
    return `<button class="lg-person${F.by === p.name ? ' on' : ''}" data-lg-by="${esc(p.name)}">
      <i class="dot${on ? ' live' : ''}"></i><b>${esc(p.name)}</b>
      <small>${p.seen ? `آخر ظهور ${timeAgo(p.seen)}` : 'لم يدخل بعد'}</small>
      ${p.lastAction ? `<small>آخر تعديل ${timeAgo(p.lastAction)}</small>` : ''}
    </button>`;
  }).join('')}</div>`;
}

function chart() {
  if (!stats?.perDay.length) return '';
  const days = stats.perDay.slice(-30);
  const max = Math.max(...days.map((d) => d.n), 1);
  return `<figure class="lg-chart" aria-label="النشاط اليومي آخر 30 يوماً">
    <div class="lg-bars">${days.map((d) => `<span style="--h:${Math.round((d.n / max) * 100)}%" title="${d.d}: ${d.n}"><i></i></span>`).join('')}</div>
    <figcaption>النشاط اليومي · أعلى يوم ${max} حركة · ${stats.perAction.slice(0, 4).map((x) => `${esc(x.action)} ${x.n}`).join(' · ')}</figcaption>
  </figure>`;
}

function tools() {
  return `<form class="lg-tools" data-lg-form>
    <label class="search">${icon('search')}<input type="search" name="q" value="${esc(F.q)}" placeholder="ابحث: رقم مهمة، كلمة، اسم…"></label>
    <select name="by"><option value="">كل الفريق</option>${S.team.map((m) => `<option ${F.by === m.name ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select>
    <select name="action">${GROUPS.map(([v, l]) => `<option value="${v}" ${F.action === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
    <label class="lg-date"><span>من</span><input type="date" name="from" value="${F.from}"></label>
    <label class="lg-date"><span>إلى</span><input type="date" name="to" value="${F.to}"></label>
    <label class="check"><input type="checkbox" name="hideOpen" ${F.hideOpen ? 'checked' : ''}> إخفاء «فتح الموقع»</label>
    <button type="button" class="btn ghost" data-lg-csv>${icon('download')}CSV</button>
  </form>`;
}

async function load(root, append = false) {
  busy = true;
  if (!append) { items = []; paintList(root); }
  const r = await act('log', { ...F, before: append && items.length ? items[items.length - 1].id : 0, limit: 150 }, { reload: false });
  busy = false;
  if (r) { items = append ? [...items, ...r.items] : r.items; more = r.more; }
  paintList(root);
}
const paintList = (root) => { const b = root.querySelector('[data-lg-list]'); if (b) b.innerHTML = list(); };

async function loadStats(root) {
  const r = await act('logStats', { days: 30 }, { reload: false, quiet: true });
  if (!r) return;
  stats = r;
  const b = root.querySelector('[data-lg-top]');
  if (b) b.innerHTML = chart() + people();
}

function csv() {
  const cell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [['الوقت', 'الشخص', 'الإجراء', 'المرجع', 'الحقل', 'من', 'إلى', 'المصدر'].join(',')]
    .concat(items.map((a) => [fmt(a.at), a.by, a.action, a.ref, a.field, a.from, a.to, (SRC[a.src] || SRC[''])[1]].map(cell).join(',')));
  const blob = new Blob(['﻿' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `سجل-النشاط-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  track('export', 'سجل النشاط');
}

export const log = {
  title: 'سجل النشاط',
  private: true,
  supervisor: true,
  render() {
    return `<section class="page-head"><div class="wrap ph-in">
      <div><span class="eyebrow"><b>${icon('history')}</b>للمشرفين</span><h1>سجل النشاط</h1>
        <p>كل خطوة على الموقع وتطبيق الجوال: من دخل ومتى، ماذا عدّل، من أين. الأحدث أولاً.</p></div>
    </div></section>
    <div class="wrap lg-wrap"><div data-lg-top>${chart()}${people()}</div>${tools()}<div data-lg-list>${list()}</div></div>`;
  },
  mount(root) {
    load(root);
    loadStats(root);
    const form = root.querySelector('[data-lg-form]');
    let t;
    const apply = () => {
      Object.assign(F, { q: form.q.value.trim(), by: form.by.value, action: form.action.value, from: form.from.value, to: form.to.value, hideOpen: form.hideOpen.checked });
      root.querySelectorAll('[data-lg-by]').forEach((b) => b.classList.toggle('on', b.dataset.lgBy === F.by));
      load(root);
    };
    form.addEventListener('input', (e) => { clearTimeout(t); t = setTimeout(apply, e.target.name === 'q' ? 400 : 0); });
    form.addEventListener('submit', (e) => { e.preventDefault(); apply(); });
    root.addEventListener('click', (e) => {
      if (e.target.closest('[data-lg-more]')) { load(root, true); return; }
      if (e.target.closest('[data-lg-csv]')) { csv(); return; }
      const p = e.target.closest('[data-lg-by]');
      if (p) { form.by.value = F.by === p.dataset.lgBy ? '' : p.dataset.lgBy; apply(); }
    });
  },
  unmount() { items = []; stats = null; },
};
