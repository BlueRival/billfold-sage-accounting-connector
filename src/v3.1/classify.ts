// What an answer of the API means. Written from (read 2026-12-27):
// - https://developer.sage.com/accounting/docs/v1.0.0/guides/learning/key-concepts/response-codes
//   (the statuses, and an error as a list of objects with $dataCode, $message and $source)
// The guide names no header that says how long to wait after a 429.

import type { Classification, HttpResponse } from '@billfold/server/connector';
import { z } from 'zod';
import { readJson } from '../json';

const Faults = z.array(z.object({ $dataCode: z.string() }));

const BY_STATUS: Readonly<Record<number, Classification>> = {
  401: { kind: 'error', code: 'auth_required' },
  403: { kind: 'error', code: 'permission_denied' },
  404: { kind: 'error', code: 'not_found' },
  429: { kind: 'retry', reason: 'rate_limited' },
};

// 409 and 422: the values are not allowed.
const REFUSED = [400, 409, 422];

function refused({ status, bodyText }: HttpResponse): Classification {
  const vendorCode =
    readJson(bodyText, Faults)?.[0]?.$dataCode ?? String(status);
  return REFUSED.includes(status)
    ? { kind: 'error', code: 'rejected', reason: 'other', vendorCode }
    : { kind: 'error', code: 'internal', vendorCode };
}

export function classify(response: HttpResponse): Classification {
  const { status } = response;
  if (status < 400) {
    return { kind: 'ok' };
  }
  return status >= 500
    ? { kind: 'retry', reason: 'unavailable' }
    : (BY_STATUS[status] ?? refused(response));
}
