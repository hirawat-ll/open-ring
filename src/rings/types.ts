import type { Packet } from '../core/session';
import type { Transport } from '../core/transport';

/** Everything the app needs to know about one kind of ring. Add yours to the list in `index.ts`. */
export interface RingDefinition {
  /** Saved with every reading, so never change it once released. */
  id: string;
  /** Shown to people. */
  label: string;
  /** True only after someone has checked this ring's readings on real hardware. */
  tested: boolean;
  /** How its Bluetooth name starts. These must not overlap, so list only the shortest: `SR23` also covers `SR23D`. Leave empty for a fallback, matched by service alone. */
  names: readonly string[];
  bluetooth: { service: BluetoothServiceUUID; write: BluetoothCharacteristicUUID; notify: BluetoothCharacteristicUUID };
  /** The messages that may be sent to this ring at any time. Must refuse anything that changes or erases it. */
  isReadOnly(frame: Uint8Array): boolean;
  /** Recognises the one message that erases stored history, for rings that offer `clearHistory`. Nothing else that changes a ring is ever allowed. */
  isHistoryErase?(frame: Uint8Array): boolean;
  open(transport: Transport): Ring;
  /** What the maker's own app is known to do to readings. Leave out if nobody has looked. */
  officialApp?: OfficialApp;
}

/** A connected ring. Leave out the optional methods it can't do and the app hides them. */
export interface Ring {
  onPacket: (packet: Packet) => void;
  deviceInfo?(): Promise<DeviceInfo>;
  battery?(): Promise<Battery>;
  temperature?(): Promise<number | null>;
  /** Copies stored records and leaves them on the ring. */
  history?(onProgress?: (received: number, expected: number) => void): Promise<HistoryResult>;
  /**
   * Erases stored history, if the ring still holds exactly `copied` and nothing newer. This can't be undone.
   * `whenSaved` must run `erase` only while a saved copy is proven, and not at all otherwise. Only `clean-up.ts` may call this.
   */
  clearHistory?(copied: HistoryRecord[], whenSaved: (erase: () => Promise<void>) => Promise<void>): Promise<ClearOutcome>;
  /** One live reading. Null if it was stopped or never settled. Must turn the sensor off when it ends. */
  measure?(onUpdate: (m: Measurement) => void, signal?: AbortSignal): Promise<Measurement | null>;
  /** Turns off anything still running, then disconnects. */
  close(): Promise<void>;
}

export interface DeviceInfo {
  /** Tells this ring apart from others, so treat it as personal data. Null if the ring doesn't say; the app then uses the browser's id. */
  address: string | null;
  firmware: string | null;
  color: string | null;
  size: number | null;
}

export interface Battery {
  percent: number | null;
  charging: boolean;
  millivolts: number | null;
}

/** Null always means "no reading". Never fill one in. */
export interface Measurement {
  done: boolean;
  /** Beats per minute. */
  heartRate: number | null;
  /** Percent. */
  spo2: number | null;
  /** Milliseconds. */
  hrv: number | null;
}

export interface HistoryRecord {
  /** Which readings this record carries, in the ring family's own terms. */
  kind: string;
  id: number;
  /** Unix time in milliseconds. */
  time: number;
  /** Null in these four means the source doesn't say. Some rings never do. */
  worn: boolean | null;
  charging: boolean | null;
  workout: boolean | null;
  motion: number | null;
  /** Beats per minute exactly as the ring sent it, or as the official app logged it. */
  heartRate: number | null;
  /** Percent. */
  spo2: number | null;
  /** Milliseconds. Only set when the ring computed it itself. */
  hrv: number | null;
  /** Breaths per minute. */
  respiration: number | null;
  /** Single-beat rates, if the ring sends them. */
  beats: number[];
  /** °C at the skin. */
  temperature: number | null;
  /** Running total since the ring last reset its counter. */
  steps: number | null;
  battery: number | null;
  /** The original message in hex, so every reading can be checked. Empty for imported readings. */
  raw: string;
}

/**
 * Sent: `cleared`, `kept` (its history is still there) or `unconfirmed` (it stopped answering).
 * Not sent: `empty`, `changed` (it holds something else) or `refused` (no proof of a saved copy).
 */
export type ClearOutcome = 'cleared' | 'kept' | 'unconfirmed' | 'empty' | 'changed' | 'refused';

export interface HistoryResult {
  records: HistoryRecord[];
  expected: number;
  /** False when the ring stopped sending early. The records received are still good. */
  complete: boolean;
  /** True when the ring's own date is more than a day away from this device's. Its times can't be trusted. */
  clockWrong?: boolean;
}

export type AppChange = { field: 'heartRate' | 'spo2' | 'worn'; becomes: string };
export interface OfficialApp {
  name: string;
  /** The version whose code was read. */
  version: string;
  /** What the app would do to this record. Labels only: never apply these. */
  changes(record: HistoryRecord): AppChange[];
}
