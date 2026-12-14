import { S, canEdit, isSup, canAdd, withList, markSeen, projectOf, hooks, isArchivedProject } from '../state.js';
import { esc, phaseMeta, fmtDate, relDue, isLate, linkify, timeAgo, STATUS, today, WEEKDAYS, WORKDAYS, EVERYDAY, normRepeat, isRepeat, repeatsOn, dayState, repeatLabel, repeatHistory, nextRepeat, parseISO } from '../util.js';
import { icon } from '../icons.js';
import { openDrawer, closeDrawer, confirmBox, describeActivity, modal, toast } from '../ui.js';
import { saveTask, createTask, removeTask, loadThread, sendMessage, adminCall, act, findTask, archiveItem, setDay } from '../actions.js';
import { roleBadge, memberTitle, statusPill, personBadge } from './common.js';
import { projChip, subsOf, depthOf, descendants } from './tasks.js';
import { burstFrom } from '../celebrate.js';
import { openWA, taskMessage, shareText, taskURL } from '../wa.js';
import { buildICS, tasksToEvents, saveFile } from '../ics.js';

const opts = (list, cur) => list.map((v) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(v)}</option>`).join('');
const phases = () => (S.lists.phase?.length ? S.lists.phase : [...new Set(S.tasks.map((t) => t.phase))]);
const priorities = () => (S.lists.priority?.length ? S.lists.priority : ['1 - حرجة', '2 - مهمة', '3 - مقترحة']);
const people = () => S.team.map((m) => m.name);
/** owner list for supervisors: «بلا مسؤول» sends the task to «التوزيع» */
const whoOpts = (cur) => `<option value=""${cur ? '' : ' selected'}>⏳ بلا مسؤول (بانتظار التوزيع)</option>${opts(people(), cur)}`;
const first = (n) => String(n || '').split(' ')[0];

/** ready-made checklists by kind of work */
export const TEMPLATES = {
  'فيديو': ['السكربت', 'اعتماد السكربت', 'التصوير', 'المونتاج الأولي', 'الصوت والترجمة', 'مراجعة المشرف', 'النسخة النهائية بالمقاسات'],
  'تصميم': ['الفكرة والمراجع', 'المسودة الأولى', 'ملاحظات المشرف', 'التعديلات', 'المقاسات للمنصات', 'التسليم في المجلد'],
  'محتوى': ['البحث والمصادر', 'المسودة', 'التدقيق اللغوي', 'اعتماد المشرف', 'الجدولة للنشر'],
  'تصوير': ['التنسيق والتصاريح', 'قائمة اللقطات', 'التصوير', 'فرز الصور', 'المعالجة', 'الرفع للمجلد'],
  'سوشيال': ['النص والوسوم', 'التصميم المرافق', 'الاعتماد', 'الجدولة', 'متابعة التفاعل'],
  'فعالية': ['الحجز والتصاريح', 'الموردون', 'البروفة', 'التنفيذ', 'التوثيق'],
};
const QUICK = ['تم ✅', 'جارٍ العمل عليها ⏳', 'أحتاج توضيحاً ❓', 'سلّمتها للمراجعة 📤', 'شكراً 🙏'];

/* phones are visible to supervisors only (from the admin list) */
let phoneCache = null;
let phoneAt = 0;
export async function phones() {
  if (!isSup()) return {};
  if (phoneCache && Date.now() - phoneAt < 60000) return phoneCache;
  try {
    const r = await adminCall('users');
    phoneCache = Object.fromEntries(r.users.map((u) => [u.name, u.phone || '']));
    phoneAt = Date.now();
  } catch { phoneCache ||= {}; }
  return phoneCache;
}
export const forgetPhones = () => { phoneCache = null; };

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

/* ------------------------------------------------------------------ checklist */
function ckBody(t, can) {
  const list = Array.isArray(t.checklist) ? t.checklist : [];
  const done = list.filter((x) => x.d).length;
  const pct = list.length ? Math.round((done / list.length) * 100) : 0;
  return `<h4>${icon('checklist')}قائمة التحقق ${list.length ? `<small>${done}/${list.length}</small>` : ''}
      ${list.length ? `<span class="ck-bar" role="img" aria-label="${pct}٪"><i style="width:${pct}%"></i></span>` : ''}</h4>
    ${list.length ? `<ol class="ck-list">${list.map((x, i) => `<li class="${x.d ? 'done' : ''}">
        <label><input type="checkbox" data-ck-tick="${i}"${x.d ? ' checked' : ''}${can ? '' : ' disabled'}><span>${esc(x.t)}</span></label>
        ${can ? `<button type="button" class="ck-x" data-ck-del="${i}" aria-label="حذف البند">${icon('x')}</button>` : ''}
      </li>`).join('')}</ol>` : `<p class="muted small">${can ? 'قسّم المهمة إلى خطوات صغيرة، أو اختر قالباً جاهزاً.' : 'لا توجد خطوات.'}</p>`}
    ${can ? `<div class="ck-add">
        <input data-ck-new maxlength="200" placeholder="أضف خطوة ثم Enter…" aria-label="خطوة جديدة">
        <button type="button" class="btn ghost sm" data-ck-add>${icon('plus')}إضافة</button>
        <select data-ck-tpl aria-label="قالب جاهز"><option value="">قالب جاهز…</option>${Object.keys(TEMPLATES).map((k) => `<option>${k}</option>`).join('')}</select>
      </div>` : ''}`;
}
function wireChecklist(panel, t) {
  const box = panel.querySelector('[data-ck]');
  if (!box) return;
  const paint = () => { box.innerHTML = ckBody(t, canEdit(t)); };
  const save = async (list, el) => {
    const before = (t.checklist || []).filter((x) => x.d).length;
    const ok = await saveTask(t.id, { checklist: list }, { quiet: true });
    paint();
    if (!ok) return;
    const allDone = list.length && list.every((x) => x.d);
    if (allDone && list.filter((x) => x.d).length > before && t.status !== 'منجزة') {
      burstFrom(el, { count: 40, power: 0.7 });
      const next = isSup() ? 'منجزة' : 'مراجعة واعتماد';
      if (t.status !== next) toast('اكتملت كل الخطوات 👏', 'gold', 7000, { label: next === 'منجزة' ? 'اعتبرها منجزة' : 'سلّمها للمراجعة', run: () => setStatus(t, next, panel) });
    }
  };
  box.addEventListener('change', (e) => {
    const tick = e.target.closest('[data-ck-tick]');
    if (tick) {
      const list = (t.checklist || []).map((x, i) => (i === +tick.dataset.ckTick ? { ...x, d: tick.checked } : x));
      save(list, tick);
    }
    const tpl = e.target.closest('[data-ck-tpl]');
    if (tpl?.value) {
      const have = new Set((t.checklist || []).map((x) => x.t));
      save([...(t.checklist || []), ...TEMPLATES[tpl.value].filter((x) => !have.has(x)).map((x) => ({ t: x, d: false }))].slice(0, 40), tpl);
    }
  });
  const add = () => {
    const inp = box.querySelector('[data-ck-new]');
    const v = inp.value.trim();
    if (!v) { inp.focus(); return; }
    save([...(t.checklist || []), { t: v, d: false }].slice(0, 40), inp).then(() => box.querySelector('[data-ck-new]')?.focus());
  };
  box.addEventListener('click', (e) => {
    if (e.target.closest('[data-ck-add]')) add();
    const del = e.target.closest('[data-ck-del]');
    if (del) save((t.checklist || []).filter((_, i) => i !== +del.dataset.ckDel), del);
  });
  box.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.matches('[data-ck-new]') && !e.isComposing) { e.preventDefault(); add(); }
  });
}

/* ------------------------------------------------------------------ chat */
const MENTION_RX = () => {
  const names = S.team.map((m) => m.name).sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return names.length ? new RegExp(`@(${names.join('|')})`, 'g') : null;
};
const msgHTML = (text) => {
  const rx = MENTION_RX();
  const h = linkify(text);
  return rx ? h.replace(rx, (m, n) => `<b class="mention${n === S.me?.name ? ' me' : ''}">@${n}</b>`) : h;
};
function chatBlock(t, can) {
  return `<section class="chat" data-chat="${esc(t.id)}">
    <h4>${icon('chat')}محادثة المهمة <small data-chat-n></small></h4>
    <ol class="chat-list" aria-live="polite"><li class="chat-empty">جارٍ التحميل…</li></ol>
    ${can ? `<div class="chat-in">
        <div class="mention-pop" hidden role="listbox"></div>
        <textarea rows="2" maxlength="1500" placeholder="اكتب رسالة… واستخدم @ لذكر زميل" title="Enter للإرسال · Shift+Enter لسطر جديد" data-chat-text></textarea>
        <button type="button" class="btn primary sm" data-chat-send>${icon('send')}إرسال</button>
      </div>
      <div class="quick">${QUICK.map((q) => `<button type="button" class="qchip" data-quick="${esc(q)}">${esc(q)}</button>`).join('')}${S.team.filter((m) => m.role === 'supervisor' && m.name !== S.me?.name).slice(0, 4).map((m) => `<button type="button" class="qchip at" data-quick="@${esc(m.name)} ">@${esc(first(m.name))}</button>`).join('')}</div>`
      : `<p class="ro-note">${icon('lock')}الكتابة لأصحاب المهمة والمشرفين.</p>`}
  </section>`;
}
function paintChat(box, list) {
  const ol = box.querySelector('.chat-list');
  const n = box.querySelector('[data-chat-n]');
  if (n) n.textContent = list.length ? `(${list.length})` : '';
  ol.innerHTML = list.length ? list.map((m) => `<li class="${m.by === S.me?.name ? 'mine' : ''}${S.team.find((x) => x.name === m.by)?.role === 'supervisor' ? ' sup' : ''}"><b>${esc(m.by)}</b><p>${msgHTML(m.text)}</p><small>${timeAgo(m.at)}</small></li>`).join('')
    : '<li class="chat-empty">لا رسائل بعد. ابدأ المحادثة.</li>';
  ol.scrollTop = ol.scrollHeight;
}
function wireMentions(box, ta) {
  const pop = box.querySelector('.mention-pop');
  let sel = 0;
  let hits = [];
  const query = () => {
    const before = ta.value.slice(0, ta.selectionStart);
    const m = before.match(/(^|\s)@([^\s@]{0,20})$/);
    return m ? m[2] : null;
  };
  const close = () => { pop.hidden = true; hits = []; };
  const paint = () => {
    pop.innerHTML = hits.map((n, i) => `<button type="button" role="option" class="${i === sel ? 'on' : ''}" data-pick="${esc(n)}">${personBadge(n, '', 'xs')}${esc(n)}</button>`).join('');
    pop.hidden = !hits.length;
  };
  const pick = (name) => {
    const pos = ta.selectionStart;
    const before = ta.value.slice(0, pos).replace(/@([^\s@]{0,20})$/, `@${name} `);
    ta.value = before + ta.value.slice(pos);
    ta.selectionStart = ta.selectionEnd = before.length;
    ta.focus();
    close();
  };
  ta.addEventListener('input', () => {
    const q = query();
    if (q == null) { close(); return; }
    hits = S.team.map((m) => m.name).filter((n) => n !== S.me?.name && (n.startsWith(q) || n.includes(q))).slice(0, 6);
    sel = 0;
    paint();
  });
  ta.addEventListener('keydown', (e) => {
    if (pop.hidden) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); sel = (sel + 1) % hits.length; paint(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); sel = (sel - 1 + hits.length) % hits.length; paint(); }
    else if ((e.key === 'Enter' || e.key === 'Tab') && hits[sel]) { e.preventDefault(); e.stopImmediatePropagation(); pick(hits[sel]); }
    else if (e.key === 'Escape') { e.stopPropagation(); close(); }
  });
  pop.addEventListener('mousedown', (e) => { const b = e.target.closest('[data-pick]'); if (b) { e.preventDefault(); pick(b.dataset.pick); } });
  ta.addEventListener('blur', () => setTimeout(close, 150));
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
  wireMentions(box, ta);
  const send = async () => {
    const text = ta.value.trim();
    if (!text) { ta.focus(); return; }
    btn.disabled = true;
    const list = await sendMessage(t.id, text);
    btn.disabled = false;
    if (list) { ta.value = ''; paintChat(box, list); markSeen(t.id, list[list.length - 1]?.at); }
  };
  btn.addEventListener('click', send);
  ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !e.defaultPrevented) { e.preventDefault(); send(); } });
  box.querySelector('.quick')?.addEventListener('click', (e) => {
    const q = e.target.closest('[data-quick]');
    if (!q) return;
    const v = q.dataset.quick;
    ta.value = ta.value ? `${ta.value.replace(/\s*$/, ' ')}${v}` : v;
    ta.focus();
    ta.selectionStart = ta.selectionEnd = ta.value.length;
  });
}

/* ------------------------------------------------------------------ status helpers */
async function askLink(t) {
  return modal({
    title: 'تسليم للمراجعة',
    body: `<p class="muted">أرفق رابط الملف أو المجلد ليفتحه المشرف مباشرة (اختياري).</p>
      <label class="field"><span>رابط التسليم</span><input type="url" name="link" dir="ltr" placeholder="https://drive.google.com/…" value="${esc(t.link || '')}"></label>`,
    actions: [
      { label: 'سلّم للمراجعة', primary: true, validate: (f) => (!f.link.value.trim() || /^https?:\/\//i.test(f.link.value.trim()) ? '' : 'الرابط يجب أن يبدأ بـ https://'), value: (f) => ({ link: f.link.value.trim() }) },
      { label: 'إلغاء', value: null },
    ],
  });
}
async function setStatus(t, status, panel, el) {
  const prev = t.status;
  const patch = { status };
  if (status === 'مراجعة واعتماد' && !isSup() && !t.link) {
    const r = await askLink(t);
    if (!r) { repaintStatus(panel, t); return false; }
    if (r.link) patch.link = r.link;
  }
  if (status === 'منجزة') burstFrom(el || panel?.querySelector('.seg'));
  const ok = await saveTask(t.id, patch, { quiet: true });
  repaintStatus(panel, t);
  if (ok) {
    toast(`${t.id}: ${status}${status === 'منجزة' ? ' 🎉' : ''}`, status === 'منجزة' ? 'gold' : 'ok', 5000, { label: 'تراجع', run: () => saveTask(t.id, { status: prev }, { quiet: true }).then(() => repaintStatus(panel, t)) });
  }
  return ok;
}
function reviewBar(t) {
  if (!isSup() || t.status !== 'مراجعة واعتماد') return '';
  return `<div class="review-bar">
    <span>${icon('eye')}<b>بانتظار اعتمادك</b>${t.link ? ` · <a href="${esc(t.link)}" target="_blank" rel="noopener">${icon('external')}افتح التسليم</a>` : ''}</span>
    <div><button type="button" class="btn primary sm" data-approve>${icon('check')}اعتماد</button><button type="button" class="btn ghost sm" data-return>${icon('undo')}طلب تعديل</button></div>
  </div>`;
}
function flagBox(t, can) {
  if (!t.flag) return '';
  return `<div class="flag-box" role="alert">${icon('alert')}<div><b>متعثّرة</b><p>${linkify(t.flag)}</p></div>${can ? `<button type="button" class="btn ghost sm" data-unflag>${icon('check')}تم الحل</button>` : ''}</div>`;
}
function repaintStatus(panel, t) {
  if (!panel?.isConnected) return;
  panel.querySelectorAll('input[name=status]').forEach((r) => { r.checked = r.value === t.status; });
  const rb = panel.querySelector('[data-review]');
  if (rb) rb.innerHTML = reviewBar(t);
  const fb = panel.querySelector('[data-flag]');
  if (fb) fb.innerHTML = flagBox(t, canEdit(t));
  const fl = panel.querySelector('[data-flag-btn]');
  if (fl) fl.hidden = !!t.flag;
}

/* ------------------------------------------------------------------ recurring tasks */
// weekdays in the order of the Saudi week, Sunday first
const DAY_SHORT = ['أحد', 'إثنين', 'ثلاثاء', 'أربعاء', 'خميس', 'جمعة', 'سبت'];
/** «تتكرر»: a switch, quick presets and the seven days. The value goes out in the hidden input repeat */
function repeatPick(cur, can = true) {
  const r = normRepeat(cur);
  if (!can) return r ? `<div class="field"><span>${icon('repeat')}التكرار</span><div class="ro">${esc(repeatLabel(r))}</div></div>` : '';
  return `<fieldset class="rep-pick${r ? ' on' : ''}" data-rep>
    <legend><label class="tog"><input type="checkbox" data-rep-on${r ? ' checked' : ''}><span>${icon('repeat')}مهمة متكررة</span></label>
      <small>تعود كل يوم تختاره، بلا موعد تسليم: لا تتأخر ولا تتراكم.</small></legend>
    <input type="hidden" name="repeat" value="${esc(r)}">
    <div class="rep-body">
      <div class="rep-presets"><button type="button" class="btn ghost sm" data-rep-set="${WORKDAYS}">أيام الدوام</button><button type="button" class="btn ghost sm" data-rep-set="${EVERYDAY}">كل يوم</button></div>
      <div class="chips rep-days">${DAY_SHORT.map((d, i) => `<label class="chip"><input type="checkbox" data-rep-day value="${i}"${r.includes(String(i)) ? ' checked' : ''}><span>${d}</span></label>`).join('')}</div>
    </div>
  </fieldset>`;
}
/** keeps the hidden value, the chips and the due-date field in step */
function wireRepeat(form) {
  const box = form.querySelector('[data-rep]');
  if (!box) return;
  const hidden = box.querySelector('input[name=repeat]');
  const on = box.querySelector('[data-rep-on]');
  const days = [...box.querySelectorAll('[data-rep-day]')];
  const due = form.querySelector('input[name=due]')?.closest('.field');
  const sync = () => {
    let v = on.checked ? days.filter((d) => d.checked).map((d) => d.value).join('') : '';
    if (on.checked && !v) { days.forEach((d) => { d.checked = WORKDAYS.includes(d.value); }); v = WORKDAYS; }
    hidden.value = v;
    box.classList.toggle('on', on.checked);
    if (due) due.hidden = on.checked;
  };
  on.addEventListener('change', sync);
  days.forEach((d) => d.addEventListener('change', () => { if (!days.some((x) => x.checked)) on.checked = false; sync(); }));
  box.querySelectorAll('[data-rep-set]').forEach((b) => b.addEventListener('click', () => { days.forEach((d) => { d.checked = b.dataset.repSet.includes(d.value); }); on.checked = true; sync(); }));
  if (due) due.hidden = on.checked;
}
const STATE_TXT = { done: 'أُنجزت', skip: 'مستبعدة', '': 'لم تُسجَّل' };
/** today on a recurring task: done / not today, and the last days as dots you can correct */
function dayBlock(t, can) {
  if (!isRepeat(t)) return '';
  const t0 = today();
  const on = repeatsOn(t, t0);
  const st = dayState(t, t0);
  const nx = nextRepeat(t, t0);
  const hist = repeatHistory(t, 10, t0).reverse();
  const by = t.days?.[t0]?.by;
  return `<section class="ed-day st-${st || 'due'}${on ? '' : ' off'}">
    <header><span>${icon('repeat')}<b>متكررة</b> · ${esc(repeatLabel(t.repeat))}</span>
      <small>${on ? `اليوم: <b>${st === 'done' ? 'أُنجزت' : st === 'skip' ? 'مستبعدة' : 'مطلوبة'}</b>${st && by && by !== S.me?.name ? ` (${esc(first(by))})` : ''}` : `ليست مطلوبة اليوم${nx ? ` · تعود ${WEEKDAYS[parseISO(nx).getDay()]}` : ''}`}</small></header>
    ${can && on ? `<div class="ed-day-act">
      ${st === 'done' ? `<button type="button" class="btn ghost sm" data-day="">${icon('undo')}لم أنجزها بعد</button>`
        : `<button type="button" class="btn primary sm shine" data-day="done">${icon('check')}أنجزتها اليوم</button>`}
      ${st === 'skip' ? `<button type="button" class="btn ghost sm" data-day="">${icon('undo')}رجّعها مطلوبة</button>`
        : `<button type="button" class="btn ghost sm" data-day="skip" title="لا تُطلب اليوم (إجازة، ظرف، أو لا عمل لها اليوم)">${icon('x')}مستبعدة اليوم</button>`}
    </div>` : ''}
    ${hist.length ? `<ol class="day-dots" aria-label="آخر الأيام">${hist.map((h) => {
      const d = parseISO(h.day);
      const lbl = `${WEEKDAYS[d.getDay()]} ${d.getDate()}: ${STATE_TXT[h.s]}`;
      return `<li><button type="button" class="dd dd-${h.s || 'none'}${h.today ? ' today' : ''}" ${can ? `data-dd="${h.day}"` : 'disabled'} title="${esc(lbl)}${can ? ' · اضغط للتغيير' : ''}" aria-label="${esc(lbl)}"><i></i><small>${h.today ? 'اليوم' : DAY_SHORT[d.getDay()]}</small></button></li>`;
    }).join('')}</ol>` : ''}
    ${hist.length ? `<p class="day-sum">${(() => { const past = hist.filter((h) => h.s !== 'skip'); const done = past.filter((h) => h.s === 'done').length; return `أُنجزت ${done} من ${past.length} يوماً مطلوباً${hist.some((h) => h.s === 'skip') ? ` · استُبعد ${hist.filter((h) => h.s === 'skip').length}` : ''}`; })()}</p>` : ''}
  </section>`;
}
function repaintDay(panel, t) {
  const box = panel?.querySelector('[data-dayblock]');
  if (box) box.innerHTML = dayBlock(t, canEdit(t));
}

/* ------------------------------------------------------------------ project, parent and subtasks */
const short = (s, n = 60) => { const v = String(s || ''); return v.length > n ? `${v.slice(0, n - 1)}…` : v; };
const projOpts = (cur) => `<option value="">بدون مشروع</option>${S.projects.filter((p) => !isArchivedProject(p) || p.id === cur).map((p) => `<option value="${esc(p.id)}"${p.id === cur ? ' selected' : ''}>${esc(p.name)}${p.status !== 'نشط' ? ` (${esc(p.status)})` : ''}</option>`).join('')}`;
/** candidate parents: any task except itself and its descendants, at most level 2 so the child stays within 3 levels */
function parentOpts(t, cur) {
  const bad = t?.id ? descendants(t.id) : new Set();
  if (t?.id) bad.add(t.id);
  const list = S.tasks.filter((x) => !bad.has(x.id) && (x.id === cur || depthOf(x) < 3))
    .sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }));
  return `<option value="">بدون (مهمة رئيسية)</option>${list.map((x) => `<option value="${esc(x.id)}"${x.id === cur ? ' selected' : ''}>${esc(x.id)} · ${esc(short(x.title, 50))}</option>`).join('')}`;
}
/** «ضمن: …» line above the title; clickable when we hold the parent task */
function crumb(t, link = true) {
  if (!t.parent) return '';
  const par = S.tasks.find((x) => x.id === t.parent);
  const title = par?.title || t.parentTitle || t.parent;
  return `<p class="ed-crumb">${icon('corner')}<span>ضمن:</span>${par && link
    ? `<button type="button" class="crumb-link" data-goto="${esc(par.id)}"><b class="tid">${esc(par.id)}</b>${esc(short(title, 70))}</button>`
    : `<span class="crumb-ro"><b class="tid">${esc(t.parent)}</b>${esc(short(title, 70))}</span>`}</p>`;
}
function subsBody(t) {
  const can = canEdit(t);
  const sup = isSup();
  const list = subsOf(t);
  const done = list.filter((x) => x.status === 'منجزة').length;
  const pct = list.length ? Math.round((done / list.length) * 100) : 0;
  const full = depthOf(t) >= 3;
  return `<h4>${icon('tree')}المهام الفرعية ${list.length ? `<small>${done}/${list.length}</small>` : ''}
      ${list.length ? `<span class="ck-bar" role="img" aria-label="${pct}٪"><i style="width:${pct}%"></i></span>` : ''}</h4>
    ${list.length ? `<ul class="sub-list">${list.map((x) => {
      const inner = `${statusPill(x.status)}<span class="sub-t">${esc(x.title)}</span>${sup || x.assignee !== t.assignee ? `<span class="sub-who">${esc(first(x.assignee))}</span>` : ''}<span class="sub-due">${x.due ? fmtDate(x.due) : ''}</span>`;
      return `<li class="${x.status === 'منجزة' ? 'done' : ''}">${x.live ? `<button type="button" class="sub-row" data-goto="${esc(x.id)}"><b class="tid">${esc(x.id)}</b>${inner}</button>` : `<div class="sub-row ro-row"><b class="tid">${esc(x.id)}</b>${inner}</div>`}</li>`;
    }).join('')}</ul>` : `<p class="muted small">${can ? 'قسّم العمل إلى مهام فرعية حقيقية لها مسؤول وموعد وحالة.' : 'لا مهام فرعية.'}</p>`}
    ${can && !full ? `<div class="sub-add">
        <input data-sub-title maxlength="300" placeholder="مهمة فرعية جديدة ثم Enter…" aria-label="عنوان المهمة الفرعية">
        <input type="date" data-sub-due aria-label="موعد التسليم" value="${esc(t.due || '')}">
        ${sup ? `<select data-sub-who aria-label="المسؤول">${opts(people(), t.assignee)}</select>` : ''}
        <button type="button" class="btn ghost sm" data-sub-add>${icon('plus')}إضافة</button>
      </div>` : ''}
    ${can && full ? `<p class="muted small">وصلت هذه المهمة إلى المستوى الثالث، فلا تُضاف تحتها مهام فرعية.</p>` : ''}`;
}
function wireSubs(panel, t) {
  const box = panel.querySelector('[data-subs]');
  if (!box) return;
  const live = () => S.tasks.find((x) => x.id === t.id) || t;
  const paint = () => { if (box.isConnected) box.innerHTML = subsBody(live()); };
  const onSync = () => { if (box.isConnected) paint(); else document.removeEventListener('a100:synced', onSync); };
  document.addEventListener('a100:synced', onSync);
  let busy = false;
  const add = async () => {
    const inp = box.querySelector('[data-sub-title]');
    const title = inp.value.trim();
    if (!title) { inp.focus(); return; }
    if (busy) return;
    busy = true;
    const cur = live();
    const task = { title, phase: cur.phase, parent: cur.id, project: cur.project || '', due: box.querySelector('[data-sub-due]')?.value || '' };
    const who = box.querySelector('[data-sub-who]');
    if (who) task.assignee = who.value;
    box.querySelector('[data-sub-add]').disabled = true;
    const r = await act('addTask', { task });
    busy = false;
    if (!r?.task) { const b = box.querySelector('[data-sub-add]'); if (b) b.disabled = false; return; }
    if (!S.tasks.some((x) => x.id === r.task.id)) S.tasks.push(r.task);
    const subs = Array.isArray(cur.subs) ? cur.subs : (cur.subs = []);
    if (!subs.some((x) => x.id === r.task.id)) subs.push({ id: r.task.id, title: r.task.title, assignee: r.task.assignee, status: r.task.status, due: r.task.due });
    toast(`أُضيفت المهمة الفرعية ${r.task.id}`);
    paint();
    hooks.rerender({ soft: true });
    box.querySelector('[data-sub-title]')?.focus();
  };
  box.addEventListener('click', (e) => { if (e.target.closest('[data-sub-add]')) add(); });
  box.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.matches('[data-sub-title]') && !e.isComposing) { e.preventDefault(); add(); }
  });
}

/* ------------------------------------------------------------------ the drawer */
/** open the side panel for one task (read-only unless the user may edit it) */
export function openTask(id) {
  const t = findTask(id);
  if (!t) return;
  const can = canEdit(t);
  const sup = isSup();
  const p = phaseMeta(t.phase);
  const hist = S.activity.filter((a) => a.id === t.id).slice(0, 8);
  openDrawer(`
    <form class="editor" data-task="${esc(t.id)}" style="--c:${p.color}">
      <header class="ed-head">
        <div><span class="tid">${esc(t.id)}</span><span class="phase-chip" style="--c:${p.color}">${esc(p.short)}</span>${t.project ? projChip(t.project) : ''}${isLate(t) ? '<span class="late-tag">متأخرة</span>' : ''}${isRepeat(t) ? `<span class="rep-tag">${icon('repeat')}${esc(repeatLabel(t.repeat))}</span>` : ''}</div>
        <div class="ed-tools">
          ${sup ? `<button type="button" class="icon-btn" data-wa title="ذكّر ${esc(first(t.assignee))} على واتساب" aria-label="تذكير على واتساب">${icon('wa')}</button>`
            : `<button type="button" class="icon-btn" data-share title="شارك المهمة" aria-label="مشاركة المهمة">${icon('share')}</button>`}
          ${S.me ? `<button type="button" class="icon-btn" data-to-note title="أضف ملاحظة خاصة عن هذه المهمة" aria-label="ملاحظة خاصة">${icon('note')}</button>` : ''}
          <button type="button" class="icon-btn" data-to-cal title="أضف موعدها إلى التقويم" aria-label="أضف إلى التقويم">${icon('calendar')}</button>
          <button type="button" class="icon-btn" data-copy-link title="انسخ رابط المهمة" aria-label="نسخ الرابط">${icon('link')}</button>
          <button type="button" class="icon-btn" data-close aria-label="إغلاق">${icon('x')}</button>
        </div>
      </header>
      ${crumb(t)}
      ${t.archived ? `<p class="ed-cancelled ed-archived">${icon('archive')}<span>هذه المهمة <b>مؤرشفة</b>${isArchivedProject(projectOf(t.project)) ? ' مع مشروعها' : ''}: لا تظهر في القوائم ولا اللوحات ولا تُحسب في الإنجاز.</span>${sup ? `<button type="button" class="btn ghost sm" data-unarchive>${icon('undo')}استرجاع من الأرشيف</button>` : ''}</p>` : ''}
      ${t.status === 'ملغاة' && !t.archived ? `<p class="ed-cancelled">${icon('x')}<span>هذه المهمة <b>ملغاة</b>: لا تظهر في اللوحات ولا تُحسب في الإنجاز.</span>${sup ? `<button type="button" class="btn ghost sm" data-restore>${icon('undo')}استرجاع</button>` : ''}</p>` : ''}
      ${!t.assignee && t.status !== 'ملغاة' && !t.archived ? `<p class="ed-open">${icon('hand')}<span>هذه المهمة <b>بانتظار التوزيع</b>${sup ? '. اختر لها مسؤولاً من «المسؤول الرئيسي» أو من صفحة «التوزيع».' : '. سيختار المشرف من ينفّذها.'}</span>${sup ? `<a class="btn ghost sm" href="#/assign">${icon('users')}التوزيع</a>` : ''}</p>` : ''}
      ${can ? `<label class="field big"><span>المهمة</span><textarea name="title" rows="3" required>${esc(t.title)}</textarea></label>`
        : `<h2 class="ed-title">${esc(t.title)}</h2>`}
      <div data-flag>${flagBox(t, can)}</div>
      <div data-dayblock>${dayBlock(t, can)}</div>
      ${supNoteBlock(t, sup)}
      <div data-review>${reviewBar(t)}</div>
      <div class="seg" role="radiogroup" aria-label="الحالة"${isRepeat(t) && t.status !== 'منجزة' ? ' hidden' : ''}>
        ${STATUS.map((s) => `<label class="seg-i st-${s.k}"><input type="radio" name="status" value="${esc(s.name)}"${t.status === s.name ? ' checked' : ''}${can ? '' : ' disabled'}><span><i></i>${s.short}</span></label>`).join('')}
      </div>
      <div class="ed-grid">
        <label class="field"><span>المسؤول الرئيسي</span>${sup
          ? `<select name="assignee">${whoOpts(t.assignee)}</select>`
          : t.assignee ? `<div class="ro who">${personBadge(t.assignee, t.role, 'xs')}${esc(t.assignee)}</div>` : `<div class="ro who">${icon('hand')}بانتظار التوزيع</div>`}</label>
        <label class="field"><span>المرحلة</span>${can ? `<select name="phase">${opts(phases(), t.phase)}</select>` : `<div class="ro">${esc(t.phase)}</div>`}</label>
        <label class="field"${isRepeat(t) ? ' hidden' : ''}><span>موعد التسليم</span>${can ? `<input type="date" name="due" value="${esc(t.due)}">` : `<div class="ro">${fmtDate(t.due, true)} · ${relDue(t)}</div>`}</label>
        <label class="field"><span>موعد النشر</span>${can ? `<input type="date" name="publish" value="${esc(t.publish)}">` : `<div class="ro">${fmtDate(t.publish, true)}</div>`}</label>
        <label class="field"><span>الأولوية</span>${can ? `<select name="priority">${opts(priorities(), t.priority)}</select>` : `<div class="ro">${esc(t.priority || '—')}</div>`}</label>
        <label class="field"><span>يحتاج إلى (اعتماد/مورد)</span>${can ? `<input name="needs" value="${esc(t.needs)}">` : `<div class="ro">${esc(t.needs || '—')}</div>`}</label>
        ${sup ? `<label class="field"><span>${icon('folder')}المشروع</span><select name="project">${projOpts(t.project || '')}</select></label>
        <label class="field"><span>${icon('tree')}مهمة رئيسية</span><select name="parent">${parentOpts(t, t.parent || '')}</select></label>` : ''}
      </div>
      ${repeatPick(t.repeat, can)}
      <label class="field"><span>${icon('link')}رابط التسليم</span>${can
        ? `<span class="link-row"><input type="url" name="link" dir="ltr" placeholder="https://drive.google.com/…" value="${esc(t.link || '')}">${t.link ? `<a class="icon-btn" href="${esc(t.link)}" target="_blank" rel="noopener" title="فتح الرابط" aria-label="فتح الرابط">${icon('external')}</a>` : ''}</span>`
        : `<div class="ro">${t.link ? linkify(t.link) : '—'}</div>`}</label>
      <section class="ck" data-ck>${ckBody(t, can)}</section>
      <section class="ck subs" data-subs>${subsBody(t)}</section>
      ${withBlock(t, sup)}
      <label class="field"><span>ملاحظات</span>${can
        ? `<textarea name="notes" rows="3" placeholder="مثال: نسخة أولى في مجلد الحملة، بانتظار اعتماد الألوان">${esc(t.notes)}</textarea>`
        : `<div class="ro notes">${t.notes ? linkify(t.notes) : '—'}</div>`}</label>
      ${can ? `<button type="button" class="btn ghost sm help-btn" data-flag-btn${t.flag ? ' hidden' : ''}>${icon('hand')}أحتاج مساعدة / أبلغ عن تعثّر</button>` : ''}
      ${!can ? `<p class="ro-note">${icon('lock')}${S.me?.role === 'client' ? 'حساب العميل للعرض فقط.' : 'تعدّل مهامك فقط، والمشرف يعدّل الكل.'}</p>` : ''}
      ${chatBlock(t, can)}
      ${hist.length ? `<section class="ed-hist"><h4>${icon('history')}سجل المهمة</h4><ol>${hist.map((a) => `<li><b>${esc(a.by)}</b> ${esc(describeActivity(a))}<small>${timeAgo(a.at)}</small></li>`).join('')}</ol></section>` : ''}
      ${can ? `<footer class="ed-foot">
        <button class="btn primary shine" type="submit">${icon('check')}حفظ</button>
        <button class="btn ghost" type="button" data-close>إغلاق</button>
        ${sup && !t.archived ? `<button class="btn ghost push" type="button" data-archive title="تختفي من كل القوائم وتبقى محفوظة في «الأرشيف»">${icon('archive')}أرشفة</button>` : ''}
        ${sup && t.status !== 'ملغاة' ? `<button class="btn ghost${t.archived ? ' push' : ''}" type="button" data-cancel title="تبقى في السجل ولا تُحسب في الإنجاز">${icon('x')}إلغاء المهمة</button>` : ''}
        ${sup ? `<button class="btn danger ghost${t.archived && t.status === 'ملغاة' ? ' push' : ''}" type="button" data-delete>${icon('trash')}حذف</button>` : ''}
      </footer>` : ''}
    </form>`, (panel) => {
    const form = $(panel, 'form');
    $(panel, '[data-delete]')?.addEventListener('click', async () => {
      if (await confirmBox('حذف المهمة', `ستُحذف المهمة ${t.id} ومحادثتها نهائياً.`, 'حذف', true)) {
        if (await removeTask(t.id)) closeDrawer();
      }
    });
    $(panel, '[data-cancel]')?.addEventListener('click', async () => {
      if (!(await confirmBox('إلغاء المهمة', `تُنقل ${t.id} إلى «الملغاة»: تبقى محفوظة بسجلها ومحادثتها، ولا تظهر في اللوحات ولا تُحسب في الإنجاز. تقدر تسترجعها في أي وقت من صفحة «التوزيع».`, 'إلغاء المهمة'))) return;
      const prev = t.status;
      if (await saveTask(t.id, { status: 'ملغاة' }, { quiet: true })) {
        closeDrawer();
        toast(`${t.id} أُلغيت`, 'info', 6000, { label: 'تراجع', run: () => saveTask(t.id, { status: prev }, { quiet: true }) });
      }
    });
    $(panel, '[data-restore]')?.addEventListener('click', async () => {
      if (await saveTask(t.id, { status: 'لم تبدأ' }, { quiet: true })) { toast(`${t.id} عادت إلى العمل`); openTask(t.id); }
    });
    $(panel, '[data-archive]')?.addEventListener('click', async () => {
      const subs = subsOf(t).length;
      if (!(await confirmBox('أرشفة المهمة', `تُنقل ${t.id}${subs ? ` ومهامها الفرعية (${subs})` : ''} إلى الأرشيف: تختفي من كل القوائم واللوحات والإحصاءات، وتبقى محفوظة بسجلها ومحادثتها. تسترجعها في أي وقت من صفحة «الأرشيف».`, 'أرشفة'))) return;
      if (await archiveItem('task', t.id, true)) {
        closeDrawer();
        toast(`أُرشفت ${t.id}`, 'info', 6000, { label: 'تراجع', run: () => archiveItem('task', t.id, false) });
      }
    });
    $(panel, '[data-unarchive]')?.addEventListener('click', async () => {
      if (await archiveItem('task', t.id, false)) { toast(`${t.id} عادت من الأرشيف`); if (findTask(t.id)) openTask(t.id); else closeDrawer(); }
    });
    wireChat(panel, t);
    wireChecklist(panel, t);
    wireRepeat(form);
    wireSubs(panel, t);
    // keep the main assignee out of the participants list
    form.querySelector('select[name=assignee]')?.addEventListener('change', (e) => {
      form.querySelectorAll('.co-pick .chip').forEach((c) => {
        const box = c.querySelector('input');
        const main = box.value === e.target.value;
        c.classList.toggle('main', main); box.disabled = main; if (main) box.checked = false;
      });
    });
    // status buttons save at once: the most common edit is one click
    form.querySelectorAll('input[name=status]').forEach((r) => r.addEventListener('change', () => setStatus(t, r.value, panel, r.closest('.seg-i'))));
    form.addEventListener('click', async (e) => {
      const b = e.target;
      const go = b.closest('[data-goto]');
      if (go) { if (S.tasks.some((x) => x.id === go.dataset.goto)) openTask(go.dataset.goto); return; }
      if (b.closest('[data-approve]')) { setStatus(t, 'منجزة', panel, b.closest('button')); return; }
      const dy = b.closest('[data-day]');
      if (dy) {
        const prev = dayState(t);
        const st = dy.dataset.day;
        if (st === 'done') burstFrom(dy);
        if (await setDay(t.id, st, { quiet: true })) {
          repaintDay(panel, t);
          toast(st === 'done' ? `${t.id}: أُنجزت اليوم 🎉` : st === 'skip' ? `${t.id}: مستبعدة اليوم` : `${t.id}: رجعت مطلوبة اليوم`, st === 'done' ? 'gold' : 'ok', 5000,
            { label: 'تراجع', run: () => setDay(t.id, prev, { quiet: true }).then(() => repaintDay(panel, t)) });
        }
        return;
      }
      const dd = b.closest('[data-dd]');
      if (dd) {
        // a past day: not recorded → done → not required → not recorded
        const day = dd.dataset.dd;
        const nxt = { '': 'done', done: 'skip', skip: '' }[dayState(t, day)];
        if (await setDay(t.id, nxt, { day, quiet: true })) repaintDay(panel, t);
        return;
      }
      if (b.closest('[data-return]')) {
        const note = await modal({
          title: `طلب تعديل على ${t.id}`,
          body: `<p class="muted">تعود المهمة إلى «قيد التنفيذ» ويصل ${esc(first(t.assignee))} تنبيه بملاحظتك.</p><label class="field"><span>ما المطلوب تعديله؟</span><textarea name="note" rows="3" placeholder="مثال: كبّروا الشعار وغيّروا لون الخلفية للنسخة الرأسية">${esc(t.supNote || '')}</textarea></label>`,
          actions: [{ label: 'أعدها للتعديل', primary: true, validate: (f) => (f.note.value.trim() ? '' : 'اكتب المطلوب'), value: (f) => f.note.value.trim() }, { label: 'إلغاء', value: null }],
        });
        if (!note) return;
        await saveTask(t.id, { status: 'قيد التنفيذ', supNote: note }, { quiet: true });
        const sn = panel.querySelector('textarea[name=supNote]');
        if (sn) sn.value = note;
        repaintStatus(panel, t);
        toast(`أُعيدت ${t.id} للتعديل`);
        return;
      }
      if (b.closest('[data-flag-btn]')) {
        const reason = await modal({
          title: 'أحتاج مساعدة',
          body: `<p class="muted">يصل المشرفين تنبيه فوري، وتظهر المهمة كـ«متعثّرة» حتى تُحل.</p><label class="field"><span>ما الذي يعيقك؟</span><textarea name="r" rows="3" maxlength="300" placeholder="مثال: بانتظار صور الأرشيف من إدارة الإعلام"></textarea></label>`,
          actions: [{ label: 'أرسل للمشرفين', primary: true, validate: (f) => (f.r.value.trim() ? '' : 'اكتب السبب باختصار'), value: (f) => f.r.value.trim() }, { label: 'إلغاء', value: null }],
        });
        if (!reason) return;
        if (await saveTask(t.id, { flag: reason }, { quiet: true })) { repaintStatus(panel, t); toast('وصل المشرفين تنبيه، وسيتواصلون معك'); }
        return;
      }
      if (b.closest('[data-unflag]')) {
        if (await saveTask(t.id, { flag: '' }, { quiet: true })) { repaintStatus(panel, t); toast('رُفعت علامة التعثّر'); }
        return;
      }
      if (b.closest('[data-wa]')) {
        const ph = (await phones())[t.assignee] || '';
        if (!ph) toast(`لا يوجد رقم لـ${first(t.assignee)} بعد. أضفه من صفحة «المتابعة». سيُفتح واتساب لتختار المحادثة.`, 'info', 6000);
        openWA(ph, taskMessage(t));
        adminCall('logReminder', { name: t.assignee, via: 'واتساب', text: `${t.id}` }).catch(() => {});
        return;
      }
      if (b.closest('[data-share]')) {
        const text = shareText(t);
        if (navigator.share && matchMedia('(pointer: coarse)').matches) { navigator.share({ title: `${t.id}`, text }).catch(() => {}); } else openWA('', text);
        return;
      }
      if (b.closest('[data-to-note]')) { document.dispatchEvent(new CustomEvent('a100:note', { detail: { taskId: t.id } })); return; }
      if (b.closest('[data-to-cal]')) {
        const ev = tasksToEvents([t]);
        if (!ev.length) { toast('حدّد موعد التسليم أولاً', 'info'); return; }
        saveFile(`${t.id}.ics`, buildICS(ev, `مهمة ${t.id}`), 'text/calendar');
        return;
      }
      if (b.closest('[data-copy-link]')) {
        try { await navigator.clipboard.writeText(taskURL(t.id)); toast('نُسخ رابط المهمة'); } catch { toast(taskURL(t.id), 'info', 8000); }
      }
    });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = new FormData(form);
      const patch = {};
      ['title', 'phase', 'due', 'publish', 'priority', 'needs', 'notes', 'assignee', 'supNote', 'link', 'project', 'parent', 'repeat'].forEach((k) => { if (f.has(k)) patch[k] = String(f.get(k)).trim(); });
      if (patch.repeat) delete patch.due; // a recurring task has no due date
      if (f.has('with_on')) patch.with = f.getAll('with').filter((n) => n !== (patch.assignee || t.assignee)).join('، ');
      if ('title' in patch && !patch.title) return;
      if (patch.link && !/^https?:\/\//i.test(patch.link)) { toast('رابط التسليم يجب أن يبدأ بـ https://', 'err'); return; }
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
  const par = preset.parent ? S.tasks.find((t) => t.id === preset.parent) : null;
  const proj = preset.project ?? par?.project ?? '';
  const guess = preset.phase || par?.phase || (S.tasks.filter((t) => t.due >= t0).sort((a, b) => (a.due < b.due ? -1 : 1))[0]?.phase) || P[0];
  openDrawer(`
    <form class="editor new">
      <header class="ed-head"><div><span class="tid">${icon('plus')}${preset.parent ? 'مهمة فرعية جديدة' : 'مهمة جديدة'}</span>${proj ? projChip(proj, { link: false }) : ''}</div><button type="button" class="icon-btn" data-close aria-label="إغلاق">${icon('x')}</button></header>
      ${preset.parent ? `${crumb({ parent: preset.parent, parentTitle: par?.title || '' }, false)}<input type="hidden" name="parent" value="${esc(preset.parent)}">` : ''}
      <label class="field big"><span>المهمة</span><textarea name="title" rows="3" required placeholder="مثال: تصميم بطاقة تهنئة اليوم الوطني للمنصات" autofocus></textarea></label>
      <div class="ed-grid">
        <label class="field"><span>المسؤول</span>${sup ? `<select name="assignee">${whoOpts(preset.open ? '' : preset.assignee || par?.assignee || S.me.name)}</select>`
          : `<div class="ro who">${personBadge(S.me.name, S.me.title, 'xs')}${esc(S.me.name)}</div><span class="check sm"><input type="checkbox" name="open" value="1" id="new-open"><label for="new-open">بلا مسؤول: أرسلها للمشرف ليوزّعها</label></span>`}</label>
        <label class="field"><span>المرحلة</span><select name="phase">${opts(P, guess)}</select></label>
        <label class="field"><span>موعد التسليم</span><input type="date" name="due" value="${esc(preset.due || par?.due || '')}"></label>
        <label class="field"><span>موعد النشر</span><input type="date" name="publish"></label>
        <label class="field"><span>الأولوية</span><select name="priority">${opts(priorities(), '2 - مهمة')}</select></label>
        ${sup && !preset.parent ? `<label class="field"><span>${icon('folder')}المشروع</span><select name="project">${projOpts(proj)}</select></label>`
          : `<input type="hidden" name="project" value="${esc(proj)}">`}
        ${sup && !preset.parent ? `<label class="field"><span>${icon('tree')}مهمة رئيسية</span><select name="parent">${parentOpts(null, '')}</select></label>` : ''}
        <label class="field"><span>قائمة تحقق جاهزة</span><select name="tpl"><option value="">بدون</option>${Object.keys(TEMPLATES).map((k) => `<option>${k}</option>`).join('')}</select></label>
      </div>
      ${repeatPick(preset.repeat || '')}
      <label class="field"><span>يحتاج إلى (اعتماد/مورد)</span><input name="needs" placeholder="—"></label>
      ${sup ? withBlock({ assignee: preset.assignee || par?.assignee || S.me.name, with: '' }, true) : ''}
      <label class="field"><span>ملاحظات</span><textarea name="notes" rows="2"></textarea></label>
      ${sup ? supNoteBlock({ supNote: '' }, true) : ''}
      <p class="hint">${icon('bell')}تأخذ المهمة رقماً تلقائياً حسب المرحلة، ويصل المسؤول تنبيه بها فوراً.${sup ? ' اتركها «بلا مسؤول» لتوزّعها لاحقاً من صفحة «التوزيع».' : ''}</p>
      <footer class="ed-foot"><button class="btn primary shine" type="submit">${icon('plus')}إضافة المهمة</button><button class="btn ghost" type="button" data-close>إلغاء</button></footer>
    </form>`, (panel) => {
    const form = $(panel, 'form');
    wireRepeat(form);
    form.querySelector('select[name=assignee]')?.addEventListener('change', (e) => {
      form.querySelectorAll('.co-pick .chip').forEach((c) => {
        const box = c.querySelector('input');
        const main = box.value === e.target.value;
        c.classList.toggle('main', main); box.disabled = main; if (main) box.checked = false;
      });
    });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      const f = Object.fromEntries(fd);
      delete f.with_on;
      const tpl = f.tpl;
      delete f.tpl;
      f.with = fd.getAll('with').join('، ');
      if (!String(f.title || '').trim()) { form.title.focus(); return; }
      const btn = form.querySelector('[type=submit]');
      btn.disabled = true;
      if (f.open) f.open = true;
      if (f.repeat) { f.due = ''; f.status = 'قيد التنفيذ'; }
      const t = await createTask({ ...f, title: f.title.trim(), status: f.status || 'لم تبدأ', ...(tpl ? { checklist: TEMPLATES[tpl].map((x) => ({ t: x, d: false })) } : {}) });
      btn.disabled = false;
      if (t) closeDrawer();
    });
  });
}

function $(root, s) { return root.querySelector(s); }
