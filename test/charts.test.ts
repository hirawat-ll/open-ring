import { expect, test } from 'vitest';
import { hourlySteps, nearest, scale, stretches } from '../src/charts';
import type { HistoryRecord } from '../src/rings/types';
import { sampleDay } from '../src/sample';

const day = new Date(2026, 0, 2).getTime(); const minute = 60_000;
const blank = sampleDay(day)[0]!;
const at = (minutes: number, over: Partial<HistoryRecord>): HistoryRecord => ({ ...blank, time: day + minutes * minute, ...over });

test('axis values are round and contain every reading', () => {
  expect(scale(52, 110, 30)).toEqual([40, 60, 80, 100, 120]);
  expect(scale(92, 99, 8, 100)).toEqual([90, 95, 100]);
  for (const [low, high] of [[60, 60], [0, 100], [32.4, 35.2], [41, 199]] as const) {
    const ticks = scale(low, high, 3);
    expect(ticks[0]).toBeLessThanOrEqual(low); expect(ticks.at(-1)).toBeGreaterThanOrEqual(high); expect(ticks.length).toBeLessThan(7);
  }
});

test('hourly steps add up to what the counter gained', () => {
  const records = sampleDay(new Date(2026, 0, 2, 23, 59).getTime());
  expect(hourlySteps(records, day).reduce((n, h) => n + h.steps, 0)).toBe(records.at(-1)!.steps! - records[0]!.steps!);
});

test('steps across a long gap are left out, and a restarted counter is not negative', () => {
  const records = [at(0, { steps: 100 }), at(5, { steps: 150 }), at(200, { steps: 900 }), at(205, { steps: null }), at(210, { steps: 30 })];
  expect(hourlySteps(records, day).map((h) => h.steps)).toEqual([50, 30]);
});

test('worn and charging stretches break at gaps and never pass the end of the day', () => {
  const records = [at(0, { worn: true }), at(5, { worn: true }), at(10, { worn: false, charging: true }), at(60, { worn: true }), at(65, { worn: true })];
  expect(stretches(records, day + 67 * minute).map((s) => [s.kind, (s.from - day) / minute, (s.to - day) / minute])).toEqual([['worn', 0, 10], ['charging', 10, 15], ['worn', 60, 67]]);
});

test('pointing far from any reading finds nothing', () => {
  const records = [at(0, {}), at(5, {})];
  expect(nearest(records, day + 4 * minute, 5 * minute)).toBe(records[1]);
  expect(nearest(records, day + 60 * minute, 5 * minute)).toBeNull();
});
