import type { D1Database, RateLimit } from '@cloudflare/workers-types';
import { MAX_ACCOUNT, MAX_BATCH } from './limits';

/**
 * Accounts, and storage for readings that the browser has already encrypted.
 * The slow password hashing happens in the browser (src/vault.ts): it is far over the 10 ms a free Worker gets.
 */
export interface Env {
  DB: D1Database;
  SIGN_IN_LIMIT: RateLimit;
}

const COOKIE = '__Host-session';
const SESSION_SECONDS = 90 * 24 * 3600;
const PAGE = 20;

class Refused extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
const sha256 = async (text: string) => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))));
const cookie = (value: string, seconds: number) => ({ 'Set-Cookie': `${COOKIE}=${value}; Path=/; Max-Age=${seconds}; HttpOnly; Secure; SameSite=Strict` });

async function body(request: Request, limit: number): Promise<Record<string, unknown>> {
  const length = Number(request.headers.get('Content-Length') ?? NaN);
  if (!(length <= limit)) throw new Refused(413, 'That request is too large.');
  try {
    const value: unknown = await request.json();
    if (value && typeof value === 'object') return value as Record<string, unknown>;
  } catch { /* refused below */ }
  throw new Refused(400, 'That request could not be read.');
}
function field(from: Record<string, unknown>, name: string, pattern: RegExp, message = 'That request could not be read.'): string {
  const value = from[name];
  if (typeof value !== 'string' || !pattern.test(value)) throw new Refused(400, message);
  return value;
}
const token = (request: Request) => request.headers.get('Cookie')?.split('; ').find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);

async function userId(request: Request, env: Env): Promise<number> {
  const value = token(request);
  const id = value && await env.DB.prepare('SELECT user_id FROM sessions WHERE token = ? AND expires > ?').bind(await sha256(value), Date.now()).first<number>('user_id');
  if (!id) throw new Refused(401, 'Your sign-in has expired. Sign in again.');
  return id;
}

async function limitSignIns(request: Request, env: Env): Promise<void> {
  const { success } = await env.SIGN_IN_LIMIT.limit({ key: request.headers.get('CF-Connecting-IP') ?? 'local' });
  if (!success) throw new Refused(429, 'Too many tries. Wait a minute, then try again.');
}

async function startSession(env: Env, user: number): Promise<Record<string, string>> {
  const value = hex(crypto.getRandomValues(new Uint8Array(32)));
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM sessions WHERE expires < ?').bind(now),
    env.DB.prepare('INSERT INTO sessions (token, user_id, expires) VALUES (?, ?, ?)').bind(await sha256(value), user, now + SESSION_SECONDS * 1000),
  ]);
  return cookie(value, SESSION_SECONDS);
}

const KEY = /^[A-Za-z0-9+/=]{40,200}$/;
const routes: Record<string, (request: Request, env: Env, url: URL) => Promise<Response>> = {
  async 'POST /api/signup'(request, env) {
    await limitSignIns(request, env);
    const sent = await body(request, 2000);
    const username = field(sent, 'username', /^[a-z0-9._-]{3,32}$/, 'Use 3 to 32 letters, numbers, dots, dashes or underscores for the username.');
    const id = await env.DB.prepare('INSERT INTO users (username, verifier, wrapped_key, created) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING RETURNING id')
      .bind(username, await sha256(field(sent, 'auth', KEY)), field(sent, 'wrappedKey', KEY), Date.now()).first<number>('id');
    if (!id) throw new Refused(409, 'That username is taken.');
    return json({}, 201, await startSession(env, id));
  },
  async 'POST /api/login'(request, env) {
    await limitSignIns(request, env);
    const sent = await body(request, 2000);
    const user = await env.DB.prepare('SELECT id, wrapped_key FROM users WHERE username = ? AND verifier = ?')
      .bind(field(sent, 'username', /^.{1,100}$/), await sha256(field(sent, 'auth', KEY))).first<{ id: number; wrapped_key: string }>();
    // The same answer for both, so it doesn't reveal which usernames exist.
    if (!user) throw new Refused(403, 'Wrong username or password.');
    return json({ wrappedKey: user.wrapped_key }, 200, await startSession(env, user.id));
  },
  async 'POST /api/password'(request, env) {
    await limitSignIns(request, env);
    const user = await userId(request, env);
    const sent = await body(request, 2000);
    const verifier = await sha256(field(sent, 'newAuth', KEY));
    // One transaction, so the password can't change while old sign-ins stay valid. The delete does nothing if the update didn't happen.
    const [changed] = await env.DB.batch([
      env.DB.prepare('UPDATE users SET verifier = ?, wrapped_key = ? WHERE id = ? AND verifier = ? RETURNING id')
        .bind(verifier, field(sent, 'wrappedKey', KEY), user, await sha256(field(sent, 'auth', KEY))),
      env.DB.prepare('DELETE FROM sessions WHERE user_id = ?1 AND EXISTS (SELECT 1 FROM users WHERE id = ?1 AND verifier = ?2)').bind(user, verifier),
    ]);
    if (!changed!.results.length) throw new Refused(403, "That isn't your current password.");
    return json({}, 200, await startSession(env, user));
  },
  async 'POST /api/logout'(request, env) {
    const value = token(request);
    if (value) await env.DB.prepare('DELETE FROM sessions WHERE token = ?').bind(await sha256(value)).run();
    return json({}, 200, cookie('', 0));
  },
  async 'DELETE /api/account'(request, env) {
    // Sessions and batches go with it.
    await env.DB.prepare('DELETE FROM users WHERE id = ?').bind(await userId(request, env)).run();
    return json({}, 200, cookie('', 0));
  },
  async 'GET /api/batches'(request, env, url) {
    const user = await userId(request, env);
    const after = Number(url.searchParams.get('after') ?? 0);
    if (!Number.isSafeInteger(after) || after < 0) throw new Refused(400, 'That request could not be read.');
    const { results } = await env.DB.prepare('SELECT id, data FROM batches WHERE user_id = ? AND id > ? ORDER BY id LIMIT ?').bind(user, after, PAGE).all<{ id: number; data: string }>();
    return json({ batches: results, more: results.length === PAGE });
  },
  async 'POST /api/batches'(request, env) {
    const user = await userId(request, env);
    const data = field(await body(request, MAX_BATCH), 'data', /^[A-Za-z0-9+/]+={0,2}$/);
    const id = await env.DB.prepare('INSERT INTO batches (user_id, size, data) SELECT ?1, ?2, ?3 WHERE (SELECT COALESCE(SUM(size), 0) FROM batches WHERE user_id = ?1) + ?2 <= ?4 RETURNING id')
      .bind(user, data.length, data, MAX_ACCOUNT).first<number>('id');
    if (!id) throw new Refused(507, 'Your account is full. New readings stay in this browser.');
    return json({}, 201);
  },
  async 'GET /api/preferences'(request, env) {
    const data = await env.DB.prepare('SELECT preferences FROM users WHERE id = ?').bind(await userId(request, env)).first<string>('preferences');
    return json({ data });
  },
  async 'PUT /api/preferences'(request, env) {
    const user = await userId(request, env);
    const data = field(await body(request, 4000), 'data', /^[A-Za-z0-9+/]+={0,2}$/);
    await env.DB.prepare('UPDATE users SET preferences = ? WHERE id = ?').bind(data, user).run();
    return json({});
  },
  async 'DELETE /api/batches'(request, env) {
    await env.DB.prepare('DELETE FROM batches WHERE user_id = ?').bind(await userId(request, env)).run();
    return json({});
  },
};

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    try {
      const route = routes[`${request.method} ${url.pathname}`];
      if (!route) throw new Refused(404, 'Not found.');
      // Browsers set this header and pages can't fake it, so other sites can't act for a signed-in person.
      if (request.headers.get('Sec-Fetch-Site') !== 'same-origin') throw new Refused(403, 'Requests must come from this site.');
      return await route(request, env, url);
    } catch (e) {
      if (e instanceof Refused) return json({ error: e.message }, e.status);
      console.error(JSON.stringify({ message: 'request failed', route: `${request.method} ${url.pathname}`, error: e instanceof Error ? e.message : String(e) }));
      return json({ error: 'The server had a problem. Try again later.' }, 500);
    }
  },
};
