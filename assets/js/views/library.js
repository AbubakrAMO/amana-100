// «المكتبة»: important links the team needs (brand identity, logos, templates, guides…).
// Supervisors add, pin, edit and remove; everyone signed in reads.
import { isSup } from '../state.js';
import { esc, timeAgo, linkify } from '../util.js';
import { icon } from '../icons.js';
import { act } from '../actions.js';
import { toast, modal, confirmBox } from '../ui.js';
import { empty } from './common.js';

const CATS = ['الهوية البصرية', 'قوالب التصميم', 'أدلة وإرشادات', 'ملفات مرجعية', 'روابط عامة'];
let items = null;
let q = '';
let cat = '';

const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
const kindIcon = (u) => (/drive\.google|docs\.google/.test(u) ? 'sheet' : /figma|canva/.test(u) ? 'pen' : /youtu|vimeo/.test(u) ? 'play' : /\.pdf($|\?)/i.test(u) ? 'note' : 'link');

function card(x) {
  return `<article class="lib-card${x.pinned ? ' pinned' : ''}">
    <a class="lib-main" href="${esc(x.url)}" target="_blank" rel="noopener">
      <span class="lib-ico">${icon(kindIcon(x.url))}</span>
      <div><h3>${x.pinned ? icon('tack') : ''}${esc(x.title)}</h3>
        ${x.body ? `<p>${linkify(x.body)}</p>` : ''}
        <small>${esc(host(x.url))} · ${esc(x.by)} · ${timeAgo(x.at)}</small></div>
      <span class="lib-go">${icon('external')}</span>
    </a>
    ${isSup() ? `<footer><button class="icon-btn" data-lib-edit="${x.id}" aria-label="تعديل">${icon('edit')}</button><button class="icon-btn" data-lib-del="${x.id}" aria-label="حذف">${icon('trash')}</button></footer>` : ''}
  </article>`;
}

function body() {
  if (!items) return `<div class="lib-grid">${'<div class="sk sk-card"></div>'.repeat(4)}</div>`;
  if (!items.length) return empty(isSup() ? 'المكتبة فارغة. أضف أول رابط مهم للفريق: دليل الهوية مثلاً.' : 'لم يضف المشرفون روابط بعد.', 'book');
  const cats = [...new Set(items.map((x) => x.category || 'روابط عامة'))];
  const needle = q.trim().toLowerCase();
  const shown = items.filter((x) => (!cat || (x.category || 'روابط عامة') === cat)
    && (!needle || `${x.title} ${x.body} ${x.url}`.toLowerCase().includes(needle)));
  const groups = cats.filter((c) => !cat || c === cat).map((c) => [c, shown.filter((x) => (x.category || 'روابط عامة') === c)]).filter(([, l]) => l.length);
  return `<div class="lib-tools">
      <label class="search">${icon('search')}<input type="search" data-lib-q value="${esc(q)}" placeholder="ابحث في المكتبة"></label>
      <div class="chips-row">${['', ...cats].map((c) => `<button class="chip${cat === c ? ' on' : ''}" data-lib-cat="${esc(c)}">${c || 'الكل'}</button>`).join('')}</div>
    </div>
    ${groups.map(([c, l]) => `<section class="lib-sec"><h3 class="lib-h">${esc(c)} <b>${l.length}</b></h3><div class="lib-grid" data-stagger>${l.map(card).join('')}</div></section>`).join('') || empty('لا نتائج', 'search')}`;
}

async function load(root) {
  const r = await act('resources', {}, { reload: false, quiet: true });
  items = r?.items || [];
  paint(root);
}
const paint = (root) => { const b = root.querySelector('[data-lib]'); if (b) b.innerHTML = body(); };

async function edit(root, x = {}) {
  const res = await modal({
    title: x.id ? 'تعديل الرابط' : 'إضافة إلى المكتبة',
    body: `<label class="field"><span>العنوان</span><input name="title" maxlength="200" value="${esc(x.title || '')}" placeholder="دليل الهوية البصرية للمئوية"></label>
      <label class="field"><span>الرابط</span><input name="url" type="url" value="${esc(x.url || '')}" placeholder="https://drive.google.com/…"></label>
      <label class="field"><span>القسم</span><input name="category" list="lib-cats" value="${esc(x.category || CATS[0])}"><datalist id="lib-cats">${[...new Set([...CATS, ...(items || []).map((i) => i.category)])].map((c) => `<option value="${esc(c)}">`).join('')}</datalist></label>
      <label class="field"><span>وصف قصير (اختياري)</span><textarea name="body" rows="2" maxlength="2000">${esc(x.body || '')}</textarea></label>
      <label class="check"><input type="checkbox" name="pinned" ${x.pinned ? 'checked' : ''}> تثبيت في الأعلى</label>
      ${x.id ? '' : '<label class="check"><input type="checkbox" name="notify"> أبلغ الفريق بتنبيه</label>'}`,
    actions: [{
      label: 'حفظ', primary: true,
      validate: (f) => (!f.title.value.trim() ? 'اكتب العنوان' : !/^https?:\/\/\S+$/i.test(f.url.value.trim()) ? 'الرابط يبدأ بـ https://' : ''),
      value: (f) => ({ item: { id: x.id, title: f.title.value.trim(), url: f.url.value.trim(), category: f.category.value.trim(), body: f.body.value.trim(), pinned: f.pinned.checked }, notify: !!f.notify?.checked }),
    }, { label: 'إلغاء', value: null }],
  });
  if (res && await act('saveResource', res, { reload: false })) { toast('تم الحفظ'); load(root); }
}

export const library = {
  title: 'المكتبة',
  private: true,
  render() {
    return `<section class="page-head"><div class="wrap ph-in">
      <div><span class="eyebrow"><b>${icon('book')}</b>المكتبة</span><h1>روابط الفريق المهمة</h1>
        <p>الهوية البصرية، القوالب، الأدلة وكل ملف يحتاجه الفريق — في مكان واحد.</p></div>
      ${isSup() ? `<button class="btn primary shine" data-lib-add>${icon('plus')}إضافة رابط</button>` : ''}
    </div></section><div class="wrap" data-lib>${body()}</div>`;
  },
  mount(root) {
    items = null;
    load(root);
    root.addEventListener('input', (e) => {
      if (!e.target.matches('[data-lib-q]')) return;
      q = e.target.value;
      paint(root);
      const i = root.querySelector('[data-lib-q]');
      i.focus(); i.setSelectionRange(q.length, q.length);
    });
    root.addEventListener('click', async (e) => {
      if (e.target.closest('[data-lib-add]')) { edit(root); return; }
      const c = e.target.closest('[data-lib-cat]');
      if (c) { cat = c.dataset.libCat; paint(root); return; }
      const ed = e.target.closest('[data-lib-edit]');
      if (ed) { edit(root, items.find((x) => x.id === +ed.dataset.libEdit)); return; }
      const del = e.target.closest('[data-lib-del]');
      if (del && await confirmBox('حذف الرابط', 'سيختفي من المكتبة عند كل الفريق.', 'حذف', true)) {
        if (await act('deleteResource', { id: +del.dataset.libDel }, { reload: false })) load(root);
      }
    });
  },
  unmount() { items = null; },
};
