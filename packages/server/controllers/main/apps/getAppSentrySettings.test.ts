import { PredefinedOrganizationRole } from '@appsemble/types';
import { request, setTestApp } from 'axios-test-instance';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  App,
  Organization,
  OrganizationAppSetting,
  OrganizationMember,
  type User,
} from '../../../models/index.js';
import { setArgv, updateArgv } from '../../../utils/argv.js';
import { createServer } from '../../../utils/createServer.js';
import { authorizeStudio, createTestUser } from '../../../utils/test/authorization.js';

let app: App;
let user: User;

const argv = {
  host: 'http://localhost',
  secret: 'test',
  aesSecret: 'testSecret',
  sentryDsn: 'https://platform@sentry.example.com/1',
};

describe('getAppSentrySettings', () => {
  beforeAll(async () => {
    setArgv(argv);
    const server = await createServer();
    await setTestApp(server);
  });

  beforeEach(async () => {
    setArgv(argv);
    user = await createTestUser();
    const organization = await Organization.create({ id: 'example', name: 'Example' });
    await OrganizationMember.create({
      OrganizationId: organization.id,
      UserId: user.id,
      role: PredefinedOrganizationRole.Owner,
    });
    app = await App.create({
      definition: { name: 'Test App', defaultPage: 'Test Page' },
      path: 'test-app',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
    });
  });

  it('should not offer the Sentry DSN of the server itself', async () => {
    authorizeStudio(user);
    const response = await request.get(`/api/apps/${app.id}/sentry`);

    expect(response.data).toStrictEqual({ inherited: null });
  });

  it('should return the server default for apps', async () => {
    updateArgv({ appSentryDsn: 'https://apps@sentry.example.com/2', appSentryEnvironment: 'apps' });

    authorizeStudio(user);
    const response = await request.get(`/api/apps/${app.id}/sentry`);

    expect(response.data).toStrictEqual({
      inherited: {
        source: 'server',
        locked: false,
        value: { dsn: 'https://apps@sentry.example.com/2', environment: 'apps' },
      },
    });
  });

  it('should return the organization DSN instead of the server default', async () => {
    updateArgv({ appSentryDsn: 'https://apps@sentry.example.com/2' });
    await OrganizationAppSetting.create({
      OrganizationId: 'example',
      group: 'sentry',
      value: { dsn: 'https://example@sentry.example.org/3' },
      locked: true,
    });

    authorizeStudio(user);
    const response = await request.get(`/api/apps/${app.id}/sentry`);

    expect(response.data).toStrictEqual({
      inherited: {
        source: 'organization',
        locked: true,
        value: { dsn: 'https://example@sentry.example.org/3' },
      },
    });
  });

  it('should return a locked server default instead of the organization DSN', async () => {
    updateArgv({ appSentryDsn: 'https://apps@sentry.example.com/2', appSentryLocked: true });
    await OrganizationAppSetting.create({
      OrganizationId: 'example',
      group: 'sentry',
      value: { dsn: 'https://example@sentry.example.org/3' },
    });

    authorizeStudio(user);
    const response = await request.get(`/api/apps/${app.id}/sentry`);

    expect(response.data).toStrictEqual({
      inherited: {
        source: 'server',
        locked: true,
        value: { dsn: 'https://apps@sentry.example.com/2' },
      },
    });
  });

  it('should check for the ReadAppSettings permission', async () => {
    await OrganizationMember.update(
      { role: PredefinedOrganizationRole.AppTranslator },
      { where: { UserId: user.id } },
    );

    authorizeStudio(user);
    const response = await request.get(`/api/apps/${app.id}/sentry`);

    expect(response.status).toBe(403);
  });
});
