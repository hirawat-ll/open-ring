import { afterEach, describe, expect, it, vi } from 'vitest';
import { connect } from '../../src/core/bluetooth';
import { openRing, rings } from '../../src/rings';
import { sr09, unlisted } from '../../src/rings/nexring';
import { toy } from '../toy-ring';

/** Just enough Web Bluetooth to connect to one device. */
class Characteristic extends EventTarget {
  value?: DataView; properties = { write: true }; written: number[][] = [];
  constructor(private answer?: (sent: Uint8Array) => number[]) { super(); }
  startNotifications = vi.fn(async () => this);
  writeValueWithResponse = async (f: Uint8Array) => { this.written.push([...f]); if (this.answer) other.push(this.answer(f)); };
  writeValueWithoutResponse = this.writeValueWithResponse;
  push(bytes: number[]) { this.value = new DataView(new Uint8Array(bytes).buffer); this.dispatchEvent(new Event('characteristicvaluechanged')); }
}
let other: Characteristic;
function device(name: string | undefined, services: Record<string, Record<string, Characteristic>>) {
  const d = Object.assign(new EventTarget(), { name, gatt: {
    disconnect: vi.fn(),
    connect: async () => ({ getPrimaryService: async (id: string | number) => {
      const s = services[String(id)];
      if (!s) throw new DOMException('No service', 'NotFoundError');
      return { getCharacteristic: async (c: string | number) => s[String(c)] };
    } }),
  } });
  const requestDevice = vi.fn(async (_: unknown) => d);
  vi.stubGlobal('navigator', { bluetooth: { requestDevice } });
  return { d, requestDevice };
}
afterEach(() => vi.unstubAllGlobals());
const nexring = () => ({ [0x1822]: { [0x66fe]: new Characteristic() } });

describe('connect', () => {
  it('asks the browser for every known name', async () => {
    const { requestDevice } = device('SR09_0001', nexring());
    expect((await connect([sr09, unlisted, toy])).definition).toBe(sr09);
    expect(requestDevice).toHaveBeenCalledWith({ filters: [{ namePrefix: 'SR09' }, { namePrefix: 'Toy' }], optionalServices: [0x1822, 'toy-service'] });
  });
  it('treats an unknown name with a known service as untested', async () => {
    const { requestDevice } = device('Mystery', nexring());
    const link = await connect(rings, true);
    expect(link.definition).toBe(unlisted);
    expect(link.definition.tested).toBe(false);
    expect(requestDevice.mock.calls[0]![0]).toMatchObject({ acceptAllDevices: true });
  });
  it('explains a device it cannot read, and lets go of it', async () => {
    const { d } = device(undefined, {});
    await expect(connect(rings, true)).rejects.toThrow("can't read this device");
    expect(d.gatt.disconnect).toHaveBeenCalled();
  });
  it('runs a ring with a different protocol without touching the app', async () => {
    other = new Characteristic(); const out = new Characteristic(() => [0x42]);
    device('Toy 1', { 'toy-service': { out, in: other } });
    const link = await connect([...rings, toy]);
    const ring = openRing(link.definition, link.transport);
    expect(await ring.battery!()).toEqual({ percent: 66, charging: false, millivolts: null });
    expect(ring.history).toBeUndefined();
    expect(out.written).toEqual([[1]]);
  });
});
