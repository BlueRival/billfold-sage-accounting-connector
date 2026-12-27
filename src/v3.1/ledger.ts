// Reads the ledger entries: every debit and credit, whatever made it. What is mapped, and the pages it
// was written from, are in map/journal.ts. The API filters by one account at most, so with several the
// list is filtered here. An entry that was deleted is left out.

import { LedgerLine } from '@billfold/server';
import type { LedgerQuery } from '@billfold/server';
import { ok } from '@billfold/server/connector';
import type { LedgerHandler } from '@billfold/server/connector';
import { settingsOf } from './company';
import { Posting, ledgerLineFrom } from './map/journal';
import { listOf, mapped, pageOf } from './reads';
import type { Part, Source } from './reads';

const POSTINGS: Source<Posting> = {
  path: 'ledger_entries',
  type: 'ledger',
  schema: Posting,
};

const isAsked =
  ({ accountIds }: LedgerQuery) =>
  ({ deleted, ledger_account: account }: Posting): boolean =>
    deleted !== true &&
    (accountIds === undefined || accountIds.some(id => id === account.id));

const LINES: Part<LedgerLine, LedgerQuery> = {
  read: async (ctx, query, at) => {
    const settings = await settingsOf(ctx);
    if (!settings.ok) {
      return settings;
    }
    const { id: home } = settings.value.base_currency;
    const { from, to, accountIds = [] } = query;
    const page = await pageOf(ctx, POSTINGS, {
      ...at,
      query: {
        from_date: from,
        to_date: to,
        ledger_account_id: accountIds.length === 1 ? accountIds[0] : undefined,
      },
    });
    if (!page.ok) {
      return page;
    }
    const records = mapped(
      page.value.records
        .filter(isAsked(query))
        .map(line => LedgerLine.safeParse(ledgerLineFrom(line, home)).data),
    );
    return records.ok
      ? ok({ records: records.value, next: page.value.next })
      : records;
  },
};

export const ledger: LedgerHandler = { list: listOf([LINES]) };
