import { expect, test } from 'vitest';
import type { HistoryRecord } from '../src/rings/types';
import { sampleDay, sampleDays } from '../src/sample';
import { daysBetween, summarise } from '../src/trends';

const day = new Date(2026, 0, 2).getTime();
const blank: HistoryRecord = { ...sampleDay(day)[0]!, worn: true, charging: false, heartRate: null, hrv: null, temperature: null, steps: null };
const at = (minutes: number, over: Partial<HistoryRecord> & { ring?: string }) => ({ ...blank, time: day + minutes * 60_000, ...over });

test('every value is one the ring sent, and one odd low reading does not decide the day', () => {
  const rates = [31, ...Array.from({ length: 20 }, (_, i) => 60 + i)];
  const [d] = summarise(rates.map((heartRate, i) => at(i * 5, { heartRate, hrv: i % 2 ? null : 40 + i })));
  expect(d!.lowHeartRate).toBe(61);
  expect(d!.hrv).toBe(50);
});

test('missing measures stay null, and readings off the finger are left out', () => {
  const [d] = summarise([at(0, {}), at(5, { worn: false, heartRate: 40 }), at(10, { charging: true, heartRate: 41, temperature: 25 })]);
  expect(d).toMatchObject({ lowHeartRate: null, hrv: null, temperature: null, steps: null, partial: true });
});

test('a day without records gets no summary', () => {
  expect(summarise([at(0, {}), at(3 * 1440, {})]).map((d) => daysBetween(day, d.day))).toEqual([0, 3]);
  expect(summarise([])).toEqual([]);
});

test("two rings' step counters are kept apart", () => {
  const records = [at(0, { ring: 'a', steps: 100 }), at(1, { ring: 'b', steps: 9000 }), at(5, { ring: 'a', steps: 130 }), at(6, { ring: 'b', steps: 9010 })];
  expect(summarise(records)[0]!.steps).toBe(40);
});

test('days are counted correctly across clock changes', () => {
  for (let i = 0; i < 366; i++) expect(daysBetween(day, new Date(2026, 0, 2 + i).getTime())).toBe(i);
});

test('sample days are in order, and end with the usual sample day', () => {
  const now = new Date(2026, 0, 2, 23, 59).getTime(); const records = sampleDays(40, now); const last = sampleDay(now);
  expect(records.slice(-last.length)).toEqual(last);
  expect(records.every((r, i) => i === 0 || r.time > records[i - 1]!.time)).toBe(true);
  const days = summarise(records);
  expect(days.length).toBeLessThan(40);
  expect(days.some((d) => d.partial)).toBe(true);
});
