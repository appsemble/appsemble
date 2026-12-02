import { randomBytes } from 'node:crypto';

import { PredefinedAppRole } from '@appsemble/lang-sdk';
import { createFixtureStream, createFormData, logger } from '@appsemble/node-utils';
import { PredefinedOrganizationRole } from '@appsemble/types';
import { request, setTestApp } from 'axios-test-instance';
import { beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import {
  App,
  type AppWebhookSecret,
  getAppDB,
  Organization,
  OrganizationMember,
  type User,
} from '../../../../models/index.js';
import { setArgv } from '../../../../utils/argv.js';
import { createServer } from '../../../../utils/createServer.js';
import { encrypt } from '../../../../utils/crypto.js';
import { applyOrganizationSsoConfiguration } from '../../../../utils/organizationSso.js';
import {
  authorizeAppMember,
  authorizeClientCredentials,
  authorizeStudio,
  createTestAppMember,
  createTestUser,
  unauthorize,
} from '../../../../utils/test/authorization.js';
import { receiveEmail } from '../../../../utils/test/receiveEmail.js';

let organization: Organization;
let user: User;
let app: App;
let createSecret: AppWebhookSecret;
let patchSecret: AppWebhookSecret;
let updateSecret: AppWebhookSecret;

const aesSecret = 'testSecret';
const argv = { host: 'http://localhost', secret: 'test', aesSecret };

describe('callAppWebhook', () => {
  beforeAll(async () => {
    vi.useFakeTimers();
    setArgv(argv);
    const server = await createServer();
    await setTestApp(server);
  });

  beforeEach(async () => {
    user = await createTestUser();

    organization = await Organization.create({
      id: 'testorganization',
      name: 'Test Organization',
    });

    await OrganizationMember.create({
      OrganizationId: organization.id,
      UserId: user.id,
      role: PredefinedOrganizationRole.Owner,
    });

    app = await App.create({
      path: 'test-app',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
      definition: {
        name: 'Test App',
        defaultPage: 'Test Page',
        resources: {
          record: {
            schema: {
              type: 'object',
              additionalProperties: false,
              properties: {
                foo: { type: 'string' },
                pdf: { type: 'string', format: 'binary' },
                xml: { type: 'string', format: 'binary' },
              },
            },
          },
        },
        webhooks: {
          createRecord: {
            schema: {
              type: 'object',
              additionalProperties: false,
              required: ['foo'],
              properties: {
                foo: { type: 'string' },
                pdf: { type: 'string', format: 'binary' },
                xml: { type: 'string', format: 'binary' },
              },
            },
            action: {
              type: 'resource.create',
              resource: 'record',
            },
          },
          updateFirstRecord: {
            schema: {
              type: 'object',
              additionalProperties: false,
              required: ['foo'],
              properties: {
                foo: { type: 'string' },
                pdf: { type: 'string', format: 'binary' },
                xml: { type: 'string', format: 'binary' },
              },
            },
            action: {
              type: 'resource.query',
              resource: 'record',
              onSuccess: {
                remapBefore: [
                  {
                    'object.from': {
                      id: [{ prop: 0 }, { prop: 'id' }],
                      foo: [{ history: 0 }, { prop: 'foo' }],
                      pdf: [{ history: 0 }, { prop: 'pdf' }],
                      xml: [{ history: 0 }, { prop: 'xml' }],
                    },
                  },
                ],
                type: 'resource.update',
                resource: 'record',
              },
            },
          },
          patchFirstRecord: {
            schema: {
              type: 'object',
              additionalProperties: false,
              required: ['foo'],
              properties: {
                foo: { type: 'string' },
                pdf: { type: 'string', format: 'binary' },
                xml: { type: 'string', format: 'binary' },
              },
            },
            action: {
              type: 'resource.query',
              resource: 'record',
              onSuccess: {
                remapBefore: [
                  {
                    'object.from': {
                      id: [{ prop: 0 }, { prop: 'id' }],
                      foo: [{ history: 0 }, { prop: 'foo' }],
                      pdf: [{ history: 0 }, { prop: 'pdf' }],
                      xml: [{ history: 0 }, { prop: 'xml' }],
                    },
                  },
                ],
                type: 'resource.patch',
                resource: 'record',
              },
            },
          },
          submitNestedFiles: {
            schema: {
              type: 'object',
              additionalProperties: false,
              required: ['itemId', 'metadata'],
              properties: {
                itemId: { type: 'number' },
                metadata: {
                  type: 'object',
                  additionalProperties: false,
                  required: ['attachment', 'category', 'count', 'image', 'reference'],
                  properties: {
                    attachment: { type: 'string', format: 'binary' },
                    category: { type: 'string' },
                    count: { type: 'number' },
                    image: { type: 'string', format: 'binary' },
                    reference: { type: 'string' },
                  },
                },
              },
            },
            action: {
              type: 'noop',
            },
          },
          queryRecords: {
            schema: {
              type: 'object',
              additionalProperties: false,
              required: ['skip', 'top'],
              properties: {
                skip: { type: 'integer' },
                top: { type: 'integer' },
              },
            },
            action: {
              type: 'resource.query',
              resource: 'record',
              query: {
                'object.from': {
                  $orderby: 'foo',
                  $skip: { prop: 'skip' },
                  $top: { prop: 'top' },
                },
              },
            },
          },
        },
      },
    });

    const { AppWebhookSecret } = await getAppDB(app.id);
    createSecret = await AppWebhookSecret.create({
      webhookName: 'createRecord',
      secret: encrypt(randomBytes(40).toString('hex'), aesSecret),
    });

    patchSecret = await AppWebhookSecret.create({
      webhookName: 'patchFirstRecord',
      secret: encrypt(randomBytes(40).toString('hex'), aesSecret),
    });

    updateSecret = await AppWebhookSecret.create({
      webhookName: 'updateFirstRecord',
      secret: encrypt(randomBytes(40).toString('hex'), aesSecret),
    });
  });

  it('should not handle requests other than post', async () => {
    const endpoint = `/api/apps/${app.id}/webhooks/createRecord`;
    const get = await request.get(endpoint);
    const put = await request.put(endpoint);
    const patch = await request.patch(endpoint);
    const del = await request.delete(endpoint);

    expect(get).toMatchInlineSnapshot(`
      HTTP/1.1 404 Not Found
      Content-Type: application/json; charset=utf-8

      {
        "error": "Not Found",
        "message": "URL not found",
        "statusCode": 404,
      }
    `);
    expect(put).toMatchInlineSnapshot(`
      HTTP/1.1 404 Not Found
      Content-Type: application/json; charset=utf-8

      {
        "error": "Not Found",
        "message": "URL not found",
        "statusCode": 404,
      }
    `);
    expect(patch).toMatchInlineSnapshot(`
      HTTP/1.1 404 Not Found
      Content-Type: application/json; charset=utf-8

      {
        "error": "Not Found",
        "message": "URL not found",
        "statusCode": 404,
      }
    `);
    expect(del).toMatchInlineSnapshot(`
      HTTP/1.1 404 Not Found
      Content-Type: application/json; charset=utf-8

      {
        "error": "Not Found",
        "message": "URL not found",
        "statusCode": 404,
      }
    `);
  });

  it('should allow guests when app has no security definition', async () => {
    // Apps without security definition allow guest access to webhooks
    // But schema validation still applies
    const res = await request.post(`/api/apps/${app.id}/webhooks/createRecord`, { foo: 'bar' });

    expect(res.status).toBe(200);
    expect(res.data).toStrictEqual(
      expect.objectContaining({
        id: 1,
        foo: 'bar',
      }),
    );
  });

  it('should handle webhook schema validation', async () => {
    const res = await request.post(
      `/api/apps/${app.id}/webhooks/createRecord`,
      {},
      { headers: { Authorization: `Bearer ${createSecret.secret.toString('hex')}` } },
    );
    expect(res).toMatchInlineSnapshot(`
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
                "additionalProperties": false,
                "properties": {
                  "foo": {
                    "type": "string",
                  },
                  "pdf": {
                    "format": "binary",
                    "type": "string",
                  },
                  "xml": {
                    "format": "binary",
                    "type": "string",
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
        "message": "Webhook body validation failed",
        "statusCode": 400,
      }
    `);
  });

  it('should handle webhook schema validation with files', async () => {
    const res = await request.post(
      `/api/apps/${app.id}/webhooks/createRecord`,
      createFormData({
        foo: 'bar',
        pdf: 'sample.pdf',
        xml: createFixtureStream('note.xml'),
      }),
      { headers: { Authorization: `Bearer ${createSecret.secret.toString('hex')}` } },
    );
    expect(res).toMatchInlineSnapshot(`
      HTTP/1.1 400 Bad Request
      Content-Type: application/json; charset=utf-8

      {
        "data": {
          "errors": [
            {
              "argument": "binary",
              "instance": "sample.pdf",
              "message": "does not conform to the "binary" format",
              "name": "format",
              "path": [
                "pdf",
              ],
              "property": "instance.pdf",
              "schema": {
                "format": "binary",
                "type": "string",
              },
              "stack": "instance.pdf does not conform to the "binary" format",
            },
          ],
        },
        "error": "Bad Request",
        "message": "Webhook body validation failed",
        "statusCode": 400,
      }
    `);
  });

  it('should handle webhook calls', async () => {
    const res = await request.post(
      `/api/apps/${app.id}/webhooks/createRecord`,
      { foo: 'bar' },
      { headers: { Authorization: `Bearer ${createSecret.secret.toString('hex')}` } },
    );
    expect(res.status).toBe(200);
    expect(res.data).toStrictEqual(
      expect.objectContaining({
        id: 1,
        foo: 'bar',
      }),
    );
    const { Resource } = await getAppDB(app.id);
    const resource = (await Resource.findOne())!;
    expect(resource.toJSON()).toStrictEqual(
      expect.objectContaining({
        id: 1,
        foo: 'bar',
      }),
    );
  });

  it('should keep the webhook body out of the log', async () => {
    const logs = (['error', 'warn', 'info'] as const).map((level) => vi.spyOn(logger, level));

    const res = await request.post(
      `/api/apps/${app.id}/webhooks/createRecord`,
      { foo: 'Jane Doe, born 1970-01-01' },
      { headers: { Authorization: `Bearer ${createSecret.secret.toString('hex')}` } },
    );

    expect(res.status).toBe(200);
    expect(JSON.stringify(logs.map((log) => log.mock.calls))).not.toContain('Jane Doe');
  });

  it('should handle webhook calls with files', async () => {
    const res = await request.post(
      `/api/apps/${app.id}/webhooks/createRecord`,
      createFormData({
        foo: 'bar',
        pdf: createFixtureStream('sample.pdf'),
        xml: createFixtureStream('note.xml'),
      }),
      { headers: { Authorization: `Bearer ${createSecret.secret.toString('hex')}` } },
    );
    expect(res.status).toBe(200);
    expect(res.data).toStrictEqual(
      expect.objectContaining({
        id: 1,
        foo: 'bar',
        pdf: expect.stringMatching(/^[0-f]{8}(?:-[0-f]{4}){3}-[0-f]{12}$/),
        xml: expect.stringMatching(/^[0-f]{8}(?:-[0-f]{4}){3}-[0-f]{12}$/),
      }),
    );
    const { Resource } = await getAppDB(app.id);
    const resource = (await Resource.findOne())!;
    expect(resource.toJSON()).toStrictEqual(
      expect.objectContaining({
        id: 1,
        foo: 'bar',
        pdf: expect.stringMatching(/^[0-f]{8}(?:-[0-f]{4}){3}-[0-f]{12}$/),
        xml: expect.stringMatching(/^[0-f]{8}(?:-[0-f]{4}){3}-[0-f]{12}$/),
      }),
    );

    const res2 = await request.post(
      `/api/apps/${app.id}/webhooks/patchFirstRecord`,
      createFormData({
        foo: 'baz',
        pdf: createFixtureStream('note.xml'),
      }),
      { headers: { Authorization: `Bearer ${patchSecret.secret.toString('hex')}` } },
    );
    expect(res2.status).toBe(200);
    expect(res2.data).toStrictEqual(
      expect.objectContaining({
        id: 1,
        foo: 'baz',
        pdf: expect.stringMatching(/^[0-f]{8}(?:-[0-f]{4}){3}-[0-f]{12}$/),
      }),
    );

    await resource.reload();
    expect(resource.toJSON()).toStrictEqual(
      expect.objectContaining({
        foo: 'baz',
        pdf: expect.stringMatching(/^[0-f]{8}(?:-[0-f]{4}){3}-[0-f]{12}$/),
      }),
    );
    expect(resource.data.xml).toBeUndefined();

    const res3 = await request.post(
      `/api/apps/${app.id}/webhooks/updateFirstRecord`,
      createFormData({
        foo: 'bam',
        pdf: createFixtureStream('note.xml'),
        xml: createFixtureStream('note.xml'),
      }),
      { headers: { Authorization: `Bearer ${updateSecret.secret.toString('hex')}` } },
    );
    expect(res3.status).toBe(200);
    expect(res3.data).toStrictEqual(
      expect.objectContaining({
        id: 1,
        foo: 'bam',
        pdf: expect.stringMatching(/^[0-f]{8}(?:-[0-f]{4}){3}-[0-f]{12}$/),
        xml: expect.stringMatching(/^[0-f]{8}(?:-[0-f]{4}){3}-[0-f]{12}$/),
      }),
    );

    await resource.reload();
    expect(resource.toJSON()).toStrictEqual(
      expect.objectContaining({
        foo: 'bam',
        pdf: expect.stringMatching(/^[0-f]{8}(?:-[0-f]{4}){3}-[0-f]{12}$/),
        xml: expect.stringMatching(/^[0-f]{8}(?:-[0-f]{4}){3}-[0-f]{12}$/),
      }),
    );
  });

  it('should handle webhook calls with nested files', async () => {
    const res = await request.post(
      `/api/apps/${app.id}/webhooks/submitNestedFiles`,
      createFormData({
        assets: [createFixtureStream('sample.pdf'), createFixtureStream('10x50.png')],
        resource: {
          itemId: 123,
          metadata: {
            attachment: '0',
            category: 'Example category',
            count: 10,
            image: '1',
            reference: '0',
          },
        },
      }),
    );

    expect(res.status).toBe(200);
    expect(res.data).toStrictEqual({
      itemId: 123,
      metadata: {
        attachment: expect.objectContaining({
          filename: expect.any(String),
          mime: expect.any(String),
          path: expect.any(String),
        }),
        category: 'Example category',
        count: 10,
        image: expect.objectContaining({
          filename: expect.any(String),
          mime: expect.any(String),
          path: expect.any(String),
        }),
        reference: '0',
      },
    });
  });

  it('should page resource.query webhook results using $top and $skip', async () => {
    const { Resource } = await getAppDB(app.id);
    for (const foo of ['c', 'a', 'e', 'b', 'd']) {
      await Resource.create({ type: 'record', data: { foo } });
    }

    const res = await request.post(`/api/apps/${app.id}/webhooks/queryRecords`, {
      skip: 1,
      top: 3,
    });

    expect(res.status).toBe(200);
    expect(res.data).toStrictEqual([
      expect.objectContaining({ foo: 'b' }),
      expect.objectContaining({ foo: 'c' }),
      expect.objectContaining({ foo: 'd' }),
    ]);
  });
});

describe('callAppWebhook permissions', () => {
  let appWithSecurity: App;
  let appWithGuestWebhookPermission: App;
  let createSecretForSecurityApp: AppWebhookSecret;

  beforeAll(async () => {
    vi.useFakeTimers();
    setArgv(argv);
    const server = await createServer();
    await setTestApp(server);
  });

  beforeEach(async () => {
    user = await createTestUser();

    organization = await Organization.create({
      id: 'testorganization',
      name: 'Test Organization',
    });

    await OrganizationMember.create({
      OrganizationId: organization.id,
      UserId: user.id,
      role: PredefinedOrganizationRole.Owner,
    });

    // App with security but NO guest webhook permission
    appWithSecurity = await App.create({
      path: 'app-with-security',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
      definition: {
        name: 'App With Security',
        defaultPage: 'Test Page',
        security: {
          default: { role: 'User' },
          roles: {
            User: {
              permissions: [
                '$webhook:createRecord:invoke',
                '$webhook:patchFirstRecord:invoke',
                '$webhook:createThenPatchRecord:invoke',
              ],
            },
          },
          // Guest has NO webhook permissions
        },
        resources: {
          record: {
            schema: {
              type: 'object',
              additionalProperties: false,
              properties: {
                foo: { type: 'string' },
                pdf: { type: 'string', format: 'binary' },
                xml: { type: 'string', format: 'binary' },
              },
            },
          },
        },
        webhooks: {
          createRecord: {
            schema: {
              type: 'object',
              additionalProperties: false,
              required: ['foo'],
              properties: {
                foo: { type: 'string' },
              },
            },
            action: {
              type: 'resource.create',
              resource: 'record',
            },
          },
          patchFirstRecord: {
            schema: {
              type: 'object',
              additionalProperties: false,
              required: ['foo'],
              properties: {
                foo: { type: 'string' },
                pdf: { type: 'string', format: 'binary' },
                xml: { type: 'string', format: 'binary' },
              },
            },
            action: {
              type: 'resource.query',
              resource: 'record',
              onSuccess: {
                remapBefore: [
                  {
                    'object.from': {
                      id: [{ prop: 0 }, { prop: 'id' }],
                      foo: [{ history: 0 }, { prop: 'foo' }],
                      pdf: [{ history: 0 }, { prop: 'pdf' }],
                      xml: [{ history: 0 }, { prop: 'xml' }],
                    },
                  },
                ],
                type: 'resource.patch',
                resource: 'record',
              },
            },
          },
          createThenPatchRecord: {
            schema: {
              type: 'object',
              additionalProperties: false,
              required: ['foo', 'fooPatched'],
              properties: {
                foo: { type: 'string' },
                fooPatched: { type: 'string' },
              },
            },
            action: {
              type: 'resource.create',
              resource: 'record',
              body: {
                'object.from': {
                  foo: { prop: 'foo' },
                },
              },
              onSuccess: {
                remapBefore: {
                  'object.from': {
                    id: { prop: 'id' },
                    foo: [{ history: 0 }, { prop: 'fooPatched' }],
                  },
                },
                type: 'resource.patch',
                resource: 'record',
              },
            },
          },
        },
      },
    });

    // App with guest webhook permission
    appWithGuestWebhookPermission = await App.create({
      path: 'app-with-guest-permission',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
      definition: {
        name: 'App With Guest Permission',
        defaultPage: 'Test Page',
        security: {
          default: { role: 'User' },
          guest: {
            permissions: ['$webhook:createRecord:invoke'],
          },
          roles: {
            User: {
              permissions: [],
            },
          },
        },
        resources: {
          record: {
            schema: {
              type: 'object',
              additionalProperties: false,
              properties: {
                foo: { type: 'string' },
              },
            },
          },
        },
        webhooks: {
          createRecord: {
            schema: {
              type: 'object',
              additionalProperties: false,
              required: ['foo'],
              properties: {
                foo: { type: 'string' },
              },
            },
            action: {
              type: 'resource.create',
              resource: 'record',
            },
          },
        },
      },
    });

    const { AppWebhookSecret } = await getAppDB(appWithSecurity.id);
    createSecretForSecurityApp = await AppWebhookSecret.create({
      webhookName: 'createRecord',
      secret: encrypt(randomBytes(40).toString('hex'), aesSecret),
    });
  });

  it('should reject unauthenticated requests when guest has no webhook permission', async () => {
    unauthorize();
    const res = await request.post(`/api/apps/${appWithSecurity.id}/webhooks/createRecord`, {
      foo: 'bar',
    });

    expect(res).toMatchInlineSnapshot(`
      HTTP/1.1 403 Forbidden
      Content-Type: application/json; charset=utf-8

      {
        "error": "Forbidden",
        "message": "Guest does not have sufficient app permissions.",
        "statusCode": 403,
      }
    `);
  });

  it('allows AppManagers to invoke a named webhook through Studio', async () => {
    await OrganizationMember.update({ role: 'AppManager' }, { where: { UserId: user.id } });
    authorizeStudio(user);
    const response = await request.post(`/api/apps/${appWithSecurity.id}/webhooks/createRecord`, {
      foo: 'staff',
    });
    expect(response).toMatchObject({ status: 200, data: { foo: 'staff' } });
  });

  it('allows personal CLI credentials with app write scope to invoke a named webhook', async () => {
    await authorizeClientCredentials('apps:write', user);
    const response = await request.post(`/api/apps/${appWithSecurity.id}/webhooks/createRecord`, {
      foo: 'cli',
    });
    expect(response).toMatchObject({ status: 200, data: { foo: 'cli' } });
  });

  it.each(['Member', 'AppContentsExplorer', 'AppMemberManager'])(
    'does not let a %s invoke a protected webhook',
    async (role) => {
      await OrganizationMember.update({ role }, { where: { UserId: user.id } });
      authorizeStudio(user);
      const response = await request.post(`/api/apps/${appWithSecurity.id}/webhooks/createRecord`, {
        foo: 'denied',
      });
      expect(response.status).toBe(403);
    },
  );

  it('does not reuse another organization AppManager grant for webhook invocation', async () => {
    await OrganizationMember.destroy({ where: { UserId: user.id } });
    await Organization.create({ id: 'other' });
    await OrganizationMember.create({
      OrganizationId: 'other',
      UserId: user.id,
      role: 'AppManager',
    });
    authorizeStudio(user);
    const response = await request.post(`/api/apps/${appWithSecurity.id}/webhooks/createRecord`, {
      foo: 'denied',
    });
    expect(response.status).toBe(403);
  });

  it('does not let an ordinary Studio login bypass organization SSO for webhooks', async () => {
    await applyOrganizationSsoConfiguration(
      organization.id,
      {
        issuer: 'https://identity.example.com/realms/staff',
        clientId: 'appsemble',
        clientSecret: 'secret',
        name: 'Staff',
        scope: 'openid email profile',
        groupClaim: 'groups',
        roleMappings: [],
        policy: 'required',
        allowedLoginMethods: ['password', 'oidc'],
      },
      'deployment',
    );
    const login = await request.post(
      '/api/auth/email/login',
      {},
      { auth: { username: user.primaryEmail!, password: 'testpassword' } },
    );
    request.defaults.headers.common.authorization = `Bearer ${login.data.access_token}`;
    const response = await request.post(`/api/apps/${appWithSecurity.id}/webhooks/createRecord`, {
      foo: 'denied',
    });
    expect(response.status).toBe(403);
  });

  it('should allow unauthenticated requests when guest has webhook permission', async () => {
    unauthorize();
    const res = await request.post(
      `/api/apps/${appWithGuestWebhookPermission.id}/webhooks/createRecord`,
      { foo: 'bar' },
    );

    expect(res.status).toBe(200);
    expect(res.data).toStrictEqual(
      expect.objectContaining({
        foo: 'bar',
        id: 1,
      }),
    );

    const { Resource } = await getAppDB(appWithGuestWebhookPermission.id);
    const resource = (await Resource.findOne())!;
    expect(resource.toJSON()).toStrictEqual(
      expect.objectContaining({
        id: 1,
        foo: 'bar',
      }),
    );
  });

  it('should reject app member requests when member role has no webhook permission', async () => {
    // Create app member with 'User' role that has no webhook permissions
    const appMember = await createTestAppMember(
      appWithGuestWebhookPermission.id,
      'member@example.com',
      PredefinedAppRole.Member,
    );
    authorizeAppMember(appWithGuestWebhookPermission, appMember);

    const res = await request.post(
      `/api/apps/${appWithGuestWebhookPermission.id}/webhooks/createRecord`,
      { foo: 'bar' },
    );

    expect(res).toMatchInlineSnapshot(`
      HTTP/1.1 403 Forbidden
      Content-Type: application/json; charset=utf-8

      {
        "error": "Forbidden",
        "message": "App member does not have sufficient app permissions.",
        "statusCode": 403,
      }
    `);
  });

  it('should allow app member requests when member role has webhook permission', async () => {
    // Create app member with 'User' role that HAS webhook permissions
    const appMember = await createTestAppMember(
      appWithSecurity.id,
      'member@example.com',
      'User' as PredefinedAppRole,
    );
    authorizeAppMember(appWithSecurity, appMember);

    const res = await request.post(`/api/apps/${appWithSecurity.id}/webhooks/createRecord`, {
      foo: 'bar',
    });

    expect(res.status).toBe(200);
    expect(res.data).toStrictEqual(
      expect.objectContaining({
        foo: 'bar',
        id: 1,
      }),
    );

    const { Resource } = await getAppDB(appWithSecurity.id);
    const resource = (await Resource.findOne())!;
    expect(resource.toJSON()).toStrictEqual(
      expect.objectContaining({
        id: 1,
        foo: 'bar',
      }),
    );
  });

  it('should allow app member requests to run resource.create webhook actions with multipart bodies', async () => {
    const appMember = await createTestAppMember(
      appWithSecurity.id,
      'member@example.com',
      'User' as PredefinedAppRole,
    );
    authorizeAppMember(appWithSecurity, appMember);

    const res = await request.post(
      `/api/apps/${appWithSecurity.id}/webhooks/createRecord`,
      createFormData({
        foo: 'multipart-create',
      }),
    );

    expect(res.status).toBe(200);
    expect(res.data).toStrictEqual(
      expect.objectContaining({
        foo: 'multipart-create',
        id: 1,
      }),
    );
  });

  it('should allow app member requests to run resource.patch webhook actions with multipart bodies', async () => {
    const appMember = await createTestAppMember(
      appWithSecurity.id,
      'member@example.com',
      'User' as PredefinedAppRole,
    );
    authorizeAppMember(appWithSecurity, appMember);

    const createResponse = await request.post(
      `/api/apps/${appWithSecurity.id}/webhooks/createRecord`,
      {
        foo: 'before-patch',
      },
    );
    expect(createResponse.status).toBe(200);

    const patchResponse = await request.post(
      `/api/apps/${appWithSecurity.id}/webhooks/patchFirstRecord`,
      createFormData({
        foo: 'after-patch',
        pdf: createFixtureStream('note.xml'),
      }),
    );

    expect(patchResponse.status).toBe(200);
    expect(patchResponse.data).toStrictEqual(
      expect.objectContaining({
        id: 1,
        foo: 'after-patch',
        pdf: expect.stringMatching(/^[0-f]{8}(?:-[0-f]{4}){3}-[0-f]{12}$/),
      }),
    );

    const { Resource } = await getAppDB(appWithSecurity.id);
    const resource = (await Resource.findOne())!;
    expect(resource.toJSON()).toStrictEqual(
      expect.objectContaining({
        id: 1,
        foo: 'after-patch',
        pdf: expect.stringMatching(/^[0-f]{8}(?:-[0-f]{4}){3}-[0-f]{12}$/),
      }),
    );
  });

  it('should allow chaining resource.create and resource.patch in one webhook invocation', async () => {
    const appMember = await createTestAppMember(
      appWithSecurity.id,
      'member@example.com',
      'User' as PredefinedAppRole,
    );
    authorizeAppMember(appWithSecurity, appMember);

    const response = await request.post(
      `/api/apps/${appWithSecurity.id}/webhooks/createThenPatchRecord`,
      {
        foo: 'before-chain-patch',
        fooPatched: 'after-chain-patch',
      },
    );

    expect(response.status).toBe(200);
    expect(response.data).toStrictEqual(
      expect.objectContaining({
        id: 1,
        foo: 'after-chain-patch',
      }),
    );

    const { Resource } = await getAppDB(appWithSecurity.id);
    const resource = (await Resource.findOne())!;
    expect(resource.toJSON()).toStrictEqual(
      expect.objectContaining({
        id: 1,
        foo: 'after-chain-patch',
      }),
    );
  });

  it('should always allow webhook secret authentication regardless of permissions', async () => {
    // Even though guest has no permission, webhook secret should bypass all checks
    const res = await request.post(
      `/api/apps/${appWithSecurity.id}/webhooks/createRecord`,
      { foo: 'bar' },
      { headers: { Authorization: `Bearer ${createSecretForSecurityApp.secret.toString('hex')}` } },
    );

    expect(res.status).toBe(200);
    expect(res.data).toStrictEqual(
      expect.objectContaining({
        foo: 'bar',
        id: 1,
      }),
    );
  });

  it('should return the action result in the response body', async () => {
    const res = await request.post(
      `/api/apps/${appWithSecurity.id}/webhooks/createRecord`,
      { foo: 'test-result' },
      { headers: { Authorization: `Bearer ${createSecretForSecurityApp.secret.toString('hex')}` } },
    );

    expect(res.status).toBe(200);
    // Resource.create returns the full resource with metadata
    expect(res.data).toStrictEqual(
      expect.objectContaining({
        foo: 'test-result',
        id: expect.any(Number),
      }),
    );
  });
});

describe('callAppWebhook email', () => {
  it('should send an email action through the app’s own SMTP server', async () => {
    vi.useRealTimers();
    const serverSmtp = await receiveEmail();
    const appSmtp = await receiveEmail();
    setArgv({
      ...argv,
      smtpHost: '127.0.0.1',
      smtpPort: serverSmtp.port,
      smtpFrom: 'a@example.com',
    });
    const server = await createServer();
    await setTestApp(server);
    onTestFinished(() => server.context.mailer.transport.close());
    await Organization.create({ id: 'testorganization' });
    const emailApp = await App.create({
      path: 'permits',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: 'testorganization',
      emailHost: '127.0.0.1',
      emailPort: appSmtp.port,
      emailSecure: false,
      emailUser: 'permits@example.com',
      emailPassword: encrypt('secret', aesSecret),
      definition: {
        name: 'Permits',
        defaultPage: 'Test Page',
        webhooks: {
          notify: {
            schema: { type: 'object' },
            action: {
              type: 'email',
              to: 'resident@example.com',
              subject: 'Your permit',
              body: 'Your permit is ready.',
            },
          },
        },
      },
    });

    const response = await request.post(`/api/apps/${emailApp.id}/webhooks/notify`, {});

    expect(response.status).toBe(200);
    expect(appSmtp.mailFrom).toStrictEqual(['permits@example.com']);
    expect(appSmtp.message).toContain('Subject: Your permit');
    expect(serverSmtp.message).toBe('');
  });

  it('should name an email action after the app’s email name', async () => {
    vi.useRealTimers();
    const smtp = await receiveEmail();
    setArgv({
      ...argv,
      smtpHost: '127.0.0.1',
      smtpPort: smtp.port,
      smtpFrom: 'noreply@example.com',
    });
    const server = await createServer();
    await setTestApp(server);
    onTestFinished(() => server.context.mailer.transport.close());
    await Organization.create({ id: 'testorganization' });
    const emailApp = await App.create({
      path: 'permits',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: 'testorganization',
      emailName: 'Permit desk',
      definition: {
        name: 'Permits',
        defaultPage: 'Test Page',
        webhooks: {
          notify: {
            schema: { type: 'object' },
            action: {
              type: 'email',
              to: 'resident@example.com',
              subject: 'Your permit',
              body: 'Your permit is ready.',
            },
          },
        },
      },
    });

    const response = await request.post(`/api/apps/${emailApp.id}/webhooks/notify`, {});

    expect(response.status).toBe(200);
    expect(smtp.message).toContain('From: Permit desk <noreply@example.com>');
  });
});
