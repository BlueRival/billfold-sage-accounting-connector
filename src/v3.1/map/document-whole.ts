// A document as the body that says the same again. A change of a document "cannot simply make a PUT request
// using just the lines you wish to change but need to specify everything that is correct also", says
// https://developer.sage.com/accounting/docs/v1.0.0/guides/learning/key-concepts/line-items (read
// 2026-12-27). So a change sends all that a document says and a PUT takes, with the changes in it. The names
// are from the definitions of the PUT of each path. What the system works out, such as totals, is left out.
// So is the number: the system gave it, and with its prefix it could be read twice.

import { z } from 'zod';
import type { Body } from './body';
import { Ref } from './common';
import { Categories } from './tracking';

/** A document with every field that the API gives. */
export type Whole = Body;
export const Whole: z.ZodType<Whole> = z.record(z.string(), z.json());

const HEAD = [
  'contact_id',
  'date',
  'due_date',
  'reference',
  'vendor_reference',
  'notes',
  'terms_and_conditions',
  'vat_reverse_charge',
  'destination_consignment',
  'postponed_accounting',
  'vat_exempt_consignment',
  'shipping_net_amount',
  'shipping_tax_rate_id',
  'shipping_tax_amount',
  'original_quote_estimate_id',
  'tax_address_region_id',
  'delivery_performance_date',
];
const ADDRESS = [
  'address_line_1',
  'address_line_2',
  'city',
  'postal_code',
  'region',
  'country_id',
  'country_group_id',
  'address_type_id',
];
const LINE = [
  'description',
  'ledger_account_id',
  'product_id',
  'service_id',
  'trade_of_asset',
  'is_purchase_for_resale',
  'quantity',
  'unit_price',
  'unit_price_includes_tax',
  'discount_amount',
  'tax_rate_id',
  'tax_amount',
  'gst_amount',
  'pst_amount',
  'tax_recoverable',
  'eu_goods_services_type_id',
  'eu_sales_description_id',
];

/** The fields with these names. A name that ends in `_id` is the id of the record that a field names. */
const again = (record: Whole, names: readonly string[]): Body =>
  Object.fromEntries(
    names.flatMap(name => {
      const value = name.endsWith('_id')
        ? Ref.safeParse(record[name.slice(0, -'_id'.length)]).data?.id
        : record[name];
      return value === undefined || value === null ? [] : [[name, value]];
    }),
  );

const lineAgain = (line: Whole): Body => ({
  ...again(line, LINE),
  analysis_type_categories: (
    Categories.safeParse(line['analysis_type_categories']).data ?? []
  ).map(({ id }) => id),
});

const Lines = z.array(Whole).readonly();

// Amounts that are held back for the tax office. A change cannot say them again for sure.
const HELD = [
  'cis_applicable_amount',
  'total_after_cis_deduction',
  'withholding_tax_amount',
];

/** Whether the document has amounts that a change would lose. */
export const isHeld = (record: Whole): boolean =>
  record['is_cis'] === true ||
  HELD.some(name => Number(record[name] ?? 0) !== 0);

/** The head of the document. */
export const headAgain = (record: Whole): Body => again(record, HEAD);

/** The addresses that the document has of its own. */
export const addressesAgain = (record: Whole): Body =>
  Object.fromEntries(
    ['main_address', 'delivery_address'].flatMap(name => {
      const address = Whole.safeParse(record[name]).data;
      return address === undefined ? [] : [[name, again(address, ADDRESS)]];
    }),
  );

/** The lines under this name, or nothing when they cannot be read. */
export function linesAgain(record: Whole, name: string): Body | undefined {
  const lines = Lines.safeParse(record[name]).data;
  return lines === undefined
    ? undefined
    : { [name]: lines.map(line => lineAgain(line)) };
}
