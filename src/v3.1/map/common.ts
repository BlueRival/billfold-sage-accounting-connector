// What every mapping needs.

import { z } from 'zod';

/** A mapped record, or nothing when a value of the record cannot be mapped. */
export type Mapped<R> = R | undefined;

/** The same fields without those that have no value, since an optional field is left out. */
export const present = (fields: object): object =>
  Object.fromEntries(
    Object.entries(fields).filter(
      ([, value]) => value !== undefined && value !== null && value !== '',
    ),
  );

export const Text = z.string().nullish();
export type Text = z.infer<typeof Text>;

/** A number, which the API sends as text in its answers. */
export const Num = z.union([z.string(), z.number()]).nullish();
export type Num = z.infer<typeof Num>;

/** Another record that a record names. */
export const Ref = z.object({ id: z.string() }).nullish();

/** Another record that a record always names. */
export const Named = z.object({ id: z.string() });

/** The fields that every record has. */
export const Meta = {
  id: z.string(),
  created_at: Text,
  updated_at: Text,
};
const MetaObject = z.object(Meta);

/** The unified id and times of a record. */
export const metaOf = (record: z.infer<typeof MetaObject>): object => ({
  id: record.id,
  createdAt: record.created_at,
  updatedAt: record.updated_at,
});

/** The digits without zeros at the end of the fraction. */
export const withoutZeros = (digits: string): string => {
  const [whole = '', fraction = ''] = digits.split('.');
  const last = Array.from(fraction).findLastIndex(digit => digit !== '0');
  return last < 0 ? whole : `${whole}.${fraction.slice(0, last + 1)}`;
};

/** The number as the text that the unified model has for it. */
export const decimalOf = (value: Num): string | undefined =>
  value === undefined || value === null || value === ''
    ? undefined
    : withoutZeros(String(value));
