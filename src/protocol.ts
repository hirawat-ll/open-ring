/** Wire format for NexRing-family rings (aaboRing SR09). See docs/PROTOCOL.md. */

export const SERVICE = 0x1822;
export const CHARACTERISTIC = 0x66fe;
export const FRAME_LENGTH = 20;
const HEADER = 0xfe;

/**
 * Every command this project can send. The ring also accepts commands that reboot it, reset it
 * and erase its history; they are deliberately absent, so no code path here can send them.
 */
export const Command = {
  Measure: 0x05,
  Temperature: 0x07,
  HistoryRange: 0x0c,
  History: 0x0d,
  DeviceInfo: 0x0f,
  SerialNumber: 0x10,
  Battery: 0x11,
} as const;
export type Command = (typeof Command)[keyof typeof Command];

export const Reply = {
  Ack: 0x80,
  HistoryRange: 0x81,
  HistoryA: 0x82,
  Measurement: 0x83,
  Temperature: 0x85,
  Battery: 0x86,
  DeviceInfo: 0x87,
  SerialNumber: 0x88,
  HistoryB: 0x91,
  HistoryC: 0x92,
  MeasurementExtended: 0xcb,
} as const;

const COMMANDS = new Set<number>(Object.values(Command));

export function checksum(frame: Uint8Array): number {
  let x = 0;
  for (let i = 0; i < FRAME_LENGTH - 1; i++) x ^= frame[i]!;
  return x;
}

export function encode(command: Command, data: readonly number[] = []): Uint8Array<ArrayBuffer> {
  if (!COMMANDS.has(command)) throw new Error(`Command 0x${Number(command).toString(16)} is not allowed`);
  if (data.length > FRAME_LENGTH - 3) throw new Error('Command data is too long');
  const frame = new Uint8Array(FRAME_LENGTH);
  frame[0] = HEADER;
  frame[1] = command;
  frame.set(data, 2);
  frame[FRAME_LENGTH - 1] = checksum(frame);
  return frame;
}

export function isValid(frame: Uint8Array): boolean {
  return frame.length === FRAME_LENGTH && frame[0] === HEADER && frame[FRAME_LENGTH - 1] === checksum(frame);
}

/** One notification can carry several 20-byte frames. A trailing partial frame is dropped. */
export function split(value: Uint8Array): Uint8Array[] {
  const frames: Uint8Array[] = [];
  for (let i = 0; i + FRAME_LENGTH <= value.length; i += FRAME_LENGTH) frames.push(value.slice(i, i + FRAME_LENGTH));
  return frames;
}

export function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(' ');
}

const le = (f: Uint8Array, at: number, size: number): number => {
  let v = 0;
  for (let i = size - 1; i >= 0; i--) v = v * 256 + f[at + i]!;
  return v;
};
const bit = (byte: number, n: number): boolean => ((byte >> n) & 1) === 1;
const known = (v: number): number | null => (v === 0 || v === 0xff ? null : v);
/** The ring uses values outside this range to say it has no oxygen reading. */
const spo2 = (v: number): number | null => (v < 70 || v > 100 ? null : v);
const word = (f: Uint8Array, at: number): number | null => {
  const v = le(f, at, 2);
  return v === 0 || v === 0xffff ? null : v;
};
/** One byte, in tenths of a degree above 20 °C. */
const celsius = (v: number): number | null => (known(v) === null ? null : (v + 200) / 10);

export interface Ack {
  command: number;
  /** 0 means accepted. */
  error: number;
}
export function parseAck(f: Uint8Array): Ack {
  const a = f[4]!;
  const b = f[5]!;
  return { command: f[2]!, error: a === 1 && b > 0 ? a + b + 1 : a };
}

export interface DeviceInfo {
  color: string | null;
  size: number;
  address: string;
  firmware: string;
}
const COLORS = ['Black', 'Silver', 'Gold', 'Rose gold', 'Gold and silver', 'Purple and silver', 'Rose gold and silver'];
export function parseDeviceInfo(f: Uint8Array): DeviceInfo {
  return {
    color: COLORS[f[2]!] ?? (f[2] === 10 ? 'Dark grey' : null),
    size: f[3]!,
    address: Array.from(f.slice(4, 10)).reverse().map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join(':'),
    firmware: `${f[10]}.${f[11]}.${f[12]}`,
  };
}

export function parseSerialNumber(f: Uint8Array): string {
  return toHex(f.slice(2, 10)).replaceAll(' ', '').replace(/^0+/, '');
}

export interface Battery {
  percent: number | null;
  charging: boolean;
  millivolts: number | null;
}
export function parseBattery(f: Uint8Array): Battery {
  const charging = f[4] === 1;
  // Older firmware sends only a voltage in bytes 2-3 and leaves the percentage to the app.
  const legacy = le(f, 2, 2);
  if (legacy !== 0) return { percent: null, charging, millivolts: legacy };
  return { percent: Math.min(f[5]!, 100), charging, millivolts: word(f, 6) };
}

export interface HistoryRange {
  count: number;
  firstId: number;
  lastId: number;
}
export function parseHistoryRange(f: Uint8Array): HistoryRange {
  return { count: le(f, 2, 2), firstId: le(f, 4, 3), lastId: le(f, 7, 3) };
}

export function parseTemperature(f: Uint8Array): number | null {
  return celsius(f[2]!);
}

export interface Measurement {
  done: boolean;
  heartRate: number | null;
  spo2: number | null;
  hrv: number | null;
  motion: number;
}
export function parseMeasurement(f: Uint8Array): Measurement {
  return {
    done: f[6] === 2,
    heartRate: known(f[3]!),
    spo2: spo2(f[2]!),
    hrv: word(f, 4),
    motion: le(f, 7, 2),
  };
}

export interface HistoryRecord {
  /** Which readings the ring packed into this record. */
  kind: 'hrv' | 'oxygen' | 'beats';
  id: number;
  /** Unix time in milliseconds. */
  time: number;
  worn: boolean;
  charging: boolean;
  workout: boolean;
  motion: number;
  /** Beats per minute exactly as the ring sent it. */
  heartRate: number | null;
  spo2: number | null;
  /** Milliseconds. Only set when the ring computed it itself. */
  hrv: number | null;
  /** Breaths per minute. */
  respiration: number | null;
  /** Single-beat rates the ring sends when it has no HRV value. */
  beats: number[];
  temperature: number | null;
  /** Running total since the ring last reset its counter. */
  steps: number;
  battery: number | null;
  raw: string;
}

export const isHistory = (type: number): boolean =>
  type === Reply.HistoryA || type === Reply.HistoryB || type === Reply.HistoryC;

export function parseHistory(f: Uint8Array): HistoryRecord {
  const type = f[1]!;
  const flags = f[6]!;
  const hasWorkoutBit = type !== Reply.HistoryA;
  const charging = bit(flags, 7);
  const beats: number[] = [];
  let hrv: number | null = null;
  let respiration: number | null = null;
  let oxygen: number | null = null;
  let kind: HistoryRecord['kind'] = 'beats';

  if (bit(flags, 5)) {
    kind = 'oxygen';
    for (const b of [f[13]!, f[14]!]) if (known(b) !== null) beats.push(b);
    oxygen = spo2(f[15]!);
  } else if ((f[13]! & 0xf0) === 0xe0) {
    kind = 'hrv';
    // Low three bits extend HRV above 255 ms, most significant bit first (vendor bit order).
    const high = (Number(bit(f[13]!, 0)) << 2) | (Number(bit(f[13]!, 1)) << 1) | Number(bit(f[13]!, 2));
    const value = f[14]! + (high << 8);
    hrv = value === 0 ? null : value;
    respiration = known(f[15]!);
  } else {
    for (const b of [f[13]!, f[14]!, f[15]!]) if (known(b) !== null) beats.push(b);
  }

  const steps = le(f, 17, 2);
  return {
    kind,
    id: le(f, 9, 3),
    time: le(f, 2, 4) * 1000,
    worn: bit(flags, 6),
    charging,
    workout: hasWorkoutBit && bit(flags, 4),
    motion: ((flags & (hasWorkoutBit ? 0x0f : 0x1f)) << 8) + f[8]!,
    heartRate: known(f[7]!),
    spo2: oxygen,
    hrv,
    respiration,
    beats,
    temperature: celsius(f[16]!),
    steps: type === Reply.HistoryC ? steps : Math.round((steps * 2) / 3),
    battery: bit(f[12]!, 7) === charging ? f[12]! & 0x7f : null,
    raw: toHex(f),
  };
}

export type VendorChange = { field: 'heartRate' | 'spo2' | 'worn'; becomes: string };

/**
 * What the library inside aaboRing 3.0.50 does to this record before the app stores it.
 * We never apply these rules; they only explain why two apps can disagree.
 */
export function vendorChanges(r: HistoryRecord): VendorChange[] {
  const changes: VendorChange[] = [];
  let hr = r.heartRate ?? 0;
  if (hr >= 111 && r.motion <= 59 && !r.workout) {
    hr = Math.trunc(hr / (hr >= 190 ? 2.3 : hr >= 170 ? 2.2 : hr >= 150 ? 1.9 : hr >= 131 ? 1.7 : hr >= 121 ? 1.5 : 1.4));
    changes.push({ field: 'heartRate', becomes: String(hr) });
  }
  const dropsWorn = r.worn && r.kind !== 'hrv' && r.beats.length === (r.kind === 'oxygen' ? 2 : 3) && r.beats.every((b) => b >= 190);
  if (dropsWorn) changes.push({ field: 'worn', becomes: 'not worn' });
  if (r.workout && hr < 80) changes.push({ field: 'heartRate', becomes: 'a random value from 80 to 90' });
  else if (r.worn && !dropsWorn && !r.charging && hr > 0 && hr < 50) changes.push({ field: 'heartRate', becomes: '50' });
  if (r.spo2 !== null && r.spo2 <= 94) changes.push({ field: 'spo2', becomes: 'a random value from 95 to 98' });
  return changes;
}
