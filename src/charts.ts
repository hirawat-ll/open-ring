import { hours as hourStyle, temperatureIn, temperatureUnit } from './preferences';
import type { HistoryRecord } from './rings/types';

const NS = 'http://www.w3.org/2000/svg';
export const startOfDay = (t: number): number => new Date(t).setHours(0, 0, 0, 0);
export const nextDay = (t: number, by = 1): number => { const d = new Date(t); d.setDate(d.getDate() + by); return d.setHours(0, 0, 0, 0); };
export const clock = (t: number): string => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', ...hourStyle() });
const hourName = (t: number): string => new Date(t).toLocaleTimeString([], { hour: 'numeric', ...hourStyle() });

/** Points a drawing at a time, or at nothing. */
export type Cursor = (t: number | null) => void;

export function el(name: string, attributes: Record<string, string | number>, text?: string): SVGElement {
  const e = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attributes)) e.setAttribute(k, String(v));
  if (text !== undefined) e.textContent = text;
  return e;
}
export function html<K extends keyof HTMLElementTagNameMap>(name: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(name); e.className = className; e.textContent = text;
  return e;
}

/** How long one record stands for: the usual gap between records, within sensible limits. */
export function spacing(records: { time: number }[]): number {
  const gaps = records.slice(1).map((r, i) => r.time - records[i]!.time).filter((g) => g > 0).sort((a, b) => a - b);
  return Math.min(Math.max(gaps[gaps.length >> 1] ?? 300_000, 60_000), 1_800_000);
}
export function nearest<T extends { time: number }>(items: T[], t: number, within: number): T | null {
  let best: T | null = null;
  for (const i of items) if (Math.abs(i.time - t) <= within && (!best || Math.abs(i.time - t) < Math.abs(best.time - t))) best = i;
  return best;
}

interface Stretch { from: number; to: number; kind: 'worn' | 'charging' }
/** When the ring was worn or charging, joined where records follow each other. */
export function stretches(records: HistoryRecord[], end: number): Stretch[] {
  const span = spacing(records); const found: Stretch[] = [];
  for (const r of records) {
    const kind = r.charging ? 'charging' : r.worn ? 'worn' : null;
    if (!kind) continue;
    const to = Math.min(r.time + span, end); const last = found.at(-1);
    if (last && last.kind === kind && r.time - last.to <= span * 1.5) last.to = to; else found.push({ from: r.time, to, kind });
  }
  return found;
}

/** Round axis values that contain every reading. */
export function scale(low: number, high: number, minSpan: number, cap = Infinity): number[] {
  const pad = Math.max((minSpan - (high - low)) / 2, 0);
  const top = Math.min(high + pad, cap); const bottom = low - pad;
  const rough = (top - bottom) / 3; const unit = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((n) => n * unit).find((n) => n >= rough * 0.999)!;
  const ticks: number[] = [];
  for (let i = Math.floor(bottom / step + 1e-9); ; i++) {
    ticks.push(Number((i * step).toFixed(6)));
    if (i * step >= top - 1e-9) return ticks;
  }
}

export interface HourOfSteps { from: number; to: number; steps: number }
/** Steps in each hour, from the rises in the running total. Each ring, and the official app's log, has its own total, so they are never compared. A rise across a gap of over an hour is left out, because nobody knows when it happened. */
export function hourlySteps(records: (HistoryRecord & { ring?: string; model?: string })[], day: number): HourOfSteps[] {
  const hours = new Map<number, number>(); const latest = new Map<string, HistoryRecord>();
  for (const r of records) {
    if (r.steps === null) continue;
    const counter = `${r.ring} ${r.model}`; const last = latest.get(counter);
    if (last && r.time - last.time <= 3_600_000) {
      const h = Math.floor((r.time - day) / 3_600_000);
      // A lower total means the counter restarted, so everything on it is new.
      hours.set(h, (hours.get(h) ?? 0) + (r.steps >= last.steps! ? r.steps - last.steps! : r.steps));
    }
    latest.set(counter, r);
  }
  return [...hours].map(([h, steps]) => ({ from: day + h * 3_600_000, to: day + (h + 1) * 3_600_000, steps }));
}

const C = 220; const INNER = 122; const FOOT = 136; const REACH = 50;
/** The day drawn as the ring: midnight at the top, clockwise. The lit inside shows when it was worn, and each bar is one heart rate reading, measured from zero. */
export function drawDial(svg: SVGSVGElement, records: HistoryRecord[], day: number | null, onCursor: Cursor = () => {}): Cursor {
  const start = day ?? startOfDay(Date.now()); const end = nextDay(start); const length = end - start;
  const point = (t: number, r: number): [number, number] => {
    const a = ((t - start) / length) * 2 * Math.PI;
    return [C + r * Math.sin(a), C - r * Math.cos(a)];
  };
  const spoke = (t: number, from: number, to: number, attributes: Record<string, string | number>) => {
    const [x1, y1] = point(t, from); const [x2, y2] = point(t, to);
    return el('line', { ...attributes, x1, y1, x2, y2 });
  };
  svg.replaceChildren(el('circle', { class: 'shell', cx: C, cy: C, r: 156, 'stroke-width': 68 }), el('circle', { class: 'band', cx: C, cy: C, r: INNER + 4, 'stroke-width': 8 }));
  for (let h = 0; h < 24; h++) {
    const t = new Date(start).setHours(h);
    if (h % 6) { svg.append(spoke(t, 194, 197, { class: 'hour' })); continue; }
    const [x, y] = point(t, 209);
    svg.append(el('text', { x, y }, hourName(t)));
  }
  const span = spacing(records);
  for (const s of day === null ? [] : stretches(records, end)) {
    const [x1, y1] = point(s.from, INNER + 4); const [x2, y2] = point(Math.min(Math.max(s.to, s.from + length * 0.002), end - 1000), INNER + 4);
    svg.append(el('path', { class: s.kind, 'stroke-width': 8, d: `M${x1} ${y1}A${INNER + 4} ${INNER + 4} 0 ${s.to - s.from > length / 2 ? 1 : 0} 1 ${x2} ${y2}` }));
  }
  const beats = day === null ? [] : records.filter((r) => r.heartRate !== null);
  const top = beats.reduce((m, r) => Math.max(m, r.heartRate!), 140);
  const width = Math.min(Math.max(((2 * Math.PI * FOOT * span) / length) * 0.62, 1.2), 4);
  for (const r of beats) svg.append(spoke(r.time + span / 2, FOOT, FOOT + (r.heartRate! / top) * REACH, { class: 'beat', 'stroke-width': width }));
  if (Date.now() >= start && Date.now() < end) svg.append(spoke(Date.now(), INNER - 6, 194, { class: 'now' }));
  const hand = el('g', { class: 'hand', visibility: 'hidden' });
  svg.append(hand);

  const move = (e: PointerEvent) => {
    const m = svg.getScreenCTM(); if (!m || day === null) return;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    const r = Math.hypot(p.x - C, p.y - C);
    if (r < 90 || r > 216) { if (e.pointerType !== 'touch') onCursor(null); return; }
    onCursor(start + (((Math.atan2(p.x - C, C - p.y) / (2 * Math.PI)) + 1) % 1) * length);
  };
  svg.onpointermove = svg.onpointerdown = move;
  svg.onpointerleave = (e) => { if (e.pointerType !== 'touch') onCursor(null); };
  return (t) => {
    hand.setAttribute('visibility', t === null ? 'hidden' : 'visible');
    if (t !== null) hand.replaceChildren(spoke(t, INNER - 6, 194, { class: 'halo' }), spoke(t, INNER - 6, 194, { class: 'needle' }));
  };
}

type Field = 'heartRate' | 'spo2';
/** Which part of the body a measure is about. Each has one colour, on every page. */
export type Tint = 'heart' | 'breath' | 'body';
/** The room for a drawing inside a card. Matches the padding of `.chart` in base.css. */
export const plotWidth = (root: HTMLElement, wide: boolean): number => Math.max(root.clientWidth - (wide ? 44 + 212 : 28), 230);
interface Series { title: string; unit: string; value: (r: HistoryRecord) => number | null; digits?: number; minSpan: number; cap?: number; form?: 'dots'; field?: Field; tint: Tint }
/** Built for each drawing, because the temperature unit can change. */
const allSeries = (): Series[] => [
  { title: 'Heart rate', unit: 'bpm', value: (r) => r.heartRate, minSpan: 30, field: 'heartRate', tint: 'heart' },
  { title: 'Heart rate variability', unit: 'ms', value: (r) => r.hrv, minSpan: 30, tint: 'heart' },
  { title: 'Blood oxygen', unit: '%', value: (r) => r.spo2, minSpan: 8, cap: 100, form: 'dots', field: 'spo2', tint: 'breath' },
  { title: 'Skin temperature', unit: temperatureUnit(), value: (r) => (r.temperature === null ? null : temperatureIn(r.temperature)), digits: 1, minSpan: temperatureUnit() === '°F' ? 5 : 3, tint: 'body' },
  { title: 'Breathing rate', unit: 'a minute', value: (r) => r.respiration, minSpan: 8, tint: 'breath' },
];

export interface ChartOptions {
  onCursor?: Cursor;
  /** Something to say about one reading, which also gets a circle round it. */
  note?: (r: HistoryRecord, field: Field) => string | null;
}

/** One row per measure under a shared clock. Draws at the container's real width, so call again when that changes. */
export function drawCharts(root: HTMLElement, records: HistoryRecord[], day: number, { onCursor = () => {}, note = () => null }: ChartOptions = {}): Cursor {
  const wide = root.clientWidth >= 720;
  const W = plotWidth(root, wide); const H = wide ? 124 : 112; const LEFT = 38; const RIGHT = 10; const TOP = 18; const BOTTOM = 16;
  const end = nextDay(day); const span = spacing(records);
  const x = (t: number) => LEFT + ((t - day) / (end - day)) * (W - LEFT - RIGHT);
  const states = stretches(records, end);
  const quarters = [0, 6, 12, 18, 24].map((h) => (h === 24 ? end : new Date(day).setHours(h)));
  const cursors: Cursor[] = []; const series = allSeries();
  root.replaceChildren();

  const follow = (svg: SVGSVGElement) => {
    const move = (e: PointerEvent) => {
      const m = svg.getScreenCTM(); if (!m) return;
      const px = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse()).x;
      onCursor(Math.min(Math.max(day + ((px - LEFT) / (W - LEFT - RIGHT)) * (end - day), day), end - 1));
    };
    svg.onpointermove = svg.onpointerdown = move;
    svg.onpointerleave = (e) => { if (e.pointerType !== 'touch') onCursor(null); };
  };
  const row = (title: string, height: number, label: string, tint = '') => {
    const section = html('section', `chart ${tint}`); const header = html('header');
    const big = html('strong'); const small = html('span');
    header.append(html('h3', '', title), big, small);
    const svg = el('svg', { class: 'plot', viewBox: `0 0 ${W} ${height}`, width: W, height, ...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': 'true' }) }) as SVGSVGElement;
    section.append(header, svg); root.append(section); follow(svg);
    return { section, svg, say: (value: string, detail: string) => { big.textContent = value; small.textContent = detail; } };
  };
  const plot = (svg: SVGSVGElement, ticks: number[], digits: number) => {
    const min = ticks[0]!; const max = ticks.at(-1)!;
    const y = (v: number) => TOP + (1 - (v - min) / (max - min)) * (H - TOP - BOTTOM);
    for (const s of states) if (s.kind === 'charging') svg.append(el('rect', { class: 'wash', x: x(s.from), y: TOP, width: x(s.to) - x(s.from), height: H - TOP - BOTTOM }));
    for (const q of quarters) svg.append(el('line', { class: 'grid', x1: x(q), x2: x(q), y1: TOP, y2: H - BOTTOM }));
    for (const v of ticks) svg.append(el('line', { class: 'grid', x1: LEFT, x2: W - RIGHT, y1: y(v), y2: y(v) }), el('text', { x: LEFT - 8, y: y(v), 'text-anchor': 'end', 'dominant-baseline': 'central' }, v.toLocaleString([], { maximumFractionDigits: digits })));
    return y;
  };
  /** A value written beside its mark, kept inside the plot. */
  const tag = (px: number, py: number, text: string) => el('text', { class: 'tag', x: px, y: py, 'text-anchor': px < LEFT + 24 ? 'start' : px > W - RIGHT - 24 ? 'end' : 'middle' }, text);

  // The clock stays in view while the rows scroll under it.
  const time = row('Time', 46, ''); time.section.classList.add('clock');
  for (const [i, q] of quarters.entries()) time.svg.append(el('text', { x: x(q), y: 14, 'text-anchor': i === 0 ? 'start' : i === 4 ? 'end' : 'middle' }, hourName(q)));
  time.svg.append(el('rect', { class: 'band', x: LEFT, y: 26, width: W - LEFT - RIGHT, height: 8, rx: 2 }));
  for (const s of states) time.svg.append(el('rect', { class: s.kind, x: x(s.from), y: 26, width: Math.max(x(s.to) - x(s.from), 1), height: 8, rx: 2 }));
  const pointer = el('path', { class: 'pointer', visibility: 'hidden' }); time.svg.append(pointer);
  const slider = time.section; slider.tabIndex = 0;
  for (const [k, v] of Object.entries({ role: 'slider', 'aria-label': 'Time of day', 'aria-valuemin': '0', 'aria-valuemax': String(records.length - 1), 'aria-valuenow': '0', 'aria-valuetext': 'Whole day' })) slider.setAttribute(k, v);
  let at = -1;
  slider.onkeydown = (e) => {
    const to = { ArrowRight: at + 1, ArrowUp: at + 1, ArrowLeft: at - 1, ArrowDown: at - 1, PageUp: at + 12, PageDown: at - 12, Home: 0, End: records.length - 1, Escape: -1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    if (e.key === 'Escape') { onCursor(null); return; }
    onCursor(records[Math.min(Math.max(to, 0), records.length - 1)]!.time);
  };
  slider.onblur = () => onCursor(null);
  cursors.push((t) => {
    pointer.setAttribute('visibility', t === null ? 'hidden' : 'visible');
    const r = t === null ? null : nearest(records, t, span);
    at = r ? records.indexOf(r) : -1;
    const state = !r ? 'No data' : r.charging ? 'Charging' : r.workout ? 'Workout' : r.worn === null ? 'Wear not known' : r.worn ? 'Worn' : 'Not worn';
    time.say(t === null ? 'Whole day' : clock(r?.time ?? t), t === null ? `${records.length} records` : state);
    if (t !== null) pointer.setAttribute('d', `M${x(t)} 36l5 8h-10z`);
    slider.setAttribute('aria-valuenow', String(Math.max(at, 0)));
    slider.setAttribute('aria-valuetext', r ? [clock(r.time), state, ...series.flatMap((s) => { const v = s.value(r); return v === null ? [] : [`${s.title} ${v} ${s.unit}`]; })].join(', ') : 'Whole day');
  });

  for (const s of series) {
    const points = records.flatMap((r) => { const v = s.value(r); return v === null ? [] : [{ time: r.time, v, note: s.field ? note(r, s.field) : null }]; });
    if (!points.length) continue;
    const digits = s.digits ?? 0; const number = (v: number) => v.toFixed(digits); const unit = s.unit === '%' ? '%' : ` ${s.unit}`;
    const low = points.reduce((a, b) => (b.v < a.v ? b : a)); const high = points.reduce((a, b) => (b.v > a.v ? b : a)); const latest = points.at(-1)!;
    const range = low.v === high.v ? `${number(low.v)}${unit}` : `${number(low.v)} to ${number(high.v)}${unit}`;
    const { svg, say } = row(s.title, H, `${s.title}, ${range}`, s.tint);
    const y = plot(svg, scale(low.v, high.v, s.minSpan, s.cap), digits);
    // Break the line across real gaps instead of drawing readings that never happened.
    const limit = Math.max(spacing(points) * 3, 1_200_000);
    const size = Math.min(Math.max((W / points.length) * 0.36, 1.6), 4);
    const dot = (p: { time: number; v: number }, r: number, name = 'dot') => el('circle', { class: name, cx: x(p.time), cy: y(p.v), r });
    if (s.form === 'dots') svg.append(...points.map((p) => dot(p, size)));
    else {
      let run: typeof points = [];
      const flush = () => {
        if (run.length > 1) svg.append(el('polyline', { class: 'data', points: run.map((p) => `${x(p.time).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ') }));
        else if (run[0]) svg.append(dot(run[0], 4));
        run = [];
      };
      points.forEach((p, i) => { if (i && p.time - points[i - 1]!.time > limit) flush(); run.push(p); });
      flush();
    }
    svg.append(...points.filter((p) => p.note).map((p) => dot(p, 7.5, 'flag')));
    const clear = (p: { note: string | null }) => (p.note ? 12 : 7);
    svg.append(tag(x(high.time), y(high.v) - clear(high), number(high.v)));
    if (low.v !== high.v) svg.append(tag(x(low.time), y(low.v) + clear(low) + 8, number(low.v)));

    const cross = el('line', { class: 'cross', y1: TOP, y2: H - BOTTOM, visibility: 'hidden' }); const here = el('circle', { class: 'here', r: 5, visibility: 'hidden' });
    svg.append(cross, here);
    cursors.push((t) => {
      const p = t === null ? null : nearest(points, t, limit);
      cross.setAttribute('visibility', t === null ? 'hidden' : 'visible'); here.setAttribute('visibility', p ? 'visible' : 'hidden');
      if (t !== null) { cross.setAttribute('x1', String(x(t))); cross.setAttribute('x2', String(x(t))); }
      if (p) { here.setAttribute('cx', String(x(p.time))); here.setAttribute('cy', String(y(p.v))); }
      if (t === null) say(range, `Latest ${number(latest.v)} at ${clock(latest.time)}`);
      else if (p) say(`${number(p.v)}${unit}`, p.note ?? `at ${clock(p.time)}`);
      else say('No reading', `near ${clock(t)}`);
    });
  }

  const counted = records.filter((r) => r.steps !== null); const hours = hourlySteps(records, day);
  if (counted.length) {
    const total = counted.at(-1)!; const top = hours.reduce((a, b) => (b.steps > a.steps ? b : a), { from: day, to: day, steps: 0 });
    const { svg, say } = row('Steps', H, `Steps in each hour, most ${top.steps}`, 'body');
    const y = plot(svg, scale(0, Math.max(top.steps, 100), 0), 0); const base = y(0);
    for (const h of hours) {
      if (!h.steps) continue;
      const w = Math.min(x(h.to) - x(h.from) - 2, 24); const left = (x(h.from) + x(h.to) - w) / 2; const tip = Math.min(y(h.steps), base - 1); const r = Math.min(4, w / 2, base - tip);
      svg.append(el('path', { class: 'bar', d: `M${left} ${base}V${tip + r}q0 ${-r} ${r} ${-r}H${left + w - r}q${r} 0 ${r} ${r}V${base}z` }));
    }
    if (top.steps) svg.append(tag((x(top.from) + x(top.to)) / 2, y(top.steps) - 6, top.steps.toLocaleString()));
    const cross = el('line', { class: 'cross', y1: TOP, y2: H - BOTTOM, visibility: 'hidden' }); svg.append(cross);
    cursors.push((t) => {
      cross.setAttribute('visibility', t === null ? 'hidden' : 'visible');
      if (t === null) { say(total.steps!.toLocaleString(), `Ring total at ${clock(total.time)}`); return; }
      cross.setAttribute('x1', String(x(t))); cross.setAttribute('x2', String(x(t)));
      const h = hours.find((one) => t >= one.from && t < one.to);
      if (h) say(h.steps.toLocaleString(), `${clock(h.from)} to ${clock(h.to)}`); else say('No reading', `near ${clock(t)}`);
    });
  }
  const cursor: Cursor = (t) => { for (const c of cursors) c(t); };
  cursor(null);
  return cursor;
}
