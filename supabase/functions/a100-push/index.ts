// =====================================================================
// a100-push: إشعارات الجوال لـ«غرفة عمليات المئوية» (Web Push، مجاني بالكامل)
//
// تستدعيها قاعدة البيانات فقط (pg_net) بعد أي حدث يستحق إشعاراً.
// لا تحتاج أسراراً في الإعدادات: مفتاح VAPID يصل داخل الطلب من قاعدة البيانات،
// والدالة ترفض أي مفتاح لا يطابق البصمة KEY_HASH أدناه (فلا يستطيع أحد استغلالها).
//
// التشفير: RFC 8291 (aes128gcm) + توقيع VAPID (RFC 8292) بـ Web Crypto فقط،
// ويعمل مع Apple (آيفون) و Google (أندرويد/كروم) و Mozilla و Microsoft.
// =====================================================================

const KEY_HASH = 'b46c6a89505613cd25def2eb550a3933d06f96425e3d553e5df93cf81c89a253';

const enc = new TextEncoder();

function b64uEncode(bytes) {
  let s = '';
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function b64uDecode(str) {
  const s = String(str).replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(s + '='.repeat((4 - (s.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function concat(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
async function hmac(key, data) {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, data));
}
async function sha256hex(text) {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(text)));
  return [...h].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** RFC 8291: encrypt one payload for one subscription (single aes128gcm record) */
export async function encryptPayload(sub, plaintext) {
  const uaPublic = b64uDecode(sub.keys.p256dh);
  const authSecret = b64uDecode(sub.keys.auth);
  const local = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', local.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, local.privateKey, 256));
  const prkKey = await hmac(authSecret, ecdh);
  const ikm = (await hmac(prkKey, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic, new Uint8Array([1])))).slice(0, 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, concat(enc.encode('Content-Encoding: aes128gcm\0'), new Uint8Array([1])))).slice(0, 16);
  const nonce = (await hmac(prk, concat(enc.encode('Content-Encoding: nonce\0'), new Uint8Array([1])))).slice(0, 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, concat(plaintext, new Uint8Array([2]))));
  const header = new Uint8Array(21);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096);
  header[20] = asPublic.length;
  return concat(header, asPublic, cipher);
}

/** RFC 8292: VAPID Authorization header for one push service origin */
export async function vapidAuthorization(audience, vapid, signKey) {
  const head = b64uEncode(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64uEncode(enc.encode(JSON.stringify({ aud: audience, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: vapid.subject })));
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, signKey, enc.encode(`${head}.${claims}`));
  return `vapid t=${head}.${claims}.${b64uEncode(sig)}, k=${vapid.publicKey}`;
}

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

export async function handle(req) {
  if (req.method !== 'POST') return new Response('a100-push', { status: 200 });
  let body;
  try { body = await req.json(); } catch { return json({ error: 'bad_json' }, 400); }
  const vapid = body && body.vapid;
  const jwk = vapid && vapid.privateJWK;
  if (!jwk || !jwk.d || (await sha256hex(jwk.d)) !== KEY_HASH) return json({ error: 'forbidden' }, 403);
  const signKey = await crypto.subtle.importKey(
    'jwk', { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y, d: jwk.d, ext: true },
    { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'],
  );
  const items = Array.isArray(body.items) ? body.items.slice(0, 500) : [];
  const auths = new Map();
  const gone = [];
  const failed = [];
  let sent = 0;
  await Promise.all(items.map(async (it) => {
    try {
      const endpoint = it.sub.endpoint;
      const audience = new URL(endpoint).origin;
      if (!auths.has(audience)) auths.set(audience, vapidAuthorization(audience, vapid, signKey));
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: await auths.get(audience),
          'Content-Encoding': 'aes128gcm',
          'Content-Type': 'application/octet-stream',
          TTL: '86400',
          Urgency: 'high',
        },
        body: await encryptPayload(it.sub, enc.encode(JSON.stringify(it.payload))),
      });
      if (res.status === 404 || res.status === 410) { gone.push(endpoint); await res.body?.cancel(); }
      else if (res.ok) { sent++; await res.body?.cancel(); }
      else failed.push(`${res.status} ${(await res.text()).slice(0, 160)}`);
    } catch (e) {
      failed.push(String(e && e.message || e).slice(0, 160));
    }
  }));
  return json({ sent, gone, failed: failed.slice(0, 10) });
}

if (typeof Deno !== 'undefined') Deno.serve(handle);
