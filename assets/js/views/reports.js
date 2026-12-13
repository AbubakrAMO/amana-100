// «التقارير»: the numbers for the Amanah: progress against the plan, by phase and by person,
// team activity, plus exports (Excel CSV, calendar .ics) and a print/PDF layout.
import { CONFIG } from '../config.js';
import { S, isSup, isOn } from '../state.js';
import { api } from '../api.js';
import { esc, stats, today, diffDays, isLate, isDone, ALL_PHASES, fmtDate } from '../util.js';
import { icon } from '../icons.js';
import { roleBadge, memberTitle } from './common.js';
import { toast } from '../ui.js';
import { track } from '../actions.js';
import { burnupData, burnupSVG, wireBurnup, columnsSVG, statusLegend, statusBar, wireTips, hideTip, doneDay } from '../viz.js';
import { buildCSV, buildICS, tasksToEvents, saveFile } from '../ics.js';

let rep = null; // { days, people, messages, reminders }
const call = (action, payload = {}) => api.call(action, { token: S.token, ...payload });

/* ------------------------------------------------------------------ exports */
export function exportCSV(list = S.tasks) {
  if (!list.length) { toast('لا مهام للتصدير', 'info'); return; }
  const head = ['الرقم', 'المهمة', 'المرحلة', 'المسؤول', 'المشاركون', 'الحالة', 'الأولوية', 'موعد التسليم', 'موعد النشر', 'متأخرة', 'قائمة التحقق', 'رابط التسليم', 'تعثّر', 'يحتاج إلى', 'ملاحظات', 'ملاحظة المشرف', 'تاريخ الإنجاز'];
  const rows = list.map((t) => {
    const ck = Array.isArray(t.checklist) && t.checklist.length ? `${t.checklist.filter((x) => x.d).length}/${t.checklist.length}` : '';
    return [t.id, t.title, t.phase, t.assignee, t.with || '', t.status, t.priority || '', t.due || '', t.publish || '', isLate(t) ? 'نعم' : '', ck, t.link || '', t.flag || '', t.needs || '', t.notes || '', t.supNote || '', doneDay(t)];
  });
  saveFile(`مهام-المئوية-${today()}.csv`, buildCSV([head, ...rows]), 'text/csv;charset=utf-8');
  toast(`صُدّرت ${rows.length} مهمة. افتح الملف في Excel أو Google Sheets.`);
}

export function exportICS(mine = true) {
  const list = mine ? S.tasks.filter((t) => isOn(t, S.me?.name) && !isDone(t)) : S.tasks.filter((t) => !isDone(t));
  const ev = tasksToEvents(list);
  if (!ev.length) { toast(mine ? 'لا مواعيد مفتوحة لك' : 'لا مواعيد مفتوحة', 'info'); return; }
  saveFile(mine ? 'مواعيدي-المئوية.ics' : 'مواعيد-المئوية.ics', buildICS(ev, mine ? `مواعيدي · ${CONFIG.SITE_NAME}` : CONFIG.SITE_NAME), 'text/calendar;charset=utf-8');
  toast(`جُهّز ${ev.length} موعداً مع تذكير قبلها بيوم. افتح الملف لإضافته للتقويم.`);
}

/* ------------------------------------------------------------------ sections */
function kpis() {
  const s = stats(S.tasks);
  const left = Math.max(0, diffDays(CONFIG.CEREMONY.slice(0, 10), today()));
  const flagged = S.tasks.filter((t) => t.flag && !isDone(t)).length;
  const tile = (k, ico, v, label, sub = '') => `<div class="stat ${k}"><span>${icon(ico)}${label}</span><b>${v}</b>${sub ? `<small>${sub}</small>` : ''}</div>`;
  return `<section class="rep-kpis">
    <div class="hero-fig">
      <span>نسبة الإنجاز</span>
      <b>${s.pct}<small>٪</small></b>
      <div class="meter" role="img" aria-label="${s.done} من ${s.total} منجزة"><i style="width:${s.pct}%"></i></div>
      <small>${s.done} من ${s.total} مهمة · باقي ${left} يوماً على الحفل</small>
    </div>
    <div class="stats">
      ${tile('k-prog', 'bolt', s.prog, 'قيد التنفيذ')}
      ${tile('k-rev', 'eye', s.rev, 'بانتظار الاعتماد')}
      ${tile(`k-late${s.late ? ' bad' : ''}`, 'alert', s.late, 'متأخرة', flagged ? `${flagged} متعثّرة` : '')}
      ${tile('k-ontime', 'clock', `${s.onTime}٪`, 'الالتزام بالمواعيد', `${s.dueSoFar} موعداً حتى الآن`)}
      ${tile('k-week', 'calendar', s.due7, 'تسليمات هذا الأسبوع')}
    </div>
  </section>`;
}

function burnup() {
  const d = burnupData();
  const ti = d.days.indexOf(d.t0);
  const planNow = d.plan[ti >= 0 ? ti : d.days.length - 1];
  const doneNow = d.done.filter((v) => v != null).pop() ?? 0;
  const gap = doneNow - planNow;
  return `<section class="card rep-card">
    <header><h2>${icon('chart')}المخطط مقابل المنجز</h2>
      <p class="muted">الخط الرمادي: عدد المهام المخطط تسليمها حتى كل يوم. الخط الملوّن: ما أُنجز فعلاً. ${ti >= 0 ? (gap >= 0 ? `<b class="ok">متقدّمون بـ${gap}</b>` : `<b class="bad">خلف الخطة بـ${-gap}</b>`) : ''}</p></header>
    <ul class="viz-legend"><li><i class="ln plan"></i>المخطط</li><li><i class="ln done"></i>المنجز فعلياً</li></ul>
    <div class="viz-box">${burnupSVG(d, { id: 'rep-bu' })}</div>
  </section>`;
}

function byPhase() {
  const t0 = today();
  const rows = ALL_PHASES.map((p) => ({ p, list: S.tasks.filter((t) => t.phase === p.name) })).filter((r) => r.list.length);
  return `<section class="card rep-card">
    <header><h2>${icon('flag')}الإنجاز حسب المرحلة</h2></header>
    ${statusLegend()}
    <table class="rep-table phases"><thead><tr><th>المرحلة</th><th>التوزيع</th><th>منجزة</th><th>متأخرة</th></tr></thead><tbody>
      ${rows.map(({ p, list }) => {
        const done = list.filter(isDone).length;
        const late = list.filter((t) => isLate(t, t0)).length;
        return `<tr><th><i class="ph-sw" style="--c:${p.color}"></i>${esc(p.short)}${p.note ? `<small>${esc(p.note)}</small>` : ''}</th>
          <td>${statusBar(list)}</td>
          <td class="num">${done}/${list.length}<small>${Math.round((done / list.length) * 100)}٪</small></td>
          <td class="num${late ? ' bad' : ''}">${late ? `${icon('alert')}${late}` : '—'}</td></tr>`;
      }).join('')}
    </tbody></table>
  </section>`;
}

function byPerson() {
  const t0 = today();
  const acts = rep?.people || {};
  const rows = S.team.map((m) => {
    const list = S.tasks.filter((t) => isOn(t, m.name));
    const s = stats(list);
    return { m, list, s, act: acts[m.name] || 0 };
  }).filter((r) => r.list.length).sort((a, b) => b.s.late - a.s.late || a.s.pct - b.s.pct);
  return `<section class="card rep-card">
    <header><h2>${icon('users')}الإنجاز حسب الموظف</h2><p class="muted">مرتّبة: الأكثر تأخراً أولاً. «نشاط 7 أيام» = عدد التحديثات التي سجّلها.</p></header>
    ${statusLegend()}
    <div class="table-wrap"><table class="rep-table people"><thead><tr><th>الموظف</th><th>المهام</th><th>التوزيع</th><th>الإنجاز</th><th>متأخرة</th><th>نشاط 7 أيام</th></tr></thead><tbody>
      ${rows.map(({ m, list, s, act }) => `<tr${S.scope === 'full' ? ` data-href="#/p/${encodeURIComponent(m.name)}"` : ''} tabindex="0">
        <th><span class="who">${roleBadge(m.title || memberTitle(m.name), 'xs')}${esc(m.name)}</span></th>
        <td class="num">${list.length}</td>
        <td>${statusBar(list)}</td>
        <td class="num">${s.pct}٪</td>
        <td class="num${s.late ? ' bad' : ''}">${s.late ? `${icon('alert')}${s.late}` : '—'}</td>
        <td class="num">${rep ? act : '…'}</td>
      </tr>`).join('')}
    </tbody></table></div>
  </section>`;
}

function activity() {
  if (!rep) return `<section class="card rep-card"><header><h2>${icon('history')}نشاط الفريق</h2></header><div class="loading"><span class="spinner"></span></div></section>`;
  const days = rep.days || [];
  const total30 = days.filter((x) => diffDays(today(), x.d) < 30).reduce((s, x) => s + x.n, 0);
  return `<section class="card rep-card">
    <header><h2>${icon('history')}نشاط الفريق اليومي</h2><p class="muted">كل تحديث أو رسالة أو إضافة سُجّلت في الموقع. ${total30} خلال آخر 30 يوماً.</p></header>
    <div class="viz-box">${columnsSVG(days, { days: 30, label: 'تحديثات', id: 'rep-act' })}</div>
    <div class="rep-mini">
      <div>${icon('chat')}<b>${rep.messages ?? 0}</b><span>رسالة في محادثات المهام</span></div>
      <div>${icon('wa')}<b>${rep.reminders ?? 0}</b><span>تذكير أُرسل هذا الأسبوع</span></div>
      <div>${icon('flag')}<b>${S.approvals.filter((a) => a.status !== 'تم الاعتماد').length}</b><span>اعتماد معلّق</span></div>
    </div>
  </section>`;
}

function body() {
  return `${kpis()}<div class="rep-grid">${burnup()}${byPhase()}</div>${byPerson()}${activity()}
    <p class="muted small print-only">طُبع من ${esc(CONFIG.SITE_NAME)} · ${fmtDate(today(), true)} · ${new Date().toLocaleTimeString('ar-SA-u-nu-latn', { hour: 'numeric', minute: '2-digit' })}</p>`;
}

export const reports = {
  title: 'التقارير',
  private: true,
  supervisor: true,
  render() {
    return `<section class="page-head"><div class="wrap ph-in">
        <div><span class="eyebrow"><b>${icon('chart')}</b>التقارير</span><h1>مؤشرات الحملة</h1>
          <p>محدّثة لحظياً من بيانات الفريق. مناسبة للعرض على الأمانة أو الطباعة PDF.</p></div>
        <div class="ph-actions">
          <button class="btn ghost sm" data-rep-csv>${icon('download')}Excel</button>
          <button class="btn ghost sm" data-rep-ics>${icon('calendar')}${isSup() ? 'كل المواعيد' : 'مواعيدي'} (.ics)</button>
          <button class="btn ghost sm" data-rep-print>${icon('print')}طباعة / PDF</button>
          <a class="btn primary sm shine" href="#/present">${icon('screen')}وضع العرض</a>
        </div>
      </div></section>
      <div class="wrap rep" data-rep>${body()}</div>`;
  },
  async mount(root) {
    const box = root.querySelector('[data-rep]');
    wireTips(box);
    const paint = () => {
      box.innerHTML = body();
      wireBurnup(box.querySelector('svg.burnup'), burnupData());
    };
    wireBurnup(box.querySelector('svg.burnup'), burnupData());
    root._repPaint = paint;
    root.addEventListener('click', (e) => {
      if (e.target.closest('[data-rep-csv]')) { exportCSV(); track('export', 'تقرير Excel'); }
      if (e.target.closest('[data-rep-ics]')) { exportICS(!isSup()); track('export', 'التقويم'); }
      if (e.target.closest('[data-rep-print]')) { window.print(); track('print', 'طباعة التقرير'); }
      const tr = e.target.closest('tr[data-href]');
      if (tr) location.hash = tr.dataset.href;
    });
    root.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('tr[data-href]')) location.hash = e.target.dataset.href; });
    try { rep = await call('report'); } catch (err) { rep = { days: [], people: {}, messages: 0, reminders: 0 }; if (err.code !== 'bad_action') toast(err.message, 'err'); }
    if (root.isConnected) paint();
  },
  soft(root) { root._repPaint?.(); },
  unmount() { hideTip(); },
};

