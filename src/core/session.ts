import { toHex } from './bytes';
import { RingError, type Transport } from './transport';

/** How one family of rings packs its messages. */
export interface Codec {
  /** One notification can carry several messages. */
  split(value: Uint8Array): Uint8Array[];
  isValid(frame: Uint8Array): boolean;
  /** For an acknowledgement of `request`: 0 if accepted, otherwise the error code. Null for anything else. */
  acknowledges(frame: Uint8Array, request: Uint8Array): number | null;
}

export type Packet = { direction: 'sent' | 'received'; hex: string; valid: boolean };
type Listener = (frame: Uint8Array) => void;

export interface StreamOptions<T> {
  request: Uint8Array<ArrayBuffer>;
  /** Longest silence, in milliseconds. Only messages that `take` accepts reset it. */
  quiet: number;
  /** Return true if the message belongs to this request. Call `finish` when there is nothing more to wait for. */
  take(frame: Uint8Array, finish: (value: T) => void): boolean;
  /** Gives the result when the ring goes quiet, the limit passes or the signal aborts. May throw. */
  onQuiet(): T;
  limit?: number;
  signal?: AbortSignal;
}

/** Sends requests and collects replies for any ring: one at a time, with timeouts and disconnects handled. */
export class Session {
  private listeners = new Set<Listener>();
  private closers = new Set<(e: Error) => void>();
  private queue: Promise<unknown> = Promise.resolve();
  private writes: Promise<unknown> = Promise.resolve();
  private ended = false;
  onPacket: (packet: Packet) => void = () => {};

  constructor(private transport: Transport, private codec: Codec) {
    transport.onData((value) => {
      for (const frame of codec.split(value)) {
        const valid = codec.isValid(frame);
        this.onPacket({ direction: 'received', hex: toHex(frame), valid });
        if (valid) for (const l of [...this.listeners]) l(frame);
      }
    });
    transport.onClose(() => {
      this.ended = true;
      for (const c of [...this.closers]) c(new RingError('The ring disconnected.'));
    });
  }

  get closed(): boolean { return this.ended; }
  close(): void { this.transport.close(); }

  /** Waits for queued work to finish, but no longer than `ms`. */
  async settle(ms: number): Promise<void> {
    await Promise.race([this.queue, new Promise((r) => setTimeout(r, ms))]);
  }

  async send(frame: Uint8Array<ArrayBuffer>): Promise<void> {
    if (this.ended) throw new RingError('The ring is not connected.');
    // Browsers reject a write that starts before the last one has finished.
    const write = this.writes.then(() => {
      if (this.ended) throw new RingError('The ring disconnected.');
      const written = this.transport.write(frame);
      this.onPacket({ direction: 'sent', hex: toHex(frame), valid: true });
      return written;
    });
    this.writes = write.catch(() => {});
    await write;
  }

  /** Rings handle one request at a time, so jobs wait their turn. Don't call this from inside a job. */
  exclusive<T>(job: () => Promise<T>): Promise<T> {
    const run = this.queue.then(job, job);
    this.queue = run.catch(() => {});
    return run;
  }

  /** Sends a request and feeds replies to `take` until it finishes, goes quiet, or fails. */
  stream<T>({ request, quiet, take, onQuiet, limit = Infinity, signal }: StreamOptions<T>): Promise<T> {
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
        const code = this.codec.acknowledges(frame, request);
        if (code !== null) {
          if (code !== 0) fail(new RingError(`The ring refused the request (code ${code}).`));
        } else if (take(frame, finish) && !ended) {
          wait();
        }
      };
      this.listeners.add(listener);
      this.closers.add(fail);
      signal?.addEventListener('abort', giveUp);
      if (limit !== Infinity) cap = setTimeout(giveUp, limit);
      wait();
      this.send(request).catch(fail);
    });
  }

  /** One request, one reply. `read` returns undefined for messages that are not the reply. */
  request<T>(request: Uint8Array<ArrayBuffer>, quiet: number, read: (frame: Uint8Array) => T | undefined): Promise<T> {
    return this.stream<T>({
      request, quiet,
      take: (frame, finish) => {
        const value = read(frame);
        if (value === undefined) return false;
        finish(value);
        return true;
      },
      onQuiet: () => { throw new RingError('The ring did not reply. Keep it close and try again.'); },
    });
  }
}
