// Shared chart pieces: one tooltip, the status legend, the burn-up line chart and a column chart.
// Time runs right-to-left (the reading direction), like the campaign route on the home page.
// Colours come from CSS tokens (--st-*, --viz-*) validated for colour-blind safety in both themes.
import { CONFIG } from './config.js';
import { S } from './state.js';
import { esc, today, addDays, diffDays, parseISO, MONTHS, WEEKDAYS, isoOf, STATUS, statusKey, fmtDate } from './util.js';

/* ------------------------------------------------------------------ tooltip */
let tipEl = null;
/** rows: [[value, label, key?]] (value leads); text only, never HTML */
export function showTip(anchor, title, rows = []) {
  tipEl ||= Object.assign(document.createElement('div'), { className: 'viz-tip', role: 'tooltip' });
  if (!tipEl.isConnected) document.body.append(tipEl);
  tipEl.replaceChildren();
  const h = document.createElement('b');
  h.textContent = title;
  tipEl.append(h);
  rows.forEach(([v, l, k]) => {
    const r = document.createElement('div');
    if (k) { const i = document.createElement('i'); i.className = `k ${k}`; r.append(i); }
    const s = document.createElement('strong');
    s.textContent = v;
    const sm = document.createElement('span');
    sm.textContent = l;
    r.append(s, sm);
    tipEl.append(r);
  });
  tipEl.hidden = false;
  const a = anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : { left: anchor.x, right: anchor.x, top: anchor.y, bottom: anchor.y, width: 0 };
  const t = tipEl.getBoundingClientRect();
  let x = a.left + a.width / 2 - t.width / 2;
  let y = a.top - t.height - 10;
  if (y < 8) y = a.bottom + 10;
  x = Math.max(8, Math.min(innerWidth - t.width - 8, x));
  tipEl.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
}
export function hideTip() { if (tipEl) tipEl.hidden = true; }
addEventListener('scroll', hideTip, { passive: true, capture: true });

/* ------------------------------------------------------------------ legends */
export const statusLegend = (extra = '') => `<ul class="viz-legend" aria-label="مفتاح الألوان">${STATUS.map((s) => `<li><i class="sw-st s-${s.k}"></i>${esc(s.name)}</li>`).join('')}${extra}</ul>`;

/** thin bar split by status, plus an accessible name with every count */
export function statusBar(tasks) {
  const c = { todo: 0, prog: 0, rev: 0, done: 0 };
  tasks.forEach((t) => c[statusKey(t.status)]++);
  const total = tasks.length;
  const label = STATUS.map((s) => `${s.name}: ${c[s.k]}`).join('، ');
  if (!total) return '<span class="sbar empty" role="img" aria-label="لا مهام"></span>';
  return `<span class="sbar" role="img" aria-label="${esc(label)}">${STATUS.map((s) => (c[s.k] ? `<i class="s-${s.k}" style="flex:${c[s.k]}" data-tip-title="${esc(s.name)}" data-tip-v="${c[s.k]} من ${total}"></i>` : '')).join('')}</span>`;
}

/* ------------------------------------------------------------------ scales */
export function niceMax(v) {
  if (v <= 5) return 5;
  const p = 10 ** Math.floor(Math.log10(v));
  const n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
}
const ticks = (max, n = 4) => Array.from({ length: n + 1 }, (_, i) => Math.round((max / n) * i));
const short = (iso) => { const d = parseISO(iso); return `${d.getDate()} ${MONTHS[d.getMonth()]}`; };
const dayFull = (iso) => { const d = parseISO(iso); return `${WEEKDAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`; };
export const doneDay = (t) => (t.status === 'منجزة' ? (t.doneAt ? isoOf(new Date(t.doneAt)) : t.due || '') : '');

/* ------------------------------------------------------------------ burn-up */
/** planned (cumulative due dates) vs actual (cumulative completions) across the campaign */
export function burnupData(tasks = S.tasks) {
  const [a, b] = CONFIG.RANGE;
  const days = [];
  for (let d = a; d <= b; d = addDays(d, 1)) days.push(d);
  const t0 = today();
  const withDue = tasks.filter((t) => t.due);
  const plan = days.map((d) => withDue.filter((t) => t.due <= d).length);
  const dd = tasks.map(doneDay).filter(Boolean);
  const done = days.map((d) => (d <= t0 ? dd.filter((x) => x <= d).length : null));
  return { days, plan, done, total: tasks.length, t0 };
}

export function burnupSVG(data, { h = 280, id = 'bu' } = {}) {
  const { days, plan, done, total, t0 } = data;
  const W = 760;
  const pad = { t: 18, r: 46, b: 34, l: 92 };
  const pw = W - pad.l - pad.r;
  const ph = h - pad.t - pad.b;
  const max = niceMax(Math.max(total, ...plan, 1));
  const n = days.length;
  const X = (i) => pad.l + pw - (n === 1 ? 0 : (i / (n - 1)) * pw); // right to left
  const Y = (v) => pad.t + ph - (v / max) * ph;
  const path = (arr) => arr.map((v, i) => (v == null ? null : [X(i), Y(v)])).filter(Boolean).map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join('');
  const lastDone = done.reduce((m, v, i) => (v == null ? m : i), -1);
  const area = lastDone >= 0 ? `${path(done)}L${X(lastDone).toFixed(1)},${Y(0)}L${X(0).toFixed(1)},${Y(0)}Z` : '';
  const ti = days.indexOf(t0);
  const cer = days.indexOf(CONFIG.CEREMONY.slice(0, 10));
  const weekTicks = days.map((d, i) => [d, i]).filter(([d], i) => parseISO(d).getDay() === 0 || i === 0);
  const yt = ticks(max);
  const planEnd = plan[n - 1];
  const doneNow = lastDone >= 0 ? done[lastDone] : 0;
  return `<svg class="viz burnup" viewBox="0 0 ${W} ${h}" role="img" aria-labelledby="${id}-t" data-chart="burnup">
    <title id="${id}-t">المخطط مقابل المنجز: ${doneNow} منجزة حتى اليوم من ${plan[ti >= 0 ? ti : n - 1]} كان مخططاً تسليمها</title>
    <g class="grid">${yt.map((v) => `<line x1="${pad.l}" x2="${pad.l + pw}" y1="${Y(v)}" y2="${Y(v)}"/>`).join('')}</g>
    <g class="axis y">${yt.map((v) => `<text x="${pad.l + pw + 8}" y="${Y(v) + 4}" text-anchor="start">${v}</text>`).join('')}</g>
    <g class="axis x">${weekTicks.map(([d, i]) => `<text x="${X(i)}" y="${h - 10}" text-anchor="middle">${short(d)}</text>`).join('')}</g>
    <line class="base" x1="${pad.l}" x2="${pad.l + pw}" y1="${Y(0)}" y2="${Y(0)}"/>
    ${cer >= 0 ? `<g class="mark cer"><line x1="${X(cer)}" x2="${X(cer)}" y1="${pad.t}" y2="${Y(0)}"/><text x="${X(cer)}" y="${pad.t - 4}" text-anchor="middle">الحفل</text></g>` : ''}
    ${ti >= 0 ? `<g class="mark today"><line x1="${X(ti)}" x2="${X(ti)}" y1="${pad.t}" y2="${Y(0)}"/><text x="${X(ti)}" y="${pad.t - 4}" text-anchor="middle">اليوم</text></g>` : ''}
    ${area ? `<path class="area done" d="${area}"/>` : ''}
    <path class="line plan" d="${path(plan)}"/>
    ${lastDone >= 0 ? `<path class="line done" d="${path(done)}"/>` : ''}
    <circle class="end plan" cx="${X(n - 1)}" cy="${Y(planEnd)}" r="4"/>
    <text class="lbl" x="${X(n - 1) - 8}" y="${Y(planEnd) + 4}" text-anchor="end">المخطط ${planEnd}</text>
    ${lastDone >= 0 ? `<circle class="end done" cx="${X(lastDone)}" cy="${Y(doneNow)}" r="4"/><text class="lbl" x="${X(lastDone) - 8}" y="${Y(doneNow) - 8}" text-anchor="end">المنجز ${doneNow}</text>` : ''}
    <g class="cross" hidden><line y1="${pad.t}" y2="${Y(0)}"/><circle class="plan" r="4"/><circle class="done" r="4"/></g>
    <rect class="hit" x="${pad.l}" y="${pad.t}" width="${pw}" height="${ph}" fill="transparent" tabindex="0" aria-label="تنقّل بين الأيام بالأسهم"/>
  </svg>`;
}

/** crosshair: snaps to the nearest day; keyboard arrows move it too */
export function wireBurnup(svg, data) {
  if (!svg) return;
  const hit = svg.querySelector('.hit');
  const cross = svg.querySelector('.cross');
  const { days, plan, done } = data;
  const n = days.length;
  const box = () => svg.viewBox.baseVal;
  const pad = { l: +hit.getAttribute('x'), w: +hit.getAttribute('width'), t: +hit.getAttribute('y'), h: +hit.getAttribute('height') };
  const max = niceMax(Math.max(data.total, ...plan, 1));
  const X = (i) => pad.l + pad.w - (n === 1 ? 0 : (i / (n - 1)) * pad.w);
  const Y = (v) => pad.t + pad.h - (v / max) * pad.h;
  let cur = -1;
  const show = (i) => {
    cur = Math.max(0, Math.min(n - 1, i));
    const x = X(cur);
    cross.hidden = false;
    cross.querySelector('line').setAttribute('x1', x);
    cross.querySelector('line').setAttribute('x2', x);
    const cp = cross.querySelector('.plan');
    cp.setAttribute('cx', x); cp.setAttribute('cy', Y(plan[cur]));
    const cd = cross.querySelector('.done');
    cd.toggleAttribute('hidden', done[cur] == null);
    if (done[cur] != null) { cd.setAttribute('cx', x); cd.setAttribute('cy', Y(done[cur])); }
    const r = svg.getBoundingClientRect();
    const sx = r.left + (x / box().width) * r.width;
    const rows = [[String(plan[cur]), 'مخطط تسليمها حتى هذا اليوم', 'plan']];
    if (done[cur] != null) {
      rows.push([String(done[cur]), 'منجزة فعلياً', 'done']);
      const gap = done[cur] - plan[cur];
      rows.push([gap >= 0 ? `+${gap}` : String(gap), gap >= 0 ? 'متقدّمون على الخطة' : 'خلف الخطة']);
    }
    showTip({ x: sx, y: r.top + (Y(Math.max(plan[cur], done[cur] ?? 0)) / box().height) * r.height }, dayFull(days[cur]), rows);
  };
  const hide = () => { cross.hidden = true; hideTip(); };
  hit.addEventListener('pointermove', (e) => {
    const r = svg.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * box().width;
    show(Math.round(((pad.l + pad.w - x) / pad.w) * (n - 1)));
  });
  hit.addEventListener('pointerleave', hide);
  hit.addEventListener('blur', hide);
  hit.addEventListener('focus', () => show(Math.max(0, days.indexOf(today()))));
  hit.addEventListener('keydown', (e) => {
    // right-to-left: ← goes forward in time
    if (e.key === 'ArrowLeft') { e.preventDefault(); show(cur + 1); }
    if (e.key === 'ArrowRight') { e.preventDefault(); show(cur - 1); }
    if (e.key === 'Escape') hide();
  });
}

/* ------------------------------------------------------------------ columns */
/** one series of daily counts; series: [{ d: 'yyyy-mm-dd', n }] covering `days` days up to today */
export function columnsSVG(series, { days = 30, h = 180, label = 'نشاط', id = 'col' } = {}) {
  const t0 = today();
  const map = Object.fromEntries(series.map((x) => [x.d, x.n]));
  const list = Array.from({ length: days }, (_, i) => addDays(t0, i - days + 1)).map((d) => ({ d, n: map[d] || 0 }));
  const W = 760;
  const pad = { t: 14, r: 40, b: 30, l: 8 };
  const pw = W - pad.l - pad.r;
  const ph = h - pad.t - pad.b;
  const max = niceMax(Math.max(1, ...list.map((x) => x.n)));
  const slot = pw / days;
  const bw = Math.min(18, slot - 4);
  const X = (i) => pad.l + pw - (i + 0.5) * slot; // right to left: oldest on the right
  const Y = (v) => pad.t + ph - (v / max) * ph;
  const yt = ticks(max, 3);
  const top = list.reduce((m, x, i) => (x.n > list[m].n ? i : m), 0);
  const total = list.reduce((s, x) => s + x.n, 0);
  return `<svg class="viz cols" viewBox="0 0 ${W} ${h}" role="img" aria-labelledby="${id}-t">
    <title id="${id}-t">${esc(label)}: ${total} خلال آخر ${days} يوماً، أعلى يوم ${list[top].n}</title>
    <g class="grid">${yt.map((v) => `<line x1="${pad.l}" x2="${pad.l + pw}" y1="${Y(v)}" y2="${Y(v)}"/>`).join('')}</g>
    <g class="axis y">${yt.map((v) => `<text x="${pad.l + pw + 8}" y="${Y(v) + 4}" text-anchor="start">${v}</text>`).join('')}</g>
    <g class="axis x">${list.map((x, i) => (parseISO(x.d).getDay() === 0 || i === days - 1 ? `<text x="${X(i)}" y="${h - 9}" text-anchor="middle">${i === days - 1 ? 'اليوم' : short(x.d)}</text>` : '')).join('')}</g>
    <g class="bars">${list.map((x, i) => {
      const y = Y(x.n);
      const hh = Y(0) - y;
      return `<g class="bar" tabindex="0" data-tip-title="${esc(dayFull(x.d))}" data-tip-v="${x.n}" data-tip-l="${esc(label)}">
        <rect class="hitbar" x="${X(i) - slot / 2}" y="${pad.t}" width="${slot}" height="${ph}" fill="transparent"/>
        ${x.n ? `<rect class="fill" x="${X(i) - bw / 2}" y="${y}" width="${bw}" height="${hh}"/>` : ''}
      </g>`;
    }).join('')}</g>
    <line class="base" x1="${pad.l}" x2="${pad.l + pw}" y1="${Y(0)}" y2="${Y(0)}"/>
    ${list[top].n ? `<text class="lbl" x="${X(top)}" y="${Y(list[top].n) - 6}" text-anchor="middle">${list[top].n}</text>` : ''}
  </svg>`;
}

/** hover/focus tooltips for any element carrying data-tip-title / data-tip-v */
export function wireTips(root) {
  const on = (e) => {
    const el = e.target.closest?.('[data-tip-title]');
    if (!el || !root.contains(el)) return;
    showTip(el, el.dataset.tipTitle, el.dataset.tipV ? [[el.dataset.tipV, el.dataset.tipL || '']] : []);
  };
  root.addEventListener('pointerover', on);
  root.addEventListener('focusin', on);
  root.addEventListener('pointerout', (e) => { if (e.target.closest?.('[data-tip-title]')) hideTip(); });
  root.addEventListener('focusout', hideTip);
}

export { short as shortDate, dayFull, fmtDate };
