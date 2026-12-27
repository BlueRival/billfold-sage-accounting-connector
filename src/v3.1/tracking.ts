// Reads the analysis types of transactions as tracking categories, and their categories as options.
// Written from (read 2026-12-27):
// - https://developer.sage.com/accounting/docs/v1.0.0/guides/learning/key-concepts/analysis_types
//   (there are three for transactions, and three for groups of records, which no line has)
// - the OpenAPI definition of Settings, under
//   https://developer.sage.com/accounting/apis/sagebusinesscloudaccounting/3.1.0/accounting/groups/settings/
// The names can be changed and the guide says not to rely on them, so every kind is `custom`. Neither
// one can be switched off.

import { TrackingCategory, TrackingOption } from '@billfold/server';
import { z } from 'zod';
import { Meta, metaOf, present } from './map/common';
import type { Mapped } from './map/common';
import { each, readsOf } from './reads';

const AnalysisType = z.object({ ...Meta, name: z.string() });
const AnalysisCategory = z.object({
  ...Meta,
  name: z.string(),
  analysis_type: z.object({ id: z.string() }),
});

const queryOf = () => ({ analysis_type_level: 'TRANSACTION' });

const categoryFrom = (
  type: z.infer<typeof AnalysisType>,
): Mapped<TrackingCategory> =>
  TrackingCategory.safeParse(
    present({
      ...metaOf(type),
      status: 'active',
      name: type.name,
      kind: 'custom',
    }),
  ).data;

const optionFrom = (
  option: z.infer<typeof AnalysisCategory>,
): Mapped<TrackingOption> =>
  TrackingOption.safeParse(
    present({
      ...metaOf(option),
      status: 'active',
      categoryId: option.analysis_type.id,
      name: option.name,
    }),
  ).data;

export const trackingCategories = readsOf({
  source: {
    path: 'analysis_types',
    type: 'tracking_category',
    schema: AnalysisType,
  },
  queryOf,
  complete: each(categoryFrom),
});

export const trackingOptions = readsOf({
  source: {
    path: 'analysis_type_categories',
    type: 'tracking_option',
    schema: AnalysisCategory,
  },
  queryOf,
  complete: each(optionFrom),
});
