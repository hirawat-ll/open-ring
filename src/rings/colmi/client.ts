import { Session, type Packet } from '../../core/session';
import { littleEndian } from '../../core/bytes';
import { RingError, type Transport } from '../../core/transport';
import type { Battery, HistoryRecord, HistoryResult, Measurement, Ring } from '../types';
import {
  Command, DAYS, askBattery, askHeartRates, askSteps, calendarDay, codec, heartRateRecords, intervalOf, parseBattery, parseSteps,
  startHeartRate, stepRecords, stopHeartRate, timeOf, type CalendarDay, type StepEntry,
} from './protocol';

/** The sensor sends a rate several times while it settles. This many must arrive before the last one is used. */
const SETTLED = 6;

export class ColmiRing implements Ring {
  private session: Session;
  private stopMeasuring: (() => void) | null = null;

  constructor(transport: Transport, private timing = { reply: 5000, quiet: 20_000, measure: 60_000 }) {
    this.session = new Session(transport, codec);
  }

  set onPacket(listener: (packet: Packet) => void) { this.session.onPacket = listener; }
  get onPacket(): (packet: Packet) => void { return this.session.onPacket; }

  async close(): Promise<void> {
    if (this.stopMeasuring) { this.stopMeasuring(); await this.session.settle(1000); }
    this.session.close();
  }

  battery(): Promise<Battery> {
    return this.session.exclusive(() => this.session.request(askBattery(), this.timing.reply, (f) => (f[0] === Command.Battery ? parseBattery(f) : undefined)));
  }

  /** Copies heart rate and steps for the last eight days. The ring keeps its copy. */
  history(onProgress: (received: number, expected: number) => void = () => {}): Promise<HistoryResult> {
    return this.session.exclusive(async () => {
      const now = Date.now(); const today = calendarDay(now);
      const records: HistoryRecord[] = []; let missing = 0; let asked = 0;
      const progress = () => onProgress(++asked, DAYS * 2);
      let clockWrong = false;
      try {
        const days: StepEntry[][] = []; let ringToday: CalendarDay | null = null;
        for (let ago = 0; ago < DAYS; ago++) {
          const { entries, lost } = await this.steps(ago);
          days.push(entries); missing += lost; progress();
          // The ring can't be asked for its date, but it counts days back from it.
          if (entries[0]) ringToday ??= entries[0].day + ago;
        }
        // One day out can be a time zone or a midnight that just passed.
        clockWrong = ringToday !== null && Math.abs(ringToday - today) > 1;
        // A wrong clock can't be read, but it has reached the hour of the ring's latest step entry. Everything before that hour is finished.
        const latest = days[0]!.reduce<number | null>((hour, e) => Math.max(hour ?? 0, e.hour), null);
        const until = !clockWrong ? now : latest === null ? -Infinity : timeOf(ringToday!, latest * 60);
        days.forEach((entries, ago) => records.push(...stepRecords(entries, clockWrong && ago > 0 ? Infinity : until)));
        const from = clockWrong ? ringToday! : today;
        for (let ago = 0; ago < DAYS; ago++) {
          if (!(clockWrong && ago === 0 && latest === null)) {
            const { found, lost } = await this.heartRates(from - ago);
            // Slots that haven't come round yet today can still hold an older day's readings.
            records.push(...(clockWrong ? ago > 0 ? found : found.filter((r) => r.time < until) : found.filter((r) => r.time <= now))); missing += lost;
          }
          progress();
        }
      } catch (e) {
        // A dropped link must not throw away what already arrived.
        if (!this.session.closed || records.length === 0) throw e;
        missing++;
      }
      return { records: records.sort((a, b) => a.time - b.time), expected: records.length + missing, complete: missing === 0, clockWrong };
    });
  }

  private steps(daysAgo: number): Promise<{ entries: StepEntry[]; lost: number }> {
    const entries = new Map<number, StepEntry>(); let count = 0;
    const result = () => ({ entries: [...entries.values()], lost: count - entries.size });
    return this.session.stream({
      request: askSteps(daysAgo), quiet: this.timing.reply,
      take: (f, finish) => {
        if (f[0] !== Command.Steps) return false;
        if (f[1] === 0xff) finish(result());
        else if (f[1] === 0xf0) { count = f[2]!; if (!count) finish(result()); }
        else {
          count = f[6]!; entries.set(f[5]!, parseSteps(f));
          if (entries.size >= count) finish(result());
        }
        return true;
      },
      onQuiet: () => this.orSilent(count, result),
    });
  }

  private heartRates(day: CalendarDay): Promise<{ found: HistoryRecord[]; lost: number }> {
    const found = new Map<number, HistoryRecord[]>(); let count = 0; let interval: number | null = null;
    const result = () => ({ found: [...found.values()].flat(), lost: Math.max(count - 1 - found.size, 0) });
    return this.session.stream({
      request: askHeartRates(day), quiet: this.timing.reply,
      take: (f, finish) => {
        if (f[0] !== Command.HeartRates) return false;
        if (f[1] === 0xff) { finish(result()); return true; }
        if (f[1] === 0) {
          count = f[2]!; interval = intervalOf(count);
          if (interval === null) finish(result());
          return true;
        }
        if (interval === null) return false;
        // The first part says which day this is. Never file another day's readings under this one.
        if (f[1] === 1 && Math.floor(littleEndian(f, 2, 4) / 86_400) !== day) { found.clear(); finish(result()); return true; }
        found.set(f[1]!, heartRateRecords(f, day, interval));
        if (found.size >= count - 1) finish(result());
        return true;
      },
      onQuiet: () => this.orSilent(count, result),
    });
  }

  private orSilent<T>(count: number, result: () => T): T {
    if (!count) throw new RingError('The ring did not reply. Keep it close and try again.');
    return result();
  }

  /** One live heart rate. This ring measures oxygen separately, which isn't built. */
  measure(onUpdate: (m: Measurement) => void, signal?: AbortSignal): Promise<Measurement | null> {
    return this.session.exclusive(async () => {
      if (signal?.aborted) return null;
      const stop = new AbortController(); const abort = () => stop.abort();
      signal?.addEventListener('abort', abort);
      this.stopMeasuring = abort;
      let seen = 0;
      try {
        return await this.session.stream<Measurement | null>({
          request: startHeartRate(), quiet: this.timing.quiet,
          take: (f, finish) => {
            if (f[0] !== Command.Measure || f[1] !== 1) return false;
            // Byte 2 is an error code, and a rate of zero means it is still looking.
            if (f[2] !== 0 || f[3] === 0) return true;
            const m = { done: ++seen >= SETTLED, heartRate: f[3]!, spo2: null, hrv: null };
            onUpdate(m);
            if (m.done) finish(m);
            return true;
          },
          onQuiet: () => null, limit: this.timing.measure, signal: stop.signal,
        });
      } finally {
        this.stopMeasuring = null;
        signal?.removeEventListener('abort', abort);
        // Always switch the sensor's light off again, even after an error.
        if (!this.session.closed) await this.session.send(stopHeartRate()).catch(() => {});
      }
    });
  }
}
