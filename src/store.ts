import type { HistoryRecord } from './rings/types';

/** Records live in this browser's IndexedDB and nowhere else. */
const STORE = 'records';
export interface StoredRecord extends HistoryRecord {
  /** The ring's address. */
  ring: string;
  /** Id of the ring definition that read it. */
  model: string;
}

const done = <T>(r: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
const settled = (t: IDBTransaction): Promise<void> =>
  new Promise((resolve, reject) => { t.oncomplete = () => resolve(); t.onerror = t.onabort = () => reject(t.error); });

export class RecordStore {
  private constructor(private db: IDBDatabase) {}

  static async open(name = 'open-ring'): Promise<RecordStore> {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: ['ring', 'time', 'id'] });
    return new RecordStore(await done(request));
  }

  /** Saving the same record twice keeps one copy. Returns how many were new. */
  async save(ring: string, model: string, records: HistoryRecord[]): Promise<number> {
    const t = this.db.transaction(STORE, 'readwrite');
    const finished = settled(t);
    finished.catch(() => {}); // Still awaited below; this only avoids a second error report.
    const s = t.objectStore(STORE);
    const before = await done(s.count());
    for (const r of records) s.put({ ...r, ring, model });
    const after = await done(s.count());
    await finished;
    return after - before;
  }

  /** Oldest first, across all rings. */
  async all(): Promise<StoredRecord[]> {
    const records = await done(this.db.transaction(STORE).objectStore(STORE).getAll() as IDBRequest<StoredRecord[]>);
    // Before models were saved, the app only listed the SR09.
    return records.map((r) => ({ ...r, model: r.model ?? 'sr09' })).sort((a, b) => a.time - b.time);
  }

  async clear(): Promise<void> {
    const t = this.db.transaction(STORE, 'readwrite');
    const finished = settled(t);
    t.objectStore(STORE).clear();
    await finished;
  }
}

/** Leaves out the ring's address, which identifies its owner. */
export function toJson(records: (HistoryRecord & { ring?: string })[]): string {
  return JSON.stringify(records.map(({ ring: _, ...r }) => r), null, 2);
}

const COLUMNS = ['time', 'model', 'heartRate', 'hrv', 'spo2', 'respiration', 'temperature', 'steps', 'battery', 'worn', 'charging', 'workout', 'motion', 'beats', 'raw'] as const;

export function toCsv(records: (HistoryRecord & { model?: string })[]): string {
  const rows = records.map((r) => COLUMNS.map((c) => {
    if (c === 'time') return new Date(r.time).toISOString();
    if (c === 'beats') return r.beats.join(' ');
    return r[c] ?? '';
  }).join(','));
  return [COLUMNS.join(','), ...rows].join('\n') + '\n';
}
