import { checksum } from '../../../src/rings/nexring/protocol';

/** Builds a frame from the start of its bytes; fills the rest and the checksum. */
export function frame(hex: string): Uint8Array {
  const f = new Uint8Array(20);
  f.set(hex.trim().split(/\s+/).map((h) => parseInt(h, 16)));
  f[19] = checksum(f);
  return f;
}
