import type { Account } from './account';
import type { HistoryResult, Ring } from './rings/types';

export interface CleanUp {
  /** What to tell the person. Empty if there is nothing to add. */
  text: string;
  /** The erase was sent, whether or not the ring confirmed it. */
  erased: boolean;
}

/**
 * Erases the ring's stored history, but only while the account proves it holds every reading just copied.
 * Anything short of proof leaves the ring alone.
 */
export async function cleanUp(client: Ring, account: Account | null, ring: string, { records, complete }: HistoryResult): Promise<CleanUp> {
  const said = (text: string, erased = false): CleanUp => ({ text, erased });
  // An unfinished copy already comes with its own advice.
  if (!records.length || !complete) return said('');
  const kept = said('The ring still has its copy.');
  if (!client.clearHistory || !account) return kept;
  let proof = 'signed-out' as 'held' | 'missing' | 'signed-out';
  try {
    // The ring's turn comes first and the account's lock second, so nothing can delete the saved copy between the check and the erase.
    const outcome = await client.clearHistory(records, async (erase) => { proof = await account.whileHeld(ring, records, erase); });
    switch (outcome) {
      case 'cleared': return said('The ring was cleared to make room.', true);
      case 'kept': return said('The ring was asked to clear its history but still has it.', true);
      case 'unconfirmed': return said("The ring didn't confirm that it cleared its history. Your account has a copy.", true);
      case 'changed': return said('The ring has recorded more since, so it was not cleared. That happens next time you copy.');
      case 'empty': return said('');
      case 'refused': return proof === 'missing' ? said('Your account is missing some of these readings, so the ring keeps its copy.') : kept;
    }
  } catch { return kept; }
}
