// Finds the ledger accounts of the bank accounts, from the OpenAPI definition of Bank Accounts (read
// 2026-12-27), under https://developer.sage.com/accounting/apis/sagebusinesscloudaccounting/3.1.0/accounting/groups/banking/
// A business has few bank accounts, so all of them are read.

import { ok } from '@billfold/server/connector';
import type { CallContext, Result } from '@billfold/server/connector';
import { z } from 'zod';
import { Ref } from './map/common';
import { allOf } from './reads';

const Bank = z.object({ id: z.string(), ledger_account: Ref });

export interface BankAccount {
  readonly id: string;
  /** The id of its ledger account. */
  readonly account: string | undefined;
}

export async function bankAccounts(
  ctx: CallContext,
): Promise<Result<readonly BankAccount[]>> {
  const found = await allOf(ctx, {
    path: 'bank_accounts',
    type: 'bank_account',
    schema: Bank,
  });
  return found.ok
    ? ok(
        found.value.map(({ id, ledger_account: account }) => ({
          id,
          account: account?.id,
        })),
      )
    : found;
}
