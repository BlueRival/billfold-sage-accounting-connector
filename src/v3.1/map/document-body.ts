// The body of a write of a document. Written from the same pages as map/document.ts, and
// https://developer.sage.com/accounting/docs/v1.0.0/guides/learning/key-concepts/invoicing:
// - a line needs a description, an account, a quantity, a price and a tax rate. The application works
//   out the tax and rounds it "to two decimal places", for each line on its own;
// - a discount is an amount and never a percentage, and only a sale has one. It is what the price of the
//   line has more than its amount. Whether the net amount is before or after it is not said, so the net
//   amount is not sent;
// - "Please send decimal values as strings".

import type { CurrencyCode, DocumentLineWrite } from '@billfold/server';
import { amountText, given, idIn } from './body';
import type { Body } from './body';
import { withoutZeros } from './common';

/** What the lines of one document need. */
export interface LineSetting {
  readonly currency: CurrencyCode;
  /** The percentages of the tax rates, by their ids. */
  readonly rates: ReadonlyMap<string, number>;
}

/** Why a line cannot be written. */
export interface LineFault {
  readonly path: string;
  readonly message: string;
}

const HUNDRED = 100;
const PRICE_DIGITS = 10;

/** Rounds to a whole number, a half away from zero, whatever small error the product has. */
const rounded = (value: number): number =>
  Math.sign(value) * Math.round(Number(Math.abs(value).toFixed(6)));

/** The tax on a line, in minor units. */
const taxOn = (
  { amount, taxRateId, taxAmount }: DocumentLineWrite,
  rates: LineSetting['rates'],
): number =>
  taxAmount ?? rounded((amount * (rates.get(taxRateId ?? '') ?? 0)) / HUNDRED);

interface Priced {
  readonly quantity: string;
  readonly unitPrice: string;
  /** What the price of the whole line has more than its amount, in minor units. */
  readonly discount: number;
}

/** The price of a line. A line without one gets it from its amount. */
function pricedOf(
  { quantity: count, unitPrice, amount }: DocumentLineWrite,
  currency: CurrencyCode,
): Priced {
  const quantity = count ?? '1';
  // How many of its smallest units the currency has, such as 100 pence in a pound.
  const units = Math.round(1 / Number(amountText(1, currency)));
  const price =
    unitPrice ??
    withoutZeros((amount / units / Number(quantity)).toFixed(PRICE_DIGITS));
  const whole = rounded(Number(quantity) * Number(price) * units);
  return { quantity, unitPrice: price, discount: whole - amount };
}

/** Why the line cannot be written, or nothing. */
export function lineFault(
  line: DocumentLineWrite,
  isSale: boolean,
  currency: CurrencyCode,
): LineFault | undefined {
  if (!isSale && line.itemId?.startsWith('service:') === true) {
    return {
      path: 'lines.itemId',
      message: 'A line of a purchase names a product, and not a service.',
    };
  }
  const { discount } = pricedOf(line, currency);
  const isPriced = isSale ? discount >= 0 : discount === 0;
  return isPriced
    ? undefined
    : {
        path: 'lines.amount',
        message: isSale
          ? 'The amount is more than the quantity at this price.'
          : 'The amount must be the quantity at the price.',
      };
}

export const lineTo =
  ({ currency, rates }: LineSetting) =>
  (line: DocumentLineWrite): Body => {
    const { quantity, unitPrice, discount } = pricedOf(line, currency);
    const { itemId } = line;
    const item =
      itemId === undefined
        ? {}
        : {
            [itemId.startsWith('service:') ? 'service_id' : 'product_id']:
              idIn(itemId),
          };
    return given({
      description: line.description,
      ledger_account_id: line.accountId,
      ...item,
      quantity,
      unit_price: unitPrice,
      ...(discount > 0
        ? { discount_amount: amountText(discount, currency) }
        : {}),
      tax_rate_id: line.taxRateId,
      tax_amount: amountText(taxOn(line, rates), currency),
      analysis_type_categories: line.tracking.map(({ optionId }) => optionId),
    });
  };
