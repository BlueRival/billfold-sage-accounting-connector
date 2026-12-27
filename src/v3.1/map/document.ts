// Maps invoices, credit notes and quick entries to unified documents. Written from (read 2026-12-27):
// - the OpenAPI definitions of Sales Invoices, Sales Credit Notes, Sales Quick Entries, Purchase
//   Invoices, Purchase Credit Notes and Purchase Quick Entries, under
//   https://developer.sage.com/accounting/apis/sagebusinesscloudaccounting/3.1.0/accounting/groups/
// - https://developer.sage.com/accounting/docs/v1.0.0/guides/learning/key-concepts/artefact-statuses
//   (a draft and a pro forma invoice "do not affect ledger balances")
// - https://developer.sage.com/accounting/docs/v1.0.0/guides/learning/key-concepts/line-items
//
// - The amounts of a credit are above zero.
// - A sale has a number that the system gives, and a reference. A purchase and a quick entry are known
//   by their reference, so that is their number, and the vendor's reference is the reference. The number
//   of a draft says only that it is a draft.
// - A quick entry has one line, and its fields are on the entry itself.
// - The shipping of a sale is an amount of the document. It is read as a line, without an id. The tax of
//   the document is its total less its lines, so the three always agree.
// - A line gives its amount without tax. A price that includes tax does not go with it, so it is left out.

import { CurrencyCode } from '@billfold/server';
import type { DocumentStatus } from '@billfold/server';
import { z } from 'zod';
import { amountsIn, homeRate, sum } from './amount';
import type { Amount } from './amount';
import {
  Meta,
  Named,
  Num,
  Ref,
  Text,
  decimalOf,
  metaOf,
  present,
} from './common';
import { Categories, trackingOf } from './tracking';

const Line = z.object({
  id: z.string().optional(),
  description: Text,
  product: z.object({ id: z.string(), $path: Text }).nullish(),
  service: Ref,
  ledger_account: Ref,
  quantity: Num,
  unit_price: Num,
  unit_price_includes_tax: z.boolean().nullish(),
  discount_percentage: Num,
  net_amount: Num,
  tax_rate: Ref,
  tax_amount: Num,
  analysis_type_categories: Categories,
});
type Line = z.infer<typeof Line>;

export const Document = z.object({
  ...Meta,
  contact: Named,
  date: z.string(),
  due_date: Text,
  invoice_number: Text,
  credit_note_number: Text,
  reference: Text,
  vendor_reference: Text,
  notes: Text,
  status: Named,
  currency: z.object({ id: CurrencyCode }),
  exchange_rate: Num,
  inverse_exchange_rate: Num,
  base_currency_total_amount: Num,
  total_amount: Num,
  outstanding_amount: Num,
  shipping_net_amount: Num,
  shipping_tax_rate: Ref,
  shipping_tax_amount: Num,
  invoice_lines: z.array(Line).readonly().nullish(),
  credit_note_lines: z.array(Line).readonly().nullish(),
  // The line of a quick entry.
  quick_entry_type: Ref,
  details: Text,
  ledger_account: Ref,
  net_amount: Num,
  tax_rate: Ref,
  tax_amount: Num,
  analysis_type_categories: Categories,
});
export type Document = z.infer<typeof Document>;

const STATUS: Readonly<Record<string, DocumentStatus>> = {
  DRAFT: 'draft',
  PRO_FORMA: 'draft',
  UNPAID: 'open',
  PART_PAID: 'open',
  DISPUTED: 'open',
  PAID: 'closed',
  VOID: 'void',
  DELETED: 'void',
};

/** The id of the product or the service of a line. */
function itemOf({ product, service }: Line): string | undefined {
  if (typeof product?.id === 'string') {
    const isStock = product.$path?.startsWith('/stock_items/') === true;
    return `${isStock ? 'stock' : 'product'}:${product.id}`;
  }
  return typeof service?.id === 'string' ? `service:${service.id}` : undefined;
}

const discountOf = (line: Line): string | undefined =>
  Number(line.discount_percentage ?? 0) === 0
    ? undefined
    : decimalOf(line.discount_percentage);

const lineFrom =
  (amount: Amount) =>
  (line: Line): object =>
    present({
      id: line.id,
      description: line.description,
      itemId: itemOf(line),
      accountId: line.ledger_account?.id,
      quantity: decimalOf(line.quantity),
      unitPrice:
        line.unit_price_includes_tax === true
          ? undefined
          : decimalOf(line.unit_price),
      discountPercent: discountOf(line),
      amount: amount(line.net_amount),
      ...(typeof line.tax_rate?.id === 'string'
        ? { taxRateId: line.tax_rate.id, taxAmount: amount(line.tax_amount) }
        : {}),
      tracking: trackingOf(line.analysis_type_categories),
    });

/** The lines of the document, with its shipping, or the one line that a quick entry is. */
function linesOf(document: Document): readonly Line[] {
  if (typeof document.quick_entry_type?.id === 'string') {
    const { id: _id, details: description, ...entry } = document;
    return [{ ...entry, description }].map(line => Line.parse(line));
  }
  const lines = document.invoice_lines ?? document.credit_note_lines ?? [];
  const shipping = document.shipping_net_amount;
  return Number(shipping ?? 0) === 0
    ? lines
    : [
        ...lines,
        Line.parse({
          net_amount: shipping,
          tax_rate: document.shipping_tax_rate,
          tax_amount: document.shipping_tax_amount,
        }),
      ];
}

/** What the document is known by. */
function namesOf(document: Document): object {
  const { reference, vendor_reference: vendor } = document;
  const own = document.invoice_number ?? document.credit_note_number;
  if (own === undefined || own === null) {
    return { number: reference, reference: vendor };
  }
  return {
    number: document.status.id === 'DRAFT' ? undefined : own,
    reference,
  };
}

function amountFields(document: Document): object {
  const amount = amountsIn(document.currency.id);
  const lines = linesOf(document);
  const subtotal = sum(lines.map(line => amount(line.net_amount)));
  const total = amount(document.total_amount);
  const taxTotal = total - subtotal;
  const isTaxed = lines.some(line => typeof line.tax_rate?.id === 'string');
  return {
    taxMode: isTaxed || taxTotal !== 0 ? 'exclusive' : 'none',
    lines: lines.map(line => lineFrom(amount)(line)),
    subtotal,
    taxTotal,
    total,
    balance: amount(document.outstanding_amount),
  };
}

/** The fields of the unified document, without what a credit was used for. */
export const documentFrom = (document: Document, name: string): object =>
  present({
    ...metaOf(document),
    id: `${name}:${document.id}`,
    ...namesOf(document),
    contactId: document.contact.id,
    issueDate: document.date,
    status: STATUS[document.status.id],
    currency: document.currency.id,
    exchangeRate: homeRate({
      rate: document.exchange_rate,
      inverse: document.inverse_exchange_rate,
      total: document.total_amount,
      base: document.base_currency_total_amount,
    }),
    memo: document.notes,
    ...amountFields(document),
  });
