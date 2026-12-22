import { type AppDefinition } from '@appsemble/lang-sdk';
import { PredefinedOrganizationRole } from '@appsemble/types';
import { request, setTestApp } from 'axios-test-instance';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  App,
  getAppDB,
  Organization,
  OrganizationMember,
  type User,
} from '../../../../models/index.js';
import { setArgv } from '../../../../utils/argv.js';
import { createServer } from '../../../../utils/createServer.js';
import {
  authorizeAppMember,
  authorizeStudio,
  createTestAppMember,
  createTestUser,
} from '../../../../utils/test/authorization.js';

let user: User;
let app: App;
let url: string;

const definition = {
  name: 'Notes',
  defaultPage: 'Notes',
  resources: {
    note: {
      offline: true,
      schema: { type: 'object', properties: { title: { type: 'string' } } },
    },
    announcement: { schema: { type: 'object', properties: { title: { type: 'string' } } } },
  },
  pages: [{ name: 'Notes', blocks: [] }],
} as AppDefinition;

const requests: [string, 'delete' | 'get' | 'patch' | 'post' | 'put', string][] = [
  ['query', 'get', ''],
  ['count', 'get', '/$count'],
  ['get', 'get', '/1'],
  ['create', 'post', ''],
  ['update', 'put', '/1'],
  ['patch', 'patch', '/1'],
  ['delete', 'delete', '/1'],
];

describe('offline resources of an app without a security definition', () => {
  beforeAll(async () => {
    setArgv({ host: 'http://localhost', secret: 'test' });
    await setTestApp(await createServer());
  });

  beforeEach(async () => {
    user = await createTestUser();
    const organization = await Organization.create({ id: 'testorganization', name: 'Test' });
    await OrganizationMember.create({
      UserId: user.id,
      OrganizationId: organization.id,
      role: PredefinedOrganizationRole.Owner,
    });
    app = await App.create({
      definition,
      path: 'notes',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
    });
    url = `/api/apps/${app.id}/resources`;
    // The app stored its notes on the server before it made them offline resources.
    const { Resource } = await getAppDB(app.id);
    await Resource.create({ type: 'note', data: { title: 'Old' } });
  });

  it.each(requests)('should refuse to %s them', async (name, method, path) => {
    const response = await request({ method, url: `${url}/note${path}`, data: { title: 'New' } });

    expect(response).toMatchObject({
      status: 403,
      data: { message: 'Offline resources only exist on the device.' },
    });
    const { Resource } = await getAppDB(app.id);
    expect((await Resource.findAll()).map(({ data }) => data)).toStrictEqual([{ title: 'Old' }]);
  });

  it.each([false, true])('should refuse conditional creation (studio: %s)', async (studio) => {
    if (studio) {
      authorizeStudio(user);
    }
    const response = await request.put(
      `${url}/note/0f8fad5b-d9cb-469f-a165-70867728950e`,
      { title: 'New' },
      { headers: { 'If-None-Match': '*' } },
    );
    expect(response).toMatchObject({
      status: 403,
      data: { message: 'Offline resources only exist on the device.' },
    });
    const { Resource } = await getAppDB(app.id);
    expect((await Resource.findAll()).map(({ data }) => data)).toStrictEqual([{ title: 'Old' }]);
  });

  it('should refuse their bulk deletion', async () => {
    const response = await request.delete(`${url}/note`, { data: [1] });
    expect(response.status).toBe(403);
    const { Resource } = await getAppDB(app.id);
    expect((await Resource.findAll()).map(({ data }) => data)).toStrictEqual([{ title: 'Old' }]);
  });

  it('should refuse them to the organization in Studio', async () => {
    authorizeStudio(user);

    const response = await request.post(`${url}/note`, { title: 'New' });

    expect(response.status).toBe(403);
  });

  it.each(requests.slice(0, 4))(
    'should refuse to %s them to an app member who is still signed in',
    async (name, method, path) => {
      const appMember = await createTestAppMember(app.id);
      authorizeAppMember(app, appMember);

      const response = await request({ method, url: `${url}/note${path}`, data: { title: 'New' } });

      expect(response.status).toBe(403);
    },
  );

  it('should refuse to seed them', async () => {
    authorizeStudio(user);

    const response = await request.put(url, { note: [{ title: 'Seed' }] });

    expect(response.status).toBe(403);
  });

  it('should refuse subscriptions to them', async () => {
    const endpoint = 'https://example.com';
    const { AppSubscription, ResourceSubscription } = await getAppDB(app.id);
    await AppSubscription.create({ endpoint, p256dh: 'a', auth: 'b' });

    const write = await request.patch(`/api/apps/${app.id}/subscriptions`, {
      endpoint,
      resource: 'note',
      action: 'create',
      value: true,
    });
    const read = await request.get(`${url}/note/1/subscriptions`, { params: { endpoint } });

    expect([write.status, read.status]).toStrictEqual([403, 403]);
    expect(await ResourceSubscription.count()).toBe(0);
  });

  it('should still serve the other resources of the app', async () => {
    const response = await request.post(`${url}/announcement`, { title: 'Hello' });

    expect(response).toMatchObject({ status: 201, data: { title: 'Hello' } });
    const { status } = await request.delete(`${url}/announcement/${response.data.id}`);
    expect(status).toBe(204);
  });
});
