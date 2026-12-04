import { PredefinedAppRole } from '@appsemble/lang-sdk';
import { createFormData, getAppAssetLocation, getS3FileBuffer } from '@appsemble/node-utils';
import { PredefinedOrganizationRole, type Resource as ResourceType } from '@appsemble/types';
import { uuid4Pattern } from '@appsemble/utils';
import { request, setTestApp } from 'axios-test-instance';
import stripIndent from 'strip-indent';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import webpush from 'web-push';

import {
  type App,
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
import { exampleApp } from '../../../../utils/test/exampleApp.js';

let organization: Organization;
let user: User;
let app: App;
let originalSendNotification: typeof webpush.sendNotification;

describe('updateAppResources', () => {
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
    await OrganizationMember.create({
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

  it('should be able to update existing resources', async () => {
    authorizeStudio();
    const { data: resources } = await request.post<{ foo: string }[]>(
      `/api/apps/${app.id}/resources/testResource`,
      [{ foo: 'bar' }, { foo: 'baz' }],
    );
    const response = await request.put(`/api/apps/${app.id}/resources/testResource`, [
      { ...resources[0], foo: 'baa' },
      { ...resources[1], foo: 'zaa' },
    ]);

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      [
        {
          "$created": "1970-01-01T00:00:00.000Z",
          "$updated": "1970-01-01T00:00:00.000Z",
          "foo": "baa",
          "id": 1,
        },
        {
          "$created": "1970-01-01T00:00:00.000Z",
          "$updated": "1970-01-01T00:00:00.000Z",
          "foo": "zaa",
          "id": 2,
        },
      ]
    `);
  });

  it('should accept text/csv', async () => {
    authorizeStudio();
    const { data: resources } = await request.post<{ id: string }[]>(
      `/api/apps/${app.id}/resources/testResource`,
      [
        { foo: 'bar', bar: '00' },
        { foo: 'baz', bar: '11' },
      ],
    );

    const response = await request.put(
      `/api/apps/${app.id}/resources/testResource`,
      stripIndent(`
        id,foo,integer,boolean,number,object,array\r
        ${resources[0].id},a,42,true,3.14,{},[]\r
        ${resources[1].id},A,1337,false,9.8,{},[]\r
      `)
        .replace(/^\s+/, '')
        .replaceAll(/ +$/g, ''),
      { headers: { 'content-type': 'text/csv' } },
    );
    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      [
        {
          "$created": "1970-01-01T00:00:00.000Z",
          "$updated": "1970-01-01T00:00:00.000Z",
          "array": [],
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

  it('should accept assets as form data with multiple resources', async () => {
    vi.useRealTimers();
    authorizeStudio();
    const resources = await request.post<ResourceType[]>(
      `/api/apps/${app.id}/resources/testAssets`,
      createFormData({
        resource: [{ string: 'A' }, { string: 'B', file: '0' }],
        assets: Buffer.from('Test resource B'),
      }),
    );

    const response = await request.put<ResourceType[]>(
      `/api/apps/${app.id}/resources/testAssets`,
      createFormData({
        resource: [
          { id: resources.data[0].id, string: 'A', file: '0' },
          { id: resources.data[1].id, string: 'B updated' },
        ],
        assets: [Buffer.from('Test Resource A')],
      }),
    );

    const { Asset } = await getAppDB(app.id);
    const assets = await Asset.findAll({ raw: true });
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
        id: response.data[0].file,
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
    expect(Buffer.from('Test Resource A').equals(assetsData[0])).toBe(true);

    response.data = response.data.map(({ $created, $updated, ...rest }) => rest) as ResourceType[];

    expect(response).toMatchInlineSnapshot(
      {
        data: [{ file: expect.stringMatching(/^[0-f]{8}(?:-[0-f]{4}){3}-[0-f]{12}$/) }, {}],
      },
      `
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      [
        {
          "file": StringMatching /\\^\\[0-f\\]\\{8\\}\\(\\?:-\\[0-f\\]\\{4\\}\\)\\{3\\}-\\[0-f\\]\\{12\\}\\$/,
          "id": 1,
          "string": "A",
        },
        {
          "id": 2,
          "string": "B updated",
        },
      ]
    `,
    );
  });

  it('should reject updates referencing a non-existent resource', async () => {
    const { Resource } = await getAppDB(app.id);
    const testResource = await Resource.create({
      type: 'testResource',
      data: { foo: 'I am Foo.' },
    });
    const resourceA = await Resource.create({
      type: 'testResourceB',
      data: { bar: 'test', testResourceId: testResource.id },
    });
    const resourceB = await Resource.create({
      type: 'testResourceB',
      data: { bar: 'test', testResourceId: testResource.id },
    });

    authorizeStudio();
    const response = await request.put(`/api/apps/${app.id}/resources/testResourceB`, [
      { id: resourceA.id, bar: 'test', testResourceId: testResource.id },
      { id: resourceB.id, bar: 'test', testResourceId: 1337 },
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

  it('should not be able to update existing resources if one of them is missing an ID', async () => {
    authorizeStudio();
    const { data: resources } = await request.post<{ foo: string }[]>(
      `/api/apps/${app.id}/resources/testResource`,
      [{ foo: 'bar' }, { foo: 'baz' }],
    );
    const response = await request.put(`/api/apps/${app.id}/resources/testResource`, [
      { foo: 'baa' },
      { ...resources[1], foo: 'zaa' },
    ]);

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 400 Bad Request
      Content-Type: application/json; charset=utf-8

      {
        "data": [
          {
            "foo": "baa",
          },
        ],
        "error": "Bad Request",
        "message": "There is a resource with a missing id.",
        "statusCode": 400,
      }
    `);
  });

  it('should not be able to update existing resources if one the resources don’t exist', async () => {
    authorizeStudio();
    const { data: resources } = await request.post<{ foo: string }[]>(
      `/api/apps/${app.id}/resources/testResource`,
      [{ foo: 'bar' }, { foo: 'baz' }],
    );
    const response = await request.put(`/api/apps/${app.id}/resources/testResource`, [
      { id: 1000, foo: 'baa' },
      { ...resources[1], foo: 'zaa' },
    ]);

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 400 Bad Request
      Content-Type: application/json; charset=utf-8

      {
        "data": [
          {
            "foo": "baa",
            "id": 1000,
          },
        ],
        "error": "Bad Request",
        "message": "One or more resources could not be found.",
        "statusCode": 400,
      }
    `);
  });

  it('should not let demo app members update seed resources', async () => {
    await app.update({ demoMode: true });
    const { Resource } = await getAppDB(app.id);
    const seedResource = await Resource.create({
      type: 'testResource',
      data: { foo: 'seed' },
      seed: true,
    });
    authorizeAppMember(
      app,
      await createTestAppMember(app.id, user.primaryEmail, PredefinedAppRole.ResourcesManager),
    );

    const response = await request.put(`/api/apps/${app.id}/resources/testResource`, [
      { id: seedResource.id, foo: 'changed' },
    ]);

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 400 Bad Request
      Content-Type: application/json; charset=utf-8

      {
        "data": [
          {
            "foo": "changed",
            "id": 1,
          },
        ],
        "error": "Bad Request",
        "message": "One or more resources could not be found.",
        "statusCode": 400,
      }
    `);
    await seedResource.reload();
    expect(seedResource.data).toStrictEqual({ foo: 'seed' });
  });

  it('should not keep resource versions of an update that fails', async () => {
    vi.useRealTimers();
    await app.update({
      definition: {
        ...app.definition,
        resources: {
          ...app.definition.resources,
          testHistoryAssets: {
            history: true,
            schema: {
              type: 'object',
              properties: {
                file: { type: 'string', format: 'binary' },
                string: { type: 'string' },
              },
            },
          },
        },
      },
    });
    const { Resource, ResourceVersion } = await getAppDB(app.id);
    const resources = await Resource.bulkCreate([
      { type: 'testHistoryAssets', data: { string: 'rev1' } },
      { type: 'testHistoryAssets', data: { string: 'rev1' } },
    ]);
    authorizeStudio();
    const form = createFormData({
      resource: [
        { id: resources[0].id, string: 'rev2' },
        { id: resources[1].id, string: 'rev2', file: '0' },
      ],
    });
    // The file name is too long to store, so saving the second resource's asset fails.
    form.append('assets', Buffer.from('asset'), { filename: 'a'.repeat(256) });

    const response = await request.put(`/api/apps/${app.id}/resources/testHistoryAssets`, form);

    expect(response.status).toBe(500);
    const stored = await Resource.findAll({ attributes: ['data'], order: [['id', 'ASC']] });
    expect(stored.map(({ data }) => data)).toStrictEqual([{ string: 'rev1' }, { string: 'rev1' }]);
    expect(await ResourceVersion.count()).toBe(0);
  });

  it('should keep an old resource version including data if history is true', async () => {
    const { Resource, ResourceVersion } = await getAppDB(app.id);
    const resource = await Resource.create({
      type: 'testHistoryTrue',
      data: { string: 'rev1' },
    });
    authorizeStudio();
    const response = await request.put(`/api/apps/${app.id}/resources/testHistoryTrue`, [
      { string: 'rev2', id: resource.id },
    ]);
    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      [
        {
          "$created": "1970-01-01T00:00:00.000Z",
          "$updated": "1970-01-01T00:00:00.000Z",
          "id": 1,
          "string": "rev2",
        },
      ]
    `);
    await resource.reload();
    expect(resource.data).toStrictEqual({
      string: 'rev2',
    });
    const [resourceVersion] = await ResourceVersion.findAll({ raw: true });
    expect(resourceVersion).toStrictEqual({
      ResourceId: resource.id,
      ResourceType: resource.type,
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
    const response = await request.put(`/api/apps/${app.id}/resources/testHistoryDataTrue`, [
      { string: 'rev2', id: resource.id },
    ]);
    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      [
        {
          "$created": "1970-01-01T00:00:00.000Z",
          "$updated": "1970-01-01T00:00:00.000Z",
          "id": 1,
          "string": "rev2",
        },
      ]
    `);
    await resource.reload();
    expect(resource.data).toStrictEqual({
      string: 'rev2',
    });
    const [resourceVersion] = await ResourceVersion.findAll({ raw: true });
    expect(resourceVersion).toStrictEqual({
      ResourceId: resource.id,
      ResourceType: resource.type,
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
    const response = await request.put(`/api/apps/${app.id}/resources/testHistoryDataFalse`, [
      { string: 'rev2', id: resource.id },
    ]);
    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      [
        {
          "$created": "1970-01-01T00:00:00.000Z",
          "$updated": "1970-01-01T00:00:00.000Z",
          "id": 1,
          "string": "rev2",
        },
      ]
    `);
    await resource.reload();
    expect(resource.data).toStrictEqual({
      string: 'rev2',
    });
    const [resourceVersion] = await ResourceVersion.findAll({ raw: true });
    expect(resourceVersion).toStrictEqual({
      ResourceId: resource.id,
      ResourceType: resource.type,
      AppMemberId: null,
      created: new Date(),
      data: null,
      id: expect.stringMatching(uuid4Pattern),
    });
  });
});
