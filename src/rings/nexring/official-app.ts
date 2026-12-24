import type { AppChange, HistoryRecord, OfficialApp } from '../types';

/**
 * What the library inside aaboRing 3.0.50 does to this record before the app stores it.
 * We never apply these rules; they only explain why two apps can disagree.
 */
function changes(r: HistoryRecord): AppChange[] {
  const found: AppChange[] = [];
  let hr = r.heartRate ?? 0;
  if (hr >= 111 && r.motion !== null && r.motion <= 59 && !r.workout) {
    hr = Math.trunc(hr / (hr >= 190 ? 2.3 : hr >= 170 ? 2.2 : hr >= 150 ? 1.9 : hr >= 131 ? 1.7 : hr >= 121 ? 1.5 : 1.4));
    found.push({ field: 'heartRate', becomes: String(hr) });
  }
  const dropsWorn = r.worn && r.kind !== 'hrv' && r.beats.length === (r.kind === 'oxygen' ? 2 : 3) && r.beats.every((b) => b >= 190);
  if (dropsWorn) found.push({ field: 'worn', becomes: 'not worn' });
  if (r.workout && hr < 80) found.push({ field: 'heartRate', becomes: 'a random value from 80 to 90' });
  else if (r.worn && !dropsWorn && !r.charging && hr > 0 && hr < 50) found.push({ field: 'heartRate', becomes: '50' });
  if (r.spo2 !== null && r.spo2 <= 94) found.push({ field: 'spo2', becomes: 'a random value from 95 to 98' });
  return found;
}

export const aaboRing: OfficialApp = { name: 'aaboRing', version: '3.0.50', changes };
