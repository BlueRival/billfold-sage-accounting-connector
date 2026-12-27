// Reads, creates and changes the ledger accounts. Written from (read 2026-12-27):
// - the OpenAPI definition of Ledger Accounts, under
//   https://developer.sage.com/accounting/apis/sagebusinesscloudaccounting/3.1.0/accounting/groups/chart-of-accounts/
// - https://developer.sage.com/accounting/docs/v1.0.0/guides/learning/key-concepts/journals (a code is
//   shown with four digits, for example 0001, and is a number in the record)
// - an answer of /ledger_account_types in Sage's developer community, topic 358 (the types). The manual
//   does not list them, so a real business has to confirm them. An unknown type fails the read.
// An account that is not in the chart is archived. The API has no delete of an account.
// A new account of a bank belongs to a bank account, and those that customers and vendors owe or are owed
// are the system's own, so an account of these types is not made here. The manual requires a second name
// to show, which gets the same text.

import { Account } from '@billfold/server';
import type { AccountType } from '@billfold/server';
import type { HandlerOf } from '@billfold/server/connector';
import { z } from 'zod';
import { Meta, Ref, metaOf, present } from './map/common';
import type { Mapped } from './map/common';
import { given } from './map/body';
import { each, getOf, readsOf } from './reads';
import type { Target } from './reads';
import { changeOne, createOne, refused } from './writes';

const TYPES: Readonly<Record<string, AccountType>> = {
  BANK: 'bank',
  CURRENT_ASSETS: 'current_asset',
  FIXED_ASSETS: 'fixed_asset',
  FUTURE_ASSETS: 'non_current_asset',
  CURRENT_LIABILITY: 'current_liability',
  FUTURE_LIABILITY: 'non_current_liability',
  LINE_OF_CREDIT: 'current_liability',
  EQUITY: 'equity',
  SALES: 'income',
  OTHER_INCOME: 'other_income',
  DIRECT_EXPENSES: 'cost_of_sales',
  OVERHEADS: 'expense',
  DEPRECIATION: 'expense',
};

const LedgerAccount = z.object({
  ...Meta,
  name: z.string(),
  nominal_code: z.int().nullish(),
  included_in_chart: z.boolean(),
  ledger_account_type: z.object({ id: z.string() }),
  tax_rate: Ref,
});
type LedgerAccount = z.infer<typeof LedgerAccount>;

const CODE_DIGITS = 4;

const accountFrom = (record: LedgerAccount): Mapped<Account> =>
  Account.safeParse(
    present({
      ...metaOf(record),
      status: record.included_in_chart ? 'active' : 'archived',
      code: record.nominal_code?.toString().padStart(CODE_DIGITS, '0'),
      name: record.name,
      type: TYPES[record.ledger_account_type.id],
      taxRateId: record.tax_rate?.id,
    }),
  ).data;

export const ACCOUNTS: Target<LedgerAccount, Account> = {
  source: { path: 'ledger_accounts', type: 'account', schema: LedgerAccount },
  queryOf: ({ includeArchived }) => ({
    show_included_in_chart: includeArchived === true ? undefined : 'true',
  }),
  complete: each(accountFrom),
};

const NEW: Readonly<Partial<Record<AccountType, string>>> = {
  current_asset: 'CURRENT_ASSETS',
  fixed_asset: 'FIXED_ASSETS',
  non_current_asset: 'FUTURE_ASSETS',
  current_liability: 'CURRENT_LIABILITY',
  non_current_liability: 'FUTURE_LIABILITY',
  equity: 'EQUITY',
  income: 'SALES',
  other_income: 'OTHER_INCOME',
  cost_of_sales: 'DIRECT_EXPENSES',
  expense: 'OVERHEADS',
};
export const NEW_TYPES = Object.keys(NEW);

const PLACE = { ...ACCOUNTS.source, root: 'ledger_account' };
const get = getOf(ACCOUNTS);

// The form in which a code is read, so that one that is written reads back the same.
const isCode = (code = ''): boolean =>
  /^(?!0000$)(?:[0-9]{4}|[1-9][0-9]{4,7})$/.test(code);
const NO_CODE = refused(
  'code',
  'A code has 4 to 8 digits, such as 0030. One with more than 4 does not start with 0.',
);

export const accounts = {
  ...readsOf(ACCOUNTS),
  create: async (ctx, { code, name, type, taxRateId }, options) =>
    isCode(code)
      ? await createOne(ctx, PLACE, {
          body: given({
            ledger_account_type_id: NEW[type],
            included_in_chart: true,
            name,
            display_name: name,
            nominal_code: Number(code),
            tax_rate_id: taxRateId,
          }),
          get,
          options,
        })
      : NO_CODE,
  update: async (ctx, id, { code, name, status, taxRateId }) =>
    code === undefined || isCode(code)
      ? await changeOne(ctx, PLACE, {
          id,
          body: given({
            included_in_chart:
              status === undefined ? undefined : status === 'active',
            name,
            display_name: name,
            nominal_code: code === undefined ? undefined : Number(code),
            tax_rate_id: taxRateId,
          }),
          get,
        })
      : NO_CODE,
} satisfies HandlerOf<'account'>;
