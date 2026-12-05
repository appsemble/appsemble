import { createHash, generateKeyPairSync } from 'node:crypto';

import { basicAuth, createFormData } from '@appsemble/node-utils';
import { PredefinedOrganizationRole, type TokenResponse } from '@appsemble/types';
import axios, { type AxiosResponse } from 'axios';
import MockAdapter from 'axios-mock-adapter';
import { request, setTestApp } from 'axios-test-instance';
import jwt from 'jsonwebtoken';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  App,
  type AppMember,
  DeploymentAppSetting,
  getAppDB,
  Organization,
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
    if (parameters.get('client_id') === 'parking') {
      // An OAuth2 secret of the app, which reads the unverified claims of its token.
      return [200, JSON.stringify({ access_token: jwt.sign(claims, 'own') }), headers];
    }
    const authorization = challenges.get(parameters.get('code')!);
    const verifier = parameters.get('code_verifier') ?? '';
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

async function setProvider({
  groupClaim = 'groups',
  issuer = amsterdam,
  locked = false,
  trustEmail = false,
} = {}): Promise<void> {
  await DeploymentAppSetting.destroy({ where: { OrganizationId: 'amsterdam', group: 'login' } });
  await DeploymentAppSetting.create({
    OrganizationId: 'amsterdam',
    group: 'login',
    value: {
      issuer,
      clientId: 'amsterdam-apps',
      name: 'Amsterdam account',
      icon: 'building',
      scope: 'openid email profile',
      groupClaim,
      trustEmail,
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

/**
 * Serve the token endpoint of another provider, which knows `account` by the same subject.
 *
 * @returns The URLs of an OAuth2 secret at the other provider.
 */
function otherProvider(): { authorizationUrl: string; tokenUrl: string } {
  const other = 'https://login.example.com';
  mock
    .onPost(`${other}/token`)
    .reply(
      200,
      JSON.stringify({ access_token: jwt.sign({ ...account, email_verified: true }, 'own') }),
      headers,
    );
  return { authorizationUrl: `${other}/authorize`, tokenUrl: `${other}/token` };
}

async function getSettings(): Promise<Record<string, unknown>> {
  const { data } = await request.get<{ data: { settings: string } }>('/', {
    headers: { host: 'parking.amsterdam.localhost' },
  });
  const json = data.data.settings.slice('<script>window.settings='.length, -'</script>'.length);
  return JSON.parse(json);
}

async function getLogins(): Promise<unknown[]> {
  return (await getSettings()).logins as unknown[];
}

async function loginWithPassword(): Promise<AxiosResponse<any>> {
  const appMember = await createTestAppMember(app.id);
  return request.post(
    `/apps/${app.id}/auth/oauth2/token`,
    new URLSearchParams({
      client_id: `app:${app.id}`,
      grant_type: 'password',
      password: 'testpassword',
      scope: 'openid',
      username: appMember.email,
    }),
  );
}

/**
 * Start a login through the inherited provider and authorize it at the provider.
 *
 * @param appId The ID of the app which starts the login.
 * @returns The code and state for the Studio callback, and the flow cookie.
 */
async function authorize(appId = app.id): Promise<{ code: string; cookie: string; state: string }> {
  const response = await request.post<{ authorizationUrl: string }>(
    `/api/apps/${appId}/login-provider/login`,
    null,
    { headers: { origin: 'http://localhost' } },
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
  origin = 'http://localhost',
  state,
}: {
  code: string;
  cookie?: string;
  origin?: string;
  state: string;
}): Promise<AxiosResponse<any>> {
  return request.post(
    `/api/apps/${app.id}/login-provider/verify`,
    { code, state, redirectUri, scope: 'openid', timezone: 'Europe/Amsterdam' },
    { headers: { origin, ...(cookie ? { cookie } : {}) } },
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

function link(
  member: AppMember,
  data: { email: string; externalId: string; secret: string },
): Promise<AxiosResponse<any>> {
  authorizeAppMember(app, member);
  return request.post(`/api/apps/${app.id}/members/current/link`, data);
}

async function setInviteOnly(): Promise<void> {
  await app.update({
    definition: {
      ...app.definition,
      security: { ...app.definition.security, default: { role: 'Resident', policy: 'invite' } },
    },
  });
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
    vi.useRealTimers();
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

  it('should refuse a state which the flow cookie does not hold', async () => {
    const flow = await authorize();

    expect((await verify({ ...flow, state: 'another-login' })).status).toBe(401);
  });

  it('should refuse the flow cookie of another app', async () => {
    const { id } = await App.create({
      OrganizationId: 'amsterdam',
      path: 'permits',
      vapidPublicKey: '',
      vapidPrivateKey: '',
      definition: app.definition,
    });

    expect((await verify(await authorize(id))).status).toBe(401);
  });

  it('should refuse a login which the user completes after ten minutes', async () => {
    const flow = await authorize();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 11 * 60 * 1000);

    expect((await verify(flow)).status).toBe(401);
  });

  it('should refuse a login which a page of another origin starts', async () => {
    const response = await request.post(`/api/apps/${app.id}/login-provider/login`, null, {
      headers: { origin: 'https://example.com' },
    });

    expect(response.status).toBe(403);
  });

  it('should refuse a code which a page of another origin posts', async () => {
    const response = await verify({ ...(await authorize()), origin: 'https://example.com' });

    expect(response.status).toBe(403);
  });

  it('should refuse a code which a request with a malformed referer posts', async () => {
    const { code, cookie, state } = await authorize();

    const response = await request.post(
      `/api/apps/${app.id}/login-provider/verify`,
      { code, state, redirectUri, scope: 'openid', timezone: 'Europe/Amsterdam' },
      { headers: { cookie, referer: 'localhost' } },
    );

    expect(response.status).toBe(403);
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

  it('should give a member the role of the group which the app maps', async () => {
    authorizeStudio(user);
    await request.patch(`/api/apps/${app.id}/login-provider`, {
      roleMappings: [{ group: 'officers', role: 'Officer' }],
    });
    unauthorize();
    account.groups = ['officers'];

    const memberId = await getMemberId(await login());

    const { AppMember } = await getAppDB(app.id);
    expect((await AppMember.findByPk(memberId))?.roles).toStrictEqual(['Officer']);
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

  it('should remove the mapped roles of a member who is in no group which the app maps', async () => {
    authorizeStudio(user);
    await request.patch(`/api/apps/${app.id}/login-provider`, {
      roleMappings: [{ group: 'officers', role: 'Officer' }],
    });
    unauthorize();
    account.groups = ['officers'];
    const memberId = await getMemberId(await login());
    account.groups = [];

    const response = await login();

    const { AppMember } = await getAppDB(app.id);
    expect([response.status, (await AppMember.findByPk(memberId))?.roles]).toStrictEqual([403, []]);
  });

  it('should map only the groups in the group claim which the provider names', async () => {
    await setProvider({ groupClaim: 'roles' });
    authorizeStudio(user);
    await request.patch(`/api/apps/${app.id}/login-provider`, {
      roleMappings: [{ group: 'officers', role: 'Officer' }],
    });
    unauthorize();
    account.groups = ['officers'];

    const refused = await login();
    idTokenClaims = { roles: ['officers'] };
    const memberId = await getMemberId(await login());

    const { AppMember } = await getAppDB(app.id);
    expect(refused.status).toBe(403);
    expect((await AppMember.findByPk(memberId))?.roles).toStrictEqual(['Officer']);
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
        trustEmail: false,
      },
    };
    expect(data).toStrictEqual({ setting: provider, inherited: provider, roleMappings: [] });
  });

  it('should refuse a new member of an invite-only app', async () => {
    await setInviteOnly();

    const response = await login();

    expect([response.status, response.data.data]).toStrictEqual([403, { error: 'access_denied' }]);
  });

  it('should let an invited member of an invite-only app link the login', async () => {
    await setInviteOnly();
    // The member accepted an invite and set a password.
    const invited = await createTestAppMember(app.id, 'jane@example.com');

    const conflict = await login();
    const linked = await link(invited, conflict.data.data);
    unauthorize();

    expect([conflict.status, conflict.data.data.password, linked.status]).toStrictEqual([
      409,
      true,
      200,
    ]);
    expect(await getMemberId(await login())).toBe(invited.id);
  });

  it('should refuse a new member of an invite-only app with a demo member of the email', async () => {
    await setInviteOnly();
    const { AppMember } = await getAppDB(app.id);
    await AppMember.create({ email: 'jane@example.com', ephemeral: true, role: 'Resident' });

    const response = await login();

    expect([response.status, response.data.data]).toStrictEqual([403, { error: 'access_denied' }]);
  });

  it('should not let another member link the login of an existing account', async () => {
    const jane = await createTestAppMember(app.id, 'jane@example.com');
    const other = await createTestAppMember(app.id, 'other@example.com');

    const conflict = await login();
    const claimed = await link(other, conflict.data.data);
    const claimedByEmail = await link(other, { ...conflict.data.data, email: 'other@example.com' });
    const linked = await link(jane, conflict.data.data);
    unauthorize();

    expect([conflict.status, claimed.status, claimedByEmail.status, linked.status]).toStrictEqual([
      409, 404, 404, 200,
    ]);
    expect(await getMemberId(await login())).toBe(jane.id);
  });

  it('should not link a login which belongs to another member', async () => {
    const memberId = await getMemberId(await login());
    const { AppMember } = await getAppDB(app.id);
    await AppMember.update({ email: 'jane.doe@example.com' }, { where: { id: memberId } });
    const other = await createTestAppMember(app.id, 'jane@example.com');

    const linked = await link(other, {
      email: 'jane@example.com',
      externalId: 'jane',
      secret: 'oauth2:inherited',
    });
    unauthorize();

    expect(linked.status).toBe(404);
    expect(await getMemberId(await login())).toBe(memberId);
  });

  it('should not link a pending login of a former issuer', async () => {
    const jane = await createTestAppMember(app.id, 'jane@example.com');
    const conflict = await login();
    await setProvider({ issuer: 'https://login.amsterdam.example/realms/residents' });

    const linked = await link(jane, conflict.data.data);
    unauthorize();

    expect([conflict.status, linked.status]).toStrictEqual([409, 404]);
  });

  it('should log in a member by email address only through a provider trusted with it', async () => {
    const jane = await createTestAppMember(app.id, 'jane@example.com');
    await jane.update({ emailVerified: true });

    const untrusted = await login();
    await setProvider({ trustEmail: true });

    expect([untrusted.status, await getMemberId(await login())]).toStrictEqual([409, jane.id]);
  });

  it('should log in a member by an email address which the provider writes in capitals', async () => {
    const jane = await createTestAppMember(app.id, 'jane@example.com');
    await jane.update({ emailVerified: true });
    await setProvider({ trustEmail: true });
    account.email = 'Jane@Example.com';

    expect(await getMemberId(await login())).toBe(jane.id);
  });

  it('should not log in a demo member by email address through a provider trusted with it', async () => {
    const { AppMember } = await getAppDB(app.id);
    const demo = await AppMember.create({
      email: 'jane@example.com',
      emailVerified: true,
      ephemeral: true,
      role: 'Resident',
    });
    await setProvider({ trustEmail: true });

    expect(await getMemberId(await login())).not.toBe(demo.id);
  });

  it('should not log in a member by an unverified email address', async () => {
    const jane = await createTestAppMember(app.id, 'jane@example.com');
    await jane.update({ emailVerified: true });
    await setProvider({ trustEmail: true });
    idTokenClaims = { email_verified: false };

    expect((await login()).status).toBe(403);
  });

  it('should not log in a member by an email address which the member did not verify', async () => {
    // Anyone can register an app member with the email address of someone else.
    await createTestAppMember(app.id, 'jane@example.com');
    await setProvider({ trustEmail: true });

    expect((await login()).status).toBe(409);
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

  it('should not offer the login of a former issuer to link an account', async () => {
    account.email = 'test@example.com';
    await login();
    await setProvider({ issuer: 'https://login.amsterdam.example/realms/residents' });
    authorizeStudio(user);

    const response = await request.post(
      `/api/users/current/auth/oauth2/apps/${app.id}/consent/agree`,
      { redirectUri, scope: 'openid' },
    );

    expect([response.status, response.data.data.logins]).toStrictEqual([409, '']);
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

  it('should refuse logins while the own OAuth2 secrets with role mappings lack a client secret', async () => {
    await createOwnSecret({
      clientSecret: '',
      roleMappings: [{ group: 'officers', role: 'Officer' }],
    });
    account.groups = ['officers'];

    const response = await login();

    expect([response.status, response.data.data]).toStrictEqual([403, { error: 'access_denied' }]);
  });

  it('should offer only a locked provider on the login page', async () => {
    await app.update({ showAppsembleLogin: true });
    const { AppSamlSecret } = await getAppDB(app.id);
    await AppSamlSecret.create({
      entityId: 'https://saml.amsterdam.example/metadata.xml',
      ssoUrl: 'https://saml.amsterdam.example/login',
      idpCertificate: '',
      icon: 'user',
      name: 'Amsterdam SAML',
      spCertificate: '',
      spPrivateKey: '',
      spPublicKey: '',
    });
    await setProvider({ locked: true });

    expect(await getSettings()).toMatchObject({
      logins: [{ icon: 'building', id: 'inherited', name: 'Amsterdam account', type: 'oauth2' }],
      showAppsembleLogin: false,
      showAppsembleOAuth2Login: false,
    });
  });

  it('should refuse the password login of an app under a lock', async () => {
    await app.update({ showAppsembleLogin: true });
    await setProvider({ locked: true });

    const password = await loginWithPassword();
    const registration = await request.post(
      `/api/apps/${app.id}/auth/email/register`,
      createFormData({
        email: 'new@amsterdam.example',
        password: 'password',
        timezone: 'Europe/Amsterdam',
      }),
    );

    expect([password.status, registration.status]).toStrictEqual([403, 403]);
  });

  it('should keep the password login of an app whose provider is not locked', async () => {
    await app.update({ showAppsembleLogin: true });

    expect((await loginWithPassword()).status).toBe(200);
  });

  it('should refuse Appsemble accounts on an app under a lock', async () => {
    const { AppMember, OAuth2AuthorizationCode } = await getAppDB(app.id);
    await AppMember.create({
      userId: user.id,
      email: user.primaryEmail,
      consent: new Date(),
      role: 'Resident',
    });
    await setProvider({ locked: true });
    authorizeStudio(user);
    const consent = { redirectUri, scope: 'openid' };

    const verifyResponse = await request.post(
      `/api/users/current/auth/oauth2/apps/${app.id}/consent/verify`,
      consent,
    );
    const agreeResponse = await request.post(
      `/api/users/current/auth/oauth2/apps/${app.id}/consent/agree`,
      consent,
    );
    unauthorize();
    const accountResponse = await request.post(
      `/api/apps/${app.id}/auth/email/login`,
      {},
      { headers: { authorization: basicAuth('test@example.com', 'testpassword') } },
    );

    expect([verifyResponse.status, agreeResponse.status, accountResponse.status]).toStrictEqual([
      403, 403, 403,
    ]);
    expect(await OAuth2AuthorizationCode.count()).toBe(0);
  });

  it('should keep a member of an own OAuth2 secret at the first login under a lock', async () => {
    const memberId = await getMemberId(await loginWithOwnSecret(await createOwnSecret()));
    await setProvider({ locked: true });

    expect(await getMemberId(await login())).toBe(memberId);
  });

  it('should not find a member of an own OAuth2 secret at another provider by subject', async () => {
    const own = await loginWithOwnSecret(await createOwnSecret(otherProvider()));
    await setProvider({ locked: true });

    expect([own.status, (await login()).status]).toStrictEqual([200, 409]);
  });

  it('should keep a member of the last own OAuth2 secret after deleting it', async () => {
    const id = await createOwnSecret();
    const memberId = await getMemberId(await loginWithOwnSecret(id));
    authorizeStudio(user);
    await request.delete(`/api/apps/${app.id}/secrets/oauth2/${id}`);
    unauthorize();

    expect(await getMemberId(await login())).toBe(memberId);
  });

  it('should keep a member of a deleted own OAuth2 secret while another one remains', async () => {
    const id = await createOwnSecret();
    const memberId = await getMemberId(await loginWithOwnSecret(id));
    const otherId = await createOwnSecret(otherProvider());
    authorizeStudio(user);
    await request.delete(`/api/apps/${app.id}/secrets/oauth2/${id}`);
    await request.delete(`/api/apps/${app.id}/secrets/oauth2/${otherId}`);
    unauthorize();

    expect(await getMemberId(await login())).toBe(memberId);
  });

  it('should not keep a member of a deleted own OAuth2 secret at another provider', async () => {
    const id = await createOwnSecret(otherProvider());
    const own = await loginWithOwnSecret(id);
    authorizeStudio(user);
    await request.delete(`/api/apps/${app.id}/secrets/oauth2/${id}`);
    unauthorize();

    expect([own.status, (await login()).status]).toStrictEqual([200, 409]);
  });

  it('should keep the members of a former issuer', async () => {
    const memberId = await getMemberId(await login());
    const other = 'https://login.amsterdam.example/realms/residents';
    mockProvider(other);
    await setProvider({ issuer: other });

    const conflict = await login();
    const { AppMember } = await getAppDB(app.id);
    await link((await AppMember.findByPk(memberId))!, conflict.data.data);
    unauthorize();
    const linked = await getMemberId(await login());
    await setProvider();

    expect([conflict.status, linked]).toStrictEqual([409, memberId]);
    expect(await getMemberId(await login())).toBe(memberId);
  });

  it('should keep the members of a former issuer by email address if trusted with it', async () => {
    const memberId = await getMemberId(await login());
    const other = 'https://login.amsterdam.example/realms/residents';
    mockProvider(other);
    await setProvider({ issuer: other, trustEmail: true });

    expect(await getMemberId(await login())).toBe(memberId);
  });
});
