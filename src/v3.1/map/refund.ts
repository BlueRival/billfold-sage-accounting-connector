// Maps contact payments of the types CUSTOMER_REFUND and VENDOR_REFUND to unified refunds. Written from (read
// 2026-12-27) the same pages as payment.ts, and
// https://developer.sage.com/accounting/docs/v1.0.0/guides/learning/key-concepts/banking:
// - a refund pays back credit notes and payments on account, which it names as its allocated artefacts. "It is
//   not possible to create a customer refund without allocating it";
// - a payment on account has an id of its own, and the refund does not say of which payment it is. The payments
//   of the contact say it.

import { amountsIn, homeRate, sum } from './amount';
import type { Amount } from './amount';
import { metaOf, present } from './common';
import type { Paid } from './payment';
import { documentIdOf } from './use';
import type { Artefact } from './use';

/** The names of what a refund can pay back, for one side of the business. */
export interface RefundRole {
  readonly credit: 'credit_note' | 'vendor_credit';
  readonly payment: 'payment' | 'bill_payment';
}

/** A refund with everything that was read for it. */
export interface RefundParts {
  readonly paid: Paid;
  /** The payments of its contact. */
  readonly payments: readonly Paid[];
  /** The id of the ledger account of its bank account. */
  readonly account: string | undefined;
}

/** Whether a refund may name a payment on account, which only the payments of the contact explain. */
export const namesPayment = ({ allocated_artefacts: parts }: Paid): boolean =>
  (parts ?? []).some(part => documentIdOf(part) === undefined);

const isCredit = (id: string): boolean =>
  id.startsWith('credit:') || id.startsWith('quick:');

/** The record that a part pays back, or nothing when it is none that a refund can name. */
function paidBack(
  part: Artefact,
  { payments }: RefundParts,
  { credit, payment }: RefundRole,
): readonly [string, string] | undefined {
  const documentId = documentIdOf(part);
  if (documentId !== undefined) {
    return isCredit(documentId) ? [credit, documentId] : undefined;
  }
  const found = payments.find(
    ({ payment_on_account: rest }) => rest?.id === part.artefact.id,
  );
  return found === undefined ? undefined : [payment, found.id];
}

const allocationsOf = (parts: RefundParts, amount: Amount, role: RefundRole) =>
  (parts.paid.allocated_artefacts ?? []).flatMap(part => {
    const [documentType, documentId] = paidBack(part, parts, role) ?? [];
    const value = Math.abs(amount(part.amount));
    return documentType === undefined || value === 0
      ? []
      : [{ documentType, documentId, amount: value }];
  });

/** The fields of the unified refund. */
export function refundFrom(parts: RefundParts, role: RefundRole): object {
  const { paid, account } = parts;
  const amount = amountsIn(paid.currency.id);
  const total = amount(paid.total_amount);
  const allocations = allocationsOf(parts, amount, role);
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
    amount: total,
    accountId: account,
    reference: paid.reference,
    allocations,
    unallocated: total - sum(allocations.map(one => one.amount)),
  });
}
