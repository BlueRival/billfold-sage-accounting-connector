// Creates, changes and deletes a record of a path. Written from (read 2026-12-27) the OpenAPI definitions
// of each path, and
// https://developer.sage.com/accounting/docs/v1.0.0/guides/learning/key-concepts/idempotency:
// - the body is one object, named after the record;
// - a create takes `idempotency_id`, "a random 32 character hyphenless GUID", in that object. For 7 days
//   the same request gives the first answer again. The key of the caller has another form, so 32 digits
//   are made from it, always the same for one key;
// - without that id, a create that failed with status 500 may have made the record.
// The answer to a write leaves out what only a read asks for, so the record is read after each of them.

import type { CreateOptions, CurrencyCode } from '@billfold/server';
import { createError, err, ok } from '@billfold/server/connector';
import type { CallContext, Result } from '@billfold/server/connector';
import { z } from 'zod';
import { settingsOf } from './company';
import type { Body } from './map/body';
import { ID } from './reads';
import type { Get, Source } from './reads';
import { write } from './request';

const Made = z.object({ id: z.string() });

/** The path of a record, and the name of the object in a body. */
export interface Place extends Pick<Source<never>, 'path' | 'type'> {
  /** For example `ledger_account`. */
  readonly root: string;
}

export const refused = (path: string, message: string) =>
  err(createError('unsupported', { issues: [{ path, message }] }));

/** Why a record in this currency cannot be written, or nothing when it is the one of the company. */
export async function currencyRefused(
  ctx: CallContext,
  currency: CurrencyCode,
): Promise<Result<undefined>> {
  const settings = await settingsOf(ctx);
  if (!settings.ok) {
    return settings;
  }
  return settings.value.base_currency.id === currency
    ? ok(undefined)
    : refused('currency', 'Only the currency of the company can be written.');
}

const KEY_BYTES = 16;

/** The key of the caller as the id that the API takes, always the same for one key. */
async function keyFields(key?: string): Promise<Body> {
  if (key === undefined) {
    return {};
  }
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(key),
  );
  return {
    idempotency_id: Array.from(new Uint8Array(digest, 0, KEY_BYTES), byte =>
      byte.toString(16).padStart(2, '0'),
    ).join(''),
  };
}

interface Making<R> {
  readonly body: Body;
  readonly get: Get<R>;
  readonly options: CreateOptions | undefined;
}

/** Makes a record, and reads it. */
export async function createOne<R>(
  ctx: CallContext,
  { path, type, root }: Place,
  { body, get, options }: Making<R>,
): Promise<Result<R>> {
  const made = await ctx.http.json(
    write(ctx, {
      operation: `${type}.create`,
      method: 'POST',
      path,
      body: { [root]: { ...body, ...(await keyFields(options?.key)) } },
      isRepeatable: options?.key !== undefined,
    }),
    Made,
  );
  return made.ok ? await get(ctx, made.value.value.id) : made;
}

interface Changing<R> {
  readonly id: string;
  readonly body: Body;
  readonly get: Get<R>;
}

/** Changes a record, and reads it. */
export async function changeOne<R>(
  ctx: CallContext,
  { path, type, root }: Place,
  { id, body, get }: Changing<R>,
): Promise<Result<R>> {
  // Nothing to change, or no id that can be one: the read says what there is to say.
  if (Object.keys(body).length === 0 || !ID.test(id)) {
    return await get(ctx, id);
  }
  const changed = await ctx.http.json(
    write(ctx, {
      operation: `${type}.update`,
      method: 'PUT',
      path: `${path}/${id}`,
      body: { [root]: body },
      isRepeatable: true,
    }),
    Made,
  );
  return changed.ok ? await get(ctx, id) : changed;
}

/** Deletes a record of a path. A sale that is in the books is voided by it, for a reason. */
export const deleteOf =
  ({ path, type }: Pick<Place, 'path' | 'type'>, reason?: string) =>
  async (ctx: CallContext, id: string): Promise<Result<void>> => {
    if (!ID.test(id)) {
      return err(createError('not_found'));
    }
    const gone = await ctx.http.text(
      write(ctx, {
        operation: `${type}.delete`,
        method: 'DELETE',
        path: `${path}/${id}`,
        query: { void_reason: reason },
        isRepeatable: true,
      }),
    );
    return gone.ok ? ok(undefined) : gone;
  };
