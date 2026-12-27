import {
  JournalEntryCreate,
  LedgerQuery,
  PaymentCreate,
  RemoteId,
} from '@billfold/server';
import type { HttpResponse } from '@billfold/server/connector';
import { describe, expect, it } from 'vitest';
import { journalEntries } from '../../src/v3.1/journal';
import { ledger } from '../../src/v3.1/ledger';
import { billPayments, payments } from '../../src/v3.1/payment';
import { callContext, mockHttp, one, pageOf } from '../mock';
import {
  DOWN,
  MADE,
  POUNDS,
  allocation,
  codeOf,
  pathOf,
  requests,
} from './records';

const BANK = pageOf([
  { id: 'b0' },
  { id: 'b1', ledger_account: { id: 'acc-1200' } },
]);
const id = RemoteId.parse('p1');

const paid = (fields: object = {}) =>
  one({
    id: 'p1',
    contact: { id: 'c1' },
    bank_account: { id: 'b1' },
    date: '2026-01-20',
    total_amount: '60.0',
    base_currency_total_amount: '60.0',
    currency: { id: 'GBP' },
    exchange_rate: '1.0',
    transaction_type: { id: 'CUSTOMER_RECEIPT' },
    ...fields,
  });
const part = (path: string, amount: string) => ({
  artefact: { id: 'd1', $path: `/${path}/d1` },
  amount,
});
const ON_ACCOUNT = {
  payment_on_account: {
    id: 'poa1',
    total_amount: '20.0',
    outstanding_amount: '5.0',
  },
};

describe('a payment', () => {
  it('has what it paid at once, credits too, and what it paid later', async () => {
    const { http } = mockHttp([
      paid({
        ...ON_ACCOUNT,
        allocated_artefacts: [
          part('sales_invoices', '50.0'),
          part('sales_credit_notes', '10.0'),
          part('sales_quick_entries', '-5.0'),
          part('sales_invoices', '0.0'),
          part('bank_transfers', '5.0'),
        ],
      }),
      BANK,
      allocation(
        ['contact_payments_on_account', 'poa1', '-15'],
        ['sales_invoices', 'd2', '15'],
      ),
    ]);
    const found = await payments.get(callContext(http), id);
    expect(found.ok && found.value).toMatchObject({
      accountId: 'acc-1200',
      unallocated: 500,
      allocations: [
        { documentType: 'invoice', documentId: 'invoice:d1', amount: 5000 },
        { documentType: 'credit_note', documentId: 'credit:d1', amount: 1000 },
        { documentType: 'credit_note', documentId: 'quick:d1', amount: 500 },
        {
          documentType: 'invoice',
          documentId: 'invoice:d2',
          amount: 1500,
          date: '2026-01-20',
        },
      ],
    });
  });

  it('to a vendor that was not matched has no allocations', async () => {
    const { http } = mockHttp([
      paid({ transaction_type: { id: 'VENDOR_PAYMENT' } }),
      BANK,
    ]);
    const found = await billPayments.get(callContext(http), id);
    expect(found.ok && found.value).toMatchObject({
      allocations: [],
      unallocated: 0,
    });
  });

  it('of a customer is not one to a vendor', async () => {
    const { http } = mockHttp([paid()]);
    expect(codeOf(await billPayments.get(callContext(http), id))).toBe(
      'not_found',
    );
  });

  it.each([
    ['the bank accounts', [paid(), DOWN]],
    ['the allocations', [paid(ON_ACCOUNT), BANK, DOWN]],
  ])('fails when %s cannot be read', async (_name, answers) => {
    const { http } = mockHttp(answers);
    expect(codeOf(await payments.get(callContext(http), id))).toBe(
      'unavailable',
    );
  });

  const FIELDS = {
    contactId: 'c1',
    date: '2026-01-20',
    currency: 'GBP',
    amount: 6000,
    accountId: 'acc-1200',
    allocations: [],
  };
  it.each([
    [{}, [POUNDS, DOWN], 'unavailable', undefined],
    [{ accountId: 'acc-4000' }, [POUNDS, BANK], 'rejected', 'accountId'],
    [{ currency: 'EUR' }, [POUNDS], 'unsupported', 'currency'],
  ])('with %o is not made', async (changes, answers, code, path) => {
    const { http, sent } = mockHttp(answers);
    const input = PaymentCreate.parse({ ...FIELDS, ...changes });
    const found = await payments.create(callContext(http), input, {});
    expect([codeOf(found), pathOf(found)]).toEqual([code, path]);
    expect(sent).toHaveLength(answers.length);
  });
});

it.each([payments, billPayments, journalEntries])(
  'an empty list asks for nothing more',
  async ({ list: read }) => {
    const { http, sent } = mockHttp([pageOf([])]);
    const found = await read(callContext(http), {});
    expect(found.ok && found.value.items).toEqual([]);
    expect(sent).toHaveLength(1);
  },
);

const entryLine = (key: string, debit: string, credit: string) => ({
  id: key,
  ledger_account: { id: 'acc-5000' },
  debit,
  credit,
  analysis_type_categories: null,
});
const ENTRY = {
  id: 'j1',
  date: '2026-01-31',
  journal_lines: [
    entryLine('l1', '-10.0', '0.0'),
    entryLine('l2', '10.0', '0.0'),
    entryLine('l3', '0.0', '0.0'),
  ],
};

describe('a journal', () => {
  it('has no line of zero, and an amount below zero on the other side', async () => {
    const { http } = mockHttp([
      one({ ...ENTRY, deleted_at: '2026-02-01T00:00:00Z' }),
      POUNDS,
    ]);
    const found = await journalEntries.get(
      callContext(http),
      RemoteId.parse('j1'),
    );
    expect(found.ok && found.value).toMatchObject({
      status: 'void',
      lines: [
        { id: 'l1', side: 'credit', amount: 1000 },
        { id: 'l2', side: 'debit', amount: 1000 },
      ],
    });
  });

  it('fails when the settings cannot be read', async () => {
    const { http } = mockHttp([one(ENTRY), DOWN]);
    const found = await journalEntries.get(
      callContext(http),
      RemoteId.parse('j1'),
    );
    expect(codeOf(found)).toBe('unavailable');
  });

  it.each([
    [{ currency: 'EUR' }, [POUNDS], 'unsupported'],
    [{}, [POUNDS, MADE, DOWN], 'unavailable'],
  ])('with %o is not made', async (changes, answers, code) => {
    const { http } = mockHttp(answers);
    const line = { accountId: 'acc-5000', amount: 1000, tracking: [] };
    const input = JournalEntryCreate.parse({
      number: 'J-1',
      date: '2026-01-31',
      currency: 'GBP',
      lines: [
        { ...line, side: 'debit' },
        { ...line, side: 'credit' },
      ],
      post: true,
      ...changes,
    });
    expect(
      codeOf(await journalEntries.create(callContext(http), input, {})),
    ).toBe(code);
  });
});

const posting = (key: string, account: string, more: object = {}) => ({
  id: key,
  date: '2026-01-02',
  debit: '10.0',
  credit: '0.0',
  ledger_account: { id: account },
  ...more,
});
const PAGE = pageOf([
  posting('e1', 'a1'),
  posting('e2', 'a2', { transaction: { transaction_type: { id: 'NEW' } } }),
  posting('e3', 'a3'),
  posting('e4', 'a1', { deleted: true }),
]);
const list = async (
  accountIds: readonly string[] | undefined,
  answers: readonly HttpResponse[],
) => {
  const { http, sent } = mockHttp(answers);
  const query = LedgerQuery.parse({
    from: '2026-01-01',
    to: '2026-01-31',
    ...(accountIds === undefined ? {} : { accountIds }),
  });
  return { found: await ledger.list(callContext(http), query), sent };
};

describe('the ledger', () => {
  it.each([
    [undefined, '', ['e1', 'e2', 'e3']],
    [['a1'], '&ledger_account_id=a1', ['e1']],
    [['a1', 'a2'], '', ['e1', 'e2']],
  ])('of the accounts %o', async (accounts, filter, ids) => {
    const { found, sent } = await list(accounts, [POUNDS, PAGE]);
    expect(found.ok && found.value.items.map(line => line.id)).toEqual(ids);
    expect(found.ok && found.value.items[0]?.sourceType).toBe('other');
    expect(requests(sent)[1]?.[0]).toBe(
      `GET ledger_entries?attributes=all&from_date=2026-01-01&to_date=2026-01-31${filter}&page=1&items_per_page=100`,
    );
  });

  it.each([
    ['no settings', [DOWN], 'unavailable'],
    ['no answer', [POUNDS, DOWN], 'unavailable'],
    [
      'a line in a wrong form',
      [POUNDS, pageOf([posting('e1', 'a1', { date: 'soon' })])],
      'response_invalid',
    ],
  ])('fails with %s', async (_name, answers, code) => {
    expect(codeOf((await list(undefined, answers)).found)).toBe(code);
  });
});
