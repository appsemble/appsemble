import { PredefinedOrganizationRole } from '@appsemble/types';
import { request, setTestApp } from 'axios-test-instance';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { App, Organization, OrganizationMember, type User } from '../../models/index.js';
import { setArgv } from '../../utils/argv.js';
import { createServer } from '../../utils/createServer.js';
import { authorizeStudio, createTestUser } from '../../utils/test/authorization.js';

vi.mock('@appsemble/node-utils', async (importOriginal) => {
  const actual = (await importOriginal()) as any;
  return {
    ...actual,
    getLogs: (deploymentName: string, fromAppsemble?: boolean) =>
      fromAppsemble ? [] : [{ fromAppsemble: false, entries: [`${deploymentName} started`] }],
  };
});

let app: App;
let user: User;

describe('getContainerLogs', () => {
  beforeAll(async () => {
    setArgv({ host: 'http://localhost', secret: 'test' });
    const server = await createServer();
    await setTestApp(server);
  });

  beforeEach(async () => {
    user = await createTestUser();
    const organization = await Organization.create({ id: 'testorganization' });
    app = await App.create({
      definition: { name: 'Test App', defaultPage: 'Test Page' },
      path: 'test-app',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
    });
  });

  it('should return the logs of a companion container to an app manager of its organization', async () => {
    await OrganizationMember.create({
      OrganizationId: app.OrganizationId,
      UserId: user.id,
      role: PredefinedOrganizationRole.AppManager,
    });
    authorizeStudio();

    const response = await request.get(`/api/containers/${app.id}/logs/api`);

    expect(response.status).toBe(200);
    expect(response.data).toStrictEqual([
      { fromAppsemble: false, entries: [`api-test-app-${app.id} started`] },
    ]);
  });

  it('should not return the logs of a companion container to a member of another organization', async () => {
    const otherOrganization = await Organization.create({ id: 'otherorganization' });
    await OrganizationMember.create({
      OrganizationId: otherOrganization.id,
      UserId: user.id,
      role: PredefinedOrganizationRole.Owner,
    });
    authorizeStudio();

    const response = await request.get(`/api/containers/${app.id}/logs/api`);

    expect(response.status).toBe(403);
  });

  it('should not return the logs of a companion container to a member who may not update its apps', async () => {
    await OrganizationMember.create({
      OrganizationId: app.OrganizationId,
      UserId: user.id,
      role: PredefinedOrganizationRole.Member,
    });
    authorizeStudio();

    const response = await request.get(`/api/containers/${app.id}/logs/api`);

    expect(response.status).toBe(403);
  });
});
