/** How the app shows readings. Saved in this browser, and in the account if there is one. Never applied to what is stored or exported. */
export interface Preferences {
  /** Steps to reach each day. Null means no goal. */
  goal: number | null;
  temperature: 'c' | 'f';
  distance: 'km' | 'mi';
  /** In centimetres. The ring doesn't measure distance, so without this the app shows none. */
  stepLength: number | null;
  /** `auto` follows the browser. */
  clock: 'auto' | '12' | '24';
}
export const DEFAULTS: Readonly<Preferences> = { goal: null, temperature: 'c', distance: 'km', stepLength: null, clock: 'auto' };
export const GOAL = { min: 100, max: 100_000 } as const;
/** Centimetres. */
export const STEP_LENGTH = { min: 20, max: 200 } as const;

const KEY = 'open-ring-preferences';
/** What is in use now. The landing page never loads any, so it keeps the defaults. */
let now: Readonly<Preferences> = DEFAULTS;
export const preferences = (): Readonly<Preferences> => now;
type Key = keyof Preferences;
const KEYS = Object.keys(DEFAULTS) as Key[];
/** Changed here since the account last had a copy. */
let pending: Key[] = [];
/** The browser refused the last save, so what it holds is older than what is in use. */
let unsaved = false;

const within = (v: unknown, { min, max }: { min: number; max: number }): number | null => (typeof v === 'number' && v >= min && v <= max ? v : null);
const oneOf = <T extends string>(v: unknown, options: readonly T[]): T => options.find((o) => o === v) ?? options[0]!;
/** Keeps the parts that make sense and uses the defaults for the rest. */
export function clean(value: unknown): Preferences {
  const v = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
  const goal = within(v.goal, GOAL);
  return {
    goal: goal === null ? null : Math.round(goal),
    temperature: oneOf(v.temperature, ['c', 'f']), distance: oneOf(v.distance, ['km', 'mi']),
    stepLength: within(v.stepLength, STEP_LENGTH), clock: oneOf(v.clock, ['auto', '12', '24']),
  };
}

const same = (a: Preferences, b: Preferences): boolean => KEYS.every((k) => a[k] === b[k]);
/** Keeps the same object if nothing changed, so callers can tell. */
const use = (next: Preferences): void => { if (!same(now, next)) now = next; };
function read(): void {
  const value: unknown = JSON.parse(localStorage.getItem(KEY) ?? 'null');
  const listed = (value as { pending?: unknown } | null)?.pending;
  use(clean(value)); pending = Array.isArray(listed) ? KEYS.filter((k) => listed.includes(k)) : [];
}
function write(): boolean {
  try { localStorage.setItem(KEY, JSON.stringify({ ...now, pending })); unsaved = false; } catch { unsaved = true; }
  return !unsaved;
}
/** Another tab may have changed them. */
function refresh(): void {
  if (!unsaved) try { read(); } catch { /* keep what is in use */ }
}

/** Reads what this browser saved. Storage can be blocked or hold something odd, and then the defaults apply. */
export function loadPreferences(): void {
  unsaved = false;
  try { read(); } catch { now = DEFAULTS; pending = []; }
}
/** Changes some of them at once. Returns false if the browser wouldn't save them, so they last until the page closes. */
export function setPreferences(change: Partial<Preferences>): boolean {
  refresh();
  const before = now; use(clean({ ...now, ...change }));
  pending = KEYS.filter((k) => pending.includes(k) || now[k] !== before[k]);
  return write();
}

/** How `account.ts` keeps the account's copy and this browser's the same. */
export const preferencesCopy = {
  /**
   * Takes the account's preferences, except for any changed here since the last sync. `held` is null if the account has none.
   * Returns what the account should store, or null if it already has it.
   */
  merge(held: unknown): Preferences | null {
    refresh();
    if (held !== null) { use({ ...clean(held), ...Object.fromEntries(pending.map((k) => [k, now[k]])) }); write(); }
    return pending.length || (held === null && !same(now, DEFAULTS)) ? now : null;
  },
  /** The account now holds these. Anything changed while they were on their way still has to go. */
  saved(sent: Preferences): void {
    refresh(); pending = pending.filter((k) => now[k] !== sent[k]); write();
  },
  /** Someone signed in to an account this browser didn't have, so what the account holds comes first. */
  joined(): void { refresh(); pending = []; write(); },
  /** Back to the defaults, so the next person's account can't pick these up. */
  clear(): void { use(DEFAULTS); pending = []; write(); },
};

/** Spread into the options of `toLocaleTimeString`. */
export const hours = (): Intl.DateTimeFormatOptions => (now.clock === 'auto' ? {} : { hourCycle: now.clock === '12' ? 'h12' : 'h23' });

export const temperatureUnit = (): string => (now.temperature === 'f' ? '°F' : '°C');
/** From the ring's °C to the chosen unit, to the same tenth of a degree. */
export const temperatureIn = (celsius: number): number => (now.temperature === 'f' ? Math.round((celsius * 9 / 5 + 32) * 10) / 10 : celsius);

const CM_PER_MILE = 160_934.4;
/** How far that many steps go at the person's own step length. Null until they give one. */
export function distanceOf(steps: number): string | null {
  if (now.stepLength === null) return null;
  const far = steps * now.stepLength / (now.distance === 'mi' ? CM_PER_MILE : 100_000);
  return `about ${far.toLocaleString([], { minimumFractionDigits: 1, maximumFractionDigits: 1 })} ${now.distance === 'mi' ? 'miles' : 'km'}`;
}

/** Step length is typed in inches by people who use miles. */
export const stepLengthUnit = (): string => (now.distance === 'mi' ? 'in' : 'cm');
const perUnit = (): number => (now.distance === 'mi' ? 2.54 : 1);
export const stepLengthShown = (): string => (now.stepLength === null ? '' : String(Math.round(now.stepLength / perUnit() * 10) / 10));
export const stepLengthFrom = (typed: number): number => typed * perUnit();
