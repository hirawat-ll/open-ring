import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { clock } from '../src/charts';
import { clean, DEFAULTS, distanceOf, loadPreferences, preferences, setPreferences, stepLengthFrom, stepLengthShown, temperatureIn, temperatureUnit } from '../src/preferences';

let saved: Map<string, string>;
beforeEach(() => {
  saved = new Map();
  vi.stubGlobal('localStorage', { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => { saved.set(k, v); } });
  loadPreferences();
});
afterEach(() => { vi.unstubAllGlobals(); loadPreferences(); });

test('starts with the defaults, and keeps changes for the next visit', () => {
  expect(preferences()).toEqual(DEFAULTS);
  expect(setPreferences({ goal: 8000, temperature: 'f' })).toBe(true);
  loadPreferences();
  expect(preferences()).toEqual({ ...DEFAULTS, goal: 8000, temperature: 'f' });
});

test('anything odd in storage falls back to the default for that part', () => {
  expect(clean({ goal: -5, temperature: 'k', distance: 'mi', stepLength: '75', clock: 24 })).toEqual({ ...DEFAULTS, distance: 'mi' });
  for (const odd of [null, 3, 'x', []]) expect(clean(odd)).toEqual(DEFAULTS);
  saved.set('open-ring-preferences', '{not json'); loadPreferences();
  expect(preferences()).toEqual(DEFAULTS);
});

test('still works, but says so, when the browser blocks storage', () => {
  vi.stubGlobal('localStorage', { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } });
  loadPreferences();
  expect(setPreferences({ goal: 5000 })).toBe(false);
  expect(preferences().goal).toBe(5000);
});

test('temperatures are the ring\'s own until someone picks °F', () => {
  expect([temperatureIn(34.6), temperatureUnit()]).toEqual([34.6, '°C']);
  setPreferences({ temperature: 'f' });
  expect([temperatureIn(34.6), temperatureIn(0), temperatureUnit()]).toEqual([94.3, 32, '°F']);
});

test('there is no distance until someone gives their step length', () => {
  expect(distanceOf(10_000)).toBeNull();
  setPreferences({ stepLength: 75 });
  expect(distanceOf(10_000)).toBe(`about ${(7.5).toLocaleString()} km`);
  setPreferences({ distance: 'mi' });
  expect(distanceOf(10_000)).toBe(`about ${(4.7).toLocaleString()} miles`);
});

test('step length is typed and shown in the unit that goes with the distance', () => {
  setPreferences({ stepLength: 75, distance: 'mi' });
  expect(stepLengthShown()).toBe('29.5');
  expect(preferences().stepLength).toBe(75);
  setPreferences({ stepLength: stepLengthFrom(30) });
  expect(preferences().stepLength).toBeCloseTo(76.2);
  setPreferences({ stepLength: null });
  expect(stepLengthShown()).toBe('');
});

test('the clock follows the choice', () => {
  const evening = new Date(2026, 0, 2, 21, 5).getTime(); const midnight = new Date(2026, 0, 2).getTime();
  setPreferences({ clock: '24' });
  expect(clock(evening)).toContain('21'); expect(clock(midnight)).toMatch(/^0?0/);
  setPreferences({ clock: '12' });
  expect(clock(evening)).toContain('9'); expect(clock(evening)).not.toContain('21');
});
