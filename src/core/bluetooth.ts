import type { RingDefinition } from '../rings/types';
import { RingError, type Transport } from './transport';

export const isSupported = (): boolean => typeof navigator !== 'undefined' && 'bluetooth' in navigator;

export interface Link {
  transport: Transport;
  name: string;
  /** The browser's own id for this device, for rings that don't say who they are. */
  id: string;
  definition: RingDefinition;
}

/** Best match first: rings whose name fits, then the fallbacks that have no names. */
export function candidates(name: string, rings: readonly RingDefinition[]): RingDefinition[] {
  return [...rings.filter((r) => r.names.some((n) => name.startsWith(n))), ...rings.filter((r) => r.names.length === 0)];
}

/** Must be called from a click: the browser shows its own device picker. */
export async function connect(rings: readonly RingDefinition[], anyName = false): Promise<Link> {
  const optionalServices = [...new Set(rings.map((r) => r.bluetooth.service))];
  const device = await navigator.bluetooth.requestDevice(
    anyName
      ? { acceptAllDevices: true, optionalServices }
      : { filters: rings.flatMap((r) => r.names).map((namePrefix) => ({ namePrefix })), optionalServices },
  );
  if (!device.gatt) throw new RingError('This device does not accept connections.');
  const gatt = device.gatt;
  const name = device.name ?? 'Ring';
  try {
    const server = await gatt.connect();
    for (const definition of candidates(name, rings)) {
      const { service: id, write, notify } = definition.bluetooth;
      const service = await server.getPrimaryService(id).catch((e: unknown) => {
        if (e instanceof DOMException && e.name === 'NotFoundError') return null;
        throw e;
      });
      if (service) return { transport: await open(device, gatt, service, write, notify), name, id: device.id, definition };
    }
    throw new RingError("open-ring can't read this device yet. If it is a smart ring, the project's guide explains how to add it.");
  } catch (e) {
    gatt.disconnect();
    throw e;
  }
}

async function open(
  device: BluetoothDevice, gatt: BluetoothRemoteGATTServer, service: BluetoothRemoteGATTService,
  writeId: BluetoothCharacteristicUUID, notifyId: BluetoothCharacteristicUUID,
): Promise<Transport> {
  const output = await service.getCharacteristic(writeId);
  const input = notifyId === writeId ? output : await service.getCharacteristic(notifyId);
  await input.startNotifications();
  return {
    write: (frame) => (output.properties.write ? output.writeValueWithResponse(frame) : output.writeValueWithoutResponse(frame)),
    onData: (listener) => input.addEventListener('characteristicvaluechanged', () => {
      const v = input.value;
      if (v) listener(new Uint8Array(v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength)));
    }),
    onClose: (listener) => device.addEventListener('gattserverdisconnected', listener, { once: true }),
    close: () => gatt.disconnect(),
  };
}
