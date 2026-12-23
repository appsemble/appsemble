import { randomUUID } from 'node:crypto';

import { type AppDefinition } from '@appsemble/lang-sdk';
import { PredefinedOrganizationRole, type Resource } from '@appsemble/types';
import { type AxiosResponse } from 'axios';
import { request, setTestApp } from 'axios-test-instance';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  App,
  type AppMember,
  getAppDB,
  Organization,
  OrganizationMember,
  type User,
} from '../../../../models/index.js';
import { setArgv } from '../../../../utils/argv.js';
import { createJWTResponse } from '../../../../utils/createJWTResponse.js';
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

beforeAll(async () => {
  setArgv({ host: 'http://localhost', secret: 'test' });
  await setTestApp(await createServer());
});

beforeEach(async () => {
  user = await createTestUser();
  await Organization.create({ id: 'testorganization', name: 'Test' });
  await OrganizationMember.create({
    UserId: user.id,
    OrganizationId: 'testorganization',
    role: PredefinedOrganizationRole.Owner,
  });
});

describe('offline resources of an app without a security definition', () => {
  beforeEach(async () => {
    app = await App.create({
      definition,
      path: 'notes',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: 'testorganization',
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

describe('offline resources of an app with a security definition', () => {
  const all = ['query', 'get', 'update', 'patch', 'delete'] as const;
  let member: AppMember;
  let otherMember: AppMember;

  beforeEach(async () => {
    app = await App.create({
      definition: {
        ...definition,
        security: {
          default: { role: 'Own', policy: 'everyone' },
          guest: { permissions: ['$resource:all:create', ...all.map((a) => `$resource:all:${a}`)] },
          roles: {
            Own: {
              permissions: [
                '$resource:note:create',
                ...all.map((action) => `$resource:note:own:${action}`),
                '$resource:announcement:create',
                '$resource:announcement:query',
              ],
            },
            All: { permissions: ['$resource:all:create', ...all.map((a) => `$resource:all:${a}`)] },
          },
        },
      } as AppDefinition,
      path: 'private-notes',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: 'testorganization',
    });
    url = `/api/apps/${app.id}/resources`;
    otherMember = await createTestAppMember(app.id, 'other@example.com', 'Own' as any);
    member = await createTestAppMember(app.id, 'member@example.com', 'Own' as any);
    const { Resource } = await getAppDB(app.id);
    await Resource.create({
      type: 'note',
      data: { title: 'Of another member' },
      AuthorId: otherMember.id,
    });
  });

  function createNote(
    data: Record<string, unknown>,
    params?: Record<string, unknown>,
  ): Promise<AxiosResponse<Resource>> {
    return request.put(`${url}/note/${randomUUID()}`, data, {
      headers: { 'If-None-Match': '*' },
      params,
    });
  }

  it.each(requests)('should refuse a guest to %s them', async (name, method, path) => {
    const response = await request({ method, url: `${url}/note${path}`, data: { title: 'New' } });

    expect(response.status).toBe(401);
  });

  it('should ask a member whose session expired to authenticate', async () => {
    const expired = createJWTResponse(member.id, { aud: `app:${app.id}`, expires: -1 });

    const response = await request.get(`${url}/note`, {
      headers: { authorization: `Bearer ${expired.access_token}` },
    });

    expect(response.status).toBe(401);
  });

  it('should refuse every other request of a guest', async () => {
    const endpoint = 'https://example.com';
    const { AppSubscription, Resource } = await getAppDB(app.id);
    await AppSubscription.create({ endpoint, p256dh: 'a', auth: 'b' });

    const responses = [
      await createNote({ title: 'New' }),
      await request.delete(`${url}/note`, { data: [1] }),
      await request.patch(`/api/apps/${app.id}/subscriptions`, {
        endpoint,
        resource: 'note',
        action: 'create',
        value: true,
      }),
      await request.get(`${url}/note/1/subscriptions`, { params: { endpoint } }),
    ];

    expect(responses.map(({ status }) => status)).toStrictEqual([401, 401, 403, 403]);
    expect(await Resource.count()).toBe(1);
  });

  it('should let a member with permissions for their own resources use them', async () => {
    authorizeAppMember(app, member);

    const created = await createNote({ title: 'Mine' });
    const note = `${url}/note/${created.data.id}`;
    const responses = [
      created,
      await request.get(note),
      await request.patch(note, { title: 'Patched' }),
      await request.put(note, { title: 'Updated' }),
      await request.get(`${url}/note`),
      await request.get(`${url}/note/$count`),
      await request.delete(note),
    ];

    expect(responses.map(({ status }) => status)).toStrictEqual([
      201, 200, 200, 200, 200, 200, 204,
    ]);
    expect(responses[4].data).toMatchObject([{ id: created.data.id, title: 'Updated' }]);
    expect(responses[5].data).toBe(1);
  });

  it('should refuse a member to create them without the permission', async () => {
    await app.update({
      definition: {
        ...app.definition,
        security: {
          default: { role: 'Own', policy: 'everyone' },
          roles: { Own: { permissions: ['$resource:note:own:query'] } },
        },
      } as AppDefinition,
    });
    authorizeAppMember(app, member);

    expect((await createNote({ title: 'Mine' })).status).toBe(403);
  });

  describe('of a member whose role has permissions for all resources', () => {
    beforeEach(async () => {
      await member.update({ role: 'All' });
      authorizeAppMember(app, member);
    });

    it('should only return their own', async () => {
      await createNote({ title: 'Mine' });

      const query = await request.get(`${url}/note`);
      const count = await request.get(`${url}/note/$count`);

      expect(query.data).toMatchObject([{ title: 'Mine' }]);
      expect(count.data).toBe(1);
    });

    it('should refuse access to those of others', async () => {
      const body = { title: 'Changed' };

      const responses = [
        await request.get(`${url}/note/1`),
        await request.put(`${url}/note/1`, body),
        await request.patch(`${url}/note/1`, body),
        await request.delete(`${url}/note/1`),
        await request.delete(`${url}/note`, { data: [1] }),
      ];

      expect(responses.map(({ status }) => status)).toStrictEqual([403, 403, 403, 403, 403]);
      const { Resource } = await getAppDB(app.id);
      expect((await Resource.findAll()).map(({ data }) => data)).toStrictEqual([
        { title: 'Of another member' },
      ]);
    });

    it('should refuse access to those of others through Studio', async () => {
      const outsider = await createTestUser('outsider@example.com');
      await member.update({ userId: outsider.id });
      authorizeStudio(outsider);

      const query = await request.get(`${url}/note`);
      const get = await request.get(`${url}/note/1`);

      expect([query.status, get.status]).toStrictEqual([403, 403]);
    });
  });

  it('should show them to the organization in Studio', async () => {
    authorizeStudio(user);

    const { data } = await request.get(`${url}/note`);

    expect(data).toMatchObject([{ title: 'Of another member' }]);
  });

  it('should ignore a selected group', async () => {
    const { Group, GroupMember, Resource } = await getAppDB(app.id);
    const group = await Group.create({ name: 'Family' });
    await GroupMember.create({ GroupId: group.id, AppMemberId: member.id, role: 'Own' });
    await Resource.create({
      type: 'note',
      data: { title: 'Of the group' },
      AuthorId: member.id,
      GroupId: group.id,
    });
    authorizeAppMember(app, member);
    const params = { selectedGroupId: group.id };

    const created = await createNote({ title: 'Mine' }, params);
    const posted = await request.post(`${url}/note`, { title: 'Posted' }, { params });
    const query = await request.get(`${url}/note`, { params: { ...params, $orderby: 'title' } });
    const count = await request.get(`${url}/note/$count`, { params });
    const note = `${url}/note/${created.data.id}`;
    const responses = [
      created,
      posted,
      await request.get(note, { params }),
      await request.patch(note, { title: 'Patched' }, { params }),
      await request.put(note, { title: 'Updated' }, { params }),
      await request.delete(note, { params }),
    ];

    expect(query.data).toMatchObject([{ title: 'Mine' }, { title: 'Posted' }]);
    expect(count.data).toBe(2);
    expect(responses.map(({ data, status }) => [status, data.$group])).toStrictEqual([
      [201, undefined],
      [201, undefined],
      [200, undefined],
      [200, undefined],
      [200, undefined],
      [204, undefined],
    ]);
  });

  describe.each([
    ['an app', {}],
    ['a template app', { template: true }],
    ['a demo app', { demoMode: true }],
  ])('in %s', (name, values) => {
    let note: string;

    async function getListEtag(): Promise<string> {
      const response = await request.get<Resource[]>(`${url}/note`);
      return response.data[0].$etag as string;
    }

    beforeEach(async () => {
      await app.update(values);
      authorizeAppMember(app, member);
      const created = await createNote({ title: 'Created' });
      note = `${url}/note/${created.data.id}`;
    });

    it('should return the same ETag from every response', async () => {
      const etags = [];
      for (const write of [
        () => createNote({ title: 'Created too' }),
        () => request.patch(note, { title: 'Patched' }),
        () => request.patch(note, { $clonable: true }),
        () => request.put(note, { title: 'Updated' }),
      ]) {
        const { data: written, headers } = await write();
        const get = await request.get(`${url}/note/${written.id}`);
        const listed = await request.get(`${url}/note`);
        const selected = await request.get(`${url}/note`, { params: { $select: 'id,title' } });
        const { title } = written;
        etags.push(headers.etag);

        expect(get.headers.etag).toBe(headers.etag);
        expect(listed.data.find(({ id }: Resource) => id === written.id)).toMatchObject({
          ...written,
          $etag: headers.etag,
        });
        expect(selected.data).toContainEqual({ id: written.id, title, $etag: headers.etag });
      }
      expect(new Set(etags).size).toBe(4);
    });

    it('should accept the ETag of a list in every write', async () => {
      const stale = await getListEtag();

      const patch = await request.patch(
        note,
        { title: 'Patched' },
        { headers: { 'If-Match': await getListEtag() } },
      );
      const put = await request.put(
        note,
        { title: 'Updated' },
        { headers: { 'If-Match': await getListEtag() } },
      );
      const refused = await request.delete(note, { headers: { 'If-Match': stale } });
      const deletion = await request.delete(note, {
        headers: { 'If-Match': await getListEtag() },
      });

      expect([patch, put, refused, deletion].map(({ status }) => status)).toStrictEqual([
        200, 200, 412, 204,
      ]);
    });
  });

  it('should leave the ETag out of the lists of other resource types', async () => {
    authorizeAppMember(app, member);
    await request.post(`${url}/announcement`, { title: 'Hello' });

    const { data } = await request.get(`${url}/announcement`);

    expect(data).toStrictEqual([
      {
        id: expect.any(Number),
        title: 'Hello',
        $created: expect.any(String),
        $updated: expect.any(String),
        $author: { id: member.id, name: 'Test App Member' },
        $editor: { id: member.id, name: 'Test App Member' },
      },
    ]);
  });
});
