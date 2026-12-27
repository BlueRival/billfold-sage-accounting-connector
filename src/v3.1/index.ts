// The adapter for version 3.1 of the Sage Accounting API.
// Limits, from https://developer.sage.com/accounting/docs/v1.0.0/guides/learning/key-concepts/overview
// (read 2026-12-27): 1,296,000 requests a day and 150 at the same time, for the whole app. The connector
// has at most 10 open for one business, so that one does not take what the others need.

import { AdapterId } from '@billfold/server/connector';
import type { Adapter } from '@billfold/server/connector';
import { accounts } from './account';
import {
  ACCOUNT,
  BILL,
  BILL_PAYMENT,
  CONTACT,
  CREDIT_NOTE,
  INVOICE,
  ITEM,
  JOURNAL_ENTRY,
  LEDGER_LINE,
  PAYMENT,
  REFUND,
  TAX_RATE,
  TRACKING_CATEGORY,
  TRACKING_OPTION,
  VENDOR_CREDIT,
  VENDOR_REFUND,
} from './capabilities';
import { classify } from './classify';
import { company } from './company';
import { contacts } from './contact';
import { bills, creditNotes, invoices, vendorCredits } from './document';
import { items } from './item';
import { journalEntries } from './journal';
import { ledger } from './ledger';
import { billPayments, payments } from './payment';
import { refunds, vendorRefunds } from './refund';
import { taxRates } from './tax';
import { trackingCategories, trackingOptions } from './tracking';

// Core computes the reports from the ledger entries and the documents.
const ACCRUAL = { basis: ['accrual'] } as const;

const CAPABILITIES: Adapter['capabilities'] = {
  // A contact is a customer or a vendor.
  contactRoles: 'separate',
  currencies: 'any',
  objects: {
    account: ACCOUNT,
    contact: CONTACT,
    item: ITEM,
    tax_rate: TAX_RATE,
    tracking_category: TRACKING_CATEGORY,
    tracking_option: TRACKING_OPTION,
    invoice: INVOICE,
    credit_note: CREDIT_NOTE,
    payment: PAYMENT,
    bill: BILL,
    vendor_credit: VENDOR_CREDIT,
    bill_payment: BILL_PAYMENT,
    refund: REFUND,
    vendor_refund: VENDOR_REFUND,
    journal_entry: JOURNAL_ENTRY,
    ledger_line: LEDGER_LINE,
  },
  reports: {
    trial_balance: ACCRUAL,
    profit_and_loss: ACCRUAL,
    balance_sheet: ACCRUAL,
    general_ledger: ACCRUAL,
    // Every use of a payment and a credit has its day, so past days work too.
    aged_receivables: { ...ACCRUAL, anyDay: true },
    aged_payables: { ...ACCRUAL, anyDay: true },
  },
};

const LIMITS: Adapter['limits'] = [
  { kind: 'concurrency', scope: 'tenant', limit: 10 },
];

export const adapterOf = (): Adapter => ({
  id: AdapterId.parse('v3.1'),
  capabilities: CAPABILITIES,
  limits: LIMITS,
  classify,
  company,
  objects: {
    account: accounts,
    contact: contacts,
    item: items,
    tax_rate: taxRates,
    tracking_category: trackingCategories,
    tracking_option: trackingOptions,
    invoice: invoices,
    credit_note: creditNotes,
    payment: payments,
    bill: bills,
    vendor_credit: vendorCredits,
    bill_payment: billPayments,
    refund: refunds,
    vendor_refund: vendorRefunds,
    journal_entry: journalEntries,
  },
  ledger,
});
