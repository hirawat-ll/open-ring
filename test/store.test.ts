import 'fake-indexeddb/auto';
import { expect, it } from 'vitest';
import { sampleDay } from '../src/sample';
import { RecordStore, StoreBlocked, toCsv, toJson } from '../src/store';

const day = sampleDay(new Date(2026, 0, 2, 12).getTime());
it('saves each record once per ring', async () => {
  const s = await RecordStore.open('a');
  expect(await s.save('r1', 'sr09', day)).toBe(day.length);
  expect(await s.save('r1', 'sr09', day)).toBe(0);
  expect(await s.save('r2', 'sr09', day.slice(0, 2))).toBe(2);
  expect(await s.all()).toHaveLength(day.length + 2);
  const times = (await s.all()).map((r) => r.time);
  expect(times).toEqual(times.toSorted((a, b) => a - b));
  await s.clear();
  expect(await s.all()).toEqual([]);
});
it('treats readings saved before models existed as SR09', async () => {
  const s = await RecordStore.open('old');
  await s.save('r1', undefined as unknown as string, day.slice(0, 1));
  expect((await s.all())[0]!.model).toBe('sr09');
});
it('leaves the ring address out of JSON', () => {
  const text = toJson([{ ...day[0]!, ring: '11:22:33:44:55:66' }]);
  expect(text).not.toContain('11:22');
  expect(JSON.parse(text)[0].heartRate).toBe(day[0]!.heartRate);
});
it('writes one CSV row per record', () => {
  const lines = toCsv(day.slice(0, 3)).trim().split('\n');
  expect(lines).toHaveLength(4);
  for (const l of lines) expect(l.split(',')).toHaveLength(15);
});
it('keeps readings from before accounts existed', async () => {
  const old = indexedDB.open('v1', 1);
  await new Promise<void>((resolve) => {
    old.onupgradeneeded = () => { old.result.createObjectStore('records', { keyPath: ['ring', 'time', 'id'] }).put({ ...day[0]!, ring: 'r1', model: 'sr09' }); };
    old.onsuccess = () => resolve();
  });
  await expect(RecordStore.open('v1')).rejects.toBeInstanceOf(StoreBlocked);
  old.result.close();
  expect(await (await RecordStore.open('v1')).all()).toHaveLength(1);
});
