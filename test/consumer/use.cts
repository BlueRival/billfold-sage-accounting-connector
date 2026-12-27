// A user's file that loads the connector with require. It is type checked, never run.

import type { Connector } from '@billfold/server';
import { sageAccounting } from '@billfold/sage-accounting';

export const connector: Connector = sageAccounting;
