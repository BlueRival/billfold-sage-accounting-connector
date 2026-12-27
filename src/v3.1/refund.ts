// Reads, creates and deletes the refunds of customers and of vendors. What is mapped, and the pages it was
// written from, are in map/refund.ts.
// - The path is the one of the payments, and a filter picks the type.
// - A new refund names a credit by its id, and a payment by the id of its payment on account. So each payment
//   is read first. The guide says that a payment with allocations cannot be paid back before they are cleared.
//   The connector does not clear them, and Sage Accounting refuses such a refund.
// - The total cannot be more than the allocations, so a refund has no rest.
// - A refund is written only in the currency of the company, for the reason in document-writes.ts.

import { Refund, VendorRefund } from '@billfold/server';
import type {
  CreateOptions,
  RefundCreate,
  VendorRefundCreate,
} from '@billfold/server';
import { createError, err, ok } from '@billfold/server/connector';
import type {
  CallContext,
  HandlerOf,
  Result,
} from '@billfold/server/connector';
import type { z } from 'zod';
import { bankAccounts } from './bank';
import type { BankAccount } from './bank';
import { sum } from './map/amount';
import { idIn } from './map/body';
import type { Paid } from './map/payment';
import { namesPayment, refundFrom } from './map/refund';
import type { RefundRole } from './map/refund';
import { PaidOne, bankOf, paidBody } from './payment';
import { allOf, getOf, rawOf, readsOf } from './reads';
import type { Get, Target } from './reads';
import { createOne, currencyRefused, deleteOf, refused } from './writes';

const SOURCE = { path: 'contact_payments', type: 'refund', schema: PaidOne };
const PLACE = { ...SOURCE, root: 'contact_payment' };

/** One side of the business. */
interface Side<R> {
  readonly refund: string;
  /** The type of the payments that such a refund pays back. */
  readonly payment: string;
  readonly role: RefundRole;
  readonly schema: z.ZodType<R>;
}

/** The payments of the contacts whose refunds may name one. */
async function paymentsOf(
  ctx: CallContext,
  type: string,
  page: readonly Paid[],
): Promise<Result<readonly Paid[]>> {
  const contacts = new Set(
    page.filter(paid => namesPayment(paid)).map(({ contact }) => contact.id),
  );
  const all: Paid[] = [];
  for (const contact of contacts) {
    const found = await allOf(ctx, SOURCE, {
      contact_id: contact,
      transaction_type_id: type,
    });
    if (!found.ok) {
      return found;
    }
    all.push(...found.value);
  }
  return ok(all);
}

/** The ledger account of the bank account of a refund. */
const accountIn = (
  banks: readonly BankAccount[],
  { bank_account: bank }: Paid,
): string | undefined => banks.find(({ id }) => id === bank?.id)?.account;

const targetOf = <R>({
  refund,
  payment,
  role,
  schema,
}: Side<R>): Target<PaidOne, R> => ({
  source: SOURCE,
  queryOf: () => ({ transaction_type_id: refund }),
  isOne: ({ transaction_type: { id } }) => id === refund,
  complete: async (ctx, page) => {
    const banks = page.length === 0 ? ok([]) : await bankAccounts(ctx);
    if (!banks.ok) {
      return banks;
    }
    const payments = await paymentsOf(ctx, payment, page);
    if (!payments.ok) {
      return payments;
    }
    return ok(
      page.map(paid => {
        const account = accountIn(banks.value, paid);
        const parts = { paid, payments: payments.value, account };
        return schema.safeParse(refundFrom(parts, role)).data;
      }),
    );
  },
});

type Input = RefundCreate | VendorRefundCreate;

/** Where and why a new refund is refused because of what it pays back. */
const rejected = (index: number, message: string) =>
  err(
    createError('rejected', {
      reason: 'other',
      issues: [{ path: `allocations.${String(index)}.documentId`, message }],
    }),
  );

/** The id by which a new refund names what it pays back. */
async function artefactOf(
  ctx: CallContext,
  { documentType, documentId }: Input['allocations'][number],
  index: number,
): Promise<Result<string>> {
  if (documentType === 'credit_note' || documentType === 'vendor_credit') {
    return ok(idIn(documentId));
  }
  const payment = await rawOf(ctx, SOURCE, documentId);
  if (!payment.ok) {
    return payment.error.code === 'not_found'
      ? rejected(index, 'There is no such payment.')
      : payment;
  }
  const rest = payment.value.payment_on_account;
  return rest === undefined || rest === null
    ? rejected(index, 'All of this payment is used for documents.')
    : ok(rest.id);
}

/** The ids of everything that a new refund pays back, in its order. */
async function artefactsOf(
  ctx: CallContext,
  { allocations, amount: total }: Input,
): Promise<Result<readonly string[]>> {
  if (sum(allocations.map(({ amount }) => amount)) !== total) {
    return refused(
      'allocations',
      'A refund says what it pays back, for its whole amount.',
    );
  }
  const ids: string[] = [];
  for (const [index, part] of allocations.entries()) {
    const id = await artefactOf(ctx, part, index);
    if (!id.ok) {
      return id;
    }
    ids.push(id.value);
  }
  return ok(ids);
}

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
    const artefacts = await artefactsOf(ctx, input);
    if (!artefacts.ok) {
      return artefacts;
    }
    const bank = await bankOf(ctx, input.accountId);
    return bank.ok
      ? await createOne(ctx, PLACE, {
          body: paidBody(input, {
            type,
            bank: bank.value,
            artefacts: artefacts.value,
          }),
          get,
          options,
        })
      : bank;
  };

const handlerOf = <R>(side: Side<R>) => {
  const target = targetOf(side);
  return {
    ...readsOf(target),
    create: createIn(side.refund, getOf(target)),
    delete: deleteOf(PLACE),
  };
};

export const refunds = handlerOf({
  refund: 'CUSTOMER_REFUND',
  payment: 'CUSTOMER_RECEIPT',
  role: { credit: 'credit_note', payment: 'payment' },
  schema: Refund,
}) satisfies HandlerOf<'refund'>;

export const vendorRefunds = handlerOf({
  refund: 'VENDOR_REFUND',
  payment: 'VENDOR_PAYMENT',
  role: { credit: 'vendor_credit', payment: 'bill_payment' },
  schema: VendorRefund,
}) satisfies HandlerOf<'vendor_refund'>;
