// The connector and core together, as a host uses them: a sign-in, then two reads
// through the handle. Everything else about the connector is tested on its own.

import { connect, finishSignIn, startSignIn } from '@billfold/server';
import { FakeClock, mockFetch } from '@billfold/server/testkit';
import type { Answer, SentRequest } from '@billfold/server/testkit';
import { expect, it } from 'vitest';
import { sageAccounting } from '../src';
import { SETTINGS, START } from './mock';

const API = 'https://api.accounting.sage.com/v3.1';

// Each answer has the form that the manual shows, with invented values.
const ANSWERS: Readonly<Record<string, Answer>> = {
  'POST https://oauth.accounting.sage.com/token': {
    body: {
      access_token: 'access-1',
      scope: 'full_access',
      token_type: 'bearer',
      expires_in: 300,
      refresh_token: 'refresh-1',
      refresh_token_expires_in: 2_678_400,
    },
  },
  [`GET ${API}/businesses`]: {
    body: { $items: [{ id: 'northwind', displayed_as: 'Northwind Bakery' }] },
  },
  [`GET ${API}/businesses/northwind`]: {
    body: { name: 'Northwind Bakery', country: { id: 'GB' } },
  },
  [`GET ${API}/financial_settings`]: {
    body: { base_currency: { id: 'GBP' }, year_end_date: '2026-03-31' },
  },
  [`GET ${API}/ledger_accounts`]: {
    body: {
      $items: [
        {
          id: 'acc-1200',
          name: 'Checking',
          nominal_code: 1200,
          included_in_chart: true,
          ledger_account_type: { id: 'BANK' },
        },
      ],
      $next: null,
    },
  },
};

const answer = ({ method, url }: SentRequest): Answer =>
  ANSWERS[`${method} ${url.split('?')[0] ?? ''}`] ?? { status: 404 };

it('signs in, then reads through the handle', async () => {
  const { fetch, sent } = mockFetch(answer);
  const shared = {
    connector: sageAccounting,
    options: SETTINGS,
    clock: new FakeClock(START),
    fetch,
  };
  const started = await startSignIn({
    ...shared,
    access: 'read_write',
    redirectUri: 'https://app.test/callback',
    state: 'state-1',
  });
  if (!started.ok) {
    throw new Error(started.error.code);
  }
  const finished = await finishSignIn({
    ...shared,
    session: started.value.session,
    callbackParams: { code: 'code-1', state: 'state-1' },
  });
  if (!finished.ok) {
    throw new Error(finished.error.code);
  }
  const { credentials } = finished.value;
  const books = await connect({
    ...shared,
    credentials,
    companyId: 'northwind',
    updateCredentials: async refresh => await refresh(credentials),
  });
  if (!books.ok) {
    throw new Error(books.error.code);
  }

  const company = await books.value.company.get();
  const accounts = await books.value.accounts.list();
  expect(company.ok && company.value.homeCurrency).toBe('GBP');
  expect(accounts.ok && accounts.value.items.map(({ name }) => name)).toEqual([
    'Checking',
  ]);
  expect(sent.at(-1)?.headers).toMatchObject({
    authorization: 'Bearer access-1',
    'x-business': 'northwind',
  });
});
