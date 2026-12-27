// The tracking of lines. The definitions of the documents and of journals (read 2026-12-27) have a
// parameter to "show the line item analysis types", for the read of one record and not for a list. So where
// a list leaves the tracking out and the company uses it, each record is read on its own.

import { createError, err, ok } from '@billfold/server/connector';
import type { CallContext, Result } from '@billfold/server/connector';
import { z } from 'zod';
import { Named } from './map/common';
import { allOf, rawOf } from './reads';
import type { Source } from './reads';

/** For the read of one record. */
export const WITH_TRACKING = { show_analysis_types: 'true' } as const;

const Type = z.object({ active_areas: z.array(z.json()).readonly().nullish() });

/** Whether the company has a way to track lines in any area. */
async function isTracking(ctx: CallContext): Promise<Result<boolean>> {
  const types = await allOf(
    ctx,
    { path: 'analysis_types', type: 'tracking_category', schema: Type },
    { analysis_type_level: 'TRANSACTION' },
  );
  return types.ok
    ? ok(
        types.value.some(({ active_areas: areas }) => (areas ?? []).length > 0),
      )
    : types;
}

/** Reads the records of a list again whose lines say nothing about tracking. */
export const withTracking =
  <V extends { readonly id: string }>(
    source: Source<V>,
    linesOf: (record: V) => readonly object[],
  ) =>
  async (
    ctx: CallContext,
    records: readonly V[],
  ): Promise<Result<readonly V[]>> => {
    const isWhole = (record: V): boolean =>
      linesOf(record).every(line => 'analysis_type_categories' in line);
    if (records.every(record => isWhole(record))) {
      return ok(records);
    }
    const tracking = await isTracking(ctx);
    if (!tracking.ok || !tracking.value) {
      return tracking.ok ? ok(records) : tracking;
    }
    const whole: V[] = [];
    const reads = records.map(async (record): Promise<Result<V>> =>
      isWhole(record) ? ok(record) : await rawOf(ctx, source, record.id),
    );
    for (const read of await Promise.all(reads)) {
      if (!read.ok) {
        return read;
      }
      whole.push(read.value);
    }
    return ok(whole);
  };

const Option = z.object({ id: z.string(), analysis_type: Named });
const OPTIONS: Source<z.infer<typeof Option>> = {
  path: 'analysis_type_categories',
  type: 'tracking_option',
  schema: Option,
};

const NO_OPTION = err(
  createError('rejected', {
    reason: 'other',
    issues: [
      {
        path: 'lines.tracking.optionId',
        message: 'The category has no such option.',
      },
    ],
  }),
);

interface Tracked {
  readonly tracking: readonly {
    readonly categoryId: string;
    readonly optionId: string;
  }[];
}

/** Why the tracking of lines cannot be written. The API takes only options, so their categories are read. */
export async function trackingRefused(
  ctx: CallContext,
  lines: readonly Tracked[],
): Promise<Result<undefined>> {
  const asked = lines.flatMap(({ tracking }) => tracking);
  const categories = new Map<string, string>();
  for (const id of new Set(asked.map(({ optionId }) => optionId))) {
    const option = await rawOf(ctx, OPTIONS, id);
    if (!option.ok) {
      return option.error.code === 'not_found' ? NO_OPTION : option;
    }
    categories.set(id, option.value.analysis_type.id);
  }
  return asked.every(one => categories.get(one.optionId) === one.categoryId)
    ? ok(undefined)
    : NO_OPTION;
}
