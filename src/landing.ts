import '@fontsource-variable/familjen-grotesk/wght.css';
import '@fontsource-variable/imbue/standard.css';
import './base.css';
import './landing.css';
import { clock, drawDial, el, html, nearest, spacing, startOfDay, type Cursor } from './charts';
import { ringById } from './rings';
import type { HistoryRecord } from './rings/types';
import { sampleDay } from './sample';

const $ = <T extends Element = HTMLElement>(id: string): T => document.getElementById(id) as unknown as T;

// Everything drawn on this page is the app's own made-up day. It never opens Bluetooth, storage or an account.
const day = startOfDay(startOfDay(Date.now()) - 60_000);
const records = sampleDay(startOfDay(Date.now()) - 60_000);
const span = spacing(records);
const app = ringById('sr09')!.officialApp!;
const oxygenChange = (r: HistoryRecord) => app.changes(r).find((c) => c.field === 'spo2')?.becomes ?? null;

/** A tall screen showing one measure through the day. */
function screen(id: string, title: string, unit: string, value: (r: HistoryRecord) => number | null, digits = 0, dots = false): Cursor {
  const root = $(id); const W = 240; const H = 230; const TOP = 22; const BOTTOM = 42;
  const points = records.flatMap((r) => { const v = value(r); return v === null ? [] : [{ time: r.time, v }]; });
  const low = points.reduce((a, b) => (b.v < a.v ? b : a)); const high = points.reduce((a, b) => (b.v > a.v ? b : a));
  const text = (v: number) => v.toFixed(digits); const range = `${text(low.v)} to ${text(high.v)}${unit}`;
  const x = (t: number) => 5 + ((t - day) / 86_400_000) * (W - 10); const y = (v: number) => TOP + (1 - (v - low.v) / (high.v - low.v)) * (H - TOP - BOTTOM);
  const svg = el('svg', { class: 'plot', viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `${title}, ${range}` }) as SVGSVGElement;
  for (const h of [0, 12, 24]) svg.append(el('text', { x: x(day + h * 3_600_000), y: H - 4, 'text-anchor': h === 0 ? 'start' : h === 24 ? 'end' : 'middle' }, new Date(2026, 0, 1, h).toLocaleTimeString([], { hour: 'numeric' })));
  if (dots) svg.append(...points.map((p) => el('circle', { class: 'dot', cx: x(p.time), cy: y(p.v), r: 3 })));
  else {
    // A gap of over 20 minutes stays a gap.
    const runs: string[][] = []; let last = 0;
    for (const p of points) { if (p.time - last > 1_200_000) runs.push([]); runs.at(-1)!.push(`${x(p.time).toFixed(1)},${y(p.v).toFixed(1)}`); last = p.time; }
    svg.append(...runs.map((r) => el('polyline', { class: 'data', points: r.join(' ') })));
  }
  const tag = (p: { time: number; v: number }, dy: number) => el('text', { class: 'tag', x: Math.min(Math.max(x(p.time), 14), W - 14), y: y(p.v) + dy, 'text-anchor': 'middle' }, text(p.v));
  svg.append(tag(high, -8), tag(low, 17));
  const cross = el('line', { class: 'cross', y1: TOP - 6, y2: H - BOTTOM + 6 }); const here = el('circle', { class: 'here', r: 4.5 }); svg.append(cross, here);
  const big = html('span', 'value'); const small = html('span', 'detail');
  root.append(html('h3', '', title), big, small, svg);
  svg.onpointermove = svg.onpointerdown = (e) => {
    const m = svg.getScreenCTM(); if (!m) return;
    const px = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse()).x;
    point(day + Math.min(Math.max((px - 5) / (W - 10), 0), 0.9999) * 86_400_000);
  };
  svg.onpointerleave = (e) => { if (e.pointerType !== 'touch') point(null); };
  return (t) => {
    if (t === null) return;
    const p = nearest(points, t, dots ? 1_800_000 : 600_000);
    here.setAttribute('visibility', p ? 'visible' : 'hidden'); cross.setAttribute('x1', String(x(t))); cross.setAttribute('x2', String(x(t)));
    big.textContent = p ? `${text(p.v)}${unit}` : 'No reading'; small.textContent = p ? `at ${clock(p.time)}. The day ran from ${range}` : `near ${clock(t)}`;
    if (p) { here.setAttribute('cx', String(x(p.time))); here.setAttribute('cy', String(y(p.v))); }
  };
}

// One hand for every screen. It sweeps through the day once, when the ring comes into view, then follows the pointer.
const REST = new Date(day).setHours(10, 10);
let sweeping = 0; let swept = false;
const dial = $<SVGSVGElement>('dial');
const point: Cursor = (t) => { swept = true; stopSweep(); read(t ?? REST); };
const moveDial = drawDial(dial, records, day, point);
const beats = [...dial.querySelectorAll('.beat')];
const screens = [
  screen('oxygen', 'Blood oxygen', '%', (r) => r.spo2, 0, true), screen('heart', 'Heart rate', ' bpm', (r) => r.heartRate),
  screen('hrv', 'Heart rate variability', ' ms', (r) => r.hrv), screen('skin', 'Skin temperature', ' °C', (r) => r.temperature, 1),
];
function read(t: number): void {
  moveDial(t); for (const s of screens) s(t);
  const r = nearest(records, t, span);
  $('big').textContent = r?.heartRate == null ? '–' : String(r.heartRate);
  $('big-label').textContent = !r ? '' : r.charging ? `charging at ${clock(r.time)}` : `bpm at ${clock(r.time)}`;
}
function stopSweep(): void { cancelAnimationFrame(sweeping); for (const b of beats) b.classList.remove('ahead'); }
function sweep(): void {
  const times = records.filter((r) => r.heartRate !== null).map((r) => r.time);
  const began = performance.now(); const last = day + 86_400_000 - 1;
  const step = (now: number) => {
    const k = Math.min(Math.max((now - began) / 3200, 0), 1); const t = day + (last - day) * (1 - (1 - k) ** 3);
    if (k === 1) { stopSweep(); read(REST); return; }
    beats.forEach((b, i) => b.classList.toggle('ahead', times[i]! > t));
    read(t); sweeping = requestAnimationFrame(step);
  };
  sweeping = requestAnimationFrame(step);
}
read(REST);
if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
  const seen = new IntersectionObserver((entries) => {
    if (!entries.some((e) => e.isIntersecting)) return;
    seen.disconnect(); if (!swept) { swept = true; sweep(); }
  }, { threshold: 0.4 });
  seen.observe(dial);
}

/** Overnight oxygen, as sent and as the official app's code would store it. */
function oxygen(root: HTMLElement, stored: boolean): void {
  const W = 340; const H = 270; const LEFT = 34; const TOP = 16; const BOTTOM = 26; const until = new Date(day).setHours(8);
  const points = records.filter((r) => r.spo2 !== null && r.time <= until);
  const x = (t: number) => LEFT + 6 + ((t - day) / (until - day)) * (W - LEFT - 16); const y = (v: number) => TOP + ((100 - v) / 10) * (H - TOP - BOTTOM);
  const svg = el('svg', { class: 'oxygen plot', viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': stored ? 'The 92% reading is replaced by a random value from 95 to 98. The others are the same.' : 'Overnight oxygen readings between 96% and 99%, except one of 92%.' });
  for (const v of [90, 95, 100]) svg.append(el('line', { class: 'grid', x1: LEFT, x2: W, y1: y(v), y2: y(v) }), el('text', { x: LEFT - 8, y: y(v), 'text-anchor': 'end', 'dominant-baseline': 'central' }, String(v)));
  for (const h of [0, 4, 8]) svg.append(el('text', { x: x(new Date(day).setHours(h)), y: H - 6, 'text-anchor': h === 0 ? 'start' : h === 8 ? 'end' : 'middle' }, new Date(new Date(day).setHours(h)).toLocaleTimeString([], { hour: 'numeric' })));
  for (const r of points) {
    const cx = x(r.time); const cy = y(r.spo2!);
    if (!oxygenChange(r)) { svg.append(el('circle', { class: 'dot', cx, cy, r: 4.5 })); continue; }
    if (!stored) { svg.append(el('circle', { class: 'dot', cx, cy, r: 4.5 }), el('circle', { class: 'flag', cx, cy, r: 9 }), el('text', { class: 'tag', x: cx + 16, y: cy, 'dominant-baseline': 'central' }, `${r.spo2}% at ${clock(r.time)}`)); continue; }
    svg.append(el('rect', { class: 'random', x: cx - 7, y: y(98), width: 14, height: y(95) - y(98), rx: 4 }), el('circle', { class: 'gone', cx, cy, r: 4.5 }),
      el('text', { class: 'tag', x: cx + 16, y: y(94.2), 'dominant-baseline': 'central' }, 'Random, 95 to 98'));
  }
  root.replaceChildren(svg);
}

oxygen($('sent'), false); oxygen($('stored'), true);
