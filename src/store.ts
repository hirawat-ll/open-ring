import type { HistoryRecord } from './rings/types';

/** Records live in this browser's IndexedDB. With an account, `account.ts` also keeps an encrypted copy on the server. */
const STORE = 'records';
/** Keys of the records that are already in the account. */
const UPLOADED = 'uploaded';
const ACCOUNT = 'account';
export interface StoredRecord extends HistoryRecord {
  /** The ring's address. */
  ring: string;
  /** Id of the ring definition that read it. */
  model: string;
}

export interface SavedAccount {
  username: string;
  /** Unlocks the readings. The browser won't reveal its contents. */
  key: CryptoKey;
  /** The last batch fetched from the server. */
  cursor: number;
  /** The server wants the password again. Readings are kept meanwhile. */
  expired: boolean;
}
const keyOf = (r: StoredRecord): IDBValidKey => [r.ring, r.time, r.id];

const done = <T>(r: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
const settled = (t: IDBTransaction): Promise<void> =>
  new Promise((resolve, reject) => { t.oncomplete = () => resolve(); t.onerror = t.onabort = () => reject(t.error); });

/** Another tab holds the database open in its older form. */
export class StoreBlocked extends Error {}

export class RecordStore {
  private constructor(private db: IDBDatabase) {}

  static async open(name = 'open-ring'): Promise<RecordStore> {
    const request = indexedDB.open(name, 2);
    request.onupgradeneeded = (e) => {
      if (e.oldVersion < 1) request.result.createObjectStore(STORE, { keyPath: ['ring', 'time', 'id'] });
      request.result.createObjectStore(UPLOADED);
      request.result.createObjectStore(ACCOUNT);
    };
    const blocked = new Promise<never>((_, reject) => { request.onblocked = () => reject(new StoreBlocked()); });
    const db = await Promise.race([done(request), blocked]);
    // Lets a newer version of the page open the database.
    db.onversionchange = () => db.close();
    return new RecordStore(db);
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

  /** Deletes every record. An account stays signed in. */
  async clear(): Promise<void> {
    await this.write([STORE, UPLOADED], (t) => { t.objectStore(STORE).clear(); t.objectStore(UPLOADED).clear(); });
  }

  async account(): Promise<SavedAccount | null> {
    return await done(this.db.transaction(ACCOUNT).objectStore(ACCOUNT).get(0) as IDBRequest<SavedAccount | undefined>) ?? null;
  }
  async startAccount(account: SavedAccount): Promise<void> {
    await this.write([ACCOUNT, UPLOADED], (t) => { t.objectStore(ACCOUNT).put(account, 0); t.objectStore(UPLOADED).clear(); });
  }
  async expireAccount(): Promise<void> {
    const account = await this.account();
    if (account) await this.write([ACCOUNT], (t) => { t.objectStore(ACCOUNT).put({ ...account, expired: true }, 0); });
  }
  async endAccount(deleteRecords: boolean): Promise<void> {
    await this.write([ACCOUNT, UPLOADED, STORE], (t) => {
      t.objectStore(ACCOUNT).clear(); t.objectStore(UPLOADED).clear();
      if (deleteRecords) t.objectStore(STORE).clear();
    });
  }

  /** Records that aren't in the account yet, oldest first. */
  async notUploaded(): Promise<StoredRecord[]> {
    const uploaded = new Set((await done(this.db.transaction(UPLOADED).objectStore(UPLOADED).getAllKeys())).map((k) => JSON.stringify(k)));
    return (await this.all()).filter((r) => !uploaded.has(JSON.stringify(keyOf(r))));
  }
  async markUploaded(records: StoredRecord[]): Promise<void> {
    await this.write([UPLOADED], (t) => { for (const r of records) t.objectStore(UPLOADED).put(1, keyOf(r)); });
  }
  /** Adds one batch from the account. Records already here are left as they are. Returns how many were new. */
  async receive(records: StoredRecord[], batch: number): Promise<number> {
    const account = await this.account();
    let added = 0;
    await this.write([STORE, UPLOADED, ACCOUNT], (t) => {
      for (const r of records) {
        const has = t.objectStore(STORE).getKey(keyOf(r));
        has.onsuccess = () => { if (has.result === undefined) { added++; t.objectStore(STORE).put(r); } };
        t.objectStore(UPLOADED).put(1, keyOf(r));
      }
      if (account) t.objectStore(ACCOUNT).put({ ...account, cursor: batch }, 0);
    });
    return added;
  }

  private async write(stores: string[], change: (t: IDBTransaction) => void): Promise<void> {
    const t = this.db.transaction(stores, 'readwrite');
    const finished = settled(t);
    change(t);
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
