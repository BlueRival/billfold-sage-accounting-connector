// Maps journals and ledger entries. Written from (read 2026-12-27):
// - the OpenAPI definitions of Journals and Ledger Entries, under
//   https://developer.sage.com/accounting/apis/sagebusinesscloudaccounting/3.1.0/accounting/groups/
// - https://developer.sage.com/accounting/docs/v1.0.0/guides/learning/key-concepts/transactions
//   and .../key-concepts/banking (the types of transactions)
//
// - Both are in the currency of the company, and name none.
// - A line has a debit and a credit, one of them zero. An amount below zero is on the other side. A line
//   of zero moves nothing, and the unified journal line has none.
// - A journal is known by its reference, so that is its number.

import type { CurrencyCode, LedgerSource } from '@billfold/server';
import { z } from 'zod';
import { amountsIn } from './amount';
import { Meta, Named, Num, Ref, Text, metaOf, present } from './common';
import { Categories, trackingOf } from './tracking';

const Line = z.object({
  id: z.string(),
  ledger_account: Named,
  details: Text,
  debit: Num,
  credit: Num,
  analysis_type_categories: Categories,
});

export const Journal = z.object({
  ...Meta,
  deleted_at: Text,
  date: z.string(),
  reference: Text,
  description: Text,
  journal_lines: z.array(Line).readonly(),
});
export type Journal = z.infer<typeof Journal>;

export const Posting = z.object({
  id: z.string(),
  date: z.string(),
  debit: Num,
  credit: Num,
  ledger_account: Named,
  contact: Ref,
  description: Text,
  deleted: z.boolean().nullish(),
  transaction: z.object({ transaction_type: Ref }).nullish(),
});
export type Posting = z.infer<typeof Posting>;

const SOURCES: Readonly<Record<string, LedgerSource>> = {
  SALES_INVOICE: 'invoice',
  SALES_QUICK_ENTRY_INVOICE: 'invoice',
  CUSTOMER_OPENING_BALANCE_INVOICE: 'invoice',
  SALES_CREDIT_NOTE: 'credit_note',
  SALES_QUICK_ENTRY_CREDIT_NOTE: 'credit_note',
  CUSTOMER_OPENING_BALANCE_CREDIT_NOTE: 'credit_note',
  PURCHASE_INVOICE: 'bill',
  PURCHASE_QUICK_ENTRY_INVOICE: 'bill',
  VENDOR_OPENING_BALANCE_INVOICE: 'bill',
  PURCHASE_CREDIT_NOTE: 'vendor_credit',
  PURCHASE_QUICK_ENTRY_CREDIT_NOTE: 'vendor_credit',
  VENDOR_OPENING_BALANCE_CREDIT_NOTE: 'vendor_credit',
  CUSTOMER_RECEIPT: 'payment',
  VENDOR_PAYMENT: 'bill_payment',
  JOURNAL: 'journal_entry',
  OTHER_PAYMENT: 'bank_transaction',
  OTHER_RECEIPT: 'bank_transaction',
  OTHER_PAYMENT_REFUND: 'bank_transaction',
  OTHER_RECEIPT_REFUND: 'bank_transaction',
  BANK_PAYMENT: 'bank_transaction',
  BANK_RECEIPT: 'bank_transaction',
  BANK_TRANSFER: 'bank_transaction',
  BANK_OPENING_BALANCE: 'bank_transaction',
};

/** The side and the amount of a line. */
function movedBy(
  { debit, credit }: Pick<Posting, 'debit' | 'credit'>,
  home: CurrencyCode,
) {
  const amount = amountsIn(home);
  const moved = amount(debit) - amount(credit);
  return { side: moved < 0 ? 'credit' : 'debit', amount: Math.abs(moved) };
}

/** The fields of the unified journal entry. */
export const entryFrom = (journal: Journal, home: CurrencyCode): object =>
  present({
    ...metaOf(journal),
    number: journal.reference,
    date: journal.date,
    currency: home,
    memo: journal.description,
    status: typeof journal.deleted_at === 'string' ? 'void' : 'posted',
    lines: journal.journal_lines
      .map(line => ({ line, moved: movedBy(line, home) }))
      .filter(({ moved }) => moved.amount !== 0)
      .map(({ line, moved }) =>
        present({
          id: line.id,
          accountId: line.ledger_account.id,
          ...moved,
          description: line.details,
          tracking: trackingOf(line.analysis_type_categories),
        }),
      ),
  });

/** The fields of the unified ledger line. */
export function ledgerLineFrom(line: Posting, home: CurrencyCode): object {
  const { side, amount } = movedBy(line, home);
  return present({
    id: line.id,
    sourceType:
      SOURCES[line.transaction?.transaction_type?.id ?? ''] ?? 'other',
    date: line.date,
    accountId: line.ledger_account.id,
    side,
    amount,
    currency: home,
    homeAmount: amount,
    description: line.description,
    contactId: line.contact?.id,
    tracking: [],
  });
}
