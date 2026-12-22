import {
  Command, Reply, encode, isHistory, isValid, parseAck, parseBattery, parseDeviceInfo, parseHistory,
  parseHistoryRange, parseMeasurement, parseSerialNumber, parseTemperature, split, toHex,
  type Battery, type DeviceInfo, type HistoryRecord, type Measurement,
} from './protocol';

/** Anything that can carry frames: Web Bluetooth in the browser, a script in tests. */
export interface Transport {
  write(frame: Uint8Array<ArrayBuffer>): Promise<void>;
  onData(listener: (value: Uint8Array) => void): void;
  onClose(listener: () => void): void;
  close(): void;
}

export class RingError extends Error {
  override name = 'RingError';
}

export interface HistoryResult {
  records: HistoryRecord[];
  expected: number;
  /** False when the ring stopped sending early. The records received are still good. */
  complete: boolean;
}

export type Packet = { direction: 'sent' | 'received'; hex: string; valid: boolean };
type Listener = (frame: Uint8Array) => void;

export class RingClient {
  private listeners = new Set<Listener>();
  private closers = new Set<(e: Error) => void>();
  private queue: Promise<unknown> = Promise.resolve();
  private writes: Promise<unknown> = Promise.resolve();
  private stopMeasuring: (() => void) | null = null;
  private closed = false;
  onPacket: (packet: Packet) => void = () => {};

  constructor(private transport: Transport, private timing = { reply: 5000, quiet: 5000, measure: 60000 }) {
    transport.onData((value) => {
      for (const frame of split(value)) {
        const valid = isValid(frame);
        this.onPacket({ direction: 'received', hex: toHex(frame), valid });
        if (valid) for (const l of [...this.listeners]) l(frame);
      }
    });
    transport.onClose(() => {
      this.closed = true;
      for (const c of [...this.closers]) c(new RingError('The ring disconnected.'));
    });
  }

  /** Ends any measurement and waits briefly for the sensor's light to go off before disconnecting. */
  async close(): Promise<void> {
    if (this.stopMeasuring) {
      this.stopMeasuring();
      await Promise.race([this.queue, new Promise((r) => setTimeout(r, 1000))]);
    }
    this.transport.close();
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

  /** Copies stored records. The ring keeps its copy, so the official app can still sync them. */
  history(onProgress: (received: number, expected: number) => void = () => {}): Promise<HistoryResult> {
    return this.exclusive(async () => {
      const range = await this.exchange(Command.HistoryRange, [1], Reply.HistoryRange, parseHistoryRange);
      const records = new Map<string, HistoryRecord>();
      if (range.count === 0) return { records: [], expected: 0, complete: true };
      let complete = false;
      try {
        complete = await this.stream<boolean>(Command.History, [1], this.timing.quiet, (frame, finish) => {
        if (!isHistory(frame[1]!)) return false;
        const r = parseHistory(frame);
        records.set(`${r.id}:${r.time}`, r);
        onProgress(records.size, range.count);
        if (records.size >= range.count) finish(true);
        return true;
      }, () => false);
      } catch (e) {
        // A dropped link must not throw away what already arrived.
        if (!this.closed || records.size === 0) throw e;
      }
      return { records: [...records.values()].sort((a, b) => a.time - b.time), expected: range.count, complete };
    });
  }

  /** Runs one live reading. Resolves with null if it is stopped or the ring never settles. */
  measure(onUpdate: (m: Measurement) => void, signal?: AbortSignal): Promise<Measurement | null> {
    return this.exclusive(async () => {
      if (signal?.aborted) return null;
      const stop = new AbortController();
      const abort = () => stop.abort();
      signal?.addEventListener('abort', abort);
      this.stopMeasuring = abort;
      // The ring always reports "measuring" first, so an earlier "finished" is left over from the last run.
      let started = false;
      try {
        return await this.stream<Measurement | null>(Command.Measure, [1, 1], this.timing.quiet * 2, (frame, finish) => {
          if (frame[1] !== Reply.Measurement && frame[1] !== Reply.MeasurementExtended) return false;
          const m = parseMeasurement(frame);
          if (!m.done) started = true;
          if (!started) return true;
          onUpdate(m);
          if (m.done) finish(m);
          return true;
        }, () => null, this.timing.measure, stop.signal);
      } finally {
        this.stopMeasuring = null;
        signal?.removeEventListener('abort', abort);
        // Always switch the sensor's light off again, even after an error.
        if (!this.closed) await this.send(Command.Measure, [0, 1]).catch(() => {});
      }
    });
  }

  private async send(command: Command, data: number[]): Promise<void> {
    if (this.closed) throw new RingError('The ring is not connected.');
    const frame = encode(command, data);
    this.onPacket({ direction: 'sent', hex: toHex(frame), valid: true });
    // Browsers reject a write that starts before the last one has finished.
    const write = this.writes.then(() => {
      if (this.closed) throw new RingError('The ring disconnected.');
      return this.transport.write(frame);
    });
    this.writes = write.catch(() => {});
    await write;
  }

  /** The ring handles one command at a time, so calls wait their turn. */
  private exclusive<T>(job: () => Promise<T>): Promise<T> {
    const run = this.queue.then(job, job);
    this.queue = run.catch(() => {});
    return run;
  }

  private ask<T>(command: Command, reply: number, parse: (f: Uint8Array) => T): Promise<T> {
    return this.exclusive(() => this.exchange(command, [], reply, parse));
  }

  private exchange<T>(command: Command, data: number[], reply: number, parse: (f: Uint8Array) => T): Promise<T> {
    return this.stream<T>(command, data, this.timing.reply, (frame, finish) => {
      if (frame[1] !== reply) return false;
      finish(parse(frame));
      return true;
    }, () => {
      throw new RingError('The ring did not reply. Keep it close and try again.');
    });
  }

  /** Sends a command and feeds replies to `take` until it finishes, goes quiet, or fails. */
  private stream<T>(
    command: Command, data: number[], quiet: number,
    take: (frame: Uint8Array, finish: (value: T) => void) => boolean,
    onQuiet: () => T, limit = Infinity, signal?: AbortSignal,
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      let idle: ReturnType<typeof setTimeout>;
      let cap: ReturnType<typeof setTimeout> | undefined;
      let ended = false;
      const end = () => {
        ended = true;
        clearTimeout(idle);
        clearTimeout(cap);
        this.listeners.delete(listener);
        this.closers.delete(fail);
        signal?.removeEventListener('abort', giveUp);
      };
      const finish = (value: T) => { end(); resolve(value); };
      const fail = (e: unknown) => { end(); reject(e); };
      const giveUp = () => { try { finish(onQuiet()); } catch (e) { fail(e); } };
      const wait = () => { clearTimeout(idle); idle = setTimeout(giveUp, quiet); };
      const listener: Listener = (frame) => {
        if (frame[1] === Reply.Ack) {
          const ack = parseAck(frame);
          if (ack.command === command && ack.error !== 0) fail(new RingError(`The ring refused the request (code ${ack.error}).`));
        } else if (take(frame, finish) && !ended) {
          wait();
        }
      };
      this.listeners.add(listener);
      this.closers.add(fail);
      signal?.addEventListener('abort', giveUp);
      if (limit !== Infinity) cap = setTimeout(giveUp, limit);
      wait();
      this.send(command, data).catch(fail);
    });
  }
}
