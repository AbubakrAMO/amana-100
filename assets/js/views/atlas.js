import { icon } from '../icons.js';

// «أطلس الإلهام»: two standalone reference atlases (Jeddah Municipality, Jeddah Development Company),
// public for everyone; each runs in its own frame and keeps its own favourites/board in the browser
const ATLASES = [
  { k: 'amana', label: 'أطلس أمانة جدة', short: 'الأمانة', src: 'assets/atlas/amana.html',
    note: 'حسابات البلديات والجهات الحكومية في السعودية والخليج والعالم، جولة يومية، موضوعات بلدية، تقويم المناسبات ومولّد الأفكار.' },
  { k: 'jedco', label: 'أطلس شركة جدة', short: 'شركة جدة', src: 'assets/atlas/jedco.html',
    note: 'لفريق محتوى شركة جدة للتنمية والتطوير العمراني: حسابات المطورين العقاريين والمدن الكبرى وجهات التجديد الحضري، مع مشاريع الشركة وآخر تحديثاتها وجولة يومية.' },
];
const KEY = 'a100.atlas';
const pick = (arg) => ATLASES.find((a) => a.k === arg) || ATLASES.find((a) => a.k === localStorage.getItem(KEY)) || ATLASES[0];

export const atlas = {
  title: 'أطلس الإلهام',
  render(arg) {
    const a = pick(arg);
    return `<section class="page-head atlas-head"><div class="wrap ph-in">
      <div><span class="eyebrow"><b>${icon('star')}</b>أطلس الإلهام</span><h1>${a.label}</h1><p data-atlas-note>${a.note}</p></div>
      <div class="ph-acts">
        <div class="atlas-tabs" role="tablist" aria-label="اختر الأطلس">${ATLASES.map((x) => `<a role="tab" href="#/atlas/${x.k}" aria-selected="${x.k === a.k}" class="${x.k === a.k ? 'on' : ''}">${x.short}</a>`).join('')}</div>
        <a class="btn ghost" href="${a.src}" target="_blank" rel="noopener">${icon('external')}صفحة كاملة</a>
      </div>
    </div></section>
    <div class="atlas-frame"><iframe src="${a.src}" title="${a.label}" loading="eager"></iframe></div>`;
  },
  mount(el, arg) { localStorage.setItem(KEY, pick(arg).k); },
};
