import { RemoteId } from '@billfold/server';
import type { HttpResponse } from '@billfold/server/connector';
import { describe, expect, it } from 'vitest';
import {
  bills,
  creditNotes,
  invoices,
  vendorCredits,
} from '../../src/v3.1/document';
import { callContext, mockHttp, one, pageOf } from '../mock';
import { DOWN, allocation, codeOf, document, line, requests } from './records';

const invoice = async (fields: object) => {
  const { http } = mockHttp([one(document(fields))]);
  const found = await invoices.get(
    callContext(http),
    RemoteId.parse('invoice:d1'),
  );
  return found.ok ? found.value : undefined;
};

describe('an invoice', () => {
  it.each([
    ['DRAFT', 'draft', undefined],
    ['PRO_FORMA', 'draft', 'S-1'],
    ['DISPUTED', 'open', 'S-1'],
    ['VOID', 'void', 'S-1'],
  ])('with the status %s is %s', async (id, status, number) => {
    const found = await invoice({ status: { id } });
    expect(found?.status).toBe(status);
    expect(found?.number).toBe(number);
  });

  it('has its shipping as a line without an id', async () => {
    const found = await invoice({
      shipping_net_amount: '5.0',
      shipping_tax_rate: { id: 'GB_STANDARD' },
      shipping_tax_amount: '1.0',
      total_amount: '18.0',
    });
    expect(found).toMatchObject({ subtotal: 1500, taxTotal: 300, total: 1800 });
    expect(found?.lines[1]).toEqual({
      amount: 500,
      taxRateId: 'GB_STANDARD',
      taxAmount: 100,
      tracking: [],
    });
  });

  it('without tax, with a service and a price that includes tax', async () => {
    const found = await invoice({
      total_amount: '10.0',
      invoice_lines: [
        line({
          tax_rate: null,
          tax_amount: null,
          service: { id: 's1' },
          unit_price_includes_tax: true,
        }),
      ],
    });
    expect(found?.taxMode).toBe('none');
    expect(found?.lines[0]).toEqual({
      id: 'l1',
      description: 'Bread',
      itemId: 'service:s1',
      accountId: 'acc-4000',
      quantity: '1',
      amount: 1000,
      tracking: [],
    });
  });

  it('names an item with stock by its path', async () => {
    const product = { id: 'k1', $path: '/stock_items/k1' };
    const found = await invoice({ invoice_lines: [line({ product })] });
    expect(found?.lines[0]?.itemId).toBe('stock:k1');
  });

  it.each([
    ['1.25', '0.8', '15.0', '1.25'],
    ['0.8', '1.25', '15.0', '1.25'],
    ['0.8', undefined, '15.0', '1.25'],
    [undefined, undefined, '15.0', undefined],
  ])(
    'with the rate %s and %s is worth what its totals say',
    async (exchange_rate, inverse_exchange_rate, base, rate) => {
      const found = await invoice({
        currency: { id: 'EUR' },
        exchange_rate,
        inverse_exchange_rate,
        base_currency_total_amount: base,
      });
      expect(found?.exchangeRate).toBe(rate);
    },
  );

  it('without lines cannot be read when it has a total in a wrong form', async () => {
    expect(await invoice({ total_amount: 'much' })).toBeUndefined();
    expect(
      await invoice({ invoice_lines: null, total_amount: '0' }),
    ).toMatchObject({ lines: [], total: 0 });
  });
});

const QUICK = {
  invoice_lines: undefined,
  invoice_number: undefined,
  reference: 'OB-1',
  details: 'Opening balance',
  ledger_account: { id: 'acc-4000' },
  net_amount: '12.0',
};

it('quick entries are invoices or credits by their type', async () => {
  const entries = pageOf([
    document({ ...QUICK, id: 'q1', quick_entry_type: { id: 'INVOICE' } }),
    document({ ...QUICK, id: 'q2', quick_entry_type: { id: 'CREDIT_NOTE' } }),
  ]);
  const { http, sent } = mockHttp([pageOf([]), entries, pageOf([]), entries]);
  const ids: string[] = [];
  for (const { list } of [bills, vendorCredits]) {
    const first = await list(callContext(http), {});
    const cursor = first.ok ? (first.value.nextCursor ?? '') : '';
    const last = await list(callContext(http), { cursor });
    ids.push(...(last.ok ? last.value.items.map(({ id }) => id) : []));
  }
  expect(ids).toEqual(['quick:q1', 'quick:q2']);
  expect(sent.map(({ url }) => new URL(url).pathname)).toEqual([
    '/v3.1/purchase_invoices',
    '/v3.1/purchase_quick_entries',
    '/v3.1/purchase_credit_notes',
    '/v3.1/purchase_quick_entries',
  ]);
});

describe('a credit', () => {
  const CREDIT = document({
    invoice_number: undefined,
    credit_note_number: 'C-1',
    invoice_lines: undefined,
    credit_note_lines: [line()],
    outstanding_amount: '2.0',
  });

  it.each([
    ['a customer', creditNotes, 'sales_invoices', 'invoice', 1],
    ['a vendor', vendorCredits, 'purchase_invoices', 'bill', -1],
  ])(
    'of %s was used for the documents in its allocations, in order',
    async (_name, { get }, path, name, sign) => {
      const share = (amount: number) => String(amount * sign);
      const { http } = mockHttp([
        one(CREDIT),
        allocation(
          ['x_credit_notes', 'other', share(-4)],
          ['x_credit_notes', 'd1', share(-10)],
          [path, 'i1', share(6)],
          ['contact_payments', 'refund', share(1)],
          [path, 'i2', share(7)],
        ),
      ]);
      const found = await get(callContext(http), RemoteId.parse('credit:d1'));
      expect(found.ok && found.value.allocations).toEqual([
        { documentId: `${name}:i1`, amount: 200, date: '2026-01-20' },
        { documentId: `${name}:i2`, amount: 700, date: '2026-01-20' },
      ]);
    },
  );

  it('that was not used needs no allocations', async () => {
    const { http, sent } = mockHttp([
      one({ ...CREDIT, outstanding_amount: '12.0' }),
    ]);
    const found = await creditNotes.get(
      callContext(http),
      RemoteId.parse('credit:d1'),
    );
    expect(found.ok && found.value.allocations).toEqual([]);
    expect(sent).toHaveLength(1);
  });

  it('fails when its allocations cannot be read', async () => {
    const { http } = mockHttp([one(CREDIT), DOWN]);
    const found = await creditNotes.get(
      callContext(http),
      RemoteId.parse('credit:d1'),
    );
    expect(codeOf(found)).toBe('unavailable');
  });
});

describe('a list that leaves out the tracking of lines', () => {
  const BARE = document({
    invoice_lines: [line({ analysis_type_categories: undefined })],
  });
  const { analysis_type_categories: _none, ...untracked } = line();
  const LISTED = pageOf([
    { ...BARE, invoice_lines: [untracked] },
    document({ id: 'd2' }),
  ]);
  const USED = pageOf([{ active_areas: ['SALES'] }]);
  const list = async (answers: readonly HttpResponse[]) => {
    const { http, sent } = mockHttp([LISTED, ...answers]);
    return { found: await invoices.list(callContext(http), {}), sent };
  };

  it('reads each of those records when the company uses tracking', async () => {
    const tracking = [{ id: 'ac1', analysis_type: { id: 'at1' } }];
    const { found, sent } = await list([
      USED,
      one(
        document({
          invoice_lines: [line({ analysis_type_categories: tracking })],
        }),
      ),
    ]);
    expect(
      found.ok && found.value.items.map(({ lines }) => lines[0]?.tracking),
    ).toEqual([[{ categoryId: 'at1', optionId: 'ac1' }], []]);
    expect(requests(sent)[2]?.[0]).toBe(
      'GET sales_invoices/d1?attributes=all&show_analysis_types=true',
    );
  });

  it.each([
    ['has no types', []],
    ['has types for no area', [{ active_areas: [] }, {}]],
  ])('reads no more when the company %s', async (_name, types) => {
    const { found, sent } = await list([pageOf(types)]);
    expect(found.ok && found.value.items).toHaveLength(2);
    expect(sent).toHaveLength(2);
  });

  it.each([
    ['the types', [DOWN]],
    ['a record', [USED, DOWN]],
  ])('fails when %s cannot be read', async (_name, answers) => {
    expect(codeOf((await list(answers)).found)).toBe('unavailable');
  });
});
