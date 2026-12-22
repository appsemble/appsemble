import { randomUUID } from 'node:crypto';

import { PredefinedAppRole } from '@appsemble/lang-sdk';
import { createFormData } from '@appsemble/node-utils';
import { PredefinedOrganizationRole } from '@appsemble/types';
import { request, setTestApp } from 'axios-test-instance';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { sendNotification } from 'web-push';

import {
  App,
  type AppMember,
  getAppDB,
  Organization,
  OrganizationMember,
  type Resource,
} from '../../../../models/index.js';
import { setArgv } from '../../../../utils/argv.js';
import { createServer } from '../../../../utils/createServer.js';
import {
  authorizeAppMember,
  authorizeStudio,
  createTestAppMember,
  createTestUser,
} from '../../../../utils/test/authorization.js';

vi.mock(import('web-push'), async (importOriginal) => ({
  ...(await importOriginal()),
  sendNotification: vi.fn(),
}));

const uuid = '0f8fad5b-d9cb-469f-a165-70867728950e';
const endpoint = 'https://192.0.2.1/subscriber';

let app: App;
let appMember: AppMember;
let resource: Resource;
let url: string;

describe('resources with a UUID', () => {
  beforeAll(async () => {
    setArgv({ host: 'http://localhost', secret: 'test' });
    await setTestApp(await createServer());
  });

  beforeEach(async () => {
    vi.mocked(sendNotification).mockClear();
    const user = await createTestUser();
    await Organization.create({ id: 'testorganization', name: 'Test Organization' });
    await OrganizationMember.create({
      UserId: user.id,
      OrganizationId: 'testorganization',
      role: PredefinedOrganizationRole.Maintainer,
    });
    app = await App.create({
      OrganizationId: 'testorganization',
      path: 'test-app',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      definition: {
        name: 'Test App',
        defaultPage: 'Test Page',
        security: {},
        resources: {
          note: {
            history: true,
            positioning: true,
            update: { hooks: { notification: { subscribe: 'both' } } },
            schema: { type: 'object', properties: { title: { type: 'string' } } },
          },
          receipt: { schema: { type: 'object' } },
          attachment: {
            schema: {
              type: 'object',
              properties: { file: { type: 'string', format: 'binary' }, name: { type: 'string' } },
            },
          },
        },
      },
    });
    const { Resource } = await getAppDB(app.id);
    resource = await Resource.create({ type: 'note', uuid, data: { title: 'Milk' }, Position: 10 });
    url = `/api/apps/${app.id}/resources/note`;
    appMember = await createTestAppMember(app.id, user.primaryEmail, PredefinedAppRole.Owner);
    authorizeAppMember(app, appMember);
  });

  it('should be read by their UUID, which a list returns as their ID', async () => {
    const single = await request.get(`${url}/${uuid}`);
    const list = await request.get(url);

    expect(single.data).toMatchObject({ id: uuid, title: 'Milk' });
    expect(list.data).toStrictEqual([single.data]);
  });

  it.each(['get', 'delete'] as const)('should not %s by their database key', async (method) => {
    const response = await request[method](`${url}/${resource.id}`);

    expect(response.status).toBe(404);
  });

  it.each(['put', 'patch'] as const)(
    'should accept their own ID and ETag in a %s',
    async (method) => {
      const { data, headers } = await request.get(`${url}/${uuid}`);

      const response = await request[method](
        `${url}/${uuid}`,
        { ...data, title: 'Oat milk' },
        { headers: { 'If-Match': headers.etag } },
      );

      expect(response.status).toBe(200);
      expect(response.data).toMatchObject({ id: uuid, title: 'Oat milk' });
      const { data: versions } = await request.get(`${url}/${uuid}/versions`);
      expect(versions.map((version: any) => version.data.title)).toStrictEqual([
        'Oat milk',
        'Milk',
      ]);
    },
  );

  it('should be deleted by their UUID', async () => {
    const response = await request.delete(`${url}/${uuid}`);

    expect(response.status).toBe(204);
    expect((await request.get(url)).data).toStrictEqual([]);
  });

  it('should be deleted in bulk together with resources that have a number', async () => {
    const { data: numbered } = await request.post(url, { title: 'Eggs' });
    const { data: kept } = await request.post(url, { title: 'Bread' });

    const response = await request.delete(url, { data: [uuid, numbered.id] });

    expect(response.status).toBe(204);
    expect((await request.get(url)).data).toMatchObject([{ id: kept.id }]);
  });

  it('should not be deleted in bulk by their database key', async () => {
    await request.delete(url, { data: [resource.id] });

    expect((await request.get(url)).data).toMatchObject([{ id: uuid }]);
  });

  it('should move to another position', async () => {
    await request.post(url, { title: 'Eggs' });

    const response = await request.put(`${url}/${uuid}/positions`, {
      prevResourcePosition: 20,
      nextResourcePosition: null,
    });

    expect(response.status).toBe(200);
    expect(response.data.id).toBe(uuid);
    const { data } = await request.get(url, { params: { $orderby: 'Position asc' } });
    expect(data.map(({ title }: any) => title)).toStrictEqual(['Eggs', 'Milk']);
  });

  it('should move to a group', async () => {
    const { Group, GroupMember } = await getAppDB(app.id);
    const { id: groupId } = await Group.create({ name: 'Household' });
    await GroupMember.create({
      GroupId: groupId,
      AppMemberId: appMember.id,
      role: PredefinedAppRole.Owner,
    });

    const response = await request.put(`${url}/${uuid}/group`, { groupId });

    expect(response.status).toBe(200);
    const { data } = await request.get(url, { params: { selectedGroupId: groupId } });
    expect(data).toMatchObject([{ id: uuid }]);
  });

  it('should notify their subscribers with the UUID', async () => {
    const { AppSubscription } = await getAppDB(app.id);
    await AppSubscription.create({ endpoint, p256dh: 'p256dh', auth: 'auth' });
    const subscribe = await request.patch(`/api/apps/${app.id}/subscriptions`, {
      endpoint,
      resource: 'note',
      action: 'update',
      resourceId: uuid,
      value: true,
    });
    expect(subscribe.status).toBe(204);

    await request.patch(`${url}/${uuid}`, { title: 'Oat milk' });
    await request.put(`${url}/${uuid}`, { title: 'Oat milk' });

    await vi.waitFor(() =>
      expect(sendNotification).toHaveBeenCalledWith(
        expect.objectContaining({ endpoint }),
        expect.stringContaining(`Updated ${uuid}`),
        expect.any(Object),
      ),
    );
    const params = { endpoint };
    const status = { update: true, delete: false };
    expect((await request.get(`/api/apps/${app.id}/subscriptions`, { params })).data).toMatchObject(
      { note: { subscriptions: { [uuid]: status } } },
    );
    expect((await request.get(`${url}/${uuid}/subscriptions`, { params })).data).toStrictEqual({
      id: uuid,
      ...status,
    });
  });

  it.each(['put', 'patch'] as const)('should keep their assets after a %s', async (method) => {
    const { Resource } = await getAppDB(app.id);
    await Resource.create({ type: 'attachment', uuid, data: {} });
    const attachmentUrl = `/api/apps/${app.id}/resources/attachment/${uuid}`;
    const upload = await request[method](
      attachmentUrl,
      createFormData({
        resource: { file: '0' },
        assets: Buffer.from('Test resource a'),
      }),
    );
    expect(upload.status).toBe(200);

    const response = await request[method](attachmentUrl, { ...upload.data, name: 'Receipt' });

    expect(response.data).toMatchObject({ id: uuid, file: upload.data.file, name: 'Receipt' });
    authorizeStudio();
    const { data: assets } = await request.get(`/api/apps/${app.id}/assets`);
    expect(assets).toMatchObject([
      { id: upload.data.file, resourceId: uuid, resourceType: 'attachment' },
    ]);
  });

  it('should keep the assets of a resource of another type that has the same UUID', async () => {
    const { Asset, Resource } = await getAppDB(app.id);
    const attachment = await Resource.create({ type: 'attachment', uuid, data: {} });
    const receipt = await Resource.create({ type: 'receipt', uuid, data: {} });
    for (const { id, type } of [attachment, receipt]) {
      await Asset.create({ ResourceId: id, ResourceType: type, filename: type });
    }

    const response = await request.put(`/api/apps/${app.id}/resources/attachment/${uuid}`, {});

    expect(response.status).toBe(200);
    const assets = await Asset.findAll();
    expect(assets.map(({ filename }) => filename)).toStrictEqual(['receipt']);
  });

  it('should keep UUIDs apart per resource type', async () => {
    const { Resource } = await getAppDB(app.id);
    await Resource.create({ type: 'attachment', uuid, data: { name: 'Receipt' } });

    await request.delete(`${url}/${uuid}`);

    const response = await request.get(`/api/apps/${app.id}/resources/attachment/${uuid}`);
    expect(response.data).toMatchObject({ id: uuid, name: 'Receipt' });
  });

  it.each(['abc', '1.5', randomUUID().slice(1)])('should reject the ID %s', async (id) => {
    const response = await request.get(`${url}/${id}`);

    expect(response.status).toBe(400);
  });
});
