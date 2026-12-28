/** Wire format for rings that share the Colmi R02's protocol, such as boAt's. See docs/COLMI.md. */
import { littleEndian as le, toHex } from '../../core/bytes';
import type { Codec } from '../../core/session';
import type { Battery, HistoryRecord } from '../types';

export const SERVICE = '6e40fff0-b5a3-f393-e0a9-e50e24dcca9e';
export const WRITE = '6e400002-b5a3-f393-e0a9-e50e24dcca9e';
export const NOTIFY = '6e400003-b5a3-f393-e0a9-e50e24dcca9e';
export const FRAME_LENGTH = 16;
/** Today and the seven days before it. */
export const DAYS = 8;
const HOUR = 3_600_000;
const DAY_SECONDS = 86_400;

/** Every command this project can send. The ring also takes commands that set its clock, change settings, switch it off and reset it. They are deliberately absent. */
export const Command = { Battery: 0x03, HeartRates: 0x15, Steps: 0x43, Measure: 0x69, StopMeasuring: 0x6a } as const;

const checksum = (f: Uint8Array): number => f.subarray(0, FRAME_LENGTH - 1).reduce((sum, b) => sum + b, 0) & 0xff;
function encode(command: number, data: readonly number[] = []): Uint8Array<ArrayBuffer> {
  const f = new Uint8Array(FRAME_LENGTH);
  f[0] = command; f.set(data, 1); f[FRAME_LENGTH - 1] = checksum(f);
  return f;
}

/** A date with no time zone, as a count of days since 1 January 1970. The ring's clock holds local time and doesn't know the zone. */
export type CalendarDay = number;
export const calendarDay = (t: number): CalendarDay => { const d = new Date(t); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / (DAY_SECONDS * 1000); };
/** The real time at which a clock in this time zone showed that many minutes past midnight. */
export const timeOf = (day: CalendarDay, minutes: number, seconds = 0): number => {
  const d = new Date(day * DAY_SECONDS * 1000);
  return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 0, minutes, seconds).getTime();
};

export const askBattery = () => encode(Command.Battery);
export const askSteps = (daysAgo: number) => encode(Command.Steps, [daysAgo, 0x0f, 0x00, 0x5f, 0x01]);
export const askHeartRates = (day: CalendarDay) => encode(Command.HeartRates, [0, 8, 16, 24].map((n) => ((day * DAY_SECONDS) >>> n) & 0xff));
/** The 1 after the command picks heart rate. */
export const startHeartRate = () => encode(Command.Measure, [1, 1]);
export const stopHeartRate = () => encode(Command.StopMeasuring, [1]);

const FIXED = new Set([askBattery(), startHeartRate(), stopHeartRate(), ...Array.from({ length: DAYS }, (_, d) => askSteps(d))].map(toHex));
/** The last check before a message reaches the ring. Only the date in a heart rate request may vary, and only by whole days. */
export function isReadOnly(f: Uint8Array): boolean {
  if (f.length !== FRAME_LENGTH) return false;
  const day = le(f, 1, 4) / DAY_SECONDS;
  return FIXED.has(toHex(f)) || (f[0] === Command.HeartRates && Number.isInteger(day) && toHex(f) === toHex(askHeartRates(day)));
}

export const codec: Codec = {
  split(value) {
    const frames: Uint8Array[] = [];
    for (let i = 0; i + FRAME_LENGTH <= value.length; i += FRAME_LENGTH) frames.push(value.slice(i, i + FRAME_LENGTH));
    return frames;
  },
  isValid: (f) => f.length === FRAME_LENGTH && f[FRAME_LENGTH - 1] === checksum(f),
  // There is no acknowledgement. A refusal repeats the command with its top bit set.
  acknowledges: (f, request) => (f[0] === (request[0]! | 0x80) ? f[1]! || 1 : null),
};

export const parseBattery = (f: Uint8Array): Battery => ({ percent: f[1]! <= 100 ? f[1]! : null, charging: f[2] === 1, millivolts: null });

const record = (kind: string, id: number, time: number, raw: string, reading: Partial<HistoryRecord>): HistoryRecord => ({
  kind, id, time, worn: null, charging: null, workout: null, motion: null, heartRate: null, spo2: null, hrv: null,
  respiration: null, beats: [], temperature: null, steps: null, battery: null, raw, ...reading,
});

export interface StepEntry { day: CalendarDay; hour: number; steps: number; raw: string }
const bcd = (b: number): number => (b >> 4) * 10 + (b & 0x0f);
/** Byte 4 counts quarter hours, but every entry we know of starts on a full hour. */
export const parseSteps = (f: Uint8Array): StepEntry =>
  ({ day: Date.UTC(2000 + bcd(f[1]!), bcd(f[2]!) - 1, bcd(f[3]!)) / (DAY_SECONDS * 1000), hour: f[4]! >> 2, steps: le(f, 9, 2), raw: toHex(f) });

/**
 * Turns one day's entries into the running total the rest of the app uses, which here starts from zero each day.
 * A total is placed in the last second of its hour. If the hour before has no entry, the total is also given at the start,
 * so the rise belongs to the right hour. Hours that haven't ended by `now` are left out, because their count can still grow.
 */
export function stepRecords(entries: StepEntry[], now: number): HistoryRecord[] {
  const hours = new Map<number, StepEntry>();
  for (const e of entries) {
    const same = hours.get(e.hour);
    hours.set(e.hour, same ? { ...e, steps: same.steps + e.steps, raw: `${same.raw} ${e.raw}` } : e);
  }
  const records: HistoryRecord[] = []; let total = 0; let last = -2;
  for (const e of [...hours.values()].sort((a, b) => a.hour - b.hour)) {
    const start = timeOf(e.day, e.hour * 60);
    if (start + HOUR > now) break;
    if (e.hour !== last + 1) records.push(record('steps', 1, start, e.raw, { steps: total }));
    total += e.steps; last = e.hour;
    records.push(record('steps', 1, timeOf(e.day, e.hour * 60 + 59, 59), e.raw, { steps: total }));
  }
  return records;
}

/** Messages needed for a day of readings this many minutes apart: one that opens, one with 9 readings, then 13 in each. */
const messagesFor = (interval: number): number => 1 + Math.ceil((1440 / interval + 4) / 13);
/** Minutes between readings, from the number of messages, because that is what fixes how many readings fit. Null if it fits no interval we know. */
export const intervalOf = (messages: number): number | null => [5, 10, 15, 30, 60].find((i) => messagesFor(i) === messages) ?? null;

/** Reads one of a day's heart rate messages. Zero means no reading. */
export function heartRateRecords(f: Uint8Array, day: CalendarDay, interval: number): HistoryRecord[] {
  const part = f[1]!; const first = part === 1 ? 0 : 9 + (part - 2) * 13;
  return [...f.subarray(part === 1 ? 6 : 2, FRAME_LENGTH - 1)].flatMap((heartRate, i) => {
    const minutes = (first + i) * interval;
    return heartRate === 0 || heartRate === 0xff || minutes >= 1440 ? [] : [record('heart rate', 0, timeOf(day, minutes), toHex(f), { heartRate })];
  });
}
