import { Session, type Packet } from '../../core/session';
import type { Transport } from '../../core/transport';
import type { Battery, ClearOutcome, DeviceInfo, HistoryRecord, HistoryResult, Measurement, Ring } from '../types';
import {
  Command, Reply, codec, encode, isHistory, parseBattery, parseDeviceInfo, parseHistory, parseHistoryRange,
  parseMeasurement, parseSerialNumber, parseTemperature,
} from './protocol';

export class NexRing implements Ring {
  protected session: Session;
  private stopMeasuring: (() => void) | null = null;

  constructor(transport: Transport, protected timing = { reply: 5000, quiet: 5000, measure: 60000, erase: 1000 }) {
    this.session = new Session(transport, codec);
  }

  set onPacket(listener: (packet: Packet) => void) { this.session.onPacket = listener; }
  get onPacket(): (packet: Packet) => void { return this.session.onPacket; }

  /** Ends any measurement and waits briefly for the sensor's light to go off before disconnecting. */
  async close(): Promise<void> {
    if (this.stopMeasuring) {
      this.stopMeasuring();
      await this.session.settle(1000);
    }
    this.session.close();
  }

  deviceInfo(): Promise<DeviceInfo> {
    return this.ask(Command.DeviceInfo, Reply.DeviceInfo, parseDeviceInfo);
  }
  serialNumber(): Promise<string> {
    return this.ask(Command.SerialNumber, Reply.SerialNumber, parseSerialNumber);
  }
  battery(): Promise<Battery> {
    return this.ask(Command.Battery, Reply.Battery, parseBattery);
  }
  temperature(): Promise<number | null> {
    return this.ask(Command.Temperature, Reply.Temperature, parseTemperature);
  }

  /** Copies stored records. The ring keeps its copy. */
  history(onProgress: (received: number, expected: number) => void = () => {}): Promise<HistoryResult> {
    return this.session.exclusive(async () => {
      const range = await this.exchange(Command.HistoryRange, [1], Reply.HistoryRange, parseHistoryRange);
      const records = new Map<string, HistoryRecord>();
      if (range.count === 0) return { records: [], expected: 0, complete: true };
      let complete = false;
      try {
        complete = await this.session.stream<boolean>({
          request: encode(Command.History, [1]),
          quiet: this.timing.quiet,
          take: (frame, finish) => {
            if (!isHistory(frame[1]!)) return false;
            const r = parseHistory(frame);
            records.set(`${r.id}:${r.time}`, r);
            onProgress(records.size, range.count);
            if (records.size >= range.count) finish(true);
            return true;
          },
          onQuiet: () => false,
        });
      } catch (e) {
        // A dropped link must not throw away what already arrived.
        if (!this.session.closed || records.size === 0) throw e;
      }
      return { records: [...records.values()].sort((a, b) => a.time - b.time), expected: range.count, complete };
    });
  }

  /** Runs one live reading. Resolves with null if it is stopped or the ring never settles. */
  measure(onUpdate: (m: Measurement) => void, signal?: AbortSignal): Promise<Measurement | null> {
    return this.session.exclusive(async () => {
      if (signal?.aborted) return null;
      const stop = new AbortController();
      const abort = () => stop.abort();
      signal?.addEventListener('abort', abort);
      this.stopMeasuring = abort;
      // The ring always reports "measuring" first, so an earlier "finished" is left over from the last run.
      let started = false;
      try {
        return await this.session.stream<Measurement | null>({
          request: encode(Command.Measure, [1, 1]),
          quiet: this.timing.quiet * 2,
          take: (frame, finish) => {
            if (frame[1] !== Reply.Measurement && frame[1] !== Reply.MeasurementExtended) return false;
            const m = parseMeasurement(frame);
            if (!m.done) started = true;
            if (!started) return true;
            onUpdate(m);
            if (m.done) finish(m);
            return true;
          },
          onQuiet: () => null,
          limit: this.timing.measure,
          signal: stop.signal,
        });
      } finally {
        this.stopMeasuring = null;
        signal?.removeEventListener('abort', abort);
        // Always switch the sensor's light off again, even after an error.
        if (!this.session.closed) await this.session.send(encode(Command.Measure, [0, 1])).catch(() => {});
      }
    });
  }

  private ask<T>(command: Command, reply: number, parse: (f: Uint8Array) => T): Promise<T> {
    return this.session.exclusive(() => this.exchange(command, [], reply, parse));
  }
  /** Reply parsers may return null, but never undefined, which means "not mine". */
  protected exchange<T>(command: Command, data: number[], reply: number, parse: (f: Uint8Array) => T): Promise<T> {
    return this.session.request<T>(encode(command, data), this.timing.reply, (frame) => (frame[1] === reply ? parse(frame) : undefined));
  }
}

/** For models where erasing history is allowed. */
export class ClearableNexRing extends NexRing {
  clearHistory(copied: HistoryRecord[], whenSaved: (erase: () => Promise<void>) => Promise<void>): Promise<ClearOutcome> {
    return this.session.exclusive(async () => {
      const range = () => this.exchange(Command.HistoryRange, [1], Reply.HistoryRange, parseHistoryRange);
      const last = copied.reduce((id, r) => Math.max(id, r.id), 0);
      let outcome = 'refused' as ClearOutcome;
      await whenSaved(async () => {
        // The command takes no range, so a record stored since the copy would be lost with the rest.
        const now = await range();
        if (!now.count) outcome = 'empty';
        else if (now.count !== copied.length || now.lastId !== last) outcome = 'changed';
        else {
          // Set first: a write that fails may still have reached the ring.
          outcome = 'unconfirmed';
          await this.session.send(encode(Command.ClearHistory)).catch(() => {});
        }
      });
      if (outcome !== 'unconfirmed') return outcome;
      // Nobody has seen this command's reply, so believe the record count instead.
      let answered = false;
      for (let tries = 3; tries && !this.session.closed; tries--) {
        await new Promise((r) => setTimeout(r, this.timing.erase));
        const now = await range().catch(() => null);
        if (now && now.count < copied.length) return 'cleared';
        answered ||= now !== null;
      }
      return answered ? 'kept' : 'unconfirmed';
    });
  }
}
