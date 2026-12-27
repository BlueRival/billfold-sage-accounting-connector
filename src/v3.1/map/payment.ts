// Maps contact payments to unified payments. Written from (read 2026-12-27):
// - the OpenAPI definition of Contact Payments, under
//   https://developer.sage.com/accounting/apis/sagebusinesscloudaccounting/3.1.0/accounting/groups/contact-transactions/
// - https://developer.sage.com/accounting/docs/v1.0.0/guides/learning/key-concepts/payments-and-receipts
//
// - What a payment did not pay at once is its payment on account, a record with an id of its own. What
//   that was used for later is in the allocations of the contact.
// - A quick entry in a payment is a credit when its amount is below zero.
// - A payment is deleted and never voided, so every payment that is read is posted.

import { CurrencyCode } from '@billfold/server';
import { z } from 'zod';
import { amountsIn, homeRate } from './amount';
import type { Amount } from './amount';
import { Meta, Named, Num, Ref, Text, metaOf, present } from './common';
import { Artefact, documentIdOf, usesIn } from './use';
import type { Allocation, Side } from './use';

export const Paid = z.object({
  ...Meta,
  contact: Named,
  bank_account: Ref,
  date: z.string(),
  total_amount: Num,
  base_currency_total_amount: Num,
  currency: z.object({ id: CurrencyCode }),
  exchange_rate: Num,
  reference: Text,
  allocated_artefacts: z.array(Artefact).readonly().nullish(),
  payment_on_account: z
    .object({ id: z.string(), total_amount: Num, outstanding_amount: Num })
    .nullish(),
});
export type Paid = z.infer<typeof Paid>;

/** The names of what a payment can pay, for one side of the business. */
export interface PaidRole {
  readonly document: 'invoice' | 'bill';
  readonly credit: 'credit_note' | 'vendor_credit';
  readonly side: Side;
}

/** A payment with everything that was read for it. */
export interface PaidParts {
  readonly paid: Paid;
  readonly allocations: readonly Allocation[];
  /** The id of the ledger account of its bank account. */
  readonly account: string | undefined;
}

/** What the payment paid when it was made. */
const paidAtOnce = (
  { allocated_artefacts: parts }: Paid,
  amount: Amount,
  { document, credit }: PaidRole,
): readonly object[] =>
  (parts ?? []).flatMap(part => {
    const documentId = documentIdOf(part);
    const value = amount(part.amount);
    return documentId === undefined || value === 0
      ? []
      : [
          {
            documentType:
              value < 0 || documentId.startsWith('credit:') ? credit : document,
            documentId,
            amount: Math.abs(value),
          },
        ];
  });

/** What its payment on account paid later. */
const paidLater = (
  { paid, allocations }: PaidParts,
  amount: Amount,
  { document, side }: PaidRole,
): readonly object[] =>
  allocations
    .flatMap(one => usesIn(one, amount, side))
    .filter(({ by }) => by === paid.payment_on_account?.id)
    .map(use => ({
      documentType: document,
      documentId: use.documentId,
      amount: use.amount,
      date: use.date,
    }));

/** The fields of the unified payment. */
export function paymentFrom(parts: PaidParts, role: PaidRole): object {
  const { paid, account } = parts;
  const amount = amountsIn(paid.currency.id);
  return present({
    ...metaOf(paid),
    contactId: paid.contact.id,
    date: paid.date,
    status: 'posted',
    currency: paid.currency.id,
    exchangeRate: homeRate({
      rate: paid.exchange_rate,
      total: paid.total_amount,
      base: paid.base_currency_total_amount,
    }),
    amount: amount(paid.total_amount),
    accountId: account,
    reference: paid.reference,
    allocations: [
      ...paidAtOnce(paid, amount, role),
      ...paidLater(parts, amount, role),
    ],
    unallocated: amount(paid.payment_on_account?.outstanding_amount),
  });
}
