/** How the app shows readings. Saved in this browser only, and never applied to what is stored or exported. */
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

/** Reads what this browser saved. Storage can be blocked or hold something odd, and then the defaults apply. */
export function loadPreferences(): void {
  try { now = clean(JSON.parse(localStorage.getItem(KEY) ?? 'null')); } catch { now = DEFAULTS; }
}
/** Changes some of them at once. Returns false if the browser wouldn't save them, so they last until the page closes. */
export function setPreferences(change: Partial<Preferences>): boolean {
  now = clean({ ...now, ...change });
  try { localStorage.setItem(KEY, JSON.stringify(now)); return true; } catch { return false; }
}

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
