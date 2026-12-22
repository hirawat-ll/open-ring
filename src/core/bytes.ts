/** Small helpers for reading binary messages. */
export function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(' ');
}
/** A little-endian unsigned number of `size` bytes. */
export function littleEndian(f: Uint8Array, at: number, size: number): number {
  let v = 0;
  for (let i = size - 1; i >= 0; i--) v = v * 256 + f[at + i]!;
  return v;
}
export const bit = (byte: number, n: number): boolean => ((byte >> n) & 1) === 1;
