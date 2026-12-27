import {
  AccountCreate,
  AccountUpdate,
  ContactCreate,
  ContactUpdate,
  ItemCreate,
  ItemUpdate,
  RemoteId,
} from '@billfold/server';
import { describe, expect, it } from 'vitest';
import { accounts } from '../../src/v3.1/account';
import { contacts } from '../../src/v3.1/contact';
import { items } from '../../src/v3.1/item';
import { callContext, mockHttp, one, pageOf } from '../mock';
import { DOWN, MADE, codeOf, pathOf, requests } from './records';

const account = one({
  id: 'd1',
  name: 'Oven',
  included_in_chart: false,
  ledger_account_type: { id: 'FIXED_ASSETS' },
});
const id = RemoteId.parse('d1');

describe('an account', () => {
  it.each([undefined, '0000', '30', '030', '00030', 'A1', '123456789'])(
    'is not made or changed with the code %s',
    async code => {
      const { http, sent } = mockHttp([account]);
      const fields = { name: 'Oven', ...(code === undefined ? {} : { code }) };
      const made = await accounts.create(
        callContext(http),
        AccountCreate.parse({ ...fields, type: 'fixed_asset' }),
        {},
      );
      expect([codeOf(made), pathOf(made), sent.length]).toEqual([
        'unsupported',
        'code',
        0,
      ]);
      const changed = await accounts.update(
        callContext(http),
        id,
        AccountUpdate.parse(code === undefined ? {} : { code }),
      );
      expect(changed.ok).toBe(code === undefined);
    },
  );

  it('is written with the code that is read', async () => {
    const { http, sent } = mockHttp([MADE, account]);
    const input = AccountUpdate.parse({ code: '0030' });
    await accounts.update(callContext(http), id, input);
    expect(requests(sent)[0]?.[1]).toEqual({
      ledger_account: { nominal_code: 30 },
    });
  });

  it('leaves the chart when it is archived', async () => {
    const { http, sent } = mockHttp([MADE, account]);
    const input = AccountUpdate.parse({ status: 'archived' });
    const found = await accounts.update(callContext(http), id, input);
    expect(found.ok && found.value.status).toBe('archived');
    expect(requests(sent)[0]).toEqual([
      'PUT ledger_accounts/d1',
      { ledger_account: { included_in_chart: false } },
    ]);
  });

  it('fails without an answer', async () => {
    const { http } = mockHttp([DOWN]);
    const input = AccountUpdate.parse({ name: 'Oven' });
    expect(codeOf(await accounts.update(callContext(http), id, input))).toBe(
      'unavailable',
    );
  });
});

const party = (type: string) =>
  one({ id: 'd1', name: 'Mill', contact_types: [{ id: type }] });
const ADDRESS = { kind: 'billing', line1: '1 Mill Lane', countryCode: 'GB' };

describe('a contact', () => {
  it('that is new sends only what it has', async () => {
    const { http, sent } = mockHttp([MADE, party('VENDOR')]);
    const input = ContactCreate.parse({
      name: 'Mill',
      isCustomer: false,
      isVendor: true,
      addresses: [],
    });
    expect((await contacts.create(callContext(http), input, {})).ok).toBe(true);
    expect(requests(sent)[0]?.[1]).toEqual({
      contact: { name: 'Mill', contact_type_ids: ['VENDOR'] },
    });
  });

  const BLANK = {
    address_line_1: '',
    address_line_2: '',
    city: '',
    region: '',
    postal_code: '',
    country_id: '',
  };
  it.each([
    [
      'CUSTOMER',
      { addresses: [ADDRESS] },
      {
        main_address: {
          ...BLANK,
          address_line_1: '1 Mill Lane',
          country_id: 'GB',
        },
        delivery_address: BLANK,
      },
    ],
    ['VENDOR', { addresses: [] }, { main_address: BLANK }],
    ['VENDOR', { email: '' }, { main_contact_person: { email: '' } }],
    [
      'VENDOR',
      { phone: '' },
      { main_contact_person: { telephone: '', mobile: '' } },
    ],
  ])('%s with %o sends %o', async (type, changes, contact) => {
    const { http, sent } = mockHttp([party(type), MADE, party(type)]);
    const input = ContactUpdate.parse(changes);
    const found = await contacts.update(callContext(http), id, input);
    expect(found.ok).toBe(true);
    expect(requests(sent)[1]).toEqual(['PUT contacts/d1', { contact }]);
  });

  it.each([
    ['no answer', {}, [DOWN], 'unavailable'],
    [
      'a delivery address of a vendor',
      { addresses: [{ ...ADDRESS, kind: 'shipping' }] },
      [party('VENDOR')],
      'unsupported',
    ],
  ])('fails with %s', async (_name, changes, answers, code) => {
    const { http } = mockHttp(answers);
    const input = ContactUpdate.parse(changes);
    expect(codeOf(await contacts.update(callContext(http), id, input))).toBe(
      code,
    );
  });

  it('is not deleted by an id that cannot be one', async () => {
    const { http, sent } = mockHttp([]);
    const found = await contacts.delete(
      callContext(http),
      RemoteId.parse('../a'),
    );
    expect([codeOf(found), sent.length]).toEqual(['not_found', 0]);
  });
});

describe('an item', () => {
  const SIDE = { accountId: 'acc-4000' };
  const bread = (type: string, price?: string) =>
    ItemCreate.parse({
      name: 'Bread',
      type,
      sales: { ...SIDE, ...(price === undefined ? {} : { unitPrice: price }) },
    });
  const READ = one({ id: 'd1', description: 'Bread', active: false });

  it('without a price needs no type of price', async () => {
    const { http, sent } = mockHttp([MADE, READ]);
    const found = await items.create(callContext(http), bread('service'), {});
    expect(found.ok).toBe(true);
    expect(requests(sent)[0]).toEqual([
      'POST services',
      {
        service: {
          description: 'Bread',
          sales_ledger_account_id: 'acc-4000',
          active: true,
        },
      },
    ]);
  });

  it.each([
    ['no types of prices', [pageOf([])], 'unsupported'],
    ['no answer for the types', [DOWN], 'unavailable'],
  ])('with a price fails with %s', async (_name, answers, code) => {
    const { http } = mockHttp(answers);
    const input = bread('non_inventory', '17');
    expect(codeOf(await items.create(callContext(http), input, {}))).toBe(code);
  });

  it('with stock is only read', async () => {
    const { http, sent } = mockHttp([]);
    const made = await items.create(callContext(http), bread('inventory'), {});
    const gone = await items.delete(
      callContext(http),
      RemoteId.parse('stock:i3'),
    );
    expect([codeOf(made), codeOf(gone), sent.length]).toEqual([
      'unsupported',
      'unsupported',
      0,
    ]);
  });

  it('keeps its status when only its name changes', async () => {
    const { http, sent } = mockHttp([MADE, READ]);
    await items.update(
      callContext(http),
      RemoteId.parse('service:d1'),
      ItemUpdate.parse({ name: 'Bread' }),
    );
    expect(requests(sent)[0]?.[1]).toEqual({
      service: { description: 'Bread' },
    });
  });

  it('is archived with its status', async () => {
    const { http, sent } = mockHttp([MADE, READ]);
    const found = await items.update(
      callContext(http),
      RemoteId.parse('product:d1'),
      ItemUpdate.parse({ status: 'archived' }),
    );
    expect(found.ok && found.value.status).toBe('archived');
    expect(requests(sent)[0]).toEqual([
      'PUT products/d1',
      { product: { active: false } },
    ]);
  });
});
