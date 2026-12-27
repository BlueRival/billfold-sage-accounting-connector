import {
  BillCreate,
  CurrencyCode,
  InvoiceCreate,
  InvoiceUpdate,
  RemoteId,
} from '@billfold/server';
import type { Result } from '@billfold/server';
import type { HttpResponse } from '@billfold/server/connector';
import { describe, expect, it } from 'vitest';
import { bills, invoices } from '../../src/v3.1/document';
import { amountText } from '../../src/v3.1/map/body';
import { callContext, mockHttp, one, reply } from '../mock';
import {
  DOWN,
  GONE,
  MADE,
  POUNDS,
  codeOf,
  document,
  line,
  pathOf,
  requests,
} from './records';

const LINE = {
  description: 'Bread',
  accountId: 'acc-4000',
  amount: 1000,
  taxRateId: 'GB_STANDARD',
  taxAmount: 200,
  tracking: [],
};
const FIELDS = {
  contactId: 'c1',
  issueDate: '2026-01-02',
  dueDate: '2026-02-01',
  currency: 'GBP',
  taxMode: 'exclusive',
  lines: [LINE],
  post: true,
};
const SENT = {
  description: 'Bread',
  ledger_account_id: 'acc-4000',
  quantity: '1',
  unit_price: '10',
  tax_rate_id: 'GB_STANDARD',
  tax_amount: '2.00',
  analysis_type_categories: [],
};
const READ = one(document());
const RATE = one({ id: 'GB_STANDARD', percentage: '20.0' });

const id = RemoteId.parse('invoice:d1');

const create = async (changes: object, answers: readonly HttpResponse[]) => {
  const { http, sent } = mockHttp(answers);
  const input = InvoiceCreate.parse({ ...FIELDS, ...changes });
  return { found: await invoices.create(callContext(http), input), sent };
};
const update = async (changes: object, answers: readonly HttpResponse[]) => {
  const { http, sent } = mockHttp(answers);
  const input = InvoiceUpdate.parse(changes);
  return { found: await invoices.update(callContext(http), id, input), sent };
};
const lineWith = (fields: object) => ({ lines: [{ ...LINE, ...fields }] });
const { taxAmount: _tax, ...UNTAXED } = LINE;

describe('a new document', () => {
  it('is a draft when it is not posted, and names a service', async () => {
    const { found, sent } = await create(
      { ...lineWith({ itemId: 'service:s1' }), post: false },
      [POUNDS, MADE, READ],
    );
    expect(found.ok).toBe(true);
    expect(requests(sent)[1]).toEqual([
      'POST sales_invoices',
      {
        sales_invoice: {
          contact_id: 'c1',
          date: '2026-01-02',
          due_date: '2026-02-01',
          invoice_lines: [{ ...SENT, service_id: 's1' }],
          status_id: 'DRAFT',
        },
      },
    ]);
  });

  it('is made once for one key, which becomes 32 digits', async () => {
    const { http, sent } = mockHttp([POUNDS, MADE, READ, POUNDS, MADE, READ]);
    const input = InvoiceCreate.parse(FIELDS);
    await invoices.create(callContext(http), input, { key: 'order-7' });
    await invoices.create(callContext(http), input, { key: 'order-7' });
    const [, first, , , again] = requests(sent);
    expect(JSON.stringify(first)).toMatch(/"idempotency_id":"[\da-f]{32}"/);
    expect(again).toEqual(first);
    expect(sent[1]?.retrySafe).toBe(true);
  });

  it.each([
    ['20.0', 1000, '2.00'],
    ['20.0', 1003, '2.01'],
    ['17.5', -1020, '-1.79'],
    [undefined, 1000, '0.00'],
  ])(
    'with the rate %s on %d has the tax %s',
    async (percentage, amount, tax) => {
      const { sent } = await create({ lines: [{ ...UNTAXED, amount }] }, [
        POUNDS,
        one({ id: 'GB_STANDARD', percentage }),
        MADE,
        READ,
      ]);
      expect(requests(sent)[2]).toMatchObject([
        'POST sales_invoices',
        { sales_invoice: { invoice_lines: [{ tax_amount: tax }] } },
      ]);
    },
  );

  it.each([
    [
      'a rate that is not there',
      { lines: [UNTAXED] },
      [POUNDS, GONE],
      'rejected',
      'lines.taxRateId',
    ],
    [
      'no answer for the rate',
      { lines: [UNTAXED] },
      [POUNDS, DOWN],
      'unavailable',
      undefined,
    ],
    [
      'another currency',
      { currency: 'EUR' },
      [POUNDS],
      'unsupported',
      'currency',
    ],
    ['no settings', {}, [DOWN], 'unavailable', undefined],
    [
      'an amount above the price',
      lineWith({ quantity: '1', unitPrice: '9' }),
      [POUNDS],
      'unsupported',
      'lines.amount',
    ],
    [
      'an option that is not there',
      lineWith({ tracking: [{ categoryId: 'at1', optionId: 'ac1' }] }),
      [POUNDS, GONE],
      'rejected',
      'lines.tracking.optionId',
    ],
    [
      'an option of another category',
      lineWith({ tracking: [{ categoryId: 'at1', optionId: 'ac1' }] }),
      [POUNDS, one({ id: 'ac1', analysis_type: { id: 'at2' } })],
      'rejected',
      'lines.tracking.optionId',
    ],
    [
      'no answer for the option',
      lineWith({ tracking: [{ categoryId: 'at1', optionId: 'ac1' }] }),
      [POUNDS, DOWN],
      'unavailable',
      undefined,
    ],
    ['no answer', {}, [POUNDS, DOWN], 'unavailable', undefined],
  ])('fails with %s', async (_name, changes, answers, code, path) => {
    const { found, sent } = await create(changes, answers);
    expect([codeOf(found), pathOf(found)]).toEqual([code, path]);
    expect(sent).toHaveLength(answers.length);
  });

  it.each([
    ['a service', { itemId: 'service:s1' }, 'lines.itemId'],
    ['a discount', { quantity: '2', unitPrice: '6' }, 'lines.amount'],
  ])('of a vendor cannot have %s', async (_name, fields, path) => {
    const { http } = mockHttp([POUNDS]);
    const input = BillCreate.parse({ ...FIELDS, ...lineWith(fields) });
    const found = await bills.create(callContext(http), input);
    expect([codeOf(found), pathOf(found)]).toEqual(['unsupported', path]);
  });
});

describe('a change of a document', () => {
  const AGAIN = {
    contact_id: 'c1',
    date: '2026-01-02',
    invoice_lines: [
      { ...SENT, quantity: '1.0', unit_price: '10.0', tax_amount: '2.0' },
    ],
  };

  it('sends all that the document says, with the change in it', async () => {
    const now = document({
      vat_reverse_charge: false,
      invoice_lines: [line({ analysis_type_categories: null })],
      shipping_net_amount: '5.0',
      shipping_tax_rate: { id: 'GB_STANDARD' },
      main_address: { city: 'Leeds', country: { id: 'GB' }, region: null },
      delivery_address: null,
      total_amount: '17.0',
    });
    const { found, sent } = await update({ memo: 'New' }, [
      one(now),
      POUNDS,
      MADE,
      READ,
    ]);
    expect(found.ok).toBe(true);
    expect(requests(sent)[2]).toEqual([
      'PUT sales_invoices/d1',
      {
        sales_invoice: {
          ...AGAIN,
          vat_reverse_charge: false,
          shipping_net_amount: '5.0',
          shipping_tax_rate_id: 'GB_STANDARD',
          main_address: { city: 'Leeds', country_id: 'GB' },
          notes: 'New',
        },
      },
    ]);
  });

  it('of the lines and the contact replaces shipping and addresses', async () => {
    const now = document({
      shipping_net_amount: '5.0',
      main_address: { city: 'Leeds' },
      total_amount: '17.0',
    });
    const { sent } = await update({ contactId: 'c2', lines: [LINE] }, [
      one(now),
      POUNDS,
      MADE,
      READ,
    ]);
    expect(requests(sent)[2]?.[1]).toEqual({
      sales_invoice: {
        ...AGAIN,
        contact_id: 'c2',
        invoice_lines: [SENT],
        shipping_net_amount: '0',
        shipping_tax_amount: '0',
      },
    });
  });

  it('in another currency keeps the rate', async () => {
    const now = document({ currency: { id: 'EUR' }, exchange_rate: '0.8' });
    const { sent } = await update({ memo: 'New' }, [
      one(now),
      POUNDS,
      MADE,
      READ,
    ]);
    expect(requests(sent)[2]?.[1]).toEqual({
      sales_invoice: {
        ...AGAIN,
        currency_id: 'EUR',
        exchange_rate: '0.8',
        notes: 'New',
      },
    });
  });

  // A rate that is left out counts as 1, and lines that are left out are gone.
  it.each([
    ['the rate', { currency: { id: 'EUR' }, exchange_rate: null }],
    ['the lines', { invoice_lines: null }],
  ])('is not sent when %s cannot be read', async (_name, fields) => {
    const { found, sent } = await update({ memo: 'New' }, [
      one(document(fields)),
      POUNDS,
    ]);
    expect(codeOf(found)).toBe('response_invalid');
    expect(sent.map(({ method }) => method)).not.toContain('PUT');
  });

  it('keeps a draft a draft, and then puts it in the books', async () => {
    const { found, sent } = await update({ memo: 'New', post: true }, [
      one(document({ status: { id: 'DRAFT' } })),
      POUNDS,
      MADE,
      READ,
      MADE,
      READ,
    ]);
    expect(found.ok).toBe(true);
    expect(requests(sent)[2]?.[1]).toMatchObject({
      sales_invoice: { status_id: 'DRAFT' },
    });
    expect(requests(sent)[4]).toEqual([
      'POST sales_invoices/d1/release',
      undefined,
    ]);
  });

  it('of nothing sends nothing', async () => {
    const { found, sent } = await update({}, [READ, READ]);
    expect(found.ok).toBe(true);
    expect(sent.map(({ method }) => method)).toEqual(['GET', 'GET']);
  });

  const DRAFT = one(document({ status: { id: 'DRAFT' } }));
  it.each([
    ['no answer', { memo: 'New' }, [DOWN], 'unavailable'],
    ['no settings', { memo: 'New' }, [READ, DOWN], 'unavailable'],
    [
      'tax that is held back',
      { memo: 'New' },
      [one(document({ withholding_tax_amount: '1.0' }))],
      'unsupported',
    ],
    [
      'a document of the construction scheme',
      { memo: 'New' },
      [one(document({ is_cis: true }))],
      'unsupported',
    ],
    ['a document in a wrong form', {}, [one({ id: 'd1' })], 'response_invalid'],
    ['a step back to a draft', { post: false }, [READ], 'unsupported'],
    [
      'a release that fails',
      { post: true },
      [DRAFT, DRAFT, DOWN],
      'unavailable',
    ],
    [
      'lines that cannot be written',
      lineWith({ quantity: '1', unitPrice: '9' }),
      [READ],
      'unsupported',
    ],
  ])('fails with %s', async (_name, changes, answers, code) => {
    expect(codeOf((await update(changes, answers)).found)).toBe(code);
  });
});

const stateOf = (status: string) => one(document({ status: { id: status } }));

describe('the end of a document', () => {
  it('is a void with a reason for a sale in the books', async () => {
    const { http, sent } = mockHttp([READ, reply(''), stateOf('VOID')]);
    const found = await invoices.void(callContext(http), id);
    expect(found.ok && found.value.status).toBe('void');
    expect(requests(sent)[1]?.[0]).toBe(
      'DELETE sales_invoices/d1?void_reason=Voided',
    );
  });

  it.each(['VOID', 'DELETED'])('stays so when it is %s', async status => {
    const { http, sent } = mockHttp([stateOf(status), stateOf(status)]);
    expect((await invoices.void(callContext(http), id)).ok).toBe(true);
    expect(sent).toHaveLength(2);
  });

  it.each([
    ['void', 'a draft', [stateOf('DRAFT')], 'unsupported'],
    ['void', 'no answer', [DOWN], 'unavailable'],
    ['void', 'no answer to the void', [READ, DOWN], 'unavailable'],
    ['delete', 'a document in the books', [READ], 'unsupported'],
    ['delete', 'no answer', [DOWN], 'unavailable'],
  ] as const)('%s fails with %s', async (action, _name, answers, code) => {
    const { http } = mockHttp(answers);
    const found: Result<object | void> = await invoices[action](
      callContext(http),
      id,
    );
    expect(codeOf(found)).toBe(code);
  });

  it('is not for a quick entry', async () => {
    const { http, sent } = mockHttp([]);
    const quick = RemoteId.parse('quick:q1');
    const found = await invoices.delete(callContext(http), quick);
    expect([codeOf(found), sent.length]).toEqual(['unsupported', 0]);
  });
});

it('a document with tax worked out by the rate reads each rate once', async () => {
  const { sent } = await create({ lines: [UNTAXED, UNTAXED] }, [
    POUNDS,
    RATE,
    MADE,
    READ,
  ]);
  expect(sent).toHaveLength(4);
});

it('a line without a tax rate has no tax', async () => {
  const { taxRateId: _rate, ...free } = UNTAXED;
  const { sent } = await create({ taxMode: 'none', lines: [free] }, [
    POUNDS,
    MADE,
    READ,
  ]);
  expect(JSON.stringify(requests(sent)[1])).toContain('"tax_amount":"0.00"');
});

it('new lines in a currency without cents have the right price', async () => {
  const { sent } = await update(lineWith({ quantity: '4', taxAmount: 0 }), [
    one(document({ currency: { id: 'JPY' } })),
    POUNDS,
    MADE,
    READ,
  ]);
  expect(requests(sent)[2]?.[1]).toMatchObject({
    sales_invoice: { invoice_lines: [{ quantity: '4', unit_price: '250' }] },
  });
});

it('a currency without amounts has no text for one', () => {
  expect(amountText(1, CurrencyCode.parse('XAU'))).toBe('');
});

it('lines of the document keep their tracking in a change', async () => {
  const analysis_type_categories = [
    { id: 'ac1', analysis_type: { id: 'at1' } },
  ];
  const { sent } = await update({ memo: 'New' }, [
    one(document({ invoice_lines: [line({ analysis_type_categories })] })),
    POUNDS,
    MADE,
    READ,
  ]);
  expect(requests(sent)[2]?.[1]).toMatchObject({
    sales_invoice: { invoice_lines: [{ analysis_type_categories: ['ac1'] }] },
  });
});
