import type { RingDefinition } from '../types';
import { ColmiRing } from './client';
import { NOTIFY, SERVICE, WRITE, isReadOnly } from './protocol';

/** Rings that speak the protocol in docs/COLMI.md. */
const family = {
  bluetooth: { service: SERVICE, write: WRITE, notify: NOTIFY },
  isReadOnly,
  open: (transport) => new ColmiRing(transport),
} satisfies Partial<RingDefinition>;

/** Not marked as tested: battery, steps and stored heart rates were read from a real ring, but no live heart rate yet, and nothing was compared with the official app. */
export const boatActive: RingDefinition = { ...family, id: 'boat-ring-active', label: 'boAt Smart Ring Active', tested: false, names: ['boAtring Active'] };
