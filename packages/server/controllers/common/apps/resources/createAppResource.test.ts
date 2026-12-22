import { createHash } from 'node:crypto';

import { PredefinedAppRole } from '@appsemble/lang-sdk';
import { createFormData, getAppAssetLocation, getS3FileBuffer } from '@appsemble/node-utils';
import { PredefinedOrganizationRole, type Resource as ResourceType } from '@appsemble/types';
import { request, setTestApp } from 'axios-test-instance';
import FormData from 'form-data';
import stripIndent from 'strip-indent';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { sendNotification } from 'web-push';

import {
  App,
  getAppDB,
  Organization,
  OrganizationMember,
  type User,
} from '../../../../models/index.js';
import { syncAppDefinitionIndexes } from '../../../../utils/appDefinitionIndexes.js';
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
let orgMember: OrganizationMember;
let user: User;
let app: App;

function createMp4Header(): Buffer {
  return Buffer.from([
    0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x02, 0x00,
    0x69, 0x73, 0x6f, 0x6d, 0x6d, 0x70, 0x34, 0x31,
  ]);
}

describe('createAppResource', () => {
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

  it('should be able to create a new resource', async () => {
    const resource = { foo: 'bar' };
    authorizeStudio();
    const response = await request.post(`/api/apps/${app.id}/resources/testResource`, resource);

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 201 Created
      Content-Type: application/json; charset=utf-8
      Etag: "joT8Sq8VwtzqGgcxV0GEiTpXBrAI5IZKJ3elL6SbZ8M"

      {
        "$created": "1970-01-01T00:00:00.000Z",
        "$updated": "1970-01-01T00:00:00.000Z",
        "foo": "bar",
        "id": 1,
      }
    `);
    expect(response.headers.etag).toBeDefined();
  });

  it('should refuse a body larger than 10 MB', async () => {
    authorizeStudio();
    const response = await request.post(`/api/apps/${app.id}/resources/testResource`, {
      foo: 'a'.repeat(10 * 2 ** 20),
    });

    expect(response.status).toBe(413);
  });

  it('should apply schema property defaults for properties missing from the request', async () => {
    const definition = {
      ...app.definition,
      resources: {
        ...app.definition.resources,
        testResource: {
          ...app.definition.resources!.testResource,
          schema: {
            ...app.definition.resources!.testResource.schema,
            properties: {
              ...app.definition.resources!.testResource.schema.properties,
              pinned: { type: 'boolean', default: false },
            },
          },
        },
      },
    };
    await app.update({ definition });

    authorizeStudio();
    const response = await request.post<ResourceType>(
      `/api/apps/${app.id}/resources/testResource`,
      {
        foo: 'bar',
      },
    );

    expect(response.status).toBe(201);
    expect(response.data).toStrictEqual(expect.objectContaining({ foo: 'bar', pinned: false }));

    const getResponse = await request.get<ResourceType>(
      `/api/apps/${app.id}/resources/testResource/${response.data.id}`,
    );

    expect(getResponse.status).toBe(200);
    expect(getResponse.data).toStrictEqual(expect.objectContaining({ foo: 'bar', pinned: false }));

    const explicitResponse = await request.post<ResourceType>(
      `/api/apps/${app.id}/resources/testResource`,
      { foo: 'bar', pinned: true },
    );

    expect(explicitResponse.status).toBe(201);
    expect(explicitResponse.data).toStrictEqual(expect.objectContaining({ pinned: true }));
  });

  it('should not store the id sent in the request body in the resource data', async () => {
    const { Resource } = await getAppDB(app.id);
    authorizeStudio();
    const response = await request.post(`/api/apps/${app.id}/resources/testResource`, {
      id: 999,
      foo: 'I am Foo.',
    });
    expect(response.status).toBe(201);

    const resource = (await Resource.findByPk(response.data.id))!;
    expect(resource.data).toStrictEqual({ foo: 'I am Foo.' });
  });

  it('should validate resources', async () => {
    const resource = {};
    authorizeStudio();
    const response = await request.post(`/api/apps/${app.id}/resources/testResource`, resource);

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 400 Bad Request
      Content-Type: application/json; charset=utf-8

      {
        "data": {
          "errors": [
            {
              "argument": "foo",
              "instance": {},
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
          ],
        },
        "error": "Bad Request",
        "message": "Resource validation failed",
        "statusCode": 400,
      }
    `);
  });

  it('should reject a resource referencing a non-existent resource', async () => {
    authorizeStudio();
    const response = await request.post(`/api/apps/${app.id}/resources/testResourceB`, {
      bar: 'test',
      testResourceId: 1337,
    });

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

  it('should create a resource referencing an existing resource', async () => {
    const { Resource } = await getAppDB(app.id);
    const testResource = await Resource.create({
      type: 'testResource',
      data: { foo: 'I am Foo.' },
    });

    authorizeStudio();
    const response = await request.post(`/api/apps/${app.id}/resources/testResourceB`, {
      bar: 'test',
      testResourceId: testResource.id,
    });

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 201 Created
      Content-Type: application/json; charset=utf-8
      Etag: "ju3nRRge1s5fWZMieCqSBgnVUk-PIQbXGtWXlgZRFVk"

      {
        "$created": "1970-01-01T00:00:00.000Z",
        "$updated": "1970-01-01T00:00:00.000Z",
        "bar": "test",
        "id": 2,
        "testResourceId": 1,
      }
    `);
  });

  it('should reject an array of resources containing a broken reference', async () => {
    const { Resource } = await getAppDB(app.id);
    const testResource = await Resource.create({
      type: 'testResource',
      data: { foo: 'I am Foo.' },
    });

    authorizeStudio();
    const response = await request.post(`/api/apps/${app.id}/resources/testResourceB`, [
      { bar: 'test', testResourceId: testResource.id },
      { bar: 'test', testResourceId: 1337 },
    ]);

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
                1,
                "testResourceId",
              ],
              "property": "instance[1].testResourceId",
              "stack": "instance[1].testResourceId does not reference an existing resource of type testResource",
            },
          ],
        },
        "error": "Bad Request",
        "message": "Resource validation failed",
        "statusCode": 400,
      }
    `);
  });

  it('should not treat an empty string reference as a broken reference', async () => {
    const definition = {
      ...app.definition,
      resources: {
        ...app.definition.resources,
        testResourceB: {
          ...app.definition.resources!.testResourceB,
          schema: {
            type: 'object',
            required: ['bar'],
            properties: { bar: { type: 'string' }, testResourceId: { type: 'string' } },
          },
        },
      },
    };
    await app.update({ definition });

    authorizeStudio();
    const response = await request.post(`/api/apps/${app.id}/resources/testResourceB`, {
      bar: 'test',
      testResourceId: '',
    });

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 201 Created
      Content-Type: application/json; charset=utf-8
      Etag: "zeuDh2ObGiE67ChG4dTnKbpNk3sXTSfschV84osOcfQ"

      {
        "$created": "1970-01-01T00:00:00.000Z",
        "$updated": "1970-01-01T00:00:00.000Z",
        "bar": "test",
        "id": 1,
        "testResourceId": "",
      }
    `);
  });

  it('should reject duplicate resources for unique constraints', async () => {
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
    const { sequelize } = await getAppDB(app.id);
    await syncResourceUniqueIndexes(sequelize, undefined, definition.resources);

    authorizeStudio();
    const firstResponse = await request.post(`/api/apps/${app.id}/resources/testResource`, {
      foo: 'duplicate',
    });
    const secondResponse = await request.post(`/api/apps/${app.id}/resources/testResource`, {
      foo: 'duplicate',
    });

    expect(firstResponse.status).toBe(201);
    expect(secondResponse).toMatchInlineSnapshot(`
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

  it('should reject a duplicate resource with assets even if the store refuses to delete them', async () => {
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
    await Resource.create({ type: 'testAssets', data: { string: 'duplicate' } });
    refuseS3Deletions();

    authorizeStudio();
    const response = await request.post(
      `/api/apps/${app.id}/resources/testAssets`,
      createFormData({
        resource: { file: '0', string: 'duplicate' },
        assets: Buffer.from('Test resource a'),
      }),
    );

    expect(response.status).toBe(409);
  });

  it('should check if an app has a specific resource definition', async () => {
    authorizeStudio();
    const response = await request.get(`/api/apps/${app.id}/resources/thisDoesNotExist`);
    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 404 Not Found
      Content-Type: application/json; charset=utf-8

      {
        "error": "Not Found",
        "message": "App does not have resources called thisDoesNotExist",
        "statusCode": 404,
      }
    `);
  });

  it('should check if an app has any resource definitions', async () => {
    const appA = await App.create({
      definition: { name: 'Test App', defaultPage: 'Test Page' },
      path: 'test-app-A',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
    });
    authorizeStudio();
    const response = await request.get(`/api/apps/${appA.id}/resources/thisDoesNotExist`);

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 404 Not Found
      Content-Type: application/json; charset=utf-8

      {
        "error": "Not Found",
        "message": "App does not have resources called thisDoesNotExist",
        "statusCode": 404,
      }
    `);
  });

  it('should calculate resource expiration', async () => {
    authorizeStudio();
    const response = await request.post(`/api/apps/${app.id}/resources/testExpirableResource`, {
      foo: 'test',
    });

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 201 Created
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
  });

  it('should set resource expiration', async () => {
    authorizeStudio();
    const response = await request.post(`/api/apps/${app.id}/resources/testExpirableResource`, {
      foo: 'test',
      $expires: '1970-01-01T00:05:00.000Z',
    });

    expect(response.headers.etag).toMatch(/^".+"$/);
    response.headers.etag = '<etag>';

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 201 Created
      Content-Type: application/json; charset=utf-8
      Etag: <etag>

      {
        "$created": "1970-01-01T00:00:00.000Z",
        "$expires": "1970-01-01T00:05:00.000Z",
        "$updated": "1970-01-01T00:00:00.000Z",
        "foo": "test",
        "id": 1,
      }
    `);
  });

  it('should count resource expiration from a date property', async () => {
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
              properties: { day: { type: 'string', format: 'date' } },
            },
          },
          appointment: {
            expires: { after: '1h', from: 'start' },
            schema: {
              type: 'object',
              required: ['start'],
              properties: { start: { type: 'string', format: 'date-time' } },
            },
          },
        },
      },
    });

    authorizeStudio();
    const booking = await request.post<ResourceType>(`/api/apps/${app.id}/resources/booking`, {
      day: '1970-03-10',
    });
    const appointment = await request.post<ResourceType>(
      `/api/apps/${app.id}/resources/appointment`,
      { start: '1970-03-10T10:30:00+02:00' },
    );
    const explicit = await request.post<ResourceType>(`/api/apps/${app.id}/resources/booking`, {
      day: '1970-03-10',
      $expires: '2099-01-01T00:00:00.000Z',
    });

    expect(booking.data.$expires).toBe('1970-04-09T00:00:00.000Z');
    expect(appointment.data.$expires).toBe('1970-03-10T09:30:00.000Z');
    expect(explicit.data.$expires).toBe('1970-04-09T00:00:00.000Z');
  });

  it.each([[{ toString: 5 }], ['1970-00-10']])(
    'should reject %j as the date to count resource expiration from',
    async (day) => {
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
                properties: { day: { type: 'string', format: 'date' } },
              },
            },
          },
        },
      });

      authorizeStudio();
      const response = await request.post(`/api/apps/${app.id}/resources/booking`, { day });

      expect(response.status).toBe(400);
    },
  );

  it('should only expire the resources that have the date to count expiration from', async () => {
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
    const response = await request.post<ResourceType[]>(`/api/apps/${app.id}/resources/loan`, [
      { item: 'Drill' },
      { item: 'Saw', returned: '1970-03-10' },
    ]);

    expect(response.status).toBe(201);
    expect(response.data.map(({ $expires }) => $expires)).toStrictEqual([
      undefined,
      '1970-04-10T00:00:00.000Z',
    ]);
  });

  it('should not set resource expiration if given date has already passed', async () => {
    // 10 minutes
    vi.useRealTimers();
    vi.useFakeTimers();
    vi.advanceTimersByTime(600e3);

    authorizeStudio();
    const response = await request.post(`/api/apps/${app.id}/resources/testExpirableResource`, {
      foo: 'test',
      $expires: '1970-01-01T00:05:00.000Z',
    });

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 400 Bad Request
      Content-Type: application/json; charset=utf-8

      {
        "data": {
          "errors": [
            {
              "instance": "1970-01-01T00:05:00.000Z",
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
    authorizeStudio();
    const assetContent = Buffer.from('Test resource a');
    const response = await request.post<ResourceType>(
      `/api/apps/${app.id}/resources/testAssets`,
      createFormData({
        resource: { file: '0' },
        assets: assetContent,
      }),
    );

    expect(response.status).toBe(201);
    expect(response.data).toStrictEqual(
      expect.objectContaining({
        file: expect.stringMatching(/^[0-f]{8}(?:-[0-f]{4}){3}-[0-f]{12}$/),
      }),
    );
    const { Asset } = await getAppDB(app.id);
    const assets = await Asset.findAll({ where: { ResourceId: response.data.id }, raw: true });
    expect(assets).toStrictEqual([
      expect.objectContaining({
        ResourceId: 1,
        ResourceType: 'testAssets',
        clonable: false,
        AppMemberId: null,
        GroupId: null,
        deleted: null,
        ephemeral: false,
        filename: null,
        id: response.data.file,
        mime: 'application/octet-stream',
        name: null,
        seed: false,
        sha256: createHash('sha256').update(assetContent).digest('hex'),
      }),
    ]);
    const { bucket, key } = getAppAssetLocation({ id: app.id }, assets[0].id);
    expect(await getS3FileBuffer(bucket, key)).toStrictEqual(assetContent);
  });

  it('should accept valid video uploads by content', async () => {
    vi.useRealTimers();
    authorizeStudio();
    const videoContent = createMp4Header();
    const form = new FormData();
    form.append('resource', JSON.stringify({ file: '0' }));
    form.append('assets', videoContent, {
      contentType: 'video/mp4',
      filename: 'clip.mp4',
    });

    const response = await request.post<ResourceType>(
      `/api/apps/${app.id}/resources/testAssets`,
      form,
    );

    expect(response.status).toBe(201);
    expect(response.data).toStrictEqual(
      expect.objectContaining({
        file: expect.stringMatching(/^[0-f]{8}(?:-[0-f]{4}){3}-[0-f]{12}$/),
      }),
    );

    const assetId = response.data.file as string;
    const { Asset } = await getAppDB(app.id);
    const asset = await Asset.findByPk(assetId);

    expect(asset).toMatchObject({
      filename: 'clip.mp4',
      mime: 'video/mp4',
    });
    const { bucket, key } = getAppAssetLocation({ id: app.id }, assetId);
    expect(await getS3FileBuffer(bucket, key)).toStrictEqual(videoContent);
  });

  it('should reject invalid video uploads by content', async () => {
    authorizeStudio();
    const form = new FormData();
    form.append('resource', JSON.stringify({ file: '0' }));
    form.append('assets', Buffer.from('not a video'), {
      contentType: 'video/mp4',
      filename: 'broken.mp4',
    });

    const response = await request.post(`/api/apps/${app.id}/resources/testAssets`, form);

    expect(response).toMatchObject({
      status: 400,
      data: {
        error: 'Bad Request',
        message: 'Resource validation failed',
        statusCode: 400,
        data: {
          errors: [
            expect.objectContaining({
              message: 'Video uploads must contain a supported video container',
              path: ['assets', 0],
            }),
          ],
        },
      },
    });
  });

  it('should disallow unused files', async () => {
    authorizeStudio();
    const response = await request.post(
      `/api/apps/${app.id}/resources/testAssets`,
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

  it('should disallow duplicate file references', async () => {
    authorizeStudio();
    const response = await request.post(
      `/api/apps/${app.id}/resources/testAssets`,
      createFormData({
        resource: { file: '0', file2: '0' },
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
              "argument": "binary",
              "instance": "0",
              "message": "does not conform to the "binary" format",
              "name": "format",
              "path": [
                "file2",
              ],
              "property": "instance.file2",
              "schema": {
                "format": "binary",
                "type": "string",
              },
              "stack": "instance.file2 does not conform to the "binary" format",
            },
          ],
        },
        "error": "Bad Request",
        "message": "Resource validation failed",
        "statusCode": 400,
      }
    `);
  });

  it('should accept an array of resources', async () => {
    authorizeStudio();
    const response = await request.post<ResourceType>(
      `/api/apps/${app.id}/resources/testResource`,
      [{ foo: 'bar' }, { foo: 'baz' }],
    );

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 201 Created
      Content-Type: application/json; charset=utf-8

      [
        {
          "$created": "1970-01-01T00:00:00.000Z",
          "$updated": "1970-01-01T00:00:00.000Z",
          "foo": "bar",
          "id": 1,
        },
        {
          "$created": "1970-01-01T00:00:00.000Z",
          "$updated": "1970-01-01T00:00:00.000Z",
          "foo": "baz",
          "id": 2,
        },
      ]
    `);
  });

  it('should accept assets as form data with multiple resources', async () => {
    vi.useRealTimers();
    authorizeStudio();
    const assetAContent = Buffer.from('Test resource a');
    const assetBContent = Buffer.from('Test resource b');

    const response = await request.post<ResourceType[]>(
      `/api/apps/${app.id}/resources/testAssets`,
      createFormData({
        resource: [{ file: '0' }, { file: '1' }],
        assets: [assetAContent, assetBContent],
      }),
    );

    expect(response.status).toBe(201);
    expect(response.data).toStrictEqual([
      expect.objectContaining({
        file: expect.stringMatching(/^[0-f]{8}(?:-[0-f]{4}){3}-[0-f]{12}$/),
      }),
      expect.objectContaining({
        file: expect.stringMatching(/^[0-f]{8}(?:-[0-f]{4}){3}-[0-f]{12}$/),
      }),
    ]);
    const { Asset } = await getAppDB(app.id);
    const assets = await Asset.findAll({ raw: true });
    const assetAId = response.data[0].file as string;
    const assetBId = response.data[1].file as string;
    expect(assets).toStrictEqual([
      expect.objectContaining({
        ResourceId: 1,
        AppMemberId: null,
        GroupId: null,
        clonable: false,
        created: expect.any(Date),
        deleted: null,
        ephemeral: false,
        filename: null,
        id: assetAId,
        mime: 'application/octet-stream',
        name: null,
        seed: false,
        updated: expect.any(Date),
      }),
      expect.objectContaining({
        ResourceId: 2,
        AppMemberId: null,
        GroupId: null,
        clonable: false,
        created: expect.any(Date),
        deleted: null,
        ephemeral: false,
        filename: null,
        id: assetBId,
        mime: 'application/octet-stream',
        name: null,
        seed: false,
        updated: expect.any(Date),
      }),
    ]);

    const assetALocation = getAppAssetLocation({ id: app.id }, assetAId);
    expect(await getS3FileBuffer(assetALocation.bucket, assetALocation.key)).toStrictEqual(
      assetAContent,
    );
    const assetBLocation = getAppAssetLocation({ id: app.id }, assetBId);
    expect(await getS3FileBuffer(assetBLocation.bucket, assetBLocation.key)).toStrictEqual(
      assetBContent,
    );
  });

  it('should allow existing assets to be referenced by new resources', async () => {
    vi.useRealTimers();
    authorizeStudio();
    const { data, status } = await request.post(
      `/api/apps/${app.id}/resources/testAssets`,
      createFormData({
        resource: { file: '0', string: 'foo' },
        assets: [Buffer.from('Test resource a')],
      }),
    );
    expect(status).toBe(201);
    const response = await request.post(`/api/apps/${app.id}/resources/testAssets`, {
      file: data.file,
      string: 'bar',
    });
    expect(response.status).toBe(201);
    expect(response.data).toStrictEqual(
      expect.objectContaining({
        file: expect.stringMatching(/^[0-f]{8}(?:-[0-f]{4}){3}-[0-f]{12}$/),
        id: 2,
        string: 'bar',
      }),
    );
    expect(response.data.file).toBe(data.file);
  });

  it('should block unknown asset references', async () => {
    authorizeStudio();
    const response = await request.post(
      `/api/apps/${app.id}/resources/testAssets`,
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

  it('should allow organization app editors to create resources using Studio', async () => {
    authorizeStudio();
    const response = await request.post(`/api/apps/${app.id}/resources/testResourceAuthorOnly`, {
      foo: 'bar',
    });
    expect(response).toMatchInlineSnapshot(
      `
        HTTP/1.1 201 Created
        Content-Type: application/json; charset=utf-8
        Etag: "joT8Sq8VwtzqGgcxV0GEiTpXBrAI5IZKJ3elL6SbZ8M"

        {
          "$created": "1970-01-01T00:00:00.000Z",
          "$updated": "1970-01-01T00:00:00.000Z",
          "foo": "bar",
          "id": 1,
        }
      `,
    );
  });

  it('should not allow organization members to create resources using Studio', async () => {
    await orgMember.update({
      role: PredefinedOrganizationRole.Member,
    });

    authorizeStudio();
    const response = await request.post(`/api/apps/${app.id}/resources/testResourceAuthorOnly`, {
      foo: 'bar',
    });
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

  it('should allow organization app editors to create resources using client credentials', async () => {
    await authorizeClientCredentials('resources:write');
    const response = await request.post(`/api/apps/${app.id}/resources/testResourceAuthorOnly`, {
      foo: 'bar',
    });
    expect(response).toMatchInlineSnapshot(
      `
        HTTP/1.1 201 Created
        Content-Type: application/json; charset=utf-8
        Etag: "joT8Sq8VwtzqGgcxV0GEiTpXBrAI5IZKJ3elL6SbZ8M"

        {
          "$created": "1970-01-01T00:00:00.000Z",
          "$updated": "1970-01-01T00:00:00.000Z",
          "foo": "bar",
          "id": 1,
        }
      `,
    );
  });

  it('should not allow organization members to create resources using client credentials', async () => {
    await orgMember.update({
      role: PredefinedOrganizationRole.Member,
    });

    await authorizeClientCredentials('resources:write');
    const response = await request.post(`/api/apps/${app.id}/resources/testResourceAuthorOnly`, {
      foo: 'bar',
    });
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

  it('should accept text/csv', async () => {
    authorizeStudio();
    const response = await request.post(
      `/api/apps/${app.id}/resources/testResource`,
      stripIndent(`
        foo,bar,integer,boolean,number,object,array\r
        a,b,42,true,3.14,{},[]\r
        A,B,1337,false,9.8,{},[]\r
      `)
        .replace(/^\s+/, '')
        .replaceAll(/ +$/g, ''),
      { headers: { 'content-type': 'text/csv' } },
    );
    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 201 Created
      Content-Type: application/json; charset=utf-8

      [
        {
          "$created": "1970-01-01T00:00:00.000Z",
          "$updated": "1970-01-01T00:00:00.000Z",
          "array": [],
          "bar": "b",
          "boolean": true,
          "foo": "a",
          "id": 1,
          "integer": 42,
          "number": 3.14,
          "object": {},
        },
        {
          "$created": "1970-01-01T00:00:00.000Z",
          "$updated": "1970-01-01T00:00:00.000Z",
          "array": [],
          "bar": "B",
          "boolean": false,
          "foo": "A",
          "id": 2,
          "integer": 1337,
          "number": 9.8,
          "object": {},
        },
      ]
    `);
  });

  it('should assign new IDs to resources in a CSV file that holds IDs', async () => {
    authorizeStudio();
    const response = await request.post(
      `/api/apps/${app.id}/resources/testResourceNone`,
      'id,bar\n7,a\n0f8fad5b-d9cb-469f-a165-70867728950e,b\n',
      { headers: { 'content-type': 'text/csv' } },
    );

    expect(response.data).toMatchObject([
      { id: 1, bar: 'a' },
      { id: 2, bar: 'b' },
    ]);
  });

  it('should support custom delimiter for text/csv', async () => {
    authorizeStudio();
    const response = await request.post(
      `/api/apps/${app.id}/resources/testResource`,
      stripIndent(`
        foo;bar;integer;boolean;number;object;array\r
        a;b;42;true;3.14;{};[]\r
        A;B;1337;false;9.8;{};[]\r
      `)
        .replace(/^\s+/, '')
        .replaceAll(/ +$/g, ''),
      { headers: { 'content-type': 'text/csv' }, params: { delimiter: ';' } },
    );
    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 201 Created
      Content-Type: application/json; charset=utf-8

      [
        {
          "$created": "1970-01-01T00:00:00.000Z",
          "$updated": "1970-01-01T00:00:00.000Z",
          "array": [],
          "bar": "b",
          "boolean": true,
          "foo": "a",
          "id": 1,
          "integer": 42,
          "number": 3.14,
          "object": {},
        },
        {
          "$created": "1970-01-01T00:00:00.000Z",
          "$updated": "1970-01-01T00:00:00.000Z",
          "array": [],
          "bar": "B",
          "boolean": false,
          "foo": "A",
          "id": 2,
          "integer": 1337,
          "number": 9.8,
          "object": {},
        },
      ]
    `);
  });

  it("should assign the user's AppMember account to the resource", async () => {
    const { AppMember, Resource } = await getAppDB(app.id);
    const member = await AppMember.create({
      email: user.primaryEmail,
      userId: user.id,
      role: PredefinedAppRole.ResourcesManager,
      timezone: 'Europe/Amsterdam',
    });
    authorizeAppMember(app, member);

    const resource = { foo: 'bar' };
    const response = await request.post(`/api/apps/${app.id}/resources/testResource`, resource);

    expect(response).toMatchInlineSnapshot(
      `
        HTTP/1.1 201 Created
        Content-Type: application/json; charset=utf-8
        Etag: "joT8Sq8VwtzqGgcxV0GEiTpXBrAI5IZKJ3elL6SbZ8M"

        {
          "$created": "1970-01-01T00:00:00.000Z",
          "$updated": "1970-01-01T00:00:00.000Z",
          "foo": "bar",
          "id": 1,
        }
      `,
    );
    const foundResource = (await Resource.findByPk(response.data.id))!;
    expect(foundResource.dataValues.AuthorId).toBe(member.id);
  });

  it('should only notify app members whose role is or inherits a role listed in the notification hook', async () => {
    await app.update({
      definition: {
        ...app.definition,
        resources: {
          ...app.definition.resources,
          testResource: {
            ...app.definition.resources!.testResource,
            create: { hooks: { notification: { to: ['Reader'] } } },
          },
        },
      },
    });
    const { AppMember, AppSubscription } = await getAppDB(app.id);
    // Admin inherits Reader in the example app, Visitor does not.
    for (const role of ['Reader', 'Admin', 'Visitor']) {
      const member = await AppMember.create({
        email: `${role}@example.com`,
        role,
        timezone: 'Europe/Amsterdam',
      });
      await AppSubscription.create({
        endpoint: `https://192.0.2.1/${role}`,
        p256dh: 'p256dh',
        auth: 'auth',
        AppMemberId: member.id,
      });
    }

    authorizeStudio();
    await request.post(`/api/apps/${app.id}/resources/testResource`, { foo: 'bar' });

    await vi.waitFor(() =>
      expect(sendNotification).toHaveBeenCalledWith(
        expect.objectContaining({ endpoint: 'https://192.0.2.1/Reader' }),
        expect.any(String),
        expect.any(Object),
      ),
    );
    expect(
      vi
        .mocked(sendNotification)
        .mock.calls.map(([{ endpoint }]) => endpoint)
        .toSorted(),
    ).toStrictEqual(['https://192.0.2.1/Admin', 'https://192.0.2.1/Reader']);
  });

  it('should create ephemeral resources in demo apps', async () => {
    authorizeStudio();
    await app.update({
      demoMode: true,
    });

    const resource = { foo: 'bar' };
    const response = await request.post(`/api/apps/${app.id}/resources/testResource`, resource);

    expect(response).toMatchInlineSnapshot(
      `
        HTTP/1.1 201 Created
        Content-Type: application/json; charset=utf-8
        Etag: "joT8Sq8VwtzqGgcxV0GEiTpXBrAI5IZKJ3elL6SbZ8M"

        {
          "$created": "1970-01-01T00:00:00.000Z",
          "$ephemeral": true,
          "$updated": "1970-01-01T00:00:00.000Z",
          "foo": "bar",
          "id": 1,
        }
      `,
    );

    const { Resource } = await getAppDB(app.id);
    const ephemeralResource = await Resource.findOne({
      where: {
        seed: false,
        ephemeral: true,
      },
    });
    expect(ephemeralResource).toMatchInlineSnapshot(`
      {
        "$created": "1970-01-01T00:00:00.000Z",
        "$ephemeral": true,
        "$updated": "1970-01-01T00:00:00.000Z",
        "foo": "bar",
        "id": 1,
      }
    `);
  });

  it('should create ephemeral resources with ephemeral assets in demo apps', async () => {
    vi.useRealTimers();
    authorizeStudio();
    await app.update({
      demoMode: true,
    });

    const response = await request.post<ResourceType>(
      `/api/apps/${app.id}/resources/testAssets`,
      createFormData({
        resource: { file: '0' },
        assets: Buffer.from('Test resource a'),
      }),
    );

    expect(response.status).toBe(201);
    expect(response.data).toStrictEqual(
      expect.objectContaining({
        file: expect.stringMatching(/^[0-f]{8}(?:-[0-f]{4}){3}-[0-f]{12}$/),
        $ephemeral: true,
      }),
    );

    const { Asset, Resource } = await getAppDB(app.id);
    const ephemeralResources = await Resource.findAll({
      where: {
        seed: false,
        ephemeral: true,
      },
    });
    expect(ephemeralResources.map((r) => r.toJSON())).toStrictEqual([
      expect.objectContaining({
        file: expect.stringMatching(/^[0-f]{8}(?:-[0-f]{4}){3}-[0-f]{12}$/),
        $ephemeral: true,
      }),
    ]);

    const ephemeralAssets = await Asset.findAll({
      where: {
        seed: false,
        ephemeral: true,
      },
    });
    expect(ephemeralAssets.map((r) => r.toJSON())).toStrictEqual([
      expect.objectContaining({
        id: expect.stringMatching(/^[0-f]{8}(?:-[0-f]{4}){3}-[0-f]{12}$/),
        seed: false,
        ephemeral: true,
        clonable: false,
      }),
    ]);
    const ephemeraAssetsData = await Promise.all(
      ephemeralAssets.map((asset) => {
        const { bucket, key } = getAppAssetLocation({ id: app.id }, asset.id);
        return getS3FileBuffer(bucket, key);
      }),
    );
    expect(Buffer.from('Test resource a').equals(ephemeraAssetsData[0])).toBe(true);
  });

  it('should create seed resources in all apps', async () => {
    authorizeStudio();

    const resource = { foo: 'bar' };
    const response = await request.post(`/api/apps/${app.id}/resources/testResource`, resource, {
      params: { seed: true },
    });

    expect(response).toMatchInlineSnapshot(
      `
        HTTP/1.1 201 Created
        Content-Type: application/json; charset=utf-8
        Etag: "joT8Sq8VwtzqGgcxV0GEiTpXBrAI5IZKJ3elL6SbZ8M"

        {
          "$created": "1970-01-01T00:00:00.000Z",
          "$updated": "1970-01-01T00:00:00.000Z",
          "foo": "bar",
          "id": 1,
        }
      `,
    );

    const { Resource } = await getAppDB(app.id);
    const seedResource = await Resource.findOne({
      where: {
        seed: true,
        ephemeral: false,
      },
    });
    expect(seedResource).toMatchInlineSnapshot(`
      {
        "$created": "1970-01-01T00:00:00.000Z",
        "$updated": "1970-01-01T00:00:00.000Z",
        "foo": "bar",
        "id": 1,
      }
    `);
  });

  it('should create seed resources and ephemeral resources in demo apps', async () => {
    authorizeStudio();
    await app.update({
      demoMode: true,
    });

    const resource = { foo: 'bar' };

    const response = await request.post(`/api/apps/${app.id}/resources/testResource`, resource, {
      params: { seed: true },
    });

    expect(response).toMatchInlineSnapshot(
      `
        HTTP/1.1 201 Created
        Content-Type: application/json; charset=utf-8
        Etag: "5PQbHLNnzGyNnHiR7FlWnCLC8Mru4rVIb6kyjVFW340"

        {
          "$created": "1970-01-01T00:00:00.000Z",
          "$ephemeral": true,
          "$updated": "1970-01-01T00:00:00.000Z",
          "foo": "bar",
          "id": 2,
        }
      `,
    );

    const { Resource } = await getAppDB(app.id);
    const seedResource = await Resource.findOne({
      where: {
        seed: true,
        ephemeral: false,
      },
    });
    expect(seedResource).toMatchInlineSnapshot(`
      {
        "$created": "1970-01-01T00:00:00.000Z",
        "$updated": "1970-01-01T00:00:00.000Z",
        "foo": "bar",
        "id": 1,
      }
    `);

    const ephemeralResource = await Resource.findOne({
      where: {
        seed: false,
        ephemeral: true,
      },
    });
    expect(ephemeralResource).toMatchInlineSnapshot(`
      {
        "$created": "1970-01-01T00:00:00.000Z",
        "$ephemeral": true,
        "$updated": "1970-01-01T00:00:00.000Z",
        "foo": "bar",
        "id": 2,
      }
    `);
  });

  it('should create seed resources with assets in all apps', async () => {
    vi.useRealTimers();
    authorizeStudio();

    const response = await request.post<ResourceType>(
      `/api/apps/${app.id}/resources/testAssets`,
      createFormData({
        resource: { file: '0' },
        assets: Buffer.from('Test resource a'),
      }),
      { params: { seed: true } },
    );

    expect(response.status).toBe(201);
    expect(response.data).toStrictEqual(
      expect.objectContaining({
        file: expect.stringMatching(/^[0-f]{8}(?:-[0-f]{4}){3}-[0-f]{12}$/),
      }),
    );

    const { Asset, Resource } = await getAppDB(app.id);
    const seedResources = await Resource.findAll({
      where: {
        seed: true,
        ephemeral: false,
      },
    });
    expect(seedResources.map((r) => r.toJSON())).toStrictEqual([
      expect.objectContaining({
        file: expect.stringMatching(/^[0-f]{8}(?:-[0-f]{4}){3}-[0-f]{12}$/),
      }),
    ]);

    const seedAssets = await Asset.findAll({
      where: {
        seed: true,
        deleted: null,
        ephemeral: false,
      },
    });
    expect(seedAssets.map((a) => a.toJSON())).toStrictEqual([
      expect.objectContaining({
        id: expect.stringMatching(/^[0-f]{8}(?:-[0-f]{4}){3}-[0-f]{12}$/),
        seed: true,
        ephemeral: false,
        clonable: false,
      }),
    ]);
    const seedAssetsData = await Promise.all(
      seedAssets.map((asset) => {
        const { bucket, key } = getAppAssetLocation({ id: app.id }, asset.id);
        return getS3FileBuffer(bucket, key);
      }),
    );
    expect(Buffer.from('Test resource a').equals(seedAssetsData[0])).toBe(true);
  });

  it('should place a batch of resources after the existing resources of each ordering group', async () => {
    authorizeStudio();
    const resources = {
      ...app.definition.resources,
      positioned: {
        positioning: true,
        enforceOrderingGroupByFields: ['groupField'],
        schema: {
          type: 'object' as const,
          properties: {
            groupField: { type: 'string' as const },
            name: { type: 'string' as const },
          },
        },
      },
    };
    await app.update({ definition: { ...app.definition, resources } });
    const { Resource, sequelize } = await getAppDB(app.id);
    await sequelize.transaction((transaction) =>
      syncAppDefinitionIndexes({ resources, sequelize, transaction }),
    );

    const existing = await request.post(`/api/apps/${app.id}/resources/positioned`, [
      { groupField: 'a', name: 'a1' },
      { groupField: 'b', name: 'b1' },
      { groupField: 'b', name: 'b2' },
      { groupField: 'b', name: 'b3' },
    ]);
    const batch = await request.post(`/api/apps/${app.id}/resources/positioned`, [
      { groupField: 'a', name: 'a2' },
      { groupField: 'b', name: 'b4' },
      { groupField: 'c', name: 'c1' },
      { groupField: 'a', name: 'a3' },
    ]);

    expect([existing.status, batch.status]).toStrictEqual([201, 201]);

    const positioned = await Resource.findAll({ where: { type: 'positioned' } });
    const namesInOrder = (group: string): string[] =>
      positioned
        .filter(({ data }) => data.groupField === group)
        .sort((x, y) => Number(x.Position) - Number(y.Position))
        .map(({ data }) => data.name);
    expect(namesInOrder('a')).toStrictEqual(['a1', 'a2', 'a3']);
    expect(namesInOrder('b')).toStrictEqual(['b1', 'b2', 'b3', 'b4']);
    expect(namesInOrder('c')).toStrictEqual(['c1']);
  });

  it('should number resources whose ordering group field is empty as their own group', async () => {
    authorizeStudio();
    const resources = {
      ...app.definition.resources,
      positioned: {
        positioning: true,
        enforceOrderingGroupByFields: ['groupField'],
        schema: {
          type: 'object' as const,
          properties: { groupField: { type: 'string' as const } },
        },
      },
    };
    await app.update({ definition: { ...app.definition, resources } });
    const { Resource, sequelize } = await getAppDB(app.id);
    await sequelize.transaction((transaction) =>
      syncAppDefinitionIndexes({ resources, sequelize, transaction }),
    );

    // An empty ordering field value is a value like any other: these two belong to the same
    // ordering group, and to a different one than a resource that omits the field.
    const first = await request.post(`/api/apps/${app.id}/resources/positioned`, {
      groupField: '',
    });
    const second = await request.post(`/api/apps/${app.id}/resources/positioned`, {
      groupField: '',
    });
    const other = await request.post(`/api/apps/${app.id}/resources/positioned`, {});

    expect([first.status, second.status, other.status]).toStrictEqual([201, 201, 201]);

    const positions = await Resource.findAll({
      where: { type: 'positioned' },
      order: [['id', 'ASC']],
    });
    expect(positions.map(({ Position }) => String(Position))).toStrictEqual(['10', '20', '10']);
  });

  it('should number seed resources independently of the resources app members create', async () => {
    authorizeStudio();
    const resources = {
      ...app.definition.resources,
      positioned: {
        positioning: true,
        schema: { type: 'object' as const, properties: { foo: { type: 'string' as const } } },
      },
    };
    await app.update({ definition: { ...app.definition, resources } });
    const { Resource, sequelize } = await getAppDB(app.id);
    await sequelize.transaction((transaction) =>
      syncAppDefinitionIndexes({ resources, sequelize, transaction }),
    );

    const live = await request.post(`/api/apps/${app.id}/resources/positioned`, { foo: 'live' });
    const seeded = await request.post(
      `/api/apps/${app.id}/resources/positioned`,
      { foo: 'seeded' },
      { params: { seed: true } },
    );

    expect([live.status, seeded.status]).toStrictEqual([201, 201]);

    const positions = await Resource.findAll({
      where: { type: 'positioned' },
      order: [['id', 'ASC']],
    });
    expect(positions.map(({ Position, seed }) => [String(Position), seed])).toStrictEqual([
      ['10', false],
      ['10', true],
    ]);
  });

  it('should create seed resources with assets and ephemeral resources with assets in demo apps', async () => {
    vi.useRealTimers();
    authorizeStudio();
    await app.update({
      demoMode: true,
    });

    const response = await request.post<ResourceType>(
      `/api/apps/${app.id}/resources/testAssets`,
      createFormData({
        resource: { file: '0' },
        assets: [Buffer.from('Test asset')],
      }),
      { params: { seed: true } },
    );

    expect(response.status).toBe(201);
    expect(response.data).toStrictEqual(
      expect.objectContaining({
        file: expect.stringMatching(/^[0-f]{8}(?:-[0-f]{4}){3}-[0-f]{12}$/),
        $ephemeral: true,
      }),
    );

    const { Asset, Resource } = await getAppDB(app.id);
    const seedResources = await Resource.findAll({
      where: {
        seed: true,
        ephemeral: false,
      },
    });
    expect(seedResources.map((r) => r.toJSON())).toStrictEqual([
      expect.objectContaining({
        file: expect.stringMatching(/^[0-f]{8}(?:-[0-f]{4}){3}-[0-f]{12}$/),
      }),
    ]);

    const seedAssets = await Asset.findAll({
      where: {
        seed: true,
        ephemeral: false,
      },
    });
    expect(seedAssets.map((r) => r.toJSON())).toStrictEqual([
      expect.objectContaining({
        id: expect.stringMatching(/^[0-f]{8}(?:-[0-f]{4}){3}-[0-f]{12}$/),
        seed: true,
        ephemeral: false,
        clonable: false,
      }),
    ]);
    const seedAssetsData = await Promise.all(
      seedAssets.map((asset) => {
        const { bucket, key } = getAppAssetLocation({ id: app.id }, asset.id);
        return getS3FileBuffer(bucket, key);
      }),
    );
    expect(Buffer.from('Test asset').equals(seedAssetsData[0])).toBe(true);

    const ephemeralResources = await Resource.findAll({
      where: {
        seed: false,
        ephemeral: true,
      },
    });
    expect(ephemeralResources.map((r) => r.toJSON())).toStrictEqual([
      expect.objectContaining({
        file: expect.stringMatching(/^[0-f]{8}(?:-[0-f]{4}){3}-[0-f]{12}$/),
        $ephemeral: true,
      }),
    ]);

    const ephemeralAssets = await Asset.findAll({
      where: {
        seed: false,
        ephemeral: true,
      },
    });
    expect(ephemeralAssets.map((r) => r.toJSON())).toStrictEqual([
      expect.objectContaining({
        id: expect.stringMatching(/^[0-f]{8}(?:-[0-f]{4}){3}-[0-f]{12}$/),
        seed: false,
        ephemeral: true,
        clonable: false,
      }),
    ]);
    const ephemeralAssetsData = await Promise.all(
      ephemeralAssets.map((asset) => {
        const { bucket, key } = getAppAssetLocation({ id: app.id }, asset.id);
        return getS3FileBuffer(bucket, key);
      }),
    );
    expect(Buffer.from('Test asset').equals(ephemeralAssetsData[0])).toBe(true);
  });
});
