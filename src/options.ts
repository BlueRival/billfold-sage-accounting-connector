// The options of the Sage Accounting connector, and the check of them. The client id and secret come from
// the app's page in Sage's developer self-service site:
// https://developer.sage.com/accounting/docs/v1.0.0/guides/learning/getting-started/client_app_registration

import { createError, err, ok } from '@billfold/server/connector';
import type { Result } from '@billfold/server/connector';
import type { ConfigField, Options } from '@billfold/server';
import { z } from 'zod';

const WHERE = 'The page of the app in the developer site of Sage Accounting.';

export const configFields: readonly ConfigField[] = [
  {
    key: 'clientId',
    label: 'Client ID',
    help: WHERE,
    kind: 'text',
    required: true,
  },
  {
    key: 'clientSecret',
    label: 'Client secret',
    help: WHERE,
    kind: 'secret',
    required: true,
  },
];

const Settings = z
  .strictObject({
    clientId: z.string().min(1),
    clientSecret: z.string().min(1),
  })
  .readonly();
export type Settings = z.infer<typeof Settings>;

interface Issue {
  readonly path: string;
  readonly message: string;
}

// What the connector reads of a zod issue. `keys` names options that nobody asked for.
interface Problem {
  readonly path: readonly PropertyKey[];
  readonly keys?: readonly string[];
}

const issuesOf = ({ path, keys }: Problem): readonly Issue[] =>
  keys === undefined
    ? [
        {
          path: path.map(String).join('.'),
          message: 'It is missing, or it is not one of the values allowed.',
        },
      ]
    : keys.map(key => ({ path: key, message: 'There is no such option.' }));

/** The options as the connector uses them, or `config_invalid` naming each one that is wrong. */
export function readSettings(options: Options): Result<Settings> {
  const parsed = Settings.safeParse(options);
  return parsed.success
    ? ok(parsed.data)
    : err(
        createError('config_invalid', {
          issues: parsed.error.issues.flatMap(issue => issuesOf(issue)),
        }),
      );
}
