import type { RingDefinition } from '../types';
import { ClearableNexRing, NexRing } from './client';
import { aaboRing } from './official-app';
import { CHARACTERISTIC, SERVICE, isHistoryErase, isReadOnly } from './protocol';

/** Rings that speak the protocol in docs/PROTOCOL.md. A new model usually only needs an entry here. */
const family = {
  bluetooth: { service: SERVICE, write: CHARACTERISTIC, notify: CHARACTERISTIC },
  isReadOnly,
  open: (transport) => new NexRing(transport),
} satisfies Partial<RingDefinition>;

export const sr09: RingDefinition = {
  ...family, id: 'sr09', label: 'aaboRing Plus (SR09)', tested: true, names: ['SR09'], officialApp: aaboRing,
  isHistoryErase, open: (transport) => new ClearableNexRing(transport),
};

/** Any other ring with the same Bluetooth service, reached through "My ring isn't listed". Its history is never erased. */
export const unlisted: RingDefinition = { ...family, id: 'nexring-unlisted', label: 'Unlisted ring', tested: false, names: [] };
