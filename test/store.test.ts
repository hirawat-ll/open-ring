import 'fake-indexeddb/auto';
import { expect, it } from 'vitest';
import { sampleDay } from '../src/sample';
import { RecordStore, toCsv, toJson } from '../src/store';

const day = sampleDay(new Date(2026, 0, 2, 12).getTime());
it('saves each record once per ring', async () => {
  const s = await RecordStore.open('a');
  expect(await s.save('r1', day)).toBe(day.length);
  expect(await s.save('r1', day)).toBe(0);
  expect(await s.save('r2', day.slice(0, 2))).toBe(2);
  expect(await s.all()).toHaveLength(day.length + 2);
  const times = (await s.all()).map((r) => r.time);
  expect(times).toEqual(times.toSorted((a, b) => a - b));
  await s.clear();
  expect(await s.all()).toEqual([]);
});
it('leaves the ring address out of JSON', () => {
  const text = toJson([{ ...day[0]!, ring: '11:22:33:44:55:66' }]);
  expect(text).not.toContain('11:22');
  expect(JSON.parse(text)[0].heartRate).toBe(day[0]!.heartRate);
});
it('writes one CSV row per record', () => {
  const lines = toCsv(day.slice(0, 3)).trim().split('\n');
  expect(lines).toHaveLength(4);
  for (const l of lines) expect(l.split(',')).toHaveLength(14);
});
