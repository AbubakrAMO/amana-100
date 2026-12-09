import { S, canEdit, isSup, canAdd, withList, markSeen } from '../state.js';
import { esc, phaseMeta, fmtDate, relDue, isLate, linkify, timeAgo, STATUS, statusKey, today } from '../util.js';
import { icon } from '../icons.js';
import { openDrawer, closeDrawer, confirmBox, describeActivity } from '../ui.js';
import { saveTask, createTask, removeTask, loadThread, sendMessage } from '../actions.js';
import { roleBadge, memberTitle } from './common.js';

const opts = (list, cur) => list.map((v) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(v)}</option>`).join('');
const phases = () => (S.lists.phase?.length ? S.lists.phase : [...new Set(S.tasks.map((t) => t.phase))]);
const priorities = () => (S.lists.priority?.length ? S.lists.priority : ['1 - حرجة', '2 - مهمة', '3 - مقترحة']);
const people = () => S.team.map((m) => m.name);

/** ملاحظة المشرف: يكتبها المشرف، ويقرأها الموظف في أعلى المهمة */
function supNoteBlock(t, sup) {
  if (sup) return `<label class="field sup-note"><span>${icon('pin')}ملاحظات المشرف للموظف</span><textarea name="supNote" rows="2" placeholder="توجيه أو ملاحظة يقرأها صاحب المهمة">${esc(t.supNote || '')}</textarea></label>`;
  return t.supNote ? `<div class="sup-note ro-box"><b>${icon('pin')}ملاحظة المشرف</b><p>${linkify(t.supNote)}</p></div>` : '';
}
/** المشاركون: موظفون إضافيون على نفس المهمة (المسؤول الرئيسي يبقى واحداً) */
function withBlock(t, sup) {
  const cur = withList(t);
  if (sup) {
    return `<fieldset class="field co-pick"><span>مشاركون في المهمة <small>اختياري: يعدّلون المهمة ويكتبون في محادثتها</small></span>
      <input type="hidden" name="with_on" value="1">
      <div class="chips">${S.team.filter((m) => m.role !== 'client').map((m) => `<label class="chip${m.name === t.assignee ? ' main' : ''}"><input type="checkbox" name="with" value="${esc(m.name)}"${cur.includes(m.name) ? ' checked' : ''}${m.name === t.assignee ? ' disabled' : ''}><span>${esc(m.name)}</span></label>`).join('')}</div></fieldset>`;
  }
  return cur.length ? `<div class="field"><span>مشاركون في المهمة</span><div class="ro">${cur.map((n) => `<span class="chip ro-chip">${esc(n)}</span>`).join('')}</div></div>` : '';
}
/** محادثة المهمة: بين أصحابها والمشرفين */
function chatBlock(t, can) {
  return `<section class="chat" data-chat="${esc(t.id)}">
    <h4>${icon('chat')}محادثة المهمة <small data-chat-n></small></h4>
    <ol class="chat-list" aria-live="polite"><li class="chat-empty">جارٍ التحميل…</li></ol>
    ${can ? `<div class="chat-in"><textarea rows="2" maxlength="1500" placeholder="اكتب رسالة…" title="Enter للإرسال · Shift+Enter لسطر جديد" data-chat-text></textarea><button type="button" class="btn primary sm" data-chat-send>${icon('send')}إرسال</button></div>`
      : `<p class="ro-note">${icon('lock')}الكتابة لأصحاب المهمة والمشرفين.</p>`}
  </section>`;
}
function paintChat(box, list) {
  const ol = box.querySelector('.chat-list');
  const n = box.querySelector('[data-chat-n]');
  if (n) n.textContent = list.length ? `(${list.length})` : '';
  ol.innerHTML = list.length ? list.map((m) => `<li class="${m.by === S.me?.name ? 'mine' : ''}${S.team.find((x) => x.name === m.by)?.role === 'supervisor' ? ' sup' : ''}"><b>${esc(m.by)}</b><p>${linkify(m.text)}</p><small>${timeAgo(m.at)}</small></li>`).join('')
    : '<li class="chat-empty">لا رسائل بعد. ابدأ المحادثة.</li>';
  ol.scrollTop = ol.scrollHeight;
}
function wireChat(panel, t) {
  const box = panel.querySelector('[data-chat]');
  if (!box) return;
  const pull = async () => {
    const list = await loadThread(t.id);
    if (!list || !box.isConnected) return;
    paintChat(box, list);
    markSeen(t.id, list[list.length - 1]?.at);
  };
  pull();
  const onSync = () => { if (box.isConnected) pull(); else document.removeEventListener('a100:synced', onSync); };
  document.addEventListener('a100:synced', onSync);
  const ta = box.querySelector('[data-chat-text]');
  const btn = box.querySelector('[data-chat-send]');
  if (!ta) return;
  const send = async () => {
    const text = ta.value.trim();
    if (!text) { ta.focus(); return; }
    btn.disabled = true;
    const list = await sendMessage(t.id, text);
    btn.disabled = false;
    if (list) { ta.value = ''; paintChat(box, list); markSeen(t.id, list[list.length - 1]?.at); }
  };
  btn.addEventListener('click', send);
  ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } });
}

/** open the side panel for one task (read-only unless the user may edit it) */
export function openTask(id) {
  const t = S.tasks.find((x) => x.id === id);
  if (!t) return;
  const can = canEdit(t);
  const sup = isSup();
  const p = phaseMeta(t.phase);
  const hist = S.activity.filter((a) => a.id === t.id).slice(0, 8);
  openDrawer(`
    <form class="editor" data-task="${esc(t.id)}" style="--c:${p.color}">
      <header class="ed-head">
        <div><span class="tid">${esc(t.id)}</span><span class="phase-chip" style="--c:${p.color}">${esc(p.short)}</span>${isLate(t) ? '<span class="late-tag">متأخرة</span>' : ''}</div>
        <button type="button" class="icon-btn" data-close aria-label="إغلاق">${icon('x')}</button>
      </header>
      ${can ? `<label class="field big"><span>المهمة</span><textarea name="title" rows="3" required>${esc(t.title)}</textarea></label>`
        : `<h2 class="ed-title">${esc(t.title)}</h2>`}
      ${supNoteBlock(t, sup)}
      <div class="seg" role="radiogroup" aria-label="الحالة">
        ${STATUS.map((s) => `<label class="seg-i st-${s.k}"><input type="radio" name="status" value="${esc(s.name)}"${t.status === s.name ? ' checked' : ''}${can ? '' : ' disabled'}><span><i></i>${s.short}</span></label>`).join('')}
      </div>
      <div class="ed-grid">
        <label class="field"><span>المسؤول الرئيسي</span>${sup
          ? `<select name="assignee">${opts(people(), t.assignee)}</select>`
          : `<div class="ro who">${roleBadge(t.role || memberTitle(t.assignee), 'xs')}${esc(t.assignee)}</div>`}</label>
        <label class="field"><span>المرحلة</span>${can ? `<select name="phase">${opts(phases(), t.phase)}</select>` : `<div class="ro">${esc(t.phase)}</div>`}</label>
        <label class="field"><span>موعد التسليم</span>${can ? `<input type="date" name="due" value="${esc(t.due)}">` : `<div class="ro">${fmtDate(t.due, true)} · ${relDue(t)}</div>`}</label>
        <label class="field"><span>موعد النشر</span>${can ? `<input type="date" name="publish" value="${esc(t.publish)}">` : `<div class="ro">${fmtDate(t.publish, true)}</div>`}</label>
        <label class="field"><span>الأولوية</span>${can ? `<select name="priority">${opts(priorities(), t.priority)}</select>` : `<div class="ro">${esc(t.priority || '—')}</div>`}</label>
        <label class="field"><span>يحتاج إلى (اعتماد/مورد)</span>${can ? `<input name="needs" value="${esc(t.needs)}">` : `<div class="ro">${esc(t.needs || '—')}</div>`}</label>
      </div>
      ${withBlock(t, sup)}
      <label class="field"><span>ملاحظات أو رابط التسليم</span>${can
        ? `<textarea name="notes" rows="3" placeholder="مثال: نسخة أولى في مجلد الحملة، بانتظار اعتماد الألوان">${esc(t.notes)}</textarea>`
        : `<div class="ro notes">${t.notes ? linkify(t.notes) : '—'}</div>`}</label>
      ${can && t.notes && /https?:\/\//.test(t.notes) ? `<p class="links">${linkify(t.notes)}</p>` : ''}
      ${!can ? `<p class="ro-note">${icon('lock')}${S.me?.role === 'client' ? 'حساب العميل للعرض فقط.' : 'تعدّل مهامك فقط، والمشرف يعدّل الكل.'}</p>` : ''}
      ${chatBlock(t, can)}
      ${hist.length ? `<section class="ed-hist"><h4>${icon('history')}سجل المهمة</h4><ol>${hist.map((a) => `<li><b>${esc(a.by)}</b> ${esc(describeActivity(a))}<small>${timeAgo(a.at)}</small></li>`).join('')}</ol></section>` : ''}
      ${can ? `<footer class="ed-foot">
        <button class="btn primary shine" type="submit">${icon('check')}حفظ</button>
        <button class="btn ghost" type="button" data-close>إغلاق</button>
        ${sup ? `<button class="btn danger ghost push" type="button" data-delete>${icon('trash')}حذف</button>` : ''}
      </footer>` : ''}
    </form>`, (panel) => {
    $(panel, '[data-delete]')?.addEventListener('click', async () => {
      if (await confirmBox('حذف المهمة', `ستُحذف المهمة ${t.id} ومحادثتها نهائياً.`, 'حذف', true)) {
        if (await removeTask(t.id)) closeDrawer();
      }
    });
    const form = $(panel, 'form');
    wireChat(panel, t);
    // keep the main assignee out of the participants list
    form.querySelector('select[name=assignee]')?.addEventListener('change', (e) => {
      form.querySelectorAll('.co-pick .chip').forEach((c) => {
        const box = c.querySelector('input');
        const main = box.value === e.target.value;
        c.classList.toggle('main', main); box.disabled = main; if (main) box.checked = false;
      });
    });
    // status buttons save at once: the most common edit is one click
    form.querySelectorAll('input[name=status]').forEach((r) => r.addEventListener('change', () => saveTask(t.id, { status: r.value })));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = new FormData(form);
      const patch = {};
      ['title', 'phase', 'due', 'publish', 'priority', 'needs', 'notes', 'assignee', 'supNote'].forEach((k) => { if (f.has(k)) patch[k] = String(f.get(k)).trim(); });
      if (f.has('with_on')) patch.with = f.getAll('with').filter((n) => n !== (patch.assignee || t.assignee)).join('، ');
      if ('title' in patch && !patch.title) return;
      if (await saveTask(t.id, patch)) closeDrawer();
    });
  });
  document.getElementById('drawer').dataset.task = t.id;
}

/** new task form */
export function newTask(preset = {}) {
  if (!canAdd()) return;
  const sup = isSup();
  const t0 = today();
  const P = phases();
  const guess = preset.phase || (S.tasks.filter((t) => t.due >= t0).sort((a, b) => (a.due < b.due ? -1 : 1))[0]?.phase) || P[0];
  openDrawer(`
    <form class="editor new">
      <header class="ed-head"><div><span class="tid">${icon('plus')}مهمة جديدة</span></div><button type="button" class="icon-btn" data-close aria-label="إغلاق">${icon('x')}</button></header>
      <label class="field big"><span>المهمة</span><textarea name="title" rows="3" required placeholder="مثال: تصميم بطاقة تهنئة اليوم الوطني للمنصات" autofocus></textarea></label>
      <div class="ed-grid">
        <label class="field"><span>المسؤول</span>${sup ? `<select name="assignee">${opts(people(), preset.assignee || S.me.name)}</select>` : `<div class="ro who">${roleBadge(S.me.title, 'xs')}${esc(S.me.name)}</div>`}</label>
        <label class="field"><span>المرحلة</span><select name="phase">${opts(P, guess)}</select></label>
        <label class="field"><span>موعد التسليم</span><input type="date" name="due" value="${esc(preset.due || '')}"></label>
        <label class="field"><span>موعد النشر</span><input type="date" name="publish"></label>
        <label class="field"><span>الأولوية</span><select name="priority">${opts(priorities(), '2 - مهمة')}</select></label>
        <label class="field"><span>يحتاج إلى (اعتماد/مورد)</span><input name="needs" placeholder="—"></label>
      </div>
      ${sup ? withBlock({ assignee: preset.assignee || S.me.name, with: '' }, true) : ''}
      <label class="field"><span>ملاحظات</span><textarea name="notes" rows="2"></textarea></label>
      ${sup ? supNoteBlock({ supNote: '' }, true) : ''}
      <p class="hint">${icon('sheet')}تُضاف المهمة صفاً جديداً في ورقة «المهام الرئيسية» برقم تلقائي حسب المرحلة.</p>
      <footer class="ed-foot"><button class="btn primary shine" type="submit">${icon('plus')}إضافة المهمة</button><button class="btn ghost" type="button" data-close>إلغاء</button></footer>
    </form>`, (panel) => {
    const form = $(panel, 'form');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      const f = Object.fromEntries(fd);
      delete f.with_on;
      f.with = fd.getAll('with').join('، ');
      if (!String(f.title || '').trim()) { form.title.focus(); return; }
      const btn = form.querySelector('[type=submit]');
      btn.disabled = true;
      const t = await createTask({ ...f, title: f.title.trim(), status: 'لم تبدأ' });
      btn.disabled = false;
      if (t) closeDrawer();
    });
  });
}

function $(root, s) { return root.querySelector(s); }
