import type { Account } from './account';
import { preferences } from './preferences';

const $ = <T extends Element = HTMLElement>(id: string): T => document.getElementById(id) as unknown as T;

interface Page {
  /** One line for each ring with saved readings. */
  rings(): [string, string][];
  /** The saved readings changed. */
  reload(): Promise<void>;
  /** The account brought other preferences, or signing out reset them. */
  preferencesChanged(): void;
}

/** The account dialog. Returns a function that syncs, if someone is signed in, and says how it went. */
export function setUpAccountPanel(account: Account, page: Page): () => Promise<string> {
  const panel = $<HTMLDialogElement>('account-panel');
  const username = $<HTMLInputElement>('username');
  const password = $<HTMLInputElement>('password');
  const change = $<HTMLDetailsElement>('password-change');
  const [now, next, again] = ['password-now', 'password-new', 'password-again'].map((id) => $<HTMLInputElement>(id)) as [HTMLInputElement, HTMLInputElement, HTMLInputElement];
  const clearChange = () => { now.value = next.value = again.value = ''; again.setCustomValidity(''); change.open = false; };
  const buttons = [...panel.querySelectorAll('button')].filter((b) => b.id !== 'account-close');
  const status = (text: string) => { $('account-status').textContent = text; };
  const problem = (e: unknown) => (e instanceof Error ? e.message : String(e));

  async function show(): Promise<void> {
    const now = await account.current();
    const open = now !== null && !now.expired;
    $('account').textContent = now ? now.username : 'Account';
    $('account-title').textContent = !now ? 'Account' : open ? `Signed in as ${now.username}` : `Sign in again as ${now.username}`;
    $('account-form').hidden = open;
    $('account-about').hidden = $('sign-up').hidden = now !== null;
    $('account-in').hidden = now === null;
    $('account-sync').hidden = $('delete-wrap').hidden = change.hidden = !open;
    username.readOnly = now !== null;
    if (now) username.value = $<HTMLInputElement>('password-user').value = now.username;
    const rings = page.rings();
    $('account-rings').replaceChildren(...rings.flatMap(([ring, readings]) => {
      const dt = document.createElement('dt'); dt.textContent = ring;
      const dd = document.createElement('dd'); dd.textContent = readings;
      return [dt, dd];
    }));
    $('account-none').hidden = rings.length > 0;
  }
  /** Runs a job that may change the preferences, and tells the page if it did. */
  async function watch<T>(job: () => Promise<T>): Promise<T> {
    const before = preferences();
    try { return await job(); } finally { if (preferences() !== before) page.preferencesChanged(); }
  }
  /** Runs one action with the buttons off, then shows the result. */
  async function run(busy: string, job: () => Promise<string>): Promise<void> {
    for (const b of buttons) b.disabled = true;
    status(busy);
    let result: string;
    try { result = await watch(job); } catch (e) { result = problem(e); }
    for (const b of buttons) b.disabled = false;
    await show(); status(result);
  }
  async function sync(): Promise<string> {
    const { received, sent } = await account.sync();
    if (received) await page.reload();
    return `Up to date. ${sent} ${sent === 1 ? 'reading' : 'readings'} saved to your account, ${received} new here.`;
  }
  const enter = (busy: string, how: 'signIn' | 'signUp') => {
    if (!$<HTMLFormElement>('account-form').reportValidity()) return;
    void run(busy, async () => {
      await account[how](username.value, password.value);
      password.value = '';
      await show();
      return sync();
    });
  };

  $('account').onclick = () => { status(''); void show().then(() => panel.showModal()); };
  $('account-close').onclick = () => panel.close();
  panel.onclose = () => { password.value = ''; clearChange(); };
  $('account-form').onsubmit = (e) => { e.preventDefault(); enter('Signing in…', 'signIn'); };
  $('sign-up').onclick = () => enter('Creating your account…', 'signUp');
  // Nobody can reset it, so a typing mistake would lose the readings.
  next.oninput = again.oninput = () => again.setCustomValidity(again.value === next.value ? '' : 'The new passwords are not the same.');
  $('password-form').onsubmit = (e) => {
    e.preventDefault();
    void run('Changing your password…', async () => {
      await account.changePassword(now.value, next.value);
      clearChange();
      return 'Password changed. Other browsers have to sign in again.';
    });
  };
  $('account-sync').onclick = () => void run('Syncing…', sync);
  $('sign-out').onclick = () => void run('Saving your readings, then signing out…', async () => {
    const now = await account.current();
    try {
      if (now?.expired) throw new Error('Your sign-in has expired.');
      await account.signOut();
    } catch (e) {
      if (!confirm(`${problem(e)}\n\nSign out anyway? This deletes the readings in this browser, including any not yet saved to your account.`)) return 'Still signed in.';
      await account.signOut(true);
    }
    username.value = '';
    await page.reload();
    return 'Signed out. Your readings and preferences were removed from this browser.';
  });
  $('account-delete').onclick = () => {
    if (!confirm('Delete your account and everything stored in it? This cannot be undone. Readings in this browser stay here.')) return;
    void run('Deleting your account…', async () => {
      await account.deleteAccount();
      username.value = '';
      return 'Account deleted. Your readings are still in this browser.';
    });
  };

  void show();
  return async () => {
    const now = await account.current();
    if (!now) return '';
    try {
      if (now.expired) throw new Error('Your sign-in has expired. Choose your username at the top to sign in again.');
      const { received } = await watch(() => account.sync());
      if (received) await page.reload();
      return 'Saved to your account.';
    } catch (e) { return `Not saved to your account yet. ${problem(e)}`; } finally { await show(); }
  };
}
