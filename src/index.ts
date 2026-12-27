// The Sage Accounting connector for Billfold. This package exports this one value.

import { ConnectorId, ok } from '@billfold/server/connector';
import type { Connector } from '@billfold/server/connector';
import { adapterOf } from './v3.1';
import { inspect } from './v3.1/inspect';
import { authOf } from './auth';
import { configFields, readSettings } from './options';

export const sageAccounting: Connector = {
  manifest: {
    id: ConnectorId.parse('sage-accounting'),
    name: 'Sage Accounting',
    pkce: true,
  },
  configFields,
  configure: options => {
    const settings = readSettings(options);
    if (!settings.ok) {
      return settings;
    }
    const adapter = adapterOf();
    return ok({
      auth: authOf(settings.value),
      adapters: [adapter],
      inspect: async () => await inspect(adapter),
    });
  },
};
