import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hourlySteps } from '../../../src/charts';
import { openRing } from '../../../src/rings';
import { boatActive } from '../../../src/rings/colmi';
import { ColmiRing } from '../../../src/rings/colmi/client';
import { askHeartRates, calendarDay, intervalOf, isReadOnly, stepRecords, timeOf } from '../../../src/rings/colmi/protocol';
import { FakeRing } from '../../fake-ring';

const frame = (...bytes: number[]) => { const f = new Uint8Array(16); f.set(bytes); f[15] = f.reduce((a, b) => a + b, 0) & 255; return f; };
const bcd = (n: number) => Math.floor(n / 10) * 16 + (n % 10);
const NOW = new Date(2026, 5, 10, 14, 20).getTime();
const today = calendarDay(NOW);
const stepsOn = (day: number, entries: [hour: number, steps: number][]) => [frame(0x43, 0xf0, entries.length, 1), ...entries.map(([hour, n], i) => {
  const d = new Date(day * 86_400_000);
  return frame(0x43, bcd(d.getUTCFullYear() - 2000), bcd(d.getUTCMonth() + 1), bcd(d.getUTCDate()), hour * 4, i, entries.length, 0, 0, n & 255, n >> 8);
})];
/** A day of made-up heart rates, by minutes since midnight. */
const ratesOn = (day: number, rates: Record<number, number>, size = 24, interval = 5) => {
  const at = (i: number) => rates[i * interval] ?? 0; const s = day * 86_400;
  return [frame(0x15, 0, size, interval), frame(0x15, 1, s & 255, (s >> 8) & 255, (s >> 16) & 255, s >>> 24, ...Array.from({ length: 9 }, (_, i) => at(i))),
    ...Array.from({ length: size - 2 }, (_, p) => frame(0x15, p + 2, ...Array.from({ length: 13 }, (_, i) => at(9 + p * 13 + i))))];
};
const dayAsked = (f: Uint8Array) => new DataView(f.buffer).getUint32(1, true) / 86_400;
const none = (c: number) => [frame(c, 0xff)];
const fake = (replies: FakeRing['replies']) => { const radio = new FakeRing(replies, (f) => f[0]!); return { radio, ring: openRing(boatActive, radio) }; };

beforeEach(() => { vi.useFakeTimers({ now: NOW }); });
afterEach(() => { vi.useRealTimers(); });

describe('what may be sent', () => {
  it('allows whole days only', () => {
    expect(isReadOnly(askHeartRates(today))).toBe(true);
    const s = today * 86_400 + 1; expect(isReadOnly(frame(0x15, s & 255, (s >> 8) & 255, (s >> 16) & 255, s >>> 24))).toBe(false);
  });
  it('refuses the clock, settings, power off, reset and anything with extra data', () => {
    for (const f of [frame(1, 0x26, 6, 0x10), frame(0x08, 1), frame(0x16, 2, 1, 5), frame(0x16, 1), frame(0xff), frame(3, 1), frame(0x43, 9, 15, 0, 0x5f, 1), frame(0x69, 3, 1)]) expect(isReadOnly(f)).toBe(false);
  });
  it('never offers to erase', () => { expect(boatActive.isHistoryErase).toBeUndefined(); expect(fake({}).ring.clearHistory).toBeUndefined(); });
});

it('reads the battery', async () => {
  expect(await fake({ 3: () => [frame(3, 64, 1)] }).ring.battery!()).toEqual({ percent: 64, charging: true, millivolts: null });
});
it('reports a refusal', async () => {
  await expect(fake({ 3: () => [frame(0x83, 0xee)] }).ring.battery!()).rejects.toThrow('refused');
});

describe('steps', () => {
  const entry = (hour: number, steps: number) => ({ day: today, hour, steps, raw: 'x' });
  it('become a running total that gives each hour its own count back', () => {
    const records = stepRecords([entry(12, 40), entry(8, 100), entry(9, 250)], NOW);
    expect(records.map((r) => r.steps)).toEqual([0, 100, 350, 350, 390]);
    expect(hourlySteps(records, timeOf(today, 0)).filter((h) => h.steps).map((h) => [new Date(h.from).getHours(), h.steps])).toEqual([[8, 100], [9, 250], [12, 40]]);
  });
  it('leave out the hour that has not ended', () => expect(stepRecords([entry(13, 5), entry(14, 7)], NOW).at(-1)!.steps).toBe(5));
  it('add up entries that share an hour', () => expect(stepRecords([entry(8, 5), entry(8, 7)], NOW).map((r) => r.steps)).toEqual([0, 12]));
});

describe('heart rate layout', () => {
  it('works out the interval from the number of messages', () => expect([24, 13, 9, 5, 4, 7].map(intervalOf)).toEqual([5, 10, 15, 30, 60, null]));
});

describe('history', () => {
  it('copies both kinds, in local time, without readings from the future', async () => {
    const { ring, radio } = fake({
      0x43: (f) => (f[1] === 1 ? stepsOn(today - 1, [[8, 300]]) : none(0x43)),
      0x15: (f) => (dayAsked(f) === today ? ratesOn(today, { 0: 61, 45: 62, 860: 63, 900: 99 }) : none(0x15)),
    });
    const progress = vi.fn();
    const h = await ring.history!(progress);
    expect(h).toMatchObject({ complete: true, expected: 5, clockWrong: false });
    expect(h.records.map((r) => [new Date(r.time).toTimeString().slice(0, 8), r.steps ?? r.heartRate])).toEqual([['08:00:00', 0], ['08:59:59', 300], ['00:00:00', 61], ['00:45:00', 62], ['14:20:00', 63]]);
    expect(h.records.every((r) => r.worn === null && r.charging === null)).toBe(true);
    expect(progress).toHaveBeenLastCalledWith(16, 16);
    expect(radio.sent).toHaveLength(16);
  });
  it('follows the ring to its own dates when its clock is wrong, and says so', async () => {
    const then = today - 800;
    const { ring } = fake({
      0x43: (f) => (f[1] === 0 ? stepsOn(then, [[9, 5]]) : f[1] === 3 ? stepsOn(then - 3, [[11, 10]]) : none(0x43)),
      0x15: (f) => (dayAsked(f) === then - 1 ? ratesOn(then - 1, { 30: 70 }, 5, 30) : none(0x15)),
    });
    const h = await ring.history!();
    expect(h.clockWrong).toBe(true);
    expect(h.records.map((r) => [r.time, r.steps ?? r.heartRate])).toEqual([[timeOf(then - 3, 660), 0], [timeOf(then - 3, 719, 59), 10], [timeOf(then - 1, 30), 70]]);
  });
  it("copies the ring's current day up to its latest step entry when its clock is wrong", async () => {
    const then = today - 800;
    const { ring } = fake({
      0x43: (f) => (f[1] === 0 ? stepsOn(then, [[9, 5], [10, 20], [16, 7]]) : none(0x43)),
      0x15: (f) => (dayAsked(f) === then ? ratesOn(then, { 540: 64, 955: 70, 960: 98, 1200: 99 }) : none(0x15)),
    });
    const h = await ring.history!();
    expect(h).toMatchObject({ clockWrong: true, complete: true });
    expect(h.records.filter((r) => r.heartRate).map((r) => [r.time, r.heartRate])).toEqual([[timeOf(then, 540), 64], [timeOf(then, 955), 70]]);
    expect(h.records.filter((r) => r.steps !== null).map((r) => r.steps)).toEqual([0, 5, 25]);
  });
  it("leaves out the ring's current day when its clock is wrong and it has no steps to go by", async () => {
    const then = today - 800; const { ring, radio } = fake({ 0x43: (f) => (f[1] === 1 ? stepsOn(then - 1, [[9, 5]]) : none(0x43)), 0x15: () => none(0x15) });
    const h = await ring.history!();
    expect(h.records.map((r) => r.steps)).toEqual([0, 5]);
    expect(radio.sent.some((f) => f[0] === 0x15 && dayAsked(f) === then)).toBe(false);
  });
  it("does not file another day's readings under the day it asked for", async () => {
    const { ring } = fake({ 0x43: () => none(0x43), 0x15: (f) => (dayAsked(f) === today - 2 ? ratesOn(today - 5, { 30: 70 }) : none(0x15)) });
    expect(await ring.history!()).toMatchObject({ records: [], complete: false });
  });
  it('keeps what arrived when messages go missing', async () => {
    const { ring } = fake({ 0x43: () => none(0x43), 0x15: (f) => (dayAsked(f) === today - 1 ? ratesOn(today - 1, { 0: 60 }).slice(0, 5) : none(0x15)) });
    const job = ring.history!(); await vi.advanceTimersByTimeAsync(6000);
    const h = await job;
    expect(h.records).toHaveLength(1); expect(h.complete).toBe(false); expect(h.expected).toBeGreaterThan(1);
  });
  it('fails when the ring says nothing at all', async () => {
    const job = expect(fake({}).ring.history!()).rejects.toThrow('did not reply'); await vi.advanceTimersByTimeAsync(6000); await job;
  });
});

describe('live heart rate', () => {
  const start = () => { const radio = new FakeRing({}, (f) => f[0]!); const ring = new ColmiRing(radio); const updates = vi.fn(); const stop = new AbortController(); return { radio, ring, updates, stop, job: ring.measure(updates, stop.signal) }; };
  const off = frame(0x6a, 1);
  it('ignores the echo, errors and zeros, takes the sixth rate and turns the light off', async () => {
    const { radio, updates, job } = start(); await vi.advanceTimersByTimeAsync(0);
    for (const f of [frame(0x69, 1, 1), frame(0x69, 1, 0, 0), frame(0x69, 1, 2, 80), ...[70, 71, 72, 73, 74, 75].map((n) => frame(0x69, 1, 0, n))]) radio.push(f);
    expect(await job).toEqual({ done: true, heartRate: 75, spo2: null, hrv: null });
    expect(updates).toHaveBeenCalledTimes(6); expect(radio.sent.at(-1)).toEqual(off);
  });
  it('turns the light off when stopped', async () => {
    const { radio, job, stop } = start(); await vi.advanceTimersByTimeAsync(0); stop.abort();
    expect(await job).toBeNull(); expect(radio.sent.at(-1)).toEqual(off);
  });
  it('turns the light off when disconnecting', async () => {
    const { radio, ring, job } = start(); await vi.advanceTimersByTimeAsync(0); await ring.close();
    expect(await job).toBeNull(); expect(radio.sent.at(-1)).toEqual(off);
  });
});
