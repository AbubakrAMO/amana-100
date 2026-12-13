// «الخريطة الذهنية»: brainstorm canvas (HTML nodes over an SVG link layer) with the work tree auto-laid-out RTL
import { S, isSup, isOn, projectOf, canAdd, store, isArchivedProject } from '../state.js';
import { act } from '../actions.js';
import { esc, statusKey, phaseMeta, clamp, isLate, nTasks, ALL_PHASES } from '../util.js';
import { icon } from '../icons.js';
import { toast, modal, confirmBox } from '../ui.js';
import { openTask } from './editor.js';

/* ---------- geometry ---------- */
const COL = 300; // distance between tree columns (root on the right, branches to the left)
const ROW = 74; // vertical slot per leaf
const GAP = 28; // extra space between top-level branches
const W = { root: 230, proj: 210, group: 180, task: 220, idea: 190 };
const H = { root: 64, proj: 54, group: 46, task: 58, idea: 70 };
const KMIN = 0.2, KMAX = 2.5;

const COLORS = { gold: '#ffd166', teal: '#2ee6d6', blue: '#7fb2ff', coral: '#ff8f6b', violet: '#d79cff' };
const COLOR_NAMES = { gold: 'ذهبي', teal: 'فيروزي', blue: 'أزرق', coral: 'مرجاني', violet: 'بنفسجي' };
const hex = (c, d) => (/^#[0-9a-f]{3,8}$/i.test(String(c || '')) ? c : d);
const ideaColor = (c) => COLORS[c] || hex(c, COLORS.gold);
const ROOT_LABEL = 'مئوية العمل البلدي';
/** loose Arabic matching for the search box */
const norm = (s) => String(s || '').toLowerCase().replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/[ًٌٍَُِّْـ]/g, '');
const first = (n) => String(n || '').split(' ')[0];
const linkable = (ref) => !!ref && !ref.startsWith('g:');
const coarse = () => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

/* ---------- module state ---------- */
const M = {
  el: null, stage: null, world: null,
  data: { ideas: [], links: [], pos: {} },
  loaded: false, failed: false, req: 0,
  view: { x: 0, y: 0, k: 0.8 },
  f: { q: '', project: '', mode: 'all', person: '' },
  nodes: new Map(), els: new Map(), edges: [],
  sel: '', linking: false, linkFrom: '',
  seen: new Set(), pending: new Map(), live: null,
  ptrs: new Map(), g: null, pinch: null, lastTap: null,
  timers: { save: 0, long: 0, view: 0, q: 0 }, raf: 0, off: [],
};

/* ---------- positions: server (pos), local (members' tree / group nodes), live (dragging) ---------- */
const localKey = () => `a100.mind.local.${S.me?.name || ''}`;
const localPos = () => store.read(localKey(), {});
const setLocal = (ref, p) => { const m = localPos(); if (p) m[ref] = p; else delete m[ref]; store.write(localKey(), Object.keys(m).length ? m : null); };
const ideaOf = (ref) => (ref.startsWith('i:') ? M.data.ideas.find((i) => String(i.id) === ref.slice(2)) : null);
const ownIdea = (i) => !!i && (isSup() || i.by === S.me?.name);
/** does a drop on this ref go to the server? */
const savesToServer = (ref) => (ref.startsWith('i:') ? ownIdea(ideaOf(ref)) : isSup() && !ref.startsWith('g:'));
const canDrag = (ref) => (ref.startsWith('i:') ? ownIdea(ideaOf(ref)) : true);
const okPt = (p) => p && Number.isFinite(+p.x) && Number.isFinite(+p.y);

function pinOf(ref, local) {
  if (M.live?.ref === ref) return M.live;
  if ((!isSup() || ref.startsWith('g:')) && okPt(local[ref])) return local[ref];
  const p = M.data.pos?.[ref];
  return okPt(p) ? { x: +p.x, y: +p.y } : null;
}

/* ---------- model: the tree + ideas, filtered ---------- */
// big maps start with branches folded; a tap on a branch opens it (remembered per browser)
const OPEN_KEY = 'a100.mm.open';
const openSet = () => { try { return new Set(JSON.parse(localStorage.getItem(OPEN_KEY) || '[]')); } catch { return new Set(); } };
function toggleOpen(ref) {
  const o = openSet();
  if (o.has(ref)) o.delete(ref); else o.add(ref);
  try { localStorage.setItem(OPEN_KEY, JSON.stringify([...o])); } catch { /* private mode */ }
}
function byTask(a, b) { return (a.due || '9').localeCompare(b.due || '9') || String(a.id).localeCompare(String(b.id), 'en', { numeric: true }); }

function buildModel() {
  const f = M.f;
  const nodes = new Map();
  const add = (n) => { n.kids = n.kids || []; nodes.set(n.ref, n); return n; };
  const root = add({ ref: 'root', kind: 'root', label: ROOT_LABEL, color: '#ffd166' });

  if (f.mode !== 'ideas') {
    let tasks = S.tasks.slice();
    if (f.person) tasks = tasks.filter((t) => isOn(t, f.person));
    if (f.project === 'none') tasks = tasks.filter((t) => !t.project || !projectOf(t.project));
    else if (f.project) tasks = tasks.filter((t) => t.project === f.project);
    const ids = new Set(tasks.map((t) => t.id));
    const kidsOf = new Map();
    const top = [];
    for (const t of tasks) {
      if (t.parent && ids.has(t.parent) && t.parent !== t.id) { if (!kidsOf.has(t.parent)) kidsOf.set(t.parent, []); kidsOf.get(t.parent).push(t); } else top.push(t);
    }
    // projects first (by sort), then phase groups in campaign order, then «بدون مشروع»
    const groups = new Map();
    const projs = f.project === 'none' ? [] : S.projects.filter((p) => (!f.project || p.id === f.project) && !isArchivedProject(p))
      .slice().sort((a, b) => (+a.sort || 0) - (+b.sort || 0) || String(a.name).localeCompare(String(b.name), 'ar'));
    for (const p of projs) {
      const has = top.some((t) => t.project === p.id);
      if (!has && (p.status === 'مؤرشف' || f.person)) continue;
      groups.set(`p:${p.id}`, { ref: `p:${p.id}`, kind: 'proj', label: p.name, color: hex(p.color, '#7fb2ff'), p, kids: [] });
    }
    const phaseGroups = new Map();
    for (const t of top.sort(byTask)) {
      const p = t.project && projectOf(t.project);
      let ref;
      if (p) {
        ref = `p:${p.id}`;
        if (!groups.has(ref)) groups.set(ref, { ref, kind: 'proj', label: p.name, color: hex(p.color, '#7fb2ff'), p, kids: [] });
      } else {
        ref = `g:${t.phase || ''}`;
        if (!phaseGroups.has(ref)) {
          const m = phaseMeta(t.phase);
          phaseGroups.set(ref, t.phase
            ? { ref, kind: 'group', label: m.short, sub: 'بدون مشروع', color: hex(m.color, '#a9a6c4'), phase: t.phase, kids: [] }
            : { ref, kind: 'group', label: 'بدون مشروع', sub: '', color: '#a9a6c4', phase: '', kids: [] });
        }
      }
      (groups.get(ref) || phaseGroups.get(ref)).kids.push(t);
    }
    const order = (g) => { const i = ALL_PHASES.findIndex((p) => p.name === g.phase); return g.phase ? (i < 0 ? 99 : i) : 100; };
    const all = [...groups.values(), ...[...phaseGroups.values()].sort((a, b) => order(a) - order(b))];

    const taskNode = (t, parent, depth) => {
      const n = add({ ref: `t:${t.id}`, kind: 'task', label: t.title, t, parent, color: '' });
      if (depth < 4) n.kids = (kidsOf.get(t.id) || []).sort(byTask).map((k) => taskNode(k, n.ref, depth + 1));
      return n;
    };
    const foldable = tasks.length > 30 && !f.q.trim();
    const opened = openSet();
    for (const g of all) {
      const tasksIn = g.kids;
      const n = add({ ...g, parent: 'root', kids: [] });
      n.kids = tasksIn.map((t) => taskNode(t, n.ref, 1));
      n.count = countTasks(n);
      n.foldable = foldable;
      n.shut = foldable && !opened.has(n.ref);
      if (n.shut) {
        const drop = (k) => { nodes.delete(k.ref); k.kids.forEach(drop); };
        n.kids.forEach(drop);
        n.kids = [];
      }
      root.kids.push(n);
    }
  }
  autoLayout(root);

  // ideas (shared by the whole team)
  if (f.mode !== 'tasks') {
    let ideas = M.data.ideas.slice();
    if (f.person) ideas = ideas.filter((i) => i.by === f.person);
    if (f.project === 'none') ideas = ideas.filter((i) => !i.project);
    else if (f.project) ideas = ideas.filter((i) => i.project === f.project);
    let slot = 0;
    for (const i of ideas) {
      const has = okPt(i) && !(+i.x === 0 && +i.y === 0);
      const ax = has ? +i.x : W.root / 2 + 70 + W.idea / 2;
      const ay = has ? +i.y : (slot++) * (H.idea + 24) - 120;
      add({ ref: `i:${i.id}`, kind: 'idea', label: i.title, i, color: ideaColor(i.color), ax, ay });
    }
  }
  for (const n of nodes.values()) n.search = norm([n.label, n.t?.id, n.t?.assignee, n.i?.body, n.i?.by, n.sub].join(' '));
  return nodes;
}
function countTasks(n) { return n.kids.reduce((s, k) => s + (k.kind === 'task' ? 1 : 0) + countTasks(k), 0); }

/** classic tidy tree: leaves take consecutive rows, parents sit in the middle of their children */
function autoLayout(root) {
  let cursor = 0;
  const place = (n, depth) => {
    n.ax = -depth * COL;
    if (!n.kids.length) { n.ay = cursor; cursor += ROW; return; }
    n.kids.forEach((k) => place(k, depth + 1));
    n.ay = (n.kids[0].ay + n.kids[n.kids.length - 1].ay) / 2;
  };
  root.ax = 0;
  for (const g of root.kids) { place(g, 1); cursor += GAP; }
  root.ay = root.kids.length ? (root.kids[0].ay + root.kids[root.kids.length - 1].ay) / 2 : 0;
  const dy = root.ay;
  const shift = (n) => { n.ay -= dy; n.kids.forEach(shift); };
  shift(root);
}

/** final positions: pinned (live/local/server) or auto, children follow a moved parent */
function resolveAll() {
  const local = localPos();
  for (const n of M.nodes.values()) n.done = false;
  const res = (n) => {
    if (n.done) return n;
    n.done = true;
    const pin = pinOf(n.ref, local);
    n.pinned = !!pin;
    if (pin) { n.x = +pin.x; n.y = +pin.y; } else if (n.parent && M.nodes.has(n.parent)) {
      const p = res(M.nodes.get(n.parent));
      n.x = p.x + (n.ax - p.ax); n.y = p.y + (n.ay - p.ay);
    } else { n.x = n.ax; n.y = n.ay; }
    return n;
  };
  for (const n of M.nodes.values()) res(n);
}

/* ---------- drawing ---------- */
function nodeHTML(n, i) {
  const fresh = !M.seen.has(n.ref);
  const cls = ['mm-node', `k-${n.kind}`, fresh ? 'in' : '', M.sel === n.ref ? 'sel' : '', M.linkFrom === n.ref ? 'from' : '', canDrag(n.ref) ? 'dr' : ''];
  let inner = '';
  let style = `--c:${n.color || 'var(--rule)'}`;
  let label = n.label;
  if (n.kind === 'root') inner = `<b class="mm-100">100</b><span class="mm-lb">${esc(n.label)}</span>`;
  else if (n.kind === 'proj') inner = `<span class="mm-lb">${esc(n.label)}</span><small>${n.p?.status && n.p.status !== 'نشط' ? `${esc(n.p.status)} · ` : ''}${esc(nTasks(n.count || 0))}${n.foldable ? (n.shut ? ' · ▸ افتح' : ' · ▾ اطوِ') : ''}</small>`;
  else if (n.kind === 'group') inner = `<span class="mm-lb">${esc(n.label)}</span><small>${esc(n.sub ? `${n.sub} · ` : '')}${esc(nTasks(n.count || 0))}${n.foldable ? (n.shut ? ' · ▸ افتح' : ' · ▾ اطوِ') : ''}</small>`;
  else if (n.kind === 'task') {
    const t = n.t;
    const k = statusKey(t.status);
    cls.push(`st-${k}`);
    if (isLate(t)) cls.push('late');
    style = `--st:var(--st-${k})`;
    label = `${t.id} ${t.title}`;
    inner = `<span class="mm-row"><span class="tid">${esc(t.id)}</span><span class="mm-st">${esc(t.status || '')}</span></span><span class="mm-lb">${esc(t.title)}</span>${isSup() && t.assignee ? `<small>${esc(t.assignee)}</small>` : ''}`;
  } else if (n.kind === 'idea') {
    const d = n.i;
    inner = `<span class="mm-lb">${esc(d.title)}</span>${d.body ? `<p>${esc(d.body)}</p>` : ''}<small>${icon('bulb')}${esc(first(d.by))}${d.task ? ` · <span class="tid">${esc(d.task)}</span>` : ''}</small>`;
  }
  const w = W[n.kind];
  return `<div class="${cls.filter(Boolean).join(' ')}" data-ref="${esc(n.ref)}" role="button" tabindex="0" aria-label="${esc(label)}" style="left:${n.x}px;top:${n.y}px;width:${w}px;${style};--i:${Math.min(i, 40)}">${inner}</div>`;
}

function curve(a, b) {
  const wa = W[a.kind] / 2, wb = W[b.kind] / 2, ha = H[a.kind] / 2, hb = H[b.kind] / 2;
  const dx = b.x - a.x, dy = b.y - a.y;
  let x1, y1, x2, y2, d;
  if (Math.abs(dx) > wa + wb) {
    const s = Math.sign(dx);
    x1 = a.x + s * wa; x2 = b.x - s * wb; y1 = a.y; y2 = b.y;
    const c = (x2 - x1) / 2;
    d = `M${x1} ${y1}C${x1 + c} ${y1} ${x2 - c} ${y2} ${x2} ${y2}`;
  } else {
    const s = Math.sign(dy) || 1;
    x1 = a.x; x2 = b.x; y1 = a.y + s * ha; y2 = b.y - s * hb;
    const c = (y2 - y1) / 2;
    d = `M${x1} ${y1}C${x1} ${y1 + c} ${x2} ${y2 - c} ${x2} ${y2}`;
  }
  return { d, mx: (x1 + x2) / 2, my: (y1 + y2) / 2 };
}

function edgesSVG() {
  const tree = [];
  const links = [];
  for (const n of M.nodes.values()) {
    if (!n.parent || !M.nodes.has(n.parent)) continue;
    const p = M.nodes.get(n.parent);
    const col = n.kind === 'task' ? (p.kind === 'task' ? 'var(--rule)' : p.color) : n.color;
    tree.push(`<path class="mm-edge" d="${curve(p, n).d}" style="--c:${col}"/>`);
  }
  for (const l of M.edges) {
    const a = M.nodes.get(l.a), b = M.nodes.get(l.b);
    if (!a || !b) continue;
    const c = curve(a, b);
    links.push(`<g class="mm-link${l.conv ? ' conv' : ''}"${l.id ? ` data-link="${esc(l.id)}"` : ''}><path class="hit" d="${c.d}"/><path class="ln" d="${c.d}"/>${l.label ? `<text x="${c.mx}" y="${c.my - 6}" text-anchor="middle">${esc(l.label)}</text>` : ''}</g>`);
  }
  return `<g class="mm-edges">${tree.join('')}</g><g class="mm-links">${links.join('')}</g>`;
}

/** full redraw from data (filters / new data) */
function rebuild() {
  if (!M.world) return;
  M.nodes = buildModel();
  M.edges = M.data.links.map((l) => ({ id: l.id, a: l.a, b: l.b, label: l.label, by: l.by }));
  for (const i of M.data.ideas) if (i.task) M.edges.push({ a: `i:${i.id}`, b: `t:${i.task}`, conv: true });
  resolveAll();
  if (M.sel && !M.nodes.has(M.sel)) M.sel = '';
  let i = 0;
  M.world.querySelector('.mm-nodes').innerHTML = [...M.nodes.values()].map((n) => nodeHTML(n, M.seen.has(n.ref) ? 0 : i++)).join('');
  M.els = new Map([...M.world.querySelectorAll('.mm-node')].map((el) => [el.dataset.ref, el]));
  for (const ref of M.nodes.keys()) M.seen.add(ref);
  M.world.querySelector('.mm-svg').innerHTML = edgesSVG();
  highlight();
  paintState();
}

/** cheap update after a move: positions + edges only */
function relayout() {
  resolveAll();
  for (const [ref, el] of M.els) { const n = M.nodes.get(ref); if (n) { el.style.left = `${n.x}px`; el.style.top = `${n.y}px`; } }
  M.world.querySelector('.mm-svg').innerHTML = edgesSVG();
}
const relayoutSoon = () => { M.raf ||= requestAnimationFrame(() => { M.raf = 0; if (M.world) relayout(); }); };

function highlight() {
  if (!M.el) return;
  const q = norm(M.f.q.trim());
  let hits = 0;
  for (const [ref, el] of M.els) {
    const hit = !!q && M.nodes.get(ref)?.search.includes(q);
    if (hit) hits++;
    el.classList.toggle('hit', hit);
    el.classList.toggle('dim', !!q && !hit);
  }
  M.world.classList.toggle('searching', !!q);
  const out = M.el.querySelector('[data-hits]');
  if (out) out.textContent = q ? (hits ? `${hits} نتيجة` : 'لا نتائج') : '';
}

function paintState() {
  const box = M.el?.querySelector('.mm-state');
  if (!box) return;
  const loading = M.el.querySelector('.mm-loading');
  if (loading) loading.hidden = M.loaded;
  if (!M.loaded) { box.hidden = false; box.innerHTML = '<span class="spinner"></span><p>جارٍ رسم الخريطة…</p>'; return; }
  const filtered = M.f.project || M.f.person || M.f.mode !== 'all';
  const emptyMap = M.nodes.size <= 1;
  let html = '';
  if (M.failed) html = `${icon('alert')}<p>تعذّر جلب الأفكار والروابط. تظهر شجرة العمل فقط.</p><button type="button" class="btn sm ghost" data-act="retry">${icon('sync')}إعادة المحاولة</button>`;
  else if (emptyMap && filtered) html = `${icon('filter')}<p>لا شيء يطابق التصفية الحالية.</p><button type="button" class="btn sm ghost" data-act="clear">مسح التصفية</button>`;
  else if (emptyMap) html = `${icon('bulb')}<p>الخريطة فارغة بعد. ابدأ بأول فكرة، وستظهر المهام والمشاريع هنا تلقائياً.</p>${canAdd() ? `<button type="button" class="btn sm primary" data-act="new">${icon('plus')}فكرة جديدة</button>` : ''}`;
  box.hidden = !html;
  box.classList.toggle('corner', M.failed && !emptyMap);
  box.innerHTML = html;
}

/* ---------- view transform ---------- */
function applyView() {
  const { x, y, k } = M.view;
  M.world.style.transform = `translate(${x}px,${y}px) scale(${k})`;
  M.stage.style.setProperty('--gx', `${x}px`);
  M.stage.style.setProperty('--gy', `${y}px`);
  M.stage.style.setProperty('--gs', `${32 * k}px`);
  const z = M.el.querySelector('[data-zoom]');
  if (z) z.textContent = `${Math.round(k * 100)}٪`;
  clearTimeout(M.timers.view);
  M.timers.view = setTimeout(() => { try { sessionStorage.setItem('a100.mind.view', JSON.stringify(M.view)); } catch { /* ignore */ } }, 300);
}
function glide() {
  M.world.classList.add('glide');
  clearTimeout(M.timers.glide);
  M.timers.glide = setTimeout(() => M.world?.classList.remove('glide'), 380);
}
function zoomAt(f, cx, cy) {
  const r = M.stage.getBoundingClientRect();
  const sx = cx - r.left, sy = cy - r.top;
  const k = clamp(M.view.k * f, KMIN, KMAX);
  M.view.x = sx - ((sx - M.view.x) * k) / M.view.k;
  M.view.y = sy - ((sy - M.view.y) * k) / M.view.k;
  M.view.k = k;
  hidePop();
  applyView();
}
const zoomCenter = (f) => { const r = M.stage.getBoundingClientRect(); glide(); zoomAt(f, r.left + r.width / 2, r.top + r.height / 2); };
function toWorld(cx, cy) {
  const r = M.stage.getBoundingClientRect();
  return { x: (cx - r.left - M.view.x) / M.view.k, y: (cy - r.top - M.view.y) / M.view.k };
}
function fit(anim = true) {
  const list = [...M.nodes.values()];
  if (!list.length || !M.stage) return;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const n of list) {
    x0 = Math.min(x0, n.x - W[n.kind] / 2); x1 = Math.max(x1, n.x + W[n.kind] / 2);
    y0 = Math.min(y0, n.y - H[n.kind] / 2); y1 = Math.max(y1, n.y + H[n.kind] / 2);
  }
  const r = M.stage.getBoundingClientRect();
  const pad = r.width < 600 ? 24 : 56;
  const k = clamp(Math.min((r.width - 2 * pad) / (x1 - x0 || 1), (r.height - 2 * pad) / (y1 - y0 || 1)), KMIN, 1.1);
  M.view = { k, x: r.width / 2 - ((x0 + x1) / 2) * k, y: r.height / 2 - ((y0 + y1) / 2) * k };
  if (anim) glide();
  applyView();
}
function centerOn(n) {
  const r = M.stage.getBoundingClientRect();
  const k = Math.max(M.view.k, 0.9);
  M.view = { k, x: r.width / 2 - n.x * k, y: r.height / 2 - n.y * k };
  glide();
  applyView();
}
function restoreView() {
  try {
    const v = JSON.parse(sessionStorage.getItem('a100.mind.view') || 'null');
    if (v && [v.x, v.y, v.k].every(Number.isFinite)) { M.view = { ...v, k: clamp(v.k, KMIN, KMAX) }; applyView(); return true; }
  } catch { /* ignore */ }
  return false;
}

/* ---------- saving positions ---------- */
function flushPos() {
  clearTimeout(M.timers.save);
  if (!M.pending.size) return;
  const pos = [...M.pending].map(([ref, p]) => ({ ref, x: p.x, y: p.y }));
  M.pending.clear();
  act('savePos', { pos }, { reload: false });
}
function dropAt(ref, x, y) {
  const pt = { x: Math.round(x), y: Math.round(y) };
  if (savesToServer(ref)) {
    M.data.pos = { ...M.data.pos, [ref]: pt };
    M.pending.set(ref, pt);
    clearTimeout(M.timers.save);
    M.timers.save = setTimeout(flushPos, 700);
  } else setLocal(ref, pt);
  paintResetBtn();
}
function paintResetBtn() {
  const b = M.el?.querySelector('[data-act="reset"]');
  if (b) b.hidden = !Object.keys(localPos()).length;
}

/* ---------- popover ---------- */
function hidePop() { const p = M.el?.querySelector('.mm-pop'); if (p) p.hidden = true; }
function select(ref) {
  M.sel = ref;
  for (const [r, el] of M.els) el.classList.toggle('sel', r === ref);
}
function showPop(ref) {
  const n = M.nodes.get(ref);
  const pop = M.el.querySelector('.mm-pop');
  if (!n || !pop) return;
  select(ref);
  const b = (a, ic, l, cls = '') => `<button type="button" class="${cls}" data-act="${a}">${icon(ic)}<span>${l}</span></button>`;
  const can = canAdd();
  let head = '', btns = '';
  if (n.kind === 'task') {
    head = `<b>${esc(n.t.id)} · ${esc(n.t.title)}</b><small>${esc(n.t.status || '')}${n.t.assignee ? ` · ${esc(n.t.assignee)}` : ''}</small>`;
    btns = b('open', 'external', 'فتح المهمة') + (can ? b('link', 'link', 'ربط') : '');
  } else if (n.kind === 'idea') {
    const d = n.i;
    const mine = ownIdea(d);
    head = `<b>${esc(d.title)}</b>${d.body ? `<p>${esc(d.body)}</p>` : ''}<small>${esc(d.by || '')}${d.project && projectOf(d.project) ? ` · ${esc(projectOf(d.project).name)}` : ''}</small>`;
    btns = (d.task && S.tasks.some((t) => t.id === d.task) ? b('open', 'external', `فتح ${esc(d.task)}`) : '')
      + (mine ? b('edit', 'edit', 'تعديل') : '')
      + (can ? b('link', 'link', 'ربط') : '')
      + (isSup() && !d.task ? b('convert', 'check', 'حوّل لمهمة') : '')
      + (mine ? b('del', 'trash', 'حذف', 'bad') : '');
  } else if (n.kind === 'proj') {
    head = `<b>${esc(n.label)}</b>${n.p?.descr ? `<p>${esc(n.p.descr)}</p>` : ''}<small>${esc(nTasks(n.count || 0))}</small>`;
    btns = b('proj', 'folder', 'فتح المشروع') + (can ? b('link', 'link', 'ربط') : '');
  } else if (n.kind === 'root') {
    head = `<b>${esc(ROOT_LABEL)}</b><small>جذر الخريطة</small>`;
    btns = can ? b('link', 'link', 'ربط') : '';
  } else { head = `<b>${esc(n.label)}</b><small>${esc(n.sub || '')}</small>`; }
  if (canDrag(ref) && (M.data.pos?.[ref] || localPos()[ref]) && !savesToServer(ref)) btns += b('unpin', 'undo', 'إرجاع لمكانه');
  pop.innerHTML = `<div class="mm-pop-h">${head}</div>${btns ? `<div class="mm-pop-b">${btns}</div>` : ''}`;
  pop.dataset.ref = ref;
  pop.hidden = false;
  // place above the node, kept inside the stage
  const r = M.stage.getBoundingClientRect();
  const sx = n.x * M.view.k + M.view.x;
  const top = (n.y - H[n.kind] / 2) * M.view.k + M.view.y;
  const pw = pop.offsetWidth, ph = pop.offsetHeight;
  const below = top - ph - 10 < 8;
  pop.style.left = `${clamp(sx - pw / 2, 8, r.width - pw - 8)}px`;
  pop.style.top = `${below ? clamp((n.y + H[n.kind] / 2) * M.view.k + M.view.y + 10, 8, r.height - ph - 8) : top - ph - 10}px`;
}

/* ---------- links ---------- */
function setLinking(on, from = '') {
  M.linking = on;
  M.linkFrom = on ? from : '';
  for (const [r, el] of M.els) el.classList.toggle('from', r === M.linkFrom);
  M.stage.classList.toggle('linking', on);
  M.el.querySelector('[data-act="linkmode"]')?.classList.toggle('on', on);
  const bar = M.el.querySelector('.mm-linkbar');
  bar.hidden = !on;
  if (on) {
    const n = M.nodes.get(M.linkFrom);
    bar.querySelector('span').textContent = n ? `اختر العقدة التي تُربط بـ «${n.kind === 'task' ? n.t.id : n.label}»` : 'اختر العقدة الأولى للربط';
  }
}
async function pickLink(ref) {
  if (!linkable(ref)) { toast('لا يمكن ربط عقد المراحل، اختر مهمة أو فكرة أو مشروعاً', 'info'); return; }
  if (!M.linkFrom) { setLinking(true, ref); return; }
  if (ref === M.linkFrom) return;
  const a = M.linkFrom, b = ref;
  if (M.data.links.some((l) => (l.a === a && l.b === b) || (l.a === b && l.b === a))) { toast('الرابط موجود مسبقاً', 'info'); setLinking(false); return; }
  setLinking(false);
  const r = await act('saveLink', { a, b, label: '' }, { reload: false });
  if (r) { if (r.link) M.data.links.push(r.link); else M.data.links.push({ id: '', a, b, label: '', by: S.me?.name }); rebuild(); toast('أُضيف الرابط'); load(true); }
}
async function onLinkClick(id) {
  const l = M.data.links.find((x) => String(x.id) === String(id));
  if (!l) return;
  const name = (ref) => { const n = M.nodes.get(ref); return n ? (n.kind === 'task' ? n.t.id : n.label) : ref; };
  if (!(isSup() || l.by === S.me?.name)) { toast(`رابط أضافه ${l.by || 'أحد الزملاء'}${l.label ? `: ${l.label}` : ''}`, 'info'); return; }
  const ok = await confirmBox('حذف الرابط', `سيُحذف الرابط بين «${name(l.a)}» و«${name(l.b)}»${l.label ? ` (${l.label})` : ''}.`, 'حذف', true);
  if (!ok) return;
  if (await act('deleteLink', { id: l.id }, { reload: false })) { M.data.links = M.data.links.filter((x) => x !== l); rebuild(); toast('حُذف الرابط'); }
}

/* ---------- ideas ---------- */
function ideaForm(d, title) {
  const projects = S.projects.filter((p) => p.status !== 'مؤرشف' || p.id === d.project);
  return modal({
    title,
    body: `<label class="field"><span>الفكرة</span><input name="title" maxlength="140" required value="${esc(d.title || '')}" placeholder="عنوان قصير للفكرة"></label>
      <label class="field"><span>تفاصيل (اختياري)</span><textarea name="body" rows="3" maxlength="1000">${esc(d.body || '')}</textarea></label>
      <fieldset class="mm-colors"><legend>اللون</legend>${Object.keys(COLORS).map((c) => `<label style="--c:${COLORS[c]}"><input type="radio" name="color" value="${c}"${(d.color || 'gold') === c ? ' checked' : ''}><span>${COLOR_NAMES[c]}</span></label>`).join('')}</fieldset>
      ${projects.length ? `<label class="field"><span>المشروع (اختياري)</span><select name="project"><option value="">بلا مشروع</option>${projects.map((p) => `<option value="${esc(p.id)}"${p.id === d.project ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>` : ''}`,
    actions: [
      { label: 'حفظ', primary: true, validate: (f) => (f.title.value.trim() ? '' : 'اكتب الفكرة أولاً'), value: (f) => ({ title: f.title.value.trim(), body: f.body.value.trim(), color: f.color.value || 'gold', project: f.project?.value || '' }) },
      { label: 'إلغاء', value: null },
    ],
  });
}
async function createIdeaAt(pt) {
  if (!canAdd()) return;
  hidePop();
  const pre = M.f.project && M.f.project !== 'none' ? M.f.project : '';
  const v = await ideaForm({ color: 'gold', project: pre }, 'فكرة جديدة');
  if (!v) return;
  const r = await act('saveIdea', { idea: { ...v, x: Math.round(pt.x), y: Math.round(pt.y) } }, { reload: false });
  if (!r) return;
  if (r.idea) M.data.ideas.push(r.idea);
  if (M.f.mode === 'tasks') { M.f.mode = 'all'; syncSegs(); }
  rebuild();
  toast('أُضيفت الفكرة', 'gold');
  load(true);
}
async function editIdea(d) {
  const v = await ideaForm(d, 'تعديل الفكرة');
  if (!v) return;
  const r = await act('saveIdea', { idea: { id: d.id, ...v, x: d.x, y: d.y } }, { reload: false });
  if (!r) return;
  Object.assign(d, r.idea || v);
  rebuild();
  toast('حُفظت الفكرة');
}
async function deleteIdea(d) {
  if (!(await confirmBox('حذف الفكرة', `ستُحذف الفكرة «${d.title}» وروابطها نهائياً.`, 'حذف', true))) return;
  if (!(await act('deleteIdea', { id: d.id }, { reload: false }))) return;
  M.data.ideas = M.data.ideas.filter((x) => x !== d);
  M.data.links = M.data.links.filter((l) => l.a !== `i:${d.id}` && l.b !== `i:${d.id}`);
  rebuild();
  toast('حُذفت الفكرة');
}
async function convertIdea(d) {
  const phases = S.lists.phase?.length ? S.lists.phase : ALL_PHASES.map((p) => p.name);
  const team = S.team.filter((m) => m.role !== 'client');
  const who = team.some((m) => m.name === d.by) ? d.by : '';
  const v = await modal({
    title: 'تحويل الفكرة إلى مهمة',
    body: `<p class="muted small">«${esc(d.title)}»</p>
      <label class="field"><span>المرحلة</span><select name="phase">${phases.map((p) => `<option value="${esc(p)}">${esc(phaseMeta(p).short)}</option>`).join('')}</select></label>
      <label class="field"><span>المسؤول</span><select name="assignee"><option value="">اختر…</option>${team.map((m) => `<option value="${esc(m.name)}"${m.name === who ? ' selected' : ''}>${esc(m.name)}</option>`).join('')}</select></label>
      <label class="field"><span>موعد التسليم (اختياري)</span><input type="date" name="due"></label>`,
    actions: [
      { label: 'إنشاء المهمة', primary: true, validate: (f) => (f.assignee.value ? '' : 'اختر المسؤول'), value: (f) => ({ phase: f.phase.value, assignee: f.assignee.value, due: f.due.value }) },
      { label: 'إلغاء', value: null },
    ],
  });
  if (!v) return;
  const r = await act('ideaToTask', { id: d.id, ...v });
  if (!r) return;
  const id = r.task?.id || '';
  if (id) d.task = id;
  rebuild();
  toast(id ? `أصبحت الفكرة المهمة ${id}` : 'أُنشئت المهمة', 'ok', 5000, id ? { label: 'فتح', run: () => openTask(id) } : null);
  load(true);
}

/* ---------- gestures ---------- */
function onNodeTap(ref) {
  if (M.linking) { pickLink(ref); return; }
  const n = M.nodes.get(ref);
  if (!n) return;
  if (n.kind === 'task') { hidePop(); select(ref); openTask(n.t.id); return; }
  if (n.foldable && (n.kind === 'group' || n.kind === 'proj')) { hidePop(); toggleOpen(ref); rebuild(); return; }
  showPop(ref);
}
function cancelGesture() {
  clearTimeout(M.timers.long);
  if (M.g?.mode === 'node' && M.live) { M.live = null; relayoutSoon(); }
  M.els.get(M.g?.ref)?.classList.remove('drag');
  M.g = null;
}
function onDown(e) {
  if (e.target.closest('.mm-pop,.mm-zoom,.mm-linkbar,.mm-state,.mm-legend')) return;
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  M.ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  try { M.stage.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  if (M.ptrs.size === 2) {
    cancelGesture();
    hidePop();
    const [a, b] = [...M.ptrs.values()];
    M.pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, m: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, v: { ...M.view } };
    return;
  }
  if (M.ptrs.size > 2) return;
  const nodeEl = e.target.closest('.mm-node');
  const linkEl = e.target.closest('.mm-link[data-link]');
  const ref = nodeEl?.dataset.ref || '';
  const n = M.nodes.get(ref);
  M.g = { id: e.pointerId, sx: e.clientX, sy: e.clientY, ref, link: linkEl?.dataset.link || '', mode: n ? 'node' : linkEl ? 'link' : 'pan', vx: M.view.x, vy: M.view.y, nx: n?.x, ny: n?.y, touch: e.pointerType !== 'mouse', moved: false, long: false };
  clearTimeout(M.timers.long);
  if (M.g.touch && M.g.mode !== 'link') {
    const g = M.g;
    M.timers.long = setTimeout(() => {
      if (M.g !== g || g.moved) return;
      g.long = true;
      try { navigator.vibrate?.(12); } catch { /* ignore */ }
      if (g.mode === 'node') showPop(g.ref); else if (!M.linking) createIdeaAt(toWorld(g.sx, g.sy));
    }, 520);
  }
}
function onMove(e) {
  if (!M.ptrs.has(e.pointerId)) return;
  M.ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (M.pinch) {
    if (M.ptrs.size < 2) return;
    const [a, b] = [...M.ptrs.values()];
    const d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
    const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const r = M.stage.getBoundingClientRect();
    const p = M.pinch;
    const k = clamp(p.v.k * (d / p.d), KMIN, KMAX);
    const wx = (p.m.x - r.left - p.v.x) / p.v.k, wy = (p.m.y - r.top - p.v.y) / p.v.k;
    M.view = { k, x: m.x - r.left - wx * k, y: m.y - r.top - wy * k };
    applyView();
    return;
  }
  const g = M.g;
  if (!g || g.id !== e.pointerId) return;
  const dx = e.clientX - g.sx, dy = e.clientY - g.sy;
  if (!g.moved) {
    if (Math.hypot(dx, dy) < (g.touch ? 8 : 4)) return;
    g.moved = true;
    clearTimeout(M.timers.long);
    if (g.long) return;
    if (g.mode === 'node' && !canDrag(g.ref)) g.mode = 'pan';
    if (g.mode === 'node') M.els.get(g.ref)?.classList.add('drag');
    else M.stage.classList.add('panning');
    hidePop();
  }
  if (g.long) return;
  if (g.mode === 'node') { M.live = { ref: g.ref, x: g.nx + dx / M.view.k, y: g.ny + dy / M.view.k }; relayoutSoon(); } else { M.view.x = g.vx + dx; M.view.y = g.vy + dy; applyView(); }
}
function onUp(e) {
  if (!M.ptrs.has(e.pointerId)) return;
  M.ptrs.delete(e.pointerId);
  if (M.pinch) { if (M.ptrs.size < 2) M.pinch = null; M.g = null; return; }
  const g = M.g;
  if (!g || g.id !== e.pointerId) return;
  M.g = null;
  clearTimeout(M.timers.long);
  M.stage.classList.remove('panning');
  M.els.get(g.ref)?.classList.remove('drag');
  if (g.long) return;
  if (g.moved) {
    if (g.mode === 'node' && M.live) { const { ref, x, y } = M.live; M.live = null; dropAt(ref, x, y); relayout(); }
    return;
  }
  if (e.type === 'pointercancel') return;
  if (g.mode === 'link') { onLinkClick(g.link); return; }
  if (g.mode === 'node') { onNodeTap(g.ref); return; }
  // background: single tap clears, double tap adds an idea
  hidePop();
  if (!M.linking) select('');
  const now = Date.now();
  const lt = M.lastTap;
  if (lt && now - lt.t < 380 && Math.hypot(e.clientX - lt.x, e.clientY - lt.y) < 26) { M.lastTap = null; if (!M.linking) createIdeaAt(toWorld(e.clientX, e.clientY)); } else M.lastTap = { t: now, x: e.clientX, y: e.clientY };
}
function onWheel(e) {
  e.preventDefault();
  if (e.shiftKey && !e.ctrlKey) { M.view.x -= e.deltaY || e.deltaX; applyView(); hidePop(); return; }
  const unit = e.deltaMode === 1 ? 16 : 1;
  zoomAt(Math.exp(-e.deltaY * unit * (e.ctrlKey ? 0.01 : 0.0015)), e.clientX, e.clientY);
}
function onKey(e) {
  const nodeEl = e.target.closest?.('.mm-node');
  if (e.key === 'Escape') { if (M.linking) setLinking(false); hidePop(); return; }
  if (nodeEl && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onNodeTap(nodeEl.dataset.ref); return; }
  if (nodeEl && (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10'))) { e.preventDefault(); showPop(nodeEl.dataset.ref); return; }
  if (e.target.closest?.('.mm-pop')) return;
  const pan = { ArrowLeft: [60, 0], ArrowRight: [-60, 0], ArrowUp: [0, 60], ArrowDown: [0, -60] }[e.key];
  if (pan && e.target === M.stage) { e.preventDefault(); M.view.x += pan[0]; M.view.y += pan[1]; applyView(); return; }
  if (e.key === '+' || e.key === '=') { e.preventDefault(); zoomCenter(1.25); } else if (e.key === '-') { e.preventDefault(); zoomCenter(0.8); } else if (e.key === '0') { e.preventDefault(); fit(); }
}

/* ---------- toolbar / actions ---------- */
async function onAction(a) {
  const ref = M.el.querySelector('.mm-pop')?.dataset.ref || M.sel;
  const n = M.nodes.get(ref);
  switch (a) {
    case 'zin': zoomCenter(1.25); break;
    case 'zout': zoomCenter(0.8); break;
    case 'fit': fit(); break;
    case 'retry': load(false); break;
    case 'clear': M.f = { ...M.f, project: '', person: '', mode: 'all' }; syncToolbar(); rebuild(); fit(); break;
    case 'new': { const r = M.stage.getBoundingClientRect(); createIdeaAt(toWorld(r.left + r.width / 2, r.top + r.height / 2)); break; }
    case 'linkmode': if (M.linking) setLinking(false); else { hidePop(); setLinking(true, linkable(M.sel) ? M.sel : ''); } break;
    case 'linkcancel': setLinking(false); break;
    case 'reset':
      if (await confirmBox('إعادة الترتيب', 'ستعود العقد التي حرّكتها على هذا الجهاز إلى أماكنها التلقائية.', 'إعادة الترتيب')) { store.write(localKey(), null); rebuild(); paintResetBtn(); fit(); }
      break;
    case 'open': hidePop(); if (n?.kind === 'task') openTask(n.t.id); else if (n?.i?.task) openTask(n.i.task); break;
    case 'proj': hidePop(); if (n?.p) location.hash = `#/project/${encodeURIComponent(n.p.id)}`; break;
    case 'link': hidePop(); setLinking(true, ref); break;
    case 'edit': hidePop(); if (n?.i) editIdea(n.i); break;
    case 'del': hidePop(); if (n?.i) deleteIdea(n.i); break;
    case 'convert': hidePop(); if (n?.i) convertIdea(n.i); break;
    case 'unpin': hidePop(); setLocal(ref, null); relayout(); paintResetBtn(); break;
    default: break;
  }
}
function syncSegs() {
  M.el?.querySelectorAll('[data-mode]').forEach((b) => { const on = b.dataset.mode === M.f.mode; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
}
function syncToolbar() {
  syncSegs();
  const p = M.el.querySelector('[name="mm-project"]'); if (p) p.value = M.f.project;
  const w = M.el.querySelector('[name="mm-person"]'); if (w) w.value = M.f.person;
}
const projectOptions = () => `<option value="">كل المشاريع</option>${S.projects.filter((p) => p.status !== 'مؤرشف').map((p) => `<option value="${esc(p.id)}"${M.f.project === p.id ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}<option value="none"${M.f.project === 'none' ? ' selected' : ''}>بدون مشروع</option>`;

/* ---------- data ---------- */
async function load(quiet = false) {
  const my = ++M.req;
  const r = await act('mind', {}, { reload: false, quiet });
  if (my !== M.req || !M.el) return;
  if (r) {
    let pos = r.pos || {};
    if (Array.isArray(pos)) pos = Object.fromEntries(pos.map((p) => [p.ref, { x: p.x, y: p.y }]));
    // archived ideas stay in «الأرشيف»
    const ideas = Array.isArray(r.ideas) ? r.ideas.filter((d) => !d.archived) : [];
    const gone = new Set((r.ideas || []).filter((d) => d.archived).map((d) => `i:${d.id}`));
    M.data = { ideas, links: Array.isArray(r.links) ? r.links.filter((l) => !gone.has(l.a) && !gone.has(l.b)) : [], pos: { ...pos } };
    for (const [ref, p] of M.pending) M.data.pos[ref] = p;
    M.failed = false;
  } else if (!M.loaded) M.failed = true;
  const firstTime = !M.loaded;
  M.loaded = true;
  if (M.g?.mode === 'node' && M.g.moved) return; // don't redraw under a drag; the next sync will
  rebuild();
  if (firstTime && !restoreView()) fit(false);
}

/* ---------- view ---------- */
function render() {
  const sup = isSup();
  const can = canAdd();
  const touch = coarse();
  const seg = (v, l) => `<button type="button" data-mode="${v}" class="${M.f.mode === v ? 'on' : ''}" aria-pressed="${M.f.mode === v}">${l}</button>`;
  return `<div class="mm">
    <header class="mm-head">
      <div class="mm-title"><span class="mm-ico">${icon('tree')}</span><div><h1>الخريطة الذهنية</h1><p>شجرة العمل والأفكار المشتركة في لوحة واحدة.</p></div></div>
      <div class="mm-tools" role="toolbar" aria-label="أدوات الخريطة">
        <label class="search mm-search">${icon('search')}<input type="search" name="mm-q" placeholder="ابحث في الخريطة…" value="${esc(M.f.q)}" aria-label="بحث"><output data-hits></output></label>
        <select name="mm-project" aria-label="المشروع">${projectOptions()}</select>
        ${sup ? `<select name="mm-person" aria-label="الشخص"><option value="">كل الفريق</option>${S.team.filter((m) => m.role !== 'client').map((m) => `<option value="${esc(m.name)}"${M.f.person === m.name ? ' selected' : ''}>${esc(m.name)}</option>`).join('')}</select>` : ''}
        <div class="segs" role="group" aria-label="العرض">${seg('all', 'الكل')}${seg('ideas', `${icon('bulb')}الأفكار فقط`)}${seg('tasks', `${icon('checklist')}المهام فقط`)}</div>
        ${can ? `<button type="button" class="btn sm ghost" data-act="linkmode" title="اختر عقدتين لربطهما">${icon('link')}ربط</button>
        <button type="button" class="btn sm primary" data-act="new">${icon('plus')}فكرة جديدة</button>` : ''}
        <button type="button" class="btn sm ghost" data-act="reset" hidden>${icon('undo')}إعادة الترتيب</button>
      </div>
    </header>
    <div class="mm-stage" tabindex="0" aria-label="لوحة الخريطة الذهنية: اسحب للتنقل، واستخدم + و − للتكبير">
      <div class="mm-world"><svg class="mm-svg" width="1" height="1" aria-hidden="true"></svg><div class="mm-nodes"></div></div>
      <div class="mm-linkbar" hidden>${icon('link')}<span></span><button type="button" class="btn sm ghost" data-act="linkcancel">إلغاء</button></div>
      <div class="mm-pop" role="dialog" aria-label="خيارات العقدة" hidden></div>
      <div class="mm-state" role="status"></div>
      <div class="mm-zoom" role="group" aria-label="التكبير">
        <button type="button" class="icon-btn" data-act="zin" aria-label="تكبير">${icon('zoomin')}</button>
        <output data-zoom>100٪</output>
        <button type="button" class="icon-btn" data-act="zout" aria-label="تصغير">${icon('zoomout')}</button>
        <button type="button" class="icon-btn" data-act="fit" aria-label="ملاءمة الشاشة">${icon('fit')}</button>
      </div>
      <ul class="mm-legend" aria-label="مفتاح الألوان">
        <li><i style="--c:var(--st-todo)"></i>لم تبدأ</li><li><i style="--c:var(--st-prog)"></i>قيد التنفيذ</li><li><i style="--c:var(--st-rev)"></i>مراجعة</li><li><i style="--c:var(--st-done)"></i>منجزة</li><li><i class="dash"></i>رابط</li>
      </ul>
      <p class="mm-hint">${touch ? 'إصبع للتنقل · إصبعان للتكبير · ضغطة مطوّلة لفكرة جديدة' : 'اسحب للتنقل · العجلة للتكبير · انقر مرتين لفكرة جديدة · زر الفأرة الأيمن على العقدة للخيارات'}</p>
    </div>
  </div>`;
}

function mount(el) {
  M.el = el;
  M.stage = el.querySelector('.mm-stage');
  M.world = el.querySelector('.mm-world');
  M.loaded = false; M.failed = false; M.sel = ''; M.seen.clear(); M.linking = false; M.linkFrom = ''; M.g = null; M.pinch = null; M.ptrs.clear();
  const r = M.stage.getBoundingClientRect();
  M.view = { x: r.width * 0.72, y: r.height / 2, k: 0.8 };
  applyView();
  paintState();
  paintResetBtn();

  const on = (t, ev, fn, o) => { t.addEventListener(ev, fn, o); M.off.push(() => t.removeEventListener(ev, fn, o)); };
  on(M.stage, 'pointerdown', onDown);
  on(M.stage, 'pointermove', onMove);
  on(M.stage, 'pointerup', onUp);
  on(M.stage, 'pointercancel', onUp);
  on(M.stage, 'lostpointercapture', (e) => { if (M.ptrs.has(e.pointerId)) onUp({ ...e, type: 'pointercancel', pointerId: e.pointerId, clientX: e.clientX, clientY: e.clientY }); });
  on(M.stage, 'wheel', onWheel, { passive: false });
  on(M.stage, 'keydown', onKey);
  on(M.stage, 'contextmenu', (e) => { const n = e.target.closest('.mm-node'); if (n) { e.preventDefault(); showPop(n.dataset.ref); } });
  on(el, 'click', (e) => { const b = e.target.closest('[data-act]'); if (b && el.contains(b)) onAction(b.dataset.act); const m = e.target.closest('[data-mode]'); if (m) { M.f.mode = m.dataset.mode; syncSegs(); rebuild(); } });
  on(el, 'change', (e) => {
    if (e.target.name === 'mm-project') { M.f.project = e.target.value; rebuild(); fit(); }
    if (e.target.name === 'mm-person') { M.f.person = e.target.value; rebuild(); fit(); }
  });
  const q = el.querySelector('[name="mm-q"]');
  on(q, 'input', () => { clearTimeout(M.timers.q); M.timers.q = setTimeout(() => { const was = !!M.f.q.trim(); M.f.q = q.value; if (was !== !!M.f.q.trim()) rebuild(); else highlight(); }, 160); });
  on(q, 'keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    M.f.q = q.value; highlight();
    const hit = [...M.els].find(([, x]) => x.classList.contains('hit'));
    if (hit) { const n = M.nodes.get(hit[0]); centerOn(n); hit[1].classList.remove('pulse'); void hit[1].offsetWidth; hit[1].classList.add('pulse'); }
  });
  const synced = () => { if (M.el) load(true); };
  on(document, 'a100:synced', synced);
  load(false);
}

function unmount() {
  flushPos();
  M.off.forEach((f) => f()); M.off = [];
  Object.values(M.timers).forEach(clearTimeout);
  cancelAnimationFrame(M.raf); M.raf = 0;
  M.el = null; M.stage = null; M.world = null; M.live = null; M.g = null; M.pinch = null; M.ptrs.clear();
  M.req++;
}

/** data changed elsewhere (task edits, sync): redraw the canvas only, keep the view and the toolbar */
function soft(el) {
  if (M.el !== el) { unmount(); mount(el); return; }
  const p = el.querySelector('[name="mm-project"]');
  if (p && document.activeElement !== p) p.innerHTML = projectOptions();
  if (M.loaded && !(M.g?.moved && M.g.mode === 'node')) { rebuild(); hidePop(); }
}

export const mind = { title: 'الخريطة الذهنية', private: true, render, mount, unmount, soft };
/** exported for tests only */
export const _mm = { autoLayout, curve, norm };
