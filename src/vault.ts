/**
 * Encryption for account storage. The password never leaves the browser.
 *
 *   password -> PBKDF2 -> auth key (proves who you are to the server)
 *                      -> wrap key (encrypts the data key)
 *   data key (random)  -> encrypts the readings
 *
 * Changing anything here locks people out of what they have stored.
 */
const ROUNDS = 600_000;
const text = new TextEncoder();
type Bytes = Uint8Array<ArrayBuffer>;

export function toBase64(bytes: Bytes): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(s);
}
const fromBase64 = (s: string): Bytes => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export async function deriveKeys(username: string, password: string): Promise<{ auth: string; wrap: CryptoKey }> {
  const secret = await crypto.subtle.importKey('raw', text.encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveBits']);
  const root = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: text.encode(`open-ring:v1:${username}`), iterations: ROUNDS }, secret, 256);
  const base = await crypto.subtle.importKey('raw', root, 'HKDF', false, ['deriveBits', 'deriveKey']);
  const use = (info: string) => ({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(), info: text.encode(info) });
  return {
    auth: toBase64(new Uint8Array(await crypto.subtle.deriveBits(use('auth'), base, 256))),
    wrap: await crypto.subtle.deriveKey(use('wrap'), base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']),
  };
}

async function encrypt(key: CryptoKey, plain: Bytes): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain));
  const out = new Uint8Array(12 + sealed.length);
  out.set(iv); out.set(sealed, 12);
  return toBase64(out);
}
async function decrypt(key: CryptoKey, sealed: string): Promise<Bytes> {
  const bytes = fromBase64(sealed);
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, 12) }, key, bytes.subarray(12)));
}

/** A new data key, encrypted for storage on the server. */
export const newWrappedKey = (wrap: CryptoKey): Promise<string> => encrypt(wrap, crypto.getRandomValues(new Uint8Array(32)));
/** The same data key, encrypted for a new password. What it has already encrypted stays readable. */
export const rewrapKey = async (from: CryptoKey, to: CryptoKey, wrapped: string): Promise<string> => encrypt(to, await decrypt(from, wrapped));
/** The key can be used by this browser but not read out of it. */
export const unwrapKey = async (wrap: CryptoKey, wrapped: string): Promise<CryptoKey> =>
  crypto.subtle.importKey('raw', await decrypt(wrap, wrapped), 'AES-GCM', false, ['encrypt', 'decrypt']);

const through = async (bytes: Bytes, stream: CompressionStream | DecompressionStream): Promise<Bytes> =>
  new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
export const seal = async (key: CryptoKey, value: unknown): Promise<string> =>
  encrypt(key, await through(text.encode(JSON.stringify(value)), new CompressionStream('gzip')));
export const unseal = async (key: CryptoKey, sealed: string): Promise<unknown> =>
  JSON.parse(new TextDecoder().decode(await through(await decrypt(key, sealed), new DecompressionStream('gzip'))));
