import type { Transport } from './client';
import { CHARACTERISTIC, SERVICE } from './protocol';

export const isSupported = (): boolean => typeof navigator !== 'undefined' && 'bluetooth' in navigator;

/** Must be called from a click: the browser shows its own device picker. */
export async function connect(anyName = false): Promise<{ transport: Transport; name: string }> {
  const device = await navigator.bluetooth.requestDevice(
    anyName
      ? { acceptAllDevices: true, optionalServices: [SERVICE] }
      : { filters: [{ namePrefix: 'SR09' }], optionalServices: [SERVICE] },
  );
  if (!device.gatt) throw new Error('This device does not accept connections.');
  const gatt = device.gatt;
  try {
    const server = await gatt.connect();
    const service = await server.getPrimaryService(SERVICE);
    const characteristic = await service.getCharacteristic(CHARACTERISTIC);
    const transport: Transport = {
      write: (frame) => characteristic.writeValueWithResponse(frame),
      onData: (listener) => characteristic.addEventListener('characteristicvaluechanged', () => {
        const v = characteristic.value;
        if (v) listener(new Uint8Array(v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength)));
      }),
      onClose: (listener) => device.addEventListener('gattserverdisconnected', listener, { once: true }),
      close: () => gatt.disconnect(),
    };
    await characteristic.startNotifications();
    return { transport, name: device.name ?? 'Ring' };
  } catch (e) {
    gatt.disconnect();
    throw e;
  }
}
