import { spawn } from 'node:child_process';
import { createVerify, generateKeyPairSync } from 'node:crypto';
import { expect, it } from 'vitest';
import { assertion } from '../tools/search-console/google.ts';
import { before, changes, opportunities, range, tools, type Row } from '../tools/search-console/tools.ts';

// Google is always faked here. These tests don't show that a real sign-in works.
const now = Date.parse('2026-12-22T12:00:00Z');
const row = (keys: string[], clicks: number, impressions: number, position: number): Row => ({ keys, clicks, impressions, ctr: clicks / impressions, position });
type Call = { url: string; body: any };
function use(name: string, args: object, reply: (call: Call) => unknown) {
  const calls: Call[] = [];
  const result = tools.find((t) => t.name === name)!.run(args as Record<string, unknown>, { now, site: 'https://example.com/', api: async (url, body) => { const call = { url, body }; calls.push(call); return reply(call); } });
  return { calls, result: result as Promise<any> };
}

it('uses 28 final days, counted in Pacific time', () => {
  expect(range({}, now)).toEqual({ startDate: '2026-11-22', endDate: '2026-12-19' });
  expect(range({}, Date.parse('2026-12-22T05:00:00Z')).endDate).toBe('2026-12-18'); // Still the 21st in California.
  expect(range({ include_fresh: true, days: 2 }, now)).toEqual({ startDate: '2026-12-21', endDate: '2026-12-22' });
  expect(before({ startDate: '2026-11-22', endDate: '2026-12-19' })).toEqual({ startDate: '2026-10-25', endDate: '2026-11-21' });
});
it('refuses dates that do not exist or run backwards', () => {
  expect(() => range({ end_date: '2026-02-30' }, now)).toThrow('must be a date');
  expect(() => range({ start_date: '2026-12-02', end_date: '2026-12-01' }, now)).toThrow('after');
});
it('asks for the right site, dates and AI scope', async () => {
  const { calls, result } = use('search_performance', { ai_only: true, days: 7, filters: [{ dimension: 'country', expression: 'ind' }] }, ({ body }) => ({ rows: body.dimensions.length ? [row(['ring'], 1, 3, 4.26)] : [row([], 2, 9, 5)] }));
  expect((await result).rows).toEqual([{ query: 'ring', clicks: 1, impressions: 3, ctr_percent: 33.33, position: 4.3 }]);
  expect((await result).totals).toMatchObject({ clicks: 2, impressions: 9 });
  expect(calls[1]!.url).toBe('https://www.googleapis.com/webmasters/v3/sites/https%3A%2F%2Fexample.com%2F/searchAnalytics/query');
  expect(calls[1]!.body).toMatchObject({ startDate: '2026-12-13', endDate: '2026-12-19', scope: 'generativeAi', type: 'web', dataState: 'final', dimensionFilterGroups: [{ filters: [{ dimension: 'country', operator: 'equals', expression: 'ind' }] }] });
});
it('says so when there is no data', async () => { expect(await use('search_performance', {}, () => ({})).result).toMatchObject({ totals: 'No data for these dates.', rows: [] }); });
it('compares periods, including pages that appeared or vanished', () => {
  const found = changes([row(['new'], 5, 50, 3), row(['same'], 1, 10, 3)], [row(['same'], 1, 4, 3), row(['gone'], 9, 90, 3)]);
  expect(found.map((c) => [c.key, c.clicks, c.impressions])).toEqual([['gone', -9, -90], ['new', 5, 50], ['same', 0, 6]]);
});
it('finds opportunities and ignores rare queries', () => {
  const found = opportunities([row(['a', '/1'], 1, 100, 8), row(['a', '/2'], 5, 20, 12), row(['b', '/1'], 30, 60, 1), row(['c', '/1'], 0, 2, 9)], 10);
  expect(found.nearly_there.map((r) => r.keys)).toEqual([['a', '/1'], ['a', '/2']]);
  expect(found.seen_but_not_chosen.map((r) => r.keys)).toEqual([['a', '/1']]);
  expect(found.several_pages_for_one_query.map((q) => q.query)).toEqual(['a']);
});
it('keeps other answers when one address fails', async () => {
  const result = await use('inspect_url', { urls: ['https://example.com/', 'https://other.com/'] }, ({ body }) => { if (body.inspectionUrl.includes('other')) throw new Error('Not yours.'); return { inspectionResult: { indexStatusResult: { verdict: 'PASS' } } }; }).result;
  expect(result).toEqual([{ url: 'https://example.com/', indexStatusResult: { verdict: 'PASS' } }, { url: 'https://other.com/', error: 'Not yours.' }]);
});
it('signs a read-only request that Google can check', () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
  const [head, body, signature] = assertion({ type: 'service_account', client_email: 'test@example.com', private_key: privateKey }, now).split('.');
  expect(createVerify('RSA-SHA256').update(`${head}.${body}`).verify(publicKey, signature!, 'base64url')).toBe(true);
  expect(JSON.parse(Buffer.from(body!, 'base64url').toString()).scope).toBe('https://www.googleapis.com/auth/webmasters.readonly');
});
it('speaks MCP, and explains a missing key', async () => {
  const child = spawn(process.execPath, ['tools/search-console/server.ts'], { env: { ...process.env, SEARCH_CONSOLE_KEY: '/nowhere/key.json', SEARCH_CONSOLE_SITE: 'https://example.com/' } });
  let out = ''; child.stdout.on('data', (d) => { out += d; });
  const messages = [{ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }, { method: 'notifications/initialized' }, { id: 2, method: 'tools/list' }, { id: 3, method: 'tools/call', params: { name: 'list_sites' } }, { id: 4, method: 'nope' }];
  child.stdin.end(messages.map((m) => `${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`).join(''));
  await new Promise((r) => child.on('close', r));
  const replies = new Map(out.trim().split('\n').map((l) => { const m = JSON.parse(l); return [m.id, m]; }));
  expect(replies.size).toBe(4);
  expect(replies.get(1).result.protocolVersion).toBe('2025-06-18');
  expect(replies.get(2).result.tools.map((t: { name: string }) => t.name)).toEqual(['list_sites', 'search_performance', 'compare_periods', 'find_opportunities', 'inspect_url', 'list_sitemaps']);
  expect(replies.get(3).result).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('one-time setup') }] });
  expect(replies.get(4).error.code).toBe(-32601);
}, 30_000);
