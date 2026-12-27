import { Instant, RemoteId } from '@billfold/server';
import type { Result } from '@billfold/server';
import { encodeCursor } from '@billfold/server/connector';
import type { HttpResponse } from '@billfold/server/connector';
import { describe, expect, it } from 'vitest';
import { accounts } from '../../src/v3.1/account';
import { classify } from '../../src/v3.1/classify';
import { company } from '../../src/v3.1/company';
import { contacts } from '../../src/v3.1/contact';
import { items } from '../../src/v3.1/item';
import { taxRates } from '../../src/v3.1/tax';
import { trackingOptions } from '../../src/v3.1/tracking';
import { callContext, mockHttp, one, pageOf, reply } from '../mock';

const DOWN = reply({}, 503);

const codeOf = <T>(found: Result<T>): string =>
  found.ok ? '' : found.error.code;
const queryOf = (url = ''): object =>
  Object.fromEntries(new URL(url).searchParams);

const settings = (end: string, currency = 'GBP') =>
  one({
    base_currency: { id: currency },
    year_end_date: end,
    tax_number: '',
    multi_currency_enabled: true,
  });

const item = (id: string) => ({ id, description: id, active: true });

const party = (id: string, active: boolean) => ({
  id,
  name: id,
  contact_types: [{ id: 'VENDOR' }],
  is_active: active,
});

const rate = (id: string, visible: boolean) => ({
  id,
  name: id,
  percentage: '5.50',
  is_visible: visible,
});

const fault = (code: string) => JSON.stringify([{ $dataCode: code }]);

describe('the company', () => {
  const BUSINESS = one({ name: 'Northwind Bakery', country: { id: 'GB' } });

  it.each([
    ['2026-03-31', 4, 1],
    ['2026-04-05', 4, 6],
    ['2026-12-31', 1, 1],
    ['2028-02-28', 3, 1],
  ])('with a year that ends on %s', async (end, month, day) => {
    const { http } = mockHttp([BUSINESS, settings(end)]);
    const found = await company.get(callContext(http));
    expect(found.ok && found.value).toEqual({
      tenantId: 'northwind',
      name: 'Northwind Bakery',
      homeCurrency: 'GBP',
      countryCode: 'GB',
      fiscalYearStartMonth: month,
      fiscalYearStartDay: day,
      multiCurrency: true,
    });
  });

  it.each([
    ['no business', [DOWN], 'unavailable'],
    ['no settings', [BUSINESS, DOWN], 'unavailable'],
    [
      'no name',
      [one({ name: '' }), settings('2026-03-31')],
      'response_invalid',
    ],
    [
      'a wrong currency',
      [BUSINESS, settings('2026-03-31', 'pounds')],
      'response_invalid',
    ],
  ])('fails with %s', async (_name, answers, code) => {
    const { http } = mockHttp(answers);
    expect(codeOf(await company.get(callContext(http)))).toBe(code);
  });
});

const account = (fields: object) => ({
  id: 'a1',
  name: 'Oven',
  included_in_chart: true,
  ledger_account_type: { id: 'FIXED_ASSETS' },
  ...fields,
});

describe('an account', () => {
  it.each([
    ['BANK', 'bank'],
    ['DEPRECIATION', 'expense'],
    ['LINE_OF_CREDIT', 'current_liability'],
  ])('of type %s is %s', async (id, type) => {
    const { http } = mockHttp([one(account({ ledger_account_type: { id } }))]);
    const found = await accounts.get(callContext(http), RemoteId.parse('a1'));
    expect(found.ok && found.value.type).toBe(type);
  });

  it('has a code of four digits, and is archived outside the chart', async () => {
    const { http } = mockHttp([
      one(account({ nominal_code: 30, included_in_chart: false })),
    ]);
    const found = await accounts.get(callContext(http), RemoteId.parse('a1'));
    expect(found.ok && found.value).toMatchObject({
      code: '0030',
      status: 'archived',
    });
  });

  it.each([
    [
      'a type that is not known',
      'a1',
      [one(account({ ledger_account_type: { id: 'NEW' } }))],
      'response_invalid',
    ],
    ['an id that cannot be one', '../a', [], 'not_found'],
    ['no answer', 'a1', [DOWN], 'unavailable'],
    ['no record', 'a1', [reply('', 404)], 'not_found'],
  ])('fails with %s', async (_name, id, answers, code) => {
    const { http } = mockHttp(answers);
    expect(
      codeOf(await accounts.get(callContext(http), RemoteId.parse(id))),
    ).toBe(code);
  });
});

describe('a list', () => {
  it('goes on to the next page with the same size, and ends without $next', async () => {
    const { http, sent } = mockHttp([
      pageOf([account({})], '/ledger_accounts?page=2'),
      pageOf([account({ id: 'a2' })]),
    ]);
    const first = await accounts.list(callContext(http), {
      pageSize: 1,
      modifiedSince: Instant.parse('2026-01-01T00:00:00Z'),
    });
    const cursor = first.ok ? (first.value.nextCursor ?? '') : '';
    const last = await accounts.list(callContext(http), { cursor });
    expect(last.ok && last.value.nextCursor).toBeUndefined();
    expect(sent.map(({ url }) => queryOf(url))).toEqual([
      {
        attributes: 'all',
        show_included_in_chart: 'true',
        updated_or_created_since: '2026-01-01T00:00:00Z',
        page: '1',
        items_per_page: '1',
      },
      {
        attributes: 'all',
        show_included_in_chart: 'true',
        page: '2',
        items_per_page: '1',
      },
    ]);
  });

  it.each([
    ['a cursor of something else', { cursor: 'x' }, [], 'cursor_expired'],
    [
      'a cursor of a path that is not there',
      { cursor: encodeCursor({ v: 1, part: 9, page: 1, size: 1 }) },
      [],
      'cursor_expired',
    ],
    ['no answer', {}, [DOWN], 'unavailable'],
    [
      'a record that cannot be read',
      {},
      [pageOf([account({ name: '' })])],
      'response_invalid',
    ],
  ])('fails with %s', async (_name, query, answers, code) => {
    const { http } = mockHttp(answers);
    expect(codeOf(await accounts.list(callContext(http), query))).toBe(code);
  });

  it('of items has the products, then the services, then the stock', async () => {
    const { http, sent } = mockHttp([
      pageOf([item('p')]),
      pageOf([item('s')]),
      pageOf([item('k')]),
    ]);
    const ids: string[] = [];
    let cursor: string | undefined = '';
    while (cursor !== undefined) {
      const page = await items.list(callContext(http), {
        includeArchived: true,
        ...(cursor === '' ? {} : { cursor }),
      });
      ids.push(...(page.ok ? page.value.items.map(({ id }) => id) : []));
      cursor = page.ok ? page.value.nextCursor : undefined;
    }
    expect(ids).toEqual(['product:p', 'service:s', 'stock:k']);
    expect(sent.map(({ url }) => new URL(url).pathname)).toEqual([
      '/v3.1/products',
      '/v3.1/services',
      '/v3.1/stock_items',
    ]);
  });
});

describe('an item', () => {
  it('leaves out a price with tax and a side that says nothing', async () => {
    const { http } = mockHttp([
      one({
        id: 'p',
        description: 'Bread',
        active: false,
        sales_prices: [{ price: '17.0', price_includes_tax: true }],
      }),
    ]);
    const found = await items.get(
      callContext(http),
      RemoteId.parse('product:p'),
    );
    expect(found.ok && found.value).toEqual({
      id: 'product:p',
      status: 'archived',
      name: 'Bread',
      type: 'non_inventory',
    });
  });

  it.each(['bread:p', 'p', 'product:p:q'])('is not found as %s', async id => {
    const { http, sent } = mockHttp([]);
    expect(codeOf(await items.get(callContext(http), RemoteId.parse(id)))).toBe(
      'not_found',
    );
    expect(sent).toEqual([]);
  });
});

describe('a list with archived records', () => {
  it.each([
    [undefined, ['on']],
    [true, ['on', 'off']],
  ])('%s of contacts and tax rates', async (archived, ids) => {
    const query = archived === undefined ? {} : { includeArchived: archived };
    const { http } = mockHttp([
      pageOf([party('on', true), party('off', false)]),
      pageOf([rate('on', true), rate('off', false)]),
    ]);
    const parties = await contacts.list(callContext(http), query);
    const rates = await taxRates.list(callContext(http), query);
    expect(parties.ok && parties.value.items.map(({ id }) => id)).toEqual(ids);
    expect(rates.ok && rates.value.items.map(({ id }) => id)).toEqual(ids);
    expect(rates.ok && rates.value.items[0]?.ratePercent).toBe('5.5');
  });
});

it('a contact without addresses or a person has neither', async () => {
  const { http } = mockHttp([
    one({
      id: 'c1',
      name: 'Mill',
      contact_types: [{ id: 'CUSTOMER' }],
      email: 'mill@example.test',
      main_address: { address_line_1: '' },
      main_contact_person: { telephone: ' ', mobile: '07000 000000' },
    }),
  ]);
  const found = await contacts.get(callContext(http), RemoteId.parse('c1'));
  expect(found.ok && found.value).toEqual({
    id: 'c1',
    status: 'active',
    name: 'Mill',
    isCustomer: true,
    isVendor: false,
    email: 'mill@example.test',
    phone: '07000 000000',
    addresses: [],
  });
});

it('a list of all accounts asks for those outside the chart too', async () => {
  const { http, sent } = mockHttp([pageOf([])]);
  await accounts.list(callContext(http), { includeArchived: true });
  expect(queryOf(sent[0]?.url)).toEqual({
    attributes: 'all',
    page: '1',
    items_per_page: '100',
  });
});

it('a list of tracking options asks for those of transactions', async () => {
  const { http, sent } = mockHttp([pageOf([])]);
  await trackingOptions.list(callContext(http), {});
  expect(queryOf(sent[0]?.url)).toMatchObject({
    analysis_type_level: 'TRANSACTION',
  });
});

describe('an answer', () => {
  it.each([
    [200, '', { kind: 'ok' }],
    [
      401,
      fault('AccessTokenExpiredError'),
      { kind: 'error', code: 'auth_required' },
    ],
    [403, '', { kind: 'error', code: 'permission_denied' }],
    [404, '', { kind: 'error', code: 'not_found' }],
    [429, '', { kind: 'retry', reason: 'rate_limited' }],
    [504, '', { kind: 'retry', reason: 'unavailable' }],
    [
      422,
      fault('RecordInvalid'),
      {
        kind: 'error',
        code: 'rejected',
        reason: 'other',
        vendorCode: 'RecordInvalid',
      },
    ],
    [500, '{}', { kind: 'retry', reason: 'unavailable' }],
    [
      400,
      '{}',
      {
        kind: 'error',
        code: 'rejected',
        reason: 'other',
        vendorCode: '400',
      },
    ],
    [415, 'no JSON', { kind: 'error', code: 'internal', vendorCode: '415' }],
  ])('%d %s' as const, (status, bodyText, meaning) => {
    const response: HttpResponse = { status, bodyText, headers: {} };
    expect(classify(response)).toEqual(meaning);
  });
});
