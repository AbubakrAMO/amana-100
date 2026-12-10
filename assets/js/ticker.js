// «شريط الأخبار»: supervisors post short news for a time window. Urgent = red, important = gold, info = purple.
// Signed-in team members see every live item; public visitors only items marked public.
import { S, store } from './state.js';
import { esc } from './util.js';
import { icon } from './icons.js';

const LABEL = { urgent: 'عاجل', important: 'مهم', info: 'خبر' };
const ICO = { urgent: 'alert', important: 'mega', info: 'news' };
let idx = 0;
let timer = 0;
let clock = 0;

const hidden = () => store.read('a100.tickerHidden', []);
const safeLink = (u) => (/^https?:\/\//i.test(u || '') ? u : '');

/** items live right now (the server filters too; the clock check hides items that expire while the page stays open) */
export function liveItems() {
  const now = Date.now();
  const gone = hidden();
  return (S.announcements || []).filter((a) => (!a.startsAt || Date.parse(a.startsAt) <= now)
    && (!a.endsAt || Date.parse(a.endsAt) > now)
    && (a.level === 'urgent' || !gone.includes(a.id)));
}

const until = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  const sameDay = d.toDateString() === new Date().toDateString();
  const t = d.toLocaleTimeString('ar-SA-u-nu-latn', { hour: 'numeric', minute: '2-digit' });
  return sameDay ? `حتى ${t}` : `حتى ${d.toLocaleDateString('ar-SA-u-nu-latn', { day: 'numeric', month: 'long' })}`;
};

export function paintTicker() {
  const box = document.getElementById('ticker');
  if (!box) return;
  const items = liveItems();
  clearInterval(timer);
  if (!clock) clock = setInterval(paintTicker, 60000);
  if (!items.length) { box.hidden = true; box.innerHTML = ''; document.body.classList.remove('has-ticker'); return; }
  if (idx >= items.length) idx = 0;
  const lvl = items.some((a) => a.level === 'urgent') ? 'urgent' : items[idx].level || 'info';
  box.hidden = false;
  box.dataset.level = lvl;
  document.body.classList.add('has-ticker');
  box.innerHTML = `<div class="wrap tk-in">
    <span class="tk-tag">${icon(ICO[lvl] || 'news')}<b>${LABEL[lvl] || 'خبر'}</b></span>
    <div class="tk-track" aria-live="polite">${items.map((a, i) => `
      <p class="tk-item${i === idx ? ' on' : ''}" data-level="${esc(a.level || 'info')}">
        <span>${esc(a.text)}</span>
        <small>${esc(a.by || '')}${a.endsAt ? ` · ${until(a.endsAt)}` : ''}</small>
        ${safeLink(a.link) ? `<a href="${esc(safeLink(a.link))}" target="_blank" rel="noopener">${icon('external')}فتح</a>` : ''}
      </p>`).join('')}</div>
    ${items.length > 1 ? `<span class="tk-count">${idx + 1}/${items.length}</span>` : ''}
    ${items[idx].level !== 'urgent' ? `<button class="tk-x" type="button" data-tk-hide="${items[idx].id}" aria-label="إخفاء">${icon('x')}</button>` : ''}
  </div>`;
  if (items.length > 1 && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    timer = setInterval(() => {
      const ps = box.querySelectorAll('.tk-item');
      ps[idx]?.classList.remove('on');
      idx = (idx + 1) % ps.length;
      ps[idx]?.classList.add('on');
      const c = box.querySelector('.tk-count');
      if (c) c.textContent = `${idx + 1}/${ps.length}`;
      const x = box.querySelector('.tk-x');
      const it = liveItems()[idx];
      if (x && it) { x.dataset.tkHide = it.id; x.hidden = it.level === 'urgent'; }
    }, 6000);
  }
}

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-tk-hide]');
  if (!b) return;
  store.write('a100.tickerHidden', [...hidden(), Number(b.dataset.tkHide)].slice(-50));
  paintTicker();
});
