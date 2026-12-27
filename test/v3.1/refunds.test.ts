import { RefundCreate, RemoteId } from '@billfold/server';
import type { HttpResponse } from '@billfold/server/connector';
import { describe, expect, it } from 'vitest';
import { refunds, vendorRefunds } from '../../src/v3.1/refund';
import { callContext, mockHttp, one, pageOf } from '../mock';
import { DOWN, GONE, POUNDS, codeOf, pathOf, requests } from './records';

const BANK = pageOf([{ id: 'b1', ledger_account: { id: 'acc-1200' } }]);
const id = RemoteId.parse('r1');

const record = (fields: object = {}) => ({
  id: 'r1',
  contact: { id: 'c1' },
  bank_account: { id: 'b1' },
  date: '2026-01-20',
  total_amount: '60.0',
  currency: { id: 'GBP' },
  exchange_rate: '1.0',
  transaction_type: { id: 'CUSTOMER_REFUND' },
  ...fields,
});
const part = (path: string, artefact: string, amount: string) => ({
  artefact: { id: artefact, $path: `/${path}/${artefact}` },
  amount,
});
const payment = (rest: object | null) =>
  record({
    id: 'p1',
    transaction_type: { id: 'CUSTOMER_RECEIPT' },
    payment_on_account: rest,
  });
const ON_ACCOUNT = {
  id: 'poa1',
  total_amount: '60.0',
  outstanding_amount: '60.0',
};

const read = async (answers: readonly HttpResponse[]) => {
  const { http, sent } = mockHttp(answers);
  return { found: await refunds.get(callContext(http), id), sent };
};

describe('a refund', () => {
  it('names what it pays back, and leaves the rest open', async () => {
    const { found, sent } = await read([
      one(
        record({
          allocated_artefacts: [
            part('sales_credit_notes', 'd1', '20.0'),
            part('sales_quick_entries', 'd2', '-10.0'),
            part('sales_invoices', 'd3', '5.0'),
            part('elsewhere', 'poa1', '15.0'),
            part('elsewhere', 'poa2', '10.0'),
          ],
        }),
      ),
      BANK,
      pageOf([payment(null), payment(ON_ACCOUNT)]),
    ]);
    expect(found.ok && found.value).toMatchObject({
      accountId: 'acc-1200',
      amount: 6000,
      allocations: [
        { documentType: 'credit_note', documentId: 'credit:d1', amount: 2000 },
        { documentType: 'credit_note', documentId: 'quick:d2', amount: 1000 },
        { documentType: 'payment', documentId: 'p1', amount: 1500 },
      ],
      unallocated: 1500,
    });
    expect(requests(sent)[2]?.[0]).toContain(
      'contact_id=c1&transaction_type_id=CUSTOMER_RECEIPT',
    );
  });

  it('of credits only needs no payments', async () => {
    const credits = [part('sales_credit_notes', 'd1', '60.0')];
    const { found, sent } = await read([
      one(record({ allocated_artefacts: credits })),
      BANK,
    ]);
    expect(found.ok && found.value.unallocated).toBe(0);
    expect(sent).toHaveLength(2);
  });

  it('to a customer is not one from a vendor', async () => {
    const { http } = mockHttp([one(record())]);
    expect(codeOf(await vendorRefunds.get(callContext(http), id))).toBe(
      'not_found',
    );
  });

  const NAMED = one(
    record({ allocated_artefacts: [part('elsewhere', 'poa1', '60.0')] }),
  );
  it.each([
    ['the bank accounts', [NAMED, DOWN]],
    ['the payments', [NAMED, BANK, DOWN]],
  ])('fails when %s cannot be read', async (_name, answers) => {
    const { found } = await read(answers);
    expect(codeOf(found)).toBe('unavailable');
  });
});

const PART = { documentType: 'payment', documentId: 'p1', amount: 6000 };
const FIELDS = {
  contactId: 'c1',
  date: '2026-01-20',
  currency: 'GBP',
  amount: 6000,
  accountId: 'acc-1200',
  allocations: [PART],
};
const THERE = one(payment(ON_ACCOUNT));
const NONE_LEFT = one(payment(null));
const LESS = { allocations: [{ ...PART, amount: 100 }] };
const DOCUMENT = 'allocations.0.documentId';

describe('a new refund', () => {
  it.each([
    ['of less than its amount', LESS, [POUNDS], 'unsupported', 'allocations'],
    [
      'in another currency',
      { currency: 'EUR' },
      [POUNDS],
      'unsupported',
      'currency',
    ],
    ['of no payment', {}, [POUNDS, GONE], 'rejected', DOCUMENT],
    [
      'of a payment that cannot be read',
      {},
      [POUNDS, DOWN],
      'unavailable',
      undefined,
    ],
    [
      'of a payment that is used',
      {},
      [POUNDS, NONE_LEFT],
      'rejected',
      DOCUMENT,
    ],
    [
      'from no bank account',
      { accountId: 'acc-4000' },
      [POUNDS, THERE, BANK],
      'rejected',
      'accountId',
    ],
  ])('%s is not made', async (_name, changes, answers, code, path) => {
    const { http, sent } = mockHttp(answers);
    const input = RefundCreate.parse({ ...FIELDS, ...changes });
    const found = await refunds.create(callContext(http), input, {});
    expect([codeOf(found), pathOf(found)]).toEqual([code, path]);
    expect(sent).toHaveLength(answers.length);
  });
});
