// Signs in to Google and calls the Search Console API. Read-only: it only ever asks for the read-only scope.
import { createHash, createSign, randomBytes } from 'node:crypto';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

const SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
/** Outside the project, so it can't be committed. */
export const KEY_FILE = process.env.SEARCH_CONSOLE_KEY ?? join(homedir(), '.config', 'open-ring', 'search-console.json');

/** Either a service account key from Google Cloud, or what `login` saves. */
export type Key =
  | { type: 'service_account'; client_email: string; private_key: string }
  | { type: 'authorized_user'; client_id: string; client_secret: string; refresh_token: string };

async function readKey(): Promise<Key> {
  let text: string;
  try { text = await readFile(KEY_FILE, 'utf8'); } catch { throw new Error(`No Google key at ${KEY_FILE}. See tools/search-console/README.md for the one-time setup.`); }
  let key: Partial<Key>;
  try { key = JSON.parse(text) as Partial<Key>; } catch { throw new Error(`${KEY_FILE} is not valid JSON.`); }
  if (key.type !== 'service_account' && key.type !== 'authorized_user') throw new Error(`${KEY_FILE} is not a service account key or a saved sign-in. An OAuth client file has to go through "login" first.`);
  return key as Key;
}

const base64url = (value: string | Buffer) => Buffer.from(value).toString('base64url');
export function assertion(key: Extract<Key, { type: 'service_account' }>, now: number): string {
  const seconds = Math.floor(now / 1000);
  const body = `${base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${base64url(JSON.stringify({ iss: key.client_email, scope: SCOPE, aud: TOKEN_URL, iat: seconds, exp: seconds + 3600 }))}`;
  return `${body}.${createSign('RSA-SHA256').update(body).sign(key.private_key, 'base64url')}`;
}

async function token(form: Record<string, string>): Promise<{ access_token: string; expires_in: number; refresh_token?: string }> {
  const response = await fetch(TOKEN_URL, { method: 'POST', body: new URLSearchParams(form), signal: AbortSignal.timeout(30_000) });
  const reply = await response.json().catch(() => ({})) as { error?: string; error_description?: string };
  if (!response.ok) throw new Error(`Google refused the sign-in: ${reply.error_description ?? reply.error ?? response.status}.${reply.error === 'invalid_grant' ? ' Run "login" again, or check this computer\'s clock.' : ''}`);
  return reply as { access_token: string; expires_in: number; refresh_token?: string };
}

let held: { value: string; until: number } | null = null;
async function accessToken(): Promise<string> {
  if (held && held.until > Date.now()) return held.value;
  const key = await readKey();
  const got = await token(key.type === 'service_account'
    ? { grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: assertion(key, Date.now()) }
    : { grant_type: 'refresh_token', client_id: key.client_id, client_secret: key.client_secret, refresh_token: key.refresh_token });
  held = { value: got.access_token, until: Date.now() + (got.expires_in - 60) * 1000 };
  return held.value;
}

export type Api = (url: string, body?: object) => Promise<unknown>;
export const api: Api = async (url, body) => {
  const response = await fetch(url, {
    method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${await accessToken()}`, ...(body && { 'Content-Type': 'application/json' }) },
    ...(body && { body: JSON.stringify(body) }), signal: AbortSignal.timeout(60_000),
  });
  if (response.ok) return response.json();
  const message = (await response.json().catch(() => null) as { error?: { message?: string } } | null)?.error?.message;
  if (response.status === 401) held = null;
  throw new Error(`Search Console answered ${response.status}: ${message ?? response.statusText}`);
};

/** Opens Google's own sign-in page in the browser and saves the result. Takes the "Desktop app" client file from Google Cloud. */
export async function login(clientFile: string): Promise<void> {
  const client = (JSON.parse(await readFile(clientFile, 'utf8')) as { installed?: { client_id: string; client_secret: string } }).installed;
  if (!client) throw new Error('That is not a "Desktop app" OAuth client file.');
  const verifier = base64url(randomBytes(48)); const state = base64url(randomBytes(24));
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const redirect_uri = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const address = `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
    client_id: client.client_id, redirect_uri, response_type: 'code', scope: SCOPE, access_type: 'offline', prompt: 'consent', state,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
  })}`;
  console.log(`Open this address and sign in with the Google account that owns the Search Console property:\n\n${address}\n`);
  try {
    const code = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Nobody signed in within 15 minutes.')), 900_000);
      server.on('request', (request, response) => {
        const sent = new URL(request.url ?? '/', redirect_uri).searchParams;
        if (sent.get('state') !== state) { response.writeHead(404).end(); return; }
        clearTimeout(timer); response.setHeader('Content-Type', 'text/plain'); response.setHeader('Connection', 'close');
        const value = sent.get('code');
        response.end(value ? 'Signed in. You can close this tab.' : 'Google did not sign you in. Go back to the terminal.');
        if (value) resolve(value); else reject(new Error(`Google did not sign you in: ${sent.get('error') ?? 'no code'}.`));
      });
    });
    const got = await token({ grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri, client_id: client.client_id, client_secret: client.client_secret });
    if (!got.refresh_token) throw new Error('Google sent no lasting sign-in. Remove the app at myaccount.google.com/permissions, then try again.');
    await mkdir(dirname(KEY_FILE), { recursive: true, mode: 0o700 });
    await writeFile(KEY_FILE, JSON.stringify({ type: 'authorized_user', client_id: client.client_id, client_secret: client.client_secret, refresh_token: got.refresh_token } satisfies Key), { mode: 0o600 });
    await chmod(KEY_FILE, 0o600);
    console.log(`Saved to ${KEY_FILE}.`);
  } finally { server.close(); }
}
