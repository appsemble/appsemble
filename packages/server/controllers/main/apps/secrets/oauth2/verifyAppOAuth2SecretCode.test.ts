import { type LoginCodeResponse, PredefinedOrganizationRole } from '@appsemble/types';
import axios, { type AxiosResponse } from 'axios';
import MockAdapter from 'axios-mock-adapter';
import { request, setTestApp } from 'axios-test-instance';
import jwt from 'jsonwebtoken';
import { type default as Koa } from 'koa';
import { ValidationError } from 'sequelize';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  App,
  type AppOAuth2Secret,
  getAppDB,
  Organization,
  OrganizationMember,
  type User,
} from '../../../../../models/index.js';
import { setArgv } from '../../../../../utils/argv.js';
import { createServer } from '../../../../../utils/createServer.js';
import {
  authorizeStudio,
  createTestUser,
  getTestUser,
} from '../../../../../utils/test/authorization.js';

let app: App;
let mock: MockAdapter;
let user: User;

describe('verifyAppOAuth2SecretCode', () => {
  let secret: AppOAuth2Secret;
  let server: Koa;

  beforeAll(async () => {
    vi.useFakeTimers();
    setArgv({ host: 'http://localhost', secret: 'test' });
    server = await createServer();
    await setTestApp(server);
  });

  beforeEach(async () => {
    // https://github.com/vitest-dev/vitest/issues/1154#issuecomment-1138717832
    vi.clearAllTimers();
    vi.setSystemTime(0);
    mock = new MockAdapter(axios as ConstructorParameters<typeof MockAdapter>[0]);

    user = await createTestUser();
    const organization = await Organization.create({
      id: 'testorganization',
      name: 'Test Organization',
    });
    app = await App.create({
      OrganizationId: organization.id,
      vapidPublicKey: '',
      vapidPrivateKey: '',
      definition: {
        security: {
          default: {
            role: 'Test',
            policy: 'everyone',
          },
          roles: { Editor: {}, Manager: {}, Test: {} },
        },
      },
      path: 'test-app',
    });
    await OrganizationMember.create({
      OrganizationId: organization.id,
      UserId: user.id,
      role: PredefinedOrganizationRole.Owner,
    });

    const { AppOAuth2Secret } = await getAppDB(app.id);
    secret = await AppOAuth2Secret.create({
      authorizationUrl: 'https://example.com/oauth/authorize',
      clientId: 'example_client_id',
      clientSecret: 'example_client_secret',
      icon: 'example',
      name: 'Example',
      scope: 'email openid profile',
      tokenUrl: 'https://example.com/oauth/token',
      userInfoUrl: 'https://example.com/oauth/userinfo',
    });
  });

  // https://github.com/vitest-dev/vitest/issues/1154#issuecomment-1138717832
  afterAll(() => {
    vi.useRealTimers();
  });

  it('should throw 403 if the referer is missing', async () => {
    authorizeStudio();
    const response = await request.post(`/api/apps/9999/secrets/oauth2/${secret.id}/verify`, {
      code: 'authorization_code',
      redirectUri: 'http://localhost',
      scope: 'resources:manage',
      timezone: 'Europe/Amsterdam',
    });
    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 403 Forbidden
      Content-Type: application/json; charset=utf-8

      {
        "error": "Forbidden",
        "message": "The login request origin is invalid",
        "statusCode": 403,
      }
    `);
  });

  it('should throw 403 if the referer is invalid', async () => {
    authorizeStudio();
    const response = await request.post(
      `/api/apps/9999/secrets/oauth2/${secret.id}/verify`,
      {
        code: 'authorization_code',
        redirectUri: 'http://localhost',
        scope: 'resources:manage',
        timezone: 'Europe/Amsterdam',
      },
      { headers: { referer: 'https://example.com' } },
    );
    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 403 Forbidden
      Content-Type: application/json; charset=utf-8

      {
        "error": "Forbidden",
        "message": "The login request origin is invalid",
        "statusCode": 403,
      }
    `);
  });

  it('should throw 404 if no app is found', async () => {
    authorizeStudio();
    const response = await request.post(
      `/api/apps/9999/secrets/oauth2/${secret.id}/verify`,
      {
        code: 'authorization_code',
        redirectUri: 'http://localhost',
        scope: 'resources:manage',
        timezone: 'Europe/Amsterdam',
      },
      { headers: { referer: 'http://localhost' } },
    );
    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 404 Not Found
      Content-Type: application/json; charset=utf-8

      {
        "error": "Not Found",
        "message": "App not found",
        "statusCode": 404,
      }
    `);
  });

  it('should throw 404 if no secret is found', async () => {
    authorizeStudio();
    const response = await request.post(
      `/api/apps/${app.id}/secrets/oauth2/9999/verify`,
      {
        code: 'authorization_code',
        redirectUri: 'http://localhost',
        scope: 'resources:manage',
        timezone: 'Europe/Amsterdam',
      },
      { headers: { referer: 'http://localhost' } },
    );
    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 404 Not Found
      Content-Type: application/json; charset=utf-8

      {
        "error": "Not Found",
        "message": "OAuth2 secret not found",
        "statusCode": 404,
      }
    `);
  });

  it('should refuse the code exchange while the client secret has no value', async () => {
    await secret.update({ clientSecret: '' });
    authorizeStudio();
    const response = await request.post(
      `/api/apps/${app.id}/secrets/oauth2/${secret.id}/verify`,
      {
        code: 'authorization_code',
        redirectUri: 'http://test-app.testorganization.localhost',
        scope: 'resources:manage',
        timezone: 'Europe/Amsterdam',
      },
      { headers: { referer: 'http://localhost' } },
    );

    expect(response.data).toStrictEqual({
      error: 'Service Unavailable',
      message: 'OAuth2 secret is incomplete',
      statusCode: 503,
    });
  });

  it('should trade the authorization code for an Appsemble authorization code', async () => {
    const accessToken = jwt.sign(
      {
        email: 'user@example.com',
        emailVerified: true,
        name: 'User',
        profile: 'https://example.com/user',
        picture: 'https://example.com/user.jpg',
        sub: '42',
      },
      // Test secret for mocking OAuth2 token
      // nosemgrep: nodejs_scan.javascript-jwt-rule-hardcoded_jwt_secret
      'random',
    );
    mock.onPost('https://example.com/oauth/token').reply(200, {
      access_token: accessToken,
      id_token: '',
      refresh_token: '',
      token_type: 'bearer',
    });
    mock.onGet('https://example.com/oauth/userinfo').reply(200, {});

    authorizeStudio();
    const response = await request.post<LoginCodeResponse>(
      `/api/apps/${app.id}/secrets/oauth2/${secret.id}/verify`,
      {
        code: 'authorization_code',
        redirectUri: 'http://test-app.testorganization.localhost',
        scope: 'resources:manage',
        timezone: 'Europe/Amsterdam',
      },
      { headers: { referer: 'http://localhost' } },
    );
    expect(response).toMatchInlineSnapshot(
      { data: { code: expect.any(String) } },
      `
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      {
        "code": Any<String>,
      }
    `,
    );

    const { OAuth2AuthorizationCode } = await getAppDB(app.id);
    const auth = await OAuth2AuthorizationCode.findOne({
      where: { code: response.data.code },
    });
    expect(auth).toMatchObject({
      AppMemberId: expect.any(String),
      code: expect.any(String),
      expires: expect.any(Date),
      redirectUri: 'http://test-app.testorganization.localhost',
      scope: 'resources:manage',
    });
  });

  it('should report the original account creation error when OAuth2 provides no email', async () => {
    await secret.update({ userInfoUrl: null });
    // Test secret for mocking OAuth2 token
    // nosemgrep: nodejs_scan.javascript-jwt-rule-hardcoded_jwt_secret
    const accessToken = jwt.sign({ sub: 'missing-email' }, 'random');
    mock.onPost('https://example.com/oauth/token').reply(200, {
      access_token: accessToken,
      token_type: 'bearer',
    });
    const serverError = new Promise<Error>((resolve) => {
      server.once('error', resolve);
    });

    const response = await request.post(
      `/api/apps/${app.id}/secrets/oauth2/${secret.id}/verify`,
      {
        code: 'authorization_code',
        redirectUri: 'http://test-app.testorganization.localhost',
        scope: 'resources:manage',
        timezone: 'Europe/Amsterdam',
      },
      { headers: { referer: 'http://localhost' } },
    );

    expect(response.status).toBe(500);
    const error = await serverError;
    expect(error).toBeInstanceOf(ValidationError);
    expect(error.message).toContain('AppMember.email cannot be null');
  });

  it.each([
    { emailVerified: false, status: 403 },
    { emailVerified: true, status: 409 },
  ])(
    'should require account linking for an existing email ($emailVerified)',
    async ({ emailVerified, status }) => {
      await secret.update({ userInfoUrl: null });
      const { AppMember } = await getAppDB(app.id);
      await AppMember.create({
        email: 'existing@example.com',
        emailVerified: true,
        role: 'Test',
      });
      const accessToken = jwt.sign(
        { email: 'existing@example.com', email_verified: emailVerified, sub: 'new-identity' },
        // Test secret for mocking OAuth2 token
        // nosemgrep: nodejs_scan.javascript-jwt-rule-hardcoded_jwt_secret
        'random',
      );
      mock.onPost('https://example.com/oauth/token').reply(200, {
        access_token: accessToken,
        token_type: 'bearer',
      });

      const response = await request.post(
        `/api/apps/${app.id}/secrets/oauth2/${secret.id}/verify`,
        {
          code: 'authorization_code',
          redirectUri: 'http://test-app.testorganization.localhost',
          scope: 'resources:manage',
          timezone: 'Europe/Amsterdam',
        },
        { headers: { referer: 'http://localhost' } },
      );

      expect(response.status).toBe(status);
      expect(response.data.message).toBe(
        emailVerified
          ? 'Account already exists for this email.'
          : 'Account linking requires an email address verified by the external login provider.',
      );
      expect(await AppMember.count()).toBe(1);
    },
  );

  it('should find Appsemble user with authorization if not already logged in', async () => {
    const oauth2User = {
      email: 'user@example.com',
      emailVerified: true,
      name: 'User',
      profile: 'https://example.com/user',
      picture: 'https://example.com/user.jpg',
      sub: '42',
      timezone: 'Europe/Amsterdam',
    };
    // Test secret for mocking OAuth2 token
    // nosemgrep: nodejs_scan.javascript-jwt-rule-hardcoded_jwt_secret
    const accessToken = jwt.sign(oauth2User, 'random');
    // Test secret for mocking OAuth2 token
    // nosemgrep: nodejs_scan.javascript-jwt-rule-hardcoded_jwt_secret
    const idToken = jwt.sign(oauth2User, 'random');
    mock.onPost('https://example.com/oauth/token').reply(200, {
      access_token: accessToken,
      id_token: idToken,
      refresh_token: '',
      token_type: 'bearer',
    });
    mock.onGet('https://example.com/oauth/userinfo').reply(() => [
      200,
      {
        email: 'user@example.com',
        email_verified: false,
        name: 'User',
        profile: 'https://example.com/user',
        picture: 'https://example.com/user.png',
        locale: undefined,
        subscribed: false,
        zoneinfo: undefined,
      },
    ]);
    const { AppMember, AppOAuth2Authorization } = await getAppDB(app.id);
    const appMember = await AppMember.create({
      userId: getTestUser().id,
      role: 'Test',
      ...oauth2User,
    });
    await AppOAuth2Authorization.create({
      accessToken,
      AppOAuth2SecretId: secret.id,
      refreshToken: '',
      sub: '42',
      AppMemberId: appMember.id,
      email: appMember.email,
    });

    const response = await request.post<LoginCodeResponse>(
      `/api/apps/${app.id}/secrets/oauth2/${secret.id}/verify`,
      {
        code: 'authorization_code',
        redirectUri: 'http://test-app.testorganization.localhost',
        scope: 'resources:manage',
        timezone: 'Europe/Amsterdam',
      },
      { headers: { referer: 'http://localhost' } },
    );
    expect(response).toMatchInlineSnapshot(
      { data: { code: expect.any(String) } },
      `
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      {
        "code": Any<String>,
      }
    `,
    );

    const { OAuth2AuthorizationCode } = await getAppDB(app.id);
    const auth = await OAuth2AuthorizationCode.findOne({
      where: { code: response.data.code },
    });
    expect(auth).toMatchObject({
      expires: expect.any(Date),
      redirectUri: 'http://test-app.testorganization.localhost',
      scope: 'resources:manage',
      code: expect.any(String),
      AppMemberId: expect.any(String),
    });
  });

  it('should create a new appMember when user is authorized', async () => {
    const accessToken = jwt.sign(
      {
        email: 'user@example.com',
        emailVerified: true,
        name: 'User',
        profile: 'https://example.com/user',
        picture: 'https://example.com/user.jpg',
        sub: '42',
      },
      // Test secret for mocking OAuth2 token
      // nosemgrep: nodejs_scan.javascript-jwt-rule-hardcoded_jwt_secret
      'random',
    );
    mock.onGet('https://example.com/oauth/userinfo').reply(() => [
      200,
      {
        email: 'user@example.com',
        email_verified: false,
        name: 'User',
        profile: 'https://example.com/user',
        picture: 'https://example.com/user.png',
        locale: undefined,
        subscribed: false,
        zoneinfo: undefined,
      },
    ]);
    mock.onPost('https://example.com/oauth/token').reply(200, {
      access_token: accessToken,
      id_token: '',
      refresh_token: '',
      token_type: 'bearer',
    });

    authorizeStudio();
    const response = await request.post<LoginCodeResponse>(
      `/api/apps/${app.id}/secrets/oauth2/${secret.id}/verify`,
      {
        code: 'authorization_code',
        redirectUri: 'http://test-app.testorganization.localhost',
        scope: 'resources:manage',
        timezone: 'Europe/Amsterdam',
      },
      { headers: { referer: 'http://localhost' } },
    );
    expect(response).toMatchInlineSnapshot(
      { data: { code: expect.any(String) } },
      `
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      {
        "code": Any<String>,
      }
    `,
    );

    const { AppMember, OAuth2AuthorizationCode } = await getAppDB(app.id);
    const auth = (await OAuth2AuthorizationCode.findOne({
      where: { code: response.data.code },
    }))!;
    expect(auth).toMatchObject({
      expires: expect.any(Date),
      redirectUri: 'http://test-app.testorganization.localhost',
      scope: 'resources:manage',
      AppMemberId: expect.any(String),
      code: response.data.code,
    });

    const member = await AppMember.findByPk(auth.AppMemberId);
    expect(member).toMatchObject({
      created: expect.any(Date),
      locale: null,
      consent: null,
      password: null,
      userId: null,
      demo: false,
      name: 'User',
      email: 'user@example.com',
      emailKey: null,
      emailVerified: false,
      id: expect.any(String),
      picture: null,
      properties: {},
      resetKey: null,
      role: 'Test',
      scimActive: false,
      scimExternalId: null,
      timezone: 'Europe/Amsterdam',
      updated: expect.any(Date),
    });
  });

  /**
   * Log in through the OAuth2 secret as `user@example.com` with subject `42`.
   *
   * @param policy The security policy of the app.
   * @returns The response of the code verification.
   */
  async function verifyWithPolicy(
    policy: 'invite' | 'organization',
  ): Promise<AxiosResponse<LoginCodeResponse>> {
    await app.update({
      definition: {
        security: {
          default: { role: 'Test', policy },
          roles: { Test: {} },
        },
      },
    });
    const accessToken = jwt.sign(
      { email: 'user@example.com', sub: '42' },
      // Test secret for mocking OAuth2 token
      // nosemgrep: nodejs_scan.javascript-jwt-rule-hardcoded_jwt_secret
      'random',
    );
    mock.onPost('https://example.com/oauth/token').reply(200, {
      access_token: accessToken,
      id_token: '',
      refresh_token: '',
      token_type: 'bearer',
    });
    mock.onGet('https://example.com/oauth/userinfo').reply(200, {
      email: 'user@example.com',
      email_verified: true,
      sub: '42',
    });

    return request.post<LoginCodeResponse>(
      `/api/apps/${app.id}/secrets/oauth2/${secret.id}/verify`,
      {
        code: 'authorization_code',
        redirectUri: 'http://test-app.testorganization.localhost',
        scope: 'resources:manage',
        timezone: 'Europe/Amsterdam',
      },
      { headers: { referer: 'http://localhost' } },
    );
  }

  it.each(['invite', 'organization'] as const)(
    'should not admit a new user of the OAuth2 provider to an app with policy %s',
    async (policy) => {
      const response = await verifyWithPolicy(policy);

      expect(response.status).toBe(403);
      const { AppMember, OAuth2AuthorizationCode } = await getAppDB(app.id);
      expect(await AppMember.count()).toBe(0);
      expect(await OAuth2AuthorizationCode.count()).toBe(0);
    },
  );

  it('should log in a member of an invite-only app who logged in through the secret before', async () => {
    const { AppMember, AppOAuth2Authorization, OAuth2AuthorizationCode } = await getAppDB(app.id);
    const member = await AppMember.create({ email: 'user@example.com', role: 'Test' });
    await AppOAuth2Authorization.create({
      accessToken: 'previous',
      AppMemberId: member.id,
      AppOAuth2SecretId: secret.id,
      email: 'user@example.com',
      emailVerified: false,
      sub: '42',
    });

    const response = await verifyWithPolicy('invite');

    expect(response.status).toBe(200);
    expect(
      await OAuth2AuthorizationCode.findOne({ where: { code: response.data.code } }),
    ).toMatchObject({ AppMemberId: member.id });
  });

  it('should let an invited member of an invite-only app link the OAuth2 login', async () => {
    const { AppMember } = await getAppDB(app.id);
    await AppMember.create({ email: 'user@example.com', role: 'Test' });

    const response = await verifyWithPolicy('invite');

    expect(response.status).toBe(409);
  });

  it('should synchronize app member roles from mapped OAuth2 groups', async () => {
    await secret.update({
      roleMappings: [
        { group: '/Managers', role: 'Manager' },
        { group: '/Editors', role: 'Editor' },
      ],
      userInfoUrl: null,
    });
    const accessToken = jwt.sign(
      {
        email: 'mapped@example.com',
        email_verified: true,
        groups: ['/Managers', '/Editors'],
        name: 'Mapped User',
        picture: 'https://example.com/user.jpg',
        profile: 'https://example.com/user',
        sub: 'mapped-user',
      },
      // Test secret for mocking OAuth2 token
      // nosemgrep: nodejs_scan.javascript-jwt-rule-hardcoded_jwt_secret
      'random',
    );
    mock.onPost('https://example.com/oauth/token').reply(200, {
      access_token: accessToken,
      id_token: '',
      refresh_token: '',
      token_type: 'bearer',
    });

    authorizeStudio();
    const response = await request.post<LoginCodeResponse>(
      `/api/apps/${app.id}/secrets/oauth2/${secret.id}/verify`,
      {
        code: 'authorization_code',
        redirectUri: 'http://test-app.testorganization.localhost',
        scope: 'resources:manage',
        timezone: 'Europe/Amsterdam',
      },
      { headers: { referer: 'http://localhost' } },
    );

    expect(response.status).toBe(200);

    const { AppMember, OAuth2AuthorizationCode } = await getAppDB(app.id);
    const auth = (await OAuth2AuthorizationCode.findOne({
      where: { code: response.data.code },
    }))!;
    const member = await AppMember.findByPk(auth.AppMemberId);

    expect(member?.roles).toStrictEqual(['Editor', 'Manager']);

    mock.resetHandlers();
    const updatedAccessToken = jwt.sign(
      {
        email: 'mapped@example.com',
        email_verified: true,
        groups: ['/Editors'],
        name: 'Mapped User',
        picture: 'https://example.com/user.jpg',
        profile: 'https://example.com/user',
        sub: 'mapped-user',
      },
      // Test secret for mocking OAuth2 token
      // nosemgrep: nodejs_scan.javascript-jwt-rule-hardcoded_jwt_secret
      'random',
    );
    mock.onPost('https://example.com/oauth/token').reply(200, {
      access_token: updatedAccessToken,
      id_token: '',
      refresh_token: '',
      token_type: 'bearer',
    });

    const updatedResponse = await request.post<LoginCodeResponse>(
      `/api/apps/${app.id}/secrets/oauth2/${secret.id}/verify`,
      {
        code: 'authorization_code',
        redirectUri: 'http://test-app.testorganization.localhost',
        scope: 'resources:manage',
        timezone: 'Europe/Amsterdam',
      },
      { headers: { referer: 'http://localhost' } },
    );

    expect(updatedResponse.status).toBe(200);

    await member?.reload();
    expect(member?.roles).toStrictEqual(['Editor']);

    mock.resetHandlers();
    const unmappedAccessToken = jwt.sign(
      {
        email: 'mapped@example.com',
        email_verified: true,
        groups: ['/Other'],
        name: 'Mapped User',
        picture: 'https://example.com/user.jpg',
        profile: 'https://example.com/user',
        sub: 'mapped-user',
      },
      // Test secret for mocking OAuth2 token
      // nosemgrep: nodejs_scan.javascript-jwt-rule-hardcoded_jwt_secret
      'random',
    );
    mock.onPost('https://example.com/oauth/token').reply(200, {
      access_token: unmappedAccessToken,
      id_token: '',
      refresh_token: '',
      token_type: 'bearer',
    });

    const unmappedResponse = await request.post(
      `/api/apps/${app.id}/secrets/oauth2/${secret.id}/verify`,
      {
        code: 'authorization_code',
        redirectUri: 'http://test-app.testorganization.localhost',
        scope: 'resources:manage',
        timezone: 'Europe/Amsterdam',
      },
      { headers: { referer: 'http://localhost' } },
    );

    expect(unmappedResponse).toMatchObject({
      status: 403,
      data: { data: { error: 'access_denied', error_description: 'noRoleMatch' } },
    });

    await member?.reload();
    expect(member?.roles).toStrictEqual([]);
  });

  it('should deny mapped OAuth2 login if no external group matches', async () => {
    await secret.update({
      roleMappings: [{ group: '/Managers', role: 'Manager' }],
      userInfoUrl: null,
    });
    const accessToken = jwt.sign(
      {
        email: 'unmapped@example.com',
        email_verified: true,
        groups: ['/Other'],
        name: 'Unmapped User',
        picture: 'https://example.com/user.jpg',
        profile: 'https://example.com/user',
        sub: 'unmapped-user',
      },
      // Test secret for mocking OAuth2 token
      // nosemgrep: nodejs_scan.javascript-jwt-rule-hardcoded_jwt_secret
      'random',
    );
    mock.onPost('https://example.com/oauth/token').reply(200, {
      access_token: accessToken,
      id_token: '',
      refresh_token: '',
      token_type: 'bearer',
    });

    authorizeStudio();
    const response = await request.post(
      `/api/apps/${app.id}/secrets/oauth2/${secret.id}/verify`,
      {
        code: 'authorization_code',
        redirectUri: 'http://test-app.testorganization.localhost',
        scope: 'resources:manage',
        timezone: 'Europe/Amsterdam',
      },
      { headers: { referer: 'http://localhost' } },
    );

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 403 Forbidden
      Content-Type: application/json; charset=utf-8

      {
        "data": {
          "error": "access_denied",
          "error_description": "noRoleMatch",
        },
        "error": "Forbidden",
        "message": "User is not allowed to login because no external group matched an app role.",
        "statusCode": 403,
      }
    `);
  });
});
