// Amounts of records in one currency.

import { toMinorUnits } from '@billfold/server';
import type { CurrencyCode } from '@billfold/server';
import { decimalOf } from './common';
import type { Num } from './common';

/** Reads an amount. Without a value it is zero. One that cannot be read is NaN, which no unified schema takes. */
export type Amount = (value: Num) => number;

export const amountsIn =
  (currency: CurrencyCode): Amount =>
  value => {
    const read = toMinorUnits(decimalOf(value) ?? '0', currency);
    return read.ok ? read.value : Number.NaN;
  };

export const sum = (amounts: readonly number[]): number =>
  amounts.reduce((total, amount) => total + amount, 0);

export interface Rated {
  readonly rate: Num;
  /** The same rate the other way around. */
  readonly inverse?: Num;
  readonly total: Num;
  /** The total in the home currency. */
  readonly base: Num;
}

const RATE_DIGITS = 10;

/**
 * What one unit of the record's currency is worth in the home currency. The manual does not say which
 * way around its rate is, so the amounts decide: it is the one that turns the total into the base total.
 */
export function homeRate({
  rate,
  inverse,
  total,
  base,
}: Rated): string | undefined {
  const given = decimalOf(rate);
  if (given === undefined) {
    return undefined;
  }
  const turned =
    decimalOf(inverse) ?? decimalOf((1 / Number(given)).toFixed(RATE_DIGITS));
  const missOf = (one?: string): number =>
    Math.abs(Number(total) * Number(one) - Number(base));
  return missOf(turned) < missOf(given) ? turned : given;
}
