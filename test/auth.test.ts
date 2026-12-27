import { Credentials } from '@billfold/server/connector';
import { describe, expect, it } from 'vitest';
import { authOf, classifyOAuth } from '../src/auth';
import { SETTINGS, authContext, mockAuthHttp, reply } from './mock';

const auth = authOf(SETTINGS);
const REDIRECT = 'https://app.test/callback';

const TOKEN = {
  access_token: 'access-1',
  scope: 'full_access',
  token_type: 'bearer',
  expires_in: 300,
  refresh_token: 'refresh-1',
  refresh_token_expires_in: 2_678_400,
};
const BUSINESSES = {
  $items: [
    { id: 'b1', displayed_as: 'Northwind Bakery' },
    { id: 'b2', displayed_as: 'Northwind Mill' },
  ],
};
const CREDENTIALS = Credentials.parse({
  accessToken: 'access-1',
  accessTokenExpiresAt: '2026-01-01T00:05:00.000Z',
  refreshToken: 'refresh-1',
  refreshTokenExpiresAt: '2026-02-01T00:00:00.000Z',
  scopes: ['full_access'],
  attributes: {},
});
const callback = {
  redirectUri: REDIRECT,
  callbackParams: { code: 'code-1', state: 'state-1' },
};

describe('the sign-in address', () => {
  it.each([
    ['read', 'readonly', {}],
    [
      'read_write',
      'full_access',
      { code_challenge: 'hash', code_challenge_method: 'S256' },
    ],
  ] as const)('for %s asks for %s', (access, scope, pkce) => {
    const url = new URL(
      auth.signInUrl({
        redirectUri: REDIRECT,
        state: 's',
        access,
        ...('code_challenge' in pkce
          ? { pkceChallenge: pkce.code_challenge }
          : {}),
      }),
    );
    expect(url.origin + url.pathname).toBe(
      'https://www.sageone.com/oauth2/auth/central',
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      filter: 'apiv3.1',
      response_type: 'code',
      client_id: 'client-1',
      redirect_uri: REDIRECT,
      state: 's',
      scope,
      ...pkce,
    });
  });
});

describe('the exchange of a code', () => {
  it('gives the credentials and every business of the user', async () => {
    const { http, sent } = mockAuthHttp([reply(TOKEN), reply(BUSINESSES)]);
    const grant = await auth.exchange(authContext(http), {
      ...callback,
      pkceVerifier: 'verifier',
    });
    expect(grant.ok && grant.value).toEqual({
      credentials: CREDENTIALS,
      tenants: [
        { tenantId: 'b1', name: 'Northwind Bakery', attributes: {} },
        { tenantId: 'b2', name: 'Northwind Mill', attributes: {} },
      ],
    });
    expect(sent[0]?.body).toEqual({
      kind: 'form',
      value: {
        grant_type: 'authorization_code',
        code: 'code-1',
        redirect_uri: REDIRECT,
        code_verifier: 'verifier',
        client_id: 'client-1',
        client_secret: 'secret-1',
      },
    });
    expect(sent[1]?.headers).toMatchObject({
      authorization: 'Bearer access-1',
    });
  });

  it.each([
    ['there is no code', { error: 'access_denied' }, [], 'auth_required'],
    [
      'the code is wrong',
      callback.callbackParams,
      [reply({ error: 'invalid_grant' }, 400)],
      'auth_required',
    ],
    [
      'the businesses cannot be read',
      callback.callbackParams,
      [reply(TOKEN), reply({}, 503)],
      'unavailable',
    ],
  ])('fails when %s', async (_name, callbackParams, answers, code) => {
    const { http } = mockAuthHttp(answers);
    const grant = await auth.exchange(authContext(http), {
      ...callback,
      callbackParams,
    });
    expect(grant.ok ? '' : grant.error.code).toBe(code);
  });
});

describe('a refresh', () => {
  it('takes the new refresh token, and is never sent twice', async () => {
    const { scope: _none, ...fresh } = TOKEN;
    const { http, sent } = mockAuthHttp([
      reply({ ...fresh, access_token: 'a2', refresh_token: 'r2' }),
    ]);
    const next = await auth.refresh(authContext(http), CREDENTIALS);
    expect(next.ok && next.value).toMatchObject({
      accessToken: 'a2',
      refreshToken: 'r2',
    });
    expect(sent[0]).toMatchObject({
      retrySafe: false,
      body: {
        value: { grant_type: 'refresh_token', refresh_token: 'refresh-1' },
      },
    });
  });

  it('asks for a new sign-in without a refresh token', async () => {
    const { http, sent } = mockAuthHttp([]);
    const { refreshToken: _token, ...rest } = CREDENTIALS;
    const next = await auth.refresh(authContext(http), Credentials.parse(rest));
    expect(next.ok ? '' : next.error.code).toBe('auth_required');
    expect(sent).toEqual([]);
  });
});

describe('an answer of the sign-in', () => {
  it.each([
    [200, '{}', { kind: 'ok' }],
    [429, '', { kind: 'retry', reason: 'rate_limited' }],
    [500, '', { kind: 'retry', reason: 'unavailable' }],
    [
      400,
      '{"error":"invalid_client"}',
      { kind: 'error', code: 'config_invalid', vendorCode: 'invalid_client' },
    ],
    [
      400,
      'no JSON',
      { kind: 'error', code: 'auth_required', vendorCode: '400' },
    ],
  ])('%d %s', (status, bodyText, meaning) => {
    expect(classifyOAuth({ status, bodyText, headers: {} })).toEqual(meaning);
  });
});
