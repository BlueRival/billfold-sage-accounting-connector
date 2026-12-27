// Reads, creates and deletes the payments of customers and to vendors. What is mapped, and the pages it was written from, are
// in map/payment.ts. One path holds them and the refunds, and a filter picks the type. The ledger
// accounts of the bank accounts are read for each page, and the allocations of the contacts whose payment
// on account was used.
// - A new payment is for invoices or bills. The manual does not say how a credit is signed in one.
// - The unified payment names a ledger account and the API a bank account, so the bank account that has
//   the ledger account is looked for.
// - What is not for a document stays as a payment on account.
// - A payment is written only in the currency of the company, for the reason in document-writes.ts.

import { BillPayment, Payment } from '@billfold/server';
import type {
  BillPaymentCreate,
  CreateOptions,
  PaymentCreate,
  RefundCreate,
  VendorRefundCreate,
} from '@billfold/server';
import { createError, err, ok } from '@billfold/server/connector';
import type {
  CallContext,
  HandlerOf,
  Result,
} from '@billfold/server/connector';
import { z } from 'zod';
import { bankAccounts } from './bank';
import type { BankAccount } from './bank';
import { amountText, given, idIn } from './map/body';
import type { Body } from './map/body';
import { Paid, paymentFrom } from './map/payment';
import type { PaidRole } from './map/payment';
import type { Allocation } from './map/use';
import { getOf, readsOf } from './reads';
import type { Get, Target } from './reads';
import { allocationsOf } from './use';
import { createOne, currencyRefused, deleteOf } from './writes';

/** A record of this path, with its type. */
export const PaidOne = Paid.extend({
  transaction_type: z.object({ id: z.string() }),
});
export type PaidOne = z.infer<typeof PaidOne>;

/** Whether a part of the payment on account was used. */
const isUsed = ({ payment_on_account: rest }: Paid): boolean =>
  Number(rest?.outstanding_amount ?? 0) < Number(rest?.total_amount ?? 0);

interface Rest {
  readonly banks: readonly BankAccount[];
  readonly allocations: readonly Allocation[];
}

/** Everything else that a page of payments needs. */
async function restOf(
  ctx: CallContext,
  page: readonly Paid[],
): Promise<Result<Rest>> {
  const banks = await bankAccounts(ctx);
  if (!banks.ok) {
    return banks;
  }
  const used = page.filter(paid => isUsed(paid));
  const allocations = await allocationsOf(
    ctx,
    new Set(used.map(({ contact }) => contact.id)),
  );
  return allocations.ok
    ? ok({ banks: banks.value, allocations: allocations.value })
    : allocations;
}

const targetOf = <R>(
  type: string,
  role: PaidRole,
  schema: z.ZodType<R>,
): Target<PaidOne, R> => ({
  source: { path: 'contact_payments', type: 'payment', schema: PaidOne },
  queryOf: () => ({ transaction_type_id: type }),
  isOne: ({ transaction_type: { id } }) => id === type,
  complete: async (ctx, page) => {
    if (page.length === 0) {
      return ok([]);
    }
    const rest = await restOf(ctx, page);
    if (!rest.ok) {
      return rest;
    }
    const { banks, allocations } = rest.value;
    return ok(
      page.map(paid => {
        const bank = banks.find(({ id }) => id === paid.bank_account?.id);
        const parts = { paid, allocations, account: bank?.account };
        return schema.safeParse(paymentFrom(parts, role)).data;
      }),
    );
  },
});

const RECEIVED = targetOf(
  'CUSTOMER_RECEIPT',
  { document: 'invoice', credit: 'credit_note', side: 'customer' },
  Payment,
);
const PAID_OUT = targetOf(
  'VENDOR_PAYMENT',
  { document: 'bill', credit: 'vendor_credit', side: 'vendor' },
  BillPayment,
);

const PLACE = {
  path: 'contact_payments',
  type: 'payment',
  root: 'contact_payment',
};

/** The id of the bank account that has the ledger account. */
export async function bankOf(
  ctx: CallContext,
  accountId?: string,
): Promise<Result<string>> {
  const banks = await bankAccounts(ctx);
  if (!banks.ok) {
    return banks;
  }
  const bank = banks.value.find(({ account }) => account === accountId);
  return bank === undefined
    ? err(
        createError('rejected', {
          reason: 'account_not_allowed',
          issues: [{ path: 'accountId', message: 'It is not a bank account.' }],
        }),
      )
    : ok(bank.id);
}

type Input = PaymentCreate | BillPaymentCreate;

/** What the API has other names for than the caller. */
interface Names {
  readonly type: string;
  /** The id of the bank account. */
  readonly bank: string;
  /** The id of what each allocation is for. */
  readonly artefacts: readonly string[];
}

/** The body of a new payment or refund. */
export const paidBody = (
  input: Input | RefundCreate | VendorRefundCreate,
  { type, bank, artefacts }: Names,
): Body =>
  given({
    transaction_type_id: type,
    contact_id: input.contactId,
    bank_account_id: bank,
    date: input.date,
    total_amount: amountText(input.amount, input.currency),
    reference: input.reference,
    allocated_artefacts: input.allocations.map(
      ({ documentId, amount }, index) => ({
        artefact_id: artefacts[index] ?? idIn(documentId),
        amount: amountText(amount, input.currency),
      }),
    ),
  });

const createIn =
  <R>(type: string, get: Get<R>) =>
  async (
    ctx: CallContext,
    input: Input,
    options?: CreateOptions,
  ): Promise<Result<R>> => {
    const currency = await currencyRefused(ctx, input.currency);
    if (!currency.ok) {
      return currency;
    }
    const bank = await bankOf(ctx, input.accountId);
    return bank.ok
      ? await createOne(ctx, PLACE, {
          body: paidBody(input, {
            type,
            bank: bank.value,
            artefacts: input.allocations.map(one => idIn(one.documentId)),
          }),
          get,
          options,
        })
      : bank;
  };

export const payments = {
  ...readsOf(RECEIVED),
  create: createIn('CUSTOMER_RECEIPT', getOf(RECEIVED)),
  delete: deleteOf(PLACE),
} satisfies HandlerOf<'payment'>;

export const billPayments = {
  ...readsOf(PAID_OUT),
  create: createIn('VENDOR_PAYMENT', getOf(PAID_OUT)),
  delete: deleteOf(PLACE),
} satisfies HandlerOf<'bill_payment'>;
