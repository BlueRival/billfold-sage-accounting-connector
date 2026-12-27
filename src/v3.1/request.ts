// The requests of the API. Written from (read 2026-12-27):
// - https://developer.sage.com/accounting/docs/v1.0.0/guides/learning/key-concepts/multi-business
//   (X-Business names the business, and without it the API picks one)
// - https://developer.sage.com/accounting/docs/v1.0.0/guides/learning/response-efficiencies/attributes
//   (`attributes=all` gives every field in a list, and `nested_attributes=all` those one level down)

import type {
  CallContext,
  HttpRequest,
  JsonValue,
} from '@billfold/server/connector';

export const BASE = 'https://api.accounting.sage.com/v3.1';

/** What a request asks for. A value that is undefined is left out. */
export type Query = Readonly<Record<string, string | undefined>>;

const textOf = (query: Query): string =>
  new URLSearchParams(
    Object.entries(query).flatMap(([name, value]) =>
      value === undefined ? [] : [[name, value]],
    ),
  ).toString();

/** What a read asks for. */
export interface Asking {
  /** The name of the call in the log, for example `account.list`. */
  readonly operation: string;
  /** For example `ledger_accounts`. */
  readonly path: string;
  readonly query?: Query;
}

const urlOf = ({ path, query = {} }: Asking): string => {
  const text = textOf(query);
  return `${BASE}/${path}${text === '' ? '' : `?${text}`}`;
};

const headersFor = ({
  tenant,
}: CallContext): Readonly<Record<string, string>> => ({
  accept: 'application/json',
  'x-business': tenant.tenantId,
});

/** A read of a path. */
export const read = (ctx: CallContext, asking: Asking): HttpRequest => ({
  method: 'GET',
  url: urlOf(asking),
  headers: headersFor(ctx),
  operation: asking.operation,
  retrySafe: true,
});

export interface Write extends Asking {
  readonly method: 'POST' | 'PUT' | 'DELETE';
  readonly body?: Readonly<Record<string, JsonValue>>;
  /** Whether the write sent twice does no more than once. */
  readonly isRepeatable: boolean;
}

/** A write to a path. */
export const write = (ctx: CallContext, asking: Write): HttpRequest => ({
  method: asking.method,
  url: urlOf(asking),
  headers: headersFor(ctx),
  ...(asking.body === undefined
    ? {}
    : { body: { kind: 'json', value: asking.body } }),
  operation: asking.operation,
  retrySafe: asking.isRepeatable,
});
