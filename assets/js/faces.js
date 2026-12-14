/* =====================================================================
   A picture for each person: a photo, a symbol, or (as before) the initial / role icon.
   Lists carry a short marker per person (team[].av): '' | 'e:🎬' | 'i:<time>'.
   Photos are fetched once per change with «faces» and kept on this device.
   ===================================================================== */
import { store } from './state.js';
import { esc } from './util.js';
import { icon } from './icons.js';
import { modal, toast } from './ui.js';

const KEY = 'a100.faces';
let cache = store.read(KEY, {}); // name → { v: 'i:<time>', src: 'data:…' }
let marks = {}; // name → marker, from the latest team list
let loading = null;

/** the latest markers; returns true if photos need fetching */
export function setMarks(team = [], me = null) {
  marks = {};
  for (const m of team) if (m?.name) marks[m.name] = m.av || '';
  if (me?.name && me.av !== undefined) marks[me.name] = me.av || '';
  return Object.entries(marks).some(([n, v]) => v.startsWith('i:') && cache[n]?.v !== v);
}
/** fetch missing or changed photos; `call(action, body)` is the page's signed-in API call */
export function loadFaces(call) {
  if (loading) return loading;
  const need = Object.entries(marks).filter(([n, v]) => v.startsWith('i:') && cache[n]?.v !== v).map(([n]) => n);
  if (!need.length) return Promise.resolve(false);
  loading = call('faces', { names: need }).then((r) => {
    for (const n of need) if (r.faces?.[n]) cache[n] = { v: marks[n], src: r.faces[n] };
    // forget people who no longer have a photo
    for (const n of Object.keys(cache)) if (!String(marks[n] || '').startsWith('i:') && n in marks) delete cache[n];
    try { store.write(KEY, cache); } catch { /* storage full: keep them for this visit only */ }
    return true;
  }).catch(() => false).finally(() => { loading = null; });
  return loading;
}
/** { img } | { sym } | null */
export function faceOf(name) {
  const v = marks[name] || '';
  if (v.startsWith('i:') && cache[name]?.src) return { img: cache[name].src };
  if (v.startsWith('e:')) return { sym: v.slice(2) };
  return null;
}
/** the picture as HTML, or '' so the caller shows its usual badge */
export function faceHTML(name, cls = '') {
  const f = faceOf(name);
  if (f?.img) return `<span class="face ${cls}" aria-hidden="true"><img src="${f.img}" alt="" loading="lazy" decoding="async"></span>`;
  if (f?.sym) return `<span class="face sym ${cls}" aria-hidden="true">${esc(f.sym)}</span>`;
  return '';
}
/** the marker right after a change, so the person sees it at once */
export function setLocal(name, av, src = '') {
  marks[name] = av || '';
  if (av?.startsWith('i:') && src) { cache[name] = { v: av, src }; try { store.write(KEY, cache); } catch { /* ignore */ } }
  else delete cache[name];
}

/* ---------- picking one ---------- */
export const SYMBOLS = ['🎬', '📷', '🎥', '🎨', '✍️', '📣', '🎙️', '📰', '📊', '💡', '🧭', '🗂️', '🛡️', '🤝', '🌟', '🚀', '🦅', '🐪', '🌴', '🌊', '⚓', '🕌', '🏛️', '☕', '🎯', '🧩', '🔥', '🌙'];

/** shrink a photo to a square of `size` px (cropped from the middle) as JPEG */
function shrink(file, size = 160) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const s = Math.min(img.naturalWidth, img.naturalHeight);
      const c = document.createElement('canvas');
      c.width = c.height = size;
      const g = c.getContext('2d');
      g.fillStyle = '#fff';
      g.fillRect(0, 0, size, size);
      g.drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, size, size);
      URL.revokeObjectURL(url);
      let q = 0.82;
      let out = c.toDataURL('image/jpeg', q);
      while (out.length > 60000 && q > 0.4) { q -= 0.12; out = c.toDataURL('image/jpeg', q); }
      res(out);
    };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('تعذّر فتح الصورة. جرّب صورة JPG أو PNG')); };
    img.src = url;
  });
}

/**
 * «صورتي»: upload a photo, pick a symbol, or remove. `call` sends setAvatar; `name` is whose picture (supervisors may set others').
 * Returns the new marker, or null if nothing changed.
 */
export async function pickFace(call, { name, self = true, fallback = '' } = {}) {
  const cur = faceOf(name);
  let photo = '';
  const v = await modal({
    title: self ? 'صورتك في الموقع' : `صورة ${name}`,
    body: `<div class="fp">
      <div class="fp-now"><span class="fp-prev" data-fp-prev>${faceHTML(name, 'xl') || fallback}</span>
        <p class="muted small">تظهر ${self ? 'صورتك' : 'الصورة'} بجانب الاسم في المهام والفريق وتطبيق الجوال. اختر صورة أو رمزاً.</p></div>
      <label class="btn ghost fp-up">${icon('upload')}رفع صورة<input type="file" accept="image/*" data-fp-file hidden></label>
      <p class="fp-h">أو رمز يعبّر عنك</p>
      <div class="fp-syms" role="radiogroup" aria-label="الرموز">${SYMBOLS.map((s) => `<label class="fp-sym"><input type="radio" name="sym" value="${s}"${cur?.sym === s ? ' checked' : ''}><span>${s}</span></label>`).join('')}</div>
      <input type="hidden" name="photo">
      <label class="check sm"><input type="checkbox" name="clear"> بدون صورة (الحرف الأول وأيقونة الدور)</label>
    </div>`,
    actions: [
      { label: 'حفظ', primary: true, value: (f) => (f.clear.checked ? '' : f.photo.value || (f.sym.value ? `e:${f.sym.value}` : undefined)) },
      { label: 'إلغاء', value: null },
    ],
    onMount: (d) => {
      const prev = d.querySelector('[data-fp-prev]');
      const form = d.querySelector('form') || d;
      d.querySelector('[data-fp-file]').addEventListener('change', async (e) => {
        const f = e.target.files?.[0];
        if (!f) return;
        try {
          photo = await shrink(f);
          form.querySelector('[name=photo]').value = photo;
          form.querySelectorAll('[name=sym]').forEach((r) => { r.checked = false; });
          form.querySelector('[name=clear]').checked = false;
          prev.innerHTML = `<span class="face xl"><img src="${photo}" alt=""></span>`;
        } catch (err) { toast(err.message, 'err'); }
      });
      form.querySelectorAll('[name=sym]').forEach((r) => r.addEventListener('change', () => {
        form.querySelector('[name=photo]').value = '';
        form.querySelector('[name=clear]').checked = false;
        prev.innerHTML = `<span class="face sym xl">${r.value}</span>`;
      }));
    },
  });
  if (v === null || v === undefined) return null;
  try {
    const r = await call('setAvatar', { name, avatar: v });
    setLocal(name, r.av, v.startsWith('data:') ? v : '');
    toast(v ? 'حُفظت الصورة' : 'أُزيلت الصورة');
    return r.av;
  } catch (e) {
    toast(e.message, 'err', 6000);
    return null;
  }
}
