import type { HistoryRecord } from './rings/types';

const NS = 'http://www.w3.org/2000/svg';
export const startOfDay = (t: number): number => new Date(t).setHours(0, 0, 0, 0);
export const nextDay = (t: number, by = 1): number => { const d = new Date(t); d.setDate(d.getDate() + by); return d.setHours(0, 0, 0, 0); };
export const clock = (t: number): string => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

function el(name: string, attributes: Record<string, string | number>, text?: string): SVGElement {
  const e = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attributes)) e.setAttribute(k, String(v));
  if (text !== undefined) e.textContent = text;
  return e;
}

/** How long one record stands for: the usual gap between records, within sensible limits. */
function spacing(records: HistoryRecord[]): number {
  const gaps = records.slice(1).map((r, i) => r.time - records[i]!.time).filter((g) => g > 0).sort((a, b) => a - b);
  return Math.min(Math.max(gaps[gaps.length >> 1] ?? 300_000, 60_000), 1_800_000);
}

/** The day drawn as the ring: midnight at the top, clockwise. */
export function drawDial(svg: SVGSVGElement, records: HistoryRecord[], day: number | null): void {
  const R = 158;
  const hours = day === null ? 86_400_000 : nextDay(day) - day;
  const point = (f: number, r: number): [number, number] => [200 + r * Math.sin(f * 2 * Math.PI), 200 - r * Math.cos(f * 2 * Math.PI)];
  svg.replaceChildren(el('circle', { class: 'band', cx: 200, cy: 200, r: R, 'stroke-width': 44 }));
  if (day !== null) {
    const span = spacing(records);
    const end = hours;
    const arcs: { from: number; to: number; kind: string }[] = [];
    for (const r of records) {
      const kind = r.charging ? 'charging' : r.worn ? 'worn' : '';
      if (!kind) continue;
      const from = (r.time - day) / end; const to = Math.min((r.time + span - day) / end, 0.99999);
      const last = arcs.at(-1);
      if (last && last.kind === kind && from - last.to <= (span * 1.5) / end) last.to = to; else arcs.push({ from, to, kind });
    }
    for (const a of arcs) {
      const [x1, y1] = point(a.from, R); const [x2, y2] = point(Math.max(a.to, a.from + 0.002), R);
      svg.append(el('path', { class: a.kind, 'stroke-width': a.kind === 'charging' ? 20 : 44, d: `M${x1} ${y1}A${R} ${R} 0 ${a.to - a.from > 0.5 ? 1 : 0} 1 ${x2} ${y2}` }));
    }
    const now = Date.now();
    if (now >= day && now < day + end) {
      const f = (now - day) / end; const [x1, y1] = point(f, R - 28); const [x2, y2] = point(f, R + 28);
      svg.append(el('line', { class: 'now', x1, y1, x2, y2 }));
    }
  }
  for (const h of [0, 6, 12, 18]) {
    const [x, y] = point(day === null ? h / 24 : (new Date(day).setHours(h) - day) / hours, 106);
    svg.append(el('text', { x, y }, new Date(2026, 0, 1, h).toLocaleTimeString([], { hour: 'numeric' })));
  }
}

interface Series { title: string; unit: string; value: (r: HistoryRecord) => number | null; digits?: number; minSpan: number }
const SERIES: Series[] = [
  { title: 'Heart rate', unit: 'bpm', value: (r) => r.heartRate, minSpan: 30 },
  { title: 'Heart rate variability', unit: 'ms', value: (r) => r.hrv, minSpan: 30 },
  { title: 'Blood oxygen', unit: '%', value: (r) => r.spo2, minSpan: 8 },
  { title: 'Skin temperature', unit: '°C', value: (r) => r.temperature, digits: 1, minSpan: 3 },
  { title: 'Breathing rate', unit: 'per minute', value: (r) => r.respiration, minSpan: 8 },
  { title: 'Steps', unit: 'total on the ring', value: (r) => r.steps, minSpan: 100 },
];

/** Draws at the container's real width, so call again when that changes.
 * One chart per measure on a shared time axis, with a crosshair that moves through all of them. */
export function drawCharts(root: HTMLElement, records: HistoryRecord[], day: number): void {
  const W = Math.max(root.clientWidth, 280); const H = 120; const LEFT = 44; const TOP = 10; const BOTTOM = 22;
  const end = nextDay(day);
  const x = (t: number) => LEFT + ((t - day) / (end - day)) * (W - LEFT - 8);
  const movers: ((t: number | null) => void)[] = [];
  root.replaceChildren();

  for (const s of SERIES) {
    const points = records.flatMap((r) => { const v = s.value(r); return v === null ? [] : [{ t: r.time, v }]; });
    if (!points.length) continue;
    const format = (v: number) => `${v.toFixed(s.digits ?? 0)} ${s.unit}`;
    let low = Infinity; let high = -Infinity;
    for (const p of points) { low = Math.min(low, p.v); high = Math.max(high, p.v); }
    const range = low === high ? format(low) : `${low.toFixed(s.digits ?? 0)} to ${format(high)}`;
    const pad = Math.max((s.minSpan - (high - low)) / 2, (high - low) * 0.08);
    const min = s.title === 'Steps' ? 0 : low - pad;
    const max = s.unit === '%' ? Math.min(high + pad, 100) : high + pad;
    const y = (v: number) => TOP + (1 - (v - min) / (max - min || 1)) * (H - TOP - BOTTOM);

    const section = document.createElement('section'); section.className = 'chart';
    const header = document.createElement('header');
    const title = document.createElement('h3'); title.textContent = s.title;
    const readout = document.createElement('span'); readout.textContent = range;
    header.append(title, readout);
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `${s.title}, ${range}` }) as SVGSVGElement;

    const middle = (min + max) / 2;
    for (const v of [min, middle, max]) {
      svg.append(el('line', { class: 'grid', x1: LEFT, x2: W - 8, y1: y(v), y2: y(v) }),
        el('text', { x: LEFT - 8, y: y(v), 'text-anchor': 'end', 'dominant-baseline': 'central' }, v.toFixed(s.digits ?? 0)));
    }
    for (const h of [0, 6, 12, 18, 24]) {
      const t = h === 24 ? end : new Date(day).setHours(h);
      svg.append(el('text', { x: x(t), y: H - 5, 'text-anchor': h === 0 ? 'start' : h === 24 ? 'end' : 'middle' }, new Date(t).toLocaleTimeString([], { hour: 'numeric' })));
    }
    // Break the line across real gaps instead of drawing readings that never happened.
    const gaps = points.slice(1).map((p, i) => p.t - points[i]!.t).sort((a, b) => a - b);
    const limit = Math.max((gaps[gaps.length >> 1] ?? 0) * 3, 1_200_000);
    let run: typeof points = [];
    const flush = () => {
      if (run.length > 1) svg.append(el('polyline', { class: 'data', points: run.map((p) => `${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ') }));
      else if (run[0]) svg.append(el('circle', { class: 'dot', cx: x(run[0].t), cy: y(run[0].v), r: 5 }));
      run = [];
    };
    points.forEach((p, i) => { if (i && p.t - points[i - 1]!.t > limit) flush(); run.push(p); });
    flush();

    const cross = el('line', { class: 'cross', y1: TOP, y2: H - BOTTOM, visibility: 'hidden' });
    const dot = el('circle', { class: 'dot', r: 5, visibility: 'hidden' });
    svg.append(cross, dot);
    movers.push((t) => {
      let near = points[0]!;
      if (t !== null) for (const p of points) if (Math.abs(p.t - t) < Math.abs(near.t - t)) near = p;
      const show = t !== null && Math.abs(near.t - t) <= limit;
      for (const e of [cross, dot]) e.setAttribute('visibility', show ? 'visible' : 'hidden');
      readout.textContent = show ? `${clock(near.t)}: ${format(near.v)}` : range;
      if (show) {
        cross.setAttribute('x1', String(x(near.t))); cross.setAttribute('x2', String(x(near.t)));
        dot.setAttribute('cx', String(x(near.t))); dot.setAttribute('cy', String(y(near.v)));
      }
    });
    svg.addEventListener('pointermove', (e) => {
      const m = svg.getScreenCTM(); if (!m) return;
      const px = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse()).x;
      const t = day + ((px - LEFT) / (W - LEFT - 8)) * (end - day);
      for (const move of movers) move(t);
    });
    svg.addEventListener('pointerleave', () => { for (const move of movers) move(null); });
    section.append(header, svg); root.append(section);
  }
}
