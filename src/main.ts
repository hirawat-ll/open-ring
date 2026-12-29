import '@fontsource-variable/familjen-grotesk/wght.css';
import '@fontsource-variable/imbue/standard.css';
import './base.css';
import './style.css';
import { Account } from './account';
import { APP_MODEL, isImported, tidyImports, type AppLogs } from './app-log';
import { setUpAccountPanel } from './account-panel';
import { cleanUp } from './clean-up';
import { clock, drawCharts, drawDial, nearest, nextDay, spacing, startOfDay, type Cursor } from './charts';
import { connect, isSupported } from './core/bluetooth';
import type { Packet } from './core/session';
import { RingError } from './core/transport';
import { setUpImportPanel } from './import-panel';
import { openRing, ringById, rings } from './rings';
import type { AppChange, HistoryRecord, Measurement, Ring } from './rings/types';
import { sampleDays } from './sample';
import { distanceOf, loadPreferences, preferences, temperatureIn, temperatureUnit } from './preferences';
import { setUpPreferencesPanel } from './preferences-panel';
import { RecordStore, StoreBlocked, toCsv, toJson } from './store';
import { daysBetween, drawTrends, summarise } from './trends';

const $ = <T extends Element = HTMLElement>(id: string): T => document.getElementById(id) as unknown as T;
const button = (id: string) => $<HTMLButtonElement>(id);

let store: RecordStore | null = null;
let account: Account | null = null;
/** Saves to the account, if there is one, and says how it went. */
let saveOnline = async (): Promise<string> => '';
let ring: Ring | null = null;
let ringId = '';
let model = '';
let saved: (HistoryRecord & { model: string; ring?: string })[] = [];
let sample = false;
let day: number | null = null;
let view: 'day' | 'trends' = 'day';
/** How many days the trends show, once someone has chosen. */
let range: number | null = null;
let stop: AbortController | null = null;
let connecting = false;
/** The ring whose last copy is still being saved online and then cleared. Copying again has to wait. */
let cleaning: Ring | null = null;
const allowSync = () => { button('sync').disabled = ring !== null && ring === cleaning; };
const packets: string[] = [];
let redraw = () => {};
/** Writes the connected ring's details again, in the units chosen now. */
let showDevice = () => {};
/** What the middle of the dial says while nobody is pointing at a time. */
let centre: [string, string] = ['–', 'No readings yet'];

function say(text: string): void {
  $('message').textContent = text;
}
/** For screen readers, when the change is only visible in the dial. */
function announce(text: string): void {
  $('announce').textContent = text;
}
function explain(e: unknown): string {
  if (e instanceof RingError) return e.message;
  if (e instanceof DOMException && e.name === 'NotFoundError') return "No ring was chosen. If yours wasn't in the list, close the ring's official app or turn off Bluetooth on your phone, and keep the ring close. If no list appeared, open this page in Chrome or Edge.";
  if (e instanceof DOMException && e.name === 'NetworkError') return "Couldn't connect. Close the ring's official app or turn off Bluetooth on your phone, keep the ring close, then try again.";
  if (e instanceof DOMException && e.name === 'SecurityError') return 'The browser blocked Bluetooth on this page. Open it over HTTPS or localhost.';
  return e instanceof Error ? e.message : String(e);
}
function facts(id: string, rows: [string, string][]): void {
  $(id).replaceChildren(...rows.flatMap(([k, v]) => {
    const dt = document.createElement('dt'); dt.textContent = k;
    const dd = document.createElement('dd'); dd.textContent = v;
    return [dt, dd];
  }));
  $(id).hidden = rows.length === 0;
}
const degrees = (celsius: number | null) => (celsius === null ? null : temperatureIn(celsius));
const or = (v: number | null, unit: string) => (v === null ? 'No reading' : `${v} ${unit}`);

/** What the maker's app would have done to a reading. Shown beside it, never applied. */
const changes = (r: { model: string } & HistoryRecord): AppChange[] => ringById(r.model)?.officialApp?.changes(r) ?? [];

function show([value, label]: [string, string]): void {
  $('big').textContent = value; $('big-label').textContent = label;
}

const RANGES: [string, number][] = [['2 weeks', 14], ['30 days', 30], ['90 days', 90], ['All', Infinity]];
/** The trends, ending at the newest saved day. */
function renderTrends(days: number[]): void {
  const total = daysBetween(days[0]!, days.at(-1)!) + 1;
  // Until someone chooses, use the shortest range that holds everything, up to 90 days.
  const chosen = range ?? RANGES.find(([, n]) => n >= Math.min(total, 90))![1];
  $('ranges').replaceChildren(...RANGES.map(([name, n]) => {
    const b = document.createElement('button'); b.textContent = name; b.setAttribute('aria-pressed', String(n === chosen));
    b.onclick = () => { range = n; render(); $('ranges').querySelector<HTMLElement>('[aria-pressed=true]')?.focus(); };
    return b;
  }));
  const count = chosen === Infinity ? Math.max(total, 14) : chosen;
  const summaries = summarise(saved);
  redraw = () => {
    const root = $('trends'); root.classList.toggle('wide', root.clientWidth >= 720);
    drawTrends(root, summaries, nextDay(days.at(-1)!, 1 - count), count, (d) => { day = d; view = 'day'; render(); $('views').scrollIntoView({ block: 'nearest' }); button('view-day').focus(); });
  };
  redraw();
}

function render(): void {
  $('sample-bar').hidden = !sample;
  const days = [...new Set(saved.map((r) => startOfDay(r.time)))].sort((a, b) => a - b);
  if (day === null || !days.includes(day)) day = days.at(-1) ?? null;
  const today = day === null ? [] : saved.filter((r) => r.time >= day! && r.time < nextDay(day!));
  let moveCharts: Cursor = () => {};
  const span = spacing(today);
  // Pointing at a time in the dial or in any chart shows it in all of them.
  const point: Cursor = (t) => {
    moveDial(t); moveCharts(t);
    if (stop) return;
    const r = t === null ? null : nearest(today, t, span);
    show(t === null ? centre : r?.heartRate == null ? ['–', r?.charging ? `charging at ${clock(r.time)}` : `no reading at ${clock(r?.time ?? t)}`] : [String(r.heartRate), `bpm at ${clock(r.time)}`]);
  };
  const moveDial = drawDial($<SVGSVGElement>('dial'), today, day, point);
  $('day').hidden = $('day-head').hidden = day === null;
  layout();
  const when = (t: number) => (startOfDay(t) === startOfDay(Date.now()) ? clock(t) : `${clock(t)}, ${new Date(t).toLocaleDateString([], { day: 'numeric', month: 'short' })}`);
  const latest = today.findLast((r) => r.heartRate !== null);
  centre = latest ? [String(latest.heartRate), `bpm at ${when(latest.time)}`] : ['–', 'No readings yet'];
  if (!stop) show(centre);
  const fromRing = today.filter((r) => !isImported(r)); const worn = fromRing.filter((r) => r.worn && !r.charging).length; const saysWorn = fromRing.some((r) => r.worn !== null); const fromApp = today.length - fromRing.length;
  const logged = fromApp ? `${fromApp} ${fromApp === 1 ? 'reading' : 'readings'} from the aaboRing app's logs, which don't say when the ring was worn.` : '';
  $('dial-text').textContent = day === null ? 'No saved readings.' : [saysWorn ? `${worn} of ${fromRing.length} readings on ${new Date(day).toLocaleDateString([], { day: 'numeric', month: 'long' })} were taken while the ring was worn.` : fromRing.length ? `${fromRing.length} records from the ring, which doesn't say when it was worn.` : '', logged].filter(Boolean).join(' ');
  if (day === null) { view = 'day'; showView(false); redraw = () => {}; return; }
  if (days.length < 2) view = 'day';
  showView(days.length > 1);

  const index = days.indexOf(day);
  button('previous').disabled = index <= 0;
  button('next').disabled = index >= days.length - 1;
  button('previous').onclick = () => { day = days[index - 1]!; render(); };
  button('next').onclick = () => { day = days[index + 1]!; render(); };
  $('day-title').textContent = new Date(day).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });
  const [summary] = summarise(today);
  $('day-about').textContent = [summary?.worn == null ? '' : `Worn for ${(summary.worn / 3_600_000).toFixed(1)} hours.`, 'Point at the dial or a chart to read any moment.'].filter(Boolean).join(' ');
  $('legend-worn').hidden = worn === 0; $('legend-charging').hidden = !today.some((r) => r.charging);
  $('table-title').textContent = `All ${today.length.toLocaleString()} ${today.length === 1 ? 'reading' : 'readings'} this day`;
  $('records').textContent = [fromRing.length ? saysWorn ? `${fromRing.length} records from the ring, ${worn} of them while worn.` : `${fromRing.length} records from the ring, which doesn't say when it was worn.` : '', logged].filter(Boolean).join(' ');
  $('from-app').hidden = !today.some((r) => isImported(r) && r.heartRate !== null);
  // The newest reading of each measure that day.
  const vital = (name: string, tint: string, unit: string, value: (r: HistoryRecord) => number | null) => {
    const r = today.findLast((one) => value(one) !== null); if (!r) return [];
    const div = document.createElement('div'); div.className = tint;
    const dt = document.createElement('dt'); dt.textContent = name;
    const dd = document.createElement('dd'); dd.textContent = `${value(r)!.toLocaleString()}${unit}`; dd.title = `At ${clock(r.time)}`;
    div.append(dt, dd); return [div];
  };
  $('vitals').replaceChildren(
    ...vital('Variability', 'heart', ' ms', (r) => r.hrv), ...vital('Oxygen', 'breath', '%', (r) => r.spo2), ...vital('Breathing', 'breath', '/min', (r) => r.respiration),
    ...vital('Skin', 'body', ` ${temperatureUnit()}`, (r) => degrees(r.temperature)));
  // Uses the steps counted that day, as in the trends. The ring's own total can start before midnight.
  const counted = summary?.steps ?? null; const { goal } = preferences(); const far = counted === null ? null : distanceOf(counted);
  $('walk').hidden = counted === null && goal === null;
  $('walk-count').textContent = counted === null ? 'None counted' : counted.toLocaleString();
  $('walk-more').textContent = counted === null ? '' : [goal === null ? null : `of ${goal.toLocaleString()}`, far].filter((s) => s !== null).join(', ');
  const bar = $<HTMLProgressElement>('walk-bar'); bar.hidden = goal === null || counted === null; bar.max = goal ?? 1; bar.value = Math.min(counted ?? 0, bar.max);
  $('day-steps').hidden = days.length < 2;
  const note = (r: HistoryRecord, field: AppChange['field']) => {
    const owner = r as HistoryRecord & { model: string }; const change = changes(owner).find((c) => c.field === field);
    return change ? `${clock(r.time)}. ${ringById(owner.model)!.officialApp!.name} would store ${change.becomes}` : null;
  };
  redraw = () => {
    const root = $('charts'); root.classList.toggle('wide', root.clientWidth >= 720);
    moveCharts = drawCharts(root, today, day!, { onCursor: point, note });
  };
  if (view === 'trends') renderTrends(days); else redraw();

  const changed = today.filter((r) => changes(r).length).length;
  $('circled').hidden = !today.some((r) => changes(r).some((c) => c.field !== 'worn'));
  const apps = [...new Set(today.map((r) => ringById(r.model)?.officialApp).filter((a) => a !== undefined))].map((a) => `${a.name} ${a.version}`).join(' and ');
  $('changes').hidden = changed === 0;
  $('changes').textContent = `${changed} of ${today.length} readings would be changed by the official app before it stores them, going by the code of ${apps}. Heart rate and oxygen ones are circled, and the table lists them all.`;
  const head = ['Time', 'Heart rate', 'HRV', 'Oxygen', 'Breathing', 'Skin temp', 'Steps', 'Battery', 'State', 'Change made by the official app'];
  const cell = (tag: string, text: string) => { const c = document.createElement(tag); c.textContent = text; if (tag === 'th') c.setAttribute('scope', 'col'); return c; };
  const row = (tag: string, cells: string[]) => { const tr = document.createElement('tr'); tr.append(...cells.map((c) => cell(tag, c))); return tr; };
  const thead = document.createElement('thead'); thead.append(row('th', head));
  const tbody = document.createElement('tbody');
  const t = (v: number | null, unit = '') => (v === null ? '' : `${v}${unit}`);
  tbody.append(...today.toReversed().map((r) => row('td', [
    clock(r.time), t(r.heartRate), t(r.hrv, ' ms'), t(r.spo2, '%'), t(r.respiration), t(degrees(r.temperature), ` ${temperatureUnit()}`), t(r.steps), t(r.battery, '%'),
    r.charging ? 'Charging' : r.workout ? 'Workout' : r.worn === null ? isImported(r) ? 'Not known, from the app' : 'Not known' : r.worn ? 'Worn' : 'Not worn',
    changes(r).map((c) => `${{ spo2: 'oxygen', heartRate: 'heart rate', worn: 'state' }[c.field]} as ${c.becomes}`).join(', '),
  ])));
  $('table').replaceChildren(thead, tbody);
}

function showView(choice: boolean): void {
  $('views').hidden = !choice; $('ranges').hidden = view !== 'trends';
  for (const v of ['day', 'trends']) { $(`${v}-view`).hidden = v !== view; $(`view-${v}`).setAttribute('aria-pressed', String(v === view)); }
}
/** The first steps show until there is a ring or a reading. They have their own Connect button, so the one at the top waits. */
function layout(): void {
  const first = day === null && ring === null;
  $('intro').hidden = !first; $('connect').hidden = first || ring !== null;
}
const focusConnect = () => (button('connect').hidden ? button('connect-first') : button('connect')).focus();
const allowConnect = (yes: boolean) => { for (const id of ['connect', 'connect-first', 'any']) button(id).disabled = !yes; };
function connected(on: boolean): void {
  $('ring').hidden = !on;
  $('measure').hidden = !(on && ring?.measure);
  $('sync').hidden = !(on && ring?.history);
  $('any').hidden = on;
  layout();
  if (!on) $('live').hidden = true;
}
function onPacket(p: Packet): void {
  packets.push(`${new Date().toLocaleTimeString([], { hour12: false })} ${p.direction === 'sent' ? 'sent    ' : 'received'} ${p.hex}${p.valid ? '' : '  damaged'}`);
  if (packets.length > 500) packets.shift();
  if ($<HTMLDetailsElement>('log-wrap').open) $('log').textContent = packets.join('\n');
}
async function loadSaved(): Promise<void> {
  sample = false;
  saved = store ? tidyImports(await store.all()) : [];
}

async function start(anyName = false): Promise<void> {
  if (ring || connecting) return;
  if (!isSupported()) { say("This browser can't use Bluetooth. Open the page in Chrome or Edge on a computer or Android phone."); return; }
  connecting = true; allowConnect(false);
  let client: Ring | null = null;
  try {
    const link = await connect(rings, anyName);
    say('Connecting…');
    const mine = client = openRing(link.definition, link.transport);
    client.onPacket = onPacket;
    ring = client;
    link.transport.onClose(() => {
      if (ring !== mine) return;
      ring = null; stop?.abort(); connected(false); say('The ring disconnected. Connect again when it is close.');
      focusConnect();
    });
    $('log-wrap').hidden = false;
    const { definition } = link;
    // One missing reply shouldn't cost the connection, least of all for a ring someone is trying out.
    const missing: string[] = [];
    const attempt = async <T>(what: string, job: Promise<T> | undefined): Promise<T | undefined> => {
      try { return await job; } catch (e) {
        if (ring !== mine || !(e instanceof RingError)) throw e;
        missing.push(what); return undefined;
      }
    };
    // A tested ring must say who it is, or its readings would be saved under a second identity.
    const info = definition.tested ? await client.deviceInfo?.() : await attempt('device info', client.deviceInfo?.());
    const battery = await attempt('battery', client.battery?.());
    const temperature = await attempt('temperature', client.temperature?.());
    if (sample) { await loadSaved(); day = null; }
    ringId = info?.address ?? link.id;
    // The nameless fallback must not relabel readings already saved from a known model.
    model = definition.names.length ? definition.id : saved.find((r) => r.ring === ringId && !isImported(r))?.model ?? definition.id;
    if (ring !== client) return;
    $('ring-name').textContent = link.name;
    $('ring-battery').textContent = battery ? `Battery ${battery.percent === null ? or(battery.millivolts, 'mV') : `${battery.percent}%`}${battery.charging ? ', charging' : ''}` : '';
    const about = [info?.color?.toLowerCase(), info?.size ? `size ${info.size}` : ''].filter(Boolean).join(', ');
    showDevice = () => { facts('device', [
      ...(about ? [['Ring', about] as [string, string]] : []),
      ...(temperature === undefined ? [] : [['Skin temperature', or(degrees(temperature), temperatureUnit())] as [string, string]]),
      ...(info?.firmware ? [['Firmware', info.firmware] as [string, string]] : []),
    ]); $('device-wrap').hidden = $('device').hidden; };
    showDevice(); connected(true);
    const notice = [
      definition.tested ? '' : 'Nobody has tested this ring with open-ring, so readings may be wrong. Compare them with the official app.',
      missing.length ? `The ring did not answer when asked for: ${missing.join(', ')}.` : '',
    ].filter(Boolean).join(' ');
    say(notice); render(); announce(`Connected to ${link.name}.`);
    button('disconnect').focus();
    void sync(notice);
  } catch (e) {
    if (ring === client) ring = null;
    void client?.close();
    connected(false); say(explain(e));
  } finally {
    connecting = false; allowConnect(true);
  }
}

/** Copies the ring's history. Runs by itself after connecting, so `notice` keeps what connecting had to say on screen. */
async function sync(notice = ''): Promise<void> {
  const client = ring; if (!client?.history) return;
  const from = ringId; const as = model;
  const tell = (text: string) => say([notice, text].filter(Boolean).join(' '));
  const bar = $<HTMLProgressElement>('progress');
  button('sync').disabled = button('measure').disabled = true;
  bar.removeAttribute('value'); bar.hidden = false; tell('Copying history from the ring…');
  try {
    const result = await client.history((n, of) => { bar.max = of; bar.value = n; });
    let added = 0;
    if (store) { added = await store.save(from, as, result.records); await loadSaved(); }
    else { saved = result.records.map((r) => ({ ...r, model: as })); added = result.records.length; }
    day = null; render();
    const newest = result.records.at(-1);
    tell(result.expected === 0 ? saved.some((r) => r.ring === from && !isImported(r)) ? 'Nothing new on the ring.' : 'The ring has no stored readings. The official app may clear them after it syncs, so wear the ring for a while and try again.'
      : !result.complete ? `Copied ${result.records.length} of ${result.expected} readings before the ring stopped sending. Copy again to get the rest.`
      : newest && newest.time > Date.now() + 120_000 ? `Copied ${added} new readings, but the ring's clock is ahead of this device, so times may be wrong.`
      : added === 0 ? 'Already up to date. Nothing new on the ring.' : `Copied ${added} new ${added === 1 ? 'reading' : 'readings'}.`);
    if (result.clockWrong) say(`${$('message').textContent} The ring's clock shows another date, so the times are wrong and its latest hours were left out. Readings are filed under the ring's own dates. Syncing once with the ring's official app should set the clock.`);
    const shown = $('message').textContent;
    cleaning = client;
    void saveOnline().then(async (outcome) => {
      const saying = [shown, outcome].filter(Boolean).join(' ');
      if ($('message').textContent === shown) say(saying);
      const { text, erased } = await cleanUp(client, account, from, result);
      // An erase is worth saying even after disconnecting, or if something else is on screen by now.
      if (text && (ring === client || (erased && !ring))) say($('message').textContent === saying ? `${saying} ${text}` : text);
    }).finally(() => { if (cleaning === client) cleaning = null; if (!stop) allowSync(); });
  } catch (e) { if (ring === client) tell(explain(e)); } finally {
    bar.hidden = true; button('measure').disabled = false; allowSync();
  }
}

async function measure(): Promise<void> {
  if (stop) { stop.abort(); return; }
  const client = ring; if (!client?.measure) return;
  const control = new AbortController(); stop = control;
  button('measure').textContent = 'Stop'; button('sync').disabled = true;
  $('big').textContent = '…'; $('big-label').textContent = 'Keep your hand still'; $('live').hidden = true; say(''); announce('Measuring. Keep your hand still.');
  let result: Measurement | null = null;
  try {
    result = await client.measure(() => {}, control.signal);
    if (!result && !control.signal.aborted) say("Couldn't get a steady reading. Check the ring fits snugly with the sensors on your palm side, then try again.");
  } catch (e) { if (ring === client) say(explain(e)); } finally {
    stop = null; button('measure').textContent = 'Measure now'; allowSync();
  }
  render();
  if (result) {
    centre = result.heartRate === null ? ['–', 'No heart rate found'] : [String(result.heartRate), 'bpm just now'];
    show(centre);
    facts('live', [['Blood oxygen', or(result.spo2, '%')], ['Heart rate variability', or(result.hrv, 'ms')]]);
    announce(`Heart rate ${or(result.heartRate, 'bpm')}. Blood oxygen ${or(result.spo2, '%')}. Heart rate variability ${or(result.hrv, 'ms')}.`);
  }
}

function save(name: string, type: string, text: string): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const fileName = (extension: string) => `open-ring${sample ? '-sample' : ''}-${new Date().toISOString().slice(0, 10)}.${extension}`;

button('connect').onclick = button('connect-first').onclick = () => void start();
button('any').onclick = () => void start(true);
button('disconnect').onclick = () => { const c = ring; ring = null; stop?.abort(); void c?.close(); connected(false); say(''); announce('Disconnected.'); focusConnect(); };
button('sync').onclick = () => void sync();
button('measure').onclick = () => void measure();
/** Whole made-up days, so there is something to see at any hour. */
function openSample(): void {
  sample = true; saved = sampleDays(45, startOfDay(Date.now()) - 60_000).map((r) => ({ ...r, model: 'sr09' })); day = null;
  say(''); render();
}
button('sample').onclick = () => { openSample(); button('sample-close').focus(); };
button('sample-close').onclick = async () => { await loadSaved(); day = null; say(''); render(); if (!ring) focusConnect(); };
const dataPanel = $<HTMLDialogElement>('data-panel');
function describeData(): void {
  const days = new Set(saved.map((r) => startOfDay(r.time))).size;
  $('data-about').textContent = saved.length === 0 ? 'Nothing saved yet.' : `${sample ? 'Sample data' : store ? 'Everything saved in this browser' : 'Everything copied from the ring just now'}: ${saved.length.toLocaleString()} ${saved.length === 1 ? 'reading' : 'readings'} from ${days} ${days === 1 ? 'day' : 'days'}.`;
  $('download').hidden = saved.length === 0; $('erase-wrap').hidden = sample || saved.length === 0;
}
button('data').onclick = () => { describeData(); dataPanel.showModal(); };
button('data-close').onclick = () => dataPanel.close();
button('csv').onclick = () => { save(fileName('csv'), 'text/csv', toCsv(saved)); dataPanel.close(); };
button('json').onclick = () => { save(fileName('json'), 'application/json', toJson(saved)); dataPanel.close(); };
button('erase').onclick = async () => {
  if (!sample) {
    const online = await account?.current();
    if (!confirm(`Delete every reading saved in this browser${online ? ' and in your account' : ''}? This cannot be undone. Readings still on the ring${online ? ', or in other browsers you use,' : ''} are not affected.`)) return;
    dataPanel.close();
    try { await account?.eraseReadings(); } catch (e) { say(explain(e)); return; }
  }
  await loadSaved(); day = null; say(''); render();
};
$<HTMLDetailsElement>('log-wrap').ontoggle = () => { $('log').textContent = packets.join('\n'); };

/** Saves readings from the official app's logs under their own model, so they are never taken for the ring's. */
async function addImported({ rings: found }: AppLogs): Promise<string> {
  const newest = Math.max(...found.map((f) => f.records.at(-1)!.time)); const total = found.reduce((n, f) => n + f.records.length, 0);
  let added = total;
  if (store) { added = 0; for (const f of found) added += await store.save(f.ring, APP_MODEL, f.records); await loadSaved(); }
  else {
    const kept = sample ? [] : saved; sample = false;
    saved = tidyImports([...kept, ...found.flatMap((f) => f.records.map((r) => ({ ...r, ring: f.ring, model: APP_MODEL })))].sort((a, b) => a.time - b.time));
  }
  day = startOfDay(newest); render(); describeData();
  const text = added === 0 ? 'These readings were already here.' : `Added ${added.toLocaleString()} ${added === 1 ? 'reading' : 'readings'}.${added < total ? ' The rest were already here.' : ''}`;
  return [text, await saveOnline()].filter(Boolean).join(' ');
}
setUpImportPanel(addImported);

for (const v of ['day', 'trends'] as const) button(`view-${v}`).onclick = () => {
  // The Stop button goes out of sight with the dial, so the sensor must not stay on.
  if (v === 'trends') stop?.abort();
  view = v; render();
};

let width = 0;
const resized = new ResizeObserver(([entry]) => {
  const w = Math.round(entry!.contentRect.width);
  if (w && w !== width) { width = w; redraw(); }
});
resized.observe($('charts')); resized.observe($('trends'));

/** Each ring with saved readings, for the account panel. */
function savedRings(): [string, string][] {
  if (sample) return [];
  return [...new Set(saved.map((r) => r.ring))].map((address) => {
    const records = saved.filter((r) => r.ring === address);
    const last = records.at(-1)!; const id = records.findLast((r) => !isImported(r))?.model;
    const name = id === undefined ? 'From the aaboRing app' : ringById(id)?.label ?? id;
    return [address === APP_MODEL ? name : `${name}, ending ${address?.slice(-5)}`, `${records.length} readings, last on ${new Date(last.time).toLocaleDateString([], { day: 'numeric', month: 'long' })}`];
  });
}

loadPreferences();
const showPreferences = () => { if (ring) showDevice(); render(); };
const refillPreferences = setUpPreferencesPanel(showPreferences, async () => {
  if (!account) return '';
  const before = preferences();
  try { return await account.syncPreferences() ? 'Saved to your account.' : ''; }
  catch (e) { return `Not saved to your account yet. ${explain(e)}`; }
  finally { if (preferences() !== before) { showPreferences(); refillPreferences(); } }
});
try {
  store = await RecordStore.open(); await loadSaved();
  account = new Account(store);
  saveOnline = setUpAccountPanel(account, { rings: savedRings, reload: async () => { if (sample) return; await loadSaved(); render(); }, preferencesChanged: () => { showPreferences(); refillPreferences(); } });
} catch (e) {
  $('account').hidden = true;
  say(e instanceof StoreBlocked ? 'open-ring is open in another tab. Close that tab, then reload this page to see your saved readings.' : "This browser won't let the page save readings, so they will disappear when you close it.");
}
if (location.hash === '#demo') openSample(); else render();
void saveOnline().then((outcome) => { if (outcome.startsWith('Not saved')) say(outcome); });
