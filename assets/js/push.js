// Notifications on the phone and desktop (Web Push, free): Android and desktop browsers directly,
// iPhone (iOS 16.4+) once the app is added to the Home Screen.
export const swOK = typeof navigator !== 'undefined' && 'serviceWorker' in navigator;
export const pushOK = swOK && 'PushManager' in window && 'Notification' in window;
export const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const isAndroid = () => /Android/i.test(navigator.userAgent);
export const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

let regP = null;
/** one service worker for the whole site: offline copy of the app + push */
export function registerSW() {
  if (!swOK) return Promise.resolve(null);
  regP ||= navigator.serviceWorker.register('sw.js').catch(() => null);
  return regP;
}

const b64uToBytes = (s) => {
  const t = String(s).replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(t + '='.repeat((4 - (t.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};

/** 'unsupported' | 'install' (iPhone: add to Home Screen first) | 'denied' | 'off' | 'on' */
export async function pushStatus() {
  if (!pushOK) return isIOS() && !isStandalone() ? 'install' : 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  const reg = await registerSW();
  const sub = await reg?.pushManager?.getSubscription().catch(() => null);
  return sub && Notification.permission === 'granted' ? 'on' : 'off';
}

/** ask permission (call from a click), subscribe this device, and register it with the server */
export async function enablePush(call, publicKey, ua = '') {
  if (!pushOK) throw new Error(isIOS() ? 'على الآيفون: أضف التطبيق إلى الشاشة الرئيسية أولاً، ثم فعّل الإشعارات من داخله.' : 'هذا المتصفح لا يدعم الإشعارات.');
  if (!publicKey) throw new Error('إشعارات الجوال لم تُفعَّل في الخادم بعد. اطلب من المشرف تشغيل ملف التفعيل.');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('لم يُسمح بالإشعارات. فعّلها من إعدادات المتصفح لهذا الموقع ثم حاول مجدداً.');
  const reg = await registerSW();
  if (!reg) throw new Error('تعذّر تشغيل خدمة الإشعارات في هذا المتصفح.');
  await navigator.serviceWorker.ready;
  const want = b64uToBytes(publicKey);
  let sub = await reg.pushManager.getSubscription();
  if (sub) {
    const raw = sub.options?.applicationServerKey;
    const have = raw ? new Uint8Array(raw) : null;
    if (have && (have.length !== want.length || have.some((b, i) => b !== want[i]))) { await sub.unsubscribe(); sub = null; }
  }
  if (!sub) {
    const tryOnce = () => reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: want });
    try { sub = await tryOnce(); } catch {
      // a stale subscription or a hiccup at the browser's push service: clear and retry once
      await (await reg.pushManager.getSubscription().catch(() => null))?.unsubscribe().catch(() => {});
      await new Promise((r) => setTimeout(r, 800));
      try { sub = await tryOnce(); } catch {
        const brave = !!navigator.brave;
        throw new Error(brave
          ? 'متصفح Brave يوقف الإشعارات افتراضياً: افتح brave://settings/privacy وفعّل «Use Google services for push messaging» ثم أعد تشغيل المتصفح وحاول مجدداً، أو استخدم Chrome.'
          : 'المتصفح لم يستطع الاتصال بخدمة الإشعارات. أوقف أي VPN أو مانع إعلانات لهذا الموقع وحاول مجدداً، أو جرّب Chrome، أو فعّلها من تطبيق الجوال.');
      }
    }
  }
  return call('subscribePush', { sub: sub.toJSON(), ua });
}

export async function disablePush(call) {
  const reg = await registerSW();
  const sub = await reg?.pushManager?.getSubscription();
  if (!sub) return;
  try { await call('unsubscribePush', { endpoint: sub.endpoint }); } catch { /* unsubscribe locally anyway */ }
  await sub.unsubscribe();
}

/** endpoints can rotate: keep the server's copy fresh on every start */
export async function refreshPush(call, publicKey, ua = '') {
  if (!pushOK || !publicKey || Notification.permission !== 'granted') return false;
  const reg = await registerSW();
  const sub = await reg?.pushManager?.getSubscription().catch(() => null);
  if (!sub) return false;
  call('subscribePush', { sub: sub.toJSON(), ua }).catch(() => {});
  return true;
}

/** unread count on the app icon (iPhone Home Screen apps, installed desktop apps) */
export function setBadge(n) {
  try {
    if (n > 0) navigator.setAppBadge?.(n)?.catch?.(() => {});
    else navigator.clearAppBadge?.()?.catch?.(() => {});
  } catch { /* unsupported */ }
}

export const deviceLabel = (kind) => {
  const ua = navigator.userAgent;
  const os = /iPhone|iPad/.test(ua) ? 'iPhone' : /Android/.test(ua) ? 'Android' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : 'جهاز';
  return `${kind} ${os}`;
};
