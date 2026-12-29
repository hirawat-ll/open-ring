import { preferencesCopy } from './preferences';
import type { HistoryRecord } from './rings/types';
import type { RecordStore, SavedAccount, StoredRecord } from './store';
import { deriveKeys, newWrappedKey, rewrapKey, seal, unseal, unwrapKey } from './vault';

export class AccountError extends Error {
  constructor(message: string, readonly status = 0) { super(message); }
}
const BATCH = 500;
interface BatchPage { batches: { id: number; data: string }[]; more: boolean }
export const MIN_PASSWORD = 12;

/** Optional account storage. Nothing here contacts the server until someone signs in or creates an account. */
export class Account {
  constructor(private store: RecordStore, private send: typeof fetch = (...a) => fetch(...a)) {}

  current(): Promise<SavedAccount | null> { return this.store.account(); }

  async signUp(username: string, password: string): Promise<void> {
    if (password.length < MIN_PASSWORD) throw new AccountError(`Use at least ${MIN_PASSWORD} characters for the password.`);
    await this.enter(username, password, async (name, auth, wrap) => {
      const wrappedKey = await newWrappedKey(wrap);
      await this.call('POST', 'signup', { username: name, auth, wrappedKey });
      return wrappedKey;
    });
  }
  async signIn(username: string, password: string): Promise<void> {
    await this.enter(username, password, async (name, auth) =>
      (await this.call<{ wrappedKey: string }>('POST', 'login', { username: name, auth })).wrappedKey);
  }
  /**
   * Encrypts the key to the readings again, for the new password. The readings themselves don't change.
   * Every other browser has to sign in again.
   */
  changePassword(current: string, next: string): Promise<void> {
    return exclusive(async () => {
      if (next.length < MIN_PASSWORD) throw new AccountError(`Use at least ${MIN_PASSWORD} characters for the new password.`);
      if (next === current) throw new AccountError('The new password is the same as the current one.');
      const account = await this.store.account();
      if (!account || account.expired) throw new AccountError('Sign in before changing your password.');
      const old = await deriveKeys(account.username, current);
      // This browser can't read its own copy of the key out, so sign in again to fetch the encrypted one.
      const { wrappedKey } = await this.call<{ wrappedKey: string }>('POST', 'login', { username: account.username, auth: old.auth })
        .catch((e: unknown) => { throw e instanceof AccountError && e.status === 403 ? new AccountError("That isn't your current password.", 403) : e; });
      const fresh = await deriveKeys(account.username, next);
      const change = { auth: old.auth, newAuth: fresh.auth, wrappedKey: await rewrapKey(old.wrap, fresh.wrap, wrappedKey) };
      try { await this.call('POST', 'password', change); } catch (e) {
        // The server may have finished before the reply was lost.
        if (e instanceof AccountError && (e.status === 0 || e.status >= 500)) throw new AccountError("Couldn't confirm the change. Your new password may already work. If you are asked to sign in, try the new one first, then the old one.", e.status);
        throw e;
      }
    });
  }
  private async enter(username: string, password: string, wrappedKey: (name: string, auth: string, wrap: CryptoKey) => Promise<string>): Promise<void> {
    const name = username.trim().toLowerCase();
    await exclusive(async () => {
      const before = await this.store.account();
      // Otherwise one person's readings would be uploaded to another's account.
      if (before && before.username !== name) throw new AccountError(`This browser still holds readings for ${before.username}. Sign that account out first.`);
      const { auth, wrap } = await deriveKeys(name, password);
      await this.store.startAccount({ username: name, key: await unwrapKey(wrap, await wrappedKey(name, auth, wrap)), cursor: 0, expired: false });
      if (!before) preferencesCopy.joined();
    });
  }

  /** Brings the account's preferences and this browser's together. Returns false if nobody is signed in. */
  syncPreferences(): Promise<boolean> {
    return exclusive(async () => {
      const account = await this.store.account();
      if (account) await this.syncPreferencesNow(account);
      return account !== null;
    });
  }
  private async syncPreferencesNow({ key }: SavedAccount): Promise<void> {
    const { data } = await this.call<{ data: string | null }>('GET', 'preferences');
    let held: unknown = null;
    try { if (data !== null) held = await unseal(key, data); }
    catch { throw new AccountError("The preferences in your account couldn't be unlocked."); }
    const send = preferencesCopy.merge(held);
    if (!send) return;
    await this.call('PUT', 'preferences', { data: await seal(key, send) });
    preferencesCopy.saved(send);
  }

  /** Syncs preferences, fetches readings from other browsers, then uploads the ones only this browser has. */
  sync(): Promise<{ received: number; sent: number }> { return exclusive(() => this.syncNow()); }
  private async syncNow(): Promise<{ received: number; sent: number }> {
    const account = await this.store.account();
    if (!account) return { received: 0, sent: 0 };
    await this.syncPreferencesNow(account);
    let received = 0; let sent = 0; let { cursor } = account;
    for (let more = true; more;) {
      const page = await this.call<BatchPage>('GET', `batches?after=${cursor}`);
      for (const b of page.batches) {
        let records: StoredRecord[];
        try { records = await unseal(account.key, b.data) as StoredRecord[]; }
        catch { throw new AccountError("Some readings in your account couldn't be unlocked."); }
        received += await this.store.receive(records, b.id);
        cursor = b.id;
      }
      more = page.more;
    }
    const waiting = await this.store.notUploaded();
    for (let i = 0; i < waiting.length; i += BATCH) {
      const records = waiting.slice(i, i + BATCH);
      await this.call('POST', 'batches', { data: await seal(account.key, records) });
      await this.store.markUploaded(records);
      sent += records.length;
    }
    return { received, sent };
  }

  /**
   * Runs `job` only if the account holds every one of these records, found by fetching the stored copies back.
   * Deleting and signing out wait until `job` ends, in every tab.
   * This browser's own list of uploads isn't proof: another browser may have deleted them since.
   */
  whileHeld(ring: string, records: HistoryRecord[], job: () => Promise<void>): Promise<'held' | 'missing' | 'signed-out'> {
    return exclusive(async () => {
      const account = await this.store.account();
      if (!account || account.expired) return 'signed-out';
      const missing = new Set(records.map(copyOf));
      // What this browser has just uploaded comes after its cursor, so look there before reading everything.
      for (const start of new Set([account.cursor, 0])) {
        let after = start;
        for (let more = true; more && missing.size;) {
          const page = await this.call<BatchPage>('GET', `batches?after=${after}`);
          for (const b of page.batches) {
            for (const r of await unseal(account.key, b.data) as StoredRecord[]) if (r.ring === ring) missing.delete(copyOf(r));
            after = b.id;
          }
          more = page.more;
        }
      }
      if (missing.size) return 'missing';
      await job();
      return 'held';
    });
  }

  /** Uploads what is left, then removes the account, its readings and its preferences from this browser. `force` skips the server. */
  signOut(force = false): Promise<void> {
    return exclusive(async () => {
      if (!force) { await this.syncNow(); await this.call('POST', 'logout'); }
      else await this.call('POST', 'logout').catch(() => {});
      await this.store.endAccount(true);
      preferencesCopy.clear();
    });
  }
  /** Deletes readings from the account and this browser. */
  eraseReadings(): Promise<void> {
    return exclusive(async () => {
      if (await this.store.account()) await this.call('DELETE', 'batches');
      await this.store.clear();
    });
  }
  /** Deletes the account and all it stores. Readings and preferences stay in this browser. */
  deleteAccount(): Promise<void> {
    return exclusive(async () => { await this.call('DELETE', 'account'); await this.store.endAccount(false); });
  }

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    let response: Response;
    try {
      response = await this.send(`/api/${path}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }) });
    } catch { throw new AccountError("Couldn't reach your account. Check your internet connection."); }
    let reply: (T & { error?: string }) | null = null;
    try { reply = await response.json(); } catch { /* not our server */ }
    if (!reply) throw new AccountError("Accounts aren't available on this copy of open-ring right now.", response.status);
    if (response.ok) return reply;
    if (response.status === 401) await this.store.expireAccount();
    throw new AccountError(reply.error ?? 'The server had a problem. Try again later.', response.status);
  }
}

/** The same record with the same original message. */
const copyOf = (r: HistoryRecord): string => `${r.time}:${r.id}:${r.raw}`;

/** One job at a time, across tabs too. */
const exclusive = <T>(job: () => Promise<T>): Promise<T> =>
  globalThis.navigator?.locks ? navigator.locks.request('open-ring-account', job) as Promise<T> : job();
