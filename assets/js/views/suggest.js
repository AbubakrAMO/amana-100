// «صندوق الاقتراحات»: any team member sends an idea or remark (optionally without a name);
// supervisors read them all, reply, set a status and can turn one into a task.
import { S, isSup } from '../state.js';
import { esc, timeAgo, linkify } from '../util.js';
import { icon } from '../icons.js';
import { act } from '../actions.js';
import { toast, modal } from '../ui.js';
import { empty } from './common.js';
import { openTask } from './editor.js';

export const KINDS = ['فكرة محتوى', 'تحسين في الشغل', 'ملاحظة أو مشكلة', 'أخرى'];
const STATUSES = ['جديد', 'قيد الدراسة', 'تم اعتمادها', 'مؤجلة'];
const ST_KEY = { 'جديد': 'new', 'قيد الدراسة': 'study', 'تم اعتمادها': 'ok', 'مؤجلة': 'later' };
let items = null;
let filter = 'all';

const head = (title, sub, side = '') => `
  <section class="page-head"><div class="wrap ph-in">
    <div><span class="eyebrow"><b>${icon('bulb')}</b>صندوق الاقتراحات</span><h1>${title}</h1><p>${sub}</p></div>${side}
  </div></section>`;

/** the send form (also used on the home page) */
export function suggestForm(compact = false) {
  return `<form class="sg-form${compact ? ' compact' : ''}" data-sg-form>
    <p class="sg-lead">${icon('sparkle')}<span>عندك فكرة أو اقتراح؟ <b>لا تتردد</b> — كل فكرة تُقرأ، ولو كانت بسيطة. أفضل الأفكار تبدأ بجملة.</span></p>
    <div class="chips-row" role="radiogroup" aria-label="نوع الاقتراح">${KINDS.map((k, i) => `
      <label class="chip-radio"><input type="radio" name="kind" value="${k}" ${i === 0 ? 'checked' : ''}><span>${k}</span></label>`).join('')}</div>
    <textarea name="text" rows="${compact ? 3 : 4}" maxlength="2000" placeholder="اكتب فكرتك هنا… مثال: نصوّر فيديو قصير مع أقدم موظف في الأمانة" required></textarea>
    <div class="sg-foot">
      <label class="check"><input type="checkbox" name="anon"> أرسل بدون اسم</label>
      <button class="btn primary shine" type="submit">${icon('send')}إرسال الاقتراح</button>
    </div>
  </form>`;
}

/** submit handler for any [data-sg-form] on the page */
export async function sendSuggestion(form) {
  const text = form.text.value.trim();
  if (text.length < 3) { toast('اكتب الاقتراح أولاً', 'err'); form.text.focus(); return false; }
  const btn = form.querySelector('[type=submit]');
  btn.disabled = true;
  const r = await act('suggest', { text, kind: form.kind.value, anon: form.anon.checked, cid: crypto.randomUUID?.() || String(Date.now()) }, { reload: false });
  btn.disabled = false;
  if (!r) return false;
  form.reset();
  toast(r.dup ? 'وصل الاقتراح من قبل' : 'وصل اقتراحك للمشرفين، شكراً لك 🌟');
  return true;
}

function card(x) {
  const sup = isSup();
  return `<article class="sg-card" data-st="${ST_KEY[x.status] || 'new'}">
    <header>
      <span class="sg-kind">${esc(x.kind || 'اقتراح')}</span>
      <span class="sg-st">${esc(x.status)}</span>
      <small>${x.anon ? `${icon('eye')}بدون اسم${x.mine ? ' (أنت)' : ''}` : esc(x.by)} · ${timeAgo(x.at)}</small>
    </header>
    <p>${linkify(x.text)}</p>
    ${x.reply ? `<blockquote class="sg-reply">${icon('chat')}<div><b>رد ${esc(x.replyBy)}</b><p>${linkify(x.reply)}</p><small>${timeAgo(x.replyAt)}</small></div></blockquote>` : ''}
    ${x.task ? `<a class="sg-task" href="#/tasks" data-open-task="${esc(x.task)}">${icon('check')}صارت مهمة ${esc(x.task)}</a>` : ''}
    ${sup ? `<footer>
      <button class="btn sm" data-sg-reply="${x.id}">${icon('chat')}${x.reply ? 'تعديل الرد' : 'رد وحالة'}</button>
      ${x.task ? '' : `<button class="btn sm ghost" data-sg-task="${x.id}">${icon('plus')}حوّل لمهمة</button>`}
    </footer>` : ''}
  </article>`;
}

function list() {
  if (!items) return `<div class="sg-list">${'<div class="sk sk-card"></div>'.repeat(3)}</div>`;
  const shown = filter === 'all' ? items : items.filter((x) => x.status === filter);
  if (!items.length) return empty(isSup() ? 'لا اقتراحات بعد. ذكّر الفريق أن الصندوق مفتوح.' : 'لم ترسل اقتراحات بعد. فكرتك الأولى تنتظرك ✨', 'bulb');
  return `${isSup() ? `<div class="chips-row sg-filter">${['all', ...STATUSES].map((s) => {
    const n = s === 'all' ? items.length : items.filter((x) => x.status === s).length;
    return `<button class="chip${filter === s ? ' on' : ''}" data-sg-filter="${s}">${s === 'all' ? 'الكل' : s} <b>${n}</b></button>`;
  }).join('')}</div>` : ''}
  <div class="sg-list" data-stagger>${shown.map(card).join('') || empty('لا شيء هنا', 'check')}</div>`;
}

async function load(root) {
  const r = await act('suggestions', {}, { reload: false, quiet: true });
  items = r?.items || [];
  const box = root.querySelector('[data-sg-list]');
  if (box) box.innerHTML = list();
}

export const suggest = {
  title: 'الاقتراحات',
  private: true,
  render() {
    const sup = isSup();
    return head(sup ? 'اقتراحات الفريق' : 'شاركنا فكرتك',
      sup ? 'كل ما يرسله الفريق من أفكار وملاحظات. الرد يصل لصاحب الاقتراح تنبيهاً، والاقتراح بدون اسم يبقى بدون اسم.'
        : 'الصندوق مفتوح دائماً: فكرة محتوى، تحسين في طريقة الشغل، أو ملاحظة تزعجك. يقرؤها المشرفون ويردون عليك هنا.')
      + `<div class="wrap sg-wrap">
        ${sup ? '' : `<section class="sg-send">${suggestForm()}</section>`}
        <section><h3 class="sg-h">${sup ? '' : 'اقتراحاتي'}</h3><div data-sg-list>${list()}</div></section>
      </div>`;
  },
  mount(root) {
    items = null;
    load(root);
    root.addEventListener('submit', async (e) => {
      const f = e.target.closest('[data-sg-form]');
      if (!f) return;
      e.preventDefault();
      if (await sendSuggestion(f)) load(root);
    });
    root.addEventListener('click', async (e) => {
      const ot = e.target.closest('[data-open-task]');
      if (ot && S.tasks.some((t) => t.id === ot.dataset.openTask)) { e.preventDefault(); openTask(ot.dataset.openTask); return; }
      const fb = e.target.closest('[data-sg-filter]');
      if (fb) { filter = fb.dataset.sgFilter; root.querySelector('[data-sg-list]').innerHTML = list(); return; }
      const rb = e.target.closest('[data-sg-reply]');
      if (rb) {
        const x = items.find((i) => i.id === +rb.dataset.sgReply);
        const res = await modal({
          title: 'الرد على الاقتراح',
          body: `<blockquote class="sg-quote">${esc(x.text)}</blockquote>
            <label class="field"><span>الحالة</span><select name="status">${STATUSES.map((s) => `<option ${s === x.status ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
            <label class="field"><span>ردك (يصل لصاحب الاقتراح)</span><textarea name="reply" rows="3" maxlength="2000" placeholder="شكراً على الفكرة! …">${esc(x.reply || '')}</textarea></label>`,
          actions: [{ label: 'حفظ', primary: true, value: (f) => ({ status: f.status.value, reply: f.reply.value.trim() }) }, { label: 'إلغاء', value: null }],
        });
        if (res && await act('replySuggestion', { id: x.id, ...res }, { reload: false })) { toast('تم الحفظ'); load(root); }
        return;
      }
      const tb = e.target.closest('[data-sg-task]');
      if (tb) {
        const x = items.find((i) => i.id === +tb.dataset.sgTask);
        const phases = S.lists.phase?.length ? S.lists.phase : ['أفكار مقترحة'];
        const res = await modal({
          title: 'تحويل الاقتراح إلى مهمة',
          body: `<label class="field"><span>عنوان المهمة</span><input name="title" maxlength="200" value="${esc(x.text.slice(0, 120))}"></label>
            <div class="grid2"><label class="field"><span>المرحلة</span><select name="phase">${phases.map((p) => `<option>${esc(p)}</option>`).join('')}<option selected>أفكار مقترحة</option></select></label>
            <label class="field"><span>المسؤول</span><select name="assignee"><option value="">— لاحقاً —</option>${S.team.filter((m) => m.role !== 'client').map((m) => `<option ${!x.anon && m.name === x.by ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select></label></div>
            <label class="field"><span>تاريخ التسليم</span><input type="date" name="due"></label>`,
          actions: [{ label: 'إنشاء المهمة', primary: true, validate: (f) => (f.title.value.trim() ? '' : 'اكتب العنوان'),
            value: (f) => ({ title: f.title.value.trim(), phase: f.phase.value, assignee: f.assignee.value, due: f.due.value }) }, { label: 'إلغاء', value: null }],
        });
        if (!res) return;
        const r = await act('addTask', { task: { ...res, notes: `من صندوق الاقتراحات (${x.anon ? 'بدون اسم' : x.by}): ${x.text}` } });
        if (!r?.task) return;
        await act('replySuggestion', { id: x.id, task: r.task.id, status: 'تم اعتمادها', reply: x.reply || `تحولت فكرتك إلى مهمة (${r.task.id}). شكراً لك!` }, { reload: false });
        toast(`أُنشئت المهمة ${r.task.id}`);
        load(root);
      }
    });
  },
  unmount() { items = null; },
};
