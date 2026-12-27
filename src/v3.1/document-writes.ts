// Creates, changes, voids and deletes documents. The bodies, and the pages they were written from, are
// in map/document-body.ts, with
// https://developer.sage.com/accounting/docs/v1.0.0/guides/learning/key-concepts/invoicing (the changes of
// status) and the definitions of the PUT and DELETE of each path (read 2026-12-27):
// - only a sales invoice can be a draft. It gets into the books with `/release`, and never back;
// - a sale in the books is voided with a DELETE and a reason, and a draft is deleted with one that has no
//   reason. A purchase is deleted;
// - a change sends the whole document again, with the changes in it (map/document-whole.ts);
// - a document that is paid cannot be voided or deleted before its payments are;
// - quick entries and opening balances are only read.
// The manual does not say which way around an exchange rate is, and one that is left out counts as 1. So a
// document is made only in the currency of the company. A change of one in another currency sends its rate
// back as it was read.

import type {
  CreateOptions,
  InvoiceCreate,
  InvoiceUpdate,
} from '@billfold/server';
import { createError, err, ok } from '@billfold/server/connector';
import type { CallContext, Result } from '@billfold/server/connector';
import { z } from 'zod';
import { given } from './map/body';
import type { Body } from './map/body';
import { Document } from './map/document';
import { lineFault, lineTo } from './map/document-body';
import {
  Whole,
  addressesAgain,
  headAgain,
  isHeld,
  linesAgain,
} from './map/document-whole';
import { Num } from './map/common';
import { WITH_TRACKING, trackingRefused } from './tracked';
import { settingsOf } from './company';
import { namedGet, rawOf } from './reads';
import type { Get, Source } from './reads';
import { write } from './request';
import {
  changeOne,
  createOne,
  currencyRefused,
  deleteOf,
  refused,
} from './writes';
import type { Place } from './writes';

/** One path of documents that is written. */
export interface Written<R> {
  /** What its ids start with. */
  readonly name: string;
  readonly place: Place & { readonly lines: string };
  readonly get: Get<R>;
}

interface Role<R> extends Written<R> {
  readonly isSale: boolean;
}

const Rate = z.object({ id: z.string(), percentage: Num });
const RATES: Source<z.infer<typeof Rate>> = {
  path: 'tax_rates',
  type: 'tax_rate',
  schema: Rate,
};

/** The percentages of the tax rates of the lines that have no tax amount. */
async function ratesOf(
  ctx: CallContext,
  lines: InvoiceCreate['lines'],
): Promise<Result<ReadonlyMap<string, number>>> {
  const ids = lines.flatMap(({ taxRateId, taxAmount }) =>
    taxRateId === undefined || taxAmount !== undefined ? [] : [taxRateId],
  );
  const rates = new Map<string, number>();
  for (const id of new Set(ids)) {
    const rate = await rawOf(ctx, RATES, id);
    if (!rate.ok) {
      return rate.error.code === 'not_found'
        ? err(
            createError('rejected', {
              reason: 'tax_not_allowed',
              issues: [
                {
                  path: 'lines.taxRateId',
                  message: 'There is no such tax rate.',
                },
              ],
            }),
          )
        : rate;
    }
    rates.set(id, Number(rate.value.percentage ?? 0));
  }
  return ok(rates);
}

type Fields = InvoiceUpdate & Pick<InvoiceCreate, 'currency'>;

/** The new lines, or nothing when a change has none. */
async function linesOf<R>(
  ctx: CallContext,
  { place, isSale }: Role<R>,
  { lines, currency }: Fields,
): Promise<Result<Body>> {
  if (lines === undefined) {
    return ok({});
  }
  const fault = lines
    .map(line => lineFault(line, isSale, currency))
    .find(Boolean);
  if (fault !== undefined) {
    return refused(fault.path, fault.message);
  }
  const tracking = await trackingRefused(ctx, lines);
  if (!tracking.ok) {
    return tracking;
  }
  const rates = await ratesOf(ctx, lines);
  return rates.ok
    ? ok({
        [place.lines]: lines.map(lineTo({ currency, rates: rates.value })),
      })
    : rates;
}

const headTo = (
  { number, reference, ...fields }: Fields,
  isSale: boolean,
): Body =>
  given({
    contact_id: fields.contactId,
    date: fields.issueDate,
    due_date: fields.dueDate,
    ...(isSale
      ? { reference }
      : { reference: number, vendor_reference: reference }),
    notes: fields.memo,
  });

const createIn =
  <R>(role: Role<R>) =>
  async (
    ctx: CallContext,
    input: InvoiceCreate,
    options?: CreateOptions,
  ): Promise<Result<R>> => {
    const currency = await currencyRefused(ctx, input.currency);
    if (!currency.ok) {
      return currency;
    }
    const lines = await linesOf(ctx, role, input);
    return lines.ok
      ? await createOne(ctx, role.place, {
          body: {
            ...headTo(input, role.isSale),
            ...lines.value,
            ...(input.post ? {} : { status_id: 'DRAFT' }),
          },
          get: role.get,
          options,
        })
      : lines;
  };

const isVoid = ({ status: { id } }: Document): boolean =>
  id === 'VOID' || id === 'DELETED';

const isDraft = ({ status: { id } }: Document): boolean =>
  id === 'DRAFT' || id === 'PRO_FORMA';

interface Now {
  readonly document: Document;
  readonly whole: Whole;
}

/** The document as it is now. */
async function nowOf<R>(
  ctx: CallContext,
  { place: { path, type } }: Role<R>,
  id: string,
): Promise<Result<Now>> {
  const source = { path, type, schema: Whole, one: WITH_TRACKING };
  const whole = await rawOf(ctx, source, id);
  if (!whole.ok) {
    return whole;
  }
  const { data: document } = Document.safeParse(whole.value);
  return document === undefined
    ? err(createError('response_invalid'))
    : ok({ document, whole: whole.value });
}

/** Puts a draft in the books, and reads it. */
async function release<R>(
  ctx: CallContext,
  { place, get }: Role<R>,
  id: string,
): Promise<Result<R>> {
  const done = await ctx.http.text(
    write(ctx, {
      operation: `${place.type}.release`,
      method: 'POST',
      path: `${place.path}/${id}/release`,
      isRepeatable: false,
    }),
  );
  return done.ok ? await get(ctx, id) : done;
}

/** The currency and the rate of a document that is not in the currency of the company. */
async function rateAgain(
  ctx: CallContext,
  { currency, exchange_rate: rate }: Document,
): Promise<Result<Body>> {
  const settings = await settingsOf(ctx);
  if (!settings.ok) {
    return settings;
  }
  if (settings.value.base_currency.id === currency.id) {
    return ok({});
  }
  // One that is left out counts as 1, which would change the amounts in the books.
  return rate === undefined || rate === null
    ? err(createError('response_invalid'))
    : ok({ currency_id: currency.id, exchange_rate: rate });
}

// Shipping is read as a line, so new lines take its place.
const NO_SHIPPING = { shipping_net_amount: '0', shipping_tax_amount: '0' };

interface Changed extends Now {
  readonly changes: InvoiceUpdate;
}

/** All that the document says now. One that cannot be read completely is not sent again. */
async function asItIs<R>(
  ctx: CallContext,
  { place }: Role<R>,
  { document, whole }: Now,
): Promise<Result<Body>> {
  const lines = linesAgain(whole, place.lines);
  if (lines === undefined) {
    return err(createError('response_invalid'));
  }
  const rate = await rateAgain(ctx, document);
  return rate.ok
    ? ok({
        ...headAgain(whole),
        ...lines,
        ...rate.value,
        ...(isDraft(document) ? { status_id: document.status.id } : {}),
      })
    : rate;
}

/** All that the document says after the change. */
async function wholeOf<R>(
  ctx: CallContext,
  role: Role<R>,
  { document, whole, changes }: Changed,
): Promise<Result<Body>> {
  const { id: currency } = document.currency;
  const lines = await linesOf(ctx, role, { currency, ...changes });
  if (!lines.ok) {
    return lines;
  }
  const now = await asItIs(ctx, role, { document, whole });
  if (!now.ok) {
    return now;
  }
  const isShipped = Number(document.shipping_net_amount ?? 0) !== 0;
  return ok({
    ...now.value,
    ...(changes.contactId === undefined ? addressesAgain(whole) : {}),
    ...headTo({ currency, ...changes }, role.isSale),
    ...lines.value,
    ...(isShipped && changes.lines !== undefined ? NO_SHIPPING : {}),
  });
}

/** Sends the changes, apart from the one that puts a draft in the books. */
async function change<R>(
  ctx: CallContext,
  role: Role<R>,
  now: Changed,
): Promise<Result<R>> {
  const { id } = now.document;
  const { post: _post, ...changes } = now.changes;
  if (Object.keys(changes).length === 0) {
    return await role.get(ctx, id);
  }
  if (isHeld(now.whole)) {
    return refused(
      'id',
      'A document with tax that is held back is not changed here.',
    );
  }
  const body = await wholeOf(ctx, role, { ...now, changes });
  return body.ok
    ? await changeOne(ctx, role.place, { id, body: body.value, get: role.get })
    : body;
}

const updateIn =
  <R>(role: Role<R>, changes: InvoiceUpdate): Get<R> =>
  async (ctx, id) => {
    const now = await nowOf(ctx, role, id);
    if (!now.ok) {
      return now;
    }
    const wasDraft = isDraft(now.value.document);
    if (changes.post === false && !wasDraft) {
      return refused(
        'post',
        'A document in the books cannot be a draft again.',
      );
    }
    const changed = await change(ctx, role, { ...now.value, changes });
    return changed.ok && changes.post === true && wasDraft
      ? await release(ctx, role, id)
      : changed;
  };

/** Runs a write of the document that an id names. */
const written =
  <R, T>({ name }: Role<R>, run: Get<T>): Get<T> =>
  async (ctx, id) =>
    id.startsWith('quick:')
      ? refused('id', 'A quick entry or an opening balance is only read.')
      : await namedGet(new Map([[name, run]]))(ctx, id);

const changesOf = <R>(role: Role<R>) => ({
  create: createIn(role),
  update: async (
    ctx: CallContext,
    id: string,
    changes: InvoiceUpdate,
  ): Promise<Result<R>> =>
    await written(role, updateIn(role, changes))(ctx, id),
});

const VOID_REASON = 'Voided';

const voidIn =
  <R>(role: Role<R>): Get<R> =>
  async (ctx, id) => {
    const now = await nowOf(ctx, role, id);
    if (!now.ok) {
      return now;
    }
    if (isDraft(now.value.document)) {
      return refused('id', 'A draft is deleted, and not voided.');
    }
    if (isVoid(now.value.document)) {
      return await role.get(ctx, id);
    }
    const gone = await deleteOf(role.place, VOID_REASON)(ctx, id);
    return gone.ok ? await role.get(ctx, id) : gone;
  };

const deleteDraft =
  <R>(role: Role<R>): Get<void> =>
  async (ctx, id) => {
    const now = await nowOf(ctx, role, id);
    if (!now.ok) {
      return now;
    }
    return isDraft(now.value.document)
      ? await deleteOf(role.place)(ctx, id)
      : refused('id', 'A document in the books is voided, and not deleted.');
  };

/** The writes of what a customer owes or is owed. */
export function salesWrites<R>(one: Written<R>) {
  const role: Role<R> = { ...one, isSale: true };
  return {
    ...changesOf(role),
    void: written(role, voidIn(role)),
    delete: written(role, deleteDraft(role)),
  };
}

/** The writes of what a vendor is owed or owes. */
export function purchaseWrites<R>(one: Written<R>) {
  const role: Role<R> = { ...one, isSale: false };
  return {
    ...changesOf(role),
    delete: written(role, deleteOf(role.place)),
  };
}
