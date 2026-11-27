import { randomBytes } from 'node:crypto';

import { remap, type Remapper } from '@appsemble/lang-sdk';
import {
  AppsembleError,
  basicAuth,
  getSSRFProtectedAgents,
  throwKoaError,
} from '@appsemble/node-utils';
import { type TokenResponse, type UserInfo } from '@appsemble/types';
import axios from 'axios';
import { hash } from 'bcrypt';
import { addMinutes } from 'date-fns';
import jwt from 'jsonwebtoken';
import { type Context } from 'koa';
import { type Transaction } from 'sequelize';

import { argv } from './argv.js';
import { normalizeLoginGroups } from './loginRoleMappings.js';
import {
  type App,
  type AppMember,
  getAppDB,
  type OAuth2AuthorizationCode,
  OAuth2ClientCredentials,
} from '../models/index.js';

export class GrantError extends Error {
  status: number;

  /**
   * Additional properties to merge into the error response body.
   */
  data?: Record<string, unknown>;

  constructor(
    error:
      | 'invalid_client'
      | 'invalid_grant'
      | 'invalid_request'
      | 'invalid_scope'
      | 'totp_required'
      | 'unsupported_grant_type',
    status = 400,
    data?: Record<string, unknown>,
  ) {
    super(error);
    this.status = status;
    this.name = 'GrantError';
    this.data = data;
  }
}

export function checkTokenRequestParameters(
  query: Record<string, string[] | string>,
  allowed: string[],
): Record<string, string> {
  for (const [key, value] of Object.entries(query)) {
    if (allowed.includes(key)) {
      continue;
    }
    if (Array.isArray(value)) {
      throw new GrantError('invalid_request');
    }
  }
  return query as Record<string, string>;
}

/**
 * Check if all required scopes are granted.
 *
 * @param grantedScopes The scopes that have been granted to the client.
 * @param requiredScopes The scopes that are required to perform an operation.
 * @returns If the client is allowed to perform the operation based on the scopes.
 */
export function hasScope(grantedScopes: string, requiredScopes: string): boolean {
  const granted = grantedScopes.split(' ');
  const required = requiredScopes.split(' ');
  return required.every((scope) => granted.includes(scope));
}

/**
 * Fetch an access token as part of the authorization code OAuth2 flow.
 *
 * @param tokenUrl The URL from which to request the access token.
 * @param code The authorization code to exchange for an access token.
 * @param redirectUri The redirect URI used to get the authorization code.
 * @param clientId The OAuth2 client id.
 * @param clientSecret The OAuth2 client secret.
 * @param timeout How many milliseconds to wait for the response, if limited.
 * @returns The data from an access token response.
 */
export async function getAccessToken(
  tokenUrl: string,
  code: string,
  redirectUri: string,
  clientId: string,
  clientSecret: string,
  timeout?: number,
): Promise<TokenResponse> {
  // Exchange the authorization code for an access token and refresh token.
  const { data } = await axios.post<TokenResponse>(
    tokenUrl,
    new URLSearchParams({
      grant_type: 'authorization_code',
      // Some providers only support client credentials in the request body,
      client_id: clientId,
      client_secret: clientSecret,
      code,
      redirect_uri: redirectUri,
    }),
    {
      headers: {
        // Explicitly request JSON. Otherwise, some services, e.g. GitHub, give a bad response.
        accept: 'application/json',
        // Some providers only support basic auth,
        authorization: basicAuth(clientId, clientSecret),
      },
      timeout,
      ...(await getSSRFProtectedAgents({ hostname: new URL(tokenUrl).hostname })),
    },
  );
  return data;
}

/**
 * Get user info given an OAuth2 provider preset and a token response.
 *
 * 1. If an ID token is present, try to extract information from it.
 * 2. If the information is still  lacking, extract information from the access token.
 * 3. If the information is still lacking, fetch information from the userinfo endpoint.
 *
 * @param accessToken The access token from which to extract user data. or to request user info
 *   with.
 * @param idToken The ID token from which to extract user data.
 * @param userInfoUrl The URL from which to request userinfo, if needed.
 * @param remapper An optional remapper to apply onto the response from the user info endpoint.
 * @param userEmailsUrl The URL from which to request user emails, if needed.
 * @param groupClaim The claim which holds the groups of the user.
 * @returns A user info object constructed from the access token, id token, and userinfo endpoint.
 */
export async function getUserInfo(
  accessToken: string,
  idToken?: string,
  userInfoUrl?: string,
  remapper?: Remapper,
  userEmailsUrl?: string,
  groupClaim = 'groups',
): Promise<Partial<UserInfo>> {
  let email: string | undefined;
  let emailVerified: boolean | undefined;
  let name: string | undefined;
  let profile: string | undefined;
  let picture: string | undefined;
  let sub: string | undefined;
  let locale: string | undefined;
  let zoneinfo: string | undefined;
  let groups: string[] | undefined;
  let subscribed: boolean | undefined;

  function assign(info: UserInfo): void {
    email ??= info.email;
    emailVerified ??= info.email_verified;
    name ??= info.name;
    picture ??= info.picture;
    locale ??= info.locale;
    zoneinfo ??= info.zoneinfo;
    // The returned subject may be a number for non OpenID compliant services, e.g. GitHub.
    sub ??= typeof info.sub === 'number' ? String(info.sub) : info.sub;
    const claimedGroups = (info as unknown as Record<string, string[] | string | undefined>)[
      groupClaim
    ];
    if (!groups?.length && claimedGroups != null) {
      const normalizedGroups = normalizeLoginGroups(claimedGroups);
      if (normalizedGroups.length) {
        groups = normalizedGroups;
      }
    }
    subscribed ??= info.subscribed;
  }

  function shouldTryNext(): boolean {
    return !name || !email || !profile || !picture || !sub;
  }

  if (idToken) {
    try {
      assign(jwt.decode(idToken) as UserInfo);
    } catch {
      // No ID token was provided, or it was invalid.
      // Fall back to using the access token instead.
    }
  }

  if (shouldTryNext()) {
    try {
      assign(jwt.decode(accessToken) as UserInfo);
    } catch {
      // No ID token was provided, or it was invalid.
      // Fall back to requesting user info instead.
    }
  }

  if ((shouldTryNext() || !groups) && userInfoUrl) {
    const headers = { authorization: `Bearer ${accessToken}` };
    const { data } = await axios.get<UserInfo>(userInfoUrl, {
      headers,
      ...(await getSSRFProtectedAgents({ hostname: new URL(userInfoUrl).hostname })),
    });
    const actualData: UserInfo = remapper
      ? (remap(remapper, data, null as never) as UserInfo)
      : (data as UserInfo);
    if (!actualData.email && userEmailsUrl) {
      const { data: emailsData } = await axios.get(userEmailsUrl, {
        headers,
        ...(await getSSRFProtectedAgents({ hostname: new URL(userEmailsUrl).hostname })),
      });
      if (emailsData.length > 0) {
        actualData.email = emailsData[0].email;
      }
    }
    assign(actualData);
  }

  // Sub is very important. All other information is optional.
  if (!sub) {
    throw new AppsembleError('No subject could be found while logging in using OAuth2');
  }

  return {
    email,
    email_verified: Boolean(emailVerified),
    name,
    picture,
    sub,
    locale,
    zoneinfo,
    ...(groups ? { groups } : {}),
    subscribed,
  };
}

export async function createAppOAuth2AuthorizationCode(
  app: App,
  redirectUri: string,
  scope: string,
  appMember: AppMember,
  ctx: Context,
): Promise<OAuth2AuthorizationCode> {
  const appHost = `${app.path}.${app.OrganizationId}.${new URL(argv.host).hostname}`;
  const redirectHost = new URL(redirectUri).hostname;
  if (redirectHost !== appHost && redirectHost !== app.domain) {
    throwKoaError(ctx, 403, 'Invalid redirectUri');
  }

  const { OAuth2AuthorizationCode } = await getAppDB(app.id);
  return OAuth2AuthorizationCode.create({
    code: randomBytes(12).toString('hex'),
    expires: addMinutes(new Date(), 10),
    redirectUri,
    scope,
    AppMemberId: appMember.id,
  });
}

/**
 * Create personal OAuth2 client credentials.
 *
 * @param values The credentials to create.
 * @param transaction The transaction to create them in.
 * @returns The created credentials, including the secret, which only its hash is stored of.
 */
export async function createOAuth2ClientCredentials(
  values: Pick<
    OAuth2ClientCredentials,
    'description' | 'expires' | 'loginMethod' | 'OrganizationSsoSessionId' | 'scopes' | 'UserId'
  >,
  transaction?: Transaction,
): Promise<
  Pick<OAuth2ClientCredentials, 'created' | 'description' | 'expires' | 'id'> & {
    scopes: string[];
    secret: string;
  }
> {
  const id = randomBytes(16).toString('hex');
  const secret = randomBytes(32).toString('hex');
  const credentials = await OAuth2ClientCredentials.create(
    { ...values, id, secret: await hash(secret, 10) },
    { transaction },
  );
  return {
    created: credentials.created,
    description: credentials.description,
    id,
    expires: values.expires,
    scopes: values.scopes.split(' '),
    secret,
  };
}
