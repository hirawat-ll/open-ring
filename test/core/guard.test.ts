import { expect, it } from 'vitest';
import { Session } from '../../src/core/session';
import { guard } from '../../src/core/transport';
import { openRing } from '../../src/rings';
import { sr09, unlisted } from '../../src/rings/nexring';
import type { Ring } from '../../src/rings/types';
import { FakeRing } from '../fake-ring';
import { toy } from '../toy-ring';
import { frame } from '../rings/nexring/frame';

it('passes read-only messages and blocks the rest', async () => {
  const ring = new FakeRing(); const t = guard(ring, (f) => f[0] === 1);
  await t.write(new Uint8Array([1])); expect(() => t.write(new Uint8Array([2]))).toThrow('Blocked');
  expect(ring.sent).toHaveLength(1);
});
it("blocks ring code that builds its own reset or settings message", async () => {
  const radio = new FakeRing(); let write!: (f: Uint8Array<ArrayBuffer>) => Promise<void>;
  openRing({ ...sr09, open: (t) => { write = (f) => t.write(f); return {} as Ring; } }, radio);
  for (const c of ['03', '04', '08', '09', '0a', '0e 01', '14', '15', '16', '3c']) {
    expect(() => write(frame(`fe ${c}`) as Uint8Array<ArrayBuffer>)).toThrow('Blocked');
  }
  expect(radio.sent).toHaveLength(0);
});
it('lets only a tested ring erase its history, and only with the exact message', () => {
  const erase = frame('fe 0e') as Uint8Array<ArrayBuffer>;
  for (const definition of [sr09, unlisted]) {
    const radio = new FakeRing(); let write!: (f: Uint8Array<ArrayBuffer>) => Promise<void>;
    const ring = openRing({ ...definition, open: (t) => { write = (f) => t.write(f); return definition.open(t); } }, radio);
    expect(definition.isReadOnly(erase)).toBe(false);
    if (definition === sr09) { void write(erase); expect(radio.sent).toEqual([erase]); } else { expect(() => write(erase)).toThrow('Blocked'); }
    expect('clearHistory' in ring).toBe(definition === sr09);
  }
});
it('never logs a blocked message as sent', async () => {
  const s = new Session(guard(new FakeRing(), () => false), { split: (v) => [v], isValid: () => true, acknowledges: () => null });
  const log: string[] = []; s.onPacket = (p) => log.push(p.hex);
  await expect(s.send(new Uint8Array([14]))).rejects.toThrow('Blocked');
  expect(log).toEqual([]);
});
it('drives a ring with another message layout', async () => {
  const ring = openRing(toy, new FakeRing({ 1: () => [new Uint8Array([66])] }, (f) => f[0]!));
  expect((await ring.battery!()).percent).toBe(66);
});
