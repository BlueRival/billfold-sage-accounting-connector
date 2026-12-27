// What this adapter can do with each type of record, in the unified model's terms.
// The reasons for each field are in the header of its handler.

import type { FieldCapability } from '@billfold/server';
import { NEW_TYPES } from './account';

const READ = {
  read: true,
  create: 'unsupported',
  update: 'unsupported',
} as const;

const UNREAD = { ...READ, read: false } as const;

/** Fields that are read and never written, apart from those that are never filled. */
function readOnly(
  read: readonly string[],
  unread: readonly string[],
): Readonly<Record<string, FieldCapability>> {
  return Object.fromEntries([
    ...read.map((name): [string, FieldCapability] => [name, READ]),
    ...unread.map((name): [string, FieldCapability] => [name, UNREAD]),
  ]);
}

type Written = readonly (readonly [string, Partial<FieldCapability>])[];

/** Fields that are written too, over those that are only read. */
const written = (
  fields: Readonly<Record<string, FieldCapability>>,
  writes: Written,
): Readonly<Record<string, FieldCapability>> => ({
  ...fields,
  ...Object.fromEntries(
    writes.map(([name, how]): [string, FieldCapability] => [
      name,
      { ...READ, create: 'optional', update: 'optional', ...how },
    ]),
  ),
});

// The API gives the first answer to a create again for 7 days.
const KEYED = { createKeySeconds: 7 * 24 * 60 * 60 } as const;

const NEEDED = { create: 'required' } as const;
const ON_CREATE = { create: 'required', update: 'unsupported' } as const;
const ON_UPDATE = { create: 'unsupported' } as const;

const READS = {
  createModes: [],
  // The manual does not say that every change of a record moves its time.
  modifiedSince: 'best_effort',
  optimisticConcurrency: false,
} as const;

const text = (maxLength: number) => ({ maxLength });

export const ACCOUNT = {
  ...READS,
  ...KEYED,
  fields: written(
    readOnly(
      [
        'id',
        'status',
        'code',
        'name',
        'type',
        'taxRateId',
        'createdAt',
        'updatedAt',
      ],
      ['version', 'description', 'currency', 'parentId'],
    ),
    [
      ['status', ON_UPDATE],
      ['code', NEEDED],
      ['name', { ...NEEDED, ...text(200) }],
      ['type', { ...ON_CREATE, values: NEW_TYPES }],
      ['taxRateId', {}],
    ],
  ),
} as const;

export const ITEM = {
  ...READS,
  ...KEYED,
  fields: written(
    readOnly(
      [
        'id',
        'status',
        'code',
        'name',
        'type',
        'sales',
        'sales.unitPrice',
        'sales.accountId',
        'sales.taxRateId',
        'purchase',
        'purchase.unitPrice',
        'purchase.accountId',
        'purchase.taxRateId',
        'purchase.description',
        'quantityOnHand',
        'createdAt',
        'updatedAt',
      ],
      ['version', 'description', 'sales.description'],
    ),
    [
      ['status', ON_UPDATE],
      ['code', {}],
      ['name', NEEDED],
      ['type', { ...ON_CREATE, values: ['non_inventory', 'service'] }],
      ['sales', NEEDED],
      ['sales.unitPrice', { update: 'unsupported' }],
      ['sales.accountId', NEEDED],
      ['sales.taxRateId', {}],
      ['purchase', {}],
      ['purchase.unitPrice', {}],
      ['purchase.accountId', {}],
      ['purchase.taxRateId', {}],
      ['purchase.description', text(250)],
    ],
  ),
  // The manual requires both accounts for a product, and one for a service.
  cases: [
    {
      when: { type: 'non_inventory' },
      fields: {
        purchase: { ...READ, create: 'required', update: 'optional' },
        'purchase.accountId': {
          ...READ,
          create: 'required',
          update: 'optional',
        },
      },
    },
  ],
} as const;

const KIND = { ...READ, create: 'required', update: 'optional' } as const;

export const CONTACT = {
  ...READS,
  ...KEYED,
  fields: written(
    readOnly(
      [
        'id',
        'status',
        'name',
        'isCustomer',
        'isVendor',
        'email',
        'phone',
        'taxNumber',
        'currency',
        'accountNumber',
        'addresses',
        'addresses.kind',
        'addresses.line1',
        'addresses.line2',
        'addresses.city',
        'addresses.region',
        'addresses.postalCode',
        'addresses.countryCode',
        'createdAt',
        'updatedAt',
      ],
      [
        'version',
        'companyName',
        'firstName',
        'lastName',
        'website',
        'addresses.line3',
        'addresses.country',
      ],
    ),
    [
      ['name', NEEDED],
      ['isCustomer', ON_CREATE],
      ['isVendor', ON_CREATE],
      ['email', {}],
      ['phone', {}],
      ['taxNumber', {}],
      ['currency', {}],
      ['accountNumber', {}],
      ['addresses', { ...NEEDED, maxItems: 2 }],
      ['addresses.kind', { ...KIND, values: ['billing', 'shipping'] }],
      ['addresses.line1', {}],
      ['addresses.line2', {}],
      ['addresses.city', {}],
      ['addresses.region', {}],
      ['addresses.postalCode', {}],
      ['addresses.countryCode', {}],
    ],
  ),
  cases: [
    {
      when: { isVendor: true },
      fields: { 'addresses.kind': { ...KIND, values: ['billing'] } },
    },
  ],
} as const;

export const TAX_RATE = {
  ...READS,
  fields: readOnly(
    ['id', 'status', 'name', 'ratePercent', 'createdAt', 'updatedAt'],
    ['version', 'code', 'appliesTo', 'reportedLikeId'],
  ),
} as const;

export const TRACKING_CATEGORY = {
  ...READS,
  fields: readOnly(
    ['id', 'status', 'name', 'kind', 'createdAt', 'updatedAt'],
    ['version'],
  ),
} as const;

export const TRACKING_OPTION = {
  ...READS,
  fields: readOnly(
    ['id', 'status', 'categoryId', 'name', 'createdAt', 'updatedAt'],
    ['version', 'parentId'],
  ),
} as const;

const DOCUMENT = [
  'id',
  'createdAt',
  'updatedAt',
  'number',
  'contactId',
  'issueDate',
  'status',
  'currency',
  'exchangeRate',
  'taxMode',
  'reference',
  'memo',
  'lines',
  'lines.id',
  'lines.description',
  'lines.itemId',
  'lines.accountId',
  'lines.quantity',
  'lines.unitPrice',
  'lines.amount',
  'lines.taxRateId',
  'lines.taxAmount',
  'lines.tracking',
  'lines.tracking.categoryId',
  'lines.tracking.optionId',
  'subtotal',
  'taxTotal',
  'total',
  'balance',
] as const;

const ALLOCATIONS = [
  'allocations',
  'allocations.documentId',
  'allocations.amount',
  'allocations.date',
] as const;

/** What the writes of every document have. */
const DOCUMENT_WRITES: Written = [
  ['contactId', NEEDED],
  ['issueDate', NEEDED],
  ['currency', ON_CREATE],
  ['taxMode', { ...NEEDED, values: ['exclusive'] }],
  ['reference', {}],
  ['memo', {}],
  ['lines', NEEDED],
  ['lines.description', NEEDED],
  ['lines.itemId', {}],
  ['lines.accountId', NEEDED],
  ['lines.quantity', {}],
  ['lines.unitPrice', {}],
  ['lines.amount', NEEDED],
  ['lines.taxRateId', NEEDED],
  ['lines.taxAmount', {}],
  ['lines.tracking', NEEDED],
  ['lines.tracking.categoryId', NEEDED],
  ['lines.tracking.optionId', NEEDED],
];

const POSTED = { createModes: ['posted'] } as const;

// The system numbers a sale. Only a sale has discounts, and one is written as an amount that is less than
// the quantity at the price: the API takes no percentage.
const sale = (more: readonly string[], writes: Written) =>
  written(
    readOnly([...DOCUMENT, 'lines.discountPercent', ...more], ['version']),
    [...DOCUMENT_WRITES, ...writes],
  );
const purchase = (more: readonly string[], writes: Written) =>
  written(
    readOnly([...DOCUMENT, ...more], ['version', 'lines.discountPercent']),
    [...DOCUMENT_WRITES, ['number', {}], ...writes],
  );

export const INVOICE = {
  ...READS,
  ...KEYED,
  createModes: ['draft', 'posted'],
  fields: sale(['dueDate'], [['dueDate', {}]]),
} as const;
export const CREDIT_NOTE = {
  ...READS,
  ...KEYED,
  ...POSTED,
  fields: sale(ALLOCATIONS, []),
} as const;
export const BILL = {
  ...READS,
  ...KEYED,
  ...POSTED,
  fields: purchase(['dueDate'], [['dueDate', NEEDED]]),
} as const;
export const VENDOR_CREDIT = {
  ...READS,
  ...KEYED,
  ...POSTED,
  fields: purchase(ALLOCATIONS, []),
} as const;

/** What a payment has to read. */
const PAID_FIELDS = readOnly(
  [
    'id',
    'createdAt',
    'updatedAt',
    'contactId',
    'date',
    'status',
    'currency',
    'exchangeRate',
    'amount',
    'accountId',
    'reference',
    'allocations',
    'allocations.documentType',
    'allocations.documentId',
    'allocations.amount',
    'unallocated',
  ],
  ['version', 'memo'],
);

/** A payment or a refund does not change once it is made. */
const paidFor = (documents: readonly string[]) =>
  ({
    ...READS,
    ...KEYED,
    fields: written(PAID_FIELDS, [
      ['contactId', ON_CREATE],
      ['date', ON_CREATE],
      ['currency', ON_CREATE],
      ['amount', ON_CREATE],
      ['accountId', ON_CREATE],
      ['reference', { update: 'unsupported', ...text(25) }],
      ['allocations', ON_CREATE],
      ['allocations.documentType', { ...ON_CREATE, values: documents }],
      ['allocations.documentId', ON_CREATE],
      ['allocations.amount', ON_CREATE],
    ]),
  }) as const;

const PAID = paidFor(['invoice']);
const BILL_PAID = paidFor(['bill']);
// Only a payment has the day of each use. A refund pays back on its own day.
const USED_ON = readOnly(['allocations.date'], []);
export const PAYMENT = { ...PAID, fields: { ...PAID.fields, ...USED_ON } };
export const BILL_PAYMENT = {
  ...BILL_PAID,
  fields: { ...BILL_PAID.fields, ...USED_ON },
};
export const REFUND = paidFor(['credit_note', 'payment']);
export const VENDOR_REFUND = paidFor(['vendor_credit', 'bill_payment']);

export const JOURNAL_ENTRY = {
  ...READS,
  ...KEYED,
  ...POSTED,
  fields: written(
    readOnly(
      [
        'id',
        'createdAt',
        'updatedAt',
        'number',
        'date',
        'currency',
        'memo',
        'status',
        'lines',
        'lines.id',
        'lines.accountId',
        'lines.side',
        'lines.amount',
        'lines.description',
        'lines.tracking',
        'lines.tracking.categoryId',
        'lines.tracking.optionId',
      ],
      [
        'version',
        'exchangeRate',
        'lines.contactId',
        'lines.taxRateId',
        'lines.taxAmount',
      ],
    ),
    [
      ['number', { ...ON_CREATE, ...text(255) }],
      ['date', ON_CREATE],
      ['currency', ON_CREATE],
      ['memo', { update: 'unsupported', ...text(200) }],
      ['lines', ON_CREATE],
      ['lines.accountId', ON_CREATE],
      ['lines.side', ON_CREATE],
      ['lines.amount', ON_CREATE],
      ['lines.description', { update: 'unsupported' }],
      ['lines.tracking', ON_CREATE],
      ['lines.tracking.categoryId', ON_CREATE],
      ['lines.tracking.optionId', ON_CREATE],
    ],
  ),
} as const;

export const LEDGER_LINE = {
  operations: ['list'],
  ...READS,
  // It is asked for by its date.
  modifiedSince: 'none',
  fields: readOnly(
    [
      'id',
      'sourceType',
      'date',
      'accountId',
      'side',
      'amount',
      'currency',
      'homeAmount',
      'description',
      'contactId',
    ],
    ['sourceId', 'tracking', 'tracking.categoryId', 'tracking.optionId'],
  ),
} as const;
