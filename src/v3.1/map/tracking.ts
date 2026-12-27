// The analysis categories that a line names, as tracking. Those of a line are always of a type for
// transactions.

import { z } from 'zod';
import { Named } from './common';

export const Categories = z
  .array(z.object({ id: z.string(), analysis_type: Named }))
  .readonly()
  .nullish();

export const trackingOf = (
  categories: z.infer<typeof Categories>,
): readonly object[] =>
  (categories ?? []).map(({ id, analysis_type: type }) => ({
    categoryId: type.id,
    optionId: id,
  }));
