import { PredefinedAppRole } from '@appsemble/lang-sdk';
import { PredefinedOrganizationRole, type ResourceVersion } from '@appsemble/types';
import { uuid4Pattern } from '@appsemble/utils';
import { request, setTestApp } from 'axios-test-instance';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  App,
  getAppDB,
  Organization,
  OrganizationMember,
  type User,
} from '../../../../../models/index.js';
import { setArgv } from '../../../../../utils/argv.js';
import { createServer } from '../../../../../utils/createServer.js';
import {
  authorizeAppMember,
  authorizeStudio,
  createTestUser,
} from '../../../../../utils/test/authorization.js';

let user: User;

describe('getAppResourceVersions', () => {
  beforeAll(async () => {
    setArgv({ host: 'http://localhost', secret: 'test' });
    const server = await createServer();
    await setTestApp(server);
  });

  beforeEach(async () => {
    user = await createTestUser();
    await Organization.create({
      id: 'testorganization',
      name: 'Test Organization',
    });
    await OrganizationMember.create({
      UserId: user.id,
      OrganizationId: 'testorganization',
      role: PredefinedOrganizationRole.AppContentsManager,
    });
    await App.create({
      OrganizationId: 'testorganization',
      vapidPublicKey: '',
      vapidPrivateKey: '',
      definition: {
        name: 'Test App',
        security: {
          default: { role: 'Member', policy: 'invite' },
          roles: {
            Editor: {
              permissions: [
                '$resource:yesHistory:create',
                '$resource:yesHistory:update',
                '$resource:yesHistory:patch',
              ],
            },
          },
        },
        resources: {
          noHistory: {},
          yesHistory: {
            history: true,
            schema: { type: 'object', properties: { version: { type: 'integer' } } },
          },
        },
        pages: [],
      },
    });
    authorizeStudio(user);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('should return 404 if no app was found', async () => {
    const response = await request.get('/api/apps/789/resources/any/1/versions');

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

  it('should return 404 if no resource definition was found', async () => {
    const response = await request.get('/api/apps/1/resources/nonexistent/1/versions');

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 404 Not Found
      Content-Type: application/json; charset=utf-8

      {
        "error": "Not Found",
        "message": "App does not have resources called nonexistent",
        "statusCode": 404,
      }
    `);
  });

  it('should return 404 if the resource definition doesn’t support history', async () => {
    const response = await request.get('/api/apps/1/resources/noHistory/1/versions');

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 404 Not Found
      Content-Type: application/json; charset=utf-8

      {
        "error": "Not Found",
        "message": "Resource “noHistory” has no history",
        "statusCode": 404,
      }
    `);
  });

  it('should return 404 if no resource was found for the given ID was found', async () => {
    const response = await request.get('/api/apps/1/resources/yesHistory/1/versions');

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 404 Not Found
      Content-Type: application/json; charset=utf-8

      {
        "error": "Not Found",
        "message": "Resource not found",
        "statusCode": 404,
      }
    `);
  });

  it('should not return the history of an expired resource', async () => {
    const { Resource } = await getAppDB(1);
    const resource = await Resource.create({
      type: 'yesHistory',
      data: { version: 1 },
      expires: new Date(Date.now() - 1000),
    });

    const response = await request.get(`/api/apps/1/resources/yesHistory/${resource.id}/versions`);

    expect(response).toMatchObject({ status: 404, data: { message: 'Resource not found' } });
  });

  it('should only return the history of ephemeral resources in demo apps', async () => {
    await (await App.findByPk(1))!.update({ demoMode: true });
    const { Resource } = await getAppDB(1);
    const seedResource = await Resource.create({
      type: 'yesHistory',
      data: { version: 1 },
      seed: true,
    });
    const ephemeralResource = await Resource.create({
      type: 'yesHistory',
      data: { version: 1 },
      ephemeral: true,
    });

    const seedResponse = await request.get(
      `/api/apps/1/resources/yesHistory/${seedResource.id}/versions`,
    );
    const ephemeralResponse = await request.get(
      `/api/apps/1/resources/yesHistory/${ephemeralResource.id}/versions`,
    );

    expect(seedResponse).toMatchObject({ status: 404, data: { message: 'Resource not found' } });
    expect(ephemeralResponse).toMatchObject({ status: 200, data: [{ data: { version: 1 } }] });
  });

  it('should return the resource history if history is set to true', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2000-01-01T00:00:00Z'));
    const { AppMember, Resource, ResourceVersion } = await getAppDB(1);
    const resource = await Resource.create({
      type: 'yesHistory',
      data: { version: 'old' },
    });
    const member = await AppMember.create({
      email: user.primaryEmail,
      userId: user.id,
      name: user.name,
      role: PredefinedAppRole.Member,
    });
    vi.advanceTimersByTime(1000);
    await ResourceVersion.create({
      AppMemberId: member.id,
      ResourceId: resource.id,
      data: { version: 'new' },
    });
    vi.advanceTimersByTime(1000);
    await ResourceVersion.create({ ResourceId: resource.id, data: { version: 'newer' } });
    vi.advanceTimersByTime(1000);
    await resource.update({ EditorId: member.id, data: { version: 'newest' } });

    const response = await request.get(`/api/apps/1/resources/yesHistory/${resource.id}/versions`);

    expect(response).toMatchInlineSnapshot(
      {
        data: [
          { author: { id: expect.stringMatching(uuid4Pattern) } },
          {},
          { author: { id: expect.stringMatching(uuid4Pattern) } },
        ],
      },
      `
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      [
        {
          "author": {
            "email": "test@example.com",
            "id": StringMatching /\\^\\[\\\\d\\[a-f\\]\\{8\\}-\\[\\\\da-f\\]\\{4\\}-4\\[\\\\da-f\\]\\{3\\}-\\[\\\\da-f\\]\\{4\\}-\\[\\\\d\\[a-f\\]\\{12\\}\\$/,
            "name": "Test User",
          },
          "created": "2000-01-01T00:00:03.000Z",
          "data": {
            "version": "newest",
          },
        },
        {
          "created": "2000-01-01T00:00:02.000Z",
          "data": {
            "version": "newer",
          },
        },
        {
          "author": {
            "email": "test@example.com",
            "id": StringMatching /\\^\\[\\\\d\\[a-f\\]\\{8\\}-\\[\\\\da-f\\]\\{4\\}-4\\[\\\\da-f\\]\\{3\\}-\\[\\\\da-f\\]\\{4\\}-\\[\\\\d\\[a-f\\]\\{12\\}\\$/,
            "name": "Test User",
          },
          "created": "2000-01-01T00:00:01.000Z",
          "data": {
            "version": "new",
          },
        },
      ]
    `,
    );
  });

  it('should date each version at the time it was written', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2000-01-01T00:00:00Z'));
    const { AppMember } = await getAppDB(1);
    const member = await AppMember.create({ email: 'editor@example.com', role: 'Editor' });
    authorizeAppMember((await App.findByPk(1))!, member);
    const {
      data: { id },
    } = await request.post('/api/apps/1/resources/yesHistory', { version: 1 });
    vi.advanceTimersByTime(1000);
    await request.put(`/api/apps/1/resources/yesHistory/${id}`, { version: 2 });
    vi.advanceTimersByTime(1000);
    await request.patch(`/api/apps/1/resources/yesHistory/${id}`, { version: 3 });

    authorizeStudio(user);
    const response = await request.get(`/api/apps/1/resources/yesHistory/${id}/versions`);

    expect(
      response.data.map(({ created, data }: ResourceVersion) => ({ created, data })),
    ).toStrictEqual([
      { created: '2000-01-01T00:00:02.000Z', data: { version: 3 } },
      { created: '2000-01-01T00:00:01.000Z', data: { version: 2 } },
      { created: '2000-01-01T00:00:00.000Z', data: { version: 1 } },
    ]);
  });

  it('should name the app member who created the resource as author of its first version', async () => {
    const { AppMember } = await getAppDB(1);
    const app = (await App.findByPk(1))!;
    const creator = await AppMember.create({
      email: 'creator@example.com',
      name: 'Creator',
      role: 'Editor',
    });
    const editor = await AppMember.create({
      email: 'editor@example.com',
      name: 'Editor',
      role: 'Editor',
    });
    authorizeAppMember(app, creator);
    const {
      data: { id },
    } = await request.post('/api/apps/1/resources/yesHistory', { version: 1 });
    authorizeAppMember(app, editor);
    await request.put(`/api/apps/1/resources/yesHistory/${id}`, { version: 2 });

    authorizeStudio(user);
    const response = await request.get(`/api/apps/1/resources/yesHistory/${id}/versions`);

    expect(
      response.data.map(({ author, data }: ResourceVersion) => ({ author, data })),
    ).toStrictEqual([
      {
        author: { id: editor.id, name: 'Editor', email: 'editor@example.com' },
        data: { version: 2 },
      },
      {
        author: { id: creator.id, name: 'Creator', email: 'creator@example.com' },
        data: { version: 1 },
      },
    ]);
  });

  it('should leave versions written from Studio without author', async () => {
    const { AppMember } = await getAppDB(1);
    const app = (await App.findByPk(1))!;
    const creator = await AppMember.create({
      email: 'creator@example.com',
      name: 'Creator',
      role: 'Editor',
    });
    const author = { id: creator.id, name: 'Creator', email: 'creator@example.com' };
    authorizeAppMember(app, creator);
    const {
      data: { id },
    } = await request.post('/api/apps/1/resources/yesHistory', { version: 1 });
    authorizeStudio(user);
    await request.put(`/api/apps/1/resources/yesHistory/${id}`, { version: 2 });
    authorizeAppMember(app, creator);
    await request.put(`/api/apps/1/resources/yesHistory/${id}`, { version: 3 });
    authorizeStudio(user);
    await request.patch(`/api/apps/1/resources/yesHistory/${id}`, { version: 4 });
    authorizeAppMember(app, creator);
    await request.put(`/api/apps/1/resources/yesHistory/${id}`, { version: 5 });
    authorizeStudio(user);

    const response = await request.get(`/api/apps/1/resources/yesHistory/${id}/versions`);

    expect(
      response.data.map(({ author: versionAuthor, data }: ResourceVersion) => ({
        author: versionAuthor,
        data,
      })),
    ).toStrictEqual([
      { author, data: { version: 5 } },
      { author: undefined, data: { version: 4 } },
      { author, data: { version: 3 } },
      { author: undefined, data: { version: 2 } },
      { author, data: { version: 1 } },
    ]);
  });
});
