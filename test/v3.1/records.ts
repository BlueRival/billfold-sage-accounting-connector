// What the tests of the documents, the payments and the writes have in common.

import type { Result } from '@billfold/server';
import type { mockHttp } from '../mock';
import { one, pageOf, reply } from '../mock';

export const DOWN = reply({}, 503);
export const GONE = reply({}, 404);

/** The settings of a company that keeps its books in pounds. */
export const POUNDS = one({
  base_currency: { id: 'GBP' },
  year_end_date: '2026-03-31',
});

export const MADE = one({ id: 'd1' });

export const line = (fields: object = {}) => ({
  id: 'l1',
  description: 'Bread',
  ledger_account: { id: 'acc-4000' },
  quantity: '1.0',
  unit_price: '10.0',
  net_amount: '10.0',
  tax_rate: { id: 'GB_STANDARD' },
  tax_amount: '2.0',
  analysis_type_categories: [],
  ...fields,
});

/** A document of 12.00 with one line. */
export const document = (fields: object = {}) => ({
  id: 'd1',
  contact: { id: 'c1' },
  date: '2026-01-02',
  invoice_number: 'S-1',
  status: { id: 'UNPAID' },
  currency: { id: 'GBP' },
  exchange_rate: '1.0',
  total_amount: '12.0',
  base_currency_total_amount: '12.0',
  outstanding_amount: '12.0',
  invoice_lines: [line()],
  ...fields,
});

/** One allocation of a contact. Each part is a path, an id and an amount. */
export const allocation = (
  ...parts: readonly (readonly [string, string, string])[]
) =>
  pageOf([
    {
      id: 'al1',
      date: '2026-01-20',
      allocated_artefacts: parts.map(([path, id, amount]) => ({
        artefact: { id, $path: `/${path}/${id}` },
        amount,
      })),
    },
  ]);

export const codeOf = <T>(found: Result<T>): string =>
  found.ok ? '' : found.error.code;

/** The path of the first issue. */
export const pathOf = <T>(found: Result<T>): string | undefined =>
  found.ok ? undefined : found.error.issues?.[0]?.path;

/** What was sent: the method, the path with its query, and the body. */
export const requests = (sent: ReturnType<typeof mockHttp>['sent']) =>
  sent.map(({ method, url, body }) => [
    `${method} ${url.replace('https://api.accounting.sage.com/v3.1/', '')}`,
    body?.kind === 'json' ? body.value : undefined,
  ]);
