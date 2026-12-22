import { nextDay } from './charts';
import type { HistoryRecord } from './rings/types';

/** Invented data for trying the app without a ring. The page labels it as sample data. */
export function sampleDay(now = Date.now(), seed = 7): HistoryRecord[] {
  const start = new Date(now); start.setHours(0, 0, 0, 0);
  const records: HistoryRecord[] = [];
  let steps = 0;
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 288; i++) {
    const hour = i / 12;
    const time = start.getTime() + i * 300_000;
    if (time > now) break;
    const charging = hour >= 19 && hour < 20;
    const asleep = hour < 6.5 || hour > 23;
    const walking = [8, 13, 18].some((h) => hour >= h && hour < h + 0.7);
    if (walking) steps += Math.round(300 + random() * 250); else if (!asleep && !charging) steps += Math.round(random() * 30);
    const oxygenTurn = i % 6 === 0;
    records.push({
      kind: oxygenTurn ? 'oxygen' : 'hrv', id: i + 1, time, worn: !charging, charging, workout: false, motion: walking ? 700 : asleep ? 8 : 90,
      heartRate: charging ? null : Math.round((asleep ? 54 : walking ? 104 : 71) + random() * 9 + Math.sin(i / 9) * 4),
      spo2: charging || !oxygenTurn ? null : Math.round(i === 36 ? 92 : 96 + random() * 3),
      hrv: charging || oxygenTurn ? null : Math.round((asleep ? 68 : 42) + random() * 18),
      respiration: charging || oxygenTurn ? null : Math.round((asleep ? 13 : 16) + random() * 2),
      beats: [], temperature: charging ? null : Math.round((asleep ? 34.6 : 32.4) * 10 + random() * 6) / 10,
      steps, battery: charging ? Math.round(70 + (hour - 19) * 30) : Math.round(96 - hour * 1.2), raw: '',
    });
  }
  return records;
}

/** Several invented days, ending with `sampleDay(now)`. One day in eleven is missing and one in nine was worn for only part of the day. */
export function sampleDays(count: number, now = Date.now()): HistoryRecord[] {
  const records: HistoryRecord[] = [];
  for (let ago = count - 1; ago > 0; ago--) {
    if (ago % 11 === 5) continue;
    const drift = Math.round(Math.sin(ago / 5) * 4 + ((ago * 37) % 5) - 2);
    const pace = 0.6 + ((ago * 29) % 10) / 12;
    for (const r of sampleDay(nextDay(now, 1 - ago) - 60_000, 7 + ago * 7919)) {
      if (ago % 9 === 4 && new Date(r.time).getHours() >= 9) break;
      records.push({
        ...r, heartRate: r.heartRate && r.heartRate + drift, hrv: r.hrv && r.hrv - drift * 2,
        temperature: r.temperature && Math.round(r.temperature * 10 + drift) / 10, steps: r.steps && Math.round(r.steps * pace),
      });
    }
  }
  return [...records, ...sampleDay(now)];
}
