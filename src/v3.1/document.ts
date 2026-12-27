// The invoices, bills and credits. What is mapped, and the pages it was written from, are in
// map/document.ts, and the writes are in document-writes.ts. Each type is on two paths: its own, and the one of the quick entries, which holds
// invoices and credits of one line, and the opening balances of contacts. The id says which.

import { Bill, CreditNote, Invoice, VendorCredit } from '@billfold/server';
import { ok } from '@billfold/server/connector';
import type { HandlerOf } from '@billfold/server/connector';
import type { z } from 'zod';
import { amountsIn } from './map/amount';
import { present } from './map/common';
import type { Mapped } from './map/common';
import { Document, documentFrom } from './map/document';
import { usesIn } from './map/use';
import type { Allocation, Side } from './map/use';
import { purchaseWrites, salesWrites } from './document-writes';
import { getOf, namedReads } from './reads';
import type { Get, Reads, Source, Target } from './reads';
import { WITH_TRACKING, withTracking } from './tracked';
import { allocationsOf } from './use';

/** One path that holds documents. */
interface Kind {
  /** What the ids start with. */
  readonly name: string;
  readonly path: string;
  readonly isCredit: boolean;
  readonly side: Side;
}

/** Whether a part of a credit was used. */
const isUsed = ({
  total_amount: total,
  outstanding_amount: left,
}: Document): boolean => Number(left) < Number(total);

const allocationFields = (
  document: Document,
  allocations: readonly Allocation[],
  side: Side,
): object => ({
  allocations: allocations
    .flatMap(one => usesIn(one, amountsIn(document.currency.id), side))
    .filter(({ by }) => by === document.id)
    .map(({ documentId, amount, date }) => ({ documentId, amount, date })),
});

type MapWith<R> = (document: Document, rest: object) => Mapped<R>;
type Complete<R> = Target<Document, R>['complete'];

const owedWith =
  <R>(mapWith: MapWith<R>): Complete<R> =>
  async (_ctx, documents) =>
    await Promise.resolve(
      ok(
        documents.map(document =>
          mapWith(document, present({ dueDate: document.due_date })),
        ),
      ),
    );

const creditsWith =
  <R>(mapWith: MapWith<R>, side: Side): Complete<R> =>
  async (ctx, documents) => {
    const used = documents.filter(document => isUsed(document));
    const allocations = await allocationsOf(
      ctx,
      new Set(used.map(({ contact }) => contact.id)),
    );
    return allocations.ok
      ? ok(
          documents.map(document =>
            mapWith(
              document,
              allocationFields(document, allocations.value, side),
            ),
          ),
        )
      : allocations;
  };

const targetOf = <R>(
  { name, path, isCredit, side }: Kind,
  schema: z.ZodType<R>,
): Target<Document, R> => {
  const mapWith = (document: Document, rest: object): Mapped<R> =>
    schema.safeParse({ ...documentFrom(document, name), ...rest }).data;
  const source: Source<Document> = {
    path,
    type: name,
    schema: Document,
    one: WITH_TRACKING,
  };
  return {
    source,
    fill: withTracking(source, document => [
      ...(document.invoice_lines ?? []),
      ...(document.credit_note_lines ?? []),
    ]),
    isOne: ({ quick_entry_type: type }) =>
      typeof type?.id !== 'string' || (type.id === 'CREDIT_NOTE') === isCredit,
    complete: isCredit ? creditsWith(mapWith, side) : owedWith(mapWith),
  };
};

/** The path of the documents, and the one of the quick entries. */
interface Paths {
  readonly name: string;
  readonly path: string;
  readonly quick: string;
  readonly isCredit: boolean;
  readonly side: Side;
}

const documentsOf = <R>(
  { quick, ...own }: Paths,
  schema: z.ZodType<R>,
): { readonly reads: Reads<R>; readonly get: Get<R> } => {
  const target = targetOf(own, schema);
  const entries = targetOf({ ...own, name: 'quick', path: quick }, schema);
  return {
    reads: namedReads([
      [own.name, target],
      ['quick', entries],
    ]),
    get: getOf(target),
  };
};

const INVOICES = documentsOf(
  {
    name: 'invoice',
    path: 'sales_invoices',
    quick: 'sales_quick_entries',
    isCredit: false,
    side: 'customer',
  },
  Invoice,
);
const CREDIT_NOTES = documentsOf(
  {
    name: 'credit',
    path: 'sales_credit_notes',
    quick: 'sales_quick_entries',
    isCredit: true,
    side: 'customer',
  },
  CreditNote,
);
const BILLS = documentsOf(
  {
    name: 'bill',
    path: 'purchase_invoices',
    quick: 'purchase_quick_entries',
    isCredit: false,
    side: 'vendor',
  },
  Bill,
);
const VENDOR_CREDITS = documentsOf(
  {
    name: 'credit',
    path: 'purchase_credit_notes',
    quick: 'purchase_quick_entries',
    isCredit: true,
    side: 'vendor',
  },
  VendorCredit,
);

export const invoices = {
  ...INVOICES.reads,
  ...salesWrites({
    name: 'invoice',
    place: {
      path: 'sales_invoices',
      type: 'invoice',
      root: 'sales_invoice',
      lines: 'invoice_lines',
    },
    get: INVOICES.get,
  }),
} satisfies HandlerOf<'invoice'>;

export const creditNotes = {
  ...CREDIT_NOTES.reads,
  ...salesWrites({
    name: 'credit',
    place: {
      path: 'sales_credit_notes',
      type: 'credit_note',
      root: 'sales_credit_note',
      lines: 'credit_note_lines',
    },
    get: CREDIT_NOTES.get,
  }),
} satisfies HandlerOf<'credit_note'>;

export const bills = {
  ...BILLS.reads,
  ...purchaseWrites({
    name: 'bill',
    place: {
      path: 'purchase_invoices',
      type: 'bill',
      root: 'purchase_invoice',
      lines: 'invoice_lines',
    },
    get: BILLS.get,
  }),
} satisfies HandlerOf<'bill'>;

export const vendorCredits = {
  ...VENDOR_CREDITS.reads,
  ...purchaseWrites({
    name: 'credit',
    place: {
      path: 'purchase_credit_notes',
      type: 'vendor_credit',
      root: 'purchase_credit_note',
      lines: 'credit_note_lines',
    },
    get: VENDOR_CREDITS.get,
  }),
} satisfies HandlerOf<'vendor_credit'>;
