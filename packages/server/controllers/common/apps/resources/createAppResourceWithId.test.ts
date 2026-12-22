import { type AppDefinition } from '@appsemble/lang-sdk';
import { createFormData } from '@appsemble/node-utils';
import { type AxiosResponse } from 'axios';
import { request, setTestApp } from 'axios-test-instance';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { sendNotification } from 'web-push';

import { cleanupSoftDeletedRecords } from '../../../../commands/cleanupSoftDeletedRecords.js';
import { App, dropAndCloseAllAppDBs, getAppDB, Organization } from '../../../../models/index.js';
import { setArgv } from '../../../../utils/argv.js';
import { createServer } from '../../../../utils/createServer.js';
import { syncResourceUniqueIndexes } from '../../../../utils/resourceUniqueIndexes.js';
import {
  authorizeAppMember,
  createTestAppMember,
  unauthorize,
} from '../../../../utils/test/authorization.js';

vi.mock(import('web-push'), async (importOriginal) => ({
  ...(await importOriginal()),
  sendNotification: vi.fn(),
}));

const uuid = '0f8fad5b-d9cb-469f-a165-70867728950e';
const endpoint = 'https://192.0.2.1/subscriber';
const schema = { type: 'object', properties: { title: { type: 'string' } } } as const;
const definition: AppDefinition = {
  name: 'Test App',
  defaultPage: 'Test Page',
  pages: [],
  security: {
    default: { role: 'Writer' },
    roles: {
      Writer: { permissions: ['$resource:all:create', '$resource:all:own:get'] },
      Editor: { inherits: ['Writer'], permissions: ['$resource:all:own:patch'] },
      Reader: { permissions: ['$resource:all:query'] },
    },
    guest: { permissions: ['$resource:note:create'] },
  },
  resources: {
    note: { schema, create: { hooks: { notification: { subscribe: 'all' } } } },
    list: { schema },
    code: { schema, unique: ['title'] },
  },
};

let app: App;

function createApp(path: string, values: Partial<App> = {}): Promise<App> {
  return App.create({
    OrganizationId: 'testorganization',
    path,
    definition,
    vapidPublicKey: 'a',
    vapidPrivateKey: 'b',
    ...values,
  });
}

function create(
  type: string,
  body: unknown,
  { appId = app.id, headers = {}, id = uuid as number | string, params = {} } = {},
): Promise<AxiosResponse> {
  return request.put(`/api/apps/${appId}/resources/${type}/${id}`, body, {
    headers: { 'If-None-Match': '*', ...headers },
    params,
  });
}

async function signIn(role = 'Editor', target = app): Promise<string> {
  const member = await createTestAppMember(target.id, `${role}@example.com`, role as any);
  authorizeAppMember(target, member);
  return member.id;
}

async function readTitles(type: string): Promise<unknown[]> {
  const { Resource } = await getAppDB(app.id);
  const resources = await Resource.findAll({ where: { type } });
  return resources.map(({ data }) => data.title);
}

const alreadyExists = {
  status: 412,
  data: {
    statusCode: 412,
    error: 'Precondition Failed',
    message: 'A resource with this ID already exists',
    data: { code: 'RESOURCE_ALREADY_EXISTS', resourceId: uuid, resourceType: 'note' },
  },
};

describe('updateAppResource with If-None-Match: *', () => {
  beforeAll(async () => {
    setArgv({ host: 'http://localhost', secret: 'test' });
    await setTestApp(await createServer());
  });

  beforeEach(async () => {
    vi.mocked(sendNotification).mockClear();
    await Organization.create({ id: 'testorganization', name: 'Test Organization' });
    app = await createApp('test-app');
    const { sequelize } = await getAppDB(app.id);
    await syncResourceUniqueIndexes(sequelize, undefined, definition.resources);
  });

  it('should create a resource its author can read and patch by that ID', async () => {
    await signIn();

    const created = await create('note', { title: 'Milk' });

    expect(created.status).toBe(201);
    expect(created.data).toMatchObject({ id: uuid, title: 'Milk' });
    const url = `/api/apps/${app.id}/resources/note/${uuid}`;
    expect((await request.get(url)).headers.etag).toBe(created.headers.etag);
    const patched = await request.patch(
      url,
      { title: 'Oat milk' },
      { headers: { 'If-Match': created.headers.etag } },
    );
    expect(patched.data).toMatchObject({ id: uuid, title: 'Oat milk' });
  });

  it('should allow a JSON resource to reference an existing asset', async () => {
    await app.update({
      definition: {
        ...definition,
        resources: {
          ...definition.resources,
          attachment: {
            schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } },
          },
        },
      },
    });
    await signIn();
    const uploaded = await request.post(
      `/api/apps/${app.id}/resources/attachment`,
      createFormData({ resource: { file: '0' }, assets: [Buffer.from('Existing asset')] }),
    );
    expect(uploaded.status).toBe(201);

    const response = await create('attachment', { file: uploaded.data.file });

    expect(response.status).toBe(201);
    expect(response.data).toMatchObject({ id: uuid, file: uploaded.data.file });
  });

  it('should leave a later update in place when the create is repeated', async () => {
    await signIn();
    await create('note', { title: 'Milk' });
    await request.patch(`/api/apps/${app.id}/resources/note/${uuid}`, { title: 'Oat milk' });

    const repeated = await create('note', { title: 'Milk' });

    expect(repeated).toMatchObject(alreadyExists);
    expect(await readTitles('note')).toStrictEqual(['Oat milk']);
  });

  it('should create one resource and notify once for concurrent requests', async () => {
    const { AppSubscription, ResourceSubscription } = await getAppDB(app.id);
    const { id } = await AppSubscription.create({ endpoint, p256dh: 'p256dh', auth: 'auth' });
    await ResourceSubscription.create({ AppSubscriptionId: id, type: 'note', action: 'create' });
    await signIn();

    const responses = await Promise.all(
      Array.from({ length: 5 }, () => create('note', { title: 'Milk' })),
    );

    expect(responses.map(({ status }) => status).sort()).toStrictEqual([201, 412, 412, 412, 412]);
    expect(await readTitles('note')).toStrictEqual(['Milk']);
    // This waits for the hooks that run in the background.
    await dropAndCloseAllAppDBs();
    expect(sendNotification).toHaveBeenCalledTimes(1);
  });

  it('should recognize a concurrent request that violates another unique index too', async () => {
    await signIn();

    const responses = await Promise.all(
      Array.from({ length: 5 }, () => create('code', { title: 'Milk' })),
    );

    expect(responses.map(({ status }) => status).sort()).toStrictEqual([201, 412, 412, 412, 412]);
  });

  it('should still report a conflict with another resource', async () => {
    await signIn();
    await request.post(`/api/apps/${app.id}/resources/code`, { title: 'Milk' });

    const response = await create('code', { title: 'Milk' });

    expect(response).toMatchObject({
      status: 409,
      data: { data: { code: 'RESOURCE_UNIQUE_CONSTRAINT_VIOLATION' } },
    });
  });

  it('should only allow reusing a deleted resource ID after cleanup', async () => {
    await signIn();
    await create('note', { title: 'Milk' });
    const { Resource } = await getAppDB(app.id);
    await Resource.destroy({ where: { uuid } });

    const response = await create('note', { title: 'Milk' });

    expect(response).toMatchObject({
      status: 410,
      data: { message: 'This resource has been deleted' },
    });
    expect(await readTitles('note')).toStrictEqual([]);

    await Resource.update(
      { deleted: new Date(Date.now() - 91 * 24 * 60 * 60 * 1000) },
      { where: { uuid }, paranoid: false },
    );
    await cleanupSoftDeletedRecords();
    await getAppDB(app.id, undefined, undefined, true);

    expect((await create('note', { title: 'Bread' })).status).toBe(201);
    expect(await readTitles('note')).toStrictEqual(['Bread']);
  });

  it('should not reveal or change a resource of another member', async () => {
    await signIn('Editor');
    await create('note', { title: 'Milk' });
    await signIn('Writer');

    const response = await create('note', { title: 'Bread' });

    expect(response).toMatchObject(alreadyExists);
    expect(JSON.stringify(response.data)).not.toContain('Milk');
    expect(await readTitles('note')).toStrictEqual(['Milk']);
  });

  it('should allow the same ID for another resource type and another app', async () => {
    await signIn();
    await create('note', { title: 'Milk' });
    const otherType = await create('list', { title: 'Groceries' });
    const otherApp = await createApp('other-app');
    await signIn('Editor', otherApp);

    const response = await create('note', { title: 'Bread' }, { appId: otherApp.id });

    expect(otherType.status).toBe(201);
    expect(response.status).toBe(201);
  });

  it.each<[string, AppDefinition['resources']]>([
    ['requires another property', { note: { schema: { ...schema, required: ['amount'] } } }],
    [
      'is referenced',
      { note: { schema }, list: { schema, references: { title: { resource: 'note' } } } },
    ],
  ])('should recognize a repeated create after the resource type %s', async (name, resources) => {
    await signIn();
    await create('note', { title: 'Milk' });
    await app.update({ definition: { ...definition, resources } });

    expect(await create('note', { title: 'Milk' })).toMatchObject(alreadyExists);
  });

  it('should not create a resource for a request that expects a current version', async () => {
    await signIn();

    const response = await create('note', { title: 'Milk' }, { headers: { 'If-Match': '*' } });

    expect(response).toMatchObject({
      status: 412,
      data: {
        data: { code: 'RESOURCE_PRECONDITION_FAILED', resourceId: uuid, resourceType: 'note' },
      },
    });
    expect(await readTitles('note')).toStrictEqual([]);
  });

  it('should answer with JSON, also to a client that asks for CSV', async () => {
    await signIn();

    const response = await create('note', { title: 'Milk' }, { headers: { Accept: 'text/csv' } });

    expect(response.status).toBe(201);
    expect(response.headers['content-type']).toContain('application/json');
    expect(response.data).toMatchObject({ id: uuid, title: 'Milk' });
  });

  it('should require the create permission before it tells whether an ID is in use', async () => {
    await signIn();
    await create('note', { title: 'Milk' });
    await signIn('Reader');

    expect((await create('note', { title: 'Milk' })).status).toBe(403);
  });

  it('should reject a guest, also one who may create resources', async () => {
    unauthorize();

    expect((await create('note', { title: 'Milk' })).status).toBe(401);
  });

  it.each([
    ['a numeric ID', 1, { title: 'Milk' }, {}],
    ['several resources', uuid, [{ title: 'Milk' }], {}],
    ['form data', uuid, createFormData({ resource: { title: 'Milk' } }), {}],
    ['CSV', uuid, 'title\nMilk\n', { 'content-type': 'text/csv' }],
  ])('should reject %s', async (name, id, body, headers) => {
    await signIn();

    const response = await create('note', body, { headers, id });

    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(response.status).toBeLessThan(500);
    expect(await readTitles('note')).toStrictEqual([]);
  });

  it.each(['parent', 'child', 'favorite'])(
    'should reject the resource type %s, which takes part in a reference',
    async (type) => {
      const referencing = { type: 'object', properties: { parent: { type: 'integer' } } } as const;
      await app.update({
        definition: {
          ...definition,
          members: {
            properties: {
              favorite: { schema: { type: 'integer' }, reference: { resource: 'favorite' } },
            },
          },
          resources: {
            parent: { schema },
            child: { schema: referencing, references: { parent: { resource: 'parent' } } },
            favorite: { schema },
          },
        },
      });
      await signIn();

      expect((await create(type, {})).status).toBe(400);
    },
  );

  it('should create a resource in the selected group', async () => {
    const { Group, GroupMember, Resource } = await getAppDB(app.id);
    const group = await Group.create({ name: 'Household' });
    const AppMemberId = await signIn();
    await GroupMember.create({ GroupId: group.id, AppMemberId, role: 'Editor' as any });

    const response = await create(
      'note',
      { title: 'Milk' },
      { params: { selectedGroupId: group.id } },
    );

    expect(response.status).toBe(201);
    expect((await Resource.findOne({ where: { uuid } }))?.GroupId).toBe(group.id);
  });

  it('should create an ephemeral resource in a demo app', async () => {
    app = await createApp('demo-app', { demoMode: true });
    await signIn();

    expect((await create('note', { title: 'Milk' })).status).toBe(201);
    const response = await request.get(`/api/apps/${app.id}/resources/note/${uuid}`);
    expect(response.data).toMatchObject({ id: uuid, title: 'Milk' });
  });

  it('should not create a resource without the header', async () => {
    await signIn();

    const response = await request.put(`/api/apps/${app.id}/resources/note/${uuid}`, {
      title: 'Milk',
    });

    expect(response.status).toBe(404);
    expect(await readTitles('note')).toStrictEqual([]);
  });
});
