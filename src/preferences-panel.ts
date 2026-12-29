import { GOAL, preferences, setPreferences, STEP_LENGTH, stepLengthFrom, stepLengthShown, stepLengthUnit, type Preferences } from './preferences';

const $ = <T extends Element = HTMLElement>(id: string): T => document.getElementById(id) as unknown as T;

/**
 * The preferences dialog. Each change applies at once, then `changed` redraws the page behind it and `save` says how saving to the account went.
 * Returns a function that shows preferences that arrived from the account.
 */
export function setUpPreferencesPanel(changed: () => void, save: () => Promise<string>): () => void {
  const panel = $<HTMLDialogElement>('preferences-panel');
  const goal = $<HTMLInputElement>('goal'); const length = $<HTMLInputElement>('step-length');
  const choices = { temperature: $<HTMLSelectElement>('temperature-unit'), distance: $<HTMLSelectElement>('distance-unit'), clock: $<HTMLSelectElement>('clock-style') };

  /** What the two typed fields said when they were filled in. Only a difference from this is a change, so preferences arriving from the account aren't undone. */
  let shown = { goal: '', length: '' };
  const status = (text: string) => { $('preferences-status').textContent = text; };

  function fill(): void {
    const p = preferences();
    goal.value = p.goal === null ? '' : String(p.goal);
    for (const [key, select] of Object.entries(choices)) select.value = p[key as keyof typeof choices];
    length.value = stepLengthShown();
    shown = { goal: goal.value, length: length.value };
    // Whole numbers in the chosen unit that stay inside the limits.
    length.min = String(Math.ceil(STEP_LENGTH.min / stepLengthFrom(1))); length.max = String(Math.floor(STEP_LENGTH.max / stepLengthFrom(1)));
    $('step-length-label').textContent = `Step length (${stepLengthUnit()})`;
  }
  const set = (change: Partial<Preferences>) => {
    status(setPreferences(change) ? '' : "This browser won't let the page save preferences, so these last until you close it.");
    changed();
    void save().then((outcome) => { if (outcome) status(outcome); });
  };
  const number = (input: HTMLInputElement) => (input.value === '' ? null : input.valueAsNumber);
  const setGoal = () => { if (goal.validity.valid && goal.value !== shown.goal) { shown.goal = goal.value; set({ goal: number(goal) }); } };
  // Compared as shown, so a length that was rounded for display isn't saved back rounded.
  const setLength = () => {
    if (!length.validity.valid || length.value === shown.length) return;
    shown.length = length.value; const typed = number(length); set({ stepLength: typed === null ? null : stepLengthFrom(typed) });
  };

  goal.min = String(GOAL.min); goal.max = String(GOAL.max);
  goal.onchange = () => { goal.reportValidity(); setGoal(); };
  length.onchange = () => { length.reportValidity(); setLength(); };
  choices.temperature.onchange = () => set({ temperature: choices.temperature.value as Preferences['temperature'] });
  choices.clock.onchange = () => set({ clock: choices.clock.value as Preferences['clock'] });
  choices.distance.onchange = () => { setLength(); set({ distance: choices.distance.value as Preferences['distance'] }); fill(); };

  $('preferences').onclick = () => { status(''); fill(); panel.showModal(); };
  $('preferences-close').onclick = () => panel.close();
  $('preferences-form').onsubmit = (e) => { e.preventDefault(); setGoal(); setLength(); panel.close(); };
  // Escape can close the dialog before a typed number counts as changed.
  panel.onclose = () => { setGoal(); setLength(); };
  // Leaves the form alone while someone is typing in it.
  return () => { if (panel.open && document.activeElement !== goal && document.activeElement !== length) fill(); };
}
