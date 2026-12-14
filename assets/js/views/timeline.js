// «الخط الزمني»: every task on the campaign calendar, one lane per phase or per person.
// Time runs right-to-left. Each mark's shape and colour give its status; a red ring marks a late task.
import { CONFIG } from '../config.js';
import { S, isOn } from '../state.js';
import { esc, today, addDays, diffDays, parseISO, MONTHS, WEEKDAYS, phaseMeta, isLate, isDone, relDue, statusKey, fmtDate, ALL_PHASES } from '../util.js';
import { icon } from '../icons.js';
import { roleBadge, personBadge, memberTitle, empty } from './common.js';
import { statusLegend, showTip, hideTip } from '../viz.js';

const ZOOM = [14, 20, 28, 40];
const ui = () => {
  S.ui.tl ||= { group: 'phase', mine: false, hideDone: false, zoom: 1, list: false };
  return S.ui.tl;
};

function span(list) {
  const [a, b] = CONFIG.RANGE;
  const dues = list.map((t) => t.due).filter(Boolean).sort();
  let lo = dues[0] && dues[0] < a ? dues[0] : a;
  let hi = dues.length && dues[dues.length - 1] > b ? dues[dues.length - 1] : b;
  if (diffDays(a, lo) > 21) lo = addDays(a, -21);
  if (diffDays(hi, b) > 21) hi = addDays(b, 21);
  return [lo, hi, diffDays(hi, lo) + 1];
}

function lanes(list) {
  const u = ui();
  if (u.group === 'person') {
    const names = S.team.map((m) => m.name);
    list.forEach((t) => { if (!names.includes(t.assignee)) names.push(t.assignee); });
    return names.map((n) => ({
      key: n, label: `${personBadge(n, '', 'xs')}<span>${esc(n)}</span>`, title: n,
      tasks: list.filter((t) => isOn(t, n)),
    })).filter((l) => l.tasks.length || !u.mine);
  }
  const names = [...ALL_PHASES.map((p) => p.name)];
  list.forEach((t) => { if (!names.includes(t.phase)) names.push(t.phase); });
  return names.map((n) => {
    const p = phaseMeta(n);
    return { key: n, label: `<i class="ph-sw" style="--c:${p.color}"></i><span>${esc(p.short)}</span>`, title: p.short, color: p.color, tasks: list.filter((t) => t.phase === n) };
  }).filter((l) => l.tasks.length);
}

function marks(tasks, lo, days, t0) {
  const byDay = {};
  const noDate = [];
  const out = [];
  [...tasks].sort((a, b) => (statusKey(a.status) === 'done') - (statusKey(b.status) === 'done') || a.id.localeCompare(b.id, 'en', { numeric: true })).forEach((t) => {
    if (!t.due) { noDate.push(t); return; }
    let i = diffDays(t.due, lo);
    const clipped = i < 0 || i >= days;
    i = Math.max(0, Math.min(days - 1, i));
    const r = (byDay[i] = (byDay[i] || 0) + 1) - 1;
    out.push({ t, i, r, clipped });
  });
  const MAXR = 5;
  const rows = Math.min(MAXR + 1, Math.max(1, ...Object.values(byDay)));
  const html = out.map(({ t, i, r, clipped }) => {
    if (r > MAXR) return '';
    if (r === MAXR && byDay[i] > MAXR + 1) {
      return `<span class="tl-more" style="--x:${((i + 0.5) / days) * 100};--r:${r}" title="${byDay[i] - MAXR} مهام أخرى في هذا اليوم">+${byDay[i] - MAXR}</span>`;
    }
    const k = statusKey(t.status);
    const late = isLate(t, t0);
    return `<button type="button" class="tl-m s-${k}${late ? ' late' : ''}${clipped ? ' clip' : ''}${t.flag && !isDone(t) ? ' flag' : ''}" data-open="${esc(t.id)}" data-tlm="${esc(t.id)}" style="--x:${((i + 0.5) / days) * 100};--r:${r}" aria-label="${esc(`${t.id}: ${t.title} · ${t.status} · ${relDue(t)}`)}"></button>`;
  }).join('');
  return { html, rows, noDate };
}

function chart(list) {
  const u = ui();
  const t0 = today();
  const [lo, hi, days] = span(list);
  const L = lanes(list);
  if (!L.length) return empty(u.mine ? 'لا مهام لك في هذه الفترة' : 'لا مهام بعد', 'gantt');
  const x = (iso) => ((diffDays(iso, lo) + 0.5) / days) * 100;
  const dayList = Array.from({ length: days }, (_, i) => addDays(lo, i));
  const months = [];
  dayList.forEach((d, i) => {
    const m = d.slice(0, 7);
    if (!months.length || months[months.length - 1].m !== m) months.push({ m, i, n: 0 });
    months[months.length - 1].n++;
  });
  const weeks = dayList.map((d, i) => [d, i]).filter(([d]) => parseISO(d).getDay() === 0);
  const weekend = dayList.map((d, i) => [parseISO(d).getDay(), i]).filter(([w]) => w === 5 || w === 6).map(([, i]) => i);
  const cer = CONFIG.CEREMONY.slice(0, 10);
  let noDate = 0;
  const body = L.map((l) => {
    const m = marks(l.tasks, lo, days, t0);
    noDate += m.noDate.length;
    const done = l.tasks.filter(isDone).length;
    const late = l.tasks.filter((t) => isLate(t, t0)).length;
    return `<div class="tl-lane"${l.color ? ` style="--c:${l.color}"` : ''}>
      <div class="tl-lab" title="${esc(l.title)}">${l.label}<small>${done}/${l.tasks.length}${late ? ` · <b class="bad">${late} متأخرة</b>` : ''}</small></div>
      <div class="tl-track" style="--rows:${m.rows}">${m.html}</div>
    </div>`;
  }).join('');
  const phases = CONFIG.PHASES.map((p) => {
    const a = Math.max(0, diffDays(p.from, lo));
    const b = Math.min(days - 1, diffDays(p.to, lo));
    if (b < 0 || a > days - 1) return '';
    const w = b - a + 1;
    const cur = t0 >= p.from && t0 <= p.to;
    return `<span class="tl-ph${w < 5 ? ' narrow' : ''}${cur ? ' cur' : ''}" style="--c:${p.color};--a:${a};--w:${w}" title="${esc(`${p.short}: ${p.note}`)}">${w >= 5 ? `<b>${esc(p.short)}</b>` : `<b class="out">${esc(p.short)}</b>`}</span>`;
  }).join('');
  return `<div class="tl-scroll" tabindex="0" aria-label="الخط الزمني، مرّر أفقياً">
    <div class="tl" style="--days:${days};--dw:${ZOOM[u.zoom]}px">
      <div class="tl-head">
        <div class="tl-corner">${u.group === 'person' ? 'الفريق' : 'المرحلة'}</div>
        <div class="tl-axis">
          <div class="tl-months">${months.map((mm) => `<span style="--a:${mm.i};--w:${mm.n}">${MONTHS[parseISO(`${mm.m}-01`).getMonth()]} ${mm.m.slice(0, 4)}</span>`).join('')}</div>
          <div class="tl-weeks">${weeks.map(([d, i]) => `<span style="--a:${i}">${parseISO(d).getDate()}</span>`).join('')}</div>
          <div class="tl-phases">${phases}</div>
        </div>
      </div>
      <div class="tl-body">
        <div class="tl-over" aria-hidden="true">
          ${weekend.map((i) => `<i class="we" style="--a:${i}"></i>`).join('')}
          ${weeks.map(([, i]) => `<i class="wk" style="--a:${i}"></i>`).join('')}
          ${t0 >= lo && t0 <= hi ? `<i class="today" style="--x:${x(t0)}"><b>اليوم</b></i>` : ''}
          ${cer >= lo && cer <= hi ? `<i class="cer" style="--x:${x(cer)}"><b>الحفل</b></i>` : ''}
        </div>
        ${body}
      </div>
    </div>
  </div>
  ${noDate ? `<p class="muted small tl-nodate">${icon('clock')}${noDate} ${noDate === 1 ? 'مهمة' : noDate === 2 ? 'مهمتان' : 'مهام'} بلا موعد تسليم لا تظهر على الخط.</p>` : ''}`;
}

/** the same data as a list, by date (also the accessible twin of the chart) */
function listView(list) {
  const t0 = today();
  const by = {};
  list.filter((t) => t.due).sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : a.id.localeCompare(b.id, 'en', { numeric: true }))).forEach((t) => { (by[t.due] ||= []).push(t); });
  const keys = Object.keys(by);
  if (!keys.length) return empty('لا مهام بموعد', 'calendar');
  return `<div class="tl-list">${keys.map((d) => {
    const dt = parseISO(d);
    return `<section class="${d === t0 ? 'today' : d < t0 ? 'past' : ''}">
      <h3><b>${dt.getDate()}</b><span>${WEEKDAYS[dt.getDay()]}<small>${MONTHS[dt.getMonth()]}</small></span>${d === t0 ? '<em>اليوم</em>' : ''}</h3>
      <ul>${by[d].map((t) => `<li class="s-${statusKey(t.status)}${isLate(t, t0) ? ' late' : ''}" data-open="${esc(t.id)}" tabindex="0" style="--c:${phaseMeta(t.phase).color}">
        <i class="tl-m s-${statusKey(t.status)}${isLate(t, t0) ? ' late' : ''}" aria-hidden="true"></i>
        <span class="tid">${esc(t.id)}</span><p>${esc(t.title)}</p><small>${esc(t.assignee)} · ${esc(t.status)}</small>
      </li>`).join('')}</ul></section>`;
  }).join('')}</div>`;
}

function filtered() {
  const u = ui();
  return S.tasks.filter((t) => (!u.mine || isOn(t, S.me?.name)) && (!u.hideDone || !isDone(t)));
}

function content() {
  const u = ui();
  const list = filtered();
  return u.list ? listView(list) : chart(list);
}

export const timeline = {
  title: 'الخط الزمني',
  private: true,
  render() {
    const u = ui();
    const seg = (k, v, l) => `<button type="button" class="${u[k] === v ? 'on' : ''}" data-tl-set="${k}" data-v="${v}" aria-pressed="${u[k] === v}">${l}</button>`;
    return `<section class="page-head"><div class="wrap ph-in">
        <div><span class="eyebrow"><b>${icon('gantt')}</b>الخط الزمني</span><h1>الحملة على محور الزمن</h1>
          <p>كل مهمة في يوم تسليمها، مع المراحل واليوم الحالي وموعد الحفل. اضغط أي علامة لفتح المهمة.</p></div>
      </div></section>
      <div class="wrap">
        <div class="toolbar tl-bar">
          <div class="segs" role="group" aria-label="التجميع">${seg('group', 'phase', `${icon('flag')}حسب المرحلة`)}${seg('group', 'person', `${icon('users')}حسب الموظف`)}</div>
          <label class="tog"><input type="checkbox" data-tl-tog="mine"${u.mine ? ' checked' : ''}><span>مهامي فقط</span></label>
          <label class="tog"><input type="checkbox" data-tl-tog="hideDone"${u.hideDone ? ' checked' : ''}><span>إخفاء المنجزة</span></label>
          <div class="segs" role="group" aria-label="العرض">${seg('list', false, `${icon('gantt')}خط زمني`)}${seg('list', true, `${icon('list')}قائمة`)}</div>
          <div class="zoom" ${u.list ? 'hidden' : ''}><button type="button" class="icon-btn" data-tl-zoom="-1" aria-label="تصغير">−</button><button type="button" class="icon-btn" data-tl-zoom="1" aria-label="تكبير">+</button></div>
        </div>
        ${statusLegend(`<li><i class="sw-late"></i>متأخرة</li><li><i class="sw-flag"></i>متعثّرة</li><li><i class="sw-today"></i>اليوم</li><li><i class="sw-cer"></i>الحفل</li>`)}
        <div data-tl>${content()}</div>
      </div>`;
  },
  mount(root) {
    const box = root.querySelector('[data-tl]');
    const toToday = (smooth = false) => root.querySelector('.tl-over .today')?.scrollIntoView({ inline: 'center', block: 'nearest', behavior: smooth ? 'smooth' : 'auto' });
    requestAnimationFrame(() => {
      const y = window.scrollY;
      toToday();
      window.scrollTo({ top: y });
    });
    const redraw = () => {
      const sc = root.querySelector('.tl-scroll');
      const left = sc?.scrollLeft;
      box.innerHTML = content();
      const ns = root.querySelector('.tl-scroll');
      if (ns && left != null) ns.scrollLeft = left;
    };
    root._tlRedraw = redraw;
    root.addEventListener('click', (e) => {
      const set = e.target.closest('[data-tl-set]');
      if (set) {
        const u = ui();
        const v = set.dataset.v === 'true' ? true : set.dataset.v === 'false' ? false : set.dataset.v;
        u[set.dataset.tlSet] = v;
        root.querySelectorAll(`[data-tl-set="${set.dataset.tlSet}"]`).forEach((b) => { const on = b.dataset.v === String(v); b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
        root.querySelector('.zoom').hidden = !!u.list;
        box.innerHTML = content();
        if (!u.list) requestAnimationFrame(() => { const y = window.scrollY; toToday(); window.scrollTo({ top: y }); });
        return;
      }
      const z = e.target.closest('[data-tl-zoom]');
      if (z) {
        const u = ui();
        const sc = root.querySelector('.tl-scroll');
        const ratio = sc ? (sc.scrollLeft + sc.clientWidth / 2) / sc.scrollWidth : 0.5;
        u.zoom = Math.max(0, Math.min(ZOOM.length - 1, u.zoom + +z.dataset.tlZoom));
        root.querySelector('.tl')?.style.setProperty('--dw', `${ZOOM[u.zoom]}px`);
        if (sc) sc.scrollLeft = ratio * sc.scrollWidth - sc.clientWidth / 2;
      }
    });
    root.addEventListener('change', (e) => {
      const tg = e.target.closest('[data-tl-tog]');
      if (tg) { ui()[tg.dataset.tlTog] = tg.checked; redraw(); }
    });
    const tip = (el) => {
      const t = S.tasks.find((x) => x.id === el.dataset.tlm);
      if (!t) return;
      const rows = [[t.status, 'الحالة'], [relDue(t), fmtDate(t.due, true)], [t.assignee, 'المسؤول']];
      if (t.flag && !isDone(t)) rows.push(['متعثّرة', t.flag.slice(0, 60)]);
      showTip(el, `${t.id} · ${t.title.length > 60 ? `${t.title.slice(0, 58)}…` : t.title}`, rows);
    };
    root.addEventListener('pointerover', (e) => { const m = e.target.closest('[data-tlm]'); if (m) tip(m); });
    root.addEventListener('pointerout', (e) => { if (e.target.closest('[data-tlm]')) hideTip(); });
    root.addEventListener('focusin', (e) => { const m = e.target.closest('[data-tlm]'); if (m) tip(m); });
    root.addEventListener('focusout', hideTip);
  },
  soft(root) { root._tlRedraw?.(); },
  unmount() { hideTip(); },
};
