import { CONFIG } from '../config.js';
import { S, isSup, isMember, isOn, statTasks } from '../state.js';
import {
  esc, stats, healthText, campaignPosition, phaseMeta, today, addDays, dateRange, fmtDate, parseISO, MONTHS,
  isLate, isDone, timeAgo, nTasks, diffDays, relDue,
} from '../util.js';
import { icon } from '../icons.js';
import { sqRing, sectionHead, roleBadge, personBadge, statusPill, statusStack, lockedNote, empty } from './common.js';
import { faceHTML } from '../faces.js';
import { describeActivity } from '../ui.js';
import { tickCountdown } from '../fx.js';
import { swarm, motionOn } from '../swarm.js';
import { suggestForm, sendSuggestion } from './suggest.js';

let timer = 0;
let stopSwarms = [];
let built = false; // the team build plays once per page load; data refreshes only bring back the idle cursors

/** who sees what on the home page: public → totals only, member → own rows, supervisor → everything */
const viewer = () => (isSup() ? 'sup' : isMember() ? 'member' : 'public');

export const home = {
  title: 'الرئيسية',
  render() {
    if (!S.loaded) return skeleton();
    const full = S.scope === 'full';
    const who = viewer();
    const s = stats(statTasks());
    let n = 0;
    const no = () => String(++n).padStart(2, '0');
    // band colours alternate by position, so a hidden section does not leave two alike in a row
    const bands = [
      `<section class="band" id="route">${metro(no())}</section>`,
      `<section class="band" id="team">${team(no())}</section>`,
      who === 'public' ? '' : `<section class="band" id="load">${heat(no(), who)}</section>`,
      `<section class="band" id="week">${week(no(), who, s)}</section>`,
      `<section class="band" id="approvals">${approvals(no(), full)}</section>`,
    ].filter(Boolean).map((b, i) => (i % 2 ? b.replace('class="band"', 'class="band alt"') : b));
    return `${hero(s, full)}${bands.join('')}`;
  },
  mount(root) {
    const target = new Date(CONFIG.CEREMONY).getTime();
    tickCountdown(root, target);
    clearInterval(timer);
    timer = setInterval(() => tickCountdown(root, target), 1000);
    const info = root.querySelector('.heat-info');
    root.querySelector('.heat')?.addEventListener('pointerover', (e) => {
      const td = e.target.closest('td[data-tip]');
      if (td && info) info.textContent = td.dataset.tip;
    });
    root.addEventListener('submit', async (e) => {
      const f = e.target.closest('[data-sg-form]');
      if (!f) return;
      e.preventDefault();
      await sendSuggestion(f);
    });
    startSwarms(root);
  },
  unmount() { clearInterval(timer); stopAll(); },
};

function stopAll() { stopSwarms.forEach((f) => f()); stopSwarms = []; }

/** team cursors build the team grid; a short one-time intro clicks through the hero KPIs */
function startSwarms(root) {
  stopAll(); // soft redraws call mount again
  if (!motionOn()) return;
  const band = root.querySelector('#team');
  if (band) stopSwarms.push(swarm(band, { cards: '.member', replay: !built, onStart: () => { built = true; } }));
  const kpis = root.querySelector('.hero');
  if (kpis && !root.classList.contains('soft') && !sessionStorage.getItem('a100.intro')) {
    stopSwarms.push(swarm(kpis, { cards: '.kpi', mode: 'intro', delay: 1500, onStart: () => sessionStorage.setItem('a100.intro', '1') }));
  }
}

function skeleton() {
  return `<section class="hero"><div class="hero-bg" aria-hidden="true"><div class="grid"></div><div class="pat"></div></div>
    <div class="wrap hero-in"><div class="hero-copy"><div class="sk sk-chip"></div><div class="sk sk-h1"></div><div class="sk sk-h1 short"></div><div class="sk sk-p"></div></div></div>
    <div class="wrap"><div class="kpis">${'<div class="kpi sk-kpi"></div>'.repeat(5)}</div></div></section>`;
}

/* ------------------------------------------------------------------ hero */
function hero(s, full) {
  const pct = s.pct;
  const revPct = s.total ? (s.rev / s.total) * 100 : 0;
  const progPct = s.total ? (s.prog / s.total) * 100 : 0;
  return `
  <section class="hero" data-health="${s.health}">
    <div class="hero-bg" aria-hidden="true"><div class="grid"></div><div class="pat"></div><div class="glow g1"></div><div class="glow g2"></div><div class="cursor"></div><div class="noise"></div></div>
    <div class="wrap hero-in">
      <div class="hero-copy">
        <a class="live-chip shine" href="#/tasks" data-health="${s.health}"><span class="pulse"></span><span>مباشر</span><b>${healthText(s)}</b></a>
        <h1 class="hero-title">
          <span class="ln write" style="--d:.15s">مئوية العمل البلدي</span>
          <span class="ln write outline" style="--d:.55s">غرفة العمليات</span>
        </h1>
        <p class="lead rise" style="--d:.9s">المنصة الحيّة لتشغيل حملة مئوية العمل البلدي في جدة: كل مهمة وموعد واعتماد في مكان واحد، متزامنة مع جدول الفريق لحظةً بلحظة. يديرها فريق آي فوكس من ${S.team.length} متخصصاً لأمانة محافظة جدة.</p>
        <div class="hero-cta rise" style="--d:1.05s">
          ${full
            ? `<a class="btn primary shine" href="#/me">${icon('target')}مهامي</a><a class="btn ghost on-dark" href="#/tasks">${icon('board')}لوحة المهام</a>`
            : `<a class="btn primary shine" href="#/login">${icon('lock')}دخول الفريق</a><a class="btn ghost on-dark" href="#/team">${icon('users')}تعرّف على الفريق</a>`}
        </div>
      </div>
      <div class="hero-art" aria-hidden="true">
        <svg class="h100" viewBox="0 0 660 300">
          <defs>
            <linearGradient id="gold100" x1="0" y1="0" x2="660" y2="300" gradientUnits="userSpaceOnUse">
              <stop offset="0" stop-color="#8f6a1f"/><stop offset=".28" stop-color="#e6c35c"/><stop offset=".42" stop-color="#fff3bf"/>
              <stop offset=".56" stop-color="#d9b04a"/><stop offset=".8" stop-color="#a77d26"/><stop offset="1" stop-color="#f0d47c"/>
              <animateTransform attributeName="gradientTransform" type="translate" values="-500 0; 500 0; -500 0" dur="9s" repeatCount="indefinite"/>
            </linearGradient>
          </defs>
          <text class="l3" x="330" y="248" direction="ltr">100</text>
          <text class="l2" x="330" y="248" direction="ltr">100</text>
          <text class="l1" x="330" y="248" direction="ltr">100</text>
        </svg>
        <div class="years"><span>1926</span><i></i><span>2026</span></div>
      </div>
    </div>
    <div class="wrap hero-low">
      <div class="countdown shine rise" style="--d:1.2s" data-countdown>
        <div class="cd-label"><small>حتى الحفل الختامي</small><b>${fmtDate(CONFIG.CEREMONY.slice(0, 10), true)} ${CONFIG.CEREMONY.slice(0, 4)}</b></div>
        <div class="cd-cells">
          <div class="cd"><b data-u="d">00</b><span>يوم</span></div>
          <div class="cd"><b data-u="h">00</b><span>ساعة</span></div>
          <div class="cd"><b data-u="m">00</b><span>دقيقة</span></div>
          <div class="cd"><b data-u="s">00</b><span>ثانية</span></div>
        </div>
        <p class="cd-over">بدأ الحفل الختامي</p>
      </div>
      <div class="kpis" data-stagger>
        ${kpi('sheet', 'إجمالي المهام', s.total, `في ${CONFIG.PHASES.length} مراحل`, 'total')}
        ${kpi('check', 'منجزة', s.done, `${pct}٪ من الخطة`, 'done')}
        ${kpi('bolt', 'قيد التنفيذ', s.prog, 'يعمل عليها الفريق الآن', 'prog')}
        ${kpi('eye', 'بانتظار الاعتماد', s.rev, 'في مرحلة المراجعة', 'rev')}
        ${kpi('target', 'الالتزام بالمواعيد', s.onTime, s.late ? `${nTasks(s.late)} متأخرة` : 'لا تأخير حتى الآن', 'ontime', '٪')}
      </div>
      <div class="progress rise" style="--d:1.4s">
        <div class="pg-head"><span>نسبة الإنجاز الكلية</span><b><span data-count="${pct}" data-key="pct" data-suffix="٪">${pct}٪</span></b></div>
        <div class="pg-bar"><i class="done" style="width:${pct}%"></i><i class="rev" style="width:${revPct}%"></i><i class="prog" style="width:${progPct}%"></i><span class="sheen"></span></div>
        <div class="pg-legend"><span class="k-done">منجزة</span><span class="k-rev">مراجعة واعتماد</span><span class="k-prog">قيد التنفيذ</span><span class="k-todo">لم تبدأ</span></div>
      </div>
    </div>
  </section>`;
}
const kpi = (ico, label, n, sub, k, suffix = '') => `
  <div class="kpi shine k-${k}">
    <span class="kpi-ico">${icon(ico)}</span>
    <b data-count="${n}" data-key="kpi-${k}" data-suffix="${suffix}">${n}${suffix}</b>
    <span class="kpi-l">${label}</span>
    <small>${sub}</small>
  </div>`;

/* ------------------------------------------------------------------ metro line */
function metro(no) {
  const P = CONFIG.PHASES;
  const t0 = today();
  const pos = campaignPosition(t0);
  const x = pos.before ? 0 : pos.after ? 1 : (pos.i + pos.f) / P.length;
  const stops = P.map((p, i) => `${p.color} ${(i / P.length) * 100}% ${((i + 1) / P.length) * 100}%`).join(',');
  const all = statTasks(); // anonymous totals for everyone, so the route reads the same for all
  const ideas = all.filter((t) => t.phase === CONFIG.IDEAS_PHASE.name);
  return `
  <div class="wrap">
    ${sectionHead(no, 'مسار الحملة', 'ست محطات من التجهيز إلى الإرث. القطار يقف حيث نحن اليوم، وكل محطة تعرض نسبة إنجاز مهامها.')}
    <div class="metro rv" style="--n:${P.length};--line:linear-gradient(to left,${stops});--x:${x}">
      <div class="metro-track"><i class="rail"></i><i class="ride"></i>
        <span class="train"><b>اليوم</b><small>${fmtDate(t0)}</small></span>
      </div>
      <ol class="stations" data-stagger>
        ${P.map((p) => {
          const ts = all.filter((t) => t.phase === p.name);
          const done = ts.filter(isDone).length;
          const late = ts.filter((t) => isLate(t)).length;
          const pct = ts.length ? Math.round((done / ts.length) * 100) : 0;
          const state = t0 > p.to ? 'past' : t0 >= p.from ? 'now' : 'next';
          return `<li class="station is-${state}" style="--c:${p.color}">
            <span class="node"></span>
            <div class="st-card shine">
              <small>${p.note}</small>
              <h3>${p.short}${state === 'now' ? '<em>الآن</em>' : ''}</h3>
              <div class="st-bar"><i style="width:${pct}%"></i></div>
              <p><b>${done}</b> من ${ts.length} منجزة${late ? `<span class="late-tag">${late} متأخرة</span>` : ''}</p>
            </div>
          </li>`;
        }).join('')}
      </ol>
    </div>
    ${ideas.length ? `<p class="ideas-note rv">${icon('bolt')}<span>إلى جانب المحطات: <b>${nTasks(ideas.length)}</b> في «أفكار مقترحة» تنتظر قرار الاعتماد.</span></p>` : ''}
  </div>`;
}

/* ------------------------------------------------------------------ team */
function team(no) {
  const sup = isSup();
  const desc = sup
    ? `${S.team.length} متخصصاً من آي فوكس، لكل منهم مهامه ومواعيده ونسبة إنجازه، تتحدّث مباشرة من جدول الفريق.`
    : `${S.team.length} متخصصاً من آي فوكس يعملون معاً على الحملة: محتوى، تصميم، إنتاج، ونشر.`;
  return `
  <div class="wrap">
    ${sectionHead(no, 'فريق التشغيل', desc, `<a class="btn ghost sm" href="#/team">${icon('users')}كل الفريق</a>`)}
    <div class="team-grid${sup ? '' : ' names'}" data-stagger>
      ${S.team.map((m) => memberCard(m, S.scope === 'full')).join('')}
    </div>
    ${S.scope === 'full' ? '' : lockedNote('تفاصيل الفريق ومهامه متاحة للمشرفين بعد تسجيل الدخول')}
  </div>`;
}

/**
 * One team member. Everyone sees name + title; only supervisors see the workload details.
 * (Also used by the team page.) `full` only decides whether the current task title may show.
 */
export function memberCard(m, full = S.scope === 'full') {
  const sup = m.role === 'supervisor' || /مشرف/.test(m.title);
  const me = S.scope === 'full' && S.me?.name === m.name;
  const name = `<h3>${esc(m.name)}${sup ? `<span class="sup" title="مشرف">${icon('shield')}</span>` : ''}${me ? '<em class="m-you">أنت</em>' : ''}</h3>`;
  if (!isSup()) {
    const tag = me ? 'a' : 'div';
    return `
  <${tag} class="member m-lite shine rv${me ? ' is-me' : ''}"${me ? ' href="#/me" title="مهامي"' : ''}>
    <div class="m-top">${personBadge(m.name, m.title, 'lg')}${me ? `<span class="m-go">${icon('arrow')}</span>` : ''}</div>
    ${name}
    <p class="m-title">${esc(m.title)}</p>
  </${tag}>`;
  }
  const ts = S.tasks.filter((t) => t.assignee === m.name);
  const done = ts.filter(isDone).length;
  const late = ts.filter((t) => isLate(t)).length;
  const now = ts.filter((t) => t.status === 'قيد التنفيذ');
  const next = ts.filter((t) => !isDone(t) && t.due).sort((a, b) => (a.due < b.due ? -1 : 1))[0];
  const pct = ts.length ? Math.round((done / ts.length) * 100) : 0;
  return `
  <a class="member shine rv${late ? ' has-late' : ''}${me ? ' is-me' : ''}" href="#/p/${encodeURIComponent(m.name)}">
    <div class="m-top">${personBadge(m.name, m.title, 'lg')}${sqRing(pct)}</div>
    ${name}
    <p class="m-title">${esc(m.title)}</p>
    ${statusStack(ts)}
    <dl class="m-stats">
      <div><dt>المهام</dt><dd>${ts.length}</dd></div>
      <div><dt>منجزة</dt><dd>${done}</dd></div>
      <div><dt>جارية</dt><dd>${now.length}</dd></div>
      <div class="${late ? 'bad' : ''}"><dt>متأخرة</dt><dd>${late}</dd></div>
    </dl>
    <p class="m-now">${full && now.length
      ? `<span class="dot"></span>يعمل الآن على: ${esc(now[0].title)}${now.length > 1 ? ` <em>+${now.length - 1}</em>` : ''}`
      : next ? `${icon('clock')}التسليم القادم: ${fmtDate(next.due)}${full ? ` · ${esc(next.title)}` : ''}` : `${icon('check')}لا مهام مفتوحة`}</p>
  </a>`;
}

/* ------------------------------------------------------------------ workload heatmap */
function heat(no, who) {
  const mine = who !== 'sup';
  // supervisors: the whole team; a member: only their own row (tasks they own or share)
  const rows = mine ? [S.team.find((m) => m.name === S.me?.name) || { name: S.me?.name || '' }] : S.team;
  const cell = (m, d) => S.tasks.filter((t) => t.due === d && (mine ? isOn(t, m.name) : t.assignee === m.name));
  const [a, b] = CONFIG.RANGE;
  const days = dateRange(a, b);
  const t0 = today();
  const cer = CONFIG.CEREMONY.slice(0, 10);
  const months = [];
  days.forEach((d) => {
    const m = parseISO(d).getMonth();
    const last = months[months.length - 1];
    if (last && last.m === m) last.n++; else months.push({ m, n: 1 });
  });
  const max = Math.max(1, ...rows.map((m) => Math.max(...days.map((d) => cell(m, d).length))));
  const phaseOf = (d) => CONFIG.PHASES.find((p) => d >= p.from && d <= p.to);
  return `
  <div class="wrap">
    ${mine
      ? sectionHead(no, 'خريطتك', 'مواعيد تسليمك على أيام الحملة: كل مربع يوم تسليم، ولونه يشتد بعدد مهامك فيه. خريطتك تظهر لك وحدك.', `<a class="btn ghost sm" href="#/me">${icon('target')}مهامي</a>`)
      : sectionHead(no, 'خريطة الحِمل', 'من يسلّم ماذا ومتى: كل مربع يوم تسليم، ولونه يشتد بعدد المهام. خطة موزّعة تمنع الاختناق قبل الحفل.')}
    <div class="heat-wrap rv${mine ? ' heat-mine' : ''}" tabindex="0" aria-label="جدول توزيع مواعيد التسليم على الفريق">
      <table class="heat">
        <thead>
          <tr class="hm-months"><th></th>${months.map((m) => `<th colspan="${m.n}">${MONTHS[m.m]}</th>`).join('')}</tr>
          <tr class="hm-phase"><th></th>${days.map((d) => { const p = phaseOf(d); return `<td style="--c:${p ? p.color : 'transparent'}"></td>`; }).join('')}</tr>
          <tr class="hm-days"><th></th>${days.map((d) => `<th class="${d === t0 ? 'today' : ''}${d === cer ? ' cer' : ''}">${parseISO(d).getDate()}</th>`).join('')}</tr>
        </thead>
        <tbody>
          ${rows.map((m) => `<tr><th><span>${esc(m.name)}</span></th>${days.map((d) => {
            const ts = cell(m, d);
            if (!ts.length) return `<td class="${d === t0 ? 'today' : ''}${d === cer ? ' cer' : ''}"></td>`;
            const late = ts.some((t) => isLate(t, t0));
            const allDone = ts.every(isDone);
            const tip = `${m.name} · ${fmtDate(d, true)}: ${nTasks(ts.length)}${late ? ' (متأخرة)' : allDone ? ' (منجزة)' : ''}`;
            return `<td class="on${late ? ' late' : allDone ? ' done' : ''}${d === t0 ? ' today' : ''}${d === cer ? ' cer' : ''}" style="--v:${(ts.length / max).toFixed(2)}" data-tip="${esc(tip)}"><i>${ts.length > 1 ? ts.length : ''}</i></td>`;
          }).join('')}</tr>`).join('')}
        </tbody>
      </table>
    </div>
    <p class="heat-info" aria-live="polite">مرّر على أي مربع لترى التفاصيل.</p>
    <div class="heat-legend rv"><span><i class="lg-1"></i>تسليم</span><span><i class="lg-3"></i>أكثر من تسليم</span><span><i class="lg-done"></i>منجزة</span><span><i class="lg-late"></i>متأخرة</span><span><i class="lg-today"></i>اليوم</span><span><i class="lg-cer"></i>الحفل</span></div>
  </div>`;
}

/* ------------------------------------------------------------------ this week + pulse */
function week(no, who, s) {
  if (who === 'public') {
    return `<div class="wrap">
      ${sectionHead(no, 'هذا الأسبوع', `${nTasks(s.due7)} مستحقة خلال الأيام السبعة القادمة، و${nTasks(s.prog)} قيد التنفيذ الآن.`)}
      <div class="week-public rv">
        <div class="big-stat shine"><b data-count="${s.due7}" data-key="due7">${s.due7}</b><span>تسليم خلال 7 أيام</span></div>
        <div class="big-stat shine"><b data-count="${s.critOpen}" data-key="crit">${s.critOpen}</b><span>مهمة حرجة مفتوحة</span></div>
        <div class="big-stat shine"><b>${S.lastActivity ? timeAgo(S.lastActivity) : '—'}</b><span>آخر تحديث من الفريق</span></div>
      </div>
      ${S.scope === 'full' ? '' : lockedNote('قائمة التسليمات ونبض الفريق متاحة لأعضاء الفريق')}
    </div>`;
  }
  const sup = who === 'sup';
  const t0 = today();
  const due = S.tasks
    .filter((t) => !isDone(t) && t.due && t.due <= addDays(t0, 7) && (sup || isOn(t, S.me?.name)))
    .sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : a.id < b.id ? -1 : 1));
  return `<div class="wrap">
    ${sup
      ? sectionHead(no, 'هذا الأسبوع', 'التسليمات المستحقة والمتأخرة، وبجانبها كل حركة يسجّلها الفريق.')
      : sectionHead(no, 'أسبوعك', 'ما عليك تسليمه في الأيام السبعة القادمة، ومساحة مفتوحة لأي فكرة تخطر لك.')}
    <div class="duo">
      ${duePanel(due, sup)}
      ${sup ? pulsePanel() : `<div class="panel shine rv sg-panel">
        <header><h3>${icon('bulb')}صندوق الاقتراحات</h3><a class="more-link" href="#/suggest">اقتراحاتي ${icon('arrow')}</a></header>
        <div class="sg-body">${suggestForm(true)}</div>
      </div>`}
    </div>
  </div>`;
}

function duePanel(due, sup) {
  const more = sup ? '#/tasks' : '#/me';
  return `<div class="panel shine rv">
    <header><h3>${icon('calendar')}${sup ? 'مستحق خلال 7 أيام' : 'مستحق عليك خلال 7 أيام'}</h3><span class="count">${due.length}</span></header>
    ${due.length ? `<ul class="due-list">${due.slice(0, 12).map((t) => {
      const d = parseISO(t.due);
      return `<li data-open="${esc(t.id)}" class="${isLate(t) ? 'late' : ''}" tabindex="0">
        <span class="d-date" style="--c:${phaseMeta(t.phase).color}"><b>${d.getDate()}</b><small>${MONTHS[d.getMonth()]}</small></span>
        <div><p>${esc(t.title)}</p><small>${sup ? `${esc(t.assignee)} · ` : ''}${relDue(t)}</small></div>
        ${statusPill(t.status)}
      </li>`;
    }).join('')}</ul>${due.length > 12 ? `<a class="more" href="${more}">+${due.length - 12} أخرى ${sup ? 'في لوحة المهام' : 'في مهامي'}</a>` : ''}`
      : empty(sup ? 'لا تسليمات مستحقة هذا الأسبوع' : 'لا تسليمات عليك هذا الأسبوع. أسبوع هادئ!')}
  </div>`;
}

/** supervisors only: the live activity feed */
function pulsePanel() {
  return `<div class="panel shine rv">
    <header><h3>${icon('history')}نبض الفريق</h3><span class="live-dot" title="مباشر"></span></header>
    ${S.activity.length ? `<ol class="feed">${S.activity.slice(0, 12).map((a) => `
      <li${a.id && S.tasks.some((t) => t.id === a.id) ? ` data-open="${esc(a.id)}" tabindex="0"` : ''}>
        ${faceHTML(a.by, 'xs') || roleBadge(S.team.find((m) => m.name === a.by)?.title || (a.by === 'من الشيت' ? 'sheet' : ''), 'xs')}
        <div><p><b>${esc(a.by)}</b> ${esc(describeActivity(a))}</p><small>${timeAgo(a.at)}</small></div>
      </li>`).join('')}</ol>` : empty('لا حركة بعد. أول تحديث من الفريق سيظهر هنا', 'history')}
  </div>`;
}

/* ------------------------------------------------------------------ approvals */
function approvals(no, full) {
  const A = S.approvals;
  const t0 = today();
  const ok = A.filter((a) => a.status === 'تم الاعتماد').length;
  const bad = A.filter((a) => /مرفوض/.test(a.status)).length;
  const wait = A.length - ok - bad;
  const overdue = A.filter((a) => a.status !== 'تم الاعتماد' && a.before && a.before < t0).length;
  const pending = full ? A.filter((a) => a.status !== 'تم الاعتماد').sort((a, b) => (a.before < b.before ? -1 : 1)) : [];
  return `<div class="wrap">
    ${sectionHead(no, 'الاعتمادات', 'قرارات خارج الفريق توقف العمل إن تأخرت. نتابعها هنا بنفس دقة المهام.', full ? `<a class="btn ghost sm" href="#/approvals">${icon('flag')}كل الاعتمادات</a>` : '')}
    <div class="appr rv">
      <div class="appr-bar">
        <i class="a-ok" style="flex:${ok || 0.0001}"></i><i class="a-wait" style="flex:${wait || 0.0001}"></i><i class="a-bad" style="flex:${bad || 0.0001}"></i>
      </div>
      <div class="appr-stats">
        <div><b data-count="${ok}" data-key="a-ok">${ok}</b><span>تم اعتمادها</span></div>
        <div><b data-count="${wait}" data-key="a-wait">${wait}</b><span>معلّقة</span></div>
        <div><b data-count="${bad}" data-key="a-bad">${bad}</b><span>تحتاج تعديلاً</span></div>
        <div class="${overdue ? 'bad' : ''}"><b data-count="${overdue}" data-key="a-over">${overdue}</b><span>تجاوزت موعدها</span></div>
      </div>
    </div>
    ${full ? `<ul class="appr-list" data-stagger>${pending.slice(0, 6).map((a) => `
      <li class="shine rv${a.before && a.before < t0 ? ' late' : ''}">
        <span class="ap-date"><b>${a.before ? parseISO(a.before).getDate() : '—'}</b><small>${a.before ? MONTHS[parseISO(a.before).getMonth()] : ''}</small></span>
        <div><p>${esc(a.item)}</p><small>يوقف: ${esc(a.blocks || '—')} · المسؤول: ${esc(a.owner || '—')}</small></div>
        <span class="pill ap">${esc(a.status)}</span>
      </li>`).join('')}</ul>` : ''}
  </div>`;
}
