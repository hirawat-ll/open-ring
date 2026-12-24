import type { HistoryRecord } from './rings/types';

/**
 * Reads the log files the aaboRing app keeps on the phone. The format is described in docs/COMPANY_APP.md.
 * Only the reading lists and the ring's address are used. The files also hold account details, which must never be kept.
 */

/** Saved with every imported reading in place of a ring definition's id, so never change it. */
export const APP_MODEL = 'aaboring-app';
export const isImported = (r: { model?: string }): boolean => r.model === APP_MODEL;

/** Each measure is saved as its own record. Files repeat and add to each other, and a saved record must never need changing. */
const SERIES = [
  { id: -1, kind: 'app-temperature', field: 'temperature', line: /\bgetFingerTemperatureList(?: SDK)? result\b/, least: 0.1 },
  { id: -2, kind: 'app-heart-rate', field: 'heartRate', line: /\bgetHrList SDK result\b/, least: 1 },
  { id: -3, kind: 'app-steps', field: 'steps', line: /\bgetStepsList SDK result\b/, least: 0 },
] as const;
export type ImportedField = typeof SERIES[number]['field'];
const POINT = /\{"a":(\d{13}),"b":(\d+(?:\.\d+)?)\}/g;
const ADDRESS = /\b(?:btMac|macAddress|bluetoothAddress)\W{1,4}((?:[0-9A-F]{2}:){5}[0-9A-F]{2})\b/i;
const SLEEP = /\bNexRing sleep data item payload\b.*?"endTs":(\d+).*?"startTs":(\d+)/;

export interface AppLogs {
  /** Oldest first for each ring. */
  rings: { ring: string; records: HistoryRecord[] }[];
  counts: Record<ImportedField, number>;
  /** Sleep sessions seen. open-ring has nowhere to show them, so they are only counted. */
  sleep: number;
}

/** What the log doesn't say stays null. */
const blank = { worn: null, charging: null, workout: null, motion: null, heartRate: null, spo2: null, hrv: null, respiration: null, beats: [], temperature: null, steps: null, battery: null, raw: '' };

export function parseAppLogs(files: string[]): AppLogs {
  const rings = new Map<string, Map<string, HistoryRecord>>(); const sleep = new Set<string>();
  const counts = { temperature: 0, heartRate: 0, steps: 0 };
  for (const text of files) {
    // The address comes before the readings, on lines of its own.
    let ring = ADDRESS.exec(text)?.[1]?.toUpperCase() ?? APP_MODEL;
    for (const line of text.split('\n')) {
      ring = ADDRESS.exec(line)?.[1]?.toUpperCase() ?? ring;
      const night = SLEEP.exec(line); if (night) sleep.add(`${night[2]}-${night[1]}`);
      const series = SERIES.find((s) => s.line.test(line)); if (!series) continue;
      const found = rings.get(ring) ?? new Map<string, HistoryRecord>(); rings.set(ring, found);
      for (const [, time, value] of line.matchAll(POINT)) {
        // Zero is how the app writes "no reading", except for steps.
        if (Number(value) < series.least) continue;
        const key = `${time}:${series.id}`;
        if (!found.has(key)) counts[series.field]++;
        found.set(key, { ...blank, kind: series.kind, id: series.id, time: Number(time), [series.field]: Number(value) });
      }
    }
  }
  return {
    rings: [...rings].filter(([, found]) => found.size).map(([ring, found]) => ({ ring, records: [...found.values()].sort((a, b) => a.time - b.time) })),
    counts, sleep: sleep.size,
  };
}

/** How close a ring's own record must be for an imported one to be the same moment. Records are five minutes apart. */
const SAME_MOMENT = 60_000;

/**
 * Joins the measures imported for one moment, and leaves out moments the ring itself reported.
 * For showing and exporting only: storage keeps everything. Records must be in time order, and stay so.
 */
export function tidyImports<T extends HistoryRecord & { ring?: string; model?: string }>(records: T[]): T[] {
  if (!records.some(isImported)) return records;
  const own = new Map<string | undefined, number[]>();
  for (const r of records) if (!isImported(r)) { const times = own.get(r.ring); if (times) times.push(r.time); else own.set(r.ring, [r.time]); }
  const next = new Map<string | undefined, number>(); const joined = new Map<string, T>();
  return records.flatMap((r) => {
    if (!isImported(r)) return [r];
    const times = own.get(r.ring) ?? []; let i = next.get(r.ring) ?? 0;
    while (i < times.length && times[i]! < r.time - SAME_MOMENT) i++;
    next.set(r.ring, i);
    if (i < times.length && times[i]! <= r.time + SAME_MOMENT) return [];
    const key = `${r.ring}:${r.time}`; const first = joined.get(key);
    if (first) { for (const { field } of SERIES) first[field] ??= r[field]; return []; }
    const copy = { ...r }; joined.set(key, copy);
    return [copy];
  });
}
