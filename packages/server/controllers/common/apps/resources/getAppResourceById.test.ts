import { PredefinedAppRole } from '@appsemble/lang-sdk';
import { PredefinedOrganizationRole, type Resource as ResourceType } from '@appsemble/types';
import { request, setTestApp } from 'axios-test-instance';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import webpush from 'web-push';

import {
  type App,
  getAppDB,
  Organization,
  OrganizationMember,
  User,
} from '../../../../models/index.js';
import { setArgv } from '../../../../utils/argv.js';
import { createServer } from '../../../../utils/createServer.js';
import {
  authorizeAppMember,
  authorizeClientCredentials,
  authorizeStudio,
  createTestUser,
} from '../../../../utils/test/authorization.js';
import { exampleApp } from '../../../../utils/test/exampleApp.js';

// CSpell:ignore LKNMDHNG

let organization: Organization;
let orgMember: OrganizationMember;
let user: User;
let app: App;
let originalSendNotification: typeof webpush.sendNotification;

describe('getAppResourceById', () => {
  beforeAll(async () => {
    vi.useFakeTimers();
    setArgv({ host: 'http://localhost', secret: 'test' });
    const server = await createServer();
    await setTestApp(server);
    originalSendNotification = webpush.sendNotification;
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
    orgMember = await OrganizationMember.create({
      UserId: user.id,
      OrganizationId: organization.id,
      role: PredefinedOrganizationRole.Maintainer,
    });
    app = await exampleApp(organization.id);
  });

  afterAll(() => {
    webpush.sendNotification = originalSendNotification;
    vi.useRealTimers();
  });

  it('should be able to fetch a resource', async () => {
    const { Resource } = await getAppDB(app.id);
    const resource = await Resource.create({
      type: 'testResource',
      data: { foo: 'bar' },
    });
    authorizeStudio();
    const response = await request.get(`/api/apps/${app.id}/resources/testResource/${resource.id}`);

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8
      Etag: "joT8Sq8VwtzqGgcxV0GEiTpXBrAI5IZKJ3elL6SbZ8M"

      {
        "$created": "1970-01-01T00:00:00.000Z",
        "$updated": "1970-01-01T00:00:00.000Z",
        "foo": "bar",
        "id": 1,
      }
    `);
  });

  it('should be able to fetch a resource view', async () => {
    const { AppMember, Resource } = await getAppDB(app.id);
    const resource = await Resource.create({
      type: 'testResource',
      data: { foo: 'bar' },
      view: 'testView',
    });
    const member = await AppMember.create({
      email: user.primaryEmail,
      userId: user.id,
      role: PredefinedAppRole.Owner,
      timezone: 'Europe/Amsterdam',
    });
    authorizeAppMember(app, member);
    const response = await request.get(
      `/api/apps/${app.id}/resources/testResource/${resource.id}`,
      { params: { view: 'testView' } },
    );

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      {
        "name": "1-bar",
        "randomValue": "Some random value",
      }
    `);
  });

  it('should be able to fetch a public resource view', async () => {
    const { Resource } = await getAppDB(app.id);
    const resource = await Resource.create({
      type: 'testResource',
      data: { foo: 'bar' },
    });

    const response = await request.get(`/api/apps/${app.id}/resources/testResource/${resource.id}`);

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8
      Etag: "joT8Sq8VwtzqGgcxV0GEiTpXBrAI5IZKJ3elL6SbZ8M"

      {
        "$created": "1970-01-01T00:00:00.000Z",
        "$updated": "1970-01-01T00:00:00.000Z",
        "foo": "bar",
        "id": 1,
      }
    `);
  });

  it('should not return a resource outside the filter of a view', async () => {
    const { definition } = app;
    await app.update({
      definition: {
        ...definition,
        security: {
          ...definition.security,
          roles: { Reader: { permissions: ['$resource:testResourceB:get:public'] } },
        },
        resources: {
          ...definition.resources,
          testResourceB: {
            ...definition.resources!.testResourceB,
            views: {
              public: { filter: "bar ne 'c'", remap: { 'object.from': { bar: { prop: 'bar' } } } },
            },
          },
        },
      },
    });
    const { AppMember, Resource } = await getAppDB(app.id);
    authorizeAppMember(
      app,
      await AppMember.create({
        email: user.primaryEmail,
        userId: user.id,
        role: 'Reader',
        timezone: 'Europe/Amsterdam',
      }),
    );
    const inside = await Resource.create({
      type: 'testResourceB',
      data: { bar: 'a', testResourceId: 1 },
    });
    const outside = await Resource.create({
      type: 'testResourceB',
      data: { bar: 'c', testResourceId: 3 },
    });
    const get = (id: number): Promise<{ status: number; data: unknown }> =>
      request.get(`/api/apps/${app.id}/resources/testResourceB/${id}`, {
        params: { view: 'public' },
      });

    expect(await get(inside.id)).toMatchObject({ status: 200, data: { bar: 'a' } });
    expect(await get(outside.id)).toMatchObject({ status: 404 });
  });

  it('should not tell a caller without the permission of a view which resources match its filter', async () => {
    const { definition } = app;
    await app.update({
      definition: {
        ...definition,
        resources: {
          ...definition.resources,
          testResourceB: {
            ...definition.resources!.testResourceB,
            views: { public: { filter: "bar ne 'c'", remap: { root: null } } },
          },
        },
      },
    });
    const { Resource } = await getAppDB(app.id);
    const inside = await Resource.create({
      type: 'testResourceB',
      data: { bar: 'a', testResourceId: 1 },
    });
    const outside = await Resource.create({
      type: 'testResourceB',
      data: { bar: 'c', testResourceId: 3 },
    });
    const get = (id: number): Promise<{ status: number }> =>
      request.get(`/api/apps/${app.id}/resources/testResourceB/${id}`, {
        params: { view: 'public' },
      });

    expect(await get(inside.id)).toMatchObject({ status: 403 });
    expect(await get(outside.id)).toMatchObject({ status: 403 });
  });

  it('should not tell a caller without permission which resources match a filter', async () => {
    const { Resource } = await getAppDB(app.id);
    const resource = await Resource.create({
      type: 'testResourceB',
      data: { bar: 'secret', testResourceId: 1 },
    });
    const get = (filter: string): Promise<{ status: number }> =>
      request.get(`/api/apps/${app.id}/resources/testResourceB/${resource.id}`, {
        params: { $filter: filter },
      });

    expect(await get("bar eq 'secret'")).toMatchObject({ status: 403 });
    expect(await get("bar eq 'other'")).toMatchObject({ status: 403 });
  });

  it('should return 404 if the app does not exist', async () => {
    authorizeStudio();
    const response = await request.get('/api/apps/404/resources/testResource/1');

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

  it('should return 404 for non-existing resource views', async () => {
    const { AppMember, Resource } = await getAppDB(app.id);
    const resource = await Resource.create({
      type: 'testResource',
      data: { foo: 'bar' },
    });
    const member = await AppMember.create({
      email: user.primaryEmail,
      userId: user.id,
      role: PredefinedAppRole.Owner,
      timezone: 'Europe/Amsterdam',
    });
    authorizeAppMember(app, member);
    const response = await request.get(
      `/api/apps/${app.id}/resources/testResource/${resource.id}`,
      { params: { view: 'missingView' } },
    );

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 404 Not Found
      Content-Type: application/json; charset=utf-8

      {
        "error": "Not Found",
        "message": "View missingView does not exist for resource type testResource",
        "statusCode": 404,
      }
    `);
  });

  it('should check for authentication when using resource views', async () => {
    const { Resource } = await getAppDB(app.id);
    const resource = await Resource.create({
      type: 'testResourceB',
      data: { foo: 'bar' },
    });
    const response = await request.get(
      `/api/apps/${app.id}/resources/testResourceB/${resource.id}`,
      { params: { view: 'testView' } },
    );

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 403 Forbidden
      Content-Type: application/json; charset=utf-8

      {
        "error": "Forbidden",
        "message": "Guest does not have sufficient app permissions.",
        "statusCode": 403,
      }
    `);
  });

  it('should check for the correct role when using resource views', async () => {
    const { AppMember, Resource } = await getAppDB(app.id);
    const resource = await Resource.create({
      type: 'testResourceB',
      data: { foo: 'bar' },
    });
    const member = await AppMember.create({
      email: user.primaryEmail,
      userId: user.id,
      role: PredefinedAppRole.Member,
      timezone: 'Europe/Amsterdam',
    });
    authorizeAppMember(app, member);
    const response = await request.get(
      `/api/apps/${app.id}/resources/testResourceB/${resource.id}`,
      { params: { view: 'testView' } },
    );

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 403 Forbidden
      Content-Type: application/json; charset=utf-8

      {
        "error": "Forbidden",
        "message": "App member does not have sufficient app permissions.",
        "statusCode": 403,
      }
    `);
  });

  it('should be able to fetch a resource you are a group member of', async () => {
    const { AppMember, Group, GroupMember, Resource } = await getAppDB(app.id);
    const group = await Group.create({ name: 'Test Group' });
    const userB = await User.create({ timezone: 'Europe/Amsterdam' });
    const member1 = await AppMember.create({
      email: user.primaryEmail,
      userId: user.id,
      role: PredefinedAppRole.Member,
      timezone: 'Europe/Amsterdam',
    });
    const member2 = await AppMember.create({
      email: 'userB@example.com',
      userId: userB.id,
      role: PredefinedAppRole.Member,
      timezone: 'Europe/Amsterdam',
    });

    await GroupMember.create({
      GroupId: group.id,
      AppMemberId: member1.id,
      role: 'Member',
    });
    await GroupMember.create({
      GroupId: group.id,
      AppMemberId: member2.id,
      role: 'Member',
    });

    const resource = await Resource.create({
      type: 'testResourceGroup',
      data: { foo: 'bar' },
      AuthorId: member2.id,
      GroupId: group.id,
    });
    authorizeStudio();
    const response = await request.get(
      `/api/apps/${app.id}/resources/testResourceGroup/${resource.id}?selectedGroupId=${group.id}`,
    );

    expect(response).toMatchInlineSnapshot(
      { data: { $author: { id: expect.any(String) } } },
      `
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8
      Etag: "joT8Sq8VwtzqGgcxV0GEiTpXBrAI5IZKJ3elL6SbZ8M"

      {
        "$author": {
          "id": Any<String>,
          "name": null,
        },
        "$created": "1970-01-01T00:00:00.000Z",
        "$group": {
          "id": 1,
          "name": "Test Group",
        },
        "$updated": "1970-01-01T00:00:00.000Z",
        "foo": "bar",
        "id": 1,
      }
    `,
    );
  });

  it('should find a resource by id across any of the selected groups', async () => {
    const { Group, Resource } = await getAppDB(app.id);
    const groupA = await Group.create({ name: 'Group A' });
    const groupB = await Group.create({ name: 'Group B' });
    const resource = await Resource.create({
      type: 'testResourceGroup',
      data: { foo: 'bar' },
      GroupId: groupB.id,
    });

    authorizeStudio();
    // Searching across both groups finds the resource even though it lives in group B.
    const found = await request.get(
      `/api/apps/${app.id}/resources/testResourceGroup/${resource.id}?selectedGroupId=${groupA.id}&selectedGroupId=${groupB.id}`,
    );
    expect(found.status).toBe(200);
    expect(found.data.id).toBe(resource.id);

    // A single group that contains the resource still finds it (backwards compatible number).
    const single = await request.get(
      `/api/apps/${app.id}/resources/testResourceGroup/${resource.id}?selectedGroupId=${groupB.id}`,
    );
    expect(single.status).toBe(200);
    expect(single.data.id).toBe(resource.id);

    // A single group that does not contain the resource yields a 404.
    const missing = await request.get(
      `/api/apps/${app.id}/resources/testResourceGroup/${resource.id}?selectedGroupId=${groupA.id}`,
    );
    expect(missing.status).toBe(404);
  });

  it('should not be able to fetch a resource you are not a group member of', async () => {
    const { AppMember, Group, GroupMember, Resource } = await getAppDB(app.id);
    const group = await Group.create({ name: 'Test Group' });
    const userB = await User.create({
      timezone: 'Europe/Amsterdam',
      primaryEmail: 'userB@example.com',
    });
    const memberB = await AppMember.create({
      email: userB.primaryEmail,
      userId: userB.id,
      role: PredefinedAppRole.Member,
      timezone: 'Europe/Amsterdam',
    });
    await GroupMember.create({
      GroupId: group.id,
      AppMemberId: memberB.id,
      role: 'Member',
    });

    const member = await AppMember.create({
      email: user.primaryEmail,
      userId: user.id,
      role: 'Member',
      timezone: 'Europe/Amsterdam',
    });

    const resource = await Resource.create({
      type: 'testResourceGroup',
      data: { foo: 'bar' },
      AuthorId: memberB.id,
    });

    authorizeAppMember(app, member);
    const response = await request.get(
      `/api/apps/${app.id}/resources/testResourceGroup/${resource.id}?selectedGroupId=${group.id}`,
    );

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

  it('should not be able to fetch a resources of a different app', async () => {
    const appB = await exampleApp(organization.id, 'app-b');

    const { Resource } = await getAppDB(app.id);
    const resource = await Resource.create({
      type: 'testResource',
      data: { foo: 'bar' },
    });
    const responseA = await request.get(
      `/api/apps/${appB.id}/resources/testResource/${resource.id}`,
    );
    const responseB = await request.get(
      `/api/apps/${appB.id}/resources/testResourceB/${resource.id}`,
    );

    expect(responseA).toMatchInlineSnapshot(`
      HTTP/1.1 404 Not Found
      Content-Type: application/json; charset=utf-8

      {
        "error": "Not Found",
        "message": "Resource not found",
        "statusCode": 404,
      }
    `);
    expect(responseB).toMatchInlineSnapshot(`
      HTTP/1.1 404 Not Found
      Content-Type: application/json; charset=utf-8

      {
        "error": "Not Found",
        "message": "Resource not found",
        "statusCode": 404,
      }
    `);
  });

  it('should return the resource author when fetching a single resource if it has one', async () => {
    const { AppMember, Resource } = await getAppDB(app.id);
    const member = await AppMember.create({
      email: user.primaryEmail,
      timezone: 'Europe/Amsterdam',
      userId: user.id,
      name: user.name,
      role: PredefinedAppRole.Owner,
    });
    const resource = await Resource.create({
      type: 'testResource',
      data: { foo: 'foo', bar: 1 },
      AuthorId: member.id,
    });

    authorizeAppMember(app, member);

    const response = await request.get(`/api/apps/${app.id}/resources/testResource/${resource.id}`);

    expect(response).toMatchInlineSnapshot(
      { data: { $author: { id: expect.any(String) } } },
      `
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8
      Etag: "ejnExWLaIvr-qLKNMDHNGVeMRGfgXZT4pl8nRyXU_gc"

      {
        "$author": {
          "id": Any<String>,
          "name": "Test User",
        },
        "$created": "1970-01-01T00:00:00.000Z",
        "$updated": "1970-01-01T00:00:00.000Z",
        "bar": 1,
        "foo": "foo",
        "id": 1,
      }
    `,
    );
  });

  it('should ignore id in the data fields', async () => {
    const { AppMember, Resource } = await getAppDB(app.id);
    const member = await AppMember.create({
      email: user.primaryEmail,
      timezone: 'Europe/Amsterdam',
      userId: user.id,
      name: user.name,
      role: PredefinedAppRole.Member,
    });
    const resource = await Resource.create({
      type: 'testResource',
      data: { id: 23, foo: 'foo', bar: 1 },
      AuthorId: member.id,
    });

    authorizeStudio();
    const response = await request.get(`/api/apps/${app.id}/resources/testResource/${resource.id}`);

    expect(response).toMatchInlineSnapshot(
      { data: { $author: { id: expect.any(String) } } },
      `
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8
      Etag: "ejnExWLaIvr-qLKNMDHNGVeMRGfgXZT4pl8nRyXU_gc"

      {
        "$author": {
          "id": Any<String>,
          "name": "Test User",
        },
        "$created": "1970-01-01T00:00:00.000Z",
        "$updated": "1970-01-01T00:00:00.000Z",
        "bar": 1,
        "foo": "foo",
        "id": 1,
      }
    `,
    );
  });

  it('should not fetch expired resources', async () => {
    authorizeStudio();
    const {
      data: { id },
    } = await request.post<ResourceType>(`/api/apps/${app.id}/resources/testExpirableResource`, {
      foo: 'test',
    });

    const responseA = await request.get(
      `/api/apps/${app.id}/resources/testExpirableResource/${id}`,
    );

    // The resource expires after 10 minutes.
    vi.useRealTimers();
    vi.useFakeTimers();
    vi.advanceTimersByTime(601e3);

    const responseB = await request.get(
      `/api/apps/${app.id}/resources/testExpirableResource/${id}`,
    );

    expect(responseA).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8
      Etag: "wrHuBm06ZaOOoByzn1-SiAbZHc1b8Uly1BL1nQMYeBM"

      {
        "$created": "1970-01-01T00:00:00.000Z",
        "$expires": "1970-01-01T00:10:00.000Z",
        "$updated": "1970-01-01T00:00:00.000Z",
        "foo": "test",
        "id": 1,
      }
    `);
    expect(responseB).toMatchInlineSnapshot(`
      HTTP/1.1 404 Not Found
      Content-Type: application/json; charset=utf-8

      {
        "error": "Not Found",
        "message": "Resource not found",
        "statusCode": 404,
      }
    `);
  });

  it('should allow organization app editors to get resources using Studio', async () => {
    const { Resource } = await getAppDB(app.id);
    const resource = await Resource.create({
      type: 'testResourceAuthorOnly',
      data: { foo: 'bar' },
    });
    authorizeStudio();
    const response = await request.get(
      `/api/apps/${app.id}/resources/testResourceAuthorOnly/${resource.id}`,
    );
    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8
      Etag: "joT8Sq8VwtzqGgcxV0GEiTpXBrAI5IZKJ3elL6SbZ8M"

      {
        "$created": "1970-01-01T00:00:00.000Z",
        "$updated": "1970-01-01T00:00:00.000Z",
        "foo": "bar",
        "id": 1,
      }
    `);
  });

  it('should not allow organization members to get resources using Studio', async () => {
    await orgMember.update({
      role: PredefinedOrganizationRole.Member,
    });

    const { Resource } = await getAppDB(app.id);
    const resource = await Resource.create({
      type: 'testResourceAuthorOnly',
      data: { foo: 'bar' },
    });
    authorizeStudio();
    const response = await request.get(
      `/api/apps/${app.id}/resources/testResourceAuthorOnly/${resource.id}`,
    );
    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 403 Forbidden
      Content-Type: application/json; charset=utf-8

      {
        "error": "Forbidden",
        "message": "User does not have sufficient app permissions.",
        "statusCode": 403,
      }
    `);
  });

  it('should allow organization app editors to get resources using client credentials', async () => {
    const { Resource } = await getAppDB(app.id);
    const resource = await Resource.create({
      type: 'testResourceAuthorOnly',
      data: { foo: 'bar' },
    });
    await authorizeClientCredentials('resources:read');
    const response = await request.get(
      `/api/apps/${app.id}/resources/testResourceAuthorOnly/${resource.id}`,
    );
    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8
      Etag: "joT8Sq8VwtzqGgcxV0GEiTpXBrAI5IZKJ3elL6SbZ8M"

      {
        "$created": "1970-01-01T00:00:00.000Z",
        "$updated": "1970-01-01T00:00:00.000Z",
        "foo": "bar",
        "id": 1,
      }
    `);
  });

  it('should not allow organization members to get resources using client credentials', async () => {
    await orgMember.update({
      role: PredefinedOrganizationRole.Member,
    });

    const { Resource } = await getAppDB(app.id);
    const resource = await Resource.create({
      type: 'testResourceAuthorOnly',
      data: { foo: 'bar' },
    });
    await authorizeClientCredentials('resources:read');
    const response = await request.get(
      `/api/apps/${app.id}/resources/testResourceAuthorOnly/${resource.id}`,
    );
    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 403 Forbidden
      Content-Type: application/json; charset=utf-8

      {
        "error": "Forbidden",
        "message": "User does not have sufficient app permissions.",
        "statusCode": 403,
      }
    `);
  });
});
