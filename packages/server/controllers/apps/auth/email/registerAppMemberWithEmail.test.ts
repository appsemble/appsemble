import { createFixtureStream, createFormData, readFixture } from '@appsemble/node-utils';
import { PredefinedOrganizationRole } from '@appsemble/types';
import { jwtPattern } from '@appsemble/utils';
import { request, setTestApp } from 'axios-test-instance';
import { compare } from 'bcrypt';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { MAX_REGISTRATION_ATTEMPTS } from './registerAppMemberWithEmail.js';
import {
  App,
  BlockVersion,
  getAppDB,
  Organization,
  OrganizationMember,
  type User,
} from '../../../../models/index.js';
import { setArgv } from '../../../../utils/argv.js';
import { createServer } from '../../../../utils/createServer.js';
import { createTestUser } from '../../../../utils/test/authorization.js';
import { createDefaultAppWithSecurity } from '../../../../utils/test/defaultAppSecurity.js';
import { mockPwnedPasswords } from '../../../../utils/test/pwnedPasswords.js';

let organization: Organization;
let user: User;

function expectAppAuthCookies(response: { headers: Record<string, unknown> }, appId: number): void {
  const headers = response.headers as Record<string, string[] | undefined>;
  const setCookie = headers['set-cookie'] ?? headers['Set-Cookie'];
  const attributes = '(?=.*httponly)(?=.*secure)(?=.*samesite=none)(?=.*partitioned)';

  expect(setCookie).toStrictEqual(
    expect.arrayContaining([
      expect.stringMatching(
        new RegExp(
          `^app_refresh_token=[^;]+; path=/apps/${appId}/auth/oauth2/token; ${attributes}.*$`,
          'i',
        ),
      ),
      expect.stringMatching(
        new RegExp(
          `^app_refresh_token\\.sig=[^;]+; path=/apps/${appId}/auth/oauth2/token; ${attributes}.*$`,
          'i',
        ),
      ),
    ]),
  );
}

describe('registerAppMemberWithEmail', () => {
  beforeAll(async () => {
    vi.useFakeTimers();
    setArgv({ host: 'http://localhost', rejectBreachedPasswords: true, secret: 'test' });
    const server = await createServer();
    await setTestApp(server);
  });

  beforeEach(async () => {
    // https://github.com/vitest-dev/vitest/issues/1154#issuecomment-1138717832
    vi.clearAllTimers();
    vi.setSystemTime(0);
    user = await createTestUser();
    organization = await Organization.create({
      id: 'testorganization',
      name: 'Test Organization',
    });
    await OrganizationMember.create({
      OrganizationId: organization.id,
      UserId: user.id,
      role: PredefinedOrganizationRole.Owner,
    });

    await Organization.create({ id: 'appsemble', name: 'Appsemble' });
    await BlockVersion.create({
      name: 'test',
      version: '0.0.0',
      OrganizationId: 'appsemble',
      parameters: {
        properties: {
          type: 'object',
          foo: {
            type: 'number',
          },
        },
      },
    });
  });

  afterAll(() => {
    vi.useRealTimers();
  });

  it('should register valid email addresses', async () => {
    const app = await App.create({
      definition: {
        name: 'Test App',
        defaultPage: 'Test Page',
        security: {
          default: {
            role: 'Admin',
            policy: 'everyone',
          },
          roles: {
            Reader: {},
            Admin: {},
          },
        },
        users: {
          properties: {
            foo: {
              schema: {
                type: 'string',
              },
            },
          },
        },
      },
      path: 'test-app',
      showAppsembleLogin: true,
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
    });

    const response = await request.post(
      `/api/apps/${app.id}/auth/email/register`,
      createFormData({
        email: 'test@example.com',
        password: 'password',
        timezone: 'Europe/Amsterdam',
        properties: {
          foo: 'bar',
        },
      }),
    );

    expect(response).toMatchObject({
      status: 201,
      data: {
        access_token: expect.stringMatching(jwtPattern),
        expires_in: 3600,
        refresh_token: expect.stringMatching(jwtPattern),
        token_type: 'bearer',
      },
    });
    expectAppAuthCookies(response, app.id);

    const { AppMember } = await getAppDB(app.id);
    const m = (await AppMember.findOne({ where: { email: 'test@example.com' } }))!;

    expect(m.password).not.toBe('password');
    expect(await compare('password', m.password!)).toBe(true);
  });

  it('should return a TOTP challenge instead of tokens on apps which require TOTP', async () => {
    const app = await createDefaultAppWithSecurity(organization);
    await app.update({ totp: 'required' });

    const response = await request.post(
      `/api/apps/${app.id}/auth/email/register`,
      createFormData({
        email: 'test@example.com',
        password: 'password',
        timezone: 'Europe/Amsterdam',
      }),
    );

    // The same challenge shape every other non OAuth2 endpoint responds with.
    expect(response).toMatchObject({
      status: 401,
      data: {
        error: 'Unauthorized',
        message: 'TOTP verification required',
        statusCode: 401,
        data: {
          totpRequired: true,
          totpEnabled: false,
          totpToken: expect.stringMatching(jwtPattern),
        },
      },
    });
    // The account exists, but it doesn’t get a session until the second factor is enrolled.
    expect(response.data).not.toHaveProperty('access_token');
    expect(response.headers).not.toHaveProperty('set-cookie');

    const { AppMember } = await getAppDB(app.id);
    expect(await AppMember.count({ where: { email: 'test@example.com' } })).toBe(1);
  });

  it('should not register an app member if the app disables Appsemble login', async () => {
    const app = await createDefaultAppWithSecurity(organization);
    await app.update({ showAppsembleLogin: false });

    const response = await request.post(
      `/api/apps/${app.id}/auth/email/register`,
      createFormData({
        email: 'test@example.com',
        password: 'password',
        timezone: 'Europe/Amsterdam',
      }),
    );

    expect(response.status).toBe(403);
    expect(response.data).not.toHaveProperty('access_token');
    const { AppMember } = await getAppDB(app.id);
    expect(await AppMember.count()).toBe(0);
  });

  it('should accept a display name', async () => {
    const app = await createDefaultAppWithSecurity(organization);

    const response = await request.post(
      `/api/apps/${app.id}/auth/email/register`,
      createFormData({
        email: 'test@example.com',
        name: 'Me',
        password: 'password',
        timezone: 'Europe/Amsterdam',
      }),
    );

    expect(response).toMatchObject({
      status: 201,
      data: {
        access_token: expect.stringMatching(jwtPattern),
        expires_in: 3600,
        refresh_token: expect.stringMatching(jwtPattern),
        token_type: 'bearer',
      },
    });
    expectAppAuthCookies(response, app.id);

    const { AppMember } = await getAppDB(app.id);
    const m = (await AppMember.findOne({ where: { email: 'test@example.com' } }))!;
    expect(m.name).toBe('Me');
  });

  it('should accept a profile picture', async () => {
    const app = await createDefaultAppWithSecurity(organization);

    const response = await request.post(
      `/api/apps/${app.id}/auth/email/register`,
      createFormData({
        email: 'test@example.com',
        name: 'Me',
        password: 'password',
        picture: createFixtureStream('tux.png'),
        timezone: 'Europe/Amsterdam',
      }),
    );

    const { AppMember } = await getAppDB(app.id);
    const m = (await AppMember.findOne({ where: { email: 'test@example.com' } }))!;

    const responseB = await request.get(`/api/apps/${app.id}/app-members/${m.id}/picture`, {
      responseType: 'arraybuffer',
    });
    expect(response).toMatchObject({
      status: 201,
      data: {
        access_token: expect.stringMatching(jwtPattern),
        expires_in: 3600,
        refresh_token: expect.stringMatching(jwtPattern),
        token_type: 'bearer',
      },
    });
    expectAppAuthCookies(response, app.id);
    expect(m.picture).toStrictEqual(await readFixture('tux.png'));
    expect(responseB.data).toStrictEqual(await readFixture('tux.png'));
  });

  it('should refuse a profile picture that is not an image', async () => {
    const app = await createDefaultAppWithSecurity(organization);
    const formData = createFormData({
      email: 'test@example.com',
      password: 'password',
      timezone: 'Europe/Amsterdam',
    });
    formData.append('picture', Buffer.from('not an image'), { filename: 'picture.png' });

    const response = await request.post(`/api/apps/${app.id}/auth/email/register`, formData);

    expect(response).toMatchObject({
      status: 400,
      data: { message: 'Image uploads must contain a valid image' },
    });
    const { AppMember } = await getAppDB(app.id);
    expect(await AppMember.count()).toBe(0);
  });

  it('should not register invalid email addresses', async () => {
    const app = await createDefaultAppWithSecurity(organization);

    const response = await request.post(
      `/api/apps/${app.id}/auth/email/register`,
      createFormData({ email: 'foo', password: 'bar', timezone: 'Europe/Amsterdam' }),
    );

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 400 Bad Request
      Content-Type: application/json; charset=utf-8

      {
        "errors": [
          {
            "argument": "email",
            "instance": "foo",
            "message": "does not conform to the "email" format",
            "name": "format",
            "path": [
              "email",
            ],
            "property": "instance.email",
            "schema": {
              "format": "email",
              "type": "string",
            },
            "stack": "instance.email does not conform to the "email" format",
          },
          {
            "argument": 8,
            "instance": "bar",
            "message": "does not meet minimum length of 8",
            "name": "minLength",
            "path": [
              "password",
            ],
            "property": "instance.password",
            "schema": {
              "minLength": 8,
              "type": "string",
            },
            "stack": "instance.password does not meet minimum length of 8",
          },
        ],
        "message": "Invalid content types found",
      }
    `);
  });

  it('should not register duplicate email addresses', async () => {
    const app = await createDefaultAppWithSecurity(organization);

    const { AppMember } = await getAppDB(app.id);
    await AppMember.create({
      userId: user.id,
      role: 'User',
      email: 'test@example.com',
    });

    const response = await request.post(
      `/api/apps/${app.id}/auth/email/register`,
      createFormData({
        email: 'test@example.com',
        password: 'password',
        timezone: 'Europe/Amsterdam',
      }),
    );

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 409 Conflict
      Content-Type: application/json; charset=utf-8

      {
        "error": "Conflict",
        "message": "Unable to register with the provided information.",
        "statusCode": 409,
      }
    `);
  });

  it('should not register with a breached password', async () => {
    mockPwnedPasswords(['12345678']);
    const app = await createDefaultAppWithSecurity(organization);

    const response = await request.post(
      `/api/apps/${app.id}/auth/email/register`,
      createFormData({
        email: 'test@example.com',
        password: '12345678',
        timezone: 'Europe/Amsterdam',
      }),
    );

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 400 Bad Request
      Content-Type: application/json; charset=utf-8

      {
        "data": {
          "breachedPassword": true,
        },
        "error": "Bad Request",
        "message": "This password has appeared in a known data breach. Choose a different password.",
        "statusCode": 400,
      }
    `);
    const { AppMember } = await getAppDB(app.id);
    expect(await AppMember.count({ where: { email: 'test@example.com' } })).toBe(0);
  });

  it('should throw if the app definition does not have phoneNumber enabled', async () => {
    const app = await createDefaultAppWithSecurity(organization);
    await app.update({
      definition: {
        ...app.definition,
        members: { phoneNumber: { enable: false } },
      },
    });
    const response = await request.post(
      `/api/apps/${app.id}/auth/email/register`,
      createFormData({
        email: 'test@example.com',
        password: 'password',
        timezone: 'Europe/Amsterdam',
        phoneNumber: '+31 612345678',
      }),
    );
    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 400 Bad Request
      Content-Type: application/json; charset=utf-8

      {
        "error": "Bad Request",
        "message": "App does not allow registering phone numbers",
        "statusCode": 400,
      }
    `);
  });

  it('should throw if phoneNumber is omitted', async () => {
    const app = await createDefaultAppWithSecurity(organization);
    await app.update({
      definition: {
        ...app.definition,
        members: { phoneNumber: { enable: true, required: true } },
      },
    });
    const response = await request.post(
      `/api/apps/${app.id}/auth/email/register`,
      createFormData({
        email: 'test@example.com',
        password: 'password',
        timezone: 'Europe/Amsterdam',
      }),
    );
    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 400 Bad Request
      Content-Type: application/json; charset=utf-8

      {
        "error": "Bad Request",
        "message": "Phone number is required for registering with this app",
        "statusCode": 400,
      }
    `);
  });

  it('should throw for duplicate phone numbers', async () => {
    const app = await createDefaultAppWithSecurity(organization);
    await app.update({
      definition: {
        ...app.definition,
        members: { phoneNumber: { enable: true } },
      },
    });
    const { AppMember } = await getAppDB(app.id);
    await AppMember.create({
      UserId: user.id,
      role: 'User',
      email: 'test@example.com',
      phoneNumber: '+31612345678',
    });

    const response = await request.post(
      `/api/apps/${app.id}/auth/email/register`,
      createFormData({
        email: 'test2@example.com',
        password: 'password',
        timezone: 'Europe/Amsterdam',
        phoneNumber: '+31 612345678',
      }),
    );
    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 409 Conflict
      Content-Type: application/json; charset=utf-8

      {
        "error": "Conflict",
        "message": "Unable to register with the provided information.",
        "statusCode": 409,
      }
    `);
  });

  it('should rate limit repeated duplicate registration attempts', async () => {
    const app = await createDefaultAppWithSecurity(organization);

    const { AppMember } = await getAppDB(app.id);
    await AppMember.create({
      userId: user.id,
      role: 'User',
      email: 'test@example.com',
    });

    for (let attempt = 0; attempt < MAX_REGISTRATION_ATTEMPTS; attempt += 1) {
      const response = await request.post(
        `/api/apps/${app.id}/auth/email/register`,
        createFormData({
          email: 'test@example.com',
          password: 'password',
          timezone: 'Europe/Amsterdam',
        }),
      );

      expect(response.status).toBe(409);
    }

    const response = await request.post(
      `/api/apps/${app.id}/auth/email/register`,
      createFormData({
        email: 'test@example.com',
        password: 'password',
        timezone: 'Europe/Amsterdam',
      }),
    );

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 429 Too Many Requests
      Content-Type: application/json; charset=utf-8

      {
        "error": "Too Many Requests",
        "message": "Too many requests, please try again later.",
        "statusCode": 429,
      }
    `);
  });

  it('should create an app member with a phone number', async () => {
    const app = await createDefaultAppWithSecurity(organization);
    await app.update({
      definition: {
        ...app.definition,
        members: { phoneNumber: { enable: true } },
      },
    });
    const response = await request.post(
      `/api/apps/${app.id}/auth/email/register`,
      createFormData({
        email: 'test@example.com',
        password: 'password',
        timezone: 'Europe/Amsterdam',
        phoneNumber: '+31 612345678',
      }),
    );

    expect(response.status).toBe(201);

    const { AppMember } = await getAppDB(app.id);
    const appMember = await AppMember.findOne({
      where: { phoneNumber: '+31 6 12345678' },
    });
    expect(appMember?.dataValues).toMatchObject({
      email: 'test@example.com',
      timezone: 'Europe/Amsterdam',
      phoneNumber: '+31 6 12345678',
    });
  });
});
