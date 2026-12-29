import { parseAppLogs, type AppLogs } from './app-log';

const $ = <T extends Element = HTMLElement>(id: string): T => document.getElementById(id) as unknown as T;

/** The part of the data dialog that imports the aaboRing app's log files. Nothing is saved until the person has seen what was found. `add` saves it and says how it went. */
export function setUpImportPanel(add: (found: AppLogs) => Promise<string>): void {
  const files = $<HTMLInputElement>('import-files'); const choose = $<HTMLButtonElement>('import-choose');
  const confirm = $<HTMLButtonElement>('import-add'); const cancel = $<HTMLButtonElement>('import-cancel');
  let found: AppLogs | null = null;
  const say = (text: string) => { $('import-status').textContent = text; };
  const offer = (logs: AppLogs | null) => { found = logs; confirm.hidden = cancel.hidden = logs === null; choose.hidden = logs !== null; };

  choose.onclick = () => files.click();
  files.onchange = async () => {
    const chosen = [...files.files ?? []].sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
    if (!chosen.length) return;
    choose.disabled = true; say('Reading the files…');
    try {
      const logs = parseAppLogs(await Promise.all(chosen.map((f) => f.text())));
      if (!logs.rings.length) { say('No readings found. Choose the text files from the aaboRing app, with names like log_2026-01-31_1.txt.'); return; }
      say(describe(logs)); offer(logs); confirm.focus();
    } catch { say("Couldn't read these files. Choose them again."); } finally {
      choose.disabled = false; files.value = ''; // So the same file can be chosen again.
    }
  };
  cancel.onclick = () => { offer(null); say(''); choose.focus(); };
  confirm.onclick = async () => {
    if (!found) return;
    confirm.disabled = cancel.disabled = true;
    try { say(await add(found)); offer(null); choose.focus(); }
    catch { say("Couldn't save these readings. Try again."); } finally { confirm.disabled = cancel.disabled = false; }
  };
}

export function describe({ rings, counts, sleep }: AppLogs): string {
  const times = rings.flatMap((r) => [r.records[0]!.time, r.records.at(-1)!.time]);
  const date = (t: number) => new Date(t).toLocaleDateString([], { day: 'numeric', month: 'long', year: 'numeric' });
  const from = date(Math.min(...times)); const to = date(Math.max(...times));
  const parts = ([['skin temperature', counts.temperature], ['heart rate', counts.heartRate], ['steps', counts.steps]] as const).filter(([, n]) => n).map(([name, n]) => `${n.toLocaleString()} ${name}`);
  return `Found readings from ${from === to ? from : `${from} to ${to}`}: ${parts.join(', ')}.${sleep ? ` ${sleep} sleep ${sleep === 1 ? 'session is' : 'sessions are'} left out, because open-ring can't show sleep.` : ''}`;
}
