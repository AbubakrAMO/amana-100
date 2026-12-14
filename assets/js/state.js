const read = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } };
const write = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };

export const S = {
  token: read('a100.token', ''),
  me: read('a100.me', null),
  scope: 'none', // none | public | full
  version: '',
  tasks: [], // members: only their own tasks (the server filters); supervisors: everything
  cancelled: [], // «ملغاة»: kept apart so no count or board includes them
  archived: [], // archived tasks: out of every list and count, restorable from «الأرشيف»
  pub: [], // every task without names or titles: totals, progress and the campaign route for everyone
  projects: [], // [{ id, name, descr, color, owner, status, sort }]
  suggestNew: 0, // supervisors: suggestions waiting for a reply
  approvals: [],
  team: [],
  names: [], // everyone who can sign in (the login list)
  lists: { status: [], priority: [], phase: [], approval: [] },
  activity: [],
  threads: {}, // task id → { n, last, by }
  lastActivity: '',
  unread: 0, // notifications for me
  announcements: [],
  pushOn: false, // the server can send phone notifications
  pushKey: '', // public VAPID key for subscribing
  online: [], // names with the site open right now (Realtime presence)
  live: false, // Realtime socket connected
  syncedAt: 0,
  sync: 'idle', // idle | ok | saving | error | offline
  loaded: false,
  ui: {
    view: read('a100.view', 'board'),
    q: '', phase: '', person: '', status: '', priority: '', late: false, mine: false,
    sort: 'due', dir: 1,
  },
};

export function setSession(token, me) {
  S.token = token || '';
  S.me = me || null;
  write('a100.token', token || null);
  write('a100.me', me || null);
}
export const saveView = (v) => { S.ui.view = v; write('a100.view', v); };

/** filled by app.js so modules can ask for a redraw without importing the router */
export const hooks = { rerender: () => {}, refresh: async () => {} };

export const isSup = () => S.scope === 'full' && S.me?.role === 'supervisor';
/** signed-in team member (not supervisor, not client) */
export const isMember = () => S.scope === 'full' && S.me?.role === 'member';
/** tasks to count for totals / progress / route: every task (anonymous for non-supervisors) */
export const statTasks = () => (isSup() || !S.pub.length ? S.tasks : S.pub);
export const projectOf = (id) => S.projects.find((p) => p.id === id) || null;
/** archived projects (status «مؤرشف») leave lists and pickers; projectOf still finds them */
export const isArchivedProject = (p) => !!p && (p.status === 'مؤرشف' || !!p.archived);
export const liveProjects = () => S.projects.filter((p) => !isArchivedProject(p));
/** co-assignees: «مشاركون» column, names separated by «،» */
export const withList = (t) => String(t?.with || '').split(/[،,]/).map((x) => x.trim()).filter(Boolean);
export const isOn = (t, name) => !!name && (t.assignee === name || withList(t).includes(name));
export const canEdit = (t) => S.scope === 'full' && !!S.me && S.me.role !== 'client' && (S.me.role === 'supervisor' || isOn(t, S.me.name));
/** read marks for chats are kept per browser */
export const seenAt = (id) => read('a100.seen', {})[id] || '';
export const markSeen = (id, at) => { const m = read('a100.seen', {}); m[id] = at || new Date().toISOString(); write('a100.seen', m); };
export const unread = (id) => { const th = S.threads[id]; return !!th && th.by !== S.me?.name && th.last > seenAt(id); };
export const canAdd = () => S.scope === 'full' && !!S.me && S.me.role !== 'client';

/** small per-browser preferences */
const PREF_DEFAULT = { sound: true, desk: true, motion: true };
export const prefs = {
  get: (k) => ({ ...PREF_DEFAULT, ...read('a100.prefs', {}) })[k],
  set: (k, v) => {
    write('a100.prefs', { ...PREF_DEFAULT, ...read('a100.prefs', {}), [k]: v });
    if (k === 'motion') applyMotion();
  },
};
/** motion follows the site's own «الحركات» switch (on by default), not the OS «reduce motion» setting:
 *  many Windows machines ship with animations off, which silenced the whole site on desktop.
 *  html.still is what the CSS listens to; 'a100:motion' tells running effects to start or stop. */
export const motionOn = () => prefs.get('motion') !== false;
export function applyMotion() {
  document.documentElement.classList.toggle('still', !motionOn());
  document.dispatchEvent(new CustomEvent('a100:motion', { detail: { on: motionOn() } }));
}
document.documentElement.classList.toggle('still', !motionOn());
export const store = { read, write };
