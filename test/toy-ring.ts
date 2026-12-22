import { Session } from '../src/core/session';
import type { RingDefinition } from '../src/rings/types';

/** The smallest possible ring with its own protocol: one-byte messages, `01` asks for the battery. */
export const toy: RingDefinition = {
  id: 'toy', label: 'Toy ring', tested: false, names: ['Toy'],
  bluetooth: { service: 'toy-service', write: 'out', notify: 'in' },
  isReadOnly: (f) => f.length === 1 && f[0] === 1,
  open(transport) {
    const session = new Session(transport, { split: (v) => [v], isValid: (f) => f.length === 1, acknowledges: () => null });
    return {
      get onPacket() { return session.onPacket; },
      set onPacket(l) { session.onPacket = l; },
      battery: () => session.exclusive(() => session.request(new Uint8Array([1]), 100, (f) => ({ percent: f[0]!, charging: false, millivolts: null }))),
      close: async () => session.close(),
    };
  },
};
