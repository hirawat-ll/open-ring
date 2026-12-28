import { guard, type Transport } from '../core/transport';
import { boatActive } from './colmi';
import { sr09, unlisted } from './nexring';
import type { Ring, RingDefinition } from './types';

/** Every ring the app knows. To add one, see docs/ADDING_A_RING.md. */
export const rings: readonly RingDefinition[] = [sr09, boatActive, unlisted];

export const ringById = (id: string): RingDefinition | undefined => rings.find((r) => r.id === id);

/** Always open rings through here: it puts the guard between the ring's code and the radio. Only reads pass, plus a tested ring's history erase. */
export const openRing = (definition: RingDefinition, transport: Transport): Ring =>
  definition.open(guard(transport, (frame) => definition.isReadOnly(frame) || (definition.isHistoryErase?.(frame) ?? false)));
