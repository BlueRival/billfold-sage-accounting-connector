import { checkConnector } from '@billfold/server/connector';
import { describe, expect, it } from 'vitest';
import { sageAccounting } from '../src';
import { SETTINGS } from './mock';

describe('the options of the Sage Accounting connector', () => {
  it('describe the connector without a fault', () => {
    expect(checkConnector(sageAccounting, SETTINGS)).toEqual([]);
  });

  it('configure the connector with one adapter', () => {
    const configured = sageAccounting.configure(SETTINGS);
    expect(
      configured.ok && configured.value.adapters.map(({ id }) => id),
    ).toEqual(['v3.1']);
  });

  it('name each option that is missing or not known', () => {
    const configured = sageAccounting.configure({
      clientId: 'client-1',
      extra: 'x',
    });
    expect(configured.ok ? [] : configured.error.issues).toEqual([
      {
        path: 'clientSecret',
        message: 'It is missing, or it is not one of the values allowed.',
      },
      { path: 'extra', message: 'There is no such option.' },
    ]);
  });
});
