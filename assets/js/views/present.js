// «وضع العرض»: full-screen live slides for meetings with the Amanah or a TV in the ops room.
// ← / Space next, → previous, F full screen, A autoplay (TV mode), Esc to leave. Data stays live.
import { CONFIG } from '../config.js';
import { S, isOn, prefs } from '../state.js';
import { esc, stats, today, addDays, diffDays, parseISO, MONTHS, WEEKDAYS, phaseMeta, isLate, isDone, fmtDate, campaignPosition, nTasks } from '../util.js';
import { icon } from '../icons.js';
import { roleBadge, personBadge, sqRing } from './common.js';
import { burnupData, burnupSVG, statusBar, statusLegend, hideTip } from '../viz.js';
import { qrSVG } from '../qr.js';
import { siteURL } from '../wa.js';
import { tickCountdown } from '../fx.js';
import { track } from '../actions.js';

let cur = 0;
let auto = false;
let autoT = 0;
let clockT = 0;
let cdT = 0;
let offKey = null;
const AUTO_MS = 12000;

const gold = (id) => `<svg class="h100 pres-100" viewBox="0 0 660 300" aria-hidden="true">
  <defs><linearGradient id="${id}" x1="0" y1="0" x2="660" y2="300" gradientUnits="userSpaceOnUse">
    <stop offset="0" stop-color="#8f6a1f"/><stop offset=".28" stop-color="#e6c35c"/><stop offset=".42" stop-color="#fff3bf"/>
    <stop offset=".56" stop-color="#d9b04a"/><stop offset=".8" stop-color="#a77d26"/><stop offset="1" stop-color="#f0d47c"/>
    <animateTransform attributeName="gradientTransform" type="translate" values="-500 0; 500 0; -500 0" dur="9s" repeatCount="indefinite"/>
  </linearGradient></defs>
  <text class="l3" x="330" y="248" direction="ltr">100</text><text class="l2" x="330" y="248" direction="ltr">100</text>
  <text class="l1" x="330" y="248" direction="ltr" style="stroke:url(#${id});fill:url(#${id})">100</text>
</svg>`;

/* ------------------------------------------------------------------ slides */
const SLIDES = [
  { k: 'cover', t: 'الافتتاح', html: () => {
    const d = parseISO(today());
    return `<div class="s-cover">
      <div class="s-cover-art">${gold('pg-a')}<div class="years"><span>1926</span><i></i><span>2026</span></div></div>
      <div>
        <p class="kick">${esc(CONFIG.SITE_SUB)}</p>
        <h1>مئوية العمل البلدي<br><span>غرفة عمليات الحملة</span></h1>
        <p class="sub">تقرير سير العمل · ${WEEKDAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}</p>
        <div class="countdown" data-countdown>
          <div class="cd-label"><small>حتى الحفل الختامي</small><b>${fmtDate(CONFIG.CEREMONY.slice(0, 10), true)} ${CONFIG.CEREMONY.slice(0, 4)}</b></div>
          <div class="cd-cells"><div class="cd"><b data-u="d">00</b><span>يوم</span></div><div class="cd"><b data-u="h">00</b><span>ساعة</span></div><div class="cd"><b data-u="m">00</b><span>دقيقة</span></div><div class="cd"><b data-u="s">00</b><span>ثانية</span></div></div>
          <p class="cd-over">بدأ الحفل الختامي</p>
        </div>
      </div>
    </div>`;
  } },
  { k: 'progress', t: 'الإنجاز', html: () => {
    const s = stats(S.tasks);
    const flagged = S.tasks.filter((t) => t.flag && !isDone(t)).length;
    return `<h2 class="s-title"><span>01</span>أين وصلنا</h2>
    <div class="s-progress">
      <div class="s-hero">${sqRing(s.pct, 'xxl')}<p><b>${s.done}</b> مهمة منجزة من <b>${s.total}</b></p></div>
      <div class="s-tiles">
        <div class="k-prog"><span>${icon('bolt')}قيد التنفيذ</span><b>${s.prog}</b></div>
        <div class="k-rev"><span>${icon('eye')}بانتظار الاعتماد</span><b>${s.rev}</b></div>
        <div class="k-late${s.late ? ' bad' : ''}"><span>${icon('alert')}متأخرة</span><b>${s.late}</b>${flagged ? `<small>${flagged} متعثّرة</small>` : ''}</div>
        <div class="k-ontime"><span>${icon('clock')}الالتزام بالمواعيد</span><b>${s.onTime}<small>٪</small></b></div>
      </div>
    </div>
    <div class="s-split">${statusBar(S.tasks)}${statusLegend()}</div>`;
  } },
  { k: 'route', t: 'مسار الحملة', html: () => {
    const t0 = today();
    const pos = campaignPosition(t0);
    const P = CONFIG.PHASES;
    const x = pos.before ? 0 : pos.after ? 100 : ((pos.i + pos.f) / P.length) * 100;
    return `<h2 class="s-title"><span>02</span>مسار الحملة</h2>
    <div class="s-route">
      <div class="s-track"><i class="s-fill" style="width:${x}%"></i><span class="s-train" style="inset-inline-start:${x}%">${icon('target')}<b>اليوم</b></span></div>
      <ol>${P.map((p, i) => {
        const list = S.tasks.filter((t) => t.phase === p.name);
        const done = list.filter(isDone).length;
        const now = t0 >= p.from && t0 <= p.to;
        const past = t0 > p.to;
        return `<li class="${now ? 'now' : past ? 'past' : ''}" style="--c:${p.color}">
          <i class="node"></i><b>${esc(p.short)}</b><small>${esc(p.note)}</small>
          <span class="s-ph-n">${list.length ? `${done}/${list.length}` : '—'}</span>${list.length ? statusBar(list) : ''}
          ${now ? '<em>نحن هنا</em>' : ''}</li>`;
      }).join('')}</ol>
    </div>`;
  } },
  { k: 'week', t: 'هذا الأسبوع', html: () => {
    const t0 = today();
    const end = addDays(t0, 6);
    const list = S.tasks.filter((t) => !isDone(t) && t.due && t.due <= end).sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : 0));
    const late = list.filter((t) => t.due < t0);
    const soon = list.filter((t) => t.due >= t0);
    const doneWeek = S.tasks.filter((t) => isDone(t) && t.doneAt && diffDays(t0, t.doneAt.slice(0, 10)) < 7).length;
    const row = (t) => `<li class="${isLate(t, t0) ? 'late' : ''}" style="--c:${phaseMeta(t.phase).color}"><span class="tid">${esc(t.id)}</span><p>${esc(t.title)}</p><small>${esc(t.assignee)} · ${t.due === t0 ? 'اليوم' : fmtDate(t.due, true)}</small></li>`;
    return `<h2 class="s-title"><span>03</span>الأيام السبعة القادمة</h2>
    <div class="s-week">
      <div class="s-week-stats"><div><b>${soon.length}</b><span>تسليم خلال 7 أيام</span></div><div><b>${doneWeek}</b><span>أُنجزت هذا الأسبوع</span></div><div class="${late.length ? 'bad' : ''}"><b>${late.length}</b><span>متأخرة</span></div></div>
      <ol class="s-list">${[...late, ...soon].slice(0, 9).map(row).join('') || '<li class="empty">لا تسليمات خلال الأيام القادمة</li>'}</ol>
      ${list.length > 9 ? `<p class="more">و${nTasks(list.length - 9)} أخرى</p>` : ''}
    </div>`;
  } },
  { k: 'burnup', t: 'المخطط مقابل المنجز', html: () => `<h2 class="s-title"><span>04</span>المخطط مقابل المنجز</h2>
    <ul class="viz-legend"><li><i class="ln plan"></i>المخطط تسليمه</li><li><i class="ln done"></i>المنجز فعلياً</li></ul>
    <div class="viz-box s-chart">${burnupSVG(burnupData(), { h: 320, id: 'pres-bu' })}</div>` },
  { k: 'team', t: 'الفريق', html: () => {
    const t0 = today();
    const rows = S.team.map((m) => ({ m, list: S.tasks.filter((t) => isOn(t, m.name)) })).filter((r) => r.list.length);
    return `<h2 class="s-title"><span>05</span>الفريق · ${S.team.length} متخصصاً</h2>
    <div class="s-team">${rows.map(({ m, list }) => {
      const s = stats(list);
      const late = list.filter((t) => isLate(t, t0)).length;
      return `<div class="s-mem"><div class="who">${personBadge(m.name, m.title, 'sm')}<span><b>${esc(m.name)}</b><small>${esc(m.title)}</small></span></div>${statusBar(list)}<p><b>${s.pct}٪</b> · ${s.done}/${list.length}${late ? ` · <em>${late} متأخرة</em>` : ''}</p></div>`;
    }).join('')}</div>`;
  } },
  { k: 'approvals', t: 'الاعتمادات', html: () => {
    const t0 = today();
    const pend = S.approvals.filter((a) => a.status !== 'تم الاعتماد').sort((a, b) => ((a.before || '9') < (b.before || '9') ? -1 : 1));
    const ok = S.approvals.length - pend.length;
    return `<h2 class="s-title"><span>06</span>الاعتمادات المطلوبة من الأمانة</h2>
    <div class="s-week-stats"><div><b>${ok}</b><span>تم اعتمادها</span></div><div><b>${pend.length}</b><span>بانتظار القرار</span></div><div class="${pend.some((a) => a.before && a.before < t0) ? 'bad' : ''}"><b>${pend.filter((a) => a.before && a.before < t0).length}</b><span>تجاوزت موعدها</span></div></div>
    <ol class="s-list appr">${pend.slice(0, 8).map((a) => `<li class="${a.before && a.before < t0 ? 'late' : ''}"><span class="tid">${a.before ? `${parseISO(a.before).getDate()} ${MONTHS[parseISO(a.before).getMonth()]}` : '—'}</span><p>${esc(a.item)}</p><small>يوقف: ${esc(a.blocks || '—')}</small></li>`).join('') || '<li class="empty">كل الاعتمادات منجزة 👏</li>'}</ol>`;
  } },
  { k: 'qr', t: 'تابعونا مباشرة', html: () => `<div class="s-qr">
      <div class="qr-box">${qrSVG(siteURL(), { label: 'رابط غرفة العمليات' })}</div>
      <div><h2>تابعوا الحملة لحظةً بلحظة</h2><p>امسحوا الرمز لفتح غرفة العمليات على الجوال: المسار والمؤشرات محدّثة مباشرة من عمل الفريق.</p><code dir="ltr">${esc(siteURL().replace(/^https?:\/\//, ''))}</code>
      <p class="thanks">شكراً لكم</p></div>
    </div>` },
];

/* ------------------------------------------------------------------ view */
function slideHTML(i) {
  const s = SLIDES[i];
  return `<section class="slide s-${s.k}${i === cur ? ' on' : ''}" data-i="${i}" aria-roledescription="شريحة" aria-label="${i + 1} من ${SLIDES.length}: ${esc(s.t)}"${i === cur ? '' : ' aria-hidden="true" inert'}>${s.html()}</section>`;
}
const clock = () => new Date().toLocaleTimeString('ar-SA-u-nu-latn', { hour: 'numeric', minute: '2-digit' });

export const present = {
  title: 'وضع العرض',
  private: true,
  supervisor: true,
  bare: true,
  render() {
    cur = Math.min(cur, SLIDES.length - 1);
    return `<div class="pres${auto ? ' auto' : ''}" data-pres>
      <div class="hero-bg" aria-hidden="true"><div class="grid"></div><div class="pat"></div><div class="glow g1"></div><div class="glow g2"></div><div class="noise"></div></div>
      <header class="pres-top">
        <div class="logos"><img src="assets/img/amana-white.png" alt="أمانة محافظة جدة"><i></i><img src="assets/img/ifocus-on-dark.png" alt="آي فوكس"></div>
        <span class="pres-live"><i class="live-dot"></i>مباشر · <b data-clock>${clock()}</b></span>
      </header>
      <div class="pres-stage" aria-live="polite">${SLIDES.map((_, i) => slideHTML(i)).join('')}</div>
      <nav class="pres-ctl" aria-label="التحكم بالعرض">
        <button type="button" data-p="prev" aria-label="السابق" title="السابق (→)">${icon('arrow')}</button>
        <span data-p-n>${cur + 1} / ${SLIDES.length}</span>
        <button type="button" data-p="next" aria-label="التالي" title="التالي (← أو مسافة)">${icon('arrow')}</button>
        <i></i>
        <button type="button" data-p="auto" aria-pressed="${auto}" title="عرض تلقائي (A)">${icon(auto ? 'timer' : 'play')}<span>${auto ? 'إيقاف' : 'تلقائي'}</span></button>
        <button type="button" data-p="fs" title="ملء الشاشة (F)">${icon('expand')}<span>ملء الشاشة</span></button>
        <button type="button" data-p="exit" title="خروج (Esc)">${icon('x')}<span>خروج</span></button>
      </nav>
      <div class="pres-prog" aria-hidden="true">${SLIDES.map((_, i) => `<i class="${i < cur ? 'past' : i === cur ? 'cur' : ''}"></i>`).join('')}</div>
    </div>`;
  },
  mount(root) {
    track('present');
    const el = root.querySelector('[data-pres]');
    const go = (i) => {
      const n = SLIDES.length;
      cur = ((i % n) + n) % n;
      el.querySelectorAll('.slide').forEach((s, k) => {
        const on = k === cur;
        s.classList.toggle('on', on);
        s.toggleAttribute('inert', !on);
        if (on) s.removeAttribute('aria-hidden'); else s.setAttribute('aria-hidden', 'true');
      });
      el.querySelector('[data-p-n]').textContent = `${cur + 1} / ${n}`;
      el.querySelectorAll('.pres-prog i').forEach((x, k) => { x.className = k < cur ? 'past' : k === cur ? 'cur' : ''; });
      if (auto) arm();
    };
    const arm = () => { clearTimeout(autoT); if (auto) autoT = setTimeout(() => go(cur + 1), AUTO_MS); };
    const setAuto = (v) => {
      auto = v;
      el.classList.toggle('auto', auto);
      const b = el.querySelector('[data-p="auto"]');
      b.setAttribute('aria-pressed', auto);
      b.innerHTML = `${icon(auto ? 'timer' : 'play')}<span>${auto ? 'إيقاف' : 'تلقائي'}</span>`;
      el.querySelector('.pres-prog').style.setProperty('--dur', `${AUTO_MS}ms`);
      arm();
      if (!auto) clearTimeout(autoT);
    };
    const fs = () => {
      if (document.fullscreenElement) document.exitFullscreen?.();
      else el.requestFullscreen?.().catch(() => {});
    };
    const exit = () => { if (document.fullscreenElement) document.exitFullscreen?.(); location.hash = sessionStorage.getItem('a100.back') || '#/'; };
    el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-p]');
      if (!b) return;
      ({ prev: () => go(cur - 1), next: () => go(cur + 1), auto: () => setAuto(!auto), fs, exit })[b.dataset.p]();
    });
    const onKey = (e) => {
      if (document.querySelector('dialog[open]')) return;
      if (['ArrowLeft', 'PageDown', ' ', 'Enter'].includes(e.key) && !e.target.closest?.('button')) { e.preventDefault(); go(cur + 1); }
      else if (['ArrowRight', 'PageUp', 'Backspace'].includes(e.key)) { e.preventDefault(); go(cur - 1); }
      else if (e.key === 'Home') go(0);
      else if (e.key === 'End') go(SLIDES.length - 1);
      else if (e.code === 'KeyF') fs();
      else if (e.code === 'KeyA') setAuto(!auto);
      else if (e.key === 'Escape' && !document.fullscreenElement) exit();
    };
    document.addEventListener('keydown', onKey);
    // swipe: in right-to-left reading, the next slide comes from the left
    let sx = null;
    el.addEventListener('pointerdown', (e) => { if (!e.target.closest('button')) sx = e.clientX; });
    el.addEventListener('pointerup', (e) => {
      if (sx == null) return;
      const dx = e.clientX - sx;
      sx = null;
      if (Math.abs(dx) > 60) go(cur + (dx > 0 ? 1 : -1));
    });
    const target = new Date(CONFIG.CEREMONY).getTime();
    tickCountdown(el, target);
    clearInterval(cdT);
    cdT = setInterval(() => tickCountdown(el, target), 1000);
    clearInterval(clockT);
    clockT = setInterval(() => { const c = el.querySelector('[data-clock]'); if (c) c.textContent = clock(); }, 20000);
    offKey?.();
    offKey = () => { document.removeEventListener('keydown', onKey); offKey = null; };
    if (auto) setAuto(true);
    if (prefs.get('motion') === false) el.classList.add('still');
  },
  /** live data: rebuild the slides in place, keep the current one */
  soft(root) {
    const stage = root.querySelector('.pres-stage');
    if (!stage) return;
    stage.innerHTML = SLIDES.map((_, i) => slideHTML(i)).join('');
    stage.querySelectorAll('.slide').forEach((s) => s.classList.add('quiet'));
    tickCountdown(root.querySelector('[data-pres]'), new Date(CONFIG.CEREMONY).getTime());
  },
  unmount() {
    clearTimeout(autoT);
    clearInterval(clockT);
    clearInterval(cdT);
    hideTip();
    offKey?.();
    if (document.fullscreenElement) document.exitFullscreen?.();
  },
};

