import { readFixture } from '@appsemble/node-utils';
import { PredefinedOrganizationRole } from '@appsemble/types';
import { request, setTestApp } from 'axios-test-instance';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  App,
  Organization,
  OrganizationAppSetting,
  OrganizationMember,
  type User,
} from '../../../models/index.js';
import { setArgv } from '../../../utils/argv.js';
import { createServer } from '../../../utils/createServer.js';
import { encrypt } from '../../../utils/crypto.js';
import { authorizeStudio, createTestUser } from '../../../utils/test/authorization.js';

let organization: Organization;
let user: User;

const argv = { host: 'http://localhost', secret: 'test', aesSecret: 'testSecret' };

describe('getAppEmailSettings', () => {
  beforeAll(async () => {
    vi.useFakeTimers();
    setArgv(argv);
    const server = await createServer();
    await setTestApp(server);
  });

  beforeEach(async () => {
    setArgv(argv);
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
  });

  afterAll(() => {
    vi.useRealTimers();
  });

  it('should return its default settings', async () => {
    const app = await App.create({
      definition: { name: 'Test App', defaultPage: 'Test Page' },
      path: 'test-app',
      icon: await readFixture('nodejs-logo.png'),
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
    });

    authorizeStudio(user);
    const response = await request.get(`/api/apps/${app.id}/email`);

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      {
        "emailHost": null,
        "emailName": null,
        "emailPassword": false,
        "emailPort": 587,
        "emailSecure": true,
        "emailUser": null,
        "setting": null,
      }
    `);
  });

  it('should obfuscate the email password', async () => {
    const app = await App.create({
      definition: { name: 'Test App', defaultPage: 'Test Page' },
      path: 'test-app',
      icon: await readFixture('nodejs-logo.png'),
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
      emailHost: 'smtp.gmail.com',
      emailName: 'test@example.com',
      emailUser: 'example',
      emailPassword: encrypt('password', argv.aesSecret),
    });

    authorizeStudio(user);
    const response = await request.get(`/api/apps/${app.id}/email`);

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      {
        "emailHost": "smtp.gmail.com",
        "emailName": "test@example.com",
        "emailPassword": true,
        "emailPort": 587,
        "emailSecure": true,
        "emailUser": "example",
        "setting": {
          "locked": false,
          "source": "app",
          "value": {
            "host": "smtp.gmail.com",
            "port": 587,
            "secure": true,
            "user": "example",
          },
        },
      }
    `);
  });

  it('should show the organization connection without its password', async () => {
    const app = await App.create({
      definition: { name: 'Test App', defaultPage: 'Test Page' },
      path: 'test-app',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
    });
    await OrganizationAppSetting.create({
      OrganizationId: organization.id,
      group: 'email',
      value: {
        host: 'smtp.amsterdam.example',
        port: 587,
        secure: false,
        user: 'apps@amsterdam.example',
        name: 'City of Amsterdam',
      },
      secrets: encrypt(JSON.stringify({ password: 'organization-password' }), argv.aesSecret),
    });
    setArgv({ ...argv, smtpHost: 'smtp.appsemble.app', smtpPass: 'server-password' });

    authorizeStudio(user);
    const response = await request.get(`/api/apps/${app.id}/email`);

    expect(response.data.setting).toStrictEqual({
      source: 'organization',
      locked: false,
      value: {
        host: 'smtp.amsterdam.example',
        port: 587,
        secure: false,
        user: 'apps@amsterdam.example',
        name: 'City of Amsterdam',
      },
    });
    expect(JSON.stringify(response.data)).not.toContain('organization-password');
  });

  it('should show the server connection without its password', async () => {
    const app = await App.create({
      definition: { name: 'Test App', defaultPage: 'Test Page' },
      path: 'test-app',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
    });
    setArgv({
      ...argv,
      smtpHost: 'smtp.appsemble.app',
      smtpUser: 'appsemble',
      smtpPass: 'server-password',
    });

    authorizeStudio(user);
    const response = await request.get(`/api/apps/${app.id}/email`);

    expect(response.data.setting).toStrictEqual({
      source: 'server',
      locked: false,
      value: { host: 'smtp.appsemble.app', port: 587, secure: false, user: 'appsemble' },
    });
    expect(JSON.stringify(response.data)).not.toContain('server-password');
  });

  it('should show a locked organization connection over the app’s own, which stays stored', async () => {
    const app = await App.create({
      definition: { name: 'Test App', defaultPage: 'Test Page' },
      path: 'test-app',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
      emailHost: 'smtp.gmail.com',
      emailUser: 'example',
      emailPassword: encrypt('password', argv.aesSecret),
    });
    await OrganizationAppSetting.create({
      OrganizationId: organization.id,
      group: 'email',
      value: { host: 'smtp.amsterdam.example', port: 587, secure: false, from: 'apps@example.com' },
      locked: true,
    });

    authorizeStudio(user);
    const response = await request.get(`/api/apps/${app.id}/email`);

    expect(response.data).toMatchObject({
      emailHost: 'smtp.gmail.com',
      setting: { source: 'organization', locked: true, value: { host: 'smtp.amsterdam.example' } },
    });
  });

  it('should check for the EditAppSettings permission', async () => {
    const app = await App.create({
      definition: { name: 'Test App', defaultPage: 'Test Page' },
      path: 'test-app',
      icon: await readFixture('nodejs-logo.png'),
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
      emailHost: 'smtp.gmail.com',
      emailUser: 'example',
      emailPassword: encrypt('password', 'key'),
    });

    await OrganizationMember.update(
      { role: PredefinedOrganizationRole.AppTranslator },
      { where: { UserId: user.id } },
    );

    authorizeStudio(user);
    const response = await request.get(`/api/apps/${app.id}/email`);

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 403 Forbidden
      Content-Type: application/json; charset=utf-8

      {
        "error": "Forbidden",
        "message": "User does not have sufficient organization permissions.",
        "statusCode": 403,
      }
    `);
  });
});
