# Decisions for Sage Accounting

The guides are at https://developer.sage.com/accounting/docs/v1.0.0/guides/learning. The fields of each record are in the OpenAPI
definitions at https://developer.sage.com/accounting/apis/sagebusinesscloudaccounting/3.1.0/accounting. Add `.md` to the address of a
page of either to get it as text.

## Decided

- The connector uses the API of version 3.1. A business is chosen with the header `X-Business` on every call.
- A contact is a customer or a vendor, since only one type can be assigned.
- An analysis type is a tracking category, and its categories are the options. The write of a line takes only options, so the
  connector reads each option and refuses one of another category.
- Lists do not say the tracking of lines. Where a list leaves it out and the business uses it, each record is read again.
- An item is `product:<id>`, `service:<id>` or `stock:<id>`. Its name is the description, and its price is the first one, without
  tax. A document is `invoice:<id>`, `bill:<id>` or `credit:<id>`, and a quick entry is `quick:<id>`.
- Account types: `LINE_OF_CREDIT` is a current liability, `DEPRECIATION` and `OVERHEADS` are expenses, and `DIRECT_EXPENSES` is cost of
  sales. An account outside the chart is archived. A code is read with at least four digits, and written in
  the same form.
- The fiscal year starts on the day after `year_end_date`.
- A pro forma invoice is a draft.
- A purchase is known by its reference, which is its number. The vendor's reference is its reference.
- Shipping is read as a line without an id. New lines take its place.
- What a credit or a payment on account was used for comes from the allocations of the contact. An allocation does not say which
  credit pays which document, so they are matched in order.
- A refund is a contact payment of its own type. It names a payment by the id of its payment on account, so the payments of the
  contact are read to know which one it is. What a refund does not explain is its `unallocated`.
- Tax rates are not written: the definition says "US only" at the create and at the change, and version 3.1 has only Canada, Ireland and
  the United Kingdom.
- The exchange rate that is read is the one that turns the total into the total in the home currency.
- A change of a document sends the whole document again, as the guide on line items asks. The number is left out.
- Ledger entries that are deleted are left out. A ledger line has the source that its transaction says, else `other`.
- The key of a create becomes 32 hexadecimal digits of its SHA-256 hash, since the API takes an id of that form.
- Reports are computed by core. The API has only a trial balance.

## Not settled: each needs a real business

1. The list of the types of ledger accounts. The connector knows those that
   https://developer-community.sage.com/topic/358-odd-error-message-when-trying-to-create-a-ledger_account/ shows. An account of
   another type makes the read fail.
2. The headers of an answer with status 429, and whether a sign-in can be revoked.
3. Whether a list gives deleted and void records, and drafts.
4. Whether a list with `attributes=all` holds the lines of a document, and their tracking.
5. Whether the `net_amount` of a line is after its discount, and whether the one of a document holds the shipping.
6. Which way around `exchange_rate` is, in documents and in payments.
7. Whether a ledger entry says the type of its transaction.
8. Whether a deleted ledger entry has another entry against it, and whether `from_date` and `to_date` belong to the period.
9. The `$path` of a quick entry, of an opening balance and of a payment on account in an allocation and in a refund.
10. Whether a purchase can be a draft. The definition has `status_id` and `release`, and the guide says that only a sale can.
11. How a credit is given in a new payment.
12. Whether a change of a contact, an account or an item keeps the fields that it does not send. The definitions require none.
13. Whether a change of a document keeps its number when it does not send one, and whether it keeps the amounts of the Construction
    Industry Scheme.
14. Whether an empty text clears a field, also `country_id`, and an address of empty texts an address.
15. Whether a new sale without a due date gets the one of the contact's terms.
16. Whether the amounts of a line that is written are checked against each other, and with what tolerance.
17. The `$dataCode` for a number or a name in use, for a record in use and for a closed period. Until they are known, each is
    `rejected` with the reason `other`.
18. The status of a payment that was deleted, and whether a deleted journal is still found by its id.
19. Whether the first type of price can always be used for the price of a new item.
20. Whether anything lowers the balance of a document without a payment, a credit or a refund. The aged reports of past days need
    every change (issue 15). Core checks each balance against them and refuses the report when one does not add up.
