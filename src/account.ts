import type { RecordStore, SavedAccount, StoredRecord } from './store';
import { deriveKeys, newWrappedKey, seal, unseal, unwrapKey } from './vault';

export class AccountError extends Error {
  constructor(message: string, readonly status = 0) { super(message); }
}
const BATCH = 500;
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
  private async enter(username: string, password: string, wrappedKey: (name: string, auth: string, wrap: CryptoKey) => Promise<string>): Promise<void> {
    const name = username.trim().toLowerCase();
    await exclusive(async () => {
      const before = await this.store.account();
      // Otherwise one person's readings would be uploaded to another's account.
      if (before && before.username !== name) throw new AccountError(`This browser still holds readings for ${before.username}. Sign that account out first.`);
      const { auth, wrap } = await deriveKeys(name, password);
      await this.store.startAccount({ username: name, key: await unwrapKey(wrap, await wrappedKey(name, auth, wrap)), cursor: 0, expired: false });
    });
  }

  /** Fetches readings from other browsers, then uploads the ones only this browser has. */
  sync(): Promise<{ received: number; sent: number }> { return exclusive(() => this.syncNow()); }
  private async syncNow(): Promise<{ received: number; sent: number }> {
    const account = await this.store.account();
    if (!account) return { received: 0, sent: 0 };
    let received = 0; let sent = 0; let { cursor } = account;
    for (let more = true; more;) {
      const page = await this.call<{ batches: { id: number; data: string }[]; more: boolean }>('GET', `batches?after=${cursor}`);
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

  /** Uploads what is left, then removes the account and its readings from this browser. `force` skips the server. */
  signOut(force = false): Promise<void> {
    return exclusive(async () => {
      if (!force) { await this.syncNow(); await this.call('POST', 'logout'); }
      else await this.call('POST', 'logout').catch(() => {});
      await this.store.endAccount(true);
    });
  }
  /** Deletes readings from the account and this browser. */
  eraseReadings(): Promise<void> {
    return exclusive(async () => {
      if (await this.store.account()) await this.call('DELETE', 'batches');
      await this.store.clear();
    });
  }
  /** Deletes the account and all it stores. Readings stay in this browser. */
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

/** One job at a time, across tabs too. */
const exclusive = <T>(job: () => Promise<T>): Promise<T> =>
  globalThis.navigator?.locks ? navigator.locks.request('open-ring-account', job) as Promise<T> : job();
