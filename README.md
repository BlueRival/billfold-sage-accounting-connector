# @billfold/sage-accounting

<img src="https://bluerival.com/oss/billfold/_assets/_mascot/icon_center_300.png" alt="The Billfold emperor penguin" width="180" align="right">

[![Release](https://github.com/BlueRival/billfold-sage-accounting-connector/actions/workflows/release.yml/badge.svg)](https://github.com/BlueRival/billfold-sage-accounting-connector/actions/workflows/release.yml)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/BlueRival/billfold-sage-accounting-connector/badge)](https://scorecard.dev/viewer/?uri=github.com/BlueRival/billfold-sage-accounting-connector)

**Reads and writes the books of a Sage Accounting business through the one interface of Billfold.**

[Documentation](https://bluerival.com/oss/billfold/sage-accounting) | [Change log](https://github.com/BlueRival/billfold-sage-accounting-connector/blob/main/CHANGELOG.md)

This is the Sage Accounting connector for [Billfold](https://bluerival.com/oss/billfold), for businesses in the United Kingdom,
Ireland and Canada. **It is in work, and it is not on npm yet.** It was written from Sage's published definitions and tested with
mocked answers only. It is released once a trial business has answered what the documentation leaves out. Billfold is not
affiliated with or endorsed by Sage.

- **One export:** the package gives you `sageAccounting`, which you pass to the functions of `@billfold/server`.
- **Several businesses:** one sign-in reaches every business of the user.
- **Typed:** ships its types, for `import` and for `require`.

<br clear="right">

## Install

```sh
npm install @billfold/server @billfold/sage-accounting
```

Node.js 22.18.0 or newer. The first two numbers of the version must match those of `@billfold/server`.

## Quick start

```ts
import { startSignIn } from '@billfold/server';
import { sageAccounting } from '@billfold/sage-accounting';

const started = await startSignIn({
  connector: sageAccounting,
  options: { clientId: 'your client ID', clientSecret: 'your client secret' },
  access: 'read',
  redirectUri: 'https://app.test/callback',
  state: 'a value that ties the answer to this user',
});
if (started.ok) {
  console.log(started.value.url); // Send the user to this address.
}
```

## Register an app at Sage

1. Sign in at the [developer site of Sage Accounting](https://developer.sage.com/accounting/) and create an app.
2. Add your host's sign-in callback URL to the app.
3. Copy the client ID and the client secret.

## Settings

| Key            | What it is                            |
| -------------- | ------------------------------------- |
| `clientId`     | The client ID from the app's page.    |
| `clientSecret` | The client secret from the same page. |

## Limits

Sage allows an app 150 calls at once and 1,296,000 a day, over all its users. Billfold keeps to 10 at once for each business.

## Known gaps

- Only records in the currency of the business are made. Sage does not say which way around it takes an exchange rate. Records in
  other currencies are read, and a document in one can be changed.
- A sales invoice can be a draft. Every other document is in the books as soon as it is made.
- A sale in the books is voided, and a draft is deleted. A purchase, a payment and a journal are deleted. A document that is
  paid can be neither before its payments are deleted.
- A payment and a journal do not change once they are made. A payment is for invoices or bills. What it has more than them is
  kept on account. It does not use credits.
- A refund pays back credits and payments, for its whole amount, and does not change once it is made. Sage refuses to pay back a
  payment that is used for a document: delete that payment first.
- Tax rates are only read. Sage lets an app write them only for businesses in the United States, which this version of its API does
  not have.
- A change of a document sends the whole document again. A document with amounts of the Construction Industry Scheme or of
  withholding tax is not changed, since they could be lost.
- The discount of a line is written as an amount that is less than the quantity at the price, and only a sale has one. The line
  of a purchase cannot name a service.
- A quick entry and the opening balance of a contact are read as documents of one line, and are not written.
- A new account has no type for banks, for receivables or for payables, since Sage makes those itself. An account cannot be
  deleted; it is archived, which takes it out of the chart.
- The price of an item is set when it is made. An item with stock is only read.
- A contact is a customer or a vendor. Only a customer has a delivery address.
- A ledger line does not name the record that made it, and has no tracking.
- The reports are computed from the ledger entries and the documents, on the accrual basis.
- The Start edition of Sage Accounting has no payments on account, no refunds and no purchase documents to write.

## Contribute

[CONTRIBUTING.md](https://github.com/BlueRival/billfold-sage-accounting-connector/blob/main/CONTRIBUTING.md) covers how to build and test the connector, how to open a pull request, who may
merge it and how a change is released.

## Security

Report a vulnerability privately as described in [SECURITY.md](https://github.com/BlueRival/billfold-sage-accounting-connector/blob/main/SECURITY.md).

## License

Apache License 2.0. If you need a different license, write to oss@bluerival.com and we will discuss the details.

See [LICENSE](https://github.com/BlueRival/billfold-sage-accounting-connector/blob/main/LICENSE) and [NOTICE](https://github.com/BlueRival/billfold-sage-accounting-connector/blob/main/NOTICE).
