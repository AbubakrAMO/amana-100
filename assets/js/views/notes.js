// «ملاحظاتي»: private notes. Only their owner can read them (the server checks the owner on every call).
// Kept on this device too, so they open instantly and can be written offline.
import { S, store } from '../state.js';
import { api } from '../api.js';
import { CONFIG } from '../config.js';
import { esc, linkify, timeAgo, fmtDate, today, isoOf } from '../util.js';
import { icon } from '../icons.js';
import { modal, toast, confirmBox } from '../ui.js';
import { uid, outbox, kv } from '../outbox.js';
import { burstFrom, buzz } from '../celebrate.js';

export const NOTE_COLORS = [
  ['', 'بدون'], ['gold', 'ذهبي'], ['teal', 'فيروزي'], ['blue', 'أزرق'], ['coral', 'مرجاني'], ['violet', 'بنفسجي'],
];
const KEY = () => `a100.notes.${S.me?.name || ''}`;
let notes = null; // [{ id, text, taskId, pinned, done, color, remindAt, reminded, at, updatedAt }]
let filter = { q: '', show: 'open', color: '' };
let loading = null;
const call = (action, payload = {}) => api.call(action, { token: S.token, ...payload });

/* ------------------------------------------------------------------ data */
let loadedAt = 0;
export async function loadNotes(force = false) {
  if (!S.token) return [];
  if (!notes) notes = store.read(KEY(), null);
  if (loading) return loading;
  if (!force && notes && Date.now() - loadedAt < 60000) return notes;
  loadedAt = Date.now();
  loading = (async () => {
    try {
      await flushNotes();
      const r = await call('notes');
      const pending = new Set((await outbox.all().catch(() => [])).filter((x) => x.kind === 'note').map((x) => x.body.note.id));
      const local = new Map((notes || []).filter((n) => pending.has(n.id)).map((n) => [n.id, n]));
      notes = r.notes.map((n) => local.get(n.id) || n);
      local.forEach((n, id) => { if (!notes.some((x) => x.id === id)) notes.unshift(n); });
      store.write(KEY(), notes);
    } catch { notes ||= []; } finally { loading = null; }
    return notes;
  })();
  return loading;
}

/** save one note: instant locally, then to the server (queued if offline) */
export async function putNote(patch) {
  notes ||= store.read(KEY(), []) || [];
  const now = new Date().toISOString();
  let n = notes.find((x) => x.id === patch.id);
  if (!n) {
    n = { id: patch.id || uid('n'), text: '', taskId: '', pinned: false, done: false, color: '', remindAt: '', reminded: false, at: now };
    notes.unshift(n);
  }
  Object.assign(n, patch, { updatedAt: now });
  if ('remindAt' in patch) n.reminded = false;
  if (patch.deleted) notes = notes.filter((x) => x.id !== n.id);
  store.write(KEY(), notes);
  const body = { note: { id: n.id, ...patch } };
  try {
    const r = await call('saveNote', body);
    if (!patch.deleted) Object.assign(n, r.note);
    store.write(KEY(), notes);
  } catch (e) {
    if (e.code !== 'offline') { toast(e.message, 'err'); return n; }
    await outbox.add({ id: uid('o'), kind: 'note', action: 'saveNote', body, at: Date.now(), label: 'ملاحظة', owner: S.me?.name || '' });
    // the service worker can send it in the background once the connection is back
    kv.set('conf', { url: CONFIG.SUPABASE_URL.replace(/\/+$/, ''), key: CONFIG.SUPABASE_KEY }).catch(() => {});
    kv.set('token', S.token).catch(() => {});
    kv.set('owner', S.me?.name || '').catch(() => {});
    navigator.serviceWorker?.ready.then((reg) => reg.sync?.register('a100-outbox')).catch(() => {});
  }
  return n;
}

/** send notes written offline (tasks and messages from the phone app are sent by the app itself) */
export async function flushNotes() {
  const items = (await outbox.all().catch(() => [])).filter((x) => x.kind === 'note' && (!x.owner || x.owner === S.me?.name));
  for (const it of items) {
    try { await call(it.action, it.body); await outbox.del(it.id); } catch (e) { if (e.code === 'offline') return; await outbox.del(it.id); }
  }
}

/* ------------------------------------------------------------------ editor */
const pad = (n) => String(n).padStart(2, '0');
const localInput = (iso) => { if (!iso) return ''; const d = new Date(iso); return `${isoOf(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
/** quick reminder chips */
export function remindChoices() {
  const d = new Date();
  const at = (days, h, m = 0) => { const x = new Date(d); x.setDate(x.getDate() + days); x.setHours(h, m, 0, 0); return x; };
  const inHour = new Date(Date.now() + 3600e3);
  const eve = at(0, 18);
  return [
    ['بعد ساعة', inHour],
    ...(eve > d ? [['هذا المساء 6م', eve]] : []),
    ['غداً 9ص', at(1, 9)],
    ['بعد يومين', at(2, 9)],
  ].map(([l, x]) => [l, x.toISOString()]);
}
export const fmtRemind = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  const day = isoOf(d) === today() ? 'اليوم' : fmtDate(isoOf(d), true);
  return `${day} ${d.toLocaleTimeString('ar-SA-u-nu-latn', { hour: 'numeric', minute: '2-digit' })}`;
};

/** new (or edit) note in a dialog; preset: { taskId, text } */
export async function quickNote(preset = {}) {
  if (!S.token) return null;
  const n = preset.id ? (notes || []).find((x) => x.id === preset.id) : null;
  const cur = n || { text: preset.text || '', taskId: preset.taskId || '', color: '', remindAt: '', pinned: false };
  const tasks = S.tasks.filter((t) => t.status !== 'منجزة' || t.id === cur.taskId);
  const res = await modal({
    title: n ? 'تعديل الملاحظة' : 'ملاحظة خاصة جديدة',
    body: `<p class="muted small">${icon('lock')} لا يراها أحد غيرك، ولا حتى المشرفون.</p>
      <label class="field"><span>الملاحظة</span><textarea name="text" rows="5" maxlength="4000" placeholder="فكرة، رقم مورد، خطوة لا تنساها…">${esc(cur.text)}</textarea></label>
      <div class="ed-grid">
        <label class="field"><span>مرتبطة بمهمة</span><select name="taskId"><option value="">بدون</option>${tasks.map((t) => `<option value="${esc(t.id)}"${t.id === cur.taskId ? ' selected' : ''}>${esc(t.id)} · ${esc(t.title.slice(0, 50))}</option>`).join('')}</select></label>
        <label class="field"><span>ذكّرني في</span><input type="datetime-local" name="remindAt" value="${localInput(cur.remindAt)}"></label>
      </div>
      <div class="chips remind-chips">${remindChoices().map(([l, v]) => `<button type="button" class="qchip" data-at="${v}">${icon('clock')}${l}</button>`).join('')}</div>
      <fieldset class="field"><span>اللون</span><div class="swatches">${NOTE_COLORS.map(([k, l]) => `<label class="sw sw-${k || 'none'}" title="${l}"><input type="radio" name="color" value="${k}"${(cur.color || '') === k ? ' checked' : ''}><span class="sr">${l}</span></label>`).join('')}</div></fieldset>
      <label class="tog"><input type="checkbox" name="pinned"${cur.pinned ? ' checked' : ''}><span>تثبيت في الأعلى</span></label>`,
    actions: [
      { label: n ? 'حفظ' : 'إضافة الملاحظة', primary: true, validate: (f) => (f.text.value.trim() ? '' : 'اكتب الملاحظة أولاً'),
        value: (f) => ({ text: f.text.value.trim(), taskId: f.taskId.value, remindAt: f.remindAt.value ? new Date(f.remindAt.value).toISOString() : '', color: f.color.value, pinned: f.pinned.checked }) },
      { label: 'إلغاء', value: null },
    ],
    onMount: (d) => {
      d.querySelector('.remind-chips').addEventListener('click', (e) => {
        const b = e.target.closest('[data-at]');
        if (b) d.querySelector('[name=remindAt]').value = localInput(b.dataset.at);
      });
    },
  });
  if (!res) return null;
  const minute = (iso) => (iso ? Math.floor(new Date(iso).getTime() / 60000) : 0);
  const same = (k, v) => (k === 'remindAt' ? minute(v) === minute(n[k]) : String(v) === String(n[k] ?? ''));
  const patch = n ? Object.fromEntries(Object.entries(res).filter(([k, v]) => !same(k, v))) : res;
  if (n && !Object.keys(patch).length) return n;
  const saved = await putNote({ ...(n ? { id: n.id } : {}), ...patch });
  toast(n ? 'حُفظت الملاحظة' : `أُضيفت الملاحظة${res.remindAt ? ` · تذكير ${fmtRemind(res.remindAt)}` : ''}`);
  document.dispatchEvent(new CustomEvent('redraw'));
  return saved;
}

/* ------------------------------------------------------------------ page */
const matches = (n) => {
  const q = filter.q.trim();
  return (filter.show === 'all' || (filter.show === 'open' ? !n.done : filter.show === 'done' ? n.done : filter.show === 'remind' ? !!n.remindAt && !n.done : true))
    && (!filter.color || n.color === filter.color)
    && (!q || `${n.text} ${n.taskId}`.includes(q));
};
function card(n) {
  const t = n.taskId ? S.tasks.find((x) => x.id === n.taskId) : null;
  const due = n.remindAt && !n.done ? new Date(n.remindAt) : null;
  const overdue = due && due < new Date();
  return `<article class="note-card c-${n.color || 'none'}${n.done ? ' done' : ''}${n.pinned ? ' pinned' : ''}" data-note="${esc(n.id)}">
    <header>
      <label class="nc-done" title="${n.done ? 'إرجاعها' : 'تمت'}"><input type="checkbox" data-n-done${n.done ? ' checked' : ''}><span></span></label>
      ${n.pinned ? `<span class="nc-pin" title="مثبّتة">${icon('tack')}</span>` : ''}
      <span class="nc-tools">
        <button type="button" class="icon-btn sm" data-n-pin title="${n.pinned ? 'إلغاء التثبيت' : 'تثبيت'}" aria-label="تثبيت">${icon('tack')}</button>
        <button type="button" class="icon-btn sm" data-n-edit title="تعديل" aria-label="تعديل">${icon('edit')}</button>
        <button type="button" class="icon-btn sm" data-n-del title="حذف" aria-label="حذف">${icon('trash')}</button>
      </span>
    </header>
    <p>${linkify(n.text)}</p>
    <footer>
      ${t ? `<button type="button" class="nc-task" data-open="${esc(t.id)}">${icon('target')}${esc(t.id)} · ${esc(t.title.slice(0, 36))}</button>` : ''}
      ${due ? `<span class="nc-rem${overdue ? ' due' : ''}">${icon('clock')}${fmtRemind(n.remindAt)}</span>` : ''}
      <small>${timeAgo(n.updatedAt || n.at)}</small>
    </footer>
  </article>`;
}
function body() {
  if (notes == null) return '<div class="loading"><span class="spinner"></span></div>';
  const list = notes.filter(matches).sort((a, b) => (b.pinned - a.pinned) || ((b.updatedAt || b.at) > (a.updatedAt || a.at) ? 1 : -1));
  if (!notes.length) {
    return `<div class="notes-empty rv">${icon('note')}<h3>مساحتك الخاصة</h3><p>دوّن أفكارك وأرقام الموردين وما لا تريد نسيانه. لا يراها أحد غيرك، ويمكنك ضبط تذكير يصلك على جوالك.</p><button class="btn primary shine" data-n-new>${icon('plus')}أول ملاحظة</button></div>`;
  }
  return list.length ? `<div class="notes-grid">${list.map(card).join('')}</div>` : `<p class="muted center">لا ملاحظات تطابق البحث.</p>`;
}
function counts() {
  const all = notes || [];
  return { open: all.filter((n) => !n.done).length, done: all.filter((n) => n.done).length, remind: all.filter((n) => n.remindAt && !n.done).length, all: all.length };
}

/** undo a delete: put the note back as it was (without re-arming a reminder that already fired) */
export async function restoreNote(n) {
  notes = [n, ...(notes || []).filter((x) => x.id !== n.id)];
  store.write(KEY(), notes);
  try { await call('saveNote', { note: { id: n.id, deleted: false } }); } catch (e) { toast(e.message, 'err'); }
}

let offKeys = null;
export const notesView = {
  title: 'ملاحظاتي',
  private: true,
  render() {
    const c = counts();
    const tab = (k, l) => `<button type="button" class="tab${filter.show === k ? ' on' : ''}" data-n-show="${k}">${l}<b>${c[k]}</b></button>`;
    return `<section class="page-head"><div class="wrap ph-in">
        <div><span class="eyebrow"><b>${icon('lock')}</b>خاص بك</span><h1>ملاحظاتي</h1><p>لا يراها أحد غيرك. تعمل بلا إنترنت على الجوال، وتُحفظ عند الاتصال.</p></div>
        <button class="btn primary shine" data-n-new>${icon('plus')}ملاحظة جديدة <kbd>N</kbd></button>
      </div></section>
      <div class="wrap">
        <div class="toolbar notes-bar">
          <label class="search">${icon('search')}<input type="search" data-n-q placeholder="ابحث في ملاحظاتك" value="${esc(filter.q)}"></label>
          <div class="tabs">${tab('open', 'مفتوحة')}${tab('remind', 'بتذكير')}${tab('done', 'تمت')}${tab('all', 'الكل')}</div>
          <div class="swatches sm">${NOTE_COLORS.map(([k, l]) => `<button type="button" class="sw sw-${k || 'none'}${filter.color === k ? ' on' : ''}" data-n-color="${k}" title="${k ? l : 'كل الألوان'}" aria-label="${k ? l : 'كل الألوان'}"></button>`).join('')}</div>
        </div>
        <form class="note-quick rv" data-n-quick>
          <textarea name="text" rows="1" maxlength="4000" placeholder="اكتب ملاحظة سريعة ثم Enter…" aria-label="ملاحظة سريعة"></textarea>
          <button class="btn primary sm" type="submit">${icon('plus')}حفظ</button>
        </form>
        <div data-n-body>${body()}</div>
      </div>`;
  },
  mount(root) {
    if (notes == null || !notes.length) loadNotes().then(() => paint(root));
    else loadNotes(true).then(() => paint(root));
    const onKey = (e) => {
      if (e.code === 'KeyN' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) && !document.querySelector('dialog[open]') && !e.ctrlKey && !e.metaKey) {
        e.preventDefault(); e.stopImmediatePropagation(); quickNote();
      }
    };
    offKeys?.();
    document.addEventListener('keydown', onKey, true);
    offKeys = () => { document.removeEventListener('keydown', onKey, true); offKeys = null; };
    const quick = root.querySelector('[data-n-quick]');
    const ta = quick.querySelector('textarea');
    ta.addEventListener('input', () => { ta.style.height = 'auto'; ta.style.height = `${Math.min(200, ta.scrollHeight)}px`; });
    ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); quick.requestSubmit(); } });
    quick.addEventListener('submit', async (e) => {
      e.preventDefault();
      const text = ta.value.trim();
      if (!text) return;
      ta.value = '';
      ta.style.height = 'auto';
      await putNote({ text });
      paint(root);
    });
    root.addEventListener('input', (e) => {
      if (e.target.matches('[data-n-q]')) { filter.q = e.target.value; root.querySelector('[data-n-body]').innerHTML = body(); }
    });
    root.addEventListener('change', async (e) => {
      const done = e.target.closest('[data-n-done]');
      if (!done) return;
      const id = done.closest('[data-note]').dataset.note;
      if (done.checked) { burstFrom(done, { count: 24, power: 0.5 }); buzz(); }
      await putNote({ id, done: done.checked });
      setTimeout(() => paint(root), done.checked ? 380 : 0);
    });
    root.addEventListener('click', async (e) => {
      const t = e.target;
      if (t.closest('[data-n-new]')) { quickNote(); return; }
      const show = t.closest('[data-n-show]');
      if (show) { filter.show = show.dataset.nShow; paint(root, true); return; }
      const col = t.closest('[data-n-color]');
      if (col) { filter.color = filter.color === col.dataset.nColor ? '' : col.dataset.nColor; paint(root, true); return; }
      const card = t.closest('[data-note]');
      if (!card) return;
      const id = card.dataset.note;
      const n = notes.find((x) => x.id === id);
      if (t.closest('[data-n-pin]')) { await putNote({ id, pinned: !n.pinned }); paint(root); return; }
      if (t.closest('[data-n-edit]')) { await quickNote({ id }); paint(root); return; }
      if (t.closest('[data-n-del]')) {
        if (!(await confirmBox('حذف الملاحظة', 'ستُحذف هذه الملاحظة من كل أجهزتك.', 'حذف', true))) return;
        card.classList.add('leaving');
        await putNote({ id, deleted: true });
        setTimeout(() => paint(root), 260);
        toast('حُذفت الملاحظة', 'ok', 5000, { label: 'تراجع', run: async () => { await restoreNote(n); paint(root); } });
      }
    });
  },
  soft(root) { paint(root); },
  unmount() { offKeys?.(); },
};

function paint(root, head = false) {
  const b = root.querySelector('[data-n-body]');
  if (!b) return;
  b.innerHTML = body();
  const c = counts();
  root.querySelectorAll('[data-n-show]').forEach((x) => { x.classList.toggle('on', x.dataset.nShow === filter.show); x.querySelector('b').textContent = c[x.dataset.nShow]; });
  if (head) root.querySelectorAll('[data-n-color]').forEach((x) => x.classList.toggle('on', filter.color === x.dataset.nColor));
}

/** for «مهامي»: open notes with reminders due soon */
export function upcomingNotes(max = 3) {
  const list = (notes || store.read(KEY(), []) || []).filter((n) => !n.done && n.remindAt).sort((a, b) => (a.remindAt < b.remindAt ? -1 : 1));
  return list.slice(0, max);
}
export const forgetNotes = () => { notes = null; loadedAt = 0; };
// private: drop this browser's copy when its owner signs out (the server keeps them)
document.addEventListener('a100:logout', (e) => {
  if (e.detail?.name) store.write(`a100.notes.${e.detail.name}`, null);
  forgetNotes();
  filter = { q: '', show: 'open', color: '' };
});
