// Reads, creates and deletes the journals that people make. What is mapped, and the pages it was written
// from, are in map/journal.ts. A journal is always in the books and in the currency of the company, needs
// a reference, and is not changed: the API has no change of one.

import { JournalEntry } from '@billfold/server';
import type { JournalEntryCreate } from '@billfold/server';
import { ok } from '@billfold/server/connector';
import type { HandlerOf } from '@billfold/server/connector';
import { settingsOf } from './company';
import { Journal, entryFrom } from './map/journal';
import { getOf, readsOf } from './reads';
import type { Source, Target } from './reads';
import { amountText, given } from './map/body';
import type { Body } from './map/body';
import { WITH_TRACKING, trackingRefused, withTracking } from './tracked';
import { createOne, currencyRefused, deleteOf } from './writes';

const SOURCE: Source<Journal> = {
  path: 'journals',
  type: 'journal_entry',
  schema: Journal,
  one: WITH_TRACKING,
};

const JOURNALS: Target<Journal, JournalEntry> = {
  source: SOURCE,
  fill: withTracking(SOURCE, ({ journal_lines: lines }) => lines),
  complete: async (ctx, journals) => {
    if (journals.length === 0) {
      return ok([]);
    }
    const settings = await settingsOf(ctx);
    if (!settings.ok) {
      return settings;
    }
    const { id: home } = settings.value.base_currency;
    return ok(
      journals.map(
        journal => JournalEntry.safeParse(entryFrom(journal, home)).data,
      ),
    );
  },
};

const PLACE = { ...SOURCE, root: 'journal' };

const bodyOf = ({
  date,
  number,
  memo,
  currency,
  lines,
}: JournalEntryCreate): Body =>
  given({
    date,
    reference: number,
    description: memo,
    journal_lines: lines.map(line => {
      const amount = amountText(line.amount, currency);
      return given({
        ledger_account_id: line.accountId,
        debit: line.side === 'debit' ? amount : '0',
        credit: line.side === 'credit' ? amount : '0',
        details: line.description,
        analysis_type_categories: line.tracking.map(({ optionId }) => optionId),
      });
    }),
  });

export const journalEntries = {
  ...readsOf(JOURNALS),
  create: async (ctx, input, options) => {
    const currency = await currencyRefused(ctx, input.currency);
    const asked = currency.ok
      ? await trackingRefused(ctx, input.lines)
      : currency;
    return asked.ok
      ? await createOne(ctx, PLACE, {
          body: bodyOf(input),
          get: getOf(JOURNALS),
          options,
        })
      : asked;
  },
  delete: deleteOf(PLACE),
} satisfies HandlerOf<'journal_entry'>;
