import { createHash, generateKeyPairSync } from 'node:crypto';

import { PredefinedOrganizationRole, type TokenResponse } from '@appsemble/types';
import axios, { type AxiosResponse } from 'axios';
import MockAdapter from 'axios-mock-adapter';
import { request, setTestApp } from 'axios-test-instance';
import jwt from 'jsonwebtoken';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  App,
  getAppDB,
  Organization,
  OrganizationAppSetting,
  OrganizationMember,
  type User,
} from '../../../../../models/index.js';
import { setArgv } from '../../../../../utils/argv.js';
import { createServer } from '../../../../../utils/createServer.js';
import { encrypt } from '../../../../../utils/crypto.js';
import {
  authorizeAppMember,
  authorizeStudio,
  createTestAppMember,
  createTestUser,
  unauthorize,
} from '../../../../../utils/test/authorization.js';

const argv = {
  host: 'http://localhost',
  secret: 'test',
  aesSecret: 'testSecret',
  // Changed organization app settings reach cached app settings only when these expire.
  appServingCacheTtl: 0,
};
const amsterdam = 'https://login.amsterdam.example/realms/apps';
const redirectUri = 'http://parking.amsterdam.localhost';
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const headers = { 'content-type': 'application/json' };

let app: App;
let mock: MockAdapter;
let user: User;
let account: { sub: string; email: string; groups: string[] };
let idTokenClaims: Record<string, unknown>;
let challenges: Map<string, { challenge: string; nonce: string }>;

/**
 * Serve an OpenID Connect provider at an issuer.
 *
 * The provider signs in `account`. The authorization code of a login is its state.
 *
 * @param issuer The issuer of the provider.
 */
function mockProvider(issuer: string): void {
  mock.onGet(`${issuer}/.well-known/openid-configuration`).reply(
    200,
    JSON.stringify({
      issuer,
      // eslint-disable-next-line @typescript-eslint/naming-convention
      authorization_endpoint: `${issuer}/authorize`,
      // eslint-disable-next-line @typescript-eslint/naming-convention
      token_endpoint: `${issuer}/token`,
      // eslint-disable-next-line @typescript-eslint/naming-convention
      jwks_uri: `${issuer}/jwks`,
      // eslint-disable-next-line @typescript-eslint/naming-convention
      response_types_supported: ['code'],
      // eslint-disable-next-line @typescript-eslint/naming-convention
      id_token_signing_alg_values_supported: ['RS256'],
    }),
    headers,
  );
  mock
    .onGet(`${issuer}/jwks`)
    .reply(
      200,
      JSON.stringify({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'signing-key' }] }),
      headers,
    );
  mock.onPost(`${issuer}/token`).reply((config) => {
    const parameters = new URLSearchParams(config.data);
    const claims = { ...account, email_verified: true, name: 'Jane Doe' };
    const verifier = parameters.get('code_verifier');
    if (!verifier) {
      // An OAuth2 secret of the app, which reads the unverified claims of its token.
      return [200, JSON.stringify({ access_token: jwt.sign(claims, 'own') }), headers];
    }
    const authorization = challenges.get(parameters.get('code')!);
    if (authorization?.challenge !== createHash('sha256').update(verifier).digest('base64url')) {
      return [400, JSON.stringify({ error: 'invalid_grant' }), headers];
    }
    return [
      200,
      JSON.stringify({
        access_token: 'provider-access-token',
        token_type: 'Bearer',
        expires_in: 300,
        id_token: jwt.sign(
          {
            ...claims,
            iss: issuer,
            aud: 'amsterdam-apps',
            nonce: authorization.nonce,
            exp: Math.floor(Date.now() / 1000) + 300,
            ...idTokenClaims,
          },
          privateKey,
          { algorithm: 'RS256', keyid: 'signing-key' },
        ),
      }),
      headers,
    ];
  });
}

async function setProvider({ issuer = amsterdam, locked = false } = {}): Promise<void> {
  await OrganizationAppSetting.upsert({
    OrganizationId: 'amsterdam',
    group: 'login',
    value: {
      issuer,
      clientId: 'amsterdam-apps',
      name: 'Amsterdam account',
      icon: 'building',
      scope: 'openid email profile',
      groupClaim: 'groups',
    },
    secrets: encrypt(JSON.stringify({ clientSecret: 'amsterdam-secret' }), argv.aesSecret),
    locked,
  });
}

async function createOwnSecret(values: Record<string, unknown> = {}): Promise<number> {
  const { AppOAuth2Secret } = await getAppDB(app.id);
  const { id } = await AppOAuth2Secret.create({
    authorizationUrl: `${amsterdam}/authorize`,
    tokenUrl: `${amsterdam}/token`,
    clientId: 'parking',
    clientSecret: 'parking-secret',
    icon: 'car',
    name: 'Parking account',
    scope: 'openid email profile',
    ...values,
  });
  return id;
}

async function getLogins(): Promise<unknown[]> {
  const { data } = await request.get<{ data: { settings: string } }>('/', {
    headers: { host: 'parking.amsterdam.localhost' },
  });
  const json = data.data.settings.slice('<script>window.settings='.length, -'</script>'.length);
  return (JSON.parse(json) as { logins: unknown[] }).logins;
}

/**
 * Start a login through the inherited provider and authorize it at the provider.
 *
 * @returns The code and state for the Studio callback, and the flow cookie.
 */
async function authorize(): Promise<{ code: string; cookie: string; state: string }> {
  const response = await request.post<{ authorizationUrl: string }>(
    `/api/apps/${app.id}/login-provider/login`,
  );
  const url = new URL(response.data.authorizationUrl);
  const state = url.searchParams.get('state')!;
  challenges.set(state, {
    challenge: url.searchParams.get('code_challenge')!,
    nonce: url.searchParams.get('nonce')!,
  });
  const cookie = response.headers['set-cookie']!.map((value: string) => value.split(';')[0]);
  return { code: state, cookie: cookie.join('; '), state };
}

function verify({
  code,
  cookie,
  state,
}: {
  code: string;
  cookie?: string;
  state: string;
}): Promise<AxiosResponse<any>> {
  return request.post(
    `/api/apps/${app.id}/login-provider/verify`,
    { code, state, redirectUri, scope: 'openid', timezone: 'Europe/Amsterdam' },
    { headers: cookie ? { cookie } : {} },
  );
}

async function login(): Promise<AxiosResponse<any>> {
  return verify(await authorize());
}

function loginWithOwnSecret(id: number): Promise<AxiosResponse<any>> {
  return request.post(
    `/api/apps/${app.id}/secrets/oauth2/${id}/verify`,
    { code: 'own-code', redirectUri, scope: 'openid', timezone: 'Europe/Amsterdam' },
    { headers: { referer: 'http://localhost' } },
  );
}

/**
 * Exchange an app authorization code the way the app does.
 *
 * @param response The response of a login which succeeded.
 * @returns The ID of the app member who logged in.
 */
async function getMemberId(response: AxiosResponse<{ code: string }>): Promise<string> {
  expect(response.status).toBe(200);
  const { data } = await request.post<TokenResponse>(
    `/apps/${app.id}/auth/oauth2/token`,
    new URLSearchParams({
      client_id: `app:${app.id}`,
      code: response.data.code,
      grant_type: 'authorization_code',
      redirect_uri: redirectUri,
      scope: 'openid',
    }),
    { headers: { referer: redirectUri } },
  );
  return (jwt.decode(data.access_token) as { sub: string }).sub;
}

describe('inherited login provider', () => {
  beforeAll(async () => {
    setArgv(argv);
    await setTestApp(await createServer());
  });

  beforeEach(async () => {
    setArgv(argv);
    mock = new MockAdapter(axios as ConstructorParameters<typeof MockAdapter>[0]);
    mockProvider(amsterdam);
    account = { sub: 'jane', email: 'jane@example.com', groups: [] };
    idTokenClaims = {};
    challenges = new Map();
    user = await createTestUser();
    await Organization.create({ id: 'amsterdam', name: 'Amsterdam' });
    await OrganizationMember.create({
      OrganizationId: 'amsterdam',
      UserId: user.id,
      role: PredefinedOrganizationRole.Owner,
    });
    app = await App.create({
      OrganizationId: 'amsterdam',
      path: 'parking',
      vapidPublicKey: '',
      vapidPrivateKey: '',
      definition: {
        name: 'Parking',
        defaultPage: 'Home',
        security: {
          default: { role: 'Resident', policy: 'everyone' },
          roles: { Resident: {}, Officer: {} },
        },
      },
    });
    await setProvider();
  });

  afterEach(() => {
    mock.restore();
  });

  it('should show the inherited login while the own OAuth2 secret has no client secret', async () => {
    const id = await createOwnSecret({ clientSecret: '' });
    const inherited = await getLogins();
    const { AppOAuth2Secret } = await getAppDB(app.id);
    await AppOAuth2Secret.update({ clientSecret: 'parking-secret' }, { where: { id } });

    expect({ inherited, own: await getLogins() }).toStrictEqual({
      inherited: [{ icon: 'building', id: 'inherited', name: 'Amsterdam account', type: 'oauth2' }],
      own: [{ icon: 'car', id, name: 'Parking account', type: 'oauth2' }],
    });
  });

  it('should log in the same member again', async () => {
    const memberId = await getMemberId(await login());

    expect(await getMemberId(await login())).toBe(memberId);
  });

  it('should refuse the code without the flow cookie', async () => {
    const { code, state } = await authorize();

    expect((await verify({ code, state })).status).toBe(401);
  });

  it('should refuse an ID token with the nonce of another login', async () => {
    idTokenClaims = { nonce: 'another-login' };

    expect((await login()).status).toBe(401);
  });

  it('should refuse an ID token for another client', async () => {
    idTokenClaims = { aud: 'another-client' };

    expect((await login()).status).toBe(401);
  });

  it('should refuse a login without an email address', async () => {
    idTokenClaims = { email: undefined };

    expect((await login()).status).toBe(401);
  });

  it('should refuse a user in no group which the app maps', async () => {
    authorizeStudio(user);
    await request.patch(`/api/apps/${app.id}/login-provider`, {
      roleMappings: [{ group: 'officers', role: 'Officer' }],
    });
    unauthorize();

    const response = await login();

    expect([response.status, response.data.data]).toStrictEqual([
      403,
      { error: 'access_denied', error_description: 'noRoleMatch' },
    ]);
  });

  it('should show the provider which the app uses without its client secret', async () => {
    await setProvider({ locked: true });
    authorizeStudio(user);

    const { data } = await request.get(`/api/apps/${app.id}/login-provider`);

    const provider = {
      source: 'organization',
      locked: true,
      value: {
        issuer: amsterdam,
        clientId: 'amsterdam-apps',
        name: 'Amsterdam account',
        icon: 'building',
        scope: 'openid email profile',
        groupClaim: 'groups',
      },
    };
    expect(data).toStrictEqual({ setting: provider, inherited: provider, roleMappings: [] });
  });

  it('should refuse a new member of an invite-only app', async () => {
    await app.update({
      definition: {
        ...app.definition,
        security: { ...app.definition.security, default: { role: 'Resident', policy: 'invite' } },
      },
    });

    const response = await login();

    expect([response.status, response.data.data]).toStrictEqual([403, { error: 'access_denied' }]);
  });

  it('should let an invited member of an invite-only app link the login', async () => {
    await app.update({
      definition: {
        ...app.definition,
        security: { ...app.definition.security, default: { role: 'Resident', policy: 'invite' } },
      },
    });
    // The member accepted an invite and set a password.
    const invited = await createTestAppMember(app.id, 'jane@example.com');

    const conflict = await login();
    authorizeAppMember(app, invited);
    const link = await request.post(`/api/apps/${app.id}/members/current/link`, {
      email: conflict.data.data.email,
      externalId: conflict.data.data.externalId,
      secret: conflict.data.data.secret,
    });
    unauthorize();

    expect([conflict.status, conflict.data.data.password, link.status]).toStrictEqual([
      409,
      true,
      200,
    ]);
    expect(await getMemberId(await login())).toBe(invited.id);
  });

  it('should offer the inherited login to link an account of a member who used it', async () => {
    account.email = 'test@example.com';
    await login();
    authorizeStudio(user);

    const response = await request.post(
      `/api/users/current/auth/oauth2/apps/${app.id}/consent/agree`,
      { redirectUri, scope: 'openid' },
    );

    expect([response.status, response.data.data.logins]).toStrictEqual([409, 'oauth2:inherited']);
  });

  it('should ignore the own OAuth2 secrets under a lock and use them again after it', async () => {
    const id = await createOwnSecret();
    await setProvider({ locked: true });
    const locked = { logins: await getLogins(), own: (await loginWithOwnSecret(id)).status };
    await setProvider();

    expect({ locked, unlocked: await getLogins() }).toStrictEqual({
      locked: {
        logins: [{ icon: 'building', id: 'inherited', name: 'Amsterdam account', type: 'oauth2' }],
        own: 403,
      },
      unlocked: [{ icon: 'car', id, name: 'Parking account', type: 'oauth2' }],
    });
  });

  it('should refuse creating and updating own OAuth2 secrets under a lock', async () => {
    const id = await createOwnSecret();
    await setProvider({ locked: true });
    authorizeStudio(user);
    const secret = {
      authorizationUrl: 'https://login.example/authorize',
      tokenUrl: 'https://login.example/token',
      clientId: 'parking',
      clientSecret: 'parking-secret',
      icon: 'car',
      name: 'Parking account',
      scope: 'openid',
    };

    const created = await request.post(`/api/apps/${app.id}/secrets/oauth2`, secret);
    const updated = await request.put(`/api/apps/${app.id}/secrets/oauth2/${id}`, secret);

    expect([created.status, updated.status]).toStrictEqual([403, 403]);
  });

  it('should refuse logins under a lock until the app maps groups of the provider', async () => {
    await createOwnSecret({ roleMappings: [{ group: 'officers', role: 'Officer' }] });
    await setProvider({ locked: true });
    account.groups = ['officers'];
    const refused = await login();
    authorizeStudio(user);
    await request.patch(`/api/apps/${app.id}/login-provider`, {
      roleMappings: [{ group: 'officers', role: 'Officer' }],
    });
    unauthorize();

    expect([refused.status, refused.data.data]).toStrictEqual([403, { error: 'access_denied' }]);
    expect((await login()).status).toBe(200);
  });

  it('should keep a member of an own OAuth2 secret at the first login under a lock', async () => {
    const memberId = await getMemberId(await loginWithOwnSecret(await createOwnSecret()));
    await setProvider({ locked: true });

    expect(await getMemberId(await login())).toBe(memberId);
  });

  it('should keep a member of the last own OAuth2 secret after deleting it', async () => {
    const id = await createOwnSecret();
    const memberId = await getMemberId(await loginWithOwnSecret(id));
    authorizeStudio(user);
    await request.delete(`/api/apps/${app.id}/secrets/oauth2/${id}`);
    unauthorize();

    expect(await getMemberId(await login())).toBe(memberId);
  });

  it('should keep the members of a former issuer', async () => {
    const memberId = await getMemberId(await login());
    const other = 'https://login.amsterdam.example/realms/residents';
    mockProvider(other);
    await setProvider({ issuer: other });

    const conflict = await login();
    const { AppMember } = await getAppDB(app.id);
    authorizeAppMember(app, (await AppMember.findByPk(memberId))!);
    await request.post(`/api/apps/${app.id}/members/current/link`, {
      email: conflict.data.data.email,
      externalId: conflict.data.data.externalId,
      secret: conflict.data.data.secret,
    });
    unauthorize();
    const linked = await getMemberId(await login());
    await setProvider();

    expect([conflict.status, linked]).toStrictEqual([409, memberId]);
    expect(await getMemberId(await login())).toBe(memberId);
  });
});
