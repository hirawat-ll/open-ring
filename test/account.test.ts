import 'fake-indexeddb/auto';
import { readdirSync, readFileSync } from 'node:fs';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { Account } from '../src/account';
import { cleanUp } from '../src/clean-up';
import { DEFAULTS, loadPreferences, preferences, setPreferences } from '../src/preferences';
import type { HistoryResult, Ring } from '../src/rings/types';
import { sampleDay } from '../src/sample';
import { RecordStore } from '../src/store';
import worker, { type Env } from '../worker/index';
import { MAX_ACCOUNT, MAX_BATCH } from '../worker/limits';

// The real Worker code and page code, joined by a fake browser, on a local copy of D1.
let env: Env;
let allowed = true;
let stop = async () => {};
beforeAll(async () => {
  const local = new Miniflare({ workers: [{ config: { name: 'test', compatibilityDate: '2026-12-17', manifest: { mainModule: 'index.js', modules: { 'index.js': { type: 'esm', contents: 'export default {}' } } }, env: { DB: { type: 'd1', id: 'test' } } } }] });
  stop = () => local.dispose();
  env = { DB: await local.getD1Database('DB'), SIGN_IN_LIMIT: { limit: async () => ({ success: allowed }) } };
  const folder = 'worker/migrations';
  const schema = readdirSync(folder).sort().map((f) => readFileSync(`${folder}/${f}`, 'utf8')).join('\n').replace(/--.*/g, '');
  await env.DB.batch(schema.split(';').filter((s) => s.trim()).map((s) => env.DB.prepare(s)));
}, 30_000);
afterAll(() => stop());
beforeEach(async () => { allowed = true; await env.DB.prepare('DELETE FROM users').run(); });

const PASSWORD = 'correct horse battery';
const day = sampleDay(new Date(2026, 0, 2, 12).getTime());
let count = 0;

/** A browser with its own storage and cookie. `calls` lists what it sent. */
async function browser() {
  const store = await RecordStore.open(`account-${count++}`);
  const b = { store, cookie: '', online: true, calls: [] as { path: string; body: string }[], account: null as unknown as Account };
  b.account = new Account(store, async (path, init) => {
    if (!b.online) throw new TypeError('offline');
    const body = String(init?.body ?? '');
    b.calls.push({ path: String(path), body });
    const response = await worker.fetch(request(String(path), init?.method ?? 'GET', body, b.cookie), env);
    const set = response.headers.get('Set-Cookie');
    if (set) { expect(set).toMatch(/HttpOnly; Secure; SameSite=Strict/); b.cookie = set.split(';')[0]!; }
    return response;
  });
  return b;
}
const request = (path: string, method: string, body = '', cookie = '', site = 'same-origin') => new Request(`https://ring.test${path}`, {
  method, headers: { 'Sec-Fetch-Site': site, Cookie: cookie, ...(body ? { 'Content-Length': String(body.length) } : {}) }, ...(body ? { body } : {}),
});
const rows = (table: string) => env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<number>('n');

it('carries readings from one browser to another, unchanged and only once', async () => {
  const a = await browser();
  await a.store.save('r1', 'sr09', day);
  await a.account.signUp(' Sam ', PASSWORD);
  expect(await a.account.sync()).toEqual({ received: 0, sent: day.length });
  expect(await a.account.sync()).toEqual({ received: 0, sent: 0 });

  const b = await browser();
  await b.store.save('r1', 'sr09', day.slice(0, 5));
  await b.store.save('r2', 'sr09', day.slice(0, 3));
  await b.account.signIn('sam', PASSWORD);
  expect(await b.account.sync()).toEqual({ received: day.length - 5, sent: 3 });
  expect((await b.store.all()).filter((r) => r.ring === 'r1')).toEqual(await a.store.all());
  expect(await a.account.sync()).toEqual({ received: 3, sent: 0 });
});

it('sends more than one page of batches', async () => {
  const a = await browser();
  await a.account.signUp('sam', PASSWORD);
  for (let i = 0; i < 21; i++) { await a.store.save('r1', 'sr09', day.slice(i, i + 1)); await a.account.sync(); }
  const b = await browser();
  await b.account.signIn('sam', PASSWORD);
  expect((await b.account.sync()).received).toBe(21);
});

it('never sends the password, ring address or readings in the clear', async () => {
  const a = await browser();
  await a.store.save('11:22:33:44:55:66', 'sr09', day);
  await a.account.signUp('sam', PASSWORD); await a.account.sync();
  const sent = a.calls.map((c) => c.path + c.body).join('\n');
  for (const secret of [PASSWORD, '11:22', 'heartRate']) expect(sent).not.toContain(secret);
  const stored = JSON.stringify([await env.DB.prepare('SELECT * FROM users').all(), await env.DB.prepare('SELECT * FROM sessions').all()]);
  expect(stored).not.toContain(JSON.parse(a.calls[0]!.body).auth);
  expect(stored).not.toContain(a.cookie.split('=')[1]);
});

it('makes no request until someone uses an account', async () => {
  const a = await browser();
  await a.store.save('r1', 'sr09', day);
  await a.account.sync(); await a.account.eraseReadings();
  expect(a.calls).toEqual([]);
});

it('refuses a taken name, a wrong password, a short password and too many tries', async () => {
  const a = await browser(); const b = await browser();
  await a.account.signUp('sam', PASSWORD);
  await expect(b.account.signUp('SAM', PASSWORD)).rejects.toThrow('taken');
  await expect(b.account.signIn('sam', 'wrong password!')).rejects.toThrow('Wrong username or password');
  await expect(b.account.signIn('nobody', PASSWORD)).rejects.toThrow('Wrong username or password');
  await expect(b.account.signUp('new', 'short')).rejects.toThrow('12 characters');
  expect(await b.account.current()).toBeNull();
  allowed = false;
  await expect(b.account.signIn('sam', PASSWORD)).rejects.toThrow('Too many tries');
});

const NEW = 'a different long password';

it('changes the password: the old one fails, the new one works, and existing readings still open', async () => {
  const a = await browser(); const b = await browser(); const c = await browser();
  await a.store.save('r1', 'sr09', day);
  await a.account.signUp('sam', PASSWORD); await a.account.sync();
  await b.account.signIn('sam', PASSWORD); await b.account.sync();
  const stored = () => env.DB.prepare('SELECT id, data FROM batches').all().then((r) => r.results);
  const before = await stored();

  await a.account.changePassword(PASSWORD, NEW);
  expect(await stored()).toEqual(before); // Only the key was encrypted again.
  await expect(c.account.signIn('sam', PASSWORD)).rejects.toThrow('Wrong username or password');
  await c.account.signIn('sam', NEW);
  expect(await c.account.sync()).toEqual({ received: day.length, sent: 0 });
  expect(await c.store.all()).toEqual(await a.store.all());

  // The browser that changed it stays signed in, and what it adds opens elsewhere.
  await a.store.save('r2', 'sr09', day.slice(0, 3));
  expect(await a.account.sync()).toEqual({ received: 0, sent: 3 });
  expect((await c.account.sync()).received).toBe(3);

  // Other browsers are signed out but keep their readings.
  await expect(b.account.sync()).rejects.toThrow('expired');
  expect(await b.store.all()).toHaveLength(day.length);
  await b.account.signIn('sam', NEW);
  expect((await b.account.sync()).received).toBe(3);

  const sent = a.calls.map((x) => x.path + x.body).join('\n');
  for (const secret of [PASSWORD, NEW]) expect(sent).not.toContain(secret);
});

it('changes nothing when the current password is wrong or the new one is unsuitable', async () => {
  const a = await browser(); const b = await browser();
  await expect(a.account.changePassword(PASSWORD, NEW)).rejects.toThrow('Sign in before');
  await a.account.signUp('sam', PASSWORD); await b.account.signUp('kim', PASSWORD);
  const users = () => env.DB.prepare('SELECT * FROM users').all().then((r) => r.results);
  const before = await users();
  await expect(a.account.changePassword('wrong password!', NEW)).rejects.toThrow("isn't your current password");
  await expect(a.account.changePassword(PASSWORD, 'short')).rejects.toThrow('12 characters');
  await expect(a.account.changePassword(PASSWORD, PASSWORD)).rejects.toThrow('same');
  // Being signed in is not enough: the server checks the current password itself.
  const key = 'A'.repeat(44);
  const change = JSON.stringify({ auth: key, newAuth: key, wrappedKey: key });
  const status = async (cookie: string) => (await worker.fetch(request('/api/password', 'POST', change, cookie), env)).status;
  expect([await status(a.cookie), await status('')]).toEqual([403, 401]);
  allowed = false;
  expect(await status(a.cookie)).toBe(429);
  allowed = true;
  expect(await users()).toEqual(before);
  await a.account.sync(); await b.account.sync(); // Both are still signed in.
});

it('says so when it cannot tell whether the password changed', async () => {
  const a = await browser();
  await a.account.signUp('sam', PASSWORD);
  const { fetch } = worker;
  const lost = vi.spyOn(worker, 'fetch').mockImplementation(async (r, e) => {
    const response = await fetch(r, e);
    if (r.url.endsWith('/api/password')) throw new TypeError('connection lost');
    return response;
  });
  try { await expect(a.account.changePassword(PASSWORD, NEW)).rejects.toThrow('may already work'); } finally { lost.mockRestore(); }
  await expect(a.account.sync()).rejects.toThrow('expired');
  await a.account.signIn('sam', NEW);
});

it('keeps accounts apart', async () => {
  const a = await browser(); const b = await browser();
  await a.store.save('r1', 'sr09', day);
  await a.account.signUp('sam', PASSWORD); await a.account.sync();
  await b.account.signUp('kim', PASSWORD);
  expect(await b.account.sync()).toEqual({ received: 0, sent: 0 });
  await b.account.eraseReadings(); await b.account.deleteAccount();
  expect(await rows('batches')).toBe(1);
});

it('keeps readings when a sign-in expires, and gives them to nobody else', async () => {
  const a = await browser();
  await a.account.signUp('sam', PASSWORD);
  await env.DB.prepare('UPDATE sessions SET expires = 1').run();
  await a.store.save('r1', 'sr09', day);
  await expect(a.account.sync()).rejects.toThrow('expired');
  expect((await a.account.current())!.expired).toBe(true);
  await expect(a.account.signUp('kim', PASSWORD)).rejects.toThrow('Sign that account out first');
  await a.account.signIn('sam', PASSWORD);
  expect((await a.account.sync()).sent).toBe(day.length);
});

it('signs out only after saving, unless forced', async () => {
  const a = await browser();
  await a.account.signUp('sam', PASSWORD);
  await a.store.save('r1', 'sr09', day);
  a.online = false;
  await expect(a.account.signOut()).rejects.toThrow('internet');
  expect(await a.store.all()).toHaveLength(day.length);
  a.online = true;
  const old = a.cookie;
  await a.account.signOut();
  expect(await a.store.all()).toEqual([]);
  expect(await a.account.current()).toBeNull();
  expect((await worker.fetch(request('/api/batches', 'GET', '', old), env)).status).toBe(401);
  await a.account.signIn('sam', PASSWORD);
  expect((await a.account.sync()).received).toBe(day.length);
  a.online = false;
  await a.account.signOut(true);
  expect(await a.store.all()).toEqual([]);
});

it('erases readings in both places, and new ones still sync', async () => {
  const a = await browser();
  await a.store.save('r1', 'sr09', day);
  await a.account.signUp('sam', PASSWORD); await a.account.sync();
  await a.account.eraseReadings();
  expect([await rows('batches'), await a.store.all()]).toEqual([0, []]);
  await a.store.save('r1', 'sr09', day.slice(0, 2));
  expect(await a.account.sync()).toEqual({ received: 0, sent: 2 });
  const b = await browser();
  await b.account.signIn('sam', PASSWORD);
  expect((await b.account.sync()).received).toBe(2);
});

it('deletes everything with the account but leaves this browser alone', async () => {
  const a = await browser();
  await a.store.save('r1', 'sr09', day);
  await a.account.signUp('sam', PASSWORD); await a.account.sync();
  await a.account.deleteAccount();
  expect([await rows('users'), await rows('sessions'), await rows('batches')]).toEqual([0, 0, 0]);
  expect(await a.store.all()).toHaveLength(day.length);
});

it('refuses other sites, missing sign-ins, oversized and unreadable requests, and full accounts', async () => {
  const a = await browser();
  await a.account.signUp('sam', PASSWORD);
  const status = async (...r: Parameters<typeof request>) => (await worker.fetch(request(...r), env)).status;
  expect(await status('/api/account', 'DELETE', '', a.cookie, 'cross-site')).toBe(403);
  expect(await status('/api/batches', 'GET')).toBe(401);
  expect(await status('/api/other', 'GET')).toBe(404);
  expect(await status('/api/batches', 'POST', 'not json', a.cookie)).toBe(400);
  expect(await status('/api/batches', 'POST', 'x'.repeat(MAX_BATCH + 1), a.cookie)).toBe(413);
  await env.DB.prepare("INSERT INTO batches (user_id, size, data) SELECT id, ?, 'AAAA' FROM users").bind(MAX_ACCOUNT - 2).run();
  expect(await status('/api/batches', 'POST', '{"data":"AAAA"}', a.cookie)).toBe(507);
});

it('says so when the site has no account server', async () => {
  const account = new Account(await RecordStore.open('static'), vi.fn(async () => new Response('<h1>Not found</h1>', { status: 404 })));
  await expect(account.signIn('sam', PASSWORD)).rejects.toThrow("aren't available");
});

/** Gives each browser its own saved preferences. Returns a function that switches between them. */
const separatePreferences = () => {
  const all = new Map<object, Map<string, string>>();
  return (b: object) => {
    const mine = all.get(b) ?? new Map<string, string>(); all.set(b, mine);
    vi.stubGlobal('localStorage', { getItem: (k: string) => mine.get(k) ?? null, setItem: (k: string, v: string) => { mine.set(k, v); } });
    loadPreferences();
  };
};
const done = () => { vi.unstubAllGlobals(); loadPreferences(); };

it('carries preferences to other browsers, and merges changes made in both', async () => {
  const a = await browser(); const b = await browser(); const at = separatePreferences();
  try {
    at(a); setPreferences({ goal: 8123, temperature: 'f' });
    await a.account.signUp('sam', PASSWORD); await a.account.sync();
    // A browser that joins takes the account's, whatever it used before.
    at(b); setPreferences({ goal: 5000 });
    await b.account.signIn('sam', PASSWORD); await b.account.sync();
    expect(preferences()).toEqual({ ...DEFAULTS, goal: 8123, temperature: 'f' });

    b.online = false; setPreferences({ clock: '24' });
    await expect(b.account.syncPreferences()).rejects.toThrow('internet');
    at(a); setPreferences({ goal: null, distance: 'mi' }); expect(await a.account.syncPreferences()).toBe(true);
    b.online = true; at(b); await b.account.sync();
    const both = { ...DEFAULTS, temperature: 'f', distance: 'mi', clock: '24' };
    expect(preferences()).toEqual(both);
    at(a); await a.account.sync(); expect(preferences()).toEqual(both);

    // Nothing is sent again once both agree, and the server never sees a preference.
    a.calls.length = 0; await a.account.syncPreferences(); expect(a.calls).toHaveLength(1);
    expect(b.calls.map((c) => c.body).join()).not.toContain('8123');
    const stored = await env.DB.prepare('SELECT preferences FROM users').first<string>('preferences');
    expect(stored).toMatch(/^[A-Za-z0-9+/]+=*$/);
  } finally { done(); }
});

it('uploads preferences chosen before accounts kept them', async () => {
  const a = await browser(); const b = await browser(); const at = separatePreferences();
  try {
    at(a); await a.account.signUp('sam', PASSWORD);
    localStorage.setItem('open-ring-preferences', JSON.stringify({ ...DEFAULTS, goal: 9000 })); loadPreferences();
    await a.account.sync();
    at(b); await b.account.signIn('sam', PASSWORD); await b.account.sync();
    expect(preferences().goal).toBe(9000);
  } finally { done(); }
});

it('keeps a preference changed while an earlier one is being saved', async () => {
  const a = await browser(); const at = separatePreferences();
  const { fetch } = worker;
  try {
    at(a); await a.account.signUp('sam', PASSWORD); setPreferences({ goal: 4000 });
    const slow = vi.spyOn(worker, 'fetch').mockImplementation(async (r, e) => { if (r.method === 'PUT') setPreferences({ goal: 6000 }); return fetch(r, e); });
    try { await a.account.syncPreferences(); } finally { slow.mockRestore(); }
    await a.account.syncPreferences();
    expect(preferences().goal).toBe(6000);
    a.calls.length = 0; await a.account.syncPreferences(); expect(a.calls).toHaveLength(1);
  } finally { done(); }
});

it('resets preferences on signing out, after saving them, and keeps accounts apart', async () => {
  const a = await browser(); const at = separatePreferences();
  try {
    at(a); await a.account.signUp('sam', PASSWORD); setPreferences({ stepLength: 75 });
    await a.account.signOut(); expect(preferences()).toEqual(DEFAULTS);
    await a.account.signUp('kim', PASSWORD); await a.account.sync(); expect(preferences()).toEqual(DEFAULTS);
    await a.account.signOut();
    await a.account.signIn('sam', PASSWORD); await a.account.sync(); expect(preferences().stepLength).toBe(75);
    const put = (body: string, cookie = '') => worker.fetch(request('/api/preferences', 'PUT', body, cookie), env).then((r) => r.status);
    expect([await put('{"data":"AAAA"}'), await put('{"data":"<b>"}', a.cookie), await put('x'.repeat(4001), a.cookie)]).toEqual([401, 400, 413]);
    await a.account.deleteAccount(); expect(preferences().stepLength).toBe(75);
  } finally { done(); }
});

/** Erases when told to, like a ring that always obeys. */
const obedient = () => {
  const erased = vi.fn(async () => {});
  const ring = { clearHistory: async (_: unknown, whenSaved: (e: () => Promise<void>) => Promise<void>) => { const n = erased.mock.calls.length; await whenSaved(erased); return erased.mock.calls.length > n ? 'cleared' : 'refused'; } } as unknown as Ring;
  return { ring, erased };
};
const copied: HistoryResult = { records: day, expected: day.length, complete: true };

it('clears the ring only once the server returns every reading', async () => {
  const a = await browser(); const { ring, erased } = obedient();
  const clean = async (result = copied, address = 'r1') => (await cleanUp(ring, a.account, address, result)).text;
  await a.store.save('r1', 'sr09', day);
  expect(await clean()).toContain('still has its copy'); // Not signed in.
  expect(a.calls).toEqual([]);
  await a.account.signUp('sam', PASSWORD);
  expect(await clean()).toContain('missing some'); // Not uploaded.
  await a.account.sync();
  expect(await clean(copied, 'r2')).toContain('missing some');
  expect(await clean({ ...copied, records: [{ ...day[0]!, raw: 'fe' }] })).toContain('missing some');
  a.online = false; expect(await clean()).toContain('still has its copy'); a.online = true;
  expect(await clean({ ...copied, complete: false })).toBe('');
  expect(erased).not.toHaveBeenCalled();
  expect(await clean()).toContain('was cleared');
  await a.account.sync(); // Moves past its own upload, so the check must look further back.
  expect(await clean()).toContain('was cleared');
  expect(erased).toHaveBeenCalledTimes(2);

  // Another browser deletes the account's readings. This one still believes they are uploaded.
  const b = await browser(); await b.account.signIn('sam', PASSWORD); await b.account.eraseReadings();
  expect((await a.account.sync()).sent).toBe(0);
  expect(await clean()).toContain('missing some');
  await env.DB.prepare('UPDATE sessions SET expires = 1').run();
  expect(await clean()).toContain('still has its copy');
  expect(erased).toHaveBeenCalledTimes(2);
});

it('never deletes the saved copy between the check and the erase', async () => {
  // Node has no locks to share between tabs in every version, so use a simple queue.
  let queue: Promise<unknown> = Promise.resolve();
  vi.stubGlobal('navigator', { locks: { request: (_: string, job: () => Promise<unknown>) => { const run = queue.then(job, job); queue = run.catch(() => {}); return run; } } });
  try {
    const a = await browser(); const { ring, erased } = obedient();
    await a.store.save('r1', 'sr09', day); await a.account.signUp('sam', PASSWORD); await a.account.sync();
    let deleting: Promise<void> | undefined; let left = -1;
    erased.mockImplementation(async () => { deleting = a.account.eraseReadings(); await new Promise((r) => setTimeout(r, 30)); left = (await rows('batches'))!; });
    expect((await cleanUp(ring, a.account, 'r1', copied)).erased).toBe(true);
    expect(left).toBe(1); // The delete waited.
    await deleting; expect(await rows('batches')).toBe(0);

    await a.store.save('r1', 'sr09', day); await a.account.sync(); erased.mockClear();
    const first = a.account.eraseReadings(); // A delete already under way wins, and the ring keeps its history.
    expect((await cleanUp(ring, a.account, 'r1', copied)).erased).toBe(false);
    await first; expect(erased).not.toHaveBeenCalled();
  } finally { vi.unstubAllGlobals(); }
});
