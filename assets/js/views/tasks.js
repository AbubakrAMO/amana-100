import { S, saveView, isSup, canEdit, canAdd, isOn, projectOf, store, isArchivedProject } from '../state.js';
import { esc, STATUS, statusKey, phaseMeta, isLate, isDone, fmtDate, relDue, isCritical, stats, nTasks, debounce } from '../util.js';
import { icon } from '../icons.js';
import { taskCard, statusPill, roleBadge, personBadge, memberTitle, empty, sqRing } from './common.js';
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
    (!u.project || (u.project === '-' ? !t.project : t.project === u.project)) &&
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
const cmp = (a, b) => SORTS[S.ui.sort](a, b) * S.ui.dir;
const sorted = (list) => [...list].sort(cmp);
if (!('project' in S.ui)) S.ui.project = '';

/* ------------------------------------------------------------------ projects & subtasks
   shared with projects.js and editor.js */
const FOLD_KEY = 'a100.fold';
/** ids of parent tasks whose subtasks are collapsed (remembered per browser) */
export const folded = () => new Set(store.read(FOLD_KEY, []));
export function toggleFold(id, shut) {
  const s = folded();
  const on = shut ?? !s.has(id);
  if (on) s.add(id); else s.delete(id);
  store.write(FOLD_KEY, [...s].slice(-400));
  return on;
}
export function setFold(ids, shut) {
  const s = folded();
  ids.forEach((id) => (shut ? s.add(id) : s.delete(id)));
  store.write(FOLD_KEY, [...s].slice(-400));
}

/** small coloured project tag; a link to the project page unless link=false */
export function projChip(id, { link = true } = {}) {
  const p = projectOf(id);
  if (!p) return '';
  const tag = link ? 'a' : 'span';
  return `<${tag} class="proj-chip"${link ? ` href="#/project/${encodeURIComponent(p.id)}"` : ''} style="--pc:${esc(p.color || '#b9b2f0')}" title="المشروع: ${esc(p.name)}">${icon('folder')}<span>${esc(p.name)}</span></${tag}>`;
}

/** direct subtasks of a task: the server's t.subs, refreshed from S.tasks when we hold the full task */
export function subsOf(t) {
  const byId = new Map(S.tasks.map((x) => [x.id, x]));
  const list = Array.isArray(t.subs) ? [...t.subs] : [];
  const have = new Set(list.map((x) => x.id));
  S.tasks.forEach((x) => { if (x.parent === t.id && !have.has(x.id)) list.push(x); });
  return list
    .filter((x) => { const live = byId.get(x.id); return !live || live.parent === t.id; })
    .map((x) => { const o = byId.get(x.id) || x; return { id: o.id, title: o.title, assignee: o.assignee, status: o.status, due: o.due || '', live: byId.has(x.id) }; });
}
/** «2/5» badge with the subtasks done / total */
export function subBadge(t) {
  const s = subsOf(t);
  if (!s.length) return '';
  const d = s.filter((x) => x.status === 'منجزة').length;
  return `<span class="sub-badge${d === s.length ? ' all' : ''}" title="المهام الفرعية: ${d} من ${s.length} منجزة">${icon('tree')}${d}/${s.length}</span>`;
}
/** level of a task in its tree (1 = top level; the server allows 3) */
export function depthOf(t) {
  let d = 1;
  let cur = t;
  const seen = new Set();
  while (cur?.parent && !seen.has(cur.id)) {
    seen.add(cur.id);
    d++;
    const pid = cur.parent;
    cur = S.tasks.find((x) => x.id === pid);
  }
  return d;
}
/** every task under id (children, grandchildren…) among the tasks we hold */
export function descendants(id) {
  const out = new Set();
  const walk = (pid) => S.tasks.forEach((x) => { if (x.parent === pid && !out.has(x.id) && x.id !== id) { out.add(x.id); walk(x.id); } });
  walk(id);
  return out;
}
/** flatten a list into tree order: [{ t, d (depth), n (children), open }]; tasks whose parent is not in the list are roots */
export function treeRows(list, order = cmp, fold = folded()) {
  const ids = new Set(list.map((t) => t.id));
  const kids = new Map();
  const roots = [];
  for (const t of list) {
    if (t.parent && t.parent !== t.id && ids.has(t.parent)) { if (!kids.has(t.parent)) kids.set(t.parent, []); kids.get(t.parent).push(t); }
    else roots.push(t);
  }
  const out = [];
  const seen = new Set();
  const walk = (t, d) => {
    if (seen.has(t.id)) return;
    seen.add(t.id);
    const ch = (kids.get(t.id) || []).sort(order);
    const open = !fold.has(t.id);
    out.push({ t, d, n: ch.length, open });
    if (open) ch.forEach((c) => walk(c, d + 1));
  };
  [...roots].sort(order).forEach((t) => walk(t, 0));
  return out;
}
export const foldBtn = (id, open, n) => `<button type="button" class="fold${open ? '' : ' shut'}" data-fold="${esc(id)}" aria-expanded="${open}" title="${open ? 'طيّ' : 'إظهار'} المهام الفرعية (${n})" aria-label="${open ? 'طيّ' : 'إظهار'} المهام الفرعية">▾</button>`;

/** the shared task card plus the project tag, parent and subtask count */
function card(t, o) {
  const parent = t.parent ? (S.tasks.find((x) => x.id === t.parent)?.title || t.parentTitle || t.parent) : '';
  const extra = [
    t.project ? projChip(t.project) : '',
    subBadge(t),
    parent ? `<span class="tc-parent" title="ضمن: ${esc(parent)}">${icon('corner')}<span>${esc(parent)}</span></span>` : '',
  ].join('');
  const html = taskCard(t, o);
  return extra ? html.replace('</h4>', `</h4><div class="tc-extra">${extra}</div>`) : html;
}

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
        <div class="ph-acts">${S.scope === 'full' ? `<button class="btn ghost" data-excel title="تصدير واستيراد وقالب فارغ">${icon('sheet')}Excel</button>` : ''}
        ${canAdd() ? `<button class="btn primary shine" data-new>${icon('plus')}مهمة جديدة</button>` : ''}</div>
      </div>
    </section>
    <div class="wrap">
      <div class="toolbar">
        <label class="search">${icon('search')}<input type="search" data-f="q" placeholder="ابحث برقم أو عنوان أو ملاحظة" value="${esc(u.q)}"></label>
        ${sel('phase', 'كل المراحل', S.lists.phase?.length ? S.lists.phase : [...new Set(S.tasks.map((t) => t.phase))], u.phase)}
        ${sel('person', 'كل الفريق', S.team.map((m) => m.name), u.person)}
        ${sel('status', 'كل الحالات', STATUS.map((x) => x.name), u.status)}
        ${projSel(u.project)}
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
      const fb = e.target.closest('[data-fold]');
      if (fb) { toggleFold(fb.dataset.fold); redrawResults(root); return; }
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

function projSel(cur) {
  if (!S.projects.length && !S.tasks.some((t) => t.project)) return '';
  return `<label class="sel"><span class="sr">كل المشاريع</span><select data-f="project"><option value="">كل المشاريع</option>
    <option value="-"${cur === '-' ? ' selected' : ''}>بدون مشروع</option>
    ${S.projects.filter((p) => !isArchivedProject(p) || p.id === cur).map((p) => `<option value="${esc(p.id)}"${p.id === cur ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>`;
}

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
      <div class="col-body">${col.map((t) => card(t)).join('') || `<p class="col-empty">${list.length ? 'لا مهام هنا' : 'لا نتائج للفلاتر الحالية'}</p>`}</div>
    </section>`;
  }).join('')}</div>`;
}

function people(list) {
  const sup = isSup();
  return `<p class="view-hint">${icon(sup ? 'grip' : 'eye')}${sup ? 'اسحب أي بطاقة إلى عمود موظف آخر لإعادة الإسناد. التوزيع يتغيّر للجميع فوراً.' : 'توزيع المهام على الفريق. إعادة الإسناد للمشرفين.'}</p>
  <div class="board people-board">${list.some((t) => !t.assignee) ? `<section class="col open-col">
      <header>${icon('hand')}<h3>بانتظار التوزيع<small>${sup ? 'اسحبها إلى موظف أو وزّعها من «التوزيع»' : 'يختار لها المشرف مسؤولاً'}</small></h3>${sup ? `<a class="btn ghost sm" href="#/assign">التوزيع</a>` : ''}</header>
      <div class="col-body">${list.filter((t) => !t.assignee).map((t) => card(t, { showWho: false, drag: sup })).join('')}</div>
    </section>` : ''}${S.team.map((m) => {
    const col = list.filter((t) => t.assignee === m.name);
    const all = S.tasks.filter((t) => t.assignee === m.name);
    const pct = all.length ? Math.round((all.filter(isDone).length / all.length) * 100) : 0;
    return `<section class="col" data-drop-person="${esc(m.name)}">
      <header>${personBadge(m.name, m.title, 'xs')}<h3>${esc(m.name)}<small>${esc(m.title)}</small></h3>${sqRing(pct, 'sm')}</header>
      <div class="col-body">${col.map((t) => card(t, { showWho: false, drag: sup })).join('') || '<p class="col-empty">—</p>'}</div>
    </section>`;
  }).join('')}</div>`;
}

function table(list) {
  const th = (k, label) => `<th data-sort="${k}" class="${S.ui.sort === k ? (S.ui.dir > 0 ? 'asc' : 'desc') : ''}">${label}</th>`;
  return `<div class="table-wrap"><table class="ttable">
    <thead><tr>${th('id', 'الرقم')}${th('title', 'المهمة')}${th('assignee', 'المسؤول')}${th('phase', 'المرحلة')}${th('priority', 'الأولوية')}${th('due', 'التسليم')}${th('publish', 'النشر')}${th('status', 'الحالة')}</tr></thead>
    <tbody>${treeRows(list).map(({ t, d, n, open }) => {
      const p = phaseMeta(t.phase);
      const extra = `${t.project ? projChip(t.project) : ''}${subBadge(t)}`;
      return `<tr class="${isLate(t) ? 'late' : ''}${isDone(t) ? ' done' : ''}${d ? ' sub' : ''}" data-open="${esc(t.id)}" tabindex="0" style="--d:${d}">
        <td><span class="tid" style="--c:${p.color}">${esc(t.id)}</span></td>
        <td class="t-title"><div class="tt-in">${n ? foldBtn(t.id, open, n) : d ? `<span class="fold-sp">${icon('corner')}</span>` : ''}<div>${esc(t.title)}${extra ? `<span class="tc-extra">${extra}</span>` : ''}${t.notes ? `<small>${esc(t.notes.slice(0, 80))}</small>` : ''}</div></div></td>
        <td>${t.assignee ? `<span class="who">${personBadge(t.assignee, t.role, 'xs')}${esc(t.assignee)}</span>` : `<span class="who open">${icon('hand')}بانتظار التوزيع</span>`}</td>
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
