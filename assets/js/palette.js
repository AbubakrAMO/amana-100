// Command palette (Ctrl/⌘ + K): jump to any page, task or person, or run an action.
// Keyboard shortcuts work on Arabic and English layouts (they read the physical key).
import { S, isSup, canAdd } from './state.js';
import { esc, phaseMeta } from './util.js';
import { icon } from './icons.js';
import { modal } from './ui.js';
import { showStart } from './start.js';

const norm = (s) => String(s ?? '').toLowerCase()
  .replace(/[ً-ْـ]/g, '')
  .replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
  .replace(/[٠-٩]/g, (c) => '٠١٢٣٤٥٦٧٨٩'.indexOf(c))
  .replace(/\s+/g, ' ').trim();

const fire = (name, detail) => document.dispatchEvent(new CustomEvent(name, { detail }));
const signed = () => S.scope === 'full' && !!S.token;

function pages() {
  return [
    { t: 'الرئيسية', i: 'home', h: '#/' },
    { t: 'لوحة المهام', i: 'board', h: '#/tasks', when: signed },
    { t: 'مهامي', i: 'target', h: '#/me', when: signed },
    { t: 'ملاحظاتي الخاصة', i: 'note', h: '#/notes', when: signed },
    { t: 'التقويم', i: 'calendar', h: '#/calendar', when: signed },
    { t: 'الخط الزمني', i: 'gantt', h: '#/timeline', when: signed },
    { t: 'التقارير والمؤشرات', i: 'chart', h: '#/reports', when: signed },
    { t: 'الاعتمادات', i: 'flag', h: '#/approvals', when: signed },
    { t: 'الفريق', i: 'users', h: '#/team' },
    { t: 'فضاء الأفكار', i: 'orbit', h: '#/space', when: signed },
    { t: 'التوزيع: مهام وأفكار تنتظر القرار', i: 'hand', h: '#/assign', when: isSup },
    { t: 'الإلهام: أفلام وحملات وهويات', i: 'sparkle', h: '#/inspo', when: signed },
    { t: 'أرشيف الأمانة (Drive)', i: 'archive', h: '#/archive', when: signed },
    { t: 'أرشيف العمل: مهام ومشاريع وأفكار مؤرشفة', i: 'archive', h: '#/archive/work', when: signed },
    { t: 'المتابعة والتذكير (واتساب)', i: 'wa', h: '#/remind', when: isSup },
    { t: 'وضع العرض للأمانة', i: 'screen', h: '#/present', when: signed },
    { t: 'الإعدادات والإشعارات', i: 'sliders', h: '#/settings', when: signed },
    { t: 'الإدارة والصلاحيات', i: 'key', h: '#/admin', when: isSup },
    { t: 'تطبيق الجوال', i: 'phone', h: 'app.html' },
  ];
}
function actions() {
  return [
    { t: 'مهمة جديدة', i: 'plus', run: () => fire('a100:new'), when: canAdd, key: 'N' },
    { t: 'ملاحظة خاصة جديدة', i: 'note', run: () => fire('a100:note'), when: signed },
    { t: 'تعميم للفريق', i: 'mega', run: () => fire('a100:announce'), when: isSup },
    { t: 'ملخص الفريق على واتساب', i: 'wa', h: '#/remind', when: isSup },
    { t: 'أضف مواعيدي إلى التقويم (.ics)', i: 'calendar', run: () => fire('a100:ics'), when: signed },
    { t: 'تصدير المهام إلى Excel', i: 'download', run: () => fire('a100:csv'), when: signed },
    { t: 'تبديل الوضع الليلي/النهاري', i: 'moon', run: () => document.querySelector('[data-theme-toggle]')?.click() },
    { t: 'اختصارات لوحة المفاتيح', i: 'keyboard', run: () => showHelp(), key: '?' },
    { t: 'جولة تعريفية: شرح كل الميزات', i: 'help', run: () => document.dispatchEvent(new Event('a100:tour')), when: signed },
    { t: 'ابدأ هنا: خطوات تجهيز حسابك', i: 'target', run: () => { showStart(S.me?.name); if (location.hash === '#/me') document.dispatchEvent(new Event('redraw')); else location.hash = '#/me'; }, when: signed },
    { t: 'تسجيل الخروج', i: 'logout', run: () => document.querySelector('[data-logout]')?.click(), when: signed },
  ];
}

function search(q) {
  const P = pages().filter((p) => !p.when || p.when()).map((p) => ({ ...p, k: 'صفحة' }));
  const A = actions().filter((a) => !a.when || a.when()).map((a) => ({ ...a, k: 'إجراء' }));
  const T = signed() ? S.tasks.map((t) => ({ t: `${t.id} · ${t.title}`, sub: `${t.assignee} · ${t.status}`, i: 'target', h: `#/t/${t.id}`, k: 'مهمة', c: phaseMeta(t.phase).color })) : [];
  const M = S.team.map((m) => ({ t: m.name, sub: m.title, i: 'user', h: signed() ? `#/p/${encodeURIComponent(m.name)}` : '#/team', k: 'عضو' }));
  const nq = norm(q);
  if (!nq) return [...A.slice(0, 4), ...P].slice(0, 14);
  const words = nq.split(' ');
  const score = (x) => {
    const s = norm(`${x.t} ${x.sub || ''}`);
    if (norm(x.t).startsWith(nq)) return 4;
    if (s.includes(nq)) return 3;
    if (words.every((w) => s.includes(w))) return 2;
    return 0;
  };
  return [...P, ...A, ...T, ...M].map((x) => [score(x), x]).filter(([s]) => s > 0).sort((a, b) => b[0] - a[0]).slice(0, 16).map(([, x]) => x);
}

let dlg = null;
let sel = 0;
let list = [];

function paint() {
  const ol = dlg.querySelector('ol');
  ol.innerHTML = list.length ? list.map((x, i) => `<li role="option" data-i="${i}" aria-selected="${i === sel}" class="${i === sel ? 'on' : ''}"${x.c ? ` style="--c:${x.c}"` : ''}>
      <span class="pk-ico">${icon(x.i)}</span><span class="pk-t"><b>${esc(x.t)}</b>${x.sub ? `<small>${esc(x.sub)}</small>` : ''}</span><em>${esc(x.k)}</em></li>`).join('')
    : '<li class="pk-empty">لا نتائج. جرّب رقم المهمة (مثل B5) أو اسم عضو.</li>';
  ol.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
}

function run(x) {
  if (!x) return;
  dlg.close();
  if (x.run) setTimeout(x.run, 30);
  else if (x.h?.endsWith('.html')) location.href = x.h;
  else if (x.h) location.hash = x.h;
}

export function openPalette() {
  if (dlg?.open) return;
  dlg = document.createElement('dialog');
  dlg.className = 'palette';
  dlg.innerHTML = `<div class="pk-in">
    <label class="pk-q">${icon('search')}<input type="search" placeholder="ابحث عن صفحة أو مهمة أو عضو، أو اكتب أمراً…" aria-label="بحث سريع" autocomplete="off"><kbd>Esc</kbd></label>
    <ol role="listbox"></ol>
    <footer><span><kbd>↑</kbd><kbd>↓</kbd> تنقّل</span><span><kbd>Enter</kbd> فتح</span><span><kbd>Ctrl</kbd>+<kbd>K</kbd> في أي وقت</span></footer>
  </div>`;
  document.body.append(dlg);
  const input = dlg.querySelector('input');
  const update = () => { list = search(input.value); sel = 0; paint(); };
  input.addEventListener('input', update);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(list.length - 1, sel + 1); paint(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(0, sel - 1); paint(); }
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); run(list[sel]); }
  });
  dlg.addEventListener('click', (e) => {
    const li = e.target.closest('li[data-i]');
    if (li) run(list[+li.dataset.i]);
    else if (e.target === dlg) dlg.close();
  });
  dlg.addEventListener('pointermove', (e) => {
    const li = e.target.closest('li[data-i]');
    if (li && +li.dataset.i !== sel) { sel = +li.dataset.i; dlg.querySelectorAll('li[data-i]').forEach((x, i) => { x.classList.toggle('on', i === sel); x.setAttribute('aria-selected', i === sel); }); }
  });
  dlg.addEventListener('close', () => { dlg.remove(); dlg = null; });
  update();
  dlg.showModal();
  input.focus();
}

export function showHelp() {
  const row = (keys, what) => `<tr><td>${keys.map((k) => `<kbd>${k}</kbd>`).join(' ')}</td><td>${what}</td></tr>`;
  modal({
    title: 'اختصارات لوحة المفاتيح',
    body: `<table class="keys"><tbody>
      ${row(['Ctrl', 'K'], 'البحث السريع والأوامر')}
      ${row(['N'], 'مهمة جديدة')}
      ${row(['/'], 'البحث في لوحة المهام')}
      ${row(['G', 'H'], 'الرئيسية')}
      ${row(['G', 'T'], 'لوحة المهام')}
      ${row(['G', 'M'], 'مهامي')}
      ${row(['G', 'C'], 'التقويم')}
      ${row(['G', 'L'], 'الخط الزمني')}
      ${row(['G', 'R'], 'التقارير')}
      ${row(['G', 'N'], 'ملاحظاتي')}
      ${row(['P'], 'وضع العرض')}
      ${row(['?'], 'هذه القائمة')}
      ${row(['Esc'], 'إغلاق أي نافذة')}
    </tbody></table><p class="muted small">تعمل على لوحة المفاتيح العربية والإنجليزية.</p>`,
  });
}

export function initPalette() {
  let g = 0;
  const GO = { KeyH: '#/', KeyT: '#/tasks', KeyM: '#/me', KeyC: '#/calendar', KeyL: '#/timeline', KeyR: '#/reports', KeyN: '#/notes', KeyA: '#/approvals' };
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyK') { e.preventDefault(); openPalette(); return; }
    const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) || document.activeElement?.isContentEditable;
    if (typing || e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open]')) return;
    if (g && Date.now() - g < 1200 && GO[e.code]) { e.preventDefault(); g = 0; if (GO[e.code] !== '#/' && !signed()) return; location.hash = GO[e.code]; return; }
    g = 0;
    if (e.code === 'KeyG') { g = Date.now(); return; }
    if (e.key === '?' || e.key === '؟') { e.preventDefault(); showHelp(); return; }
    if (e.code === 'KeyN' && canAdd()) { e.preventDefault(); fire('a100:new'); return; }
    if (e.code === 'KeyP' && signed()) { e.preventDefault(); location.hash = '#/present'; }
  });
}
