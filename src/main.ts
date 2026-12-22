import '@fontsource-variable/familjen-grotesk/wght.css';
import './style.css';
import { Account } from './account';
import { setUpAccountPanel } from './account-panel';
import { clock, drawCharts, drawDial, nextDay, startOfDay } from './charts';
import { connect, isSupported } from './core/bluetooth';
import type { Packet } from './core/session';
import { RingError } from './core/transport';
import { openRing, ringById, rings } from './rings';
import type { AppChange, HistoryRecord, Measurement, Ring } from './rings/types';
import { sampleDay } from './sample';
import { RecordStore, StoreBlocked, toCsv, toJson } from './store';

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
let stop: AbortController | null = null;
let connecting = false;
const packets: string[] = [];
let redraw = () => {};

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
const or = (v: number | null, unit: string) => (v === null ? 'No reading' : `${v} ${unit}`);

/** What the maker's app would have done to a reading. Shown beside it, never applied. */
const changes = (r: { model: string } & HistoryRecord): AppChange[] => ringById(r.model)?.officialApp?.changes(r) ?? [];

function render(): void {
  const days = [...new Set(saved.map((r) => startOfDay(r.time)))].sort((a, b) => a - b);
  if (day === null || !days.includes(day)) day = days.at(-1) ?? null;
  const today = day === null ? [] : saved.filter((r) => r.time >= day! && r.time < nextDay(day!));
  drawDial($<SVGSVGElement>('dial'), today, day);
  $('day').hidden = day === null;
  const when = (t: number) => (startOfDay(t) === startOfDay(Date.now()) ? clock(t) : `${clock(t)}, ${new Date(t).toLocaleDateString([], { day: 'numeric', month: 'short' })}`);
  const latest = today.findLast((r) => r.heartRate !== null);
  if (!stop) {
    $('big').textContent = latest ? String(latest.heartRate) : '–';
    $('big-label').textContent = latest ? `bpm at ${when(latest.time)}` : 'No readings yet';
  }
  $('dial-text').textContent = day === null ? 'No saved readings.' : `${today.filter((r) => r.worn && !r.charging).length} of ${today.length} readings on ${new Date(day).toLocaleDateString([], { day: 'numeric', month: 'long' })} were taken while the ring was worn.`;
  if (day === null) return;

  const index = days.indexOf(day);
  button('previous').disabled = index <= 0;
  button('next').disabled = index >= days.length - 1;
  button('previous').onclick = () => { day = days[index - 1]!; render(); };
  button('next').onclick = () => { day = days[index + 1]!; render(); };
  $('day-title').textContent = new Date(day).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' }) + (sample ? ' (sample data)' : '');
  redraw = () => drawCharts($('charts'), today, day!);
  redraw();

  const changed = today.filter((r) => changes(r).length).length;
  const apps = [...new Set(today.map((r) => ringById(r.model)?.officialApp).filter((a) => a !== undefined))].map((a) => `${a.name} ${a.version}`).join(' and ');
  $('changes').hidden = changed === 0;
  $('changes').textContent = `${changed} of ${today.length} readings would be changed by the official app before it stores them, going by the code of ${apps}. The table lists each one.`;
  const head = ['Time', 'Heart rate', 'HRV', 'Oxygen', 'Breathing', 'Skin temp', 'Steps', 'Battery', 'State', 'Change made by the official app'];
  const cell = (tag: string, text: string) => { const c = document.createElement(tag); c.textContent = text; if (tag === 'th') c.setAttribute('scope', 'col'); return c; };
  const row = (tag: string, cells: string[]) => { const tr = document.createElement('tr'); tr.append(...cells.map((c) => cell(tag, c))); return tr; };
  const thead = document.createElement('thead'); thead.append(row('th', head));
  const tbody = document.createElement('tbody');
  const t = (v: number | null, unit = '') => (v === null ? '' : `${v}${unit}`);
  tbody.append(...today.toReversed().map((r) => row('td', [
    clock(r.time), t(r.heartRate), t(r.hrv, ' ms'), t(r.spo2, '%'), t(r.respiration), t(r.temperature, ' °C'), t(r.steps), t(r.battery, '%'),
    r.charging ? 'Charging' : r.workout ? 'Workout' : r.worn ? 'Worn' : 'Not worn',
    changes(r).map((c) => `${{ spo2: 'oxygen', heartRate: 'heart rate', worn: 'state' }[c.field]} as ${c.becomes}`).join(', '),
  ])));
  $('table').replaceChildren(thead, tbody);
}

function connected(on: boolean): void {
  for (const id of ['disconnect', 'device']) $(id).hidden = !on;
  $('measure').hidden = !(on && ring?.measure);
  $('sync').hidden = !(on && ring?.history);
  for (const id of ['connect', 'sample', 'intro', 'any']) $(id).hidden = on;
  if (!on) $('live').hidden = true;
}
function onPacket(p: Packet): void {
  packets.push(`${new Date().toLocaleTimeString([], { hour12: false })} ${p.direction === 'sent' ? 'sent    ' : 'received'} ${p.hex}${p.valid ? '' : '  damaged'}`);
  if (packets.length > 500) packets.shift();
  if ($<HTMLDetailsElement>('log-wrap').open) $('log').textContent = packets.join('\n');
}
async function loadSaved(): Promise<void> {
  sample = false;
  saved = store ? await store.all() : [];
}

async function start(anyName = false): Promise<void> {
  if (ring || connecting) return;
  if (!isSupported()) { say("This browser can't use Bluetooth. Open the page in Chrome or Edge on a computer or Android phone."); return; }
  connecting = button('connect').disabled = button('any').disabled = true;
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
      button('connect').focus();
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
    model = definition.names.length ? definition.id : saved.find((r) => r.ring === ringId)?.model ?? definition.id;
    if (ring !== client) return;
    facts('device', [
      ['Ring', [link.name, info?.color?.toLowerCase(), info?.size ? `size ${info.size}` : ''].filter(Boolean).join(', ')],
      ...(battery ? [['Battery', `${battery.percent === null ? or(battery.millivolts, 'mV') : `${battery.percent}%`}${battery.charging ? ', charging' : ''}`] as [string, string]] : []),
      ...(temperature === undefined ? [] : [['Skin temperature', or(temperature, '°C')] as [string, string]]),
      ...(info?.firmware ? [['Firmware', info.firmware] as [string, string]] : []),
    ]);
    connected(true);
    say([
      definition.tested ? '' : 'Nobody has tested this ring with open-ring, so readings may be wrong. Compare them with the official app.',
      missing.length ? `The ring did not answer when asked for: ${missing.join(', ')}.` : '',
    ].filter(Boolean).join(' ')); render(); announce(`Connected to ${link.name}.`);
    button(client.history ? 'sync' : 'disconnect').focus();
  } catch (e) {
    if (ring === client) ring = null;
    void client?.close();
    connected(false); say(explain(e));
  } finally {
    connecting = button('connect').disabled = button('any').disabled = false;
  }
}

async function sync(): Promise<void> {
  const client = ring; if (!client?.history) return;
  const bar = $<HTMLProgressElement>('progress');
  button('sync').disabled = button('measure').disabled = true;
  bar.removeAttribute('value'); bar.hidden = false; say('Copying history from the ring…');
  try {
    const result = await client.history((n, of) => { bar.max = of; bar.value = n; });
    let added = 0;
    if (store) { added = await store.save(ringId, model, result.records); await loadSaved(); }
    else { saved = result.records.map((r) => ({ ...r, model })); added = result.records.length; }
    day = null; render();
    const newest = result.records.at(-1);
    say(result.expected === 0 ? 'The ring has no stored readings. The official app may clear them after it syncs, so wear the ring for a while and try again.'
      : !result.complete ? `Copied ${result.records.length} of ${result.expected} readings before the ring stopped sending. Copy again to get the rest.`
      : newest && newest.time > Date.now() + 120_000 ? `Copied ${added} new readings, but the ring's clock is ahead of this device, so times may be wrong.`
      : added === 0 ? 'Already up to date. Nothing new on the ring.' : `Copied ${added} new ${added === 1 ? 'reading' : 'readings'}. They are still on the ring too.`);
    const shown = $('message').textContent;
    void saveOnline().then((outcome) => { if (outcome && $('message').textContent === shown) say(`${shown} ${outcome}`); });
  } catch (e) { if (ring === client) say(explain(e)); } finally {
    bar.hidden = true; button('sync').disabled = button('measure').disabled = false;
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
    stop = null; button('measure').textContent = 'Measure now'; button('sync').disabled = false;
  }
  render();
  if (result) {
    $('big').textContent = result.heartRate === null ? '–' : String(result.heartRate);
    $('big-label').textContent = result.heartRate === null ? 'No heart rate found' : 'bpm just now';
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

button('connect').onclick = () => void start();
button('any').onclick = () => void start(true);
button('disconnect').onclick = () => { const c = ring; ring = null; stop?.abort(); void c?.close(); connected(false); say(''); announce('Disconnected.'); button('connect').focus(); };
button('sync').onclick = () => void sync();
button('measure').onclick = () => void measure();
button('sample').onclick = () => { sample = true; saved = sampleDay().map((r) => ({ ...r, model: 'sr09' })); day = null; say('This is invented sample data, not from a ring.'); render(); };
button('csv').onclick = () => save(fileName('csv'), 'text/csv', toCsv(saved));
button('json').onclick = () => save(fileName('json'), 'application/json', toJson(saved));
button('erase').onclick = async () => {
  if (!sample) {
    const online = await account?.current();
    if (!confirm(`Delete every reading saved in this browser${online ? ' and in your account' : ''}? This cannot be undone. Readings still on the ring${online ? ', or in other browsers you use,' : ''} are not affected.`)) return;
    try { await account?.eraseReadings(); } catch (e) { say(explain(e)); return; }
  }
  await loadSaved(); day = null; say(''); render();
};
$<HTMLDetailsElement>('log-wrap').ontoggle = () => { $('log').textContent = packets.join('\n'); };

let width = 0;
new ResizeObserver(([entry]) => {
  const w = Math.round(entry!.contentRect.width);
  if (w && w !== width) { width = w; redraw(); }
}).observe($('charts'));

/** Each ring with saved readings, for the account panel. */
function savedRings(): [string, string][] {
  if (sample) return [];
  return [...new Set(saved.map((r) => r.ring))].map((address) => {
    const records = saved.filter((r) => r.ring === address);
    const last = records.at(-1)!;
    return [`${ringById(last.model)?.label ?? last.model}, ending ${last.ring?.slice(-5)}`, `${records.length} readings, last on ${new Date(last.time).toLocaleDateString([], { day: 'numeric', month: 'long' })}`];
  });
}

try {
  store = await RecordStore.open(); await loadSaved();
  account = new Account(store);
  saveOnline = setUpAccountPanel(account, { rings: savedRings, reload: async () => { if (sample) return; await loadSaved(); render(); } });
} catch (e) {
  $('account').hidden = true;
  say(e instanceof StoreBlocked ? 'open-ring is open in another tab. Close that tab, then reload this page to see your saved readings.' : "This browser won't let the page save readings, so they will disappear when you close it.");
}
render();
void saveOnline().then((outcome) => { if (outcome.startsWith('Not saved')) say(outcome); });
