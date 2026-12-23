import { describe, expect, it, vi } from 'vitest';
import { openRing } from '../../../src/rings';
import { sr09 } from '../../../src/rings/nexring';
import { ClearableNexRing, NexRing } from '../../../src/rings/nexring/client';
import { FakeRing } from '../../fake-ring';
import { frame } from './frame';

const saved = (erase: () => Promise<void>) => erase();
const FAST = { reply: 30, quiet: 30, measure: 200, erase: 1 };
const record = (id: number) => frame(`fe 92 ${id.toString(16)} 5e 57 69 41 40 91 ${id.toString(16)} 00 00 64 e0 32 0f 7a 2c 01`);
const RUNNING = frame('fe 83 19 00 00 00 01 51');
const DONE = frame('fe 83 61 40 32 00 02 51');
const ack = (c: string, rest = '') => frame(`fe 80 ${c} ${rest}`);

describe('client', () => {
  it('works when the ring sends no acknowledgement', async () => {
    const c = new NexRing(new FakeRing({ 0x11: () => [frame('fe 86 00 00 00 64 63 10')] }), FAST);
    expect((await c.battery()).percent).toBe(100);
  });
  it('runs commands one at a time', async () => {
    const ring = new FakeRing();
    const c = new NexRing(ring, { ...FAST, reply: 2000 });
    const a = c.battery(); const b = c.temperature();
    await vi.waitFor(() => expect(ring.sent).toHaveLength(1));
    ring.push(frame('fe 86 00 00 00 32')); await a;
    await vi.waitFor(() => expect(ring.sent).toHaveLength(2));
    ring.push(frame('fe 85 79')); expect(await b).toBe(32.1);
  });
  it('copies all history and removes duplicates', async () => {
    const c = new NexRing(new FakeRing({
      0x0c: () => [frame('fe 81 02 00 01 00 00 02')],
      0x0d: () => [ack('0d'), record(2), record(2), record(1)],
    }), FAST);
    const progress: number[] = [];
    const r = await c.history((n) => progress.push(n));
    expect(r.records.map((x) => x.id)).toEqual([1, 2]);
    expect(r.complete).toBe(true);
    expect(progress.at(-1)).toBe(2);
  });
  it('keeps partial history when the ring goes quiet', async () => {
    const c = new NexRing(new FakeRing({ 0x0c: () => [frame('fe 81 05')], 0x0d: () => [record(1)] }), FAST);
    expect(await c.history()).toMatchObject({ complete: false, expected: 5, records: [{ id: 1 }] });
  });
  it('does not ask for records when there are none', async () => {
    const ring = new FakeRing({ 0x0c: () => [frame('fe 81')] });
    expect((await new NexRing(ring, FAST).history()).records).toEqual([]);
    expect(ring.sent).toHaveLength(1);
  });
  it('always stops the sensor after measuring', async () => {
    const ring = new FakeRing({ 0x05: (f) => (f[2] ? [ack('05'), RUNNING, DONE] : []) });
    expect((await new NexRing(ring, FAST).measure(() => {}))?.heartRate).toBe(64);
    expect([...ring.sent.at(-1)!.slice(0, 4)]).toEqual([0xfe, 5, 0, 1]);
  });
  it('stops the sensor when the reading is cancelled or refused', async () => {
    const ring = new FakeRing(); const stop = new AbortController();
    const m = new NexRing(ring, { ...FAST, quiet: 1000 }).measure(() => {}, stop.signal);
    await vi.waitFor(() => expect(ring.sent).toHaveLength(1));
    stop.abort(); expect(await m).toBeNull(); expect(ring.sent.at(-1)![2]).toBe(0);
    const refusing = new FakeRing({ 0x05: (f) => (f[2] ? [ack('05', '00 01 01')] : []) });
    await expect(new NexRing(refusing, FAST).measure(() => {})).rejects.toThrow('refused');
    expect(refusing.sent.at(-1)![2]).toBe(0);
  });
  it('recovers after a timeout', async () => {
    const ring = new FakeRing(); const c = new NexRing(ring, FAST);
    await expect(c.battery()).rejects.toThrow('did not reply');
    ring.replies[0x11] = () => [frame('fe 86 00 00 00 32')];
    expect((await c.battery()).percent).toBe(50);
  });
  it('fails at once when the ring disconnects', async () => {
    const ring = new FakeRing(); const c = new NexRing(ring, { ...FAST, reply: 5000 });
    const b = c.battery(); await vi.waitFor(() => expect(ring.sent).toHaveLength(1));
    ring.drop(); await expect(b).rejects.toThrow('disconnected');
    await expect(c.temperature()).rejects.toThrow('not connected');
  });
  it('keeps records that arrived before the link dropped', async () => {
    const ring = new FakeRing({ 0x0c: () => [frame('fe 81 05')], 0x0d: () => [record(1)] });
    const c = new NexRing(ring, { ...FAST, quiet: 1000 });
    const h = c.history((n) => { if (n === 1) queueMicrotask(() => ring.drop()); });
    expect(await h).toMatchObject({ complete: false, records: [{ id: 1 }] });
  });
  it('never overlaps writes, as browsers require', async () => {
    let busy = false; const order: number[] = [];
    const ring = new FakeRing();
    ring.write = async (f) => {
      if (busy) throw new Error('GATT operation already in progress.');
      busy = true; order.push(f[1]! * 256 + f[2]!);
      if (f[1] === 0x11) ring.push(frame('fe 86 00 00 00 32')); // reply arrives before the write settles
      if (f[1] === 0x07) ring.push(frame('fe 85 79'));
      await new Promise((r) => setTimeout(r, 15)); busy = false;
    };
    const c = new NexRing(ring, { ...FAST, reply: 500, quiet: 500 });
    expect((await c.battery()).percent).toBe(50);
    expect(await c.temperature()).toBe(32.1);
    const stop = new AbortController(); const m = c.measure(() => {}, stop.signal);
    await vi.waitFor(() => expect(order.at(-1)).toBe(0x0501), { interval: 2 });
    stop.abort(); await m;
    expect(order.at(-1)).toBe(0x0500);
  });
  it('turns the sensor off before disconnecting', async () => {
    const ring = new FakeRing(); let off = false;
    ring.close = () => { off = ring.sent.at(-1)![1] === 5 && ring.sent.at(-1)![2] === 0; ring.drop(); };
    const c = new NexRing(ring, { ...FAST, quiet: 5000 });
    const m = c.measure(() => {}); await vi.waitFor(() => expect(ring.sent).toHaveLength(1));
    await c.close(); await m; expect(off).toBe(true);
  });
  it('times out even while unrelated messages keep arriving', async () => {
    const ring = new FakeRing(); const noise = setInterval(() => ring.push(RUNNING), 5);
    try { await expect(new NexRing(ring, FAST).battery()).rejects.toThrow('did not reply'); } finally { clearInterval(noise); }
  });
  it('ignores a result left over from the previous measurement', async () => {
    const ring = new FakeRing({ 0x05: (f) => (f[2] ? [DONE, RUNNING, frame('fe 83 61 48 32 00 02 51')] : []) });
    expect((await new NexRing(ring, FAST).measure(() => {}))?.heartRate).toBe(72);
  });
  it('ignores damaged frames', async () => {
    const bad = frame('fe 86 00 00 00 32'); bad[5] = 99;
    const c = new NexRing(new FakeRing({ 0x11: () => [bad, frame('fe 86 00 00 00 32')] }), FAST);
    expect((await c.battery()).percent).toBe(50);
  });
});

describe('clearing history', () => {
  const range = (count: number, last: number) => frame(`fe 81 0${count} 00 01 00 00 0${last}`);
  /** Holds two records. `erases` says whether it obeys. */
  const holding = (erases = true) => {
    let count = 2;
    const ring = new FakeRing({ 0x0c: () => [count ? range(count, 2) : frame('fe 81')], 0x0d: () => [record(1), record(2)], 0x0e: () => { if (erases) count = 0; return [ack('0e')]; } });
    return { ring, client: new ClearableNexRing(ring, FAST), erased: () => ring.sent.filter((f) => f[1] === 0x0e) };
  };
  it('sends the erase once and believes only the record count', async () => {
    const { client, erased } = holding(); const { records } = await client.history();
    expect(await client.clearHistory(records, saved)).toBe('cleared');
    expect(erased()).toEqual([frame('fe 0e')]);
    const stubborn = holding(false);
    expect(await client.clearHistory(records, saved)).toBe('empty');
    expect(erased()).toHaveLength(1);
    expect(await stubborn.client.clearHistory(records, saved)).toBe('kept');
    expect(stubborn.erased()).toHaveLength(1);
  });
  it('sends nothing if the ring holds anything but what was copied', async () => {
    const { client, ring, erased } = holding(); const { records } = await client.history();
    expect(await client.clearHistory(records, async () => {})).toBe('refused');
    expect(await client.clearHistory(records.slice(1), saved)).toBe('changed');
    ring.replies[0x0c] = () => [range(3, 3)]; expect(await client.clearHistory(records, saved)).toBe('changed');
    ring.replies[0x0c] = () => [range(2, 3)]; expect(await client.clearHistory(records, saved)).toBe('changed');
    ring.replies[0x0c] = () => []; await expect(client.clearHistory(records, saved)).rejects.toThrow('did not reply');
    expect(erased()).toHaveLength(0);
  });
  it('says so when the ring drops the link during the erase', async () => {
    const { client, ring, erased } = holding(); const { records } = await client.history();
    ring.replies[0x0e] = () => { queueMicrotask(() => ring.drop()); return []; };
    expect(await client.clearHistory(records, saved)).toBe('unconfirmed');
    expect(erased()).toHaveLength(1);
  });
});

it('works through the read-only guard', async () => {
  const ring = openRing(sr09, new FakeRing({ 0x11: () => [frame('fe 86 00 00 00 32')] }));
  expect((await ring.battery!()).percent).toBe(50);
});
