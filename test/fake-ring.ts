import type { Transport } from '../src/core/transport';

/** A scripted ring. `replies` maps a command to the frames it answers with. `command` finds it in a message: byte 1 unless you say otherwise. */
export class FakeRing implements Transport {
  sent: Uint8Array[] = [];
  private data: (v: Uint8Array) => void = () => {};
  private closed: () => void = () => {};
  constructor(public replies: Record<number, (f: Uint8Array) => Uint8Array[]> = {}, private command = (f: Uint8Array) => f[1]!) {}
  async write(f: Uint8Array): Promise<void> {
    this.sent.push(f);
    const out = this.replies[this.command(f)]?.(f) ?? [];
    queueMicrotask(() => out.forEach((r) => this.data(r)));
  }
  push(v: Uint8Array): void { this.data(v); }
  drop(): void { this.closed(); }
  onData(l: (v: Uint8Array) => void): void { this.data = l; }
  onClose(l: () => void): void { this.closed = l; }
  close(): void { this.drop(); }
}
