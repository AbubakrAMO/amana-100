// «التوزيع» (#/assign), supervisors only: decide one thing at a time.
// · tasks waiting for an owner appear like a quiz: the best-suited people are offered as answers,
//   ranked by their speciality, similar work they have done, and how busy they are
// · ideas waiting for a decision: make it a task or a project, study it, postpone it or cancel it
// · cancelled tasks, with a way back
import { S, isSup } from '../state.js';
import { act, saveTask } from '../actions.js';
import { esc, phaseMeta, fmtDate, relDue, isDone, isLate, roleIcon, today, addDays, timeAgo } from '../util.js';
import { icon } from '../icons.js';
import { toast, confirmBox } from '../ui.js';
import { roleBadge, personBadge, empty, phaseChip } from './common.js';
import { openTask } from './editor.js';
import { ideaToTask, ideaToProject } from './space.js';

/* ---------- who fits a task? ---------- */
const KEYS = [
  ['film', /مونتاج|مونت|ريل|ريلز|فيديو|فيلم|تتر|قص ولصق/],
  ['pen', /تصميم|بوستر|هوية|شعار|انفوجراف|إنفوجرافيك|جرافيك|بطاقة|ملصق|طابع|جدارية|موشن|قالب/],
  ['camera', /تصوير|صور |صورة|درون|فوتو|لقطات|بورتريه/],
  ['feather', /كتابة|سكربت|سيناريو|نص |نصوص|محتوى|مقال|قصة|تعليق صوتي|كابشن/],
  ['hash', /منشور|منشورات|جدولة|سوشيال|هاشتاق|انستغرام|إنستغرام|تيك|سناب|اكس|تويتر|المنصات|صنّاع المحتوى|المؤثرين/],
  ['mic', /مقابلة|مقابلات|مراسل|تغطية|لقاء|بودكاست|حوار/],
  ['radar', /رصد|تقرير|متابعة إعلامية|تحليل|إحصاء/],
  ['news', /صحف|خبر|بيان|صحفي|إعلامي/],
  ['bulb', /إضاءة|اضاءة|منير/],
];
const words = (s) => String(s || '').replace(/[«»"'.,،:؛()\-]/g, ' ').split(/\s+/).filter((w) => w.length >= 4);
const first = (n) => String(n || '').split(' ')[0];

export function suggest(t) {
  const text = `${t.title} ${t.notes || ''} ${t.needs || ''}`;
  const need = new Set(KEYS.filter(([, re]) => re.test(` ${text} `)).map(([k]) => k));
  const mine = new Set(words(t.title));
  const t0 = today(), wk = addDays(t0, 7);
  const people = S.team.filter((m) => m.role !== 'client');
  return people.map((m) => {
    const why = [];
    let score = 0;
    const kind = roleIcon(m.title);
    if (need.has(kind)) { score += 50; why.push({ ico: 'target', t: `تخصصه ${m.title}` }); }
    const done = S.tasks.filter((x) => x.assignee === m.name && x.id !== t.id);
    const similar = done.filter((x) => words(x.title).some((w) => mine.has(w))).length;
    const samePhase = done.filter((x) => x.phase === t.phase).length;
    if (similar) { score += Math.min(25, similar * 8); why.push({ ico: 'history', t: `${similar} ${similar === 1 ? 'مهمة مشابهة' : 'مهام مشابهة'} سابقاً` }); }
    if (samePhase) score += Math.min(8, samePhase);
    const open = done.filter((x) => !isDone(x));
    const soon = open.filter((x) => x.due && x.due >= t0 && x.due <= wk).length;
    const late = open.filter((x) => isLate(x)).length;
    score -= open.length * 3 + soon * 2 + late * 4;
    if (m.role === 'supervisor') score -= 12;
    why.push({ ico: 'clock', t: open.length ? `${open.length} مفتوحة${soon ? `، ${soon} هذا الأسبوع` : ''}${late ? `، ${late} متأخرة` : ''}` : 'لا مهام مفتوحة عنده', warn: late > 0 || open.length >= 6 });
    return { m, score, why, load: open.length };
  }).sort((a, b) => b.score - a.score);
}

/* ---------- module state ---------- */
const A = { tab: 'tasks', mode: 'quiz', skip: new Set(), ideas: null, root: null, busy: false, last: '' };

const openTasks = () => S.tasks.filter((t) => !t.assignee).sort((a, b) => (a.due || '9') < (b.due || '9') ? -1 : 1);
const queue = () => openTasks().filter((t) => !A.skip.has(t.id));
const ideaQueue = () => (A.ideas || []).filter((d) => !d.task && !d.project && ['جديدة', 'قيد الدراسة'].includes(d.status || 'جديدة') && !A.skip.has(`i:${d.id}`))
  .sort((a, b) => (b.sparks?.length || 0) - (a.sparks?.length || 0) || ((a.status === 'قيد الدراسة') ? -1 : 1));

function head() {
  const n = openTasks().length, ni = A.ideas ? ideaQueue().length : '…', nc = (S.cancelled || []).length;
  const tab = (k, ico, l, c) => `<button role="tab" aria-selected="${A.tab === k}" data-as-tab="${k}">${icon(ico)}<span>${l}</span><b class="cnt">${c}</b></button>`;
  return `<section class="page-head"><div class="wrap ph-in">
      <div><span class="eyebrow"><b>${icon('hand')}</b>التوزيع</span><h1>قرار واحد في كل مرة</h1>
        <p>مهام بلا مسؤول وأفكار تنتظر قرارك. اختر الأنسب وانتقل للتالي.</p></div>
      <div class="as-head-tools">
        <div class="views" role="tablist" aria-label="ما الذي توزّعه">${tab('tasks', 'checklist', 'المهام', n)}${tab('ideas', 'bulb', 'الأفكار', ni)}${tab('off', 'cancel', 'الملغاة', nc)}</div>
      </div>
    </div></section>`;
}

/* ---------- tasks: quiz ---------- */
function quizHTML() {
  const all = openTasks();
  const q = queue();
  if (!all.length) return empty('لا مهام بانتظار التوزيع. كل مهمة لها صاحب ✓', 'check');
  if (!q.length) return `${empty('تخطّيت كل المهام المتبقية.', 'check')}<p class="center"><button class="btn" data-as-reset>${icon('undo')}أعد المتخطّاة</button></p>`;
  const t = q[0];
  const p = phaseMeta(t.phase);
  const done = all.length - q.length;
  const opts = suggest(t);
  const top = opts.slice(0, 4);
  const letters = ['أ', 'ب', 'ج', 'د'];
  return `<div class="as-progress"><span style="--p:${Math.round((done / all.length) * 100)}%"></span><b>${q.length} ${q.length === 1 ? 'مهمة متبقية' : 'مهام متبقية'}</b>
      <div class="views as-mode" role="tablist">${['quiz', 'list'].map((k) => `<button role="tab" aria-selected="${A.mode === k}" data-as-mode="${k}">${icon(k === 'quiz' ? 'target' : 'list')}<span>${k === 'quiz' ? 'واحدة واحدة' : 'كقائمة'}</span></button>`).join('')}</div></div>
    <article class="as-card" data-as-card="${esc(t.id)}" style="--c:${p.color}">
      <header><span class="tid">${esc(t.id)}</span>${phaseChip(t.phase)}${String(t.priority || '').startsWith('1') ? '<span class="prio">حرجة</span>' : ''}<span class="as-due${isLate(t) ? ' late' : ''}">${icon('clock')}${t.due ? `${fmtDate(t.due, true)} · ${relDue(t)}` : 'بلا موعد'}</span></header>
      <h2>${esc(t.title)}</h2>
      ${t.notes ? `<p class="as-notes">${esc(t.notes)}</p>` : ''}
      ${t.createdBy ? `<p class="as-by">${icon('user')}أضافها ${esc(t.createdBy)}</p>` : ''}
      <h3 class="as-q">مين الأنسب لهذه المهمة؟</h3>
      <div class="as-opts" role="group" aria-label="اختر المسؤول">
        ${top.map((o, i) => `<button type="button" class="as-opt${i === 0 ? ' best' : ''}" data-as-pick="${esc(o.m.name)}">
          <span class="as-key">${letters[i]}<small>${i + 1}</small></span>
          <span class="as-who">${personBadge(o.m.name, o.m.title, 'sm')}<span><b>${esc(o.m.name)}</b><small>${esc(o.m.title)}</small></span></span>
          <span class="as-why">${o.why.map((w) => `<span class="${w.warn ? 'warn' : ''}">${icon(w.ico)}${esc(w.t)}</span>`).join('')}</span>
          ${i === 0 ? '<em class="as-best">الأنسب</em>' : ''}
        </button>`).join('')}
        <label class="as-opt as-other"><span class="as-key">؟<small>5</small></span><span class="as-who"><b>شخص آخر</b></span>
          <select data-as-other aria-label="اختر شخصاً آخر"><option value="">اختر من الفريق…</option>${opts.slice(4).concat(top).map((o) => `<option value="${esc(o.m.name)}">${esc(o.m.name)} · ${esc(o.m.title)}</option>`).join('')}</select></label>
      </div>
      <div class="as-extra">
        <label class="field sm"><span>موعد التسليم</span><input type="date" data-as-due value="${esc(t.due || '')}"></label>
      </div>
      <footer class="as-foot">
        <button type="button" class="btn ghost" data-as-skip>${icon('arrow')}تخطّها الآن</button>
        <button type="button" class="btn ghost" data-as-open>${icon('eye')}التفاصيل</button>
        <button type="button" class="btn ghost danger push" data-as-cancel>${icon('cancel')}ألغِ المهمة</button>
      </footer>
      <p class="as-keys">${icon('keyboard')}اختصارات: 1–4 للاختيار · S للتخطي · Del للإلغاء</p>
    </article>`;
}

function listHTML() {
  const all = openTasks();
  if (!all.length) return empty('لا مهام بانتظار التوزيع. كل مهمة لها صاحب ✓', 'check');
  return `<div class="as-progress"><b>${all.length} ${all.length === 1 ? 'مهمة' : 'مهام'} بلا مسؤول</b>
      <div class="views as-mode" role="tablist">${['quiz', 'list'].map((k) => `<button role="tab" aria-selected="${A.mode === k}" data-as-mode="${k}">${icon(k === 'quiz' ? 'target' : 'list')}<span>${k === 'quiz' ? 'واحدة واحدة' : 'كقائمة'}</span></button>`).join('')}</div></div>
    <div class="as-list">${all.map((t) => {
      const top = suggest(t).slice(0, 3);
      return `<div class="as-row" data-as-row="${esc(t.id)}">
        <button type="button" class="as-row-t" data-as-open-id="${esc(t.id)}"><span class="tid">${esc(t.id)}</span><span>${esc(t.title)}</span><small>${esc(phaseMeta(t.phase).short)} · ${t.due ? relDue(t) : 'بلا موعد'}</small></button>
        <div class="as-row-pick">${top.map((o) => `<button type="button" class="chip" data-as-quick="${esc(o.m.name)}" title="${esc(o.why.map((w) => w.t).join(' · '))}">${esc(first(o.m.name))}</button>`).join('')}
          <select data-as-row-other aria-label="شخص آخر"><option value="">آخر…</option>${S.team.filter((m) => m.role !== 'client').map((m) => `<option value="${esc(m.name)}">${esc(m.name)}</option>`).join('')}</select></div>
      </div>`;
    }).join('')}</div>`;
}

async function assignTo(id, name, due) {
  if (A.busy) return;
  const t = S.tasks.find((x) => x.id === id);
  if (!t || !name) return;
  A.busy = true;
  const card = A.root?.querySelector(`[data-as-card="${CSS.escape(id)}"]`);
  card?.classList.add('out');
  const patch = { assignee: name };
  if (due !== undefined && due !== (t.due || '')) patch.due = due;
  const ok = await saveTask(id, patch, { quiet: true });
  A.busy = false;
  if (ok) {
    toast(`أُسندت ${id} إلى ${first(name)}`, 'ok', 6000, { label: 'تراجع', run: () => saveTask(id, { assignee: '' }, { quiet: true }) });
  } else card?.classList.remove('out');
  paint();
}
async function cancel(id) {
  const t = S.tasks.find((x) => x.id === id);
  if (!t) return;
  if (!(await confirmBox('إلغاء المهمة', `تُنقل ${id} إلى «الملغاة»: تبقى محفوظة ولا تُحسب في الإنجاز، وتقدر تسترجعها لاحقاً.`, 'إلغاء المهمة'))) return;
  if (await saveTask(id, { status: 'ملغاة' }, { quiet: true })) toast(`${id} أُلغيت`, 'info', 6000, { label: 'تراجع', run: () => saveTask(id, { status: 'لم تبدأ' }, { quiet: true }) });
  paint();
}

/* ---------- ideas ---------- */
function ideasHTML() {
  if (!A.ideas) return `<div class="as-card sk"><div class="sk sk-line"></div><div class="sk sk-line"></div></div>`;
  const q = ideaQueue();
  const all = A.ideas.filter((d) => !d.task && !d.project && ['جديدة', 'قيد الدراسة'].includes(d.status || 'جديدة'));
  if (!all.length) return empty('لا أفكار تنتظر القرار. كل الأفكار حُسم أمرها ✓', 'check');
  if (!q.length) return `${empty('تخطّيت كل الأفكار المتبقية.', 'check')}<p class="center"><button class="btn" data-as-reset>${icon('undo')}أعد المتخطّاة</button></p>`;
  const d = q[0];
  const status = d.status || 'جديدة';
  return `<div class="as-progress"><span style="--p:${Math.round(((all.length - q.length) / all.length) * 100)}%"></span><b>${q.length} ${q.length === 1 ? 'فكرة تنتظر' : 'أفكار تنتظر'} قرارك</b></div>
    <article class="as-card idea" data-as-idea="${esc(d.id)}">
      <header><span class="as-gal">${icon('orbit')}${esc(d.cat || 'أفكار عامة')}</span><span class="as-st">${esc(status)}</span>${d.sparks?.length ? `<span class="as-sparks" title="${esc(d.sparks.join('، '))}">✦ ${d.sparks.length}</span>` : ''}</header>
      <h2>${esc(d.title)}</h2>
      ${d.body ? `<p class="as-notes">${esc(d.body)}</p>` : ''}
      <p class="as-by">${icon('user')}${esc(d.by)} · ${timeAgo(d.at)} · <a href="#/space/${encodeURIComponent(d.id)}">${icon('orbit')}شوفها في الفضاء</a></p>
      <h3 class="as-q">ما قرارك في هذه الفكرة؟</h3>
      <div class="as-opts dec">
        <button type="button" class="as-opt best" data-as-d="task"><span class="as-key">${icon('checklist')}<small>1</small></span><span class="as-who"><b>اعتمدها كمهمة</b><small>تذهب لشخص أو لقائمة التوزيع</small></span></button>
        <button type="button" class="as-opt" data-as-d="project"><span class="as-key">${icon('folder')}<small>2</small></span><span class="as-who"><b>اعتمدها كمشروع</b><small>فكرة كبيرة تحتها مهام</small></span></button>
        <button type="button" class="as-opt" data-as-d="study"${status === 'قيد الدراسة' ? ' disabled' : ''}><span class="as-key">${icon('search')}<small>3</small></span><span class="as-who"><b>ضعها قيد الدراسة</b><small>تحتاج نقاشاً أو تفاصيل</small></span></button>
        <button type="button" class="as-opt" data-as-d="later"><span class="as-key">${icon('clock')}<small>4</small></span><span class="as-who"><b>أجّلها</b><small>ليست وقتها الآن</small></span></button>
      </div>
      <footer class="as-foot">
        <button type="button" class="btn ghost" data-as-skip-idea>${icon('arrow')}تخطّها الآن</button>
        <button type="button" class="btn ghost danger push" data-as-d="off">${icon('cancel')}ألغِ الفكرة</button>
      </footer>
    </article>`;
}
async function decide(kind) {
  const d = ideaQueue()[0];
  if (!d || A.busy) return;
  A.busy = true;
  try {
    if (kind === 'task') { if (await ideaToTask(d)) toast('اعتُمدت الفكرة', 'gold'); }
    else if (kind === 'project') { if (await ideaToProject(d)) toast('اعتُمدت الفكرة', 'gold'); }
    else {
      const status = { study: 'قيد الدراسة', later: 'مؤجلة', off: 'ملغاة' }[kind];
      if (kind === 'off' && !(await confirmBox('إلغاء الفكرة', `تبقى «${d.title}» في الفضاء كنجمة خافتة ولا تظهر في القوائم.`, 'إلغاء الفكرة'))) return;
      const prev = d.status;
      const r = await act('saveIdea', { idea: { id: d.id, title: d.title, status } }, { reload: false });
      if (r) {
        d.status = status;
        if (kind === 'study') A.skip.add(`i:${d.id}`);
        toast(`«${d.title}»: ${status}`, 'ok', 6000, { label: 'تراجع', run: async () => { await act('saveIdea', { idea: { id: d.id, title: d.title, status: prev } }, { reload: false }); d.status = prev; A.skip.delete(`i:${d.id}`); paint(); } });
      }
    }
  } finally { A.busy = false; paint(); }
}

/* ---------- cancelled ---------- */
function offHTML() {
  const list = S.cancelled || [];
  if (!list.length) return empty('لا مهام ملغاة.', 'check');
  return `<p class="view-hint">${icon('cancel')}المهام الملغاة محفوظة بسجلها ومحادثتها، ولا تظهر في اللوحات ولا تُحسب في الإنجاز.</p>
    <div class="as-list">${list.map((t) => `<div class="as-row off">
      <button type="button" class="as-row-t" data-as-open-id="${esc(t.id)}"><span class="tid">${esc(t.id)}</span><span>${esc(t.title)}</span><small>${esc(phaseMeta(t.phase).short)}${t.assignee ? ` · ${esc(t.assignee)}` : ''}</small></button>
      <button type="button" class="btn ghost sm" data-as-restore="${esc(t.id)}">${icon('undo')}استرجاع</button>
    </div>`).join('')}</div>`;
}

/* ---------- paint + events ---------- */
function body() {
  if (A.tab === 'ideas') return ideasHTML();
  if (A.tab === 'off') return offHTML();
  return A.mode === 'list' ? listHTML() : quizHTML();
}
function paint() {
  if (!A.root) return;
  const h = A.root.querySelector('[data-as-head]');
  if (h) h.innerHTML = head();
  const b = A.root.querySelector('[data-as-body]');
  if (b) b.innerHTML = body();
}
async function loadIdeas() {
  const r = await act('mind', {}, { reload: false, quiet: true });
  A.ideas = (r?.ideas || []).filter((d) => !d.archived);
  paint();
}

function onKey(e) {
  if (!A.root || e.target.closest('input,textarea,select,[contenteditable]') || document.querySelector('dialog[open]') || e.ctrlKey || e.metaKey || e.altKey) return;
  const n = Number(e.key);
  if (A.tab === 'tasks' && A.mode === 'quiz') {
    const t = queue()[0];
    if (!t) return;
    if (n >= 1 && n <= 4) { const b = A.root.querySelectorAll('[data-as-pick]')[n - 1]; if (b) { e.preventDefault(); b.click(); } }
    else if (n === 5) { e.preventDefault(); A.root.querySelector('[data-as-other]')?.focus(); }
    else if (e.key === 's' || e.key === 'S' || e.key === 'س') { e.preventDefault(); A.skip.add(t.id); paint(); }
    else if (e.key === 'Delete') { e.preventDefault(); cancel(t.id); }
  } else if (A.tab === 'ideas') {
    if (n >= 1 && n <= 4) { e.preventDefault(); decide(['task', 'project', 'study', 'later'][n - 1]); }
    else if (e.key === 's' || e.key === 'S' || e.key === 'س') { const d = ideaQueue()[0]; if (d) { e.preventDefault(); A.skip.add(`i:${d.id}`); paint(); } }
  }
}

export const assign = {
  title: 'التوزيع',
  private: true,
  supervisor: true,
  render() {
    return `<div data-as-head>${head()}</div><div class="wrap as-wrap" data-as-body>${body()}</div>`;
  },
  mount(root, arg) {
    A.root = root;
    A.ideas = null;
    if (arg === 'ideas' || arg === 'off') A.tab = arg;
    loadIdeas();
    window.addEventListener('keydown', onKey);
    root.addEventListener('change', (e) => {
      const t = queue()[0];
      if (e.target.matches('[data-as-other]') && e.target.value && t) assignTo(t.id, e.target.value, A.root.querySelector('[data-as-due]')?.value);
      if (e.target.matches('[data-as-row-other]') && e.target.value) assignTo(e.target.closest('[data-as-row]').dataset.asRow, e.target.value);
    });
    root.addEventListener('click', async (e) => {
      const b = e.target.closest('button,a');
      if (!b) return;
      const t = queue()[0];
      if (b.dataset.asTab) { A.tab = b.dataset.asTab; paint(); return; }
      if (b.dataset.asMode) { A.mode = b.dataset.asMode; paint(); return; }
      if (b.dataset.asPick && t) { assignTo(t.id, b.dataset.asPick, A.root.querySelector('[data-as-due]')?.value); return; }
      if (b.dataset.asQuick) { assignTo(b.closest('[data-as-row]').dataset.asRow, b.dataset.asQuick); return; }
      if (b.matches('[data-as-skip]') && t) { A.skip.add(t.id); paint(); return; }
      if (b.matches('[data-as-open]') && t) { openTask(t.id); return; }
      if (b.dataset.asOpenId) { openTask(b.dataset.asOpenId); return; }
      if (b.matches('[data-as-cancel]') && t) { cancel(t.id); return; }
      if (b.matches('[data-as-reset]')) { A.skip.clear(); paint(); return; }
      if (b.matches('[data-as-skip-idea]')) { const d = ideaQueue()[0]; if (d) { A.skip.add(`i:${d.id}`); paint(); } return; }
      if (b.dataset.asD) { decide(b.dataset.asD); return; }
      if (b.dataset.asRestore) { if (await saveTask(b.dataset.asRestore, { status: 'لم تبدأ' }, { quiet: true })) toast(`${b.dataset.asRestore} عادت إلى العمل`); paint(); }
    });
  },
  soft() { if (!A.busy && !document.querySelector('dialog[open]') && !A.root?.contains(document.activeElement?.closest?.('select,input'))) paint(); },
  unmount() { window.removeEventListener('keydown', onKey); A.root = null; },
};

/** for the menu badge */
export const waitingCount = () => (isSup() ? S.tasks.filter((t) => !t.assignee).length : 0);
