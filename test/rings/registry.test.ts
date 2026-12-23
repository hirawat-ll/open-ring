import { describe, expect, it } from 'vitest';
import { ringById, rings } from '../../src/rings';

// Rules every ring must follow. New rings are checked automatically.
describe('registry', () => {
  it('has unique ids', () => expect(new Set(rings.map((r) => r.id)).size).toBe(rings.length));
  it('finds rings by id', () => { for (const r of rings) expect(ringById(r.id)).toBe(r); });
  it('has no name that starts with another, within a ring or between rings', () => {
    const names = rings.flatMap((r) => r.names);
    for (const a of names) expect(names.filter((b) => b.startsWith(a))).toEqual([a]);
  });
  it('keeps ids that were already saved with readings', () => {
    for (const id of ['sr09', 'nexring-unlisted']) expect(ringById(id)).toBeDefined();
  });
});
describe.each(rings.map((r) => [r.id, r] as const))('%s', (_, ring) => {
  it('refuses empty and random messages', () => {
    expect(ring.isReadOnly(new Uint8Array())).toBe(false);
    expect(ring.isReadOnly(new Uint8Array(20))).toBe(false);
    expect(ring.isReadOnly(new Uint8Array(20).fill(255))).toBe(false);
  });
  it('is tested on real hardware if its history can be erased', () => { if (ring.isHistoryErase) expect(ring.tested).toBe(true); });
  it('stays away from firmware update services', () => {
    expect([0xfef5, 0xfe59].map(String)).not.toContain(String(ring.bluetooth.service));
  });
  it('is labelled', () => expect(ring.label).not.toBe(''));
});
