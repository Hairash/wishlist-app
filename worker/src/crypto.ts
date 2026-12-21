const encoder = new TextEncoder();

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(value: string): Uint8Array {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function toHex(buffer: ArrayBuffer): string {
  return [...new Uint8Array(buffer)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

const keyCache = new Map<string, Promise<CryptoKey>>();

function hmacKey(secret: string): Promise<CryptoKey> {
  let key = keyCache.get(secret);
  if (!key) {
    key = crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
      'sign',
      'verify',
    ]);
    keyCache.set(secret, key);
  }
  return key;
}

/** Constant-time string comparison (no early exit on first differing byte). */
export function timingSafeEqual(a: string, b: string): boolean {
  const left = encoder.encode(a);
  const right = encoder.encode(b);
  let diff = left.length ^ right.length;
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    diff |= (left[i] ?? 0) ^ (right[i] ?? 0);
  }
  return diff === 0;
}

/**
 * Produces `<base64url(json)>.<base64url(hmac)>`. `purpose` is mixed into the MAC so a value
 * signed for one cookie can't be replayed as another.
 */
export async function signValue(secret: string, purpose: string, value: unknown): Promise<string> {
  const payload = toBase64Url(encoder.encode(JSON.stringify(value)));
  const mac = await crypto.subtle.sign('HMAC', await hmacKey(secret), encoder.encode(`${purpose}.${payload}`));
  return `${payload}.${toBase64Url(new Uint8Array(mac))}`;
}

export async function verifyValue(secret: string, purpose: string, token: string): Promise<unknown> {
  const [payload, mac, extra] = token.split('.');
  if (!payload || !mac || extra !== undefined) {
    return null;
  }
  try {
    const valid = await crypto.subtle.verify(
      'HMAC',
      await hmacKey(secret),
      fromBase64Url(mac),
      encoder.encode(`${purpose}.${payload}`),
    );
    return valid ? JSON.parse(new TextDecoder().decode(fromBase64Url(payload))) : null;
  } catch {
    return null;
  }
}

export async function sha1Hex(value: string): Promise<string> {
  return toHex(await crypto.subtle.digest('SHA-1', encoder.encode(value)));
}
