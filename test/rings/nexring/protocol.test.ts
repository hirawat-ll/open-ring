import { describe, expect, it } from 'vitest';
import { toHex } from '../../../src/core/bytes';
import { aaboRing } from '../../../src/rings/nexring/official-app';
import * as p from '../../../src/rings/nexring/protocol';
import type { HistoryRecord } from '../../../src/rings/types';
import { frame } from './frame';

// Layouts captured from an SR09 on firmware 1.4.4. Address, serial number, time and health values are made up.
const INFO = frame('fe 87 00 0a 66 55 44 33 22 11 01 04 04 00 01 01 01 01 00');
const SERIAL = frame('fe 88 00 00 12 34 56 78 90 12 00 00 00 00 00 00 01 03 00');
const BATTERY = frame('fe 86 00 00 00 64 63 10');
const HISTORY = frame('fe 92 00 5e 57 69 41 40 91 a5 00 00 64 e0 32 0f 7a 2c 01');
const DONE = frame('fe 83 61 40 32 00 02 51 00 00 ff');
const RUNNING = frame('fe 83 19 00 00 00 01 51 00 00 ff');

describe('frames', () => {
  it('matches bytes the real ring accepted', () => {
    expect(toHex(p.encode(p.Command.DeviceInfo))).toBe('fe 0f' + ' 00'.repeat(17) + ' f1');
    expect(toHex(p.encode(p.Command.History, [1]))).toBe('fe 0d 01' + ' 00'.repeat(16) + ' f2');
    expect(toHex(p.encode(p.Command.Measure, [1, 1]))).toBe('fe 05 01 01' + ' 00'.repeat(15) + ' fb');
  });
  it('keeps the checksum the real ring sent', () => {
    expect(BATTERY[19]).toBe(0x6f);
    expect(frame('fe 80 0f')[19]).toBe(0x71);
    expect(frame('fe 81 01 00 a5 f3 00 a5 f3 00')[19]).toBe(0x7e);
  });
  it('rejects damaged frames', () => {
    const bad = HISTORY.slice(); bad[7]! ^= 1;
    expect(p.isValid(HISTORY)).toBe(true);
    expect(p.isValid(bad)).toBe(false);
    expect(p.isValid(HISTORY.slice(0, 19))).toBe(false);
  });
  it('splits joined frames and drops a partial tail', () => {
    expect(p.split(new Uint8Array([...INFO, ...DONE, 1, 2]))).toEqual([INFO, DONE]);
  });
  it('allows only the exact documented messages', () => {
    for (const ok of ['05 01 01', '05 00 01', '07', '0c 01', '0d 01', '0f', '10', '11']) expect(p.isReadOnly(frame(`fe ${ok}`))).toBe(true);
    for (const no of ['0d 00', '0d 02', '05 02 07', '0c ff', '11 01 02', '0e', '0a']) expect(p.isReadOnly(frame(`fe ${no}`))).toBe(false);
  });
  it('cannot build any command outside the list, and treats the history erase as no read', () => {
    const allowed = new Set<number>(Object.values(p.Command));
    for (let c = 0; c < 256; c++) if (!allowed.has(c)) expect(() => p.encode(c as p.Command)).toThrow();
    for (const c of [0x04, 0x08, 0x09, 0x0a, 0x14, 0x15, 0x16, 0x3c]) expect(allowed.has(c)).toBe(false);
    expect(p.isReadOnly(p.encode(p.Command.ClearHistory))).toBe(false);
    expect(p.isHistoryErase(p.encode(p.Command.ClearHistory))).toBe(true);
    for (const c of Object.values(p.Command)) if (c !== p.Command.ClearHistory) expect(p.isHistoryErase(p.encode(c))).toBe(false);
  });
});

describe('replies', () => {
  it('reads device info', () => expect(p.parseDeviceInfo(INFO)).toEqual({ color: 'Black', size: 10, address: '11:22:33:44:55:66', firmware: '1.4.4' }));
  it('reads the serial number', () => expect(p.parseSerialNumber(SERIAL)).toBe('123456789012'));
  it('reads the battery', () => {
    expect(p.parseBattery(BATTERY)).toEqual({ percent: 100, charging: false, millivolts: 4195 });
    expect(p.parseBattery(frame('fe 86 63 10 01'))).toEqual({ percent: null, charging: true, millivolts: 4195 });
  });
  it('reads the history range', () => expect(p.parseHistoryRange(frame('fe 81 01 00 a5 f3 00 a5 f3 00'))).toEqual({ count: 1, firstId: 62373, lastId: 62373 }));
  it('reads temperature', () => {
    expect(p.parseTemperature(frame('fe 85 79'))).toBe(32.1);
    expect(p.parseTemperature(frame('fe 85 ff'))).toBeNull();
  });
  it('reads live measurements', () => {
    expect(p.parseMeasurement(DONE)).toEqual({ done: true, heartRate: 64, spo2: 97, hrv: 50, motion: 81 });
    expect(p.parseMeasurement(RUNNING)).toMatchObject({ done: false, heartRate: null, spo2: null, hrv: null });
  });
  it('reads refusals', () => expect(p.parseAck(frame('fe 80 05 00 01 02'))).toEqual({ command: 5, error: 4 }));
});

describe('history', () => {
  it('reads an HRV record', () => {
    const { raw, ...r } = p.parseHistory(HISTORY);
    expect(r).toEqual({
      kind: 'hrv', id: 165, time: 0x69575e00 * 1000, worn: true, charging: false, workout: false, motion: 401, heartRate: 64,
      spo2: null, hrv: 50, respiration: 15, beats: [], temperature: 32.2, steps: 300, battery: 100,
    });
    expect(raw).toHaveLength(59);
  });
  it('reads an oxygen record without changing low values', () => {
    const r = p.parseHistory(frame('fe 92 00 00 00 60 60 3a 05 01 00 00 50 3b 3c 58 7d 00 00'));
    expect(r).toMatchObject({ spo2: 88, beats: [59, 60], hrv: null, respiration: null, battery: 80 });
  });
  it('keeps a high heart rate as sent', () => {
    const r = p.parseHistory(frame('fe 92 00 00 00 60 40 82 05 01 00 00 50 e0 20 0e 7d'));
    expect(r.heartRate).toBe(130);
    expect(aaboRing.changes(r)).toEqual([{ field: 'heartRate', becomes: '86' }]);
  });
  it('treats 0 and 255 as missing', () => {
    const r = p.parseHistory(frame('fe 92 00 00 00 60 40 ff 00 01 00 00 50 ff 00 ff ff'));
    expect(r).toMatchObject({ heartRate: null, beats: [], temperature: null, hrv: null });
  });
  it('scales steps on older record types only', () => {
    expect(p.parseHistory(frame('fe 91 00 00 00 60 40 3a 00 01 00 00 50 e0 20 0e 7d 2c 01')).steps).toBe(200);
    expect(p.parseHistory(frame('fe 92 00 00 00 60 40 3a 00 01 00 00 50 e0 20 0e 7d 2c 01')).steps).toBe(300);
  });
  it('explains vendor changes', () => {
    const base = p.parseHistory(HISTORY);
    const of = (o: Partial<HistoryRecord>) => aaboRing.changes({ ...base, ...o }).map((c) => c.becomes);
    expect(of({})).toEqual([]);
    expect(of({ heartRate: 130, motion: 60 })).toEqual([]);
    expect(of({ heartRate: 180, motion: 0 })).toEqual(['81']);
    expect(of({ heartRate: 45 })).toEqual(['50']);
    expect(of({ spo2: 94 })).toEqual(['a random value from 95 to 98']);
    expect(of({ spo2: 95 })).toEqual([]);
    expect(of({ heartRate: 45, charging: true })).toEqual([]);
    expect(of({ kind: 'beats', beats: [200, 200, 200], heartRate: 45 })).toEqual(['not worn']);
    expect(of({ kind: 'beats', beats: [200, 200] })).toEqual([]);
    expect(of({ kind: 'oxygen', beats: [190, 190] })).toEqual(['not worn']);
    expect(of({ workout: true, heartRate: 70 })).toEqual(['a random value from 80 to 90']);
  });
});
