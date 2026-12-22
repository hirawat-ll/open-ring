import type { Transport } from '../src/client';
import { checksum } from '../src/protocol';

/** Builds a frame from the start of its bytes; fills the rest and the checksum. */
export function frame(hex: string): Uint8Array {
  const f = new Uint8Array(20);
  f.set(hex.trim().split(/\s+/).map((h) => parseInt(h, 16)));
  f[19] = checksum(f);
  return f;
}

/** A scripted ring. `replies` maps a command byte to the frames it answers with. */
export class FakeRing implements Transport {
  sent: Uint8Array[] = [];
  private data: (v: Uint8Array) => void = () => {};
  private closed: () => void = () => {};
  constructor(public replies: Record<number, (f: Uint8Array) => Uint8Array[]> = {}) {}
  async write(f: Uint8Array): Promise<void> {
    this.sent.push(f);
    const out = this.replies[f[1]!]?.(f) ?? [];
    queueMicrotask(() => out.forEach((r) => this.data(r)));
  }
  push(v: Uint8Array): void { this.data(v); }
  drop(): void { this.closed(); }
  onData(l: (v: Uint8Array) => void): void { this.data = l; }
  onClose(l: () => void): void { this.closed = l; }
  close(): void { this.drop(); }
}
