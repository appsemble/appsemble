import { type LoginCodeResponse, PredefinedOrganizationRole } from '@appsemble/types';
import axios from 'axios';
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
import { type Argv, setArgv } from '../../../../../utils/argv.js';
import { createServer } from '../../../../../utils/createServer.js';
import { encrypt } from '../../../../../utils/crypto.js';
import { authorizeStudio, createTestUser } from '../../../../../utils/test/authorization.js';

const baseArgv: Partial<Argv> = {
  host: 'http://localhost',
  secret: 'test',
  aesSecret: 'testSecret',
};

const serverDefault: Partial<Argv> = {
  appLoginIssuer: 'https://login.appsemble.example',
  appLoginClientId: 'appsemble-apps',
  appLoginClientSecret: 'server-client-secret',
  appLoginName: 'Appsemble ID',
};

const organizationIssuer = 'https://login.amsterdam.example/realms/apps';

let app: App;
let mock: MockAdapter;
let user: User;

function mockProvider(issuer: string, claims: Record<string, unknown>): void {
  mock.onGet(`${issuer}/.well-known/openid-configuration`).reply(
    200,
    JSON.stringify({
      issuer,
      // eslint-disable-next-line @typescript-eslint/naming-convention
      authorization_endpoint: `${issuer}/authorize`,
      // eslint-disable-next-line @typescript-eslint/naming-convention
      token_endpoint: `${issuer}/token`,
      // eslint-disable-next-line @typescript-eslint/naming-convention
      userinfo_endpoint: `${issuer}/userinfo`,
    }),
    { 'content-type': 'application/json' },
  );
  mock.onGet(`${issuer}/userinfo`).reply(200, claims);
  mock.onPost(`${issuer}/token`).reply(200, {
    access_token: jwt.sign(claims, 'random'),

    token_type: 'bearer',
  });
}

async function setOrganizationProvider(locked = false): Promise<void> {
  await OrganizationAppSetting.create({
    OrganizationId: 'amsterdam',
    group: 'login',
    value: {
      issuer: organizationIssuer,
      clientId: 'amsterdam-apps',
      name: 'Amsterdam account',
      icon: 'building',
      scope: 'openid email profile',
      groupClaim: 'roles',
    },
    secrets: encrypt(JSON.stringify({ clientSecret: 'organization-client-secret' }), 'testSecret'),
    locked,
  });
}

async function createOwnSecret(): Promise<number> {
  const { AppOAuth2Secret } = await getAppDB(app.id);
  const { id } = await AppOAuth2Secret.create({
    authorizationUrl: `${organizationIssuer}/authorize`,
    tokenUrl: `${organizationIssuer}/token`,
    clientId: 'amsterdam-apps',
    clientSecret: 'own-client-secret',
    icon: 'user',
    name: 'Own login',
    scope: 'openid email profile',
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

async function getInheritedRowId(): Promise<number> {
  const { AppOAuth2Secret } = await getAppDB(app.id);
  return (await AppOAuth2Secret.findOne({ attributes: ['id'], where: { inherited: true } }))!.id;
}

function verify(secretId: number): Promise<{ data: LoginCodeResponse; status: number }> {
  return request.post<LoginCodeResponse>(
    `/api/apps/${app.id}/secrets/oauth2/${secretId}/verify`,
    {
      code: 'authorization_code',
      redirectUri: 'http://parking.amsterdam.localhost',
      scope: 'resources:manage',
      timezone: 'Europe/Amsterdam',
    },
    { headers: { referer: 'http://localhost' } },
  );
}

async function getLoggedInMember(code: string): Promise<{ email: string; roles: string[] }> {
  const { AppMember, OAuth2AuthorizationCode } = await getAppDB(app.id);
  const authorizationCode = await OAuth2AuthorizationCode.findOne({ where: { code } });
  const member = (await AppMember.findByPk(authorizationCode!.AppMemberId))!;
  return { email: member.email, roles: member.roles };
}

describe('inherited login provider', () => {
  beforeAll(async () => {
    setArgv(baseArgv);
    await setTestApp(await createServer());
  });

  beforeEach(async () => {
    setArgv(baseArgv);
    mock = new MockAdapter(axios as ConstructorParameters<typeof MockAdapter>[0]);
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
  });

  afterEach(() => {
    mock.restore();
  });

  it('should show the server default on the login page of an app without its own', async () => {
    setArgv({ ...baseArgv, ...serverDefault });

    expect(await getLogins()).toStrictEqual([
      { icon: 'user', id: await getInheritedRowId(), name: 'Appsemble ID', type: 'oauth2' },
    ]);
  });

  it('should replace the server default with the organization’s provider', async () => {
    setArgv({ ...baseArgv, ...serverDefault });
    await setOrganizationProvider();

    expect(await getLogins()).toStrictEqual([
      {
        icon: 'building',
        id: await getInheritedRowId(),
        name: 'Amsterdam account',
        type: 'oauth2',
      },
    ]);
  });

  it('should replace the inherited provider with the app’s own', async () => {
    await setOrganizationProvider();
    const id = await createOwnSecret();

    expect(await getLogins()).toStrictEqual([
      { icon: 'user', id, name: 'Own login', type: 'oauth2' },
    ]);
  });

  it('should use a locked provider instead of the app’s own and refuse new ones', async () => {
    await setOrganizationProvider(true);
    await createOwnSecret();

    authorizeStudio(user);
    const response = await request.post(`/api/apps/${app.id}/secrets/oauth2`, {
      authorizationUrl: 'https://example.com/authorize',
      tokenUrl: 'https://example.com/token',
      clientId: 'other',
      clientSecret: 'other',
      icon: 'user',
      name: 'Other',
      scope: 'openid',
    });

    expect(response.status).toBe(403);
    expect(await getLogins()).toStrictEqual([
      {
        icon: 'building',
        id: await getInheritedRowId(),
        name: 'Amsterdam account',
        type: 'oauth2',
      },
    ]);
  });

  it('should start a login at the discovered endpoint without the client secret', async () => {
    await setOrganizationProvider();
    mockProvider(organizationIssuer, {});

    const response = await request.get(
      `/api/apps/${app.id}/secrets/oauth2/${await getInheritedRowId()}`,
    );

    expect(response.data).toStrictEqual({
      authorizationUrl: `${organizationIssuer}/authorize`,
      clientId: 'amsterdam-apps',
      scope: 'openid email profile',
    });
  });

  it('should log a user in through the inherited provider with the app’s role mappings', async () => {
    await setOrganizationProvider();
    mockProvider(organizationIssuer, {
      email: 'officer@amsterdam.example',

      email_verified: true,
      roles: ['parking-officers'],
      sub: 'officer',
    });
    authorizeStudio(user);
    await request.patch(`/api/apps/${app.id}/login-provider`, {
      roleMappings: [{ group: 'parking-officers', role: 'Officer' }],
    });

    const response = await verify(await getInheritedRowId());

    expect(await getLoggedInMember(response.data.code)).toStrictEqual({
      email: 'officer@amsterdam.example',
      roles: ['Officer'],
    });
  });

  it('should keep the account of a user who logged in through the app’s own secret', async () => {
    const id = await createOwnSecret();
    mockProvider(organizationIssuer, {
      email: 'resident@amsterdam.example',

      email_verified: true,
      sub: 'resident',
    });
    const first = await verify(id);
    await setOrganizationProvider(true);

    const second = await verify(await getInheritedRowId());

    expect(second.status).toBe(200);
    expect(await getLoggedInMember(second.data.code)).toStrictEqual(
      await getLoggedInMember(first.data.code),
    );
  });

  it('should keep the account of a user when the app returns to the inherited provider', async () => {
    await setOrganizationProvider();
    const id = await createOwnSecret();
    mockProvider(organizationIssuer, {
      email: 'resident@amsterdam.example',

      email_verified: true,
      sub: 'resident',
    });
    const first = await verify(id);
    authorizeStudio(user);
    await request.delete(`/api/apps/${app.id}/secrets/oauth2`);

    const second = await verify(await getInheritedRowId());

    expect(second.status).toBe(200);
    expect(await getLoggedInMember(second.data.code)).toStrictEqual(
      await getLoggedInMember(first.data.code),
    );
  });

  it('should not match a subject of another issuer', async () => {
    setArgv({ ...baseArgv, ...serverDefault });
    mockProvider(serverDefault.appLoginIssuer!, {
      email: 'first@appsemble.example',
      sub: 'same-subject',
    });
    const first = await verify(await getInheritedRowId());
    await setOrganizationProvider();
    mockProvider(organizationIssuer, { email: 'second@amsterdam.example', sub: 'same-subject' });

    const second = await verify(await getInheritedRowId());

    expect((await getLoggedInMember(second.data.code)).email).toBe('second@amsterdam.example');
    expect((await getLoggedInMember(first.data.code)).email).toBe('first@appsemble.example');
  });

  it('should show the inherited provider and the app’s role mappings without secrets', async () => {
    await setOrganizationProvider(true);
    authorizeStudio(user);
    await request.patch(`/api/apps/${app.id}/login-provider`, {
      roleMappings: [{ group: 'parking-officers', role: 'Officer' }],
    });

    const response = await request.get(`/api/apps/${app.id}/login-provider`);

    expect(response.data).toStrictEqual({
      inherited: {
        source: 'organization',
        locked: true,
        value: {
          issuer: organizationIssuer,
          clientId: 'amsterdam-apps',
          name: 'Amsterdam account',
          icon: 'building',
          scope: 'openid email profile',
          groupClaim: 'roles',
        },
      },
      roleMappings: [{ group: 'parking-officers', role: 'Officer' }],
    });
  });

  it('should refuse role mappings to roles the app does not define', async () => {
    authorizeStudio(user);
    const response = await request.patch(`/api/apps/${app.id}/login-provider`, {
      roleMappings: [{ group: 'parking-officers', role: 'Mayor' }],
    });

    expect(response.status).toBe(400);
  });
});
