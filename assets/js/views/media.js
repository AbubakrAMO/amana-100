// «الإلهام» (#/inspo): films, campaigns, identities and shows to learn from. Everyone adds; YouTube plays in place.
// «الأرشيف» (#/archive): the Amana's raw footage and media libraries on Google Drive, browsable inside the page.
// Both live in the «resources» table (kind 'inspo' / 'archive'), behind the login: no link is hard-coded here.
import { S, isSup, canAdd, projectOf, isArchivedProject } from '../state.js';
import { esc, timeAgo, nTasks } from '../util.js';
import { icon } from '../icons.js';
import { act, archiveItem } from '../actions.js';
import { toast, modal, confirmBox } from '../ui.js';
import { empty } from './common.js';

const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
export const ytId = (u) => {
  const m = String(u || '').match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([\w-]{11})/);
  return m ? m[1] : '';
};
export const driveId = (u) => {
  const m = String(u || '').match(/drive\.google\.com\/(?:drive\/(?:u\/\d+\/)?folders\/|embeddedfolderview\?id=|open\?id=)([\w-]{10,})/);
  return m ? m[1] : '';
};
const note = (b) => String(b || '').split('\n');
const norm = (s) => String(s || '').toLowerCase().replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي');
const mineOrSup = (x) => isSup() || (!!S.me && x.by === S.me.name);

/* ================================================================ inspiration */
const I = { items: null, q: '', cat: '', type: '', root: null, failed: false };
const INSPO_CATS = ['أفلام ووثائقيات', 'حملات مدن ومناسبات', 'موشن جرافيك', 'تصوير وإخراج', 'فعاليات وعروض', 'هوية بصرية'];

function thumbOf(x) {
  const y = ytId(x.url);
  if (y) return `https://i.ytimg.com/vi/${y}/hqdefault.jpg`;
  return /^https:\/\//.test(x.thumb || '') ? x.thumb : '';
}
function inspoCard(x) {
  const y = ytId(x.url);
  const th = thumbOf(x);
  const [line, ...rest] = note(x.body);
  const src = rest.find((l) => l.startsWith('المصدر:'))?.replace('المصدر:', '').trim() || host(x.url);
  return `<article class="in-card${y ? ' video' : ''}" data-in="${x.id}">
    <button type="button" class="in-media" data-in-open="${x.id}" aria-label="${y ? 'شغّل' : 'افتح'}: ${esc(x.title)}">
      ${th ? `<img src="${esc(th)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}
      <span class="in-ph">${icon(y ? 'film' : 'image')}<small>${esc(host(x.url))}</small></span>
      ${y ? `<span class="in-play">${icon('play')}</span>` : `<span class="in-ext">${icon('external')}</span>`}
    </button>
    <div class="in-body">
      <span class="in-cat">${esc(x.category || 'أخرى')}</span>
      <h3>${esc(x.title)}</h3>
      ${line ? `<p>${esc(line)}</p>` : ''}
      <small>${esc(src)} · أضافه ${esc(String(x.by || '').split(' ')[0])} ${timeAgo(x.at)}</small>
    </div>
    ${mineOrSup(x) ? `<footer><button class="icon-btn" data-in-edit="${x.id}" aria-label="تعديل">${icon('edit')}</button><button class="icon-btn" data-in-del="${x.id}" aria-label="حذف">${icon('trash')}</button></footer>` : ''}
  </article>`;
}
function inspoBody() {
  if (I.failed) return empty('تعذّر التحميل. إذا كان القسم جديداً فقاعدة البيانات تحتاج تحديث v4.', 'offline');
  if (!I.items) return `<div class="in-grid">${'<div class="sk sk-card"></div>'.repeat(6)}</div>`;
  if (!I.items.length) return empty(canAdd() ? 'القسم فارغ. أضف أول فيديو أو تصميم ألهمك.' : 'لا عناصر بعد.', 'sparkle');
  const cats = [...new Set([...INSPO_CATS.filter((c) => I.items.some((x) => x.category === c)), ...I.items.map((x) => x.category || 'أخرى')])];
  const n = norm(I.q.trim());
  const list = I.items.filter((x) => (!I.cat || x.category === I.cat)
    && (!I.type || (I.type === 'video' ? !!ytId(x.url) : !ytId(x.url)))
    && (!n || norm(`${x.title} ${x.body} ${x.url} ${x.category}`).includes(n)));
  const count = (c) => I.items.filter((x) => x.category === c).length;
  return `<div class="lib-tools">
      <label class="search">${icon('search')}<input type="search" data-in-q value="${esc(I.q)}" placeholder="ابحث في الإلهام"></label>
      <div class="views" role="tablist" aria-label="النوع">${[['', 'الكل'], ['video', 'فيديو'], ['page', 'تصاميم وصفحات']].map(([k, l]) => `<button role="tab" aria-selected="${I.type === k}" data-in-type="${k}">${l}</button>`).join('')}</div>
    </div>
    <div class="chips-row in-cats">${['', ...cats].map((c) => `<button class="chip${I.cat === c ? ' on' : ''}" data-in-cat="${esc(c)}">${c || 'الكل'}${c ? ` <b>${count(c)}</b>` : ''}</button>`).join('')}</div>
    ${list.length ? `<div class="in-grid" data-stagger>${list.map(inspoCard).join('')}</div>` : empty('لا نتائج', 'search')}`;
}
async function inspoLoad() {
  const r = await act('resources', { kind: 'inspo' }, { reload: false, quiet: true });
  I.failed = !r;
  // before the v4 database update the server ignores «kind»: keep only what belongs here
  I.items = r?.items ? r.items.filter((x) => x.kind === 'inspo') : null;
  inspoPaint();
}
function inspoPaint() { const b = I.root?.querySelector('[data-in-body]'); if (b) b.innerHTML = inspoBody(); }

function player(x) {
  const y = ytId(x.url);
  if (!y) { window.open(x.url, '_blank', 'noopener'); return; }
  const [line, ...rest] = note(x.body);
  modal({
    title: x.title,
    wide: true,
    body: `<div class="in-player"><iframe src="https://www.youtube-nocookie.com/embed/${y}?autoplay=1&rel=0&modestbranding=1" title="${esc(x.title)}" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe></div>
      ${line ? `<p class="in-why">${icon('sparkle')}<span>${esc(line)}</span></p>` : ''}
      <p class="muted small">${esc(rest.join(' · '))} · <a href="${esc(x.url)}" target="_blank" rel="noopener">افتح في يوتيوب ${icon('external')}</a></p>`,
    actions: [{ label: 'إغلاق', value: null, primary: true }],
  });
}
async function inspoEdit(x = {}) {
  const cats = [...new Set([...INSPO_CATS, ...(I.items || []).map((i) => i.category)])];
  const res = await modal({
    title: x.id ? 'تعديل الإلهام' : 'أضف إلهاماً',
    body: `<label class="field"><span>الرابط (يوتيوب، Behance، صفحة مشروع…)</span><input name="url" type="url" value="${esc(x.url || '')}" placeholder="https://www.youtube.com/watch?v=…" required></label>
      <label class="field"><span>العنوان</span><input name="title" maxlength="200" value="${esc(x.title || '')}" placeholder="ما هو؟ ولمن؟"></label>
      <label class="field"><span>القسم</span><input name="category" list="in-cats" value="${esc(x.category || cats[0])}"><datalist id="in-cats">${cats.map((c) => `<option value="${esc(c)}">`).join('')}</datalist></label>
      <label class="field"><span>ماذا نأخذ منه لحملتنا؟</span><textarea name="body" rows="3" maxlength="2000" placeholder="فكرة، أسلوب تصوير، إيقاع، خط…">${esc(x.body || '')}</textarea></label>
      <label class="field"><span>رابط صورة مصغّرة (اختياري، لغير يوتيوب)</span><input name="thumb" type="url" value="${esc(x.thumb || '')}" placeholder="https://…jpg"></label>`,
    actions: [{
      label: 'حفظ', primary: true,
      validate: (f) => (!/^https?:\/\/\S+$/i.test(f.url.value.trim()) ? 'الرابط يبدأ بـ https://' : !f.title.value.trim() ? 'اكتب العنوان' : f.thumb.value.trim() && !/^https:\/\//i.test(f.thumb.value.trim()) ? 'رابط الصورة يبدأ بـ https://' : ''),
      value: (f) => ({ item: { id: x.id, kind: 'inspo', title: f.title.value.trim(), url: f.url.value.trim(), category: f.category.value.trim() || 'أخرى', body: f.body.value.trim(), thumb: f.thumb.value.trim() } }),
    }, { label: 'إلغاء', value: null }],
  });
  if (res && await act('saveResource', res, { reload: false })) { toast(x.id ? 'تم الحفظ' : 'أُضيف إلى الإلهام', 'gold'); inspoLoad(); }
}

export const inspo = {
  title: 'الإلهام',
  private: true,
  render() {
    return `<section class="page-head"><div class="wrap ph-in">
      <div><span class="eyebrow"><b>${icon('sparkle')}</b>الإلهام</span><h1>ما يلهمنا</h1>
        <p>أفلام وحملات مدن وهويات وعروض نتعلّم منها، ومع كل واحدة: ماذا نأخذ منها للمئوية.</p></div>
      ${canAdd() ? `<button class="btn primary shine" data-in-add>${icon('plus')}أضف إلهاماً</button>` : ''}
    </div></section><div class="wrap" data-in-body>${inspoBody()}</div>`;
  },
  mount(root) {
    I.root = root;
    I.items = null;
    inspoLoad();
    root.addEventListener('input', (e) => {
      if (!e.target.matches('[data-in-q]')) return;
      I.q = e.target.value;
      inspoPaint();
      const i = root.querySelector('[data-in-q]');
      i.focus(); i.setSelectionRange(I.q.length, I.q.length);
    });
    root.addEventListener('click', async (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.matches('[data-in-add]')) { inspoEdit(); return; }
      if ('inCat' in b.dataset) { I.cat = b.dataset.inCat; inspoPaint(); return; }
      if ('inType' in b.dataset) { I.type = b.dataset.inType; inspoPaint(); return; }
      const id = +(b.dataset.inOpen || b.dataset.inEdit || b.dataset.inDel || 0);
      const x = (I.items || []).find((i) => i.id === id);
      if (!x) return;
      if (b.dataset.inOpen) player(x);
      else if (b.dataset.inEdit) inspoEdit(x);
      else if (b.dataset.inDel && await confirmBox('حذف', `سيُحذف «${x.title}» من الإلهام.`, 'حذف', true)) {
        if (await act('deleteResource', { id }, { reload: false })) inspoLoad();
      }
    });
  },
  unmount() { I.root = null; },
};

/* ================================================================ archive */
// two tabs: «مجلدات الأمانة» (Drive) and «أرشيف العمل» (archived tasks, projects and ideas)
const R = { items: null, open: new Set(), root: null, failed: false, tab: 'drive', ideas: null };

function archiveCard(x) {
  const id = driveId(x.url);
  const on = R.open.has(x.id);
  const [line, ...rest] = note(x.body);
  return `<article class="ar-card${x.pinned ? ' pinned' : ''}${on ? ' open' : ''}" data-ar="${x.id}">
    <header>
      <span class="ar-ico">${icon(id ? 'folder' : 'link')}</span>
      <div><span class="in-cat">${esc(x.category || 'أخرى')}</span><h3>${x.pinned ? icon('tack') : ''}${esc(x.title)}</h3>
        ${line ? `<p>${esc(line)}</p>` : ''}${rest.length ? `<small>${esc(rest.join(' '))}</small>` : ''}</div>
      <div class="ar-acts">
        ${id ? `<button type="button" class="btn sm${on ? '' : ' primary'}" data-ar-toggle="${x.id}" aria-expanded="${on}">${icon(on ? 'x' : 'eye')}${on ? 'أغلق' : 'تصفّح هنا'}</button>` : ''}
        <a class="btn ghost sm" href="${esc(x.url)}" target="_blank" rel="noopener">${icon('external')}${id ? 'افتح في Drive' : 'افتح'}</a>
        ${isSup() ? `<button class="icon-btn" data-ar-edit="${x.id}" aria-label="تعديل">${icon('edit')}</button><button class="icon-btn" data-ar-del="${x.id}" aria-label="حذف">${icon('trash')}</button>` : ''}
      </div>
    </header>
    ${on && id ? `<div class="ar-frame"><iframe src="https://drive.google.com/embeddedfolderview?id=${encodeURIComponent(id)}#grid" title="${esc(x.title)}" loading="lazy" referrerpolicy="no-referrer"></iframe>
      <p class="muted small">${icon('help')}اضغط أي ملف ليفتح في Drive. إذا لم يظهر شيء فالمجلد يحتاج تسجيل دخول بحساب له صلاحية.</p></div>` : ''}
  </article>`;
}
function archiveBody() {
  if (R.failed) return empty('تعذّر التحميل. إذا كان القسم جديداً فقاعدة البيانات تحتاج تحديث v4.', 'offline');
  if (!R.items) return `<div class="ar-list">${'<div class="sk sk-card"></div>'.repeat(3)}</div>`;
  if (!R.items.length) return empty(isSup() ? 'الأرشيف فارغ. أضف رابط مجلد Drive.' : 'لم يُضف شيء للأرشيف بعد.', 'archive');
  const cats = [...new Set(R.items.map((x) => x.category || 'أخرى'))];
  return cats.map((c) => `<section class="lib-sec"><h3 class="lib-h">${esc(c)} <b>${R.items.filter((x) => (x.category || 'أخرى') === c).length}</b></h3>
    <div class="ar-list">${R.items.filter((x) => (x.category || 'أخرى') === c).map(archiveCard).join('')}</div></section>`).join('');
}
async function archiveLoad() {
  const r = await act('resources', { kind: 'archive' }, { reload: false, quiet: true });
  R.failed = !r;
  R.items = r?.items ? r.items.filter((x) => x.kind === 'archive') : null;
  if (R.items && !R.open.size && R.items[0] && driveId(R.items[0].url)) R.open.add(R.items[0].id);
  archivePaint();
}
function archivePaint() {
  const b = R.root?.querySelector('[data-ar-body]');
  if (b) b.innerHTML = R.tab === 'work' ? workBody() : archiveBody();
  const t = R.root?.querySelector('[data-ar-tabs]');
  if (t) t.innerHTML = arTabs();
}

/* ---------- «أرشيف العمل» */
/** archived tasks to list on their own: not those that went with an archived parent or project (they show under it) */
function workTasks() {
  const arch = S.archived || [];
  const byId = new Map(arch.map((t) => [t.id, t]));
  return arch.filter((t) => {
    const par = byId.get(t.parent);
    if (par && par.archived === t.archived) return false;
    const p = projectOf(t.project);
    return !(p && isArchivedProject(p) && p.archived && p.archived === t.archived);
  }).sort((a, b) => (a.archived < b.archived ? 1 : -1));
}
const workProjects = () => S.projects.filter(isArchivedProject);
const workCount = () => workTasks().length + workProjects().length + (R.ideas?.length || 0);
const since = (at) => (at ? ` · ${timeAgo(at)}` : '');
function workBody() {
  const sup = isSup();
  const tasks = workTasks(), projs = workProjects(), ideas = R.ideas;
  const back = (kind, id) => (sup ? `<button type="button" class="btn ghost sm" data-aw="${kind}" data-aw-id="${esc(id)}">${icon('undo')}استرجاع</button>` : '');
  const sec = (ico, title, list, row, none) => `<section class="lib-sec"><h3 class="lib-h">${icon(ico)}${title} <b>${list ? list.length : '…'}</b></h3>
    ${!list ? '<div class="sk sk-card"></div>' : list.length ? `<div class="as-list">${list.map(row).join('')}</div>` : `<p class="muted small">${none}</p>`}</section>`;
  const subs = (t) => (S.archived || []).filter((x) => x.parent === t.id && x.archived === t.archived).length;
  const withP = (p) => (S.archived || []).filter((t) => t.project === p.id && t.archived === p.archived).length;
  return `<p class="view-hint">${icon('archive')}ما يُؤرشف يخرج من القوائم واللوحات والإحصاءات، ويبقى هنا محفوظاً بسجله ومحادثته.${sup ? ' استرجعه بضغطة متى احتجته.' : ' يسترجعه المشرفون عند الحاجة.'}</p>
    <div class="ar-work">
    ${sec('checklist', 'المهام', tasks, (t) => `<div class="as-row off">
      <button type="button" class="as-row-t" data-open="${esc(t.id)}"><span class="tid">${esc(t.id)}</span><span>${esc(t.title)}</span><small>${esc(t.status)}${t.assignee ? ` · ${esc(t.assignee)}` : ''}${subs(t) ? ` · ومعها ${subs(t)} فرعية` : ''}${since(t.archived)}</small></button>
      ${back('task', t.id)}</div>`, 'لا مهام في الأرشيف.')}
    ${sec('folder', 'المشاريع', projs, (p) => `<div class="as-row off">
      <a class="as-row-t" href="#/project/${encodeURIComponent(p.id)}"><span class="tid" style="color:${esc(p.color || 'var(--mute)')}">${esc(p.id)}</span><span>${esc(p.name)}</span><small>${withP(p) ? `ومعه ${nTasks(withP(p))}` : 'بلا مهام'}${since(p.archived)}</small></a>
      ${back('project', p.id)}</div>`, 'لا مشاريع في الأرشيف.')}
    ${sec('orbit', 'الأفكار', ideas, (d) => `<div class="as-row off">
      <div class="as-row-t"><span class="tid">✦</span><span>${esc(d.title)}</span><small>${esc(d.cat || 'أخرى')} · ${esc(d.by)}${since(d.archived)}</small></div>
      ${back('idea', d.id)}</div>`, 'لا أفكار في الأرشيف.')}
    </div>`;
}
async function workLoad() {
  const r = await act('mind', {}, { reload: false, quiet: true });
  R.ideas = (r?.ideas || []).filter((d) => d.archived).sort((a, b) => (a.archived < b.archived ? 1 : -1));
  archivePaint();
}
async function restore(kind, id, b) {
  b.disabled = true;
  if (kind === 'idea') {
    if (await act('archive', { kind, id, on: false }, { reload: false })) {
      R.ideas = (R.ideas || []).filter((d) => d.id !== id);
      toast('عادت الفكرة إلى فضاء الأفكار');
      archivePaint();
    } else b.disabled = false;
    return;
  }
  if (await archiveItem(kind, id, false)) toast(kind === 'project' ? 'عاد المشروع ومهامه من الأرشيف' : `عادت ${id} من الأرشيف`);
  else b.disabled = false;
}
const arTabs = () => `<div class="views" role="tablist" aria-label="الأرشيف">
    <button role="tab" aria-selected="${R.tab === 'drive'}" data-ar-tab="drive">${icon('folder')}<span>مجلدات الأمانة</span></button>
    <button role="tab" aria-selected="${R.tab === 'work'}" data-ar-tab="work">${icon('archive')}<span>أرشيف العمل</span><b class="cnt">${workCount()}</b></button>
  </div>`;
async function archiveEdit(x = {}) {
  const res = await modal({
    title: x.id ? 'تعديل الأرشيف' : 'أضف مجلداً للأرشيف',
    body: `<label class="field"><span>رابط مجلد Google Drive</span><input name="url" type="url" value="${esc(x.url || '')}" placeholder="https://drive.google.com/drive/folders/…"></label>
      <label class="field"><span>العنوان</span><input name="title" maxlength="200" value="${esc(x.title || '')}" placeholder="مثال: حدائق وممشى 2025"></label>
      <label class="field"><span>القسم</span><input name="category" list="ar-cats" value="${esc(x.category || '')}" placeholder="الحدائق والممشى"><datalist id="ar-cats">${[...new Set((R.items || []).map((i) => i.category))].map((c) => `<option value="${esc(c)}">`).join('')}</datalist></label>
      <label class="field"><span>ماذا فيه؟ (والمصدر)</span><textarea name="body" rows="3" maxlength="2000">${esc(x.body || '')}</textarea></label>
      <label class="check"><input type="checkbox" name="pinned" ${x.pinned ? 'checked' : ''}> تثبيت في الأعلى</label>`,
    actions: [{
      label: 'حفظ', primary: true,
      validate: (f) => (!/^https?:\/\/\S+$/i.test(f.url.value.trim()) ? 'الرابط يبدأ بـ https://' : !f.title.value.trim() ? 'اكتب العنوان' : ''),
      value: (f) => ({ item: { id: x.id, kind: 'archive', title: f.title.value.trim(), url: f.url.value.trim(), category: f.category.value.trim() || 'أخرى', body: f.body.value.trim(), pinned: f.pinned.checked } }),
    }, { label: 'إلغاء', value: null }],
  });
  if (res && await act('saveResource', res, { reload: false })) { toast('تم الحفظ'); archiveLoad(); }
}

export const archive = {
  title: 'الأرشيف',
  private: true,
  render(arg) {
    R.tab = arg === 'work' ? 'work' : 'drive';
    const work = R.tab === 'work';
    return `<section class="page-head"><div class="wrap ph-in">
      <div><span class="eyebrow"><b>${icon('archive')}</b>الأرشيف</span><h1>${work ? 'أرشيف العمل' : 'أرشيف الأمانة'}</h1>
        <p>${work ? 'المهام والمشاريع والأفكار المؤرشفة: خارج القوائم والإحصاءات، ومحفوظة كاملة لترجع متى احتجتها.'
          : 'المواد الخام ومكتبات الميديا من الاتصال المؤسسي: تصفّحها هنا مباشرة واستخدمها في المونتاج والتصميم.'}</p></div>
      ${isSup() && !work ? `<button class="btn primary shine" data-ar-add>${icon('plus')}أضف مجلداً</button>` : ''}
    </div></section><div class="wrap"><div class="toolbar" data-ar-tabs>${arTabs()}</div><div data-ar-body>${work ? workBody() : archiveBody()}</div></div>`;
  },
  // data changes repaint the lists only: the open Drive folders keep their frames
  soft() { archivePaint(); },
  mount(root) {
    R.root = root;
    R.items = null;
    R.ideas = null;
    archiveLoad();
    workLoad();
    root.addEventListener('click', async (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.arTab) { if (b.dataset.arTab !== R.tab) location.hash = b.dataset.arTab === 'work' ? '#/archive/work' : '#/archive'; return; }
      if (b.dataset.aw) { restore(b.dataset.aw, b.dataset.awId, b); return; }
      if (b.matches('[data-ar-add]')) { archiveEdit(); return; }
      const id = +(b.dataset.arToggle || b.dataset.arEdit || b.dataset.arDel || 0);
      const x = (R.items || []).find((i) => i.id === id);
      if (!x) return;
      if (b.dataset.arToggle) { if (R.open.has(id)) R.open.delete(id); else R.open.add(id); archivePaint(); }
      else if (b.dataset.arEdit) archiveEdit(x);
      else if (b.dataset.arDel && await confirmBox('حذف من الأرشيف', `سيُحذف رابط «${x.title}» من الأرشيف (المجلد نفسه يبقى في Drive).`, 'حذف', true)) {
        if (await act('deleteResource', { id }, { reload: false })) archiveLoad();
      }
    });
  },
  unmount() { R.root = null; },
};
