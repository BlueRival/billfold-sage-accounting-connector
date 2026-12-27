// Lists the records of a path, a page at a time, and reads one by its id. Written from (read 2026-12-27):
// - https://developer.sage.com/accounting/docs/v1.0.0/guides/learning/response-efficiencies/pagination
//   (200 records a page at most; a page after the end repeats the last one, so `$next` says the end)
// - https://developer.sage.com/accounting/docs/v1.0.0/guides/learning/response-efficiencies/filtering

import type { ListQuery, Page } from '@billfold/server';
import {
  createError,
  decodeCursor,
  encodeCursor,
  err,
  ok,
} from '@billfold/server/connector';
import type {
  CallContext,
  ObjectHandler,
  Result,
} from '@billfold/server/connector';
import { z } from 'zod';
import type { Mapped } from './map/common';
import { read } from './request';
import type { Query } from './request';

/** The records of one path. */
export interface Source<V> {
  /** For example `ledger_accounts`. */
  readonly path: string;
  /** What the operations of the log start with, for example `account`. */
  readonly type: string;
  readonly schema: z.ZodType<V>;
  /** Asks for the fields of the records that a record names. */
  readonly isNested?: boolean;
  /** What a read of one record asks for too. */
  readonly one?: Query;
}

interface Asked {
  readonly page: number;
  readonly size: number;
  readonly query: Query;
}

export interface Found<V> {
  readonly records: readonly V[];
  readonly next: number | undefined;
}

const MOST = 200;

const fieldsOf = <V>({ isNested = false }: Source<V>): Query => ({
  attributes: 'all',
  nested_attributes: isNested ? 'all' : undefined,
});

/** One page of a path. */
export async function pageOf<V>(
  ctx: CallContext,
  source: Source<V>,
  { page, size, query }: Asked,
): Promise<Result<Found<V>>> {
  const answer = z.object({
    $items: z.array(source.schema).readonly(),
    $next: z.string().nullish(),
  });
  const found = await ctx.http.json(
    read(ctx, {
      operation: `${source.type}.list`,
      path: source.path,
      query: {
        ...fieldsOf(source),
        ...query,
        page: String(page),
        items_per_page: String(size),
      },
    }),
    answer,
  );
  if (!found.ok) {
    return found;
  }
  const { $items: records, $next: next } = found.value.value;
  return ok({ records, next: (next ?? '') === '' ? undefined : page + 1 });
}

/** Every record of a path that passes the filters. */
export async function allOf<V>(
  ctx: CallContext,
  source: Source<V>,
  query: Query = {},
): Promise<Result<readonly V[]>> {
  const records: V[] = [];
  let at: number | undefined = 1;
  while (at !== undefined) {
    const page: Result<Found<V>> = await pageOf(ctx, source, {
      page: at,
      size: MOST,
      query,
    });
    if (!page.ok) {
      return page;
    }
    records.push(...page.value.records);
    at = page.value.next;
  }
  return ok(records);
}

/** The mapped records, or a failure when one of them could not be mapped. */
export function mapped<R>(records: readonly Mapped<R>[]): Result<readonly R[]> {
  const all = records.flatMap(one => (one === undefined ? [] : [one]));
  return all.length === records.length
    ? ok(all)
    : err(createError('response_invalid'));
}

/** A path, and how its records become unified ones. */
export interface Target<V, R> {
  readonly source: Source<V>;
  /** The filters of a list, apart from the time of the last change. */
  readonly queryOf?: (query: ListQuery) => Query;
  /** Whether a record is of the type that is read, where a path holds several. */
  readonly isOne?: (record: V) => boolean;
  /** Whether a record belongs to a list, where the API has no filter for it. */
  readonly isListed?: (record: V, query: ListQuery) => boolean;
  /** Reads what a list leaves out of its records. */
  readonly fill?: (
    ctx: CallContext,
    records: readonly V[],
  ) => Promise<Result<readonly V[]>>;
  /** Maps records, with whatever else has to be read for them. */
  readonly complete: (
    ctx: CallContext,
    records: readonly V[],
  ) => Promise<Result<readonly Mapped<R>[]>>;
}

/** The unified records, or the failure of the read or of the mapping. */
async function unified<V, R>(
  ctx: CallContext,
  complete: Target<V, R>['complete'],
  raw: Result<readonly V[]>,
): Promise<Result<readonly R[]>> {
  const found = raw.ok ? await complete(ctx, raw.value) : raw;
  return found.ok ? mapped(found.value) : found;
}

/** Maps each record on its own. */
export const each =
  <V, R>(map: (record: V) => Mapped<R>): Target<V, R>['complete'] =>
  async (_ctx, records) =>
    await Promise.resolve(ok(records.map(record => map(record))));

const isAny = (): boolean => true;

const asTheyAre = async <V>(
  _ctx: CallContext,
  records: readonly V[],
): Promise<Result<readonly V[]>> => await Promise.resolve(ok(records));

/** What every list can be asked: where to go on, and how many records it wants. */
type Paged = Pick<ListQuery, 'cursor' | 'pageSize'>;

/** One path as a part of a list, without the shape of its own records. */
export interface Part<R, Q extends Paged = ListQuery> {
  readonly read: (
    ctx: CallContext,
    query: Q,
    at: Pick<Asked, 'page' | 'size'>,
  ) => Promise<Result<Found<R>>>;
}

/** A path as a part of a list. */
export const partOf = <V, R>({
  source,
  queryOf = () => ({}),
  isOne = isAny,
  isListed = isAny,
  fill = asTheyAre,
  complete,
}: Target<V, R>): Part<R> => ({
  read: async (ctx, query, at) => {
    const since = { updated_or_created_since: query.modifiedSince };
    const page = await pageOf(ctx, source, {
      ...at,
      query: { ...queryOf(query), ...since },
    });
    if (!page.ok) {
      return page;
    }
    const whole = await fill(
      ctx,
      page.value.records.filter(
        record => isOne(record) && isListed(record, query),
      ),
    );
    const records = await unified(ctx, complete, whole);
    return records.ok
      ? ok({ records: records.value, next: page.value.next })
      : records;
  },
});

// The path that is read, the page of it, and the size of every page of this list.
const Cursor = z.strictObject({
  v: z.literal(1),
  part: z.int().min(0),
  page: z.int().min(1),
  size: z.int().min(1).max(MOST),
});
type Cursor = z.infer<typeof Cursor>;

const PAGE = 100;

const startOf = ({ cursor, pageSize = PAGE }: Paged): Result<Cursor> =>
  cursor === undefined
    ? ok({ v: 1, part: 0, page: 1, size: Math.min(pageSize, MOST) })
    : decodeCursor(cursor, Cursor);

/** The next page of this path, else the start of the next path, else none. */
function nextOf(
  at: Cursor,
  next: number | undefined,
  parts: number,
): Cursor | undefined {
  if (next !== undefined) {
    return { ...at, page: next };
  }
  const part = at.part + 1;
  return part < parts ? { ...at, part, page: 1 } : undefined;
}

export type Reads<R> = Required<
  Pick<ObjectHandler<R, never, never>, 'list' | 'get'>
>;

/** The list of one path, or of several after each other. */
export const listOf =
  <R, Q extends Paged = ListQuery>(
    parts: readonly Part<R, Q>[],
  ): ((ctx: CallContext, query: Q) => Promise<Result<Page<R>>>) =>
  async (ctx, query) => {
    const at = startOf(query);
    if (!at.ok) {
      return at;
    }
    const part = parts[at.value.part];
    if (part === undefined) {
      return err(createError('cursor_expired'));
    }
    const page = await part.read(ctx, query, at.value);
    if (!page.ok) {
      return page;
    }
    const next = nextOf(at.value, page.value.next, parts.length);
    return ok({
      items: page.value.records,
      ...(next === undefined ? {} : { nextCursor: encodeCursor(next) }),
    });
  };

// An id is 32 hexadecimal digits, or a name such as GB_STANDARD.
export const ID = /^[A-Za-z0-9_-]+$/;

export type Get<R> = (ctx: CallContext, id: string) => Promise<Result<R>>;

/** One record as the API gives it. */
export async function rawOf<V>(
  ctx: CallContext,
  source: Source<V>,
  id: string,
): Promise<Result<V>> {
  if (!ID.test(id)) {
    return err(createError('not_found'));
  }
  const answer = await ctx.http.json(
    read(ctx, {
      operation: `${source.type}.get`,
      path: `${source.path}/${id}`,
      query: { ...fieldsOf(source), ...source.one },
    }),
    source.schema,
  );
  return answer.ok ? ok(answer.value.value) : answer;
}

/** The read of one record by its id. */
export const getOf =
  <V, R>({ source, isOne = isAny, complete }: Target<V, R>): Get<R> =>
  async (ctx, id) => {
    const answer = await rawOf(ctx, source, id);
    const records = await unified(
      ctx,
      complete,
      answer.ok ? ok([answer.value].filter(one => isOne(one))) : answer,
    );
    if (!records.ok) {
      return records;
    }
    const [record] = records.value;
    return record === undefined ? err(createError('not_found')) : ok(record);
  };

/** Reads by an id that names its object, such as `service:51`. */
export function namedGet<R>(gets: ReadonlyMap<string, Get<R>>): Get<R> {
  return async (ctx, id) => {
    const [name = '', key = '', ...rest] = id.split(':');
    const get = rest.length === 0 ? gets.get(name) : undefined;
    return get === undefined
      ? err(createError('not_found'))
      : await get(ctx, key);
  };
}

/** The list and the read of records of several paths. An id is `<name>:<id>`. */
export const namedReads = <V, R>(
  targets: readonly (readonly [string, Target<V, R>])[],
): Reads<R> => ({
  list: listOf(targets.map(([, target]) => partOf(target))),
  get: namedGet(
    new Map(targets.map(([name, target]) => [name, getOf(target)])),
  ),
});

/** The list and the read of one path. */
export const readsOf = <V, R>(target: Target<V, R>): Reads<R> => ({
  list: listOf([partOf(target)]),
  get: getOf(target),
});
