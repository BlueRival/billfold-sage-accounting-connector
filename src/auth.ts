// Sign-in for Sage Accounting: OAuth 2.0 with an authorization code and PKCE. One sign-in reaches every
// business of the user. Written from (read 2026-12-27):
// - https://developer.sage.com/accounting/docs/v1.0.0/guides/learning/authenticating/authentication
//   (an access token lives 5 minutes and a refresh token 31 days; each refresh gives a new one)
// - https://developer.sage.com/accounting/docs/v1.0.0/guides/learning/key-concepts/multi-business
//   (the list of businesses; `active_only` leaves out those without a subscription)
// The guide names no address that ends a sign-in, so there is no revoke.

import {
  Credentials,
  Tenant,
  createError,
  err,
  ok,
} from '@billfold/server/connector';
import type {
  AuthContext,
  Classification,
  ConnectorAuth,
  HttpRequest,
  HttpResponse,
  Result,
} from '@billfold/server/connector';
import { z } from 'zod';
import { readJson } from './json';
import type { Settings } from './options';
import { BASE } from './v3.1/request';

const SIGN_IN = 'https://www.sageone.com/oauth2/auth/central';
const TOKEN = 'https://oauth.accounting.sage.com/token';

const Token = z.object({
  access_token: z.string().min(1),
  expires_in: z.int().positive(),
  refresh_token: z.string().min(1),
  refresh_token_expires_in: z.int().positive(),
  scope: z.string().optional(),
});

const Businesses = z.object({
  $items: z.array(z.object({ id: z.string(), displayed_as: z.string() })),
});

const OAuthError = z.object({ error: z.string() });

/** What an answer of the token address means. */
export function classifyOAuth({
  status,
  bodyText,
}: HttpResponse): Classification {
  if (status < 400) {
    return { kind: 'ok' };
  }
  if (status === 429) {
    return { kind: 'retry', reason: 'rate_limited' };
  }
  if (status >= 500) {
    return { kind: 'retry', reason: 'unavailable' };
  }
  const vendorCode = readJson(bodyText, OAuthError)?.error ?? String(status);
  const code =
    vendorCode === 'invalid_client' ? 'config_invalid' : 'auth_required';
  return { kind: 'error', code, vendorCode };
}

type Token = z.infer<typeof Token>;

function fromToken(token: Token, now: number): Credentials {
  const after = (seconds: number): string =>
    new Date(now + seconds * 1000).toISOString();
  return Credentials.parse({
    accessToken: token.access_token,
    accessTokenExpiresAt: after(token.expires_in),
    refreshToken: token.refresh_token,
    refreshTokenExpiresAt: after(token.refresh_token_expires_in),
    ...(token.scope === undefined ? {} : { scopes: [token.scope] }),
    attributes: {},
  });
}

async function readToken(
  { http, clock }: AuthContext,
  { clientId, clientSecret }: Settings,
  ask: Readonly<Record<string, string>>,
): Promise<Result<Credentials>> {
  const request: HttpRequest = {
    method: 'POST',
    url: TOKEN,
    headers: { accept: 'application/json' },
    body: {
      kind: 'form',
      value: { ...ask, client_id: clientId, client_secret: clientSecret },
    },
    operation: 'sign_in',
    // A code and a refresh token each work once.
    retrySafe: false,
    auth: 'none',
  };
  const answer = await http.json(request, Token);
  return answer.ok ? ok(fromToken(answer.value.value, clock.now())) : answer;
}

async function tenantsOf(
  { http }: AuthContext,
  { accessToken }: Credentials,
): Promise<Result<readonly Tenant[]>> {
  const answer = await http.json(
    {
      method: 'GET',
      url: `${BASE}/businesses?active_only=true&product_family=sbc_accounting`,
      headers: {
        accept: 'application/json',
        authorization: `Bearer ${accessToken}`,
      },
      operation: 'sign_in',
      retrySafe: true,
      auth: 'none',
    },
    Businesses,
  );
  return answer.ok
    ? ok(
        answer.value.value.$items.map(({ id, displayed_as: name }) =>
          Tenant.parse({ tenantId: id, name, attributes: {} }),
        ),
      )
    : answer;
}

/** Trades the code of the callback for credentials, and names the businesses they reach. */
async function exchanged(
  ctx: AuthContext,
  settings: Settings,
  callback: Parameters<ConnectorAuth['exchange']>[1],
): ReturnType<ConnectorAuth['exchange']> {
  const { redirectUri, callbackParams, pkceVerifier } = callback;
  const { code } = callbackParams;
  if (code === undefined) {
    // The user said no, or the sign-in did not finish.
    return err(createError('auth_required'));
  }
  const credentials = await readToken(ctx, settings, {
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri,
    ...(pkceVerifier === undefined ? {} : { code_verifier: pkceVerifier }),
  });
  if (!credentials.ok) {
    return credentials;
  }
  const tenants = await tenantsOf(ctx, credentials.value);
  return tenants.ok
    ? ok({ credentials: credentials.value, tenants: tenants.value })
    : tenants;
}

/** The sign-in of the connector, with the app's keys. */
export function authOf(settings: Settings): ConnectorAuth {
  return {
    classify: classifyOAuth,
    signInUrl: ({ redirectUri, state, access, pkceChallenge }) =>
      `${SIGN_IN}?${new URLSearchParams({
        filter: 'apiv3.1',
        response_type: 'code',
        client_id: settings.clientId,
        redirect_uri: redirectUri,
        scope: access === 'read' ? 'readonly' : 'full_access',
        state,
        ...(pkceChallenge === undefined
          ? {}
          : { code_challenge: pkceChallenge, code_challenge_method: 'S256' }),
      }).toString()}`,
    exchange: async (ctx, callback) => await exchanged(ctx, settings, callback),
    refresh: async (ctx, { refreshToken }) =>
      refreshToken === undefined
        ? err(createError('auth_required'))
        : await readToken(ctx, settings, {
            grant_type: 'refresh_token',
            refresh_token: refreshToken,
          }),
  };
}
