import { readFile } from 'node:fs/promises';

import { PredefinedAppRole } from '@appsemble/lang-sdk';
import * as nodeUtils from '@appsemble/node-utils';
import { createFormData, getAppAssetLocation, getS3FileBuffer } from '@appsemble/node-utils';

import { deleteAppAssetsWithLogging } from './patchAppResource.js';
import { PredefinedOrganizationRole, type Resource as ResourceType } from '@appsemble/types';
import { uuid4Pattern } from '@appsemble/utils';
import { request, setTestApp } from 'axios-test-instance';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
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

let organization: Organization;
let user: User;
let app: App;
let originalSendNotification: typeof webpush.sendNotification;
let orgMember: OrganizationMember;

describe('patchAppResource', () => {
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

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(() => {
    webpush.sendNotification = originalSendNotification;
    vi.useRealTimers();
  });

  it('should be able to patch an existing resource', async () => {
    const { Resource } = await getAppDB(app.id);
    const resource = await Resource.create({
      type: 'testResource',
      data: { foo: 'I am Foo.', bar: 'I am Bar.' },
    });

    vi.useRealTimers();
    vi.useFakeTimers();
    vi.setSystemTime(0);
    vi.advanceTimersByTime(20e3);

    authorizeStudio();
    const response = await request.patch(
      `/api/apps/${app.id}/resources/testResource/${resource.id}`,
      { foo: 'I am not Foo.' },
    );

    expect(response).toMatchInlineSnapshot(
      `
        HTTP/1.1 200 OK
        Content-Type: application/json; charset=utf-8
        Etag: "8c7rluf8gfrQccir5zr_kIU5zqPZC612rMiG5YM-ge8"

        {
          "$created": "1970-01-01T00:00:00.000Z",
          "$updated": "1970-01-01T00:00:20.000Z",
          "bar": "I am Bar.",
          "foo": "I am not Foo.",
          "id": 1,
        }
      `,
    );

    const responseB = await request.get(
      `/api/apps/${app.id}/resources/testResource/${resource.id}`,
    );

    expect(responseB).toMatchInlineSnapshot(
      `
        HTTP/1.1 200 OK
        Content-Type: application/json; charset=utf-8
        Etag: "8c7rluf8gfrQccir5zr_kIU5zqPZC612rMiG5YM-ge8"

        {
          "$created": "1970-01-01T00:00:00.000Z",
          "$updated": "1970-01-01T00:00:20.000Z",
          "bar": "I am Bar.",
          "foo": "I am not Foo.",
          "id": 1,
        }
      `,
    );
    expect(response.headers.etag).toBeDefined();
    expect(responseB.headers.etag).toBe(response.headers.etag);
  });

  it('should reject stale patches with If-Match', async () => {
    const { Resource } = await getAppDB(app.id);
    const resource = await Resource.create({
      type: 'testResource',
      data: { foo: 'I am Foo.', bar: 'I am Bar.' },
    });

    authorizeStudio();

    const initial = await request.get(`/api/apps/${app.id}/resources/testResource/${resource.id}`);
    const staleEtag = initial.headers.etag;

    await request.patch(`/api/apps/${app.id}/resources/testResource/${resource.id}`, {
      foo: 'I am not Foo.',
    });

    const staleResponse = await request.patch(
      `/api/apps/${app.id}/resources/testResource/${resource.id}`,
      { foo: 'I am stale.' },
      { headers: { 'If-Match': staleEtag } },
    );

    expect(staleResponse).toMatchInlineSnapshot(`
      HTTP/1.1 412 Precondition Failed
      Content-Type: application/json; charset=utf-8

      {
        "data": {
          "code": "RESOURCE_PRECONDITION_FAILED",
          "resourceId": 1,
          "resourceType": "testResource",
        },
        "error": "Precondition Failed",
        "message": "This resource has changed since it was loaded. Fetch the latest version and try again.",
        "statusCode": 412,
      }
    `);

    const latest = await request.get(`/api/apps/${app.id}/resources/testResource/${resource.id}`);

    expect(latest.data.foo).toBe('I am not Foo.');
    expect(latest.data.bar).toBe('I am Bar.');
  });

  it('should not store the id echoed in the request body in the resource data', async () => {
    const { Resource } = await getAppDB(app.id);
    const resource = await Resource.create({
      type: 'testResource',
      data: { foo: 'I am Foo.' },
    });

    authorizeStudio();
    const response = await request.patch(
      `/api/apps/${app.id}/resources/testResource/${resource.id}`,
      { id: resource.id, foo: 'I am not Foo.' },
    );
    expect(response.status).toBe(200);

    await resource.reload();
    expect(resource.data).toStrictEqual({ foo: 'I am not Foo.' });
  });

  it('should reject a patch referencing a non-existent resource', async () => {
    const { Resource } = await getAppDB(app.id);
    const testResource = await Resource.create({
      type: 'testResource',
      data: { foo: 'I am Foo.' },
    });
    const resource = await Resource.create({
      type: 'testResourceB',
      data: { bar: 'test', testResourceId: testResource.id },
    });

    authorizeStudio();
    const response = await request.patch(
      `/api/apps/${app.id}/resources/testResourceB/${resource.id}`,
      { testResourceId: 1337 },
    );

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 400 Bad Request
      Content-Type: application/json; charset=utf-8

      {
        "data": {
          "errors": [
            {
              "instance": 1337,
              "message": "does not reference an existing resource of type testResource",
              "path": [
                "testResourceId",
              ],
              "property": "instance.testResourceId",
              "stack": "instance.testResourceId does not reference an existing resource of type testResource",
            },
          ],
        },
        "error": "Bad Request",
        "message": "Resource validation failed",
        "statusCode": 400,
      }
    `);
  });

  it('should allow a patch which does not touch the reference property', async () => {
    const { Resource } = await getAppDB(app.id);
    const resource = await Resource.create({
      type: 'testResourceB',
      data: { bar: 'test', testResourceId: 1337 },
    });

    authorizeStudio();
    const response = await request.patch(
      `/api/apps/${app.id}/resources/testResourceB/${resource.id}`,
      { bar: 'I am Bar.' },
    );

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8
      Etag: "ILVSw2Vgk6ruVlBL55e_FgQSnNkJvTeC177sF_xffyo"

      {
        "$created": "1970-01-01T00:00:00.000Z",
        "$updated": "1970-01-01T00:00:00.000Z",
        "bar": "I am Bar.",
        "id": 1,
        "testResourceId": 1337,
      }
    `);
  });

  it('should authorize a multi-group patch against only the single group acted on', async () => {
    const { AppMember, Group, GroupMember, Resource } = await getAppDB(app.id);
    const group1 = await Group.create({ name: 'Group 1' });
    const group2 = await Group.create({ name: 'Group 2' });
    const member = await AppMember.create({
      email: user.primaryEmail,
      timezone: 'Europe/Amsterdam',
      userId: user.id,
      name: user.name,
      role: PredefinedAppRole.Member,
    });
    // Patch permission in group 1 only; a plain member without it in group 2.
    await GroupMember.create({
      GroupId: group1.id,
      AppMemberId: member.id,
      role: PredefinedAppRole.ResourcesManager,
    });
    await GroupMember.create({
      GroupId: group2.id,
      AppMemberId: member.id,
      role: PredefinedAppRole.Member,
    });

    const resource = await Resource.create({
      type: 'testResourceGroup',
      data: { foo: 'before' },
      GroupId: group1.id,
    });

    authorizeAppMember(app, member);
    // Selecting both groups collapses to group 1 (the group being acted on); the
    // permission check must not also require the patch permission in group 2.
    const response = await request.patch(
      `/api/apps/${app.id}/resources/testResourceGroup/${resource.id}?selectedGroupId=${group1.id}&selectedGroupId=${group2.id}`,
      { foo: 'after' },
    );

    expect(response.status).toBe(200);
    expect((response.data as ResourceType).foo).toBe('after');
  });

  it('should be able to patch an existing resource from another group', async () => {
    const { AppMember, Group, GroupMember, Resource } = await getAppDB(app.id);
    const group = await Group.create({ name: 'Test Group' });
    const userB = await User.create({ timezone: 'Europe/Amsterdam' });

    const memberA = await AppMember.create({
      email: user.primaryEmail,
      timezone: 'Europe/Amsterdam',
      userId: user.id,
      name: user.name,
      role: PredefinedAppRole.ResourcesManager,
    });
    const memberB = await AppMember.create({
      email: 'userB@example.com',
      timezone: 'Europe/Amsterdam',
      userId: userB.id,
      name: userB.name,
      role: PredefinedAppRole.Member,
    });

    await GroupMember.create({
      GroupId: group.id,
      AppMemberId: memberA.id,
      role: 'Member',
    });
    await GroupMember.create({
      GroupId: group.id,
      AppMemberId: memberB.id,
      role: 'Member',
    });

    const resource = await Resource.create({
      type: 'testResourceGroup',
      data: { foo: 'I am Foo.' },
      AuthorId: memberB.id,
    });

    authorizeAppMember(app, memberA);
    const response = await request.patch(
      `/api/apps/${app.id}/resources/testResourceGroup/${resource.id}`,
      { foo: 'I am not Foo.' },
    );

    expect(response).toMatchInlineSnapshot(
      {
        data: {
          $author: { id: expect.any(String) },
          $editor: { id: expect.any(String) },
        },
      },
      `
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8
      Etag: "4Ai6FEU2j354YfQK3VXL6LgBCL6BrVgWszroFUJInHI"

      {
        "$author": {
          "id": Any<String>,
          "name": null,
        },
        "$created": "1970-01-01T00:00:00.000Z",
        "$editor": {
          "id": Any<String>,
          "name": "Test User",
        },
        "$updated": "1970-01-01T00:00:00.000Z",
        "foo": "I am not Foo.",
        "id": 1,
      }
    `,
    );
  });

  it('should not be able to patch an existing resource from another group if not part of the group', async () => {
    const { AppMember, Group, GroupMember, Resource } = await getAppDB(app.id);
    const group = await Group.create({ name: 'Test Group' });
    const userB = await User.create({ timezone: 'Europe/Amsterdam' });

    const memberB = await AppMember.create({
      email: 'userB@example.com',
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
      role: PredefinedAppRole.Member,
      timezone: 'Europe/Amsterdam',
    });

    const resource = await Resource.create({
      type: 'testResourceGroup',
      data: { foo: 'I am Foo.' },
      AuthorId: memberB.id,
    });

    authorizeAppMember(app, member);
    const response = await request.patch(
      `/api/apps/${app.id}/resources/testResourceGroup/${resource.id}?groupId=${group.id}`,
      { foo: 'I am not Foo.' },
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

  it('should not be possible to patch an existing resource through another resource', async () => {
    const { Resource } = await getAppDB(app.id);
    const resource = await Resource.create({
      type: 'testResource',
      data: { foo: 'I am Foo.' },
    });

    authorizeStudio();
    const response = await request.patch(
      `/api/apps/${app.id}/resources/testResourceB/${resource.id}`,
      { foo: 'I am not Foo.' },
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

  it('should not be possible to patch an existing resource through another app', async () => {
    const { Resource } = await getAppDB(app.id);
    const resource = await Resource.create({
      type: 'testResource',
      data: { foo: 'I am Foo.' },
    });

    const appB = await exampleApp(organization.id, 'app-b');

    authorizeStudio();
    const response = await request.patch(
      `/api/apps/${appB.id}/resources/testResource/${resource.id}`,
      { foo: 'I am not Foo.' },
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

  it('should not be possible to patch a non-existent resource', async () => {
    authorizeStudio();
    const response = await request.patch(`/api/apps/${app.id}/resources/testResource/0`, {
      foo: 'I am not Foo.',
    });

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

  it('should return 404 if the app does not exist', async () => {
    authorizeStudio();
    const response = await request.patch('/api/apps/404/resources/testResource/1', { foo: 'bar' });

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

  it('should validate resources', async () => {
    const { Resource } = await getAppDB(app.id);
    const resource = await Resource.create({
      type: 'testResource',
      data: { foo: 'I am Foo.' },
    });

    authorizeStudio();
    const response = await request.patch(
      `/api/apps/${app.id}/resources/testResource/${resource.id}`,
      { bar: 123 },
    );

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 400 Bad Request
      Content-Type: application/json; charset=utf-8

      {
        "data": {
          "errors": [
            {
              "argument": [
                "string",
              ],
              "instance": 123,
              "message": "is not of a type(s) string",
              "name": "type",
              "path": [
                "bar",
              ],
              "property": "instance.bar",
              "schema": {
                "type": "string",
              },
              "stack": "instance.bar is not of a type(s) string",
            },
          ],
        },
        "error": "Bad Request",
        "message": "Resource validation failed",
        "statusCode": 400,
      }
    `);
  });

  it('should set clonable if specified in the request', async () => {
    const { Resource } = await getAppDB(app.id);
    const resource = await Resource.create({
      type: 'testResource',
      data: { foo: 'I am Foo.' },
    });

    authorizeStudio();
    const response = await request.patch(
      `/api/apps/${app.id}/resources/testResource/${resource.id}`,
      { foo: 'I am not Foo.', $clonable: true },
    );

    await resource.reload();

    expect(response).toMatchInlineSnapshot(
      `
        HTTP/1.1 200 OK
        Content-Type: application/json; charset=utf-8
        Etag: "4Ai6FEU2j354YfQK3VXL6LgBCL6BrVgWszroFUJInHI"

        {
          "$created": "1970-01-01T00:00:00.000Z",
          "$updated": "1970-01-01T00:00:00.000Z",
          "foo": "I am not Foo.",
          "id": 1,
        }
      `,
    );
    expect(resource.clonable).toBe(true);
  });

  it('should set $expires', async () => {
    authorizeStudio();
    const {
      data: { id },
    } = await request.post<ResourceType>(`/api/apps/${app.id}/resources/testExpirableResource`, {
      foo: 'test',
      $expires: '1970-01-01T00:05:00.000Z',
    });

    const responseA = await request.patch(
      `/api/apps/${app.id}/resources/testExpirableResource/${id}`,
      {
        foo: 'updated',
        $expires: '1970-01-01T00:07:00.000Z',
      },
    );
    const responseB = await request.get(
      `/api/apps/${app.id}/resources/testExpirableResource/${id}`,
    );

    expect(responseA).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8
      Etag: "YihDBQUs5xAaFvnHu3hMKUaOO_Uz4in5DPHf25pDFmg"

      {
        "$created": "1970-01-01T00:00:00.000Z",
        "$expires": "1970-01-01T00:07:00.000Z",
        "$updated": "1970-01-01T00:00:00.000Z",
        "foo": "updated",
        "id": 1,
      }
    `);

    expect(responseB).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8
      Etag: "YihDBQUs5xAaFvnHu3hMKUaOO_Uz4in5DPHf25pDFmg"

      {
        "$created": "1970-01-01T00:00:00.000Z",
        "$expires": "1970-01-01T00:07:00.000Z",
        "$updated": "1970-01-01T00:00:00.000Z",
        "foo": "updated",
        "id": 1,
      }
    `);
  });

  it('should count $expires from the date property only if the patch writes it', async () => {
    await app.update({
      definition: {
        ...app.definition,
        resources: {
          ...app.definition.resources,
          booking: {
            expires: { after: '30d', from: 'day' },
            schema: {
              type: 'object',
              required: ['day'],
              properties: { day: { type: 'string', format: 'date' }, note: { type: 'string' } },
            },
          },
        },
      },
    });

    authorizeStudio();
    const {
      data: { id },
    } = await request.post<ResourceType>(`/api/apps/${app.id}/resources/booking`, {
      day: '1970-03-10',
    });

    const kept = await request.patch<ResourceType>(`/api/apps/${app.id}/resources/booking/${id}`, {
      note: 'Bring the key',
    });
    const moved = await request.patch<ResourceType>(`/api/apps/${app.id}/resources/booking/${id}`, {
      day: '1970-03-20',
    });

    expect(kept.data.$expires).toBe('1970-04-09T00:00:00.000Z');
    expect(moved.data.$expires).toBe('1970-04-19T00:00:00.000Z');
  });

  it('should count $expires from the date property a patch sets and drop it when cleared', async () => {
    await app.update({
      definition: {
        ...app.definition,
        resources: {
          ...app.definition.resources,
          loan: {
            expires: { after: '31d', from: 'returned' },
            schema: {
              type: 'object',
              required: ['item'],
              properties: {
                item: { type: 'string' },
                returned: { type: 'string', format: 'date' },
              },
            },
          },
        },
      },
    });

    authorizeStudio();
    const {
      data: { id },
    } = await request.post<ResourceType>(`/api/apps/${app.id}/resources/loan`, { item: 'Drill' });

    const returned = await request.patch<ResourceType>(`/api/apps/${app.id}/resources/loan/${id}`, {
      returned: '1970-03-10',
    });
    const cleared = await request.patch<ResourceType>(`/api/apps/${app.id}/resources/loan/${id}`, {
      returned: null,
    });

    expect(returned.data.$expires).toBe('1970-04-10T00:00:00.000Z');
    expect(cleared.status).toBe(200);
    expect(cleared.data.returned).toBeUndefined();
    expect(cleared.data.$expires).toBeUndefined();
  });

  it('should not set $expires if the date has already passed', async () => {
    // 10 minutes
    vi.useRealTimers();
    vi.useFakeTimers();
    vi.advanceTimersByTime(600e3);
    authorizeStudio();

    const {
      data: { id },
    } = await request.post<ResourceType>(`/api/apps/${app.id}/resources/testExpirableResource`, {
      foo: 'test',
    });

    const response = await request.patch(
      `/api/apps/${app.id}/resources/testExpirableResource/${id}`,
      {
        foo: 'updated',
        $expires: '1970-01-01T00:07:00.000Z',
      },
    );
    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 400 Bad Request
      Content-Type: application/json; charset=utf-8

      {
        "data": {
          "errors": [
            {
              "instance": "1970-01-01T00:07:00.000Z",
              "message": "has already passed",
              "path": [
                "$expires",
              ],
              "property": "instance.$expires",
              "stack": "instance.$expires has already passed",
            },
          ],
        },
        "error": "Bad Request",
        "message": "Resource validation failed",
        "statusCode": 400,
      }
    `);
  });

  it('should accept assets as form data', async () => {
    vi.useRealTimers();
    const { Asset, Resource } = await getAppDB(app.id);
    const resource = await Resource.create({ type: 'testAssets', data: {} });
    authorizeStudio();
    const response = await request.patch<ResourceType>(
      `/api/apps/${app.id}/resources/testAssets/${resource.id}`,
      createFormData({
        resource: { file: '0' },
        assets: Buffer.from('Test resource a'),
      }),
    );

    const { $created, $updated, ...rest } = response.data;
    response.data = rest as ResourceType;
    expect(response.headers.etag).toMatch(/^".+"$/);
    response.headers.etag = '<etag>';

    expect(response).toMatchInlineSnapshot(
      { data: { file: expect.stringMatching(/^[0-f]{8}(?:-[0-f]{4}){3}-[0-f]{12}$/) } },
      `
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8
      Etag: <etag>

      {
        "file": StringMatching /\\^\\[0-f\\]\\{8\\}\\(\\?:-\\[0-f\\]\\{4\\}\\)\\{3\\}-\\[0-f\\]\\{12\\}\\$/,
        "id": 1,
      }
    `,
    );
    const assets = await Asset.findAll({ where: { ResourceId: response.data.id }, raw: true });
    expect(assets).toStrictEqual([
      expect.objectContaining({
        ResourceId: 1,
        AppMemberId: null,
        GroupId: null,
        clonable: false,
        deleted: null,
        ephemeral: false,
        seed: false,
        filename: null,
        id: response.data.file,
        mime: 'application/octet-stream',
        name: null,
      }),
    ]);
    const assetsData = await Promise.all(
      assets.map((asset) => {
        const { bucket, key } = getAppAssetLocation({ id: app.id }, asset.id);
        return getS3FileBuffer(bucket, key);
      }),
    );
    expect(Buffer.from('Test resource a').equals(assetsData[0])).toBe(true);
  });

  it('should create reachable ephemeral assets in demo apps', async () => {
    vi.useRealTimers();
    await app.update({ demoMode: true });

    const image = await readFile(new URL('../../../../__fixtures__/10x50.png', import.meta.url));
    const { Asset, Resource } = await getAppDB(app.id);
    const resource = await Resource.create({
      type: 'testAssets',
      data: {},
      seed: false,
      ephemeral: true,
    });
    authorizeStudio();

    const response = await request.patch<ResourceType>(
      `/api/apps/${app.id}/resources/testAssets/${resource.id}`,
      createFormData({
        resource: { file: '0', $clonable: true },
        assets: image,
      }),
    );

    expect(response.status).toBe(200);
    const assetId = String(response.data.file);
    const asset = await Asset.findByPk(assetId);
    expect(asset?.toJSON()).toStrictEqual(
      expect.objectContaining({
        ResourceId: resource.id,
        clonable: true,
        ephemeral: true,
        mime: 'image/png',
        seed: false,
      }),
    );

    const assetResponse = await request.get(`/api/apps/${app.id}/assets/${assetId}`, {
      responseType: 'arraybuffer',
    });

    expect(assetResponse).toMatchObject({
      status: 200,
      headers: expect.objectContaining({
        'content-type': expect.stringMatching(/^image\/(jpeg|webp)$/),
      }),
    });
  });

  it('should disallow unused assets', async () => {
    const { Resource } = await getAppDB(app.id);
    const resource = await Resource.create({ type: 'testAssets', data: {} });
    authorizeStudio();
    const response = await request.patch(
      `/api/apps/${app.id}/resources/testAssets/${resource.id}`,
      createFormData({
        resource: { string: '0' },
        assets: Buffer.from('Test resource a'),
      }),
    );

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 400 Bad Request
      Content-Type: application/json; charset=utf-8

      {
        "data": {
          "errors": [
            {
              "argument": "format",
              "instance": 0,
              "message": "is not referenced from the resource",
              "name": "binary",
              "path": [
                "assets",
                0,
              ],
              "property": "instance.assets[0]",
              "stack": "instance.assets[0] is not referenced from the resource",
            },
          ],
        },
        "error": "Bad Request",
        "message": "Resource validation failed",
        "statusCode": 400,
      }
    `);
  });

  it('should block unknown asset references', async () => {
    const { Resource } = await getAppDB(app.id);
    const resource = await Resource.create({ type: 'testAssets', data: {} });
    authorizeStudio();
    const response = await request.patch(
      `/api/apps/${app.id}/resources/testAssets/${resource.id}`,
      createFormData({
        resource: { file: '1' },
      }),
    );

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 400 Bad Request
      Content-Type: application/json; charset=utf-8

      {
        "data": {
          "errors": [
            {
              "argument": "binary",
              "instance": "1",
              "message": "does not conform to the "binary" format",
              "name": "format",
              "path": [
                "file",
              ],
              "property": "instance.file",
              "schema": {
                "format": "binary",
                "type": "string",
              },
              "stack": "instance.file does not conform to the "binary" format",
            },
          ],
        },
        "error": "Bad Request",
        "message": "Resource validation failed",
        "statusCode": 400,
      }
    `);
  });

  it('should allow referencing existing assets', async () => {
    const { Asset, Resource } = await getAppDB(app.id);
    const resource = await Resource.create({ type: 'testAssets', data: {} });
    const asset = await Asset.create({
      ResourceId: resource.id,
      data: Buffer.alloc(0),
    });
    authorizeStudio();
    const response = await request.patch<ResourceType>(
      `/api/apps/${app.id}/resources/testAssets/${resource.id}`,
      createFormData({ resource: { file: asset.id } }),
    );

    expect(response.headers.etag).toMatch(/^".+"$/);
    response.headers.etag = '<etag>';

    expect(response).toMatchInlineSnapshot(
      { data: { file: expect.any(String) } },
      `
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8
      Etag: <etag>

      {
        "$created": "1970-01-01T00:00:00.000Z",
        "$updated": "1970-01-01T00:00:00.000Z",
        "file": Any<String>,
        "id": 1,
      }
    `,
    );
    expect(response.data.file).toBe(asset.id);
  });

  it('should delete dereferenced assets', async () => {
    vi.useRealTimers();
    const { Asset, Resource } = await getAppDB(app.id);
    const resource = await Resource.create({
      type: 'testAssets',
      data: { file: 'test-asset' },
    });
    const asset = await Asset.create({
      name: 'test-asset',
      ResourceId: resource.id,
      data: Buffer.alloc(0),
    });
    authorizeStudio();
    const response = await request.patch(
      `/api/apps/${app.id}/resources/testAssets/${resource.id}`,
      createFormData({ resource: { file: '0' }, assets: Buffer.alloc(1) }),
    );

    expect(response.status).toBe(200);
    expect(response.data).toStrictEqual(
      expect.objectContaining({
        file: expect.stringMatching(/^[0-f]{8}(?:-[0-f]{4}){3}-[0-f]{12}$/),
        id: 1,
      }),
    );
    await expect(() => asset.reload()).rejects.toThrow(
      'Instance could not be reloaded because it does not exist anymore (find call returned null)',
    );
  });

  it('should keep the asset of a file the patch leaves out', async () => {
    vi.useRealTimers();
    const { Asset, Resource } = await getAppDB(app.id);
    const resource = await Resource.create({ type: 'testAssets', data: {} });
    const asset = await Asset.create({ ResourceId: resource.id, data: Buffer.alloc(0) });
    await resource.update({ data: { file: asset.id } });
    authorizeStudio();
    const response = await request.patch(
      `/api/apps/${app.id}/resources/testAssets/${resource.id}`,
      { string: 'updated' },
    );

    expect(response).toMatchObject({ status: 200, data: { file: asset.id, string: 'updated' } });
    expect(await Asset.findByPk(asset.id)).not.toBeNull();
  });

  it('should keep the thumbnail of a file the patch leaves out', async () => {
    vi.useRealTimers();
    const { Asset, Resource } = await getAppDB(app.id);
    const resource = await Resource.create({ type: 'testAssets', data: {} });
    const asset = await Asset.create({ ResourceId: resource.id, data: Buffer.alloc(0) });
    const thumbnail = await Asset.create({
      id: `${asset.id}-thumbnail`,
      ResourceId: resource.id,
      data: Buffer.alloc(0),
    });
    await resource.update({ data: { file: asset.id } });
    authorizeStudio();
    const response = await request.patch(
      `/api/apps/${app.id}/resources/testAssets/${resource.id}`,
      { string: 'updated' },
    );

    expect(response.status).toBe(200);
    expect(await Asset.findByPk(thumbnail.id)).not.toBeNull();
  });

  it('should reject null for a required property', async () => {
    const { Resource } = await getAppDB(app.id);
    const resource = await Resource.create({ type: 'testResource', data: { foo: 'I am Foo.' } });
    authorizeStudio();
    const response = await request.patch(
      `/api/apps/${app.id}/resources/testResource/${resource.id}`,
      { foo: null },
    );

    expect(response.status).toBe(400);
    await resource.reload();
    expect(resource.data).toStrictEqual({ foo: 'I am Foo.' });
  });

  it('should accept null for an empty file property that does not allow null', async () => {
    const { Resource } = await getAppDB(app.id);
    const resource = await Resource.create({ type: 'testAssets', data: {} });
    authorizeStudio();
    const response = await request.patch(
      `/api/apps/${app.id}/resources/testAssets/${resource.id}`,
      { file: null, string: 'updated' },
    );

    expect(response.status).toBe(200);
    expect(response.data).toMatchObject({ string: 'updated' });
    expect(response.data).not.toHaveProperty('file');
  });

  it('should remove a file set to null from a property that does not allow null', async () => {
    vi.useRealTimers();
    const { Asset, Resource } = await getAppDB(app.id);
    const resource = await Resource.create({ type: 'testAssets', data: {} });
    const asset = await Asset.create({ ResourceId: resource.id, data: Buffer.alloc(0) });
    const thumbnail = await Asset.create({
      id: `${asset.id}-thumbnail`,
      ResourceId: resource.id,
      data: Buffer.alloc(0),
    });
    await resource.update({ data: { file: asset.id } });
    authorizeStudio();
    const response = await request.patch(
      `/api/apps/${app.id}/resources/testAssets/${resource.id}`,
      { file: null },
    );

    expect(response.status).toBe(200);
    expect(response.data).not.toHaveProperty('file');
    expect(await Asset.findByPk(asset.id)).toBeNull();
    expect(await Asset.findByPk(thumbnail.id)).toBeNull();
  });

  it.each([
    ['an unnamed', undefined],
    ['a named', 'test-asset'],
  ])('should clear %s asset set to null and delete it', async (description, name) => {
    vi.useRealTimers();
    const { Asset, Resource } = await getAppDB(app.id);
    const resource = await Resource.create({ type: 'testAssets', data: {} });
    const asset = await Asset.create({ name, ResourceId: resource.id, data: Buffer.alloc(0) });
    await resource.update({ data: { nullableFile: asset.id } });
    authorizeStudio();
    const response = await request.patch(
      `/api/apps/${app.id}/resources/testAssets/${resource.id}`,
      { nullableFile: null },
    );

    expect(response).toMatchObject({ status: 200, data: { nullableFile: null } });
    expect(await Asset.findByPk(asset.id)).toBeNull();
  });

  it('should log and ignore s3 deletion failures during cleanup', async () => {
    const error = new Error('s3 failed');
    vi.spyOn(nodeUtils, 'deleteAppAssetObjects').mockRejectedValue(error);
    const loggerSpy = vi
      .spyOn(nodeUtils.logger, 'error')
      .mockImplementation(() => nodeUtils.logger);

    await deleteAppAssetsWithLogging({ id: app.id }, ['asset-id']);

    expect(loggerSpy).toHaveBeenCalledWith(error);
  });

  it('should delete uploaded s3 files if patching the resource fails after upload', async () => {
    vi.useRealTimers();
    const { Resource, sequelize } = await getAppDB(app.id);
    const resource = await Resource.create({
      type: 'testAssets',
      data: { file: 'old-asset' },
    });

    // Asset upload happens inside the transaction, so failing the transaction
    // outright would leave nothing to clean up. Run the callback first so
    // uploadAssets executes, then make the transaction reject afterwards.
    const realTransaction = sequelize.transaction.bind(sequelize);
    const transactionSpy = vi
      .spyOn(sequelize, 'transaction')
      .mockImplementationOnce((...args: unknown[]) => {
        const cb = args.find((arg) => typeof arg === 'function') as
          ((t: unknown) => Promise<unknown>) | undefined;
        return realTransaction(async (t: any) => {
          // Deliberately run the callback so uploadAssets executes, then reject.
          // eslint-disable-next-line n/callback-return
          await cb?.(t);
          throw new Error('transaction failed');
        }) as any;
      });
    const deleteSpy = vi.spyOn(nodeUtils, 'deleteAppAssetObjects').mockResolvedValue();

    authorizeStudio();
    const response = await request.patch(
      `/api/apps/${app.id}/resources/testAssets/${resource.id}`,
      createFormData({ resource: { file: '0' }, assets: Buffer.alloc(1) }),
    );

    expect(response.status).toBe(500);
    expect(transactionSpy).toHaveBeenCalledWith(expect.any(Function));
    expect(deleteSpy).toHaveBeenCalledWith(
      expect.objectContaining({ id: app.id }),
      expect.arrayContaining([expect.stringMatching(uuid4Pattern)]),
    );
  });

  it('should allow organization app editors to patch resources using Studio', async () => {
    const { Resource } = await getAppDB(app.id);
    const resource = await Resource.create({
      type: 'testResourceAuthorOnly',
      data: { foo: 'bar' },
    });
    authorizeStudio();
    const response = await request.patch(
      `/api/apps/${app.id}/resources/testResourceAuthorOnly/${resource.id}`,
      { foo: 'baz' },
    );
    expect(response).toMatchInlineSnapshot(
      `
        HTTP/1.1 200 OK
        Content-Type: application/json; charset=utf-8
        Etag: "QaMMe-eJ1t9wv0eR-zU26oAqsNJiZ8WtGr-p9GGRx4w"

        {
          "$created": "1970-01-01T00:00:00.000Z",
          "$updated": "1970-01-01T00:00:00.000Z",
          "foo": "baz",
          "id": 1,
        }
      `,
    );
  });

  it('should not allow organization members to patch resources using Studio', async () => {
    await orgMember.update({
      role: PredefinedOrganizationRole.Member,
    });

    const { Resource } = await getAppDB(app.id);
    const resource = await Resource.create({
      type: 'testResourceAuthorOnly',
      data: { foo: 'bar' },
    });
    authorizeStudio();
    const response = await request.patch(
      `/api/apps/${app.id}/resources/testResourceAuthorOnly/${resource.id}`,
      { foo: 'baz' },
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

  it('should allow organization app editors to patch resources using client credentials', async () => {
    const { Resource } = await getAppDB(app.id);
    const resource = await Resource.create({
      type: 'testResourceAuthorOnly',
      data: { foo: 'bar' },
    });
    await authorizeClientCredentials('resources:write');
    const response = await request.patch(
      `/api/apps/${app.id}/resources/testResourceAuthorOnly/${resource.id}`,
      { foo: 'baz' },
    );
    expect(response).toMatchInlineSnapshot(
      `
        HTTP/1.1 200 OK
        Content-Type: application/json; charset=utf-8
        Etag: "QaMMe-eJ1t9wv0eR-zU26oAqsNJiZ8WtGr-p9GGRx4w"

        {
          "$created": "1970-01-01T00:00:00.000Z",
          "$updated": "1970-01-01T00:00:00.000Z",
          "foo": "baz",
          "id": 1,
        }
      `,
    );
  });

  it('should not allow organization members to patch resources using client credentials', async () => {
    await orgMember.update({
      role: PredefinedOrganizationRole.Member,
    });

    const { Resource } = await getAppDB(app.id);
    const resource = await Resource.create({
      type: 'testResourceAuthorOnly',
      data: { foo: 'bar' },
    });
    await authorizeClientCredentials('resources:write');
    const response = await request.patch(
      `/api/apps/${app.id}/resources/testResourceAuthorOnly/${resource.id}`,
      { foo: 'baz' },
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

  it('should set the updater', async () => {
    const { AppMember, Resource } = await getAppDB(app.id);
    const resource = await Resource.create({
      type: 'testResource',
      data: { foo: 'I am Foo.' },
    });

    const member = await AppMember.create({
      email: user.primaryEmail,
      timezone: 'Europe/Amsterdam',
      userId: user.id,
      name: user.name,
      role: PredefinedAppRole.ResourcesManager,
    });

    authorizeAppMember(app, member);
    const response = await request.patch(
      `/api/apps/${app.id}/resources/testResource/${resource.id}`,
      { foo: 'I am Foo too!' },
    );
    expect(response).toMatchInlineSnapshot(
      { data: { $editor: { id: expect.any(String) } } },
      `
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8
      Etag: "QOnb4J6PIsY-b3oAuDhFDcegXzYDhsXKtj5og7TiYAU"

      {
        "$created": "1970-01-01T00:00:00.000Z",
        "$editor": {
          "id": Any<String>,
          "name": "Test User",
        },
        "$updated": "1970-01-01T00:00:00.000Z",
        "foo": "I am Foo too!",
        "id": 1,
      }
    `,
    );

    await resource.reload();
    expect(resource.EditorId).toBe(member.id);
  });

  it('should keep an old resource version including data if history is true', async () => {
    const { Resource, ResourceVersion } = await getAppDB(app.id);
    const resource = await Resource.create({
      type: 'testHistoryTrue',
      data: { string: 'rev1' },
    });
    authorizeStudio();
    const response = await request.patch(
      `/api/apps/${app.id}/resources/testHistoryTrue/${resource.id}`,
      { string: 'rev2' },
    );
    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8
      Etag: "Pt2An-HVRWQRpfD9o75ULWQ2qloo8gS1oSHJYRXm2-U"

      {
        "$created": "1970-01-01T00:00:00.000Z",
        "$updated": "1970-01-01T00:00:00.000Z",
        "id": 1,
        "string": "rev2",
      }
    `);
    await resource.reload();
    expect(resource.data).toStrictEqual({
      string: 'rev2',
    });
    const [resourceVersion] = await ResourceVersion.findAll({ raw: true });
    expect(resourceVersion).toStrictEqual({
      ResourceId: resource.id,
      ResourceType: 'testHistoryTrue',
      AppMemberId: null,
      created: new Date(),
      data: { string: 'rev1' },
      id: expect.stringMatching(uuid4Pattern),
    });
  });

  it('should keep an old resource version including data if history.data is true', async () => {
    const { Resource, ResourceVersion } = await getAppDB(app.id);
    const resource = await Resource.create({
      type: 'testHistoryDataTrue',
      data: { string: 'rev1' },
    });
    authorizeStudio();
    const response = await request.patch(
      `/api/apps/${app.id}/resources/testHistoryDataTrue/${resource.id}`,
      { string: 'rev2' },
    );
    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8
      Etag: "Pt2An-HVRWQRpfD9o75ULWQ2qloo8gS1oSHJYRXm2-U"

      {
        "$created": "1970-01-01T00:00:00.000Z",
        "$updated": "1970-01-01T00:00:00.000Z",
        "id": 1,
        "string": "rev2",
      }
    `);
    await resource.reload();
    expect(resource.data).toStrictEqual({
      string: 'rev2',
    });
    const [resourceVersion] = await ResourceVersion.findAll({ raw: true });
    expect(resourceVersion).toStrictEqual({
      ResourceId: resource.id,
      ResourceType: 'testHistoryDataTrue',
      AppMemberId: null,
      created: new Date(),
      data: { string: 'rev1' },
      id: expect.stringMatching(uuid4Pattern),
    });
  });

  it('should keep an old resource version excluding data if history.data is false', async () => {
    const { Resource, ResourceVersion } = await getAppDB(app.id);
    const resource = await Resource.create({
      type: 'testHistoryDataFalse',
      data: { string: 'rev1' },
    });
    authorizeStudio();
    const response = await request.patch(
      `/api/apps/${app.id}/resources/testHistoryDataFalse/${resource.id}`,
      { string: 'rev2' },
    );
    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8
      Etag: "Pt2An-HVRWQRpfD9o75ULWQ2qloo8gS1oSHJYRXm2-U"

      {
        "$created": "1970-01-01T00:00:00.000Z",
        "$updated": "1970-01-01T00:00:00.000Z",
        "id": 1,
        "string": "rev2",
      }
    `);
    await resource.reload();
    expect(resource.data).toStrictEqual({
      string: 'rev2',
    });
    const [resourceVersion] = await ResourceVersion.findAll({ raw: true });
    expect(resourceVersion).toStrictEqual({
      ResourceId: resource.id,
      ResourceType: 'testHistoryDataFalse',
      AppMemberId: null,
      created: new Date(),
      data: null,
      id: expect.stringMatching(uuid4Pattern),
    });
  });
});
