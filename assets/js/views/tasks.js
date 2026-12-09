import { S, saveView, isSup, canEdit, canAdd, isOn } from '../state.js';
import { esc, STATUS, statusKey, phaseMeta, isLate, isDone, fmtDate, relDue, isCritical, stats, nTasks, debounce } from '../util.js';
import { icon } from '../icons.js';
import { taskCard, statusPill, roleBadge, memberTitle, empty, sqRing } from './common.js';
import { saveTask } from '../actions.js';
import { toast } from '../ui.js';

const VIEWS = [
  { k: 'board', label: 'حسب الحالة', ico: 'board' },
  { k: 'people', label: 'حسب الموظف', ico: 'people' },
  { k: 'table', label: 'جدول', ico: 'list' },
];

export function filtered() {
  const u = S.ui;
  const q = u.q.trim();
  return S.tasks.filter((t) =>
    (!u.phase || t.phase === u.phase) &&
    (!u.person || isOn(t, u.person)) &&
    (!u.status || t.status === u.status) &&
    (!u.priority || t.priority === u.priority) &&
    (!u.late || isLate(t)) &&
    (!u.mine || isOn(t, S.me?.name)) &&
    (!q || `${t.id} ${t.title} ${t.notes} ${t.needs} ${t.assignee}`.includes(q)));
}

const SORTS = {
  due: (a, b) => (a.due || '9') < (b.due || '9') ? -1 : (a.due || '9') > (b.due || '9') ? 1 : a.id.localeCompare(b.id, 'en', { numeric: true }),
  id: (a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }),
  title: (a, b) => a.title.localeCompare(b.title, 'ar'),
  assignee: (a, b) => a.assignee.localeCompare(b.assignee, 'ar'),
  phase: (a, b) => a.phase.localeCompare(b.phase, 'ar'),
  priority: (a, b) => String(a.priority).localeCompare(String(b.priority)),
  status: (a, b) => STATUS.findIndex((s) => s.name === a.status) - STATUS.findIndex((s) => s.name === b.status),
  publish: (a, b) => (a.publish || '9') < (b.publish || '9') ? -1 : 1,
};
const sorted = (list) => [...list].sort((a, b) => SORTS[S.ui.sort](a, b) * S.ui.dir);

export const tasks = {
  title: 'لوحة المهام',
  private: true,
  render() {
    const u = S.ui;
    const sel = (name, label, list, cur) => `<label class="sel"><span class="sr">${label}</span><select data-f="${name}"><option value="">${label}</option>${list.map((v) => `<option${v === cur ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select></label>`;
    return `
    <section class="page-head">
      <div class="wrap ph-in">
        <div>
          <span class="eyebrow"><b>${icon('board')}</b>لوحة المهام</span>
          <h1>كل مهام الحملة</h1>
          <p id="ph-sum">${summary()}</p>
        </div>
        ${canAdd() ? `<button class="btn primary shine" data-new>${icon('plus')}مهمة جديدة</button>` : ''}
      </div>
    </section>
    <div class="wrap">
      <div class="toolbar">
        <label class="search">${icon('search')}<input type="search" data-f="q" placeholder="ابحث برقم أو عنوان أو ملاحظة" value="${esc(u.q)}"></label>
        ${sel('phase', 'كل المراحل', S.lists.phase?.length ? S.lists.phase : [...new Set(S.tasks.map((t) => t.phase))], u.phase)}
        ${sel('person', 'كل الفريق', S.team.map((m) => m.name), u.person)}
        ${sel('status', 'كل الحالات', STATUS.map((x) => x.name), u.status)}
        ${sel('priority', 'كل الأولويات', S.lists.priority?.length ? S.lists.priority : ['1 - حرجة', '2 - مهمة', '3 - مقترحة'], u.priority)}
        <label class="tog"><input type="checkbox" data-f="mine"${u.mine ? ' checked' : ''}><span>مهامي</span></label>
        <label class="tog bad"><input type="checkbox" data-f="late"${u.late ? ' checked' : ''}><span>المتأخرة</span></label>
        <div class="views" role="tablist">${VIEWS.map((v) => `<button role="tab" aria-selected="${u.view === v.k}" data-view="${v.k}" title="${v.label}">${icon(v.ico)}<span>${v.label}</span></button>`).join('')}</div>
      </div>
      <div id="results">${results()}</div>
    </div>`;
  },
  mount(root) {
    const onFilter = (el) => {
      const k = el.dataset.f;
      S.ui[k] = el.type === 'checkbox' ? el.checked : el.value;
      redrawResults(root);
    };
    const typed = debounce((el) => onFilter(el), 140);
    root.querySelectorAll('[data-f]').forEach((el) => el.addEventListener(el.type === 'search' ? 'input' : 'change', () => (el.type === 'search' ? typed(el) : onFilter(el))));
    root.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => {
      saveView(b.dataset.view);
      root.querySelectorAll('[data-view]').forEach((x) => x.setAttribute('aria-selected', x === b));
      redrawResults(root);
    }));
    root.addEventListener('click', (e) => {
      const th = e.target.closest('th[data-sort]');
      if (th) {
        const k = th.dataset.sort;
        S.ui.dir = S.ui.sort === k ? -S.ui.dir : 1;
        S.ui.sort = k;
        redrawResults(root);
      }
    });
    root.addEventListener('change', (e) => {
      const s = e.target.closest('select[data-inline]');
      if (s) saveTask(s.dataset.inline, { status: s.value });
    });
    wireDnD(root);
  },
  /** polls only redraw the results, so typing in the search box is never interrupted */
  soft(root) {
    const sum = root.querySelector('#ph-sum');
    if (sum) sum.innerHTML = summary();
    redrawResults(root);
  },
};

function summary() {
  const s = stats(S.tasks);
  return `${nTasks(s.total)} · ${s.done} منجزة · ${s.prog} قيد التنفيذ · ${s.rev} في المراجعة${s.late ? ` · <b class="bad">${s.late} متأخرة</b>` : ''}`;
}

function redrawResults(root) {
  const box = root.querySelector('#results');
  root.classList.add('soft');
  if (box) box.innerHTML = results();
}

function results() {
  const list = sorted(filtered());
  const v = S.ui.view;
  if (!S.tasks.length) return empty('لا مهام بعد', 'sheet');
  if (v === 'table') return table(list);
  if (v === 'people') return people(list);
  return board(list);
}

function board(list) {
  return `<div class="board" data-stagger>${STATUS.map((s) => {
    const col = list.filter((t) => t.status === s.name);
    return `<section class="col st-${s.k}" data-drop-status="${esc(s.name)}">
      <header><i></i><h3>${s.name}</h3><span class="count">${col.length}</span></header>
      <div class="col-body">${col.map((t) => taskCard(t)).join('') || `<p class="col-empty">${list.length ? 'لا مهام هنا' : 'لا نتائج للفلاتر الحالية'}</p>`}</div>
    </section>`;
  }).join('')}</div>`;
}

function people(list) {
  const sup = isSup();
  return `<p class="view-hint">${icon(sup ? 'grip' : 'eye')}${sup ? 'اسحب أي بطاقة إلى عمود موظف آخر لإعادة الإسناد. التوزيع يتغيّر للجميع فوراً.' : 'توزيع المهام على الفريق. إعادة الإسناد للمشرفين.'}</p>
  <div class="board people-board">${S.team.map((m) => {
    const col = list.filter((t) => t.assignee === m.name);
    const all = S.tasks.filter((t) => t.assignee === m.name);
    const pct = all.length ? Math.round((all.filter(isDone).length / all.length) * 100) : 0;
    return `<section class="col" data-drop-person="${esc(m.name)}">
      <header>${roleBadge(m.title, 'xs')}<h3>${esc(m.name)}<small>${esc(m.title)}</small></h3>${sqRing(pct, 'sm')}</header>
      <div class="col-body">${col.map((t) => taskCard(t, { showWho: false, drag: sup })).join('') || '<p class="col-empty">—</p>'}</div>
    </section>`;
  }).join('')}</div>`;
}

function table(list) {
  const th = (k, label) => `<th data-sort="${k}" class="${S.ui.sort === k ? (S.ui.dir > 0 ? 'asc' : 'desc') : ''}">${label}</th>`;
  return `<div class="table-wrap"><table class="ttable">
    <thead><tr>${th('id', 'الرقم')}${th('title', 'المهمة')}${th('assignee', 'المسؤول')}${th('phase', 'المرحلة')}${th('priority', 'الأولوية')}${th('due', 'التسليم')}${th('publish', 'النشر')}${th('status', 'الحالة')}</tr></thead>
    <tbody>${list.map((t) => {
      const p = phaseMeta(t.phase);
      return `<tr class="${isLate(t) ? 'late' : ''}${isDone(t) ? ' done' : ''}" data-open="${esc(t.id)}" tabindex="0">
        <td><span class="tid" style="--c:${p.color}">${esc(t.id)}</span></td>
        <td class="t-title">${esc(t.title)}${t.notes ? `<small>${esc(t.notes.slice(0, 80))}</small>` : ''}</td>
        <td><span class="who">${roleBadge(t.role || memberTitle(t.assignee), 'xs')}${esc(t.assignee)}</span></td>
        <td><span class="phase-chip" style="--c:${p.color}">${esc(p.short)}</span></td>
        <td>${isCritical(t) ? '<span class="prio">حرجة</span>' : esc(String(t.priority).replace(/^\d\s*-\s*/, ''))}</td>
        <td class="nowrap">${fmtDate(t.due)}<small class="${isLate(t) ? 'bad' : ''}">${relDue(t)}</small></td>
        <td class="nowrap">${fmtDate(t.publish)}</td>
        <td>${canEdit(t) ? `<select class="inline st-${statusKey(t.status)}" data-inline="${esc(t.id)}" aria-label="الحالة">${STATUS.map((s) => `<option${s.name === t.status ? ' selected' : ''}>${s.name}</option>`).join('')}</select>` : statusPill(t.status)}</td>
      </tr>`;
    }).join('') || `<tr><td colspan="8">${empty('لا نتائج للفلاتر الحالية', 'search')}</td></tr>`}</tbody>
  </table></div>`;
}

/* drag & drop: status columns for everyone (own tasks), person columns for supervisors */
function wireDnD(root) {
  let dragId = null;
  root.addEventListener('dragstart', (e) => {
    const card = e.target.closest('.tcard[draggable=true]');
    if (!card) return;
    dragId = card.dataset.open;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', dragId);
    requestAnimationFrame(() => card.classList.add('dragging'));
  });
  root.addEventListener('dragend', (e) => { e.target.closest?.('.tcard')?.classList.remove('dragging'); root.querySelectorAll('.drop-on').forEach((c) => c.classList.remove('drop-on')); dragId = null; });
  root.addEventListener('dragover', (e) => {
    const col = e.target.closest('[data-drop-status],[data-drop-person]');
    if (!col || !dragId) return;
    if (col.dataset.dropPerson && !isSup()) return;
    e.preventDefault();
    root.querySelectorAll('.drop-on').forEach((c) => c !== col && c.classList.remove('drop-on'));
    col.classList.add('drop-on');
  });
  root.addEventListener('drop', (e) => {
    const col = e.target.closest('[data-drop-status],[data-drop-person]');
    if (!col || !dragId) return;
    e.preventDefault();
    col.classList.remove('drop-on');
    const t = S.tasks.find((x) => x.id === dragId);
    if (!t || !canEdit(t)) { toast('تعدّل مهامك فقط', 'err'); return; }
    if (col.dataset.dropStatus) saveTask(t.id, { status: col.dataset.dropStatus });
    else if (col.dataset.dropPerson && isSup()) saveTask(t.id, { assignee: col.dataset.dropPerson });
  });
}
