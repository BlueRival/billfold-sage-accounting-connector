// What every body of a write needs. A change sends only the fields to change, and an empty text clears one.

import { fromMinorUnits } from '@billfold/server';
import type { CurrencyCode } from '@billfold/server';
import type { JsonValue } from '@billfold/server/connector';

export type Body = Readonly<Record<string, JsonValue>>;

type Fields = Readonly<Record<string, JsonValue | undefined>>;

/** The fields that have a value. */
export const given = (fields: Fields): Body =>
  Object.fromEntries(
    Object.entries(fields).flatMap(([name, value]) =>
      value === undefined ? [] : [[name, value]],
    ),
  );

/** The fields that have a value as one object, or nothing when none has. */
export function group(fields: Fields): Body | undefined {
  const body = given(fields);
  return Object.keys(body).length === 0 ? undefined : body;
}

/** The id in an id with a name, such as `product:1`. */
export const idIn = (id: string): string => id.slice(id.indexOf(':') + 1);

/** An amount in minor units as the text that the API takes. */
export function amountText(minor: number, currency: CurrencyCode): string {
  const text = fromMinorUnits(minor, currency);
  return text.ok ? text.value : '';
}
