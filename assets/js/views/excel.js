/* =====================================================================
   Excel: export tasks and projects, a blank template (with instructions a person or
   an AI assistant can follow to fill it), and import that adds the projects and tasks.
   ===================================================================== */
import { S, isSup } from '../state.js';
import { api } from '../api.js';
import { esc, today, normRepeat, WORKDAYS, EVERYDAY } from '../util.js';
import { icon } from '../icons.js';
import { modal, toast } from '../ui.js';
import { refresh, track } from '../actions.js';
import { saveFile } from '../ics.js';
import { writeXLSX, readSheets, toISODate } from '../xlsx.js';

const DEF = { status: 'لم تبدأ', priority: '2 - مهمة', phase: 'تجهيز' };
const lists = () => ({
  status: S.lists?.status || ['لم تبدأ', 'قيد التنفيذ', 'مراجعة واعتماد', 'منجزة', 'ملغاة'],
  priority: S.lists?.priority || ['1 - حرجة', '2 - مهمة', '3 - مقترحة'],
  phase: S.lists?.phase || ['تجهيز'],
});
const people = () => (S.names?.length ? S.names : S.team.map((m) => m.name));

/* the task columns: the template and the export share them, the import reads them by header text */
const COLS = [
  { k: 'id', h: 'الرقم', w: 9, help: 'اتركه فارغاً للمهام الجديدة. الصفوف التي تحمل رقم مهمة موجودة لا تُضاف مرة ثانية.' },
  { k: 'title', h: 'المهمة', w: 46, help: 'مطلوب. وصف قصير وواضح لما يجب عمله.' },
  { k: 'project', h: 'المشروع', w: 26, help: 'اسم المشروع كما في ورقة «المشاريع» أو مشروع موجود في الموقع. يُنشأ المشروع إن لم يكن موجوداً.' },
  { k: 'assignee', h: 'المسؤول', w: 16, help: 'اسم عضو واحد كما في قائمة الفريق. فارغ = تبقى المهمة بانتظار التوزيع.' },
  { k: 'with', h: 'المشاركون', w: 22, help: 'أسماء أعضاء آخرين يفصل بينها فاصلة «،».' },
  { k: 'due', h: 'موعد التسليم', w: 14, help: 'تاريخ بصيغة YYYY-MM-DD مثل 2026-12-20.' },
  { k: 'publish', h: 'موعد النشر', w: 14, help: 'اختياري، بصيغة YYYY-MM-DD.' },
  { k: 'status', h: 'الحالة', w: 14, help: '' },
  { k: 'priority', h: 'الأولوية', w: 13, help: '' },
  { k: 'phase', h: 'المرحلة', w: 13, help: `اختياري. فارغ = «${DEF.phase}».` },
  { k: 'repeat', h: 'التكرار', w: 13, help: 'للمهام اليومية فقط: «أيام الدوام» أو «كل يوم». فارغ = مهمة عادية.' },
  { k: 'needs', h: 'يحتاج إلى', w: 28, help: 'ما يلزم لإنجاز المهمة: معلومة، اعتماد، ملف…' },
  { k: 'checklist', h: 'قائمة التحقق', w: 30, help: 'خطوات صغيرة يفصل بينها «؛» أو سطر جديد.' },
  { k: 'notes', h: 'ملاحظات', w: 34, help: 'أي تفاصيل إضافية: الشكل، المقاسات، المصدر، الجمهور…' },
];
const PCOLS = [
  { k: 'name', h: 'اسم المشروع', w: 34 },
  { k: 'descr', h: 'الوصف', w: 60 },
  { k: 'owner', h: 'المسؤول', w: 16 },
  { k: 'color', h: 'اللون', w: 10 },
];
const repeatText = (r) => (normRepeat(r) === WORKDAYS ? 'أيام الدوام' : normRepeat(r) === EVERYDAY ? 'كل يوم' : normRepeat(r) ? normRepeat(r) : '');
const projName = (id) => S.projects.find((p) => p.id === id)?.name || '';

function taskSheet(rows) {
  const L = lists();
  const ix = (k) => COLS.findIndex((c) => c.k === k);
  return {
    name: 'المهام',
    rows: [COLS.map((c) => c.h), ...rows],
    widths: COLS.map((c) => c.w),
    lists: { [ix('status')]: L.status, [ix('priority')]: L.priority, [ix('phase')]: L.phase, [ix('assignee')]: people(), [ix('repeat')]: ['أيام الدوام', 'كل يوم'] },
  };
}
const projSheet = (rows) => ({ name: 'المشاريع', rows: [PCOLS.map((c) => c.h), ...rows], widths: PCOLS.map((c) => c.w), lists: { 2: people() } });

/** the instructions sheet: written so an AI assistant can fill the file correctly */
function guideSheet() {
  const L = lists();
  const team = S.team.length ? S.team.map((m) => `${m.name}${m.title ? ` (${m.title})` : ''}`) : people();
  const lines = [
    ['تعليمات تعبئة الملف · غرفة عمليات المئوية'],
    [''],
    ['هذا الملف قالب لإضافة مشاريع ومهام إلى الموقع دفعة واحدة. املأ ورقتي «المشاريع» و«المهام» ثم ارفعه من الموقع: المهام ← Excel ← استيراد.'],
    ['تعليمات للذكاء الاصطناعي: حوّل الخطة أو المستند المرفق إلى صفوف في الورقتين أدناه بالأعمدة نفسها وبالترتيب نفسه، وصف واحد لكل مهمة. لا تغيّر أسماء الأعمدة ولا أسماء الأوراق، ولا تضف أعمدة. يمكنك إرجاع الملف xlsx أو جدول CSV بالأعمدة نفسها.'],
    [`تاريخ اليوم: ${today()}. اكتب التواريخ بصيغة YYYY-MM-DD.`],
    [''],
    ['ورقة «المشاريع» (اختيارية)'],
    ...PCOLS.map((c) => [`• ${c.h}: ${c.k === 'name' ? 'مطلوب، اسم قصير فريد.' : c.k === 'owner' ? 'اسم عضو من الفريق (اختياري).' : c.k === 'color' ? 'لون بصيغة #RRGGBB (اختياري).' : 'سطر أو سطران عن المشروع وهدفه.'}`]),
    [''],
    ['ورقة «المهام»'],
    ...COLS.map((c) => [`• ${c.h}: ${c.help || (c.k === 'status' ? `فارغ = «${DEF.status}». القيم: ${L.status.join(' / ')}` : `فارغ = «${DEF.priority}». القيم: ${L.priority.join(' / ')}`)}`]),
    [''],
    ['أسماء الفريق المسموح بها في «المسؤول» و«المشاركون» (اكتبها كما هي حرفياً):'],
    ...team.map((n) => [`• ${n}`]),
    [''],
    [`القيم المسموح بها · الحالة: ${L.status.join(' / ')}`],
    [`القيم المسموح بها · الأولوية: ${L.priority.join(' / ')}`],
    [`القيم المسموح بها · المرحلة: ${L.phase.join(' / ')}`],
    [''],
    ['نصائح: قسّم كل مادة أو مخرج إلى مهام قابلة للتسليم (كتابة، تصميم، مونتاج، تصوير، اعتماد…) ولكل مهمة مسؤول واحد وموعد. ضع المعلومة الناقصة في «يحتاج إلى».'],
  ];
  return { name: 'تعليمات', rows: lines, widths: [140], note: true };
}

/* ---------- export ---------- */
export function exportTasksXLSX(list = S.tasks) {
  const rows = list.map((t) => {
    const ck = Array.isArray(t.checklist) ? t.checklist.map((x) => `${x.d ? '✓ ' : ''}${x.t}`).join('؛ ') : '';
    const v = { id: t.id, title: t.title, project: projName(t.project), assignee: t.assignee, with: t.with || '', due: t.due || '', publish: t.publish || '', status: t.status, priority: t.priority, phase: t.phase, repeat: repeatText(t.repeat), needs: t.needs || '', checklist: ck, notes: t.notes || '' };
    return COLS.map((c) => v[c.k] ?? '');
  });
  const used = new Set(list.map((t) => t.project).filter(Boolean));
  const projects = S.projects.filter((p) => used.has(p.id) || list === S.tasks).map((p) => [p.name, p.descr || '', p.owner || '', p.color || '']);
  saveFile(`مهام-المئوية-${today()}.xlsx`, writeXLSX([taskSheet(rows), projSheet(projects)]), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  toast(`صُدّرت ${rows.length} مهمة و${projects.length} مشروع في ملف Excel`);
  track('export', 'Excel');
}
export function templateXLSX() {
  const ex = people()[0] || '';
  const sample = COLS.map((c) => ({ title: 'مثال: كتابة نص الموشن التعريفي (احذف هذا الصف)', project: 'مثال: مشروع جديد', assignee: ex, due: today(), status: DEF.status, priority: DEF.priority })[c.k] ?? '');
  saveFile('قالب-مهام-ومشاريع.xlsx', writeXLSX([guideSheet(), projSheet([['مثال: مشروع جديد', 'وصف قصير للمشروع (احذف هذا الصف)', ex, '']]), taskSheet([sample])]), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  toast('نُزّل القالب: املأه أو أعطه لأي ذكاء اصطناعي مع الخطة، ثم ارفعه هنا');
  track('export', 'قالب Excel');
}

/* ---------- import ---------- */
const norm = (s) => String(s ?? '').replace(/[ً-ْـ]/g, '').replace(/[إأآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/\s+/g, ' ').trim().toLowerCase();
const findCol = (head, h) => head.findIndex((x) => norm(x) === norm(h));
const findName = (v) => { const n = norm(v); return n ? people().find((p) => norm(p) === n) || people().find((p) => norm(p).startsWith(`${n} `) || norm(p).split(' ')[0] === n) || '' : ''; };
const pick = (list, v, def) => {
  const n = norm(v);
  if (!n) return def;
  return list.find((x) => norm(x) === n) || list.find((x) => norm(x).includes(n) || n.includes(norm(x))) || (/^[123]$/.test(n) ? list.find((x) => x.startsWith(n)) : '') || def;
};
const repeatOf = (v) => { const n = norm(v); return !n ? '' : n.includes('دوام') ? WORKDAYS : n.includes('كل') || n.includes('يومي') ? EVERYDAY : normRepeat(n); };

/** sheets → { projects: [...], tasks: [...], warn: [...] } */
function plan(sheets) {
  const warn = [];
  const L = lists();
  const isTasks = (s) => findCol(s.rows[0] || [], 'المهمة') >= 0;
  const tsheet = sheets.find((s) => norm(s.name) === norm('المهام') && isTasks(s)) || sheets.find(isTasks);
  if (!tsheet) throw new Error('لم أجد ورقة فيها عمود «المهمة». استخدم القالب من نفس القائمة.');
  const psheet = sheets.find((s) => s !== tsheet && findCol(s.rows[0] || [], 'اسم المشروع') >= 0);
  const projects = [];
  const known = new Map(S.projects.map((p) => [norm(p.name), p]));
  if (psheet) {
    const h = psheet.rows[0];
    const c = Object.fromEntries(PCOLS.map((x) => [x.k, findCol(h, x.h)]));
    for (const r of psheet.rows.slice(1)) {
      const name = String(r[c.name] ?? '').trim();
      if (!name || /^مثال/.test(name)) continue;
      if (known.has(norm(name)) || projects.some((p) => norm(p.name) === norm(name))) continue;
      const owner = c.owner >= 0 ? findName(r[c.owner]) : '';
      const color = String(r[c.color] ?? '').trim();
      projects.push({ name: name.slice(0, 120), descr: c.descr >= 0 ? String(r[c.descr] ?? '').trim() : '', owner, color: /^#[0-9a-f]{6}$/i.test(color) ? color : '' });
    }
  }
  const h = tsheet.rows[0];
  const c = Object.fromEntries(COLS.map((x) => [x.k, findCol(h, x.h)]));
  const get = (r, k) => (c[k] >= 0 ? r[c[k]] ?? '' : '');
  const tasks = [];
  tsheet.rows.slice(1).forEach((r, i) => {
    const line = i + 2;
    const title = String(get(r, 'title')).trim();
    if (!title || /^مثال/.test(title)) return;
    const id = String(get(r, 'id')).trim();
    if (id && S.tasks.some((t) => t.id === id)) { warn.push(`الصف ${line}: المهمة ${id} موجودة، لن تُضاف مرة ثانية`); return; }
    const pname = String(get(r, 'project')).trim();
    if (pname && !known.has(norm(pname)) && !projects.some((p) => norm(p.name) === norm(pname))) projects.push({ name: pname.slice(0, 120), descr: '', owner: '', color: '' });
    const rawA = String(get(r, 'assignee')).trim();
    const assignee = findName(rawA);
    if (rawA && !assignee) warn.push(`الصف ${line}: «${rawA}» ليس من الفريق، ستبقى المهمة بانتظار التوزيع`);
    const withNames = String(get(r, 'with')).split(/[،,;؛\n]/).map((x) => x.trim()).filter(Boolean);
    const co = withNames.map(findName).filter((n) => n && n !== assignee);
    withNames.filter((n) => !findName(n)).forEach((n) => warn.push(`الصف ${line}: المشارك «${n}» ليس من الفريق، تجاهلته`));
    const due = toISODate(get(r, 'due'));
    if (String(get(r, 'due')).trim() && !due) warn.push(`الصف ${line}: لم أفهم موعد التسليم «${get(r, 'due')}»`);
    const ck = String(get(r, 'checklist')).split(/[؛;\n]/).map((x) => x.replace(/^\s*[✓•\-*]\s*/, '').trim()).filter(Boolean).slice(0, 40);
    tasks.push({
      line, project: pname,
      task: {
        title: title.slice(0, 3000), assignee, with: [...new Set(co)],
        due, publish: toISODate(get(r, 'publish')),
        status: pick(L.status, get(r, 'status'), DEF.status), priority: pick(L.priority, get(r, 'priority'), DEF.priority), phase: pick(L.phase, get(r, 'phase'), DEF.phase),
        repeat: repeatOf(get(r, 'repeat')), needs: String(get(r, 'needs')).trim(), notes: String(get(r, 'notes')).trim(),
        checklist: ck.map((t) => ({ t, d: false })),
      },
    });
  });
  return { projects, tasks, warn };
}

async function runImport(p, bar) {
  const call = (a, b) => api.call(a, { token: S.token, ...b });
  const ids = new Map(S.projects.map((x) => [norm(x.name), x.id]));
  const total = p.projects.length + p.tasks.length;
  let done = 0;
  let fails = [];
  const step = () => { done++; bar(done, total); };
  for (const pr of p.projects) {
    try { const r = await call('saveProject', { project: pr }); ids.set(norm(pr.name), r.project.id); } catch (e) { fails.push(`مشروع «${pr.name}»: ${e.message}`); }
    step();
  }
  let added = 0;
  for (const t of p.tasks) {
    const task = { ...t.task, project: t.project ? ids.get(norm(t.project)) || '' : '' };
    if (!task.assignee) task.open = true;
    try { await call('addTask', { task }); added++; } catch (e) { fails.push(`الصف ${t.line}: ${e.message}`); }
    step();
  }
  return { added, fails };
}

export async function importExcel() {
  if (!isSup()) { toast('الاستيراد متاح للمشرفين', 'info'); return; }
  const file = await new Promise((res) => {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = '.xlsx,.csv,.tsv,.txt,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv';
    inp.addEventListener('change', () => res(inp.files?.[0] || null));
    inp.click();
  });
  if (file) await importFile(file);
}
/** read, preview and add (also used when a file is dropped or picked elsewhere) */
export async function importFile(file) {
  if (!isSup()) { toast('الاستيراد متاح للمشرفين', 'info'); return; }
  let p;
  try { p = plan(await readSheets(file)); } catch (e) { toast(e.message || 'تعذّرت قراءة الملف', 'err', 7000); return; }
  if (!p.tasks.length && !p.projects.length) { toast('الملف لا يحتوي مهاماً جديدة', 'info'); return; }
  const byP = {};
  for (const t of p.tasks) byP[t.project || 'بدون مشروع'] = (byP[t.project || 'بدون مشروع'] || 0) + 1;
  const ok = await modal({
    title: 'استيراد من Excel',
    wide: true,
    body: `<div class="xl-prev">
      <p><b>${esc(file.name)}</b></p>
      <ul class="xl-sum">
        ${p.projects.length ? `<li>${icon('folder')}<b>${p.projects.length}</b> مشروع جديد: ${p.projects.map((x) => esc(x.name)).join('، ')}</li>` : ''}
        <li>${icon('board')}<b>${p.tasks.length}</b> مهمة جديدة ${Object.entries(byP).map(([k, n]) => `<span class="chip">${esc(k)} · ${n}</span>`).join(' ')}</li>
        <li>${icon('users')}${[...new Set(p.tasks.map((t) => t.task.assignee).filter(Boolean))].map(esc).join('، ') || 'كلها بانتظار التوزيع'}${p.tasks.some((t) => !t.task.assignee) ? ` · ${p.tasks.filter((t) => !t.task.assignee).length} بانتظار التوزيع` : ''}</li>
      </ul>
      <div class="xl-table"><table><thead><tr><th>المهمة</th><th>المسؤول</th><th>التسليم</th><th>المشروع</th></tr></thead><tbody>
        ${p.tasks.slice(0, 60).map((t) => `<tr><td>${esc(t.task.title)}</td><td>${esc(t.task.assignee || '—')}</td><td dir="ltr">${esc(t.task.due || '')}</td><td>${esc(t.project)}</td></tr>`).join('')}
      </tbody></table>${p.tasks.length > 60 ? `<p class="muted small">و${p.tasks.length - 60} مهمة أخرى…</p>` : ''}</div>
      ${p.warn.length ? `<details class="xl-warn"><summary>${icon('alert')}${p.warn.length} ملاحظة</summary><ul>${p.warn.map((w) => `<li>${esc(w)}</li>`).join('')}</ul></details>` : ''}
      <div class="xl-bar" hidden><i></i><span></span></div>
    </div>`,
    actions: [{ label: `أضف ${p.tasks.length} مهمة`, primary: true, value: true }, { label: 'إلغاء', value: false }],
  });
  if (!ok) return;
  toast(`جارٍ إضافة ${p.tasks.length} مهمة…`, 'info', 4000);
  const { added, fails } = await runImport(p, () => {});
  await refresh();
  if (fails.length) {
    modal({ title: `أُضيفت ${added} من ${p.tasks.length} مهمة`, body: `<ul class="xl-fails">${fails.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>` });
  } else toast(`أُضيفت ${added} مهمة${p.projects.length ? ` و${p.projects.length} مشروع` : ''} من الملف`);
  track('import', `Excel: ${added} مهمة`);
}

/* ---------- the menu ---------- */
export async function excelMenu(list) {
  const sup = isSup();
  const v = await modal({
    title: 'Excel',
    body: `<div class="xl-menu">
      <button type="submit" class="xl-opt" value="0">${icon('download')}<span><b>تصدير المهام</b><small>${list ? `${list.length} مهمة كما في العرض الحالي` : `كل المهام (${S.tasks.length})`} مع المشاريع، في ملف Excel.</small></span></button>
      <button type="submit" class="xl-opt" value="1">${icon('sheet')}<span><b>قالب فارغ</b><small>ملف جاهز بالأعمدة وأسماء الفريق وتعليمات، تملؤه أنت أو تعطيه لأي ذكاء اصطناعي مع الخطة ليعبّئه بالمهام أو بمشروع جديد.</small></span></button>
      ${sup ? `<button type="submit" class="xl-opt" value="2">${icon('upload')}<span><b>استيراد ملف</b><small>ارفع القالب بعد تعبئته (xlsx أو CSV)، فتراجع المهام قبل إضافتها.</small></span></button>` : ''}
    </div>`,
    actions: [{ label: 'تصدير المهام', value: 'export' }, { label: 'قالب فارغ', value: 'template' }, ...(sup ? [{ label: 'استيراد ملف', value: 'import' }] : [])],
  });
  if (v === 'export') exportTasksXLSX(list || S.tasks);
  else if (v === 'template') templateXLSX();
  else if (v === 'import') importExcel();
}
