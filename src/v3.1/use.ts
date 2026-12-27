// Reads what credits and payments on account were used for. A record does not say it, so the allocations
// of its contact are read, once for each contact of a page that has a credit in use.

import { ok } from '@billfold/server/connector';
import type { CallContext, Result } from '@billfold/server/connector';
import { Allocation } from './map/use';
import { allOf } from './reads';
import type { Source } from './reads';

const ALLOCATIONS: Source<Allocation> = {
  path: 'contact_allocations',
  type: 'contact_allocation',
  schema: Allocation,
};

/** The allocations of these contacts. */
export async function allocationsOf(
  ctx: CallContext,
  contacts: ReadonlySet<string>,
): Promise<Result<readonly Allocation[]>> {
  const all: Allocation[] = [];
  for (const contact of contacts) {
    const found = await allOf(ctx, ALLOCATIONS, { contact_id: contact });
    if (!found.ok) {
      return found;
    }
    all.push(...found.value);
  }
  return ok(all);
}
