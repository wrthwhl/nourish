// Sends notifications to a phone (Web Push). The text is encrypted for that phone: the service in between cannot read it.
// Standards: RFC 8291 (encryption) and RFC 8292 (who is sending).

type Bytes = Uint8Array<ArrayBuffer>;
export type Phone = { endpoint: string; p256dh: string; auth: string };
export type PushKey = { public: string; private: JsonWebKey };
export type Message = { id: string; title: string; body: string; url: string; actions: { action: string; title: string }[]; /** Shown without a sound, only to see whether it arrives. */ check?: true };

const EC = { name: 'ECDH', namedCurve: 'P-256' } as const;
const SIGN = { name: 'ECDSA', namedCurve: 'P-256' } as const;
const text = (s: string): Bytes => new TextEncoder().encode(s);
export const toBase64 = (b: ArrayBuffer | Bytes) => btoa(String.fromCharCode(...new Uint8Array(b))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
export const fromBase64 = (s: string): Bytes => Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
const join = (...parts: Bytes[]): Bytes => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

/** The services browsers use. Nothing is ever sent anywhere else. */
const SERVICES = ['googleapis.com', 'google.com', 'push.services.mozilla.com', 'push.apple.com', 'notify.windows.com'];
export function isPushService(endpoint: string): boolean {
  if (!URL.canParse(endpoint)) return false;
  const { protocol, hostname, port } = new URL(endpoint);
  return protocol === 'https:' && !port && SERVICES.some((s) => hostname.endsWith(`.${s}`));
}

export async function newKey(): Promise<PushKey> {
  const pair = (await crypto.subtle.generateKey(SIGN, true, ['sign', 'verify'])) as CryptoKeyPair;
  return { public: toBase64((await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer), private: (await crypto.subtle.exportKey('jwk', pair.privateKey)) as JsonWebKey };
}

async function derive(salt: Bytes, secret: Bytes, info: Bytes, length: number): Promise<Bytes> {
  const key = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8));
}

/** `fixed` is only for the test with the official example. */
export async function encrypt(phone: Phone, plain: string, fixed?: { salt: Bytes; pair: CryptoKeyPair }): Promise<Bytes> {
  const salt = fixed?.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const pair = fixed?.pair ?? ((await crypto.subtle.generateKey(EC, true, ['deriveBits'])) as CryptoKeyPair);
  const theirs = fromBase64(phone.p256dh);
  const mine = new Uint8Array((await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: await crypto.subtle.importKey('raw', theirs, EC, false, []) }, pair.privateKey, 256));
  const secret = await derive(fromBase64(phone.auth), shared, join(text('WebPush: info\0'), theirs, mine), 32);
  const key = await crypto.subtle.importKey('raw', await derive(salt, secret, text('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['encrypt']);
  const iv = await derive(salt, secret, text('Content-Encoding: nonce\0'), 12);
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, join(text(plain), new Uint8Array([2]))));
  return join(salt, new Uint8Array([0, 0, 16, 0, mine.length]), mine, sealed);
}

/** Proves to the service that this app is sending, and not somebody else. `site` tells them who to ask. */
export async function signature(key: PushKey, endpoint: string, site: string, now = Date.now()): Promise<string> {
  const part = (o: object) => toBase64(text(JSON.stringify(o)));
  const claim = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: site })}`;
  const signer = await crypto.subtle.importKey('jwk', key.private, SIGN, false, ['sign']);
  return `vapid t=${claim}.${toBase64(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, signer, text(claim)))}, k=${key.public}`;
}

/** "gone" means the phone has turned notifications off. `seconds` is how long the service keeps trying. */
export async function send(phone: Phone, key: PushKey, site: string, message: Message, seconds: number): Promise<'sent' | 'gone' | 'failed'> {
  try {
    const res = await fetch(phone.endpoint, {
      method: 'POST',
      headers: { TTL: String(seconds), Urgency: 'high', 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', Authorization: await signature(key, phone.endpoint, site) },
      body: await encrypt(phone, JSON.stringify(message)),
    });
    if (res.ok) return 'sent';
    console.warn('Notification refused:', res.status);
    return res.status === 404 || res.status === 410 ? 'gone' : 'failed';
  } catch (e) {
    console.warn('Notification not sent:', (e as Error).name);
    return 'failed';
  }
}
