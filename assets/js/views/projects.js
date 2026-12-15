import { S, isSup, canEdit, canAdd, statTasks, projectOf, hooks, isArchivedProject, liveProjects } from '../state.js';
import { esc, fmtDate, stats, nTasks, isLate, isDone } from '../util.js';
import { icon } from '../icons.js';
import { modal, confirmBox, toast } from '../ui.js';
import { act, archiveItem } from '../actions.js';
import { statusPill, roleBadge, personBadge, memberTitle, empty, sqRing, statusStack } from './common.js';
import { newTask } from './editor.js';
import { projChip, treeRows, foldBtn, toggleFold, setFold, subsOf, depthOf } from './tasks.js';

const PSTATUS = ['نشط', 'مكتمل', 'مؤرشف', 'ملغي'];
const COLORS = ['#2ee6d6', '#7fb2ff', '#ff8f6b', '#ffd166', '#d79cff', '#b9b2f0', '#0aabc5', '#303085', '#34d399', '#ff7a6b'];
const PKEY = { 'نشط': 'prog', 'مكتمل': 'done', 'مؤرشف': 'todo', 'ملغي': 'cancel' };
let fStatus = ''; // '' = every status

const pColor = (p) => esc(p?.color || '#b9b2f0');
const pStatus = (s) => `<span class="pill st-${PKEY[s] || 'todo'}"><i></i>${esc(s || 'نشط')}</span>`;
const byDue = (a, b) => (a.due || '9') < (b.due || '9') ? -1 : (a.due || '9') > (b.due || '9') ? 1 : a.id.localeCompare(b.id, 'en', { numeric: true });

/** tasks of a project: an archived project shows the tasks archived with it */
const poolFor = (id, base) => (isArchivedProject(projectOf(id)) ? [...base, ...(S.archived || [])] : base);
/** totals for a project from every task (anonymous for members), plus the due-date span */
function figures(id) {
  const all = poolFor(id, statTasks()).filter((t) => (id === '' ? !t.project : t.project === id));
  const s = stats(all);
  const dues = all.map((t) => t.due).filter(Boolean).sort();
  return { all, s, from: dues[0] || '', to: dues[dues.length - 1] || '' };
}
const span = (f) => (f.from ? `${icon('calendar')}${fmtDate(f.from)}${f.to !== f.from ? ` ← ${fmtDate(f.to)}` : ''}` : `${icon('calendar')}بلا مواعيد`);
const counts = (s) => `<b>${s.done}</b>/${s.total} منجزة${s.prog ? ` · ${s.prog} قيد التنفيذ` : ''}${s.rev ? ` · ${s.rev} مراجعة` : ''}${s.late ? ` · <em class="bad">${s.late} متأخرة</em>` : ''}`;
const owner = (p) => (p.owner ? `<span class="who">${personBadge(p.owner, '', 'xs')}${esc(p.owner)}</span>` : '<span class="muted">بلا مسؤول</span>');

/* ------------------------------------------------------------------ add / edit / delete (supervisors) */
async function editProject(p = null) {
  const cur = p || { name: '', descr: '', color: COLORS[S.projects.length % COLORS.length], owner: S.me?.name || '', status: 'نشط' };
  const color = COLORS.includes(cur.color) ? cur.color : (cur.color || COLORS[0]);
  const sw = [...new Set([color, ...COLORS])];
  const res = await modal({
    title: p ? `تعديل المشروع ${p.id}` : 'مشروع جديد',
    body: `<label class="field"><span>اسم المشروع</span><input name="name" maxlength="120" required value="${esc(cur.name)}" placeholder="مثال: فيلم الحفل الختامي"></label>
      <label class="field"><span>الوصف</span><textarea name="descr" rows="3" maxlength="2000" placeholder="الهدف والمخرجات باختصار">${esc(cur.descr || '')}</textarea></label>
      <fieldset class="field swatches"><span>اللون</span><div>${sw.map((c) => `<label class="sw" style="--pc:${esc(c)}"><input type="radio" name="color" value="${esc(c)}"${c === color ? ' checked' : ''}><i aria-hidden="true"></i><span class="sr">${esc(c)}</span></label>`).join('')}</div></fieldset>
      <div class="ed-grid">
        <label class="field"><span>المسؤول</span><select name="owner"><option value="">بدون</option>${S.team.filter((m) => m.role !== 'client').map((m) => `<option${m.name === cur.owner ? ' selected' : ''}>${esc(m.name)}</option>`).join('')}</select></label>
        <label class="field"><span>الحالة</span><select name="status">${PSTATUS.map((s) => `<option${s === cur.status ? ' selected' : ''}>${s}</option>`).join('')}</select></label>
      </div>`,
    actions: [
      { label: p ? 'حفظ' : 'إنشاء المشروع', primary: true, validate: (f) => (f.name.value.trim() ? '' : 'اكتب اسم المشروع'),
        value: (f) => ({ name: f.name.value.trim(), descr: f.descr.value.trim(), color: f.querySelector('input[name=color]:checked')?.value || '', owner: f.owner.value, status: f.status.value }) },
      { label: 'إلغاء', value: null },
    ],
  });
  if (!res) return null;
  const r = await act('saveProject', { project: { ...(p ? { id: p.id } : {}), ...res } });
  if (!r?.project) return null;
  const i = S.projects.findIndex((x) => x.id === r.project.id);
  if (i >= 0) S.projects[i] = r.project; else S.projects.push(r.project);
  toast(p ? 'حُفظ المشروع' : `أُنشئ المشروع ${r.project.name}`);
  hooks.rerender({ soft: true });
  return r.project;
}
async function deleteProject(p) {
  if (!await confirmBox('حذف المشروع', `سيُحذف المشروع «${p.name}». لن تُحذف مهامه، بل تبقى بلا مشروع.`, 'حذف', true)) return false;
  if (!await act('deleteProject', { id: p.id })) return false;
  S.projects = S.projects.filter((x) => x.id !== p.id);
  S.tasks.forEach((t) => { if (t.project === p.id) t.project = ''; });
  toast('حُذف المشروع');
  hooks.rerender({ soft: true });
  return true;
}
/** a project goes to the archive with its tasks, and comes back with them */
async function archiveProject(p, on) {
  if (on) {
    const n = S.tasks.filter((t) => t.project === p.id).length + (S.cancelled || []).filter((t) => t.project === p.id).length;
    if (!await confirmBox('أرشفة المشروع', `يُنقل «${p.name}» إلى الأرشيف${n ? ` مع ${nTasks(n)} فيه` : ''}: يختفي من القوائم واللوحات والإحصاءات، ويبقى محفوظاً كما هو. عند استرجاعه ترجع معه مهامه.`, 'أرشفة')) return false;
  }
  if (!await archiveItem('project', p.id, on)) return false;
  if (on) toast(`أُرشف المشروع «${p.name}»`, 'info', 6000, { label: 'تراجع', run: () => archiveItem('project', p.id, false) });
  else toast(`عاد المشروع «${p.name}» من الأرشيف`);
  return true;
}
function wireAdmin(root) {
  root.addEventListener('click', async (e) => {
    if (e.target.closest('[data-proj-new]')) { const p = await editProject(); if (p) location.hash = `#/project/${encodeURIComponent(p.id)}`; return; }
    const ar = e.target.closest('[data-proj-arch]');
    if (ar) { const p = projectOf(ar.dataset.projArch); if (p) archiveProject(p, ar.dataset.on !== '0'); return; }
    const ed = e.target.closest('[data-proj-edit]');
    if (ed) { const p = projectOf(ed.dataset.projEdit); if (p) editProject(p); return; }
    const del = e.target.closest('[data-proj-del]');
    if (del) {
      const p = projectOf(del.dataset.projDel);
      if (p && await deleteProject(p) && location.hash.startsWith('#/project/')) location.hash = '#/projects';
    }
  });
}

/* ------------------------------------------------------------------ #/projects */
function projCard(p, sup) {
  const f = figures(p.id);
  const mine = sup ? [] : S.tasks.filter((t) => t.project === p.id).sort(byDue);
  return `<article class="proj-card${p.status !== 'نشط' ? ' quiet' : ''}" style="--pc:${pColor(p)}">
    <header>
      <a class="proj-name" href="#/project/${encodeURIComponent(p.id)}"><h3>${esc(p.name)}</h3></a>
      ${pStatus(p.status)}
      ${sup ? `<span class="proj-tools"><button type="button" class="icon-btn" data-proj-edit="${esc(p.id)}" title="تعديل المشروع" aria-label="تعديل المشروع">${icon('edit')}</button>${isArchivedProject(p)
        ? `<button type="button" class="icon-btn" data-proj-arch="${esc(p.id)}" data-on="0" title="استرجاع من الأرشيف" aria-label="استرجاع المشروع من الأرشيف">${icon('undo')}</button>`
        : `<button type="button" class="icon-btn" data-proj-arch="${esc(p.id)}" title="أرشفة المشروع مع مهامه" aria-label="أرشفة المشروع">${icon('archive')}</button>`}<button type="button" class="icon-btn" data-proj-del="${esc(p.id)}" title="حذف المشروع" aria-label="حذف المشروع">${icon('trash')}</button></span>` : ''}
    </header>
    ${p.descr ? `<p class="proj-descr">${esc(p.descr)}</p>` : ''}
    <div class="proj-prog">${sqRing(f.s.pct, 'sm')}<div><p class="proj-counts">${f.s.total ? counts(f.s) : 'لا مهام بعد'}</p>${f.s.total ? statusStack(f.all) : ''}</div></div>
    <footer>${owner(p)}<span class="proj-span">${span(f)}</span></footer>
    ${!sup && mine.length ? `<ul class="proj-mine" aria-label="مهامي في المشروع">${mine.slice(0, 6).map((t) => `<li data-open="${esc(t.id)}" tabindex="0">${statusPill(t.status)}<span>${esc(t.title)}</span><small class="${isLate(t) ? 'bad' : ''}">${fmtDate(t.due)}</small></li>`).join('')}${mine.length > 6 ? `<li class="more"><a href="#/project/${encodeURIComponent(p.id)}">+${mine.length - 6} أخرى</a></li>` : ''}</ul>` : ''}
    <a class="proj-open" href="#/project/${encodeURIComponent(p.id)}">افتح المشروع ${icon('arrow')}</a>
  </article>`;
}

export const projects = {
  title: 'المشاريع',
  private: true,
  render() {
    const sup = isSup();
    // «الكل» is everything but the archive; archived projects have their own tab
    const list = S.projects.filter((p) => (fStatus ? p.status === fStatus : !isArchivedProject(p)));
    const none = figures('');
    const all = statTasks();
    const active = S.projects.filter((p) => p.status === 'نشط').length;
    const live = liveProjects().length;
    return `
    <section class="page-head">
      <div class="wrap ph-in">
        <div>
          <span class="eyebrow"><b>${icon('folder')}</b>المشاريع</span>
          <h1>مشاريع الحملة</h1>
          <p>${live} مشروع · ${active} نشط · ${nTasks(all.filter((t) => t.project).length)} داخل المشاريع${live < S.projects.length ? ` · <a href="#/archive" class="muted">${S.projects.length - live} في الأرشيف</a>` : ''}</p>
        </div>
        <div class="ph-acts">${S.scope === 'full' ? `<button class="btn ghost" data-excel title="تصدير واستيراد وقالب فارغ">${icon('sheet')}Excel</button>` : ''}
        ${sup ? `<button class="btn primary shine" data-proj-new>${icon('plus')}مشروع جديد</button>` : ''}</div>
      </div>
    </section>
    <div class="wrap">
      <div class="toolbar">
        <div class="views" role="tablist" aria-label="حالة المشروع">${['', ...PSTATUS].map((s) => `<button role="tab" aria-selected="${fStatus === s}" data-pf="${esc(s)}"><span>${s || 'الكل'}</span><b class="cnt">${s ? S.projects.filter((p) => p.status === s).length : live}</b></button>`).join('')}</div>
        ${!sup ? `<p class="view-hint">${icon('eye')}التقدّم محسوب من كل مهام المشروع، وتظهر لك مهامك فيه.</p>` : ''}
      </div>
      ${list.length ? `<div class="proj-grid" data-stagger>${list.map((p) => projCard(p, sup)).join('')}</div>`
        : empty(!S.projects.length ? `لا مشاريع بعد${sup ? '. أنشئ أول مشروع ليجمع مهامه في مكان واحد' : ''}`
          : !fStatus ? 'كل المشاريع في الأرشيف. تجدها في تبويب «مؤرشف» أو صفحة «الأرشيف».' : 'لا مشاريع بهذه الحالة', 'folder')}
      ${none.s.total ? `<a class="proj-none" href="#/tasks" data-noproj>${icon('list')}<span><b>بدون مشروع</b> ${nTasks(none.s.total)} · ${none.s.done} منجزة</span>${icon('arrow')}</a>` : ''}
    </div>`;
  },
  mount(root) {
    root.querySelectorAll('[data-pf]').forEach((b) => b.addEventListener('click', () => { fStatus = b.dataset.pf; hooks.rerender(); }));
    root.querySelector('[data-noproj]')?.addEventListener('click', () => { S.ui.project = '-'; });
    if (isSup()) wireAdmin(root);
  },
};

/* ------------------------------------------------------------------ #/project/P1 */
function row({ t, d, n, open }, sup) {
  const ck = Array.isArray(t.checklist) ? t.checklist : [];
  const ckDone = ck.filter((x) => x.d).length;
  const canSub = canAdd() && canEdit(t) && depthOf(t) < 3;
  return `<li class="tree-li${isDone(t) ? ' done' : ''}" style="--d:${d}">
    <div class="tree-row${isLate(t) ? ' late' : ''}" data-open="${esc(t.id)}" tabindex="0">
      ${n ? foldBtn(t.id, open, n) : `<span class="fold-sp">${d ? icon('corner') : ''}</span>`}
      ${statusPill(t.status)}
      <span class="tid">${esc(t.id)}</span>
      <span class="tree-t">${esc(t.title)}</span>
      ${sup ? `<span class="who">${personBadge(t.assignee, t.role, 'xs')}${esc(t.assignee)}</span>` : ''}
      <span class="tree-due${isLate(t) ? ' bad' : ''}">${t.due ? fmtDate(t.due) : '—'}</span>
      ${ck.length ? `<span class="tree-ck" title="قائمة التحقق">${icon('checklist')}${ckDone}/${ck.length}</span>` : ''}
      ${canSub ? `<button type="button" class="icon-btn sm" data-sub-of="${esc(t.id)}" title="أضف مهمة فرعية" aria-label="أضف مهمة فرعية">${icon('plus')}</button>` : ''}
    </div>
  </li>`;
}
/** subtasks we know of (from t.subs) but cannot open: colleagues' work, shown as plain lines */
function ghosts(t, d) {
  return subsOf(t).filter((x) => !x.live).map((x) => `<li class="tree-li ghost" style="--d:${d + 1}"><div class="tree-row ro-row"><span class="fold-sp">${icon('corner')}</span>${statusPill(x.status)}<span class="tid">${esc(x.id)}</span><span class="tree-t">${esc(x.title)}</span><span class="who">${esc(x.assignee)}</span><span class="tree-due">${x.due ? fmtDate(x.due) : '—'}</span></div></li>`).join('');
}
function tree(id, sup) {
  const list = poolFor(id, S.tasks).filter((t) => t.project === id);
  if (!list.length) return empty(sup ? 'لا مهام في هذا المشروع بعد' : 'لا مهام لك في هذا المشروع', 'tree');
  const rows = treeRows(list, byDue);
  return `<ul class="ptree" role="tree">${rows.map((r) => row(r, sup) + (r.open ? ghosts(r.t, r.d) : '')).join('')}</ul>`;
}

export const project = {
  title: 'مشروع',
  private: true,
  render(id) {
    const p = projectOf(id);
    if (!p) return `<div class="wrap">${empty('المشروع غير موجود أو حُذف', 'folder')}<p class="center"><a class="btn ghost" href="#/projects">${icon('arrow')}كل المشاريع</a></p></div>`;
    const sup = isSup();
    const f = figures(p.id);
    const arch = isArchivedProject(p);
    const pool = poolFor(p.id, S.tasks);
    const parents = pool.filter((t) => t.project === p.id && pool.some((x) => x.parent === t.id)).length;
    return `
    <section class="page-head proj-head" style="--pc:${pColor(p)}">
      <div class="wrap ph-in">
        <div>
          <span class="eyebrow"><b>${icon('folder')}</b><a href="#/projects">المشاريع</a> / ${esc(p.id)}</span>
          <h1>${esc(p.name)} ${pStatus(p.status)}</h1>
          ${p.descr ? `<p>${esc(p.descr)}</p>` : ''}
          <p class="proj-meta">${owner(p)}<span>${span(f)}</span></p>
        </div>
        <div class="proj-hero">${sqRing(f.s.pct, 'xl')}<div><p>${f.s.total ? counts(f.s) : 'لا مهام بعد'}</p>${f.s.total ? statusStack(f.all) : ''}</div></div>
      </div>
    </section>
    <div class="wrap">
      ${arch ? `<p class="ed-cancelled ed-archived proj-arch">${icon('archive')}<span>هذا المشروع <b>مؤرشف</b> مع مهامه: لا يظهر في القوائم ولا اللوحات ولا يُحسب في الإنجاز.</span>${sup ? `<button type="button" class="btn ghost sm" data-proj-arch="${esc(p.id)}" data-on="0">${icon('undo')}استرجاع من الأرشيف</button>` : ''}</p>` : ''}
      <div class="toolbar">
        ${sup && !arch ? `<button class="btn primary sm" data-proj-add>${icon('plus')}إضافة مهمة للمشروع</button>` : ''}
        ${sup ? `<button class="btn ghost sm" data-proj-edit="${esc(p.id)}">${icon('edit')}تعديل المشروع</button>` : ''}
        ${sup && !arch ? `<button class="btn ghost sm" data-proj-arch="${esc(p.id)}" title="يختفي المشروع ومهامه من القوائم ويبقى محفوظاً">${icon('archive')}أرشفة المشروع</button>` : ''}
        ${parents ? `<button class="btn ghost sm" data-fold-all="1">${icon('tree')}طيّ الكل</button><button class="btn ghost sm" data-fold-all="0">فتح الكل</button>` : ''}
        <a class="btn ghost sm push" href="#/tasks" data-proj-filter="${esc(p.id)}">${icon('board')}في لوحة المهام</a>
      </div>
      ${!sup ? `<p class="view-hint">${icon('lock')}تظهر لك مهامك في هذا المشروع فقط، ومهام زملائك يراها المشرفون. التقدّم أعلاه يشمل كل المهام.</p>` : ''}
      <div id="ptree">${tree(p.id, sup)}</div>
    </div>`;
  },
  mount(root, id) {
    const p = projectOf(id);
    if (!p) return;
    const repaint = () => { const box = root.querySelector('#ptree'); if (box) box.innerHTML = tree(p.id, isSup()); };
    root.addEventListener('click', (e) => {
      const fb = e.target.closest('[data-fold]');
      if (fb) { toggleFold(fb.dataset.fold); repaint(); return; }
      const fa = e.target.closest('[data-fold-all]');
      if (fa) { setFold(S.tasks.filter((t) => t.project === p.id).map((t) => t.id), fa.dataset.foldAll === '1'); repaint(); return; }
      if (e.target.closest('[data-proj-add]')) { newTask({ project: p.id }); return; }
      const sub = e.target.closest('[data-sub-of]');
      if (sub) { newTask({ parent: sub.dataset.subOf, project: p.id }); return; }
      if (e.target.closest('[data-proj-filter]')) S.ui.project = p.id;
    });
    if (isSup()) wireAdmin(root);
  },
};
