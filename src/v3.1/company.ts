// The business and its financial settings as the unified CompanyInfo. Written from the OpenAPI definitions
// (read 2026-12-27) of Businesses and Financial Settings, under
// https://developer.sage.com/accounting/apis/sagebusinesscloudaccounting/3.1.0/accounting/groups/
// - The fiscal year starts on the day after `year_end_date`. The year of that date does not matter, and
//   a year that ends in February starts on March 1.
// - The country of a business is a reference, and its id is the ISO code, for example GB.

import { CompanyInfo, CountryCode, CurrencyCode } from '@billfold/server';
import { createError, err, ok } from '@billfold/server/connector';
import type {
  CallContext,
  CompanyHandler,
  Result,
} from '@billfold/server/connector';
import { z } from 'zod';
import { Ref, Text, present } from './map/common';
import { read } from './request';

const Business = z.object({ name: z.string(), country: Ref });
const Settings = z.object({
  base_currency: z.object({ id: CurrencyCode }),
  year_end_date: z.iso.date(),
  tax_number: Text,
  multi_currency_enabled: z.boolean().nullish(),
});

const DAY_MS = 86_400_000;

/** The first day of a fiscal year that ends on this day. */
function yearStart(end: string): object {
  const next = new Date(Date.parse(end) + DAY_MS);
  return end.slice(5, 7) === '02'
    ? { fiscalYearStartMonth: 3, fiscalYearStartDay: 1 }
    : {
        fiscalYearStartMonth: next.getUTCMonth() + 1,
        fiscalYearStartDay: next.getUTCDate(),
      };
}

type Business = z.infer<typeof Business>;
type Settings = z.infer<typeof Settings>;

/** The settings of the company, with its currency and its fiscal year. */
export const settingsOf = async (
  ctx: CallContext,
): Promise<Result<Settings>> => {
  const found = await ctx.http.json(
    read(ctx, { operation: 'company.settings', path: 'financial_settings' }),
    Settings,
  );
  return found.ok ? ok(found.value.value) : found;
};

const infoOf = (
  tenantId: string,
  { name, country }: Business,
  own: Settings,
): Result<CompanyInfo> => {
  const info = CompanyInfo.safeParse(
    present({
      tenantId,
      name,
      homeCurrency: own.base_currency.id,
      countryCode: CountryCode.safeParse(country?.id).data,
      ...yearStart(own.year_end_date),
      taxNumber: own.tax_number,
      multiCurrency: own.multi_currency_enabled,
    }),
  );
  return info.success ? ok(info.data) : err(createError('response_invalid'));
};

export const company: CompanyHandler = {
  get: async ctx => {
    const { tenantId } = ctx.tenant;
    const business = await ctx.http.json(
      read(ctx, {
        operation: 'company.get',
        path: `businesses/${encodeURIComponent(tenantId)}`,
      }),
      Business,
    );
    if (!business.ok) {
      return business;
    }
    const settings = await settingsOf(ctx);
    return settings.ok
      ? infoOf(tenantId, business.value.value, settings.value)
      : settings;
  },
};
