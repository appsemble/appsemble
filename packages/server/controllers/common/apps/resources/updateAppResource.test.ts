import { PredefinedAppRole } from '@appsemble/lang-sdk';
import { createFormData, getAppAssetLocation, getS3FileBuffer } from '@appsemble/node-utils';
import { PredefinedOrganizationRole, type Resource as ResourceType } from '@appsemble/types';
import { uuid4Pattern } from '@appsemble/utils';
import { request, setTestApp } from 'axios-test-instance';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { sendNotification } from 'web-push';

import {
  type App,
  getAppDB,
  Organization,
  OrganizationMember,
  User,
} from '../../../../models/index.js';
import { setArgv } from '../../../../utils/argv.js';
import { createServer } from '../../../../utils/createServer.js';
import { syncResourceUniqueIndexes } from '../../../../utils/resourceUniqueIndexes.js';
import {
  authorizeAppMember,
  authorizeClientCredentials,
  authorizeStudio,
  createTestUser,
} from '../../../../utils/test/authorization.js';
import { exampleApp } from '../../../../utils/test/exampleApp.js';
import { refuseS3Deletions } from '../../../../utils/test/s3.js';

vi.mock(import('web-push'), async (importOriginal) => ({
  ...(await importOriginal()),
  sendNotification: vi.fn(),
}));

let organization: Organization;
let user: User;
let app: App;
let orgMember: OrganizationMember;

describe('updateAppResource', () => {
  beforeAll(async () => {
    vi.useFakeTimers();
    setArgv({ host: 'http://localhost', secret: 'test' });
    const server = await createServer();
    await setTestApp(server);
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
    vi.useRealTimers();
  });

  it('should be able to update an existing resource', async () => {
    const { Resource } = await getAppDB(app.id);
    const resource = await Resource.create({
      type: 'testResource',
      data: { foo: 'I am Foo.' },
    });

    vi.useRealTimers();
    vi.useFakeTimers();
    vi.setSystemTime(0);
    vi.advanceTimersByTime(20e3);

    authorizeStudio();
    const response = await request.put(
      `/api/apps/${app.id}/resources/testResource/${resource.id}`,
      { foo: 'I am not Foo.' },
    );

    expect(response).toMatchInlineSnapshot(
      `
        HTTP/1.1 200 OK
        Content-Type: application/json; charset=utf-8
        Etag: "mCptHCjfiFuR4OwnRAcEbjV38GlcAGdnrUbPLnhRM18"

        {
          "$created": "1970-01-01T00:00:00.000Z",
          "$updated": "1970-01-01T00:00:20.000Z",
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
        Etag: "mCptHCjfiFuR4OwnRAcEbjV38GlcAGdnrUbPLnhRM18"

        {
          "$created": "1970-01-01T00:00:00.000Z",
          "$updated": "1970-01-01T00:00:20.000Z",
          "foo": "I am not Foo.",
          "id": 1,
        }
      `,
    );
    expect(response.headers.etag).toBeDefined();
    expect(responseB.headers.etag).toBe(response.headers.etag);
  });

  it('should reject stale updates with If-Match', async () => {
    const { Resource } = await getAppDB(app.id);
    const resource = await Resource.create({
      type: 'testResource',
      data: { foo: 'I am Foo.' },
    });

    authorizeStudio();

    const initial = await request.get(`/api/apps/${app.id}/resources/testResource/${resource.id}`);
    const staleEtag = initial.headers.etag;

    await request.put(`/api/apps/${app.id}/resources/testResource/${resource.id}`, {
      foo: 'I am not Foo.',
    });

    const staleResponse = await request.put(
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
  });

  it('should accept a matching If-Match across consecutive PUTs on a template app', async () => {
    await app.update({ template: true });
    const { Resource } = await getAppDB(app.id);
    const resource = await Resource.create({
      type: 'testResource',
      data: { foo: 'I am Foo.' },
    });

    authorizeStudio();

    const first = await request.put(`/api/apps/${app.id}/resources/testResource/${resource.id}`, {
      foo: 'I am edited once.',
    });
    expect(first.status).toBe(200);
    const firstEtag = first.headers.etag;
    expect(firstEtag).toStrictEqual(expect.any(String));

    const second = await request.put(
      `/api/apps/${app.id}/resources/testResource/${resource.id}`,
      { foo: 'I am edited twice.', $clonable: true },
      { headers: { 'If-Match': firstEtag } },
    );

    expect(second.status).toBe(200);
    expect(second.headers.etag).toStrictEqual(expect.any(String));
    expect(second.data.foo).toBe('I am edited twice.');
    expect(second.data.$clonable).toBe(true);
  });

  it('should accept the ETag of a fetched resource on a template app', async () => {
    await app.update({ template: true });
    const { Resource } = await getAppDB(app.id);
    await Resource.create({ type: 'testResource', data: { foo: 'I am Foo.' } });
    const url = `/api/apps/${app.id}/resources/testResource/1`;
    authorizeStudio();
    const { headers } = await request.get(url);

    const response = await request.put(
      url,
      { foo: 'I am edited.' },
      { headers: { 'If-Match': headers.etag } },
    );

    expect(response).toMatchObject({ status: 200, data: { foo: 'I am edited.' } });
  });

  it('should ignore $etag in the request body and not persist it', async () => {
    const { Resource } = await getAppDB(app.id);
    const resource = await Resource.create({
      type: 'testResource',
      data: { foo: 'I am Foo.' },
    });

    authorizeStudio();

    const response = await request.put(
      `/api/apps/${app.id}/resources/testResource/${resource.id}`,
      { foo: 'I am not Foo.', $etag: '"forged"' },
    );

    expect(response.status).toBe(200);
    expect(response.data.$etag).toBeUndefined();

    const fetched = await request.get(`/api/apps/${app.id}/resources/testResource/${resource.id}`);
    expect(fetched.data).not.toHaveProperty('$etag');
    expect(fetched.data.foo).toBe('I am not Foo.');
  });

  it('should not store the id echoed in the request body in the resource data', async () => {
    const { Resource } = await getAppDB(app.id);
    authorizeStudio();
    const responseA = await request.post(`/api/apps/${app.id}/resources/testResource`, {
      foo: 'I am Foo.',
    });
    expect(responseA.status).toBe(201);

    const responseB = await request.put(
      `/api/apps/${app.id}/resources/testResource/${responseA.data.id}`,
      responseA.data,
    );
    expect(responseB.status).toBe(200);

    const resource = (await Resource.findByPk(responseA.data.id))!;
    expect(resource.data).toStrictEqual({ foo: 'I am Foo.' });
  });

  it('should reject an update referencing a non-existent resource', async () => {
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
    const response = await request.put(
      `/api/apps/${app.id}/resources/testResourceB/${resource.id}`,
      { bar: 'test', testResourceId: 1337 },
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

  it('should update a resource referencing an existing resource', async () => {
    const { Resource } = await getAppDB(app.id);
    const testResource = await Resource.create({
      type: 'testResource',
      data: { foo: 'I am Foo.' },
    });
    const otherTestResource = await Resource.create({
      type: 'testResource',
      data: { foo: 'I am the other Foo.' },
    });
    const resource = await Resource.create({
      type: 'testResourceB',
      data: { bar: 'test', testResourceId: testResource.id },
    });

    authorizeStudio();
    const response = await request.put(
      `/api/apps/${app.id}/resources/testResourceB/${resource.id}`,
      { bar: 'test', testResourceId: otherTestResource.id },
    );

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8
      Etag: "MkIoKgCpXmnu2h8snVTtAa0oX_D50YFYxvZs7tI14u8"

      {
        "$created": "1970-01-01T00:00:00.000Z",
        "$updated": "1970-01-01T00:00:00.000Z",
        "bar": "test",
        "id": 3,
        "testResourceId": 2,
      }
    `);
  });

  it('should not be able to update an existing resource from another group if not part of the group', async () => {
    const { AppMember, Group, GroupMember, Resource } = await getAppDB(app.id);
    const group = await Group.create({ name: 'Test Group', AppId: app.id });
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
    const response = await request.put(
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

  it('should only notify the author when the notification hook targets $author', async () => {
    await app.update({
      definition: {
        ...app.definition,
        resources: {
          ...app.definition.resources,
          testResource: {
            ...app.definition.resources!.testResource,
            update: { hooks: { notification: { to: ['$author'] } } },
          },
        },
      },
    });
    const { AppMember, AppSubscription, Resource } = await getAppDB(app.id);
    const author = await AppMember.create({
      email: 'author@example.com',
      role: PredefinedAppRole.Member,
      timezone: 'Europe/Amsterdam',
    });
    const other = await AppMember.create({
      email: 'other@example.com',
      role: PredefinedAppRole.Member,
      timezone: 'Europe/Amsterdam',
    });
    await AppSubscription.create({
      endpoint: 'https://192.0.2.1/author',
      p256dh: 'p256dh',
      auth: 'auth',
      AppMemberId: author.id,
    });
    await AppSubscription.create({
      endpoint: 'https://192.0.2.1/other',
      p256dh: 'p256dh',
      auth: 'auth',
      AppMemberId: other.id,
    });
    const resource = await Resource.create({
      type: 'testResource',
      data: { foo: 'I am Foo.' },
      AuthorId: author.id,
    });

    authorizeStudio();
    await request.put(`/api/apps/${app.id}/resources/testResource/${resource.id}`, {
      foo: 'I am not Foo.',
    });

    await vi.waitFor(() =>
      expect(sendNotification).toHaveBeenCalledWith(
        expect.objectContaining({ endpoint: 'https://192.0.2.1/author' }),
        expect.any(String),
        expect.any(Object),
      ),
    );
    expect(vi.mocked(sendNotification).mock.calls.map(([{ endpoint }]) => endpoint)).toStrictEqual([
      'https://192.0.2.1/author',
    ]);
  });

  it('should not be possible to update an existing resource through another resource', async () => {
    const { Resource } = await getAppDB(app.id);
    const resource = await Resource.create({
      type: 'testResource',
      data: { foo: 'I am Foo.' },
    });

    authorizeStudio();
    const response = await request.put(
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

  it('should not be possible to update an existing resource through another app', async () => {
    const { Resource } = await getAppDB(app.id);
    const resource = await Resource.create({
      type: 'testResource',
      data: { foo: 'I am Foo.' },
    });

    const appB = await exampleApp(organization.id, 'app-b');

    authorizeStudio();
    const response = await request.put(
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

  it('should not be possible to update a non-existent resource', async () => {
    authorizeStudio();
    const response = await request.put(`/api/apps/${app.id}/resources/testResource/0`, {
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
    const response = await request.put('/api/apps/404/resources/testResource/1', { foo: 'bar' });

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
    const response = await request.put(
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
              "argument": "foo",
              "instance": {
                "bar": 123,
              },
              "message": "requires property "foo"",
              "name": "required",
              "path": [],
              "property": "instance",
              "schema": {
                "properties": {
                  "$clonable": {
                    "type": "boolean",
                  },
                  "$expires": {
                    "anyOf": [
                      {
                        "format": "date-time",
                        "type": "string",
                      },
                      {
                        "pattern": "^(\\d+(y|yr|years))?\\s*(\\d+months)?\\s*(\\d+(w|wk|weeks))?\\s*(\\d+(d|days))?\\s*(\\d+(h|hr|hours))?\\s*(\\d+(m|min|minutes))?\\s*(\\d+(s|sec|seconds))?$",
                        "type": "string",
                      },
                    ],
                  },
                  "$thumbnails": {
                    "items": {
                      "format": "binary",
                      "type": "string",
                    },
                    "type": "array",
                  },
                  "array": {
                    "type": "array",
                  },
                  "bar": {
                    "type": "string",
                  },
                  "baz": {
                    "type": "string",
                  },
                  "boolean": {
                    "type": "boolean",
                  },
                  "date": {
                    "format": "date",
                    "type": "string",
                  },
                  "enum": {
                    "enum": [
                      "A",
                      "B",
                    ],
                  },
                  "foo": {
                    "type": "string",
                  },
                  "fooz": {
                    "type": "string",
                  },
                  "id": {
                    "anyOf": [
                      {
                        "type": "integer",
                      },
                      {
                        "pattern": "^\\d+$|^[\\dA-Fa-f]{8}(?:-[\\dA-Fa-f]{4}){3}-[\\dA-Fa-f]{12}$",
                        "type": "string",
                      },
                    ],
                  },
                  "integer": {
                    "type": "integer",
                  },
                  "number": {
                    "type": "number",
                  },
                  "object": {
                    "type": "object",
                  },
                },
                "required": [
                  "foo",
                ],
                "type": "object",
              },
              "stack": "instance requires property "foo"",
            },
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

  it('should reject updates that violate unique constraints', async () => {
    const definition = {
      ...app.definition,
      resources: {
        ...app.definition.resources,
        testResource: {
          ...app.definition.resources!.testResource,
          unique: ['foo'],
        },
      },
    };
    await app.update({ definition });

    const { Resource, sequelize } = await getAppDB(app.id);
    await syncResourceUniqueIndexes(sequelize, undefined, definition.resources);
    const [firstResource, secondResource] = await Promise.all([
      Resource.create({ type: 'testResource', data: { foo: 'first' } }),
      Resource.create({ type: 'testResource', data: { foo: 'second' } }),
    ]);

    authorizeStudio();
    const response = await request.put(
      `/api/apps/${app.id}/resources/testResource/${secondResource.id}`,
      { foo: firstResource.data.foo },
    );

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 409 Conflict
      Content-Type: application/json; charset=utf-8

      {
        "data": {
          "code": "RESOURCE_UNIQUE_CONSTRAINT_VIOLATION",
          "fields": [
            "foo",
          ],
          "resourceType": "testResource",
        },
        "error": "Conflict",
        "message": "A resource of type “testResource” with the same values for fields “foo” already exists.",
        "statusCode": 409,
      }
    `);
  });

  it('should reject updates with assets that violate unique constraints even if the store refuses to delete the assets', async () => {
    vi.useRealTimers();
    const definition = {
      ...app.definition,
      resources: {
        ...app.definition.resources,
        testAssets: { ...app.definition.resources!.testAssets, unique: ['string'] },
      },
    };
    await app.update({ definition });
    const { Resource, sequelize } = await getAppDB(app.id);
    await syncResourceUniqueIndexes(sequelize, undefined, definition.resources);
    const [firstResource, secondResource] = await Promise.all([
      Resource.create({ type: 'testAssets', data: { string: 'first' } }),
      Resource.create({ type: 'testAssets', data: { string: 'second' } }),
    ]);
    refuseS3Deletions();

    authorizeStudio();
    const response = await request.put(
      `/api/apps/${app.id}/resources/testAssets/${secondResource.id}`,
      createFormData({
        resource: { file: '0', string: firstResource.data.string },
        assets: Buffer.from('Test resource a'),
      }),
    );

    expect(response.status).toBe(409);
  });

  it('should set clonable if specified in the request', async () => {
    const { Resource } = await getAppDB(app.id);
    const resource = await Resource.create({
      type: 'testResource',
      data: { foo: 'I am Foo.' },
    });

    authorizeStudio();
    const response = await request.put(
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

  it('should return clonable if app is a template app', async () => {
    app.update({ template: true });
    const { Resource } = await getAppDB(app.id);
    const resource = await Resource.create({
      type: 'testResource',
      data: { foo: 'I am Foo.' },
    });

    authorizeStudio();
    const response1 = await request.put(
      `/api/apps/${app.id}/resources/testResource/${resource.id}`,
      { foo: 'I am not Foo.' },
    );

    expect(response1).toMatchInlineSnapshot(
      `
        HTTP/1.1 200 OK
        Content-Type: application/json; charset=utf-8
        Etag: "4Ai6FEU2j354YfQK3VXL6LgBCL6BrVgWszroFUJInHI"

        {
          "$clonable": false,
          "$created": "1970-01-01T00:00:00.000Z",
          "$updated": "1970-01-01T00:00:00.000Z",
          "foo": "I am not Foo.",
          "id": 1,
        }
      `,
    );

    const response2 = await request.put(
      `/api/apps/${app.id}/resources/testResource/${resource.id}`,
      { foo: 'I am not Foo.', $clonable: true },
    );

    expect(response2).toMatchInlineSnapshot(
      `
        HTTP/1.1 200 OK
        Content-Type: application/json; charset=utf-8
        Etag: "4Ai6FEU2j354YfQK3VXL6LgBCL6BrVgWszroFUJInHI"

        {
          "$clonable": true,
          "$created": "1970-01-01T00:00:00.000Z",
          "$updated": "1970-01-01T00:00:00.000Z",
          "foo": "I am not Foo.",
          "id": 1,
        }
      `,
    );
  });

  it('should set $expires', async () => {
    authorizeStudio();
    const {
      data: { id },
    } = await request.post<ResourceType>(`/api/apps/${app.id}/resources/testExpirableResource`, {
      foo: 'test',
      $expires: '1970-01-01T00:05:00.000Z',
    });

    const responseA = await request.put(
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

  it('should set $expires from period', async () => {
    authorizeStudio();
    const {
      data: { id },
    } = await request.post<ResourceType>(`/api/apps/${app.id}/resources/testExpirableResource`, {
      foo: 'test',
      $expires: '1d',
    });

    const responseA = await request.put(
      `/api/apps/${app.id}/resources/testExpirableResource/${id}`,
      {
        foo: 'updated',
        $expires: '2d',
      },
    );
    const responseB = await request.get(
      `/api/apps/${app.id}/resources/testExpirableResource/${id}`,
    );

    expect(responseA).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8
      Etag: "Fm-xnELXjxZWsMGwOMX33GnZkneK1ZFaAo9nrdeIrvQ"

      {
        "$created": "1970-01-01T00:00:00.000Z",
        "$expires": "1970-01-03T00:00:00.000Z",
        "$updated": "1970-01-01T00:00:00.000Z",
        "foo": "updated",
        "id": 1,
      }
    `);

    expect(responseB).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8
      Etag: "Fm-xnELXjxZWsMGwOMX33GnZkneK1ZFaAo9nrdeIrvQ"

      {
        "$created": "1970-01-01T00:00:00.000Z",
        "$expires": "1970-01-03T00:00:00.000Z",
        "$updated": "1970-01-01T00:00:00.000Z",
        "foo": "updated",
        "id": 1,
      }
    `);
  });

  it('should count $expires from the date property it writes', async () => {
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

    const response = await request.put<ResourceType>(
      `/api/apps/${app.id}/resources/booking/${id}`,
      { day: '1970-03-20' },
    );

    expect(response.data.$expires).toBe('1970-04-19T00:00:00.000Z');
  });

  it('should count $expires from the date property, not from the $expires it was read with', async () => {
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
      data: { $created, $updated, id, ...read },
    } = await request.post<ResourceType>(`/api/apps/${app.id}/resources/loan`, {
      item: 'Drill',
      returned: '1970-03-10',
    });

    const moved = await request.put<ResourceType>(`/api/apps/${app.id}/resources/loan/${id}`, {
      ...read,
      returned: '1970-03-20',
    });
    const reopened = await request.put<ResourceType>(`/api/apps/${app.id}/resources/loan/${id}`, {
      ...read,
      returned: undefined,
    });

    expect(moved.data.$expires).toBe('1970-04-20T00:00:00.000Z');
    expect(reopened.data.$expires).toBeUndefined();
  });

  it('should drop $expires when the date property is left out', async () => {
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
    } = await request.post<ResourceType>(`/api/apps/${app.id}/resources/loan`, {
      item: 'Drill',
      returned: '1970-03-10',
    });

    const response = await request.put<ResourceType>(`/api/apps/${app.id}/resources/loan/${id}`, {
      item: 'Drill',
    });

    expect(response.status).toBe(200);
    expect(response.data.$expires).toBeUndefined();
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

    const response = await request.put(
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
    const response = await request.put<ResourceType>(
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
        ResourceType: 'testAssets',
        GroupId: null,
        AppMemberId: null,
        clonable: false,
        deleted: null,
        ephemeral: false,
        filename: null,
        id: response.data.file,
        mime: 'application/octet-stream',
        name: null,
        seed: false,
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

  it('should let a patch in the group of the resource keep a file it uploads', async () => {
    vi.useRealTimers();
    const { Group, Resource } = await getAppDB(app.id);
    const group = await Group.create({ name: 'Test Group' });
    const resource = await Resource.create({ type: 'testAssets', data: {}, GroupId: group.id });
    authorizeStudio();
    const updateResponse = await request.put<ResourceType>(
      `/api/apps/${app.id}/resources/testAssets/${resource.id}?selectedGroupId=${group.id}`,
      createFormData({ resource: { file: '0' }, assets: Buffer.from('Test resource a') }),
    );
    const patchResponse = await request.patch<ResourceType>(
      `/api/apps/${app.id}/resources/testAssets/${resource.id}?selectedGroupId=${group.id}`,
      createFormData({ resource: { file: updateResponse.data.file } }),
    );

    expect(updateResponse.status).toBe(200);
    expect(patchResponse).toMatchObject({
      status: 200,
      data: { file: updateResponse.data.file },
    });
  });

  it('should disallow unused assets', async () => {
    const { Resource } = await getAppDB(app.id);
    const resource = await Resource.create({ type: 'testAssets', data: {} });
    authorizeStudio();
    const response = await request.put(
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
    const response = await request.put(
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
      ResourceType: 'testAssets',
      data: Buffer.alloc(0),
    });
    authorizeStudio();
    const response = await request.put<ResourceType>(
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
    const { Asset, Resource } = await getAppDB(app.id);
    const resource = await Resource.create({
      type: 'testAssets',
      data: { file: 'test-asset' },
    });
    const asset = await Asset.create({
      id: 'test-asset',
      ResourceId: resource.id,
      ResourceType: 'testAssets',
    });
    vi.useRealTimers();
    authorizeStudio();
    const response = await request.put(
      `/api/apps/${app.id}/resources/testAssets/${resource.id}`,
      createFormData({ resource: { file: '0' }, assets: Buffer.alloc(0) }),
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

  it('should allow organization app editors to update resources using Studio', async () => {
    const { Resource } = await getAppDB(app.id);
    const resource = await Resource.create({
      type: 'testResourceAuthorOnly',
      data: { foo: 'bar' },
    });
    authorizeStudio();
    const response = await request.put(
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

  it('should not allow organization members to update resources using Studio', async () => {
    await orgMember.update({
      role: PredefinedOrganizationRole.Member,
    });

    const { Resource } = await getAppDB(app.id);
    const resource = await Resource.create({
      type: 'testResourceAuthorOnly',
      data: { foo: 'bar' },
    });
    authorizeStudio();
    const response = await request.put(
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

  it('should allow organization app editors to update resources using client credentials', async () => {
    const { Resource } = await getAppDB(app.id);
    const resource = await Resource.create({
      type: 'testResourceAuthorOnly',
      data: { foo: 'bar' },
    });
    await authorizeClientCredentials('resources:write');
    const response = await request.put(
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

  it('should not allow organization members to update resources using client credentials', async () => {
    await orgMember.update({
      role: PredefinedOrganizationRole.Member,
    });

    const { Resource } = await getAppDB(app.id);
    const resource = await Resource.create({
      type: 'testResourceAuthorOnly',
      data: { foo: 'bar' },
    });
    await authorizeClientCredentials('resources:write');
    const response = await request.put(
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
    const response = await request.put(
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
    const response = await request.put(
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
    const response = await request.put(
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
    const response = await request.put(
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
