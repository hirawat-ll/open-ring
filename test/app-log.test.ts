import 'fake-indexeddb/auto';
import { expect, test } from 'vitest';
import { APP_MODEL, parseAppLogs, tidyImports } from '../src/app-log';
import { describe as summary } from '../src/import-panel';
import type { HistoryRecord } from '../src/rings/types';
import { sampleDay } from '../src/sample';
import { RecordStore, toCsv } from '../src/store';
import { summarise } from '../src/trends';

// Every value here is invented. The line shapes come from aaboRing 3.0.50.
const RING = '11:22:33:44:55:66';
const day = new Date(2026, 0, 2).getTime(); const at = (minutes: number) => day + minutes * 60_000;
const line = (tag: string, text: string) => `[2026-01-02 10:00:00.000] [DEBUG] [${tag}]: ${text}`;
const points = (list: [number, number][]) => JSON.stringify(list.map(([m, b]) => ({ a: at(m), b })));
const pair = (list: [number, number][]) => `{"first":{"avg":1.5,"max":2.0,"min":1.0},"second":${points(list)}}`;
const device = line('BatteryCheckReceiver', `onReceive macAddress==${RING} bleState==DISCONNECTED`);
const temperatures = (list: [number, number][]) => line('HomeViewModel', `two-week getFingerTemperatureList SDK result: avg=33.1, listSize=${list.length}, data=${pair(list)}`);
const rates = (list: [number, number][]) => line('HomeViewModel', `getAllHeartRateList getHrList SDK result: avg=70.0, min=60.0, max=80.0, listSize=${list.length}, data=${pair(list)}`);
const steps = (list: [number, number][]) => line('HomeViewModel', `loadDateData getStepsList SDK result: size=${list.length}, startTs=${day}, endTs=${at(1439)}, data=${points(list)}`);
const log = (...lines: string[]) => [device, ...lines].join('\n');

test('reads temperature, heart rate and steps, and leaves everything else unknown', () => {
  const { rings, counts, sleep } = parseAppLogs([log(temperatures([[0, 33.4], [5, 33.6]]), rates([[5, 61]]), steps([[5, 120]]))]);
  expect(counts).toEqual({ temperature: 2, heartRate: 1, steps: 1 }); expect(sleep).toBe(0);
  expect(rings).toHaveLength(1); expect(rings[0]!.ring).toBe(RING);
  expect(rings[0]!.records.map((r) => r.time)).toEqual([at(0), at(5), at(5), at(5)]);
  expect(rings[0]!.records[0]).toEqual({ kind: 'app-temperature', id: -1, time: at(0), temperature: 33.4, worn: null, charging: null, workout: null, motion: null, heartRate: null, spo2: null, hrv: null, respiration: null, beats: [], steps: null, battery: null, raw: '' });
});

test('lists repeated within a file or between files are counted once', () => {
  const file = log(temperatures([[0, 33.4]]), temperatures([[0, 33.4], [5, 33.6]]));
  expect(parseAppLogs([file, file]).counts.temperature).toBe(2);
});

test('keeps nothing but readings and the address', () => {
  const secret = line('BaseFragment', 'url==https://example.com, APIJSONParams=={"api_token":"made-up-token","device_name":"made-up-phone"}');
  const text = JSON.stringify(parseAppLogs([log(secret, temperatures([[0, 33.4]]))]));
  expect(text).not.toContain('made-up');
});

test('zero is no reading, except for steps, and a line cut short keeps its whole points', () => {
  const cut = temperatures([[0, 0], [5, 33.6], [10, 33.7]]).slice(0, -6);
  expect(parseAppLogs([log(cut, rates([[0, 0]]), steps([[0, 0]]))]).counts).toEqual({ temperature: 1, heartRate: 0, steps: 1 });
});

test('other lines and empty lists give nothing', () => {
  expect(parseAppLogs(['', 'hello', log(rates([]), line('HomeViewModel', 'getAllHeartRateList getHrList SDK result: avg=null, min=null, max=null, listSize=null, data=null'))]).rings).toEqual([]);
});

test('counts each sleep session once, and says it is left out', () => {
  const night = line('DeviceManager', `NexRing sleep data item payload | index=0 | data={"btMac":"${RING}","duration":1,"endTs":${at(400)},"hr":55.5,"sleepStages":[],"startTs":${at(0)}}`);
  const logs = parseAppLogs([log(night, night, temperatures([[0, 33.4]]))]);
  expect(logs.sleep).toBe(1);
  expect(summary(logs)).toMatch(/1 skin temperature\. 1 sleep session is left out/);
});

test('readings of different rings are kept apart', () => {
  const other = '66:55:44:33:22:11';
  const { rings } = parseAppLogs([log(temperatures([[0, 33.4]]), line('HomeViewModel', `loadDateData called, btMac=${other}`), temperatures([[0, 31]]))]);
  expect(rings.map((r) => [r.ring, r.records[0]!.temperature])).toEqual([[RING, 33.4], [other, 31]]);
});

const mine = (minutes: number, over: Partial<HistoryRecord> = {}) => ({ ...sampleDay(day + 3_600_000)[0]!, time: at(minutes), worn: true, charging: false, ...over, ring: RING, model: 'sr09' });
const imported = (...files: string[]) => parseAppLogs(files).rings.flatMap((r) => r.records.map((one) => ({ ...one, ring: r.ring, model: APP_MODEL })));
const inOrder = <T extends { time: number }>(list: T[]) => list.sort((a, b) => a.time - b.time);

test("measures of one moment are joined, and the ring's own record wins", () => {
  const app = imported(log(temperatures([[0, 33.4], [5, 33.6]]), rates([[0, 61], [5, 62]]), steps([[0, 100]])));
  const before = structuredClone(app);
  const shown = tidyImports(inOrder([...app, mine(5, { heartRate: 90, temperature: 30 })]));
  expect(shown.map((r) => [r.model, r.time, r.heartRate, r.temperature, r.steps ?? null])).toEqual([[APP_MODEL, at(0), 61, 33.4, 100], ['sr09', at(5), 90, 30, shown[1]!.steps]]);
  expect(app).toEqual(before);
});

test("saving imports never touches the ring's readings, and saving twice adds nothing", async () => {
  const s = await RecordStore.open('imports'); const own = mine(0, { heartRate: 90 });
  await s.save(RING, 'sr09', [own]);
  const { records } = parseAppLogs([log(temperatures([[0, 33.4]]), rates([[0, 61]]))]).rings[0]!;
  expect(await s.save(RING, APP_MODEL, records)).toBe(2);
  expect(await s.save(RING, APP_MODEL, records)).toBe(0);
  expect((await s.all()).find((r) => r.model === 'sr09')).toEqual(own);
});

test("a day with only imports has unknown wear, and the two step counts aren't mixed", () => {
  const [only] = summarise(tidyImports(imported(log(temperatures([[0, 33.4]]), steps([[0, 100], [5, 130]])))));
  expect(only).toMatchObject({ worn: null, partial: true, temperature: 33.4, steps: 30 });
  const both = tidyImports(inOrder([...imported(log(steps([[0, 100], [5, 130], [10, 150]]))), mine(10, { steps: 9000 }), mine(15, { steps: 9010 })]));
  expect(summarise(both)[0]!.steps).toBe(40);
});

test('unknown values are empty cells in the CSV', () => {
  const [, row] = toCsv(imported(log(temperatures([[0, 33.4]])))).split('\n');
  expect(row).toBe(`${new Date(at(0)).toISOString()},${APP_MODEL},,,,,33.4,,,,,,,,`);
});
