// Reads the tax rates. Written from (read 2026-12-27):
// - the OpenAPI definition of Tax Rates, under
//   https://developer.sage.com/accounting/apis/sagebusinesscloudaccounting/3.1.0/accounting/groups/taxes/
// - https://developer.sage.com/accounting/docs/v1.0.0/guides/learning/key-concepts/line-items (the ids,
//   for example GB_STANDARD)
// `percentage` is the rate in effect. A rate that is not visible is archived, and the API has no filter
// for that. The record does not say whether a rate is for sales or for purchases.

import { TaxRate } from '@billfold/server';
import { z } from 'zod';
import { Meta, Num, decimalOf, metaOf, present } from './map/common';
import type { Mapped } from './map/common';
import { each, readsOf } from './reads';

const Rate = z.object({
  ...Meta,
  name: z.string(),
  percentage: Num,
  is_visible: z.boolean().nullish(),
});
type Rate = z.infer<typeof Rate>;

const rateFrom = (rate: Rate): Mapped<TaxRate> =>
  TaxRate.safeParse(
    present({
      ...metaOf(rate),
      status: rate.is_visible === false ? 'archived' : 'active',
      name: rate.name,
      ratePercent: decimalOf(rate.percentage),
    }),
  ).data;

export const taxRates = readsOf({
  source: { path: 'tax_rates', type: 'tax_rate', schema: Rate },
  isListed: ({ is_visible: isVisible }: Rate, { includeArchived }) =>
    includeArchived === true || isVisible !== false,
  complete: each(rateFrom),
});
