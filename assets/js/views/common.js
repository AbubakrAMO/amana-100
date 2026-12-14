import { esc, phaseMeta, statusKey, isLate, relDue, isCritical, roleIcon, roleColor, fmtDate, STATUS, isRepeat, repeatsOn, dayState, repeatLabel } from '../util.js';
import { icon } from '../icons.js';
import { faceHTML } from '../faces.js';
import { S, canEdit, withList, unread } from '../state.js';

export const sqRing = (pct, size = 'md') => `
  <span class="sq-ring ${size}" style="--p:${pct}" role="img" aria-label="${pct}٪">
    <svg viewBox="0 0 48 48"><rect class="bg" x="3" y="3" width="42" height="42"/><rect class="fg" x="3" y="3" width="42" height="42" pathLength="100"/></svg>
    <b>${pct}<small>٪</small></b>
  </span>`;

export const statusPill = (s) => `<span class="pill st-${statusKey(s)}"><i></i>${esc(s)}</span>`;
export const phaseChip = (name) => { const p = phaseMeta(name); return `<span class="phase-chip" style="--c:${p.color}">${esc(p.short)}</span>`; };

/** a person: their photo or symbol if they set one, otherwise the role icon */
export const personBadge = (name, title = '', cls = '') => faceHTML(name, cls) || roleBadge(title || memberTitle(name), cls);
export const roleBadge = (title, cls = '') => `<span class="role-ico ${cls}" style="--c:${roleColor(title)}">${icon(roleIcon(title))}</span>`;

export function memberTitle(name) {
  return S.team.find((m) => m.name === name)?.title || S.tasks.find((t) => t.assignee === name)?.role || '';
}

export function sectionHead(no, title, desc = '', extra = '') {
  return `<header class="sec-head rv">
    <div><span class="eyebrow"><b>${no}</b>${esc(title)}</span>${desc ? `<p>${desc}</p>` : ''}</div>${extra}
  </header>`;
}

export function taskCard(t, { showWho = true, drag = true } = {}) {
  const p = phaseMeta(t.phase);
  const late = isLate(t);
  const can = canEdit(t);
  const rep = isRepeat(t);
  const ds = rep && repeatsOn(t) ? dayState(t) || 'due' : rep ? 'off' : '';
  const co = withList(t);
  const th = S.threads?.[t.id];
  const meta = [
    t.supNote ? `<span class="tm-note" title="ملاحظة من المشرف">${icon('pin')}</span>` : '',
    th?.n ? `<span class="tm-chat${unread(t.id) ? ' new' : ''}" title="${th.n} رسالة${unread(t.id) ? ' · جديدة' : ''}">${icon('chat')}${th.n}</span>` : '',
  ].join('');
  return `<article class="tcard shine${late ? ' is-late' : ''}${t.status === 'منجزة' ? ' is-done' : ''}${rep ? ` is-rep day-${ds}` : ''}" data-open="${esc(t.id)}" ${drag && can ? 'draggable="true"' : ''} style="--c:${p.color}" tabindex="0">
    <header>
      <span class="tid">${esc(t.id)}</span><span class="tphase">${esc(p.short)}</span>
      ${isCritical(t) ? '<span class="prio" title="أولوية حرجة">حرجة</span>' : ''}
      ${rep ? `<span class="rep-mini" title="متكررة: ${esc(repeatLabel(t.repeat))}">${icon('repeat')}</span>` : ''}
      ${can && (!rep || ds === 'due' || ds === 'done') ? `<button class="adv${ds === 'done' ? ' on' : ''}" data-advance="${esc(t.id)}" title="${rep ? (ds === 'done' ? 'أُنجزت اليوم · اضغط للتراجع' : 'أنجزتها اليوم') : 'الخطوة التالية'}" aria-label="${rep ? 'أنجزتها اليوم' : 'نقل للحالة التالية'}">${icon('check')}</button>` : ''}
    </header>
    <h4>${esc(t.title)}</h4>
    <footer>
      ${showWho && !t.assignee ? `<span class="who open">${icon('hand')}بانتظار التوزيع</span>` : ''}${showWho && t.assignee ? `<span class="who">${personBadge(t.assignee, t.role, 'xs')}${esc(t.assignee)}${co.length ? `<b class="co" title="مشاركون: ${esc(co.join('، '))}">+${co.length}</b>` : ''}</span>` : ''}${showWho ? '' : `${statusPill(t.status)}${co.length ? `<b class="co" title="مشاركون: ${esc(co.join('، '))}">+${co.length}</b>` : ''}`}
      ${meta ? `<span class="tmeta">${meta}</span>` : ''}
      ${rep ? `<span class="due rep" title="${esc(repeatLabel(t.repeat))}">${icon('repeat')}${relDue(t)}</span>`
        : `<span class="due${late ? ' late' : ''}" title="موعد التسليم ${fmtDate(t.due)}">${icon('clock')}${relDue(t)}</span>`}
    </footer>
  </article>`;
}

export function empty(text, ico = 'check') {
  return `<div class="empty">${icon(ico)}<p>${text}</p></div>`;
}

export function statusStack(tasks) {
  const c = { todo: 0, prog: 0, rev: 0, done: 0 };
  tasks.forEach((t) => c[statusKey(t.status)]++);
  const total = tasks.length || 1;
  return `<div class="stack" role="img" aria-label="${STATUS.map((s) => `${s.name}: ${c[s.k]}`).join('، ')}">${STATUS.map((s) => c[s.k] ? `<i class="s-${s.k}" style="width:${(c[s.k] / total) * 100}%"></i>` : '').join('')}</div>`;
}

export const lockedNote = (text = 'التفاصيل الكاملة للفريق بعد تسجيل الدخول') =>
  `<a class="locked-note shine" href="#/login">${icon('lock')}<span>${text}</span><b>تسجيل الدخول ${icon('arrow')}</b></a>`;
