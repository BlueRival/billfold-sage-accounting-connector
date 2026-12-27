// What the allocations of a contact say about each credit and payment. Written from (read 2026-12-27):
// - the OpenAPI definition of Contact Allocations, under
//   https://developer.sage.com/accounting/apis/sagebusinesscloudaccounting/3.1.0/accounting/groups/contact-transactions/
// - https://developer.sage.com/accounting/docs/v1.0.0/guides/learning/key-concepts/payments-and-receipts
//   (for a customer, what is owed is above zero, and a credit or a payment on account "needs to be signed
//   with a minus")
// - https://developer.sage.com/accounting/docs/v1.0.0/guides/learning/key-concepts/invoicing ("for a vendor
//   allocation, it is the other way round")
// An allocation can hold several of both, and does not say which credit pays which document. They are
// matched in their order, which gives every one its right sum.

import { z } from 'zod';
import { sum } from './amount';
import type { Amount } from './amount';
import { Num } from './common';

/** A document or a payment in an allocation. Its path says which type of record it is. */
export const Artefact = z.object({
  artefact: z.object({ id: z.string(), $path: z.string() }),
  amount: Num,
});
export type Artefact = z.infer<typeof Artefact>;

export const Allocation = z.object({
  id: z.string(),
  date: z.string(),
  allocated_artefacts: z.array(Artefact).readonly(),
});
export type Allocation = z.infer<typeof Allocation>;

/** A part of a document that a credit or a payment pays. */
export interface Use {
  /** The id of the credit, or of the payment on account. */
  readonly by: string;
  readonly documentId: string;
  readonly amount: number;
  readonly date: string;
}

// What the id of a record starts with, by the first part of its path.
const NAMES = Object.entries({
  sales_invoices: 'invoice',
  sales_credit_notes: 'credit',
  sales_quick_entries: 'quick',
  purchase_invoices: 'bill',
  purchase_credit_notes: 'credit',
  purchase_quick_entries: 'quick',
});

/** The unified id of a document, or nothing when the record is not a document. */
export function documentIdOf({ artefact }: Artefact): string | undefined {
  const [, name] =
    NAMES.find(([path]) => artefact.$path.startsWith(`/${path}/`)) ?? [];
  return name === undefined ? undefined : `${name}:${artefact.id}`;
}

/** Where a part lies when all the parts of its side are laid in a row. */
interface Span {
  readonly part: Artefact;
  readonly start: number;
  readonly end: number;
}

const spansOf = (
  parts: readonly Artefact[],
  amount: Amount,
): readonly Span[] => {
  const sizes = parts.map(part => Math.abs(amount(part.amount)));
  return parts.map((part, index) => ({
    part,
    start: sum(sizes.slice(0, index)),
    end: sum(sizes.slice(0, index + 1)),
  }));
};

/** Who the documents of an allocation are for. */
export type Side = 'customer' | 'vendor';

/** Matches the credits of one allocation with its documents. */
export function usesIn(
  { date, allocated_artefacts: parts }: Allocation,
  amount: Amount,
  side: Side,
): readonly Use[] {
  const sign = side === 'customer' ? 1 : -1;
  const owed = spansOf(
    parts.filter(part => amount(part.amount) * sign > 0),
    amount,
  );
  const credits = spansOf(
    parts.filter(part => amount(part.amount) * sign < 0),
    amount,
  );
  return credits.flatMap(credit =>
    owed.flatMap(document => {
      const documentId = documentIdOf(document.part);
      const used =
        Math.min(credit.end, document.end) -
        Math.max(credit.start, document.start);
      return used > 0 && documentId !== undefined
        ? [{ by: credit.part.artefact.id, documentId, amount: used, date }]
        : [];
    }),
  );
}
