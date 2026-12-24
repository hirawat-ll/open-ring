import { el, hourlySteps, html, nextDay, plotWidth, scale, startOfDay, stretches, type Cursor, type Tint } from './charts';
import { distanceOf, preferences, temperatureIn, temperatureUnit } from './preferences';
import type { HistoryRecord } from './rings/types';

/** Days with less wear than this are drawn hollow, because they say less about the whole day. */
const FULL_DAY = 12 * 3_600_000;

export interface DaySummary {
  day: number;
  /** Milliseconds the ring was worn. Null if no record that day says. */
  worn: number | null;
  partial: boolean;
  /** A tenth of the day's readings were at or below this one. Steadier than the single lowest. */
  lowHeartRate: number | null;
  /** The middle reading of the day. */
  hrv: number | null;
  /** The middle reading of the day. */
  temperature: number | null;
  steps: number | null;
}

/** Picks a reading by its place in order. It is always one the ring sent, never an average of two. */
function pick(values: (number | null)[], place: number): number | null {
  const sorted = values.filter((v) => v !== null).sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) * place)] ?? null;
}

/** One summary for each day that has records, oldest first. Records must be in time order. */
export function summarise(records: (HistoryRecord & { ring?: string; model?: string })[]): DaySummary[] {
  const days = new Map<number, typeof records>();
  for (const r of records) {
    const day = startOfDay(r.time); const list = days.get(day);
    if (list) list.push(r); else days.set(day, [r]);
  }
  return [...days].map(([day, list]) => {
    const on = list.filter((r) => r.worn !== false && !r.charging);
    const worn = list.every((r) => r.worn === null) ? null : stretches(list, nextDay(day)).reduce((sum, s) => sum + (s.kind === 'worn' ? s.to - s.from : 0), 0);
    const hours = hourlySteps(list, day);
    return {
      day, worn, partial: worn === null || worn < FULL_DAY,
      lowHeartRate: pick(on.map((r) => r.heartRate), 0.1),
      hrv: pick(on.map((r) => r.hrv), 0.5),
      temperature: pick(on.map((r) => r.temperature), 0.5),
      steps: hours.length ? hours.reduce((sum, h) => sum + h.steps, 0) : null,
    };
  });
}

/** Whole days from one midnight to another, whatever the clocks did in between. */
export const daysBetween = (from: number, to: number): number => Math.round((to - from) / 86_400_000);

interface Trend { title: string; about: string; unit: string; value: (d: DaySummary) => number | null; digits?: number; minSpan: number; bars?: boolean; tint: Tint }
/** Built for each drawing, because the temperature unit can change. */
const allTrends = (): Trend[] => [
  { title: 'Low heart rate', about: 'a tenth of readings were this or lower', unit: ' bpm', value: (d) => d.lowHeartRate, minSpan: 15, tint: 'heart' },
  { title: 'Heart rate variability', about: 'middle reading of each day', unit: ' ms', value: (d) => d.hrv, minSpan: 30, tint: 'heart' },
  { title: 'Skin temperature', about: 'middle reading of each day', unit: ` ${temperatureUnit()}`, value: (d) => (d.temperature === null ? null : temperatureIn(d.temperature)), digits: 1, minSpan: temperatureUnit() === '°F' ? 5 : 3, tint: 'body' },
  { title: 'Steps', about: 'counted each day', unit: '', value: (d) => d.steps, minSpan: 0, bars: true, tint: 'body' },
];

/** One row per measure, one mark per day, over `count` days from `from`. Choosing a day opens it. */
export function drawTrends(root: HTMLElement, all: DaySummary[], from: number, count: number, onOpen: (day: number) => void): void {
  const wide = root.clientWidth >= 720;
  const W = plotWidth(root, wide); const H = wide ? 124 : 112; const LEFT = 46; const RIGHT = 10; const TOP = 18; const BOTTOM = 16;
  const pitch = (W - LEFT - RIGHT) / count;
  const x = (i: number) => LEFT + (i + 0.5) * pitch;
  const days = new Map<number, DaySummary>();
  for (const d of all) { const i = daysBetween(from, d.day); if (i >= 0 && i < count) days.set(i, d); }
  const date = (i: number, long = false) => new Date(nextDay(from, i)).toLocaleDateString([], { day: 'numeric', month: 'short', ...(long ? { weekday: 'short' } : {}) });
  const cursors: Cursor[] = []; const trends = allTrends();
  let at: number | null = null;
  const point: Cursor = (i) => { at = i; for (const c of cursors) c(i); };
  root.replaceChildren();

  const row = (title: string, height: number, label: string, tint = '') => {
    const section = html('section', `chart ${tint}`); const header = html('header'); const big = html('strong'); const small = html('span');
    header.append(html('h3', '', title), big, small);
    const svg = el('svg', { class: 'plot', viewBox: `0 0 ${W} ${height}`, width: W, height, ...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': 'true' }) }) as SVGSVGElement;
    section.append(header, svg); root.append(section);
    const under = (e: MouseEvent) => {
      const m = svg.getScreenCTM(); if (!m) return null;
      const i = Math.floor((new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse()).x - LEFT) / pitch);
      return Math.min(Math.max(i, 0), count - 1);
    };
    // A finger can't hover, so the first tap reads a day and the second opens it.
    let ready = true;
    svg.onpointerdown = (e) => { const i = under(e); ready = e.pointerType !== 'touch' || i === at; point(i); };
    svg.onpointermove = (e) => point(under(e));
    svg.onpointerleave = (e) => { if (e.pointerType !== 'touch') point(null); };
    svg.onclick = (e) => { const d = days.get(under(e) ?? -1); if (d && ready) onOpen(d.day); };
    return { section, svg, say: (value: string, detail: string) => { big.textContent = value; small.textContent = detail; } };
  };

  const time = row('Date', 24, ''); const slider = time.section; slider.classList.add('clock'); slider.tabIndex = 0;
  const every = Math.ceil(count / (wide ? 7 : 4));
  for (let i = count - 1; i >= 0; i -= every) {
    const edge = x(i) > W - RIGHT - 22 ? 'end' : x(i) < LEFT + 22 ? 'start' : 'middle';
    time.svg.append(el('text', { x: edge === 'end' ? W - RIGHT : edge === 'start' ? LEFT : x(i), y: 14, 'text-anchor': edge }, date(i)));
  }
  for (const [k, v] of Object.entries({ role: 'slider', 'aria-label': 'Day. Press Enter to open it', 'aria-valuemin': 0, 'aria-valuemax': count - 1 })) slider.setAttribute(k, String(v));
  slider.onkeydown = (e) => {
    const now = at ?? count;
    if (e.key === 'Enter') { const d = days.get(now); if (d) onOpen(d.day); return; }
    const to = { ArrowRight: now + 1, ArrowUp: now + 1, ArrowLeft: now - 1, ArrowDown: now - 1, PageUp: now + 7, PageDown: now - 7, Home: 0, End: count - 1 }[e.key];
    if (to === undefined && e.key !== 'Escape') return;
    e.preventDefault(); point(to === undefined ? null : Math.min(Math.max(to, 0), count - 1));
  };
  slider.onblur = () => point(null);
  const text = (t: Trend, v: number) => `${v.toLocaleString([], { minimumFractionDigits: t.digits ?? 0, maximumFractionDigits: t.digits ?? 0 })}${t.unit}`;
  cursors.push((i) => {
    const d = i === null ? undefined : days.get(i);
    const state = !d ? 'No records' : d.worn === null ? 'Wear not known' : `Worn ${(d.worn / 3_600_000).toFixed(1)} hours`;
    time.say(i === null ? `${count} days` : date(i, true), i === null ? `${days.size} with records` : state);
    slider.setAttribute('aria-valuenow', String(i ?? count - 1));
    slider.setAttribute('aria-valuetext', i === null ? 'All days' : [date(i, true), state, ...trends.flatMap((t) => { const v = d ? t.value(d) : null; return v === null ? [] : [`${t.title} ${text(t, v)}`]; })].join(', '));
  });

  for (const t of trends) {
    const points = [...days].sort(([a], [b]) => a - b).flatMap(([i, d]) => { const v = t.value(d); return v === null ? [] : [{ i, v, partial: d.partial }]; });
    if (!points.length) continue;
    const low = Math.min(...points.map((p) => p.v)); const high = Math.max(...points.map((p) => p.v));
    const range = low === high ? text(t, low) : `${text({ ...t, unit: '' }, low)} to ${text(t, high)}`;
    // Steps are the only bars, and the only measure with a goal.
    const goal = t.bars ? preferences().goal : null;
    const about = goal === null ? t.about : `goal met on ${points.filter((p) => p.v >= goal).length} of ${points.length} days`;
    const { svg, say } = row(t.title, H, `${t.title}, ${about}: ${range}`, t.tint);
    const ticks = t.bars ? scale(0, Math.max(high, goal ?? 0, 100), 0) : scale(low, high, t.minSpan);
    const y = (v: number) => TOP + (1 - (v - ticks[0]!) / (ticks.at(-1)! - ticks[0]!)) * (H - TOP - BOTTOM);
    for (const v of ticks) svg.append(el('line', { class: 'grid', x1: LEFT, x2: W - RIGHT, y1: y(v), y2: y(v) }), el('text', { x: LEFT - 8, y: y(v), 'text-anchor': 'end', 'dominant-baseline': 'central' }, v.toLocaleString([], { maximumFractionDigits: t.digits ?? 0 })));
    if (t.bars) {
      const w = Math.max(Math.min(pitch * 0.7, 24), 1);
      for (const p of points) if (p.v) svg.append(el('rect', { class: p.partial ? 'bar partial' : 'bar', x: x(p.i) - w / 2, y: y(p.v), width: w, height: y(0) - y(p.v), rx: Math.min(w / 4, 4) }));
    } else {
      // Join only full days that follow each other, so days that are missing or were barely worn stay a gap.
      points.forEach((p, n) => { const last = points[n - 1]; if (last && p.i - last.i === 1 && !p.partial && !last.partial) svg.append(el('line', { class: 'data', x1: x(last.i), y1: y(last.v), x2: x(p.i), y2: y(p.v) })); });
      const r = Math.min(Math.max(pitch * 0.3, 1.6), 4.5);
      for (const p of points) svg.append(el('circle', { class: p.partial ? 'dot partial' : 'dot', cx: x(p.i), cy: y(p.v), r }));
    }
    if (goal !== null) svg.append(el('line', { class: 'goal', x1: LEFT, x2: W - RIGHT, y1: y(goal), y2: y(goal) }), el('text', { class: 'tag', x: LEFT + 4, y: y(goal) - 5 }, `Goal ${goal.toLocaleString()}`));
    const cross = el('line', { class: 'cross', y1: TOP, y2: H - BOTTOM, visibility: 'hidden' }); svg.append(cross);
    cursors.push((i) => {
      cross.setAttribute('visibility', i === null ? 'hidden' : 'visible');
      if (i === null) { say(range, about); return; }
      cross.setAttribute('x1', String(x(i))); cross.setAttribute('x2', String(x(i)));
      const p = points.find((one) => one.i === i);
      const extra = p && t.bars ? [goal === null ? null : `${Math.floor(p.v / goal * 100)}% of goal`, distanceOf(p.v)].filter((s) => s !== null).join(', ') : '';
      if (p) say(text(t, p.v), [extra, days.get(p.i)!.worn === null ? 'wear not known' : p.partial ? 'worn under 12 hours' : extra ? '' : t.about].filter(Boolean).join(', ')); else say('No reading', date(i));
    });
  }
  point(null);
}
