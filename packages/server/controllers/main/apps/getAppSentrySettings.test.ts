import { PredefinedOrganizationRole } from '@appsemble/types';
import { request, setTestApp } from 'axios-test-instance';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  App,
  DeploymentAppSetting,
  Organization,
  OrganizationMember,
  type User,
} from '../../../models/index.js';
import { setArgv } from '../../../utils/argv.js';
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

function setServerSentry(locked: boolean): Promise<DeploymentAppSetting> {
  return DeploymentAppSetting.create({
    OrganizationId: null,
    group: 'sentry',
    value: { dsn: 'https://apps@sentry.example.com/2', environment: 'apps' },
    locked,
  });
}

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

    expect(response.data).toStrictEqual({ setting: null });
  });

  it('should return the server value for apps', async () => {
    await setServerSentry(false);

    authorizeStudio(user);
    const response = await request.get(`/api/apps/${app.id}/sentry`);

    expect(response.data).toStrictEqual({
      setting: {
        source: 'server',
        locked: false,
        value: { dsn: 'https://apps@sentry.example.com/2', environment: 'apps' },
      },
    });
  });

  it('should return the app’s own DSN instead of the organization DSN', async () => {
    await DeploymentAppSetting.create({
      OrganizationId: 'example',
      group: 'sentry',
      value: { dsn: 'https://example@sentry.example.org/3' },
    });
    await app.update({ sentryDsn: 'https://app@sentry.example.net/4' });

    authorizeStudio(user);
    const response = await request.get(`/api/apps/${app.id}/sentry`);

    expect(response.data).toStrictEqual({
      setting: {
        source: 'app',
        locked: false,
        value: { dsn: 'https://app@sentry.example.net/4' },
      },
    });
  });

  it('should return a locked server value instead of the organization and app DSN', async () => {
    await setServerSentry(true);
    await DeploymentAppSetting.create({
      OrganizationId: 'example',
      group: 'sentry',
      value: { dsn: 'https://example@sentry.example.org/3' },
    });
    await app.update({ sentryDsn: 'https://app@sentry.example.net/4' });

    authorizeStudio(user);
    const response = await request.get(`/api/apps/${app.id}/sentry`);

    expect(response.data).toStrictEqual({
      setting: {
        source: 'server',
        locked: true,
        value: { dsn: 'https://apps@sentry.example.com/2', environment: 'apps' },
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
