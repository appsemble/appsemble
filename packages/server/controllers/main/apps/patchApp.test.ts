import { type ResourceDefinition } from '@appsemble/lang-sdk';
import { createFixtureStream, createFormData, getS3FileBuffer } from '@appsemble/node-utils';
import {
  type App as AppType,
  PredefinedOrganizationRole,
  SubscriptionPlanType,
} from '@appsemble/types';
import { request, setTestApp } from 'axios-test-instance';
import { compare, hash } from 'bcrypt';
import stripIndent from 'strip-indent';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  App,
  AppBuildSnapshot,
  AppMessages,
  AppSnapshot,
  BlockAsset,
  BlockVersion,
  DeploymentAppSetting,
  getAppDB,
  Organization,
  OrganizationMember,
  OrganizationSubscription,
  type User,
} from '../../../models/index.js';
import { setArgv } from '../../../utils/argv.js';
import { createServer } from '../../../utils/createServer.js';
import { decrypt, encrypt } from '../../../utils/crypto.js';
import { findAppMemberByRole } from '../../../utils/appMember.js';
import {
  getResourceUniqueIndexName,
  syncResourceUniqueIndexes,
} from '../../../utils/resourceUniqueIndexes.js';
import { resourcePartitionName } from '../../../utils/resourcePartition.js';
import { authorizeStudio, createTestUser } from '../../../utils/test/authorization.js';

let organization: Organization;
let user: User;

const argv = {
  host: 'http://localhost',
  secret: 'test',
  aesSecret: 'testSecret',
};

describe('patchApp', () => {
  beforeAll(async () => {
    vi.useFakeTimers();
    setArgv(argv);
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
    await OrganizationMember.create({
      OrganizationId: organization.id,
      UserId: user.id,
      role: PredefinedOrganizationRole.Owner,
    });

    await Organization.create({ id: 'appsemble', name: 'Appsemble' });

    const blockVersion = await BlockVersion.create({
      name: 'test',
      OrganizationId: 'appsemble',
      version: '0.0.0',
      parameters: {
        type: 'object',
        properties: {
          foo: {
            type: 'number',
          },
        },
      },
    });

    await BlockAsset.bulkCreate([
      {
        BlockVersionId: blockVersion.id,
        OrganizationId: 'appsemble',
        filename: 'test.css',
        content: Buffer.from(''),
      },
      {
        BlockVersionId: blockVersion.id,
        OrganizationId: 'appsemble',
        filename: 'test.js',
        content: Buffer.from(''),
      },
    ]);
  });

  afterAll(() => {
    vi.useRealTimers();
  });

  it('should update an app', async () => {
    const app = await App.create(
      {
        definition: { name: 'Test App', defaultPage: 'Test Page' },
        path: 'test-app',
        vapidPublicKey: 'a',
        vapidPrivateKey: 'b',
        OrganizationId: organization.id,
      },
      { raw: true },
    );

    authorizeStudio();
    const response = await request.patch(
      `/api/apps/${app.id}`,
      createFormData({
        visibility: 'private',
        yaml: stripIndent(`
          name: Foobar
          defaultPage: Test Page
          pages:
            - name: Test Page
              blocks:
                - type: test
                  version: 0.0.0
        `),
      }),
    );

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      {
        "$created": "1970-01-01T00:00:00.000Z",
        "$updated": "1970-01-01T00:00:00.000Z",
        "OrganizationId": "testorganization",
        "OrganizationName": "Test Organization",
        "controllerCode": null,
        "controllerImplementations": null,
        "definition": {
          "defaultPage": "Test Page",
          "name": "Foobar",
          "pages": [
            {
              "blocks": [
                {
                  "type": "test",
                  "version": "0.0.0",
                },
              ],
              "name": "Test Page",
            },
          ],
        },
        "demoMode": false,
        "displayAppMemberName": false,
        "displayInstallationPrompt": false,
        "domain": null,
        "emailName": null,
        "enableSelfRegistration": true,
        "enableUnsecuredServiceSecrets": false,
        "googleAnalyticsID": null,
        "hasIcon": false,
        "hasMaskableIcon": false,
        "iconBackground": "#ffffff",
        "iconUrl": null,
        "id": 1,
        "locked": "unlocked",
        "metaPixelID": null,
        "msClarityID": null,
        "path": "test-app",
        "screenshotUrls": [],
        "sentryDsn": null,
        "sentryEnvironment": null,
        "showAppDefinition": false,
        "showAppsembleLogin": false,
        "showAppsembleOAuth2Login": true,
        "skipGroupInvites": false,
        "supportedLanguages": null,
        "template": false,
        "totp": "disabled",
        "version": 1,
        "visibility": "private",
        "yaml": "
      name: Foobar
      defaultPage: Test Page
      pages:
        - name: Test Page
          blocks:
            - type: test
              version: 0.0.0
              ",
      }
    `);

    const latestSnapshot = await AppSnapshot.findOne({
      include: [{ model: AppBuildSnapshot }],
      order: [['created', 'DESC']],
      where: { AppId: app.id },
    });

    expect(latestSnapshot?.AppBuildSnapshot?.buildManifestJson).toStrictEqual({
      version: 1,
      blockManifests: [
        {
          actions: null,
          events: null,
          files: ['test.css', 'test.js'],
          layout: null,
          name: '@appsemble/test',
          version: '0.0.0',
        },
      ],
    });
  });

  it('should reject a non-string yaml field with a 400', async () => {
    const app = await App.create({
      definition: { name: 'Test App', defaultPage: 'Test Page' },
      path: 'test-app',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
    });

    authorizeStudio();
    // A yaml part uploaded as a file arrives as a non-string in the request body.
    const response = await request.patch(
      `/api/apps/${app.id}`,
      createFormData({ yaml: createFixtureStream('10x50.png') }),
    );

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 400 Bad Request
      Content-Type: application/json; charset=utf-8

      {
        "errors": [
          {
            "argument": "text",
            "instance": {
              "yaml": "",
            },
            "message": "must be sent as text, not as a file",
            "name": "format",
            "path": [
              "yaml",
            ],
            "property": "instance.yaml",
            "schema": {},
            "stack": "instance must be sent as text, not as a file",
          },
        ],
        "message": "Invalid content types found",
      }
    `);
  });

  it.each(['icon', 'maskableIcon'])('should refuse an %s that is not an image', async (field) => {
    const app = await App.create({
      definition: { name: 'Test App', defaultPage: 'Test Page' },
      path: 'test-app',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
    });
    const form = createFormData({});
    form.append(field, Buffer.from('not an image'), { filename: 'icon.png' });

    authorizeStudio();
    const response = await request.patch(`/api/apps/${app.id}`, form);

    expect(response).toMatchObject({
      status: 400,
      data: { message: 'Image uploads must contain a valid image' },
    });
  });

  it('should update the supportedLanguages of an app', async () => {
    const app = await App.create({
      definition: {
        name: 'Test app',
        defaultPage: 'Test Page',
      },
      path: 'test-app',
      supportedLanguages: ['en'],
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
    });
    authorizeStudio();
    const { data, status } = await request.patch<AppType>(
      `/api/apps/${app.id}`,
      createFormData({
        supportedLanguages: JSON.stringify(['en', 'nl']),
      }),
    );
    expect(status).toBe(200);
    expect(data.supportedLanguages).toStrictEqual(['en', 'nl']);
  });

  it('should password protect an app without returning the password hash', async () => {
    const app = await App.create({
      definition: { name: 'Test app', defaultPage: 'Test Page' },
      path: 'test-app',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
    });
    authorizeStudio();

    const { data } = await request.patch<AppType>(
      `/api/apps/${app.id}`,
      createFormData({ password: 'open sesame' }),
    );

    await app.reload();
    expect(data.passwordProtected).toBe(true);
    expect(JSON.stringify(data)).not.toContain(app.password);
    expect(await compare('open sesame', app.password!)).toBe(true);
  });

  it.each([
    ['ascii', 'a'.repeat(73)],
    ['Unicode', 'é'.repeat(37)],
  ])('should reject %s passwords that bcrypt would truncate', async (encoding, password) => {
    const app = await App.create({
      definition: { name: 'Test app', defaultPage: 'Test Page' },
      path: 'test-app',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
    });
    authorizeStudio();

    const response = await request.patch(`/api/apps/${app.id}`, createFormData({ password }));

    await app.reload();
    expect([response.status, app.password]).toStrictEqual([400, null]);
  });

  it('should turn password protection off with an empty password', async () => {
    const app = await App.create({
      definition: { name: 'Test app', defaultPage: 'Test Page' },
      path: 'test-app',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
      password: await hash('open sesame', 10),
    });
    authorizeStudio();

    await request.patch(`/api/apps/${app.id}`, createFormData({ password: '' }));

    await app.reload();
    expect(app.password).toBeNull();
  });

  it('should keep only the latest build snapshot after repeated app definition updates', async () => {
    const app = await App.create({
      definition: {
        name: 'Test app',
        defaultPage: 'Test Page',
      },
      path: 'test-app',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
    });

    authorizeStudio();

    for (const name of ['Foobar', 'Barbaz']) {
      const response = await request.patch(
        `/api/apps/${app.id}`,
        createFormData({
          yaml: stripIndent(`
            name: ${name}
            defaultPage: Test Page
            pages:
              - name: Test Page
                blocks:
                  - type: test
                    version: 0.0.0
          `),
        }),
      );

      expect(response.status).toBe(200);
    }

    const snapshots = await AppSnapshot.findAll({
      include: [{ model: AppBuildSnapshot, required: false }],
      order: [['id', 'ASC']],
      where: { AppId: app.id },
    });

    expect(snapshots).toHaveLength(2);
    expect(
      snapshots.map(({ AppBuildSnapshot: buildSnapshot }) => Boolean(buildSnapshot)),
    ).toStrictEqual([false, true]);
    expect(snapshots[1].AppBuildSnapshot?.buildManifestJson).toStrictEqual({
      version: 1,
      blockManifests: [
        {
          actions: null,
          events: null,
          files: ['test.css', 'test.js'],
          layout: null,
          name: '@appsemble/test',
          version: '0.0.0',
        },
      ],
    });
  });

  it.each([
    { scenario: 'positioning gets enabled', positioning: undefined },
    // Importing an app or creating one from a template stores resources without a position.
    { scenario: 'they were imported into a positioned type', positioning: true },
  ])('should assign positions to resources without one when $scenario', async ({ positioning }) => {
    const app = await App.create({
      definition: {
        name: 'Test app',
        defaultPage: 'Test Page',
        resources: {
          testResource: {
            positioning,
            schema: { type: 'object', properties: { foo: { type: 'string' } } },
          },
        },
      },
      path: 'test-app',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
    });

    const { Resource } = await getAppDB(app.id);
    await Resource.bulkCreate(
      Array.from(Array.from({ length: 10 }).keys()).map((entry) => ({
        type: 'testResource',
        data: { foo: `bar ${entry}` },
      })),
    );
    authorizeStudio(user);
    const { status } = await request.patch(
      `/api/apps/${app.id}`,
      createFormData({
        yaml: stripIndent(`
          name: Test App
          defaultPage: Test Page
          pages:
            - name: Test Page
              blocks:
                - type: test
                  version: 0.0.0
          resources:
            testResource:
              schema:
                additionalProperties: false
                type: object
                properties:
                  foo:
                    type: string
              positioning: true
        `),
      }),
    );
    expect(status).toBe(200);
    // Patching an app replaces its app database instance and closes the old one once idle.
    const appDB = await getAppDB(app.id);
    const resources = (
      await appDB.Resource.findAll({
        attributes: ['id', 'Position', 'type'],
        where: {
          type: 'testResource',
        },
      })
    ).map((resource) => resource.dataValues);
    expect(resources).toMatchObject(
      [...Array.from({ length: 10 }).keys()].map((i) => ({
        id: i + 1,
        Position: String((i + 1) * 10),
        type: 'testResource',
      })),
    );

    await expect(
      appDB.Resource.create({
        type: 'testResource',
        data: { foo: 'duplicate position' },
        Position: 10,
      }),
    ).rejects.toMatchObject({ parent: { code: '23505' } });
  });

  it('should renumber existing positions per ordering group when enforceOrderingGroupByFields is added', async () => {
    const app = await App.create({
      definition: {
        name: 'Test app',
        defaultPage: 'Test Page',
        resources: {
          testResource: {
            positioning: true,
            schema: {
              type: 'object',
              properties: { foo: { type: 'string' }, numericFoo: { type: 'number' } },
            },
          },
        },
      },
      path: 'test-app',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
    });

    const { Resource } = await getAppDB(app.id);
    await Resource.bulkCreate(
      Array.from(Array.from({ length: 10 }).keys()).map((entry) => ({
        type: 'testResource',
        data: { foo: `bar ${entry}`, numericFoo: entry % 2 === 0 ? 0 : entry },
        Position: (entry + 1) * 10,
      })),
    );
    authorizeStudio(user);
    const { status } = await request.patch(
      `/api/apps/${app.id}`,
      createFormData({
        yaml: stripIndent(`
          name: Test App
          defaultPage: Test Page
          pages:
            - name: Test Page
              blocks:
                - type: test
                  version: 0.0.0
          resources:
            testResource:
              schema:
                additionalProperties: false
                type: object
                properties:
                  foo:
                    type: string
              positioning: true
              enforceOrderingGroupByFields: ['numericFoo']
        `),
      }),
    );
    expect(status).toBe(200);
    // Patching an app replaces its app database instance and closes the old one once idle.
    const appDB = await getAppDB(app.id);

    const resources = (
      await appDB.Resource.findAll({
        attributes: ['data', 'Position'],
        where: {
          type: 'testResource',
        },
      })
    ).map((resource) => resource.dataValues);

    const positionsByOrderingGroup = new Map<number, string[]>();
    for (const { data, Position } of resources) {
      positionsByOrderingGroup.set(data.numericFoo, [
        ...(positionsByOrderingGroup.get(data.numericFoo) ?? []),
        Position,
      ]);
    }
    expect(
      (positionsByOrderingGroup.get(0) ?? []).sort((a, b) => Number(a) - Number(b)),
    ).toStrictEqual(['10', '20', '30', '40', '50']);
    for (const orderingGroup of [1, 3, 5, 7, 9]) {
      expect(positionsByOrderingGroup.get(orderingGroup)).toStrictEqual(['10']);
    }
  });

  it('should keep the positions and update times of resources when the ordering is unchanged', async () => {
    const app = await App.create({
      definition: { name: 'Test app', defaultPage: 'Test Page', resources: {} },
      path: 'test-app',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
    });
    const yaml = stripIndent(`
      name: Test App
      defaultPage: Test Page
      pages:
        - name: Test Page
          blocks:
            - type: test
              version: 0.0.0
      resources:
        testResource:
          schema:
            additionalProperties: false
            type: object
            properties:
              foo:
                type: string
          positioning: true
    `);
    authorizeStudio(user);
    const { status: firstStatus } = await request.patch(
      `/api/apps/${app.id}`,
      createFormData({ yaml }),
    );
    expect(firstStatus).toBe(200);

    const { Resource } = await getAppDB(app.id);
    // The second resource was moved above the first one.
    await Resource.bulkCreate([
      { type: 'testResource', data: { foo: 'a' }, Position: 10 },
      { type: 'testResource', data: { foo: 'b' }, Position: 5 },
    ]);
    const findResources = async (): Promise<Record<string, unknown>[]> => {
      // Patching an app replaces its app database instance and closes the old one once idle.
      const appDB = await getAppDB(app.id);
      const found = await appDB.Resource.findAll({
        attributes: ['id', 'Position', 'updated'],
        order: [['id', 'ASC']],
      });
      return found.map((resource) => resource.dataValues);
    };
    const resources = await findResources();

    const { status } = await request.patch(`/api/apps/${app.id}`, createFormData({ yaml }));
    expect(status).toBe(200);
    expect(await findResources()).toStrictEqual(resources);
  });

  it('should scope positions to the ordering group after enforceOrderingGroupByFields is added', async () => {
    const app = await App.create({
      definition: {
        name: 'Test app',
        defaultPage: 'Test Page',
        resources: {},
      },
      path: 'test-app',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
    });

    const definitionYaml = (orderingGroup: string): string =>
      stripIndent(`
        name: Test App
        defaultPage: Test Page
        pages:
          - name: Test Page
            blocks:
              - type: test
                version: 0.0.0
        resources:
          testResource:
            schema:
              additionalProperties: false
              type: object
              properties:
                foo:
                  type: string
                groupField:
                  type: string
            positioning: true${orderingGroup}
          ungroupedResource:
            schema:
              additionalProperties: false
              type: object
              properties:
                foo:
                  type: string
            positioning: true
      `);
    const ungroupedYaml = definitionYaml('');
    const groupedYaml = definitionYaml('\n            enforceOrderingGroupByFields: [groupField]');

    authorizeStudio(user);
    // The type is first published without an ordering group, then gains one.
    const { status: firstStatus } = await request.patch(
      `/api/apps/${app.id}`,
      createFormData({ yaml: ungroupedYaml }),
    );
    expect(firstStatus).toBe(200);
    const { status } = await request.patch(
      `/api/apps/${app.id}`,
      createFormData({ yaml: groupedYaml }),
    );
    expect(status).toBe(200);

    const { Resource } = await getAppDB(app.id);
    await Resource.create({ type: 'testResource', data: { groupField: 'a' }, Position: 10 });

    // A different ordering group numbers its own positions from the start.
    expect(
      await Resource.create({ type: 'testResource', data: { groupField: 'b' }, Position: 10 }),
    ).toMatchObject({ Position: '10' });

    // The same ordering group still may not reuse a position.
    await expect(
      Resource.create({ type: 'testResource', data: { groupField: 'a' }, Position: 10 }),
    ).rejects.toMatchObject({ parent: { code: '23505' } });

    // Resources without an ordering group field value share one ordering group, whether the field
    // is absent or explicitly null.
    await Resource.create({ type: 'testResource', data: {}, Position: 10 });
    await expect(
      Resource.create({ type: 'testResource', data: { groupField: null }, Position: 10 }),
    ).rejects.toMatchObject({ parent: { code: '23505' } });
  });

  it('should reject a schema change that existing resources violate', async () => {
    const app = await App.create({
      definition: {
        name: 'Test app',
        defaultPage: 'Test Page',
        resources: {
          testResource: { schema: { type: 'object', properties: { foo: { type: 'string' } } } },
        },
      },
      path: 'test-app',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
    });

    const { Resource } = await getAppDB(app.id);
    await Resource.create({ type: 'testResource', data: { foo: 'not a number' } });

    authorizeStudio(user);
    const response = await request.patch(
      `/api/apps/${app.id}`,
      createFormData({
        yaml: stripIndent(`
          name: Test App
          defaultPage: Test Page
          pages:
            - name: Test Page
              blocks:
                - type: test
                  version: 0.0.0
          resources:
            testResource:
              schema:
                additionalProperties: false
                type: object
                properties:
                  foo:
                    type: integer
        `),
      }),
    );

    expect(response.status).toBe(409);

    // The rejected definition must not be applied: the stored schema stays as it was.
    const unchanged = await App.findByPk(app.id, { attributes: ['definition'] });
    expect(unchanged?.definition.resources?.testResource.schema.properties?.foo).toStrictEqual({
      type: 'string',
    });
  });

  it('should reject adding a required property that existing resources lack', async () => {
    const app = await App.create({
      definition: {
        name: 'Test app',
        defaultPage: 'Test Page',
        resources: {
          testResource: { schema: { type: 'object', properties: { foo: { type: 'string' } } } },
        },
      },
      path: 'test-app',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
    });

    const { Resource } = await getAppDB(app.id);
    await Resource.create({ type: 'testResource', data: { foo: 'bar' } });

    authorizeStudio(user);
    const response = await request.patch(
      `/api/apps/${app.id}`,
      createFormData({
        yaml: stripIndent(`
          name: Test App
          defaultPage: Test Page
          pages:
            - name: Test Page
              blocks:
                - type: test
                  version: 0.0.0
          resources:
            testResource:
              schema:
                additionalProperties: false
                type: object
                required:
                  - bar
                properties:
                  foo:
                    type: string
                  bar:
                    type: string
        `),
      }),
    );

    expect(response.status).toBe(409);
  });

  it('should allow a schema change that existing resources still satisfy', async () => {
    const app = await App.create({
      definition: {
        name: 'Test app',
        defaultPage: 'Test Page',
        resources: {
          testResource: { schema: { type: 'object', properties: { foo: { type: 'string' } } } },
        },
      },
      path: 'test-app',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
    });

    const { Resource } = await getAppDB(app.id);
    await Resource.create({ type: 'testResource', data: { foo: 'bar' } });

    authorizeStudio(user);
    const response = await request.patch(
      `/api/apps/${app.id}`,
      createFormData({
        yaml: stripIndent(`
          name: Test App
          defaultPage: Test Page
          pages:
            - name: Test Page
              blocks:
                - type: test
                  version: 0.0.0
          resources:
            testResource:
              schema:
                additionalProperties: false
                type: object
                properties:
                  foo:
                    type: string
                  extra:
                    type: number
        `),
      }),
    );

    expect(response.status).toBe(200);
  });

  it('should allow unchanged resource schemas without checking existing resources', async () => {
    const resourceDefinition: ResourceDefinition = {
      schema: {
        additionalProperties: false,
        type: 'object',
        properties: { foo: { type: 'string' } },
      },
    };
    const app = await App.create({
      definition: {
        name: 'Test app',
        defaultPage: 'Test Page',
        resources: {
          testResource: resourceDefinition,
        },
      },
      path: 'test-app',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
    });

    const { Resource } = await getAppDB(app.id);
    await Resource.create({ type: 'testResource', data: { foo: 123 } });

    authorizeStudio(user);
    const response = await request.patch(
      `/api/apps/${app.id}`,
      createFormData({
        yaml: stripIndent(`
          name: Test App
          defaultPage: Test Page
          pages:
            - name: Test Page
              blocks:
                - type: test
                  version: 0.0.0
          resources:
            testResource:
              schema:
                additionalProperties: false
                type: object
                properties:
                  foo:
                    type: string
        `),
      }),
    );

    expect(response.status).toBe(200);
  });

  it('should allow removing a property even when additionalProperties constrains extra data', async () => {
    const app = await App.create({
      definition: {
        name: 'Test app',
        defaultPage: 'Test Page',
        resources: {
          testResource: {
            schema: {
              additionalProperties: false,
              type: 'object',
              properties: { foo: { type: 'number' } },
            },
          },
        },
      },
      path: 'test-app',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
    });

    const { Resource } = await getAppDB(app.id);
    await Resource.create({ type: 'testResource', data: { foo: 1 } });

    authorizeStudio(user);
    const response = await request.patch(
      `/api/apps/${app.id}`,
      createFormData({
        yaml: stripIndent(`
          name: Test App
          defaultPage: Test Page
          pages:
            - name: Test Page
              blocks:
                - type: test
                  version: 0.0.0
          resources:
            testResource:
              schema:
                type: object
                properties: {}
                additionalProperties:
                  type: string
        `),
      }),
    );

    // The removed "foo" is now undeclared data; it must not be validated against the
    // schema-object additionalProperties, so the update is allowed.
    expect(response.status).toBe(200);
  });

  it('should reject removing a resource type that still has data', async () => {
    const app = await App.create({
      definition: {
        name: 'Test app',
        defaultPage: 'Test Page',
        resources: {
          keepResource: {
            schema: {
              additionalProperties: false,
              type: 'object',
              properties: { foo: { type: 'string' } },
            },
          },
          dropResource: {
            schema: {
              additionalProperties: false,
              type: 'object',
              properties: { foo: { type: 'string' } },
            },
          },
        },
      },
      path: 'test-app',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
    });

    const { Resource } = await getAppDB(app.id);
    await Resource.create({ type: 'dropResource', data: { foo: 'bar' } });

    authorizeStudio(user);
    const response = await request.patch(
      `/api/apps/${app.id}`,
      createFormData({
        yaml: stripIndent(`
          name: Test App
          defaultPage: Test Page
          pages:
            - name: Test Page
              blocks:
                - type: test
                  version: 0.0.0
          resources:
            keepResource:
              schema:
                additionalProperties: false
                type: object
                properties:
                  foo:
                    type: string
        `),
      }),
    );

    expect(response.status).toBe(409);
    // Patching an app replaces its app database instance and closes the old one once idle.
    const appDB = await getAppDB(app.id);

    // The removed type's data must survive the rejected update.
    const remaining = await appDB.Resource.count({ where: { type: 'dropResource' } });
    expect(remaining).toBe(1);
  });

  it('should reject removing the resources section while data remains', async () => {
    const app = await App.create({
      definition: {
        name: 'Test app',
        defaultPage: 'Test Page',
        resources: {
          dropResource: {
            schema: {
              additionalProperties: false,
              type: 'object',
              properties: { foo: { type: 'string' } },
            },
          },
        },
      },
      path: 'test-app',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
    });

    const { Resource } = await getAppDB(app.id);
    await Resource.create({ type: 'dropResource', data: { foo: 'bar' } });

    authorizeStudio(user);
    const response = await request.patch(
      `/api/apps/${app.id}`,
      createFormData({
        yaml: stripIndent(`
          name: Test App
          defaultPage: Test Page
          pages:
            - name: Test Page
              blocks:
                - type: test
                  version: 0.0.0
        `),
      }),
    );

    expect(response.status).toBe(409);
  });

  it('should create unique indexes for resources when added to the app definition', async () => {
    const app = await App.create({
      definition: {
        name: 'Test app',
        defaultPage: 'Test Page',
        resources: {
          testResource: { schema: { type: 'object', properties: { foo: { type: 'string' } } } },
        },
      },
      path: 'test-app',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
    });

    authorizeStudio(user);
    const { status } = await request.patch(
      `/api/apps/${app.id}`,
      createFormData({
        yaml: stripIndent(`
          name: Test App
          defaultPage: Test Page
          pages:
            - name: Test Page
              blocks:
                - type: test
                  version: 0.0.0
          resources:
            testResource:
              schema:
                additionalProperties: false
                type: object
                properties:
                  foo:
                    type: string
              unique:
                - foo
        `),
      }),
    );

    expect(status).toBe(200);

    const { sequelize } = await getAppDB(app.id);
    const indexes = (await sequelize
      .getQueryInterface()
      .showIndex(resourcePartitionName('testResource'))) as {
      name: string;
    }[];

    expect(indexes.map(({ name }) => name)).toContain(
      getResourceUniqueIndexName('testResource', ['foo'], app.definition.resources!.testResource),
    );
  });

  it('should remove unique indexes for resources when removed from the app definition', async () => {
    const app = await App.create({
      definition: {
        name: 'Test app',
        defaultPage: 'Test Page',
        resources: {
          testResource: {
            unique: ['foo'],
            schema: { type: 'object', properties: { foo: { type: 'string' } } },
          },
        },
      },
      path: 'test-app',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
    });

    const { sequelize } = await getAppDB(app.id);
    await syncResourceUniqueIndexes(sequelize, undefined, app.definition.resources);

    authorizeStudio(user);
    const { status } = await request.patch(
      `/api/apps/${app.id}`,
      createFormData({
        yaml: stripIndent(`
          name: Test App
          defaultPage: Test Page
          pages:
            - name: Test Page
              blocks:
                - type: test
                  version: 0.0.0
          resources:
            testResource:
              schema:
                additionalProperties: false
                type: object
                properties:
                  foo:
                    type: string
        `),
      }),
    );

    expect(status).toBe(200);
    // Patching an app replaces its app database instance and closes the old one once idle.
    const appDB = await getAppDB(app.id);

    const indexes = (await appDB.sequelize
      .getQueryInterface()
      .showIndex(resourcePartitionName('testResource'))) as {
      name: string;
    }[];

    expect(indexes.map(({ name }) => name)).not.toContain(
      getResourceUniqueIndexName('testResource', ['foo'], app.definition.resources!.testResource),
    );
  });

  it('should recreate unique indexes when the indexed field type changes', async () => {
    const app = await App.create({
      definition: {
        name: 'Test app',
        defaultPage: 'Test Page',
        resources: {
          testResource: {
            unique: ['foo'],
            schema: { type: 'object', properties: { foo: { type: 'string' } } },
          },
        },
      },
      path: 'test-app',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
    });

    const { sequelize } = await getAppDB(app.id);
    await syncResourceUniqueIndexes(sequelize, undefined, app.definition.resources);
    const previousIndexName = getResourceUniqueIndexName(
      'testResource',
      ['foo'],
      app.definition.resources!.testResource,
    );
    const [beforePatch] = (await sequelize.query(
      `SELECT indexdef AS "indexDefinition" FROM pg_indexes WHERE schemaname = current_schema() AND indexname = ${sequelize.escape(previousIndexName)};`,
    )) as [{ indexDefinition: string }[], unknown];

    authorizeStudio(user);
    const response = await request.patch(
      `/api/apps/${app.id}`,
      createFormData({
        yaml: stripIndent(`
          name: Test App
          defaultPage: Test Page
          pages:
            - name: Test Page
              blocks:
                - type: test
                  version: 0.0.0
          resources:
            testResource:
              schema:
                additionalProperties: false
                type: object
                properties:
                  foo:
                    type: integer
              unique:
                - foo
        `),
      }),
    );

    expect(response.status).toBe(200);
    // Patching an app replaces its app database instance and closes the old one once idle.
    const appDB = await getAppDB(app.id);

    const nextResourceDefinition: ResourceDefinition = {
      schema: {
        additionalProperties: false,
        properties: { foo: { type: 'integer' } },
        type: 'object',
      },
      unique: ['foo'],
    };
    const nextIndexName = getResourceUniqueIndexName(
      'testResource',
      ['foo'],
      nextResourceDefinition,
    );

    const [afterPatch] = (await appDB.sequelize.query(
      `SELECT indexdef AS "indexDefinition" FROM pg_indexes WHERE schemaname = current_schema() AND indexname = ${appDB.sequelize.escape(nextIndexName)};`,
    )) as [{ indexDefinition: string }[], unknown];
    const [removedIndex] = (await appDB.sequelize.query(
      `SELECT indexdef AS "indexDefinition" FROM pg_indexes WHERE schemaname = current_schema() AND indexname = ${appDB.sequelize.escape(previousIndexName)};`,
    )) as [{ indexDefinition: string }[], unknown];

    expect(beforePatch[0].indexDefinition).not.toContain('::bigint');
    expect(afterPatch[0].indexDefinition).toContain('::bigint');
    expect(removedIndex).toStrictEqual([]);
  });

  it('should keep the existing unique index when recreating it fails', async () => {
    const app = await App.create({
      definition: {
        name: 'Test app',
        defaultPage: 'Test Page',
        resources: {
          testResource: {
            unique: ['foo'],
            schema: { type: 'object', properties: { foo: { type: 'string' } } },
          },
        },
      },
      path: 'test-app',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
    });

    const { Resource, sequelize } = await getAppDB(app.id);
    await Resource.create({ type: 'testResource', data: { foo: 'not a number' } });
    await syncResourceUniqueIndexes(sequelize, undefined, app.definition.resources);

    const previousIndexName = getResourceUniqueIndexName(
      'testResource',
      ['foo'],
      app.definition.resources!.testResource,
    );

    authorizeStudio(user);
    const response = await request.patch(
      `/api/apps/${app.id}`,
      createFormData({
        yaml: stripIndent(`
          name: Test App
          defaultPage: Test Page
          pages:
            - name: Test Page
              blocks:
                - type: test
                  version: 0.0.0
          resources:
            testResource:
              schema:
                additionalProperties: false
                type: object
                properties:
                  foo:
                    type: integer
              unique:
                - foo
        `),
      }),
    );

    expect(response.status).toBe(400);
    expect(response.data.data.code).toBe('RESOURCE_UNIQUE_CONSTRAINT_VALUE_ERROR');
    // Patching an app replaces its app database instance and closes the old one once idle.
    const appDB = await getAppDB(app.id);

    const indexes = (await appDB.sequelize
      .getQueryInterface()
      .showIndex(resourcePartitionName('testResource'))) as {
      name: string;
    }[];
    expect(indexes.map(({ name }) => name)).toContain(previousIndexName);
  });

  it('should reject adding a unique constraint if duplicate resources already exist', async () => {
    const app = await App.create({
      definition: {
        name: 'Test app',
        defaultPage: 'Test Page',
        resources: {
          testResource: { schema: { type: 'object', properties: { foo: { type: 'string' } } } },
        },
      },
      path: 'test-app',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
    });

    const { Resource } = await getAppDB(app.id);
    await Resource.bulkCreate([
      { type: 'testResource', data: { foo: 'duplicate' } },
      { type: 'testResource', data: { foo: 'duplicate' } },
    ]);

    authorizeStudio(user);
    const response = await request.patch(
      `/api/apps/${app.id}`,
      createFormData({
        yaml: stripIndent(`
          name: Test App
          defaultPage: Test Page
          pages:
            - name: Test Page
              blocks:
                - type: test
                  version: 0.0.0
          resources:
            testResource:
              schema:
                additionalProperties: false
                type: object
                properties:
                  foo:
                    type: string
              unique:
                - foo
        `),
      }),
    );

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 409 Conflict
      Content-Type: application/json; charset=utf-8

      {
        "data": {
          "code": "RESOURCE_UNIQUE_CONSTRAINT_CONFLICT",
          "fields": [
            "foo",
          ],
          "resourceType": "testResource",
        },
        "error": "Conflict",
        "message": "Can’t apply unique constraint to resource “testResource” for fields “foo” because existing resources contain duplicates. Update or delete the conflicting resources before publishing this app.",
        "statusCode": 409,
      }
    `);
  });

  it('should reject adding a typed unique constraint if existing values do not comply with the field schema', async () => {
    const app = await App.create({
      definition: {
        name: 'Test app',
        defaultPage: 'Test Page',
        resources: {
          testResource: {
            schema: {
              type: 'object',
              properties: {
                foo: { type: 'integer' },
              },
            },
          },
        },
      },
      path: 'test-app',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
    });

    const { Resource } = await getAppDB(app.id);
    await Resource.create({ type: 'testResource', data: { foo: 'abc' } });

    authorizeStudio(user);
    const response = await request.patch(
      `/api/apps/${app.id}`,
      createFormData({
        yaml: stripIndent(`
          name: Test App
          defaultPage: Test Page
          pages:
            - name: Test Page
              blocks:
                - type: test
                  version: 0.0.0
          resources:
            testResource:
              schema:
                additionalProperties: false
                type: object
                properties:
                  foo:
                    type: integer
              unique:
                - foo
        `),
      }),
    );

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 400 Bad Request
      Content-Type: application/json; charset=utf-8

      {
        "data": {
          "code": "RESOURCE_UNIQUE_CONSTRAINT_VALUE_ERROR",
          "field": "foo",
          "resourceType": "testResource",
        },
        "error": "Bad Request",
        "message": "Can’t apply unique constraint to resource “testResource” for field “foo” because some values do not comply with the field schema.",
        "statusCode": 400,
      }
    `);
  });

  it('should update the email settings', async () => {
    const app = await App.create({
      definition: { name: 'Test App', defaultPage: 'Test Page' },
      path: 'test-app',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
    });

    authorizeStudio(user);
    const response = await request.patch(
      `/api/apps/${app.id}`,
      createFormData({
        emailName: 'Test Email <test@example.com>',
        emailHost: 'smtp.google.com',
        emailUser: 'user',
        emailPassword: 'password',
        emailPort: 123,
        emailSecure: false,
      }),
    );

    const email = await request.get(`/api/apps/${app.id}/email`);

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      {
        "$created": "1970-01-01T00:00:00.000Z",
        "$updated": "1970-01-01T00:00:00.000Z",
        "OrganizationId": "testorganization",
        "OrganizationName": "Test Organization",
        "controllerCode": null,
        "controllerImplementations": null,
        "definition": {
          "defaultPage": "Test Page",
          "name": "Test App",
        },
        "demoMode": false,
        "displayAppMemberName": false,
        "displayInstallationPrompt": false,
        "domain": null,
        "emailName": "Test Email <test@example.com>",
        "enableSelfRegistration": true,
        "enableUnsecuredServiceSecrets": false,
        "googleAnalyticsID": null,
        "hasIcon": false,
        "hasMaskableIcon": false,
        "iconBackground": "#ffffff",
        "iconUrl": null,
        "id": 1,
        "locked": "unlocked",
        "metaPixelID": null,
        "msClarityID": null,
        "path": "test-app",
        "screenshotUrls": [],
        "sentryDsn": null,
        "sentryEnvironment": null,
        "showAppDefinition": false,
        "showAppsembleLogin": false,
        "showAppsembleOAuth2Login": true,
        "skipGroupInvites": false,
        "supportedLanguages": null,
        "template": false,
        "totp": "disabled",
        "version": -1,
        "visibility": "unlisted",
        "yaml": "name: Test App
      defaultPage: Test Page
      ",
      }
    `);
    expect(email).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      {
        "emailHost": "smtp.google.com",
        "emailName": "Test Email <test@example.com>",
        "emailPassword": true,
        "emailPort": 123,
        "emailSecure": false,
        "emailUser": "user",
        "setting": {
          "locked": false,
          "source": "app",
          "value": {
            "host": "smtp.google.com",
            "port": 123,
            "secure": false,
            "user": "user",
          },
        },
      }
    `);
  });

  it('should refuse an SMTP server of the app when its organization locks its own', async () => {
    const app = await App.create({
      definition: { name: 'Test App', defaultPage: 'Test Page' },
      path: 'test-app',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
    });
    await DeploymentAppSetting.create({
      OrganizationId: organization.id,
      group: 'email',
      value: { host: 'smtp.example.com', port: 587, secure: false, user: 'apps@example.com' },
      locked: true,
    });

    authorizeStudio(user);
    const response = await request.patch(
      `/api/apps/${app.id}`,
      createFormData({
        emailHost: 'smtp.google.com',
        emailUser: 'user',
        emailPassword: 'password',
      }),
    );
    await app.reload();

    expect(response.status).toBe(403);
    expect(app.emailHost).toBeNull();
  });

  it('should not tell a user outside the organization whether the SMTP server of an app is locked', async () => {
    const otherOrganization = await Organization.create({ id: 'other' });
    const app = await App.create({
      definition: { name: 'Test App', defaultPage: 'Test Page' },
      path: 'test-app',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: otherOrganization.id,
    });
    await DeploymentAppSetting.create({
      OrganizationId: otherOrganization.id,
      group: 'email',
      value: { host: 'smtp.example.com', port: 587, secure: false, user: 'apps@example.com' },
      locked: true,
    });

    authorizeStudio(user);
    const response = await request.patch(
      `/api/apps/${app.id}`,
      createFormData({ emailHost: 'smtp.google.com' }),
    );

    expect(response.data).toMatchObject({
      statusCode: 403,
      message: 'User is not a member of this organization.',
    });
  });

  it('should keep the app’s own SMTP server while it changes its email name under a lock', async () => {
    const app = await App.create({
      definition: { name: 'Test App', defaultPage: 'Test Page' },
      path: 'test-app',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
      emailHost: 'smtp.google.com',
      emailUser: 'user',
      emailPassword: encrypt('password', argv.aesSecret),
    });
    await DeploymentAppSetting.create({
      OrganizationId: organization.id,
      group: 'email',
      value: { host: 'smtp.example.com', port: 587, secure: false, user: 'apps@example.com' },
      locked: true,
    });

    authorizeStudio(user);
    const response = await request.patch(
      `/api/apps/${app.id}`,
      createFormData({ emailName: 'Parking permits' }),
    );
    const stored = await App.findByPk(app.id);

    expect(response.status).toBe(200);
    expect(stored).toMatchObject({
      emailName: 'Parking permits',
      emailHost: 'smtp.google.com',
      emailUser: 'user',
    });
    expect(decrypt(stored!.emailPassword!, argv.aesSecret)).toBe('password');
  });

  it('should refuse a Sentry DSN of the app when its organization locks its own', async () => {
    const app = await App.create({
      definition: { name: 'Test App', defaultPage: 'Test Page' },
      path: 'test-app',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
    });
    await DeploymentAppSetting.create({
      OrganizationId: organization.id,
      group: 'sentry',
      value: { dsn: 'https://example@sentry.example.com/2' },
      locked: true,
    });

    authorizeStudio(user);
    const response = await request.patch(
      `/api/apps/${app.id}`,
      createFormData({ sentryDsn: 'https://app@sentry.example.net/4', sentryEnvironment: 'app' }),
    );
    await app.reload();

    expect(response.status).toBe(403);
    expect([app.sentryDsn, app.sentryEnvironment]).toStrictEqual([null, null]);
  });

  it('should not update a non-existent app', async () => {
    authorizeStudio();
    const response = await request.patch(
      '/api/apps/1',
      createFormData({
        definition: {
          name: 'Foobar',
          defaultPage: 'Test Page',
          pages: [
            {
              name: 'Test Page',
              blocks: [{ type: 'test', version: '0.0.0' }],
            },
          ],
        },
      }),
    );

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

  it('should not update an app if it is currently locked', async () => {
    const app = await App.create({
      path: 'bar',
      definition: { name: 'Test App', defaultPage: 'Test Page' },
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
      locked: 'fullLock',
    });

    const form = createFormData({
      definition: {
        name: 'Foobar',
        defaultPage: app.definition.defaultPage,
        pages: [
          {
            name: 'Test Page',
            blocks: [{ type: 'test', version: '0.0.0' }],
          },
        ],
      },
    });
    authorizeStudio();
    const response = await request.patch(`/api/apps/${app.id}`, form);

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 403 Forbidden
      Content-Type: application/json; charset=utf-8

      {
        "error": "Forbidden",
        "message": "App is currently locked.",
        "statusCode": 403,
      }
    `);
  });

  it('should ignore the lock if force is set to true', async () => {
    const app = await App.create({
      path: 'bar',
      definition: { name: 'Test App', defaultPage: 'Test Page' },
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
      OrganizationName: 'Test Organization',
      locked: 'fullLock',
    });

    const form = createFormData({
      definition: {
        name: 'Foobar',
        defaultPage: app.definition.defaultPage,
        pages: [
          {
            name: 'Test Page',
            blocks: [{ type: 'test', version: '0.0.0' }],
          },
        ],
      },
      force: true,
    });
    authorizeStudio();
    const response = await request.patch(`/api/apps/${app.id}`, form);

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      {
        "$created": "1970-01-01T00:00:00.000Z",
        "$updated": "1970-01-01T00:00:00.000Z",
        "OrganizationId": "testorganization",
        "OrganizationName": "Test Organization",
        "controllerCode": null,
        "controllerImplementations": null,
        "definition": {
          "defaultPage": "Test Page",
          "name": "Test App",
        },
        "demoMode": false,
        "displayAppMemberName": false,
        "displayInstallationPrompt": false,
        "domain": null,
        "emailName": null,
        "enableSelfRegistration": true,
        "enableUnsecuredServiceSecrets": false,
        "googleAnalyticsID": null,
        "hasIcon": false,
        "hasMaskableIcon": false,
        "iconBackground": "#ffffff",
        "iconUrl": null,
        "id": 1,
        "locked": "fullLock",
        "metaPixelID": null,
        "msClarityID": null,
        "path": "bar",
        "screenshotUrls": [],
        "sentryDsn": null,
        "sentryEnvironment": null,
        "showAppDefinition": false,
        "showAppsembleLogin": false,
        "showAppsembleOAuth2Login": true,
        "skipGroupInvites": false,
        "supportedLanguages": null,
        "template": false,
        "totp": "disabled",
        "version": -1,
        "visibility": "unlisted",
        "yaml": "name: Test App
      defaultPage: Test Page
      ",
      }
    `);
  });

  it('should update the app domain', async () => {
    const app = await App.create({
      path: 'foo',
      definition: { name: 'Test App', defaultPage: 'Test Page' },
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
    });

    authorizeStudio();
    const response = await request.patch(
      `/api/apps/${app.id}`,
      createFormData({ domain: 'appsemble.app' }),
    );

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      {
        "$created": "1970-01-01T00:00:00.000Z",
        "$updated": "1970-01-01T00:00:00.000Z",
        "OrganizationId": "testorganization",
        "OrganizationName": "Test Organization",
        "controllerCode": null,
        "controllerImplementations": null,
        "definition": {
          "defaultPage": "Test Page",
          "name": "Test App",
        },
        "demoMode": false,
        "displayAppMemberName": false,
        "displayInstallationPrompt": false,
        "domain": "appsemble.app",
        "emailName": null,
        "enableSelfRegistration": true,
        "enableUnsecuredServiceSecrets": false,
        "googleAnalyticsID": null,
        "hasIcon": false,
        "hasMaskableIcon": false,
        "iconBackground": "#ffffff",
        "iconUrl": null,
        "id": 1,
        "locked": "unlocked",
        "metaPixelID": null,
        "msClarityID": null,
        "path": "foo",
        "screenshotUrls": [],
        "sentryDsn": null,
        "sentryEnvironment": null,
        "showAppDefinition": false,
        "showAppsembleLogin": false,
        "showAppsembleOAuth2Login": true,
        "skipGroupInvites": false,
        "supportedLanguages": null,
        "template": false,
        "totp": "disabled",
        "version": -1,
        "visibility": "unlisted",
        "yaml": "name: Test App
      defaultPage: Test Page
      ",
      }
    `);
  });

  it('should preserve the app controller when updating its domain', async () => {
    const controllerCode = '() => ({})';
    const controllerImplementations = '{}';
    const app = await App.create({
      path: 'foo',
      definition: { name: 'Test App', defaultPage: 'Test Page' },
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
      controllerCode,
      controllerImplementations,
    });

    authorizeStudio();
    const response = await request.patch(
      `/api/apps/${app.id}`,
      createFormData({ domain: 'appsemble.app' }),
    );

    expect(response.status).toBe(200);
    const { data } = await request.get(`/api/apps/${app.id}`);
    expect(data).toMatchObject({
      domain: 'appsemble.app',
      controllerCode,
      controllerImplementations,
    });
  });

  it('should set the app domain to null', async () => {
    const app = await App.create(
      {
        path: 'foo',
        definition: { name: 'Test App', defaultPage: 'Test Page' },
        vapidPublicKey: 'a',
        vapidPrivateKey: 'b',
        OrganizationId: organization.id,
      },
      { raw: true },
    );

    authorizeStudio();
    const response = await request.patch(`/api/apps/${app.id}`, createFormData({ domain: '' }));

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      {
        "$created": "1970-01-01T00:00:00.000Z",
        "$updated": "1970-01-01T00:00:00.000Z",
        "OrganizationId": "testorganization",
        "OrganizationName": "Test Organization",
        "controllerCode": null,
        "controllerImplementations": null,
        "definition": {
          "defaultPage": "Test Page",
          "name": "Test App",
        },
        "demoMode": false,
        "displayAppMemberName": false,
        "displayInstallationPrompt": false,
        "domain": null,
        "emailName": null,
        "enableSelfRegistration": true,
        "enableUnsecuredServiceSecrets": false,
        "googleAnalyticsID": null,
        "hasIcon": false,
        "hasMaskableIcon": false,
        "iconBackground": "#ffffff",
        "iconUrl": null,
        "id": 1,
        "locked": "unlocked",
        "metaPixelID": null,
        "msClarityID": null,
        "path": "foo",
        "screenshotUrls": [],
        "sentryDsn": null,
        "sentryEnvironment": null,
        "showAppDefinition": false,
        "showAppsembleLogin": false,
        "showAppsembleOAuth2Login": true,
        "skipGroupInvites": false,
        "supportedLanguages": null,
        "template": false,
        "totp": "disabled",
        "version": -1,
        "visibility": "unlisted",
        "yaml": "name: Test App
      defaultPage: Test Page
      ",
      }
    `);
  });

  it('should delete app controller', async () => {
    const app = await App.create(
      {
        path: 'foo',
        definition: { name: 'Test App', defaultPage: 'Test Page' },
        vapidPublicKey: 'a',
        vapidPrivateKey: 'b',
        OrganizationId: organization.id,
        controllerCode: 'test',
        controllerImplementations: 'test',
      },
      { raw: true },
    );

    authorizeStudio();
    const response = await request.patch(
      `/api/apps/${app.id}`,
      createFormData({ controllerCode: '', controllerImplementations: '' }),
    );

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      {
        "$created": "1970-01-01T00:00:00.000Z",
        "$updated": "1970-01-01T00:00:00.000Z",
        "OrganizationId": "testorganization",
        "OrganizationName": "Test Organization",
        "controllerCode": null,
        "controllerImplementations": null,
        "definition": {
          "defaultPage": "Test Page",
          "name": "Test App",
        },
        "demoMode": false,
        "displayAppMemberName": false,
        "displayInstallationPrompt": false,
        "domain": null,
        "emailName": null,
        "enableSelfRegistration": true,
        "enableUnsecuredServiceSecrets": false,
        "googleAnalyticsID": null,
        "hasIcon": false,
        "hasMaskableIcon": false,
        "iconBackground": "#ffffff",
        "iconUrl": null,
        "id": 1,
        "locked": "unlocked",
        "metaPixelID": null,
        "msClarityID": null,
        "path": "foo",
        "screenshotUrls": [],
        "sentryDsn": null,
        "sentryEnvironment": null,
        "showAppDefinition": false,
        "showAppsembleLogin": false,
        "showAppsembleOAuth2Login": true,
        "skipGroupInvites": false,
        "supportedLanguages": null,
        "template": false,
        "totp": "disabled",
        "version": -1,
        "visibility": "unlisted",
        "yaml": "name: Test App
      defaultPage: Test Page
      ",
      }
    `);
  });

  it('should not update an app of another organization', async () => {
    const newOrganization = await Organization.create({ id: 'Test Organization 2' });
    const app = await App.create({
      path: 'test-app',
      definition: { name: 'Test App', defaultPage: 'Test Page' },
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: newOrganization.id,
    });

    authorizeStudio();
    const response = await request.patch(
      `/api/apps/${app.id}`,
      createFormData({
        definition: {
          name: 'Foobar',
          defaultPage: app.definition.defaultPage,
          pages: [
            {
              name: 'Test Page',
              blocks: [{ type: 'test', version: '0.0.0' }],
            },
          ],
        },
      }),
    );

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 403 Forbidden
      Content-Type: application/json; charset=utf-8

      {
        "error": "Forbidden",
        "message": "User is not a member of this organization.",
        "statusCode": 403,
      }
    `);
  });

  it('should validate an app on creation', async () => {
    authorizeStudio();
    const response = await request.post('/api/apps', createFormData({ foo: 'bar' }));

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 400 Bad Request
      Content-Type: application/json; charset=utf-8

      {
        "errors": [
          {
            "argument": "OrganizationId",
            "instance": {
              "foo": "bar",
            },
            "message": "requires property "OrganizationId"",
            "name": "required",
            "path": [],
            "property": "instance",
            "schema": {
              "properties": {
                "OrganizationId": {
                  "$ref": "#/components/schemas/Organization/properties/id",
                },
                "controllerCode": {
                  "description": "Custom app logic as a JavaScript string",
                  "type": "string",
                },
                "controllerImplementations": {
                  "description": "Appsemble SDK interfaces implementations",
                  "type": "string",
                },
                "coreStyle": {
                  "description": "The custom style to apply to the core app.",
                  "type": "string",
                },
                "demoMode": {
                  "$ref": "#/components/schemas/App/properties/demoMode",
                },
                "domain": {
                  "$ref": "#/components/schemas/App/properties/domain",
                },
                "icon": {
                  "description": "The app icon.",
                  "format": "binary",
                  "type": "string",
                },
                "iconBackground": {
                  "description": "The background color to use for the maskable icon.",
                  "pattern": "^#[\\dA-Fa-f]{6}$",
                  "type": "string",
                },
                "maskableIcon": {
                  "description": "The app icon.",
                  "format": "binary",
                  "type": "string",
                },
                "password": {
                  "description": "The password visitors must enter to open the app.",
                  "type": "string",
                },
                "path": {
                  "$ref": "#/components/schemas/App/properties/path",
                },
                "readmes": {
                  "description": "Readmes to showcase in the store",
                  "items": {
                    "format": "binary",
                    "type": "string",
                  },
                  "type": "array",
                },
                "s3Bucket": {
                  "description": "The pre-provisioned S3 bucket that holds the app’s assets.",
                  "pattern": "^[\\da-z][\\d.a-z-]{1,61}[\\da-z]$",
                  "type": "string",
                },
                "screenshots": {
                  "description": "Screenshots to showcase in the store",
                  "items": {
                    "format": "binary",
                    "type": "string",
                  },
                  "type": "array",
                },
                "sharedStyle": {
                  "description": "The custom style to apply to all parts of app.",
                  "type": "string",
                },
                "supportedLanguages": {
                  "$ref": "#/components/schemas/App/properties/supportedLanguages",
                },
                "template": {
                  "$ref": "#/components/schemas/App/properties/template",
                },
                "totp": {
                  "$ref": "#/components/schemas/App/properties/totp",
                },
                "visibility": {
                  "$ref": "#/components/schemas/App/properties/visibility",
                },
                "yaml": {
                  "description": "The original YAML definition used to define the app.",
                  "type": "string",
                },
              },
              "required": [
                "OrganizationId",
                "yaml",
              ],
              "type": "object",
            },
            "stack": "instance requires property "OrganizationId"",
          },
          {
            "argument": "yaml",
            "instance": {
              "foo": "bar",
            },
            "message": "requires property "yaml"",
            "name": "required",
            "path": [],
            "property": "instance",
            "schema": {
              "properties": {
                "OrganizationId": {
                  "$ref": "#/components/schemas/Organization/properties/id",
                },
                "controllerCode": {
                  "description": "Custom app logic as a JavaScript string",
                  "type": "string",
                },
                "controllerImplementations": {
                  "description": "Appsemble SDK interfaces implementations",
                  "type": "string",
                },
                "coreStyle": {
                  "description": "The custom style to apply to the core app.",
                  "type": "string",
                },
                "demoMode": {
                  "$ref": "#/components/schemas/App/properties/demoMode",
                },
                "domain": {
                  "$ref": "#/components/schemas/App/properties/domain",
                },
                "icon": {
                  "description": "The app icon.",
                  "format": "binary",
                  "type": "string",
                },
                "iconBackground": {
                  "description": "The background color to use for the maskable icon.",
                  "pattern": "^#[\\dA-Fa-f]{6}$",
                  "type": "string",
                },
                "maskableIcon": {
                  "description": "The app icon.",
                  "format": "binary",
                  "type": "string",
                },
                "password": {
                  "description": "The password visitors must enter to open the app.",
                  "type": "string",
                },
                "path": {
                  "$ref": "#/components/schemas/App/properties/path",
                },
                "readmes": {
                  "description": "Readmes to showcase in the store",
                  "items": {
                    "format": "binary",
                    "type": "string",
                  },
                  "type": "array",
                },
                "s3Bucket": {
                  "description": "The pre-provisioned S3 bucket that holds the app’s assets.",
                  "pattern": "^[\\da-z][\\d.a-z-]{1,61}[\\da-z]$",
                  "type": "string",
                },
                "screenshots": {
                  "description": "Screenshots to showcase in the store",
                  "items": {
                    "format": "binary",
                    "type": "string",
                  },
                  "type": "array",
                },
                "sharedStyle": {
                  "description": "The custom style to apply to all parts of app.",
                  "type": "string",
                },
                "supportedLanguages": {
                  "$ref": "#/components/schemas/App/properties/supportedLanguages",
                },
                "template": {
                  "$ref": "#/components/schemas/App/properties/template",
                },
                "totp": {
                  "$ref": "#/components/schemas/App/properties/totp",
                },
                "visibility": {
                  "$ref": "#/components/schemas/App/properties/visibility",
                },
                "yaml": {
                  "description": "The original YAML definition used to define the app.",
                  "type": "string",
                },
              },
              "required": [
                "OrganizationId",
                "yaml",
              ],
              "type": "object",
            },
            "stack": "instance requires property "yaml"",
          },
        ],
        "message": "Invalid content types found",
      }
    `);
  });

  it('should validate an app on update', async () => {
    const app = await App.create({
      path: 'foo',
      definition: { name: 'Test App', defaultPage: 'Test Page' },
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
    });

    authorizeStudio();
    const response = await request.patch(
      `/api/apps/${app.id}`,
      createFormData({
        yaml: stripIndent(`
          name: Foo
        `),
      }),
    );

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 400 Bad Request
      Content-Type: application/json; charset=utf-8

      {
        "data": {
          "code": "APP_VALIDATION_FAILED",
          "errors": [
            {
              "argument": "defaultPage",
              "instance": {
                "name": "Foo",
              },
              "message": "requires property "defaultPage"",
              "name": "required",
              "path": [],
              "property": "instance",
              "schema": {
                "additionalProperties": false,
                "description": "An app definition describes what an Appsemble app looks like.",
                "properties": {
                  "anchors": {
                    "description": "Helper property that can be used to store YAML anchors.",
                    "items": {},
                    "minItems": 1,
                    "type": "array",
                  },
                  "containers": {
                    "additionalProperties": false,
                    "description": "Definition of the companion containers to be created.",
                    "items": {
                      "$ref": "#/components/schemas/ContainerDefinition",
                    },
                    "minItems": 1,
                    "type": "array",
                  },
                  "contentSecurityPolicy": {
                    "additionalProperties": {
                      "items": {
                        "type": "string",
                      },
                      "type": "array",
                    },
                    "description": "Additional CSP source expressions for the published app page.

      If specified, Appsemble applies a stricter default CSP for broad directives such as \`connect-src\`,
      \`img-src\`, \`media-src\`, \`font-src\`, and \`object-src\`. The configured source expressions
      are then appended per directive.
      ",
                    "type": "object",
                  },
                  "controller": {
                    "$ref": "#/components/schemas/ControllerDefinition",
                  },
                  "cron": {
                    "additionalProperties": {
                      "$ref": "#/components/schemas/CronDefinition",
                    },
                    "description": "A list of cron jobs that are associated with this app.",
                    "minProperties": 1,
                    "type": "object",
                  },
                  "defaultLanguage": {
                    "default": "en",
                    "description": "The default language for the app.",
                    "minLength": 2,
                    "type": "string",
                  },
                  "defaultPage": {
                    "description": "The name of the page that should be displayed when the app is initially loaded.

      This **must** match the name of a page defined for the app.
      ",
                    "type": "string",
                  },
                  "description": {
                    "description": "A short description describing the app.

      This will be displayed on the app store.
      ",
                    "maxLength": 80,
                    "type": "string",
                  },
                  "icons": {
                    "additionalProperties": {
                      "$ref": "#/components/schemas/IconRegistryEntryDefinition",
                    },
                    "description": "Custom icons that can be referenced as \`icon:<key>\` wherever an icon is accepted.

      Each key names an app-level SVG asset by its name. Keys and asset names must consist of lower case
      letters, digits, and single hyphens. Keys are case-sensitive, and \`icon:<key>\` never falls back
      to a Font Awesome icon. Use \`overrides\` to replace Font Awesome icons with a custom icon.
      ",
                    "type": "object",
                  },
                  "layout": {
                    "$ref": "#/components/schemas/AppLayoutDefinition",
                    "description": "Properties related to the layout of the app.",
                  },
                  "members": {
                    "$ref": "#/components/schemas/AppMembersDefinition",
                  },
                  "name": {
                    "description": "The human readable name of the app.

      This will be displayed for example on the home screen or in the browser tab.
      ",
                    "maxLength": 30,
                    "minLength": 1,
                    "type": "string",
                  },
                  "notFoundPage": {
                    "description": "What is displayed when the URL does not match a page.

      Set this to \`true\` to display a built-in “Page not found” page, or to the name of a page to display
      that page. The page **must** be a top-level page of the app, may not specify parameters, and may not
      be a container or tabs page. It is displayed at the URL that was not found, without checking the
      roles of the app member.

      The not found page is also displayed for path segments that don’t match the parameters of a page,
      except on tabs pages. If this is not specified, a URL that matches no page redirects to the default
      page.
      ",
                    "oneOf": [
                      {
                        "type": "string",
                      },
                      {
                        "enum": [
                          true,
                        ],
                      },
                    ],
                  },
                  "notifications": {
                    "description": "The strategy to use for apps to subscribe to push notifications.

      If specified, push notifications can be sent to subscribed users via the _Notifications_ tab in the
      app details page in Appsemble Studio. Setting this to \`opt-in\` allows for users to opt into
      receiving push notifications by pressing the subscribe button in the App settings page. Setting this
      to \`startup\` will cause Appsemble to immediately request for the permission upon opening the app.
      If this is set to \`login\`, the app will request permissions for push notification once the user
      logs in.

      To use a different strategy per role, set \`roles\` to a map of role names to \`login\`, \`opt-in\`, or
      \`none\`. Roles that aren’t listed use \`default\`. A member with several roles gets the most eager
      strategy of those roles. Only roles assigned to the member count, not roles they inherit.

      > **Note**: Setting \`notifications\` to \`startup\` is not recommended, due to its invasive nature.
      ",
                    "oneOf": [
                      {
                        "enum": [
                          "login",
                          "opt-in",
                          "startup",
                        ],
                      },
                      {
                        "additionalProperties": false,
                        "properties": {
                          "default": {
                            "description": "The strategy for roles that aren’t listed in \`roles\`, and for users without
      a role. Defaults to \`none\`.",
                            "enum": [
                              "login",
                              "none",
                              "opt-in",
                              "startup",
                            ],
                          },
                          "roles": {
                            "additionalProperties": {
                              "enum": [
                                "login",
                                "none",
                                "opt-in",
                              ],
                            },
                            "description": "The strategy per role.",
                            "minProperties": 1,
                            "type": "object",
                          },
                        },
                        "required": [
                          "roles",
                        ],
                        "type": "object",
                      },
                    ],
                  },
                  "pages": {
                    "description": "The pages of the app.",
                    "items": {
                      "anyOf": [
                        {
                          "$ref": "#/components/schemas/PageDefinition",
                        },
                        {
                          "$ref": "#/components/schemas/TabsPageDefinition",
                        },
                        {
                          "$ref": "#/components/schemas/FlowPageDefinition",
                        },
                        {
                          "$ref": "#/components/schemas/LoopPageDefinition",
                        },
                        {
                          "$ref": "#/components/schemas/ContainerPageDefinition",
                        },
                      ],
                      "x-appsemble-discriminator": {
                        "default": "basic",
                        "mapping": {
                          "basic": "#/components/schemas/PageDefinition",
                        },
                        "propertyNames": [
                          "type",
                        ],
                      },
                    },
                    "minItems": 1,
                    "type": "array",
                  },
                  "registry": {
                    "default": null,
                    "description": "The default registry used to pull images for companion containers.",
                    "type": "string",
                  },
                  "resources": {
                    "additionalProperties": {
                      "$ref": "#/components/schemas/ResourceDefinition",
                      "description": "A single resource definition.",
                    },
                    "description": "Resources define how Appsemble can store data for an app.

      The most basic resource has a \`schema\` property and defines the minimal security rules.
      ",
                    "type": "object",
                  },
                  "security": {
                    "$ref": "#/components/schemas/SecurityDefinition",
                    "description": "Role and guest definitions that may be used by the app.",
                  },
                  "theme": {
                    "$ref": "#/components/schemas/Theme",
                  },
                  "webhooks": {
                    "additionalProperties": {
                      "$ref": "#/components/schemas/WebhookDefinition",
                    },
                    "description": "A list of callable webhooks that are associated with this app.",
                    "minProperties": 1,
                    "type": "object",
                  },
                },
                "required": [
                  "name",
                  "defaultPage",
                  "pages",
                ],
                "type": "object",
              },
              "stack": "instance requires property "defaultPage"",
            },
            {
              "argument": "pages",
              "instance": {
                "name": "Foo",
              },
              "message": "requires property "pages"",
              "name": "required",
              "path": [],
              "property": "instance",
              "schema": {
                "additionalProperties": false,
                "description": "An app definition describes what an Appsemble app looks like.",
                "properties": {
                  "anchors": {
                    "description": "Helper property that can be used to store YAML anchors.",
                    "items": {},
                    "minItems": 1,
                    "type": "array",
                  },
                  "containers": {
                    "additionalProperties": false,
                    "description": "Definition of the companion containers to be created.",
                    "items": {
                      "$ref": "#/components/schemas/ContainerDefinition",
                    },
                    "minItems": 1,
                    "type": "array",
                  },
                  "contentSecurityPolicy": {
                    "additionalProperties": {
                      "items": {
                        "type": "string",
                      },
                      "type": "array",
                    },
                    "description": "Additional CSP source expressions for the published app page.

      If specified, Appsemble applies a stricter default CSP for broad directives such as \`connect-src\`,
      \`img-src\`, \`media-src\`, \`font-src\`, and \`object-src\`. The configured source expressions
      are then appended per directive.
      ",
                    "type": "object",
                  },
                  "controller": {
                    "$ref": "#/components/schemas/ControllerDefinition",
                  },
                  "cron": {
                    "additionalProperties": {
                      "$ref": "#/components/schemas/CronDefinition",
                    },
                    "description": "A list of cron jobs that are associated with this app.",
                    "minProperties": 1,
                    "type": "object",
                  },
                  "defaultLanguage": {
                    "default": "en",
                    "description": "The default language for the app.",
                    "minLength": 2,
                    "type": "string",
                  },
                  "defaultPage": {
                    "description": "The name of the page that should be displayed when the app is initially loaded.

      This **must** match the name of a page defined for the app.
      ",
                    "type": "string",
                  },
                  "description": {
                    "description": "A short description describing the app.

      This will be displayed on the app store.
      ",
                    "maxLength": 80,
                    "type": "string",
                  },
                  "icons": {
                    "additionalProperties": {
                      "$ref": "#/components/schemas/IconRegistryEntryDefinition",
                    },
                    "description": "Custom icons that can be referenced as \`icon:<key>\` wherever an icon is accepted.

      Each key names an app-level SVG asset by its name. Keys and asset names must consist of lower case
      letters, digits, and single hyphens. Keys are case-sensitive, and \`icon:<key>\` never falls back
      to a Font Awesome icon. Use \`overrides\` to replace Font Awesome icons with a custom icon.
      ",
                    "type": "object",
                  },
                  "layout": {
                    "$ref": "#/components/schemas/AppLayoutDefinition",
                    "description": "Properties related to the layout of the app.",
                  },
                  "members": {
                    "$ref": "#/components/schemas/AppMembersDefinition",
                  },
                  "name": {
                    "description": "The human readable name of the app.

      This will be displayed for example on the home screen or in the browser tab.
      ",
                    "maxLength": 30,
                    "minLength": 1,
                    "type": "string",
                  },
                  "notFoundPage": {
                    "description": "What is displayed when the URL does not match a page.

      Set this to \`true\` to display a built-in “Page not found” page, or to the name of a page to display
      that page. The page **must** be a top-level page of the app, may not specify parameters, and may not
      be a container or tabs page. It is displayed at the URL that was not found, without checking the
      roles of the app member.

      The not found page is also displayed for path segments that don’t match the parameters of a page,
      except on tabs pages. If this is not specified, a URL that matches no page redirects to the default
      page.
      ",
                    "oneOf": [
                      {
                        "type": "string",
                      },
                      {
                        "enum": [
                          true,
                        ],
                      },
                    ],
                  },
                  "notifications": {
                    "description": "The strategy to use for apps to subscribe to push notifications.

      If specified, push notifications can be sent to subscribed users via the _Notifications_ tab in the
      app details page in Appsemble Studio. Setting this to \`opt-in\` allows for users to opt into
      receiving push notifications by pressing the subscribe button in the App settings page. Setting this
      to \`startup\` will cause Appsemble to immediately request for the permission upon opening the app.
      If this is set to \`login\`, the app will request permissions for push notification once the user
      logs in.

      To use a different strategy per role, set \`roles\` to a map of role names to \`login\`, \`opt-in\`, or
      \`none\`. Roles that aren’t listed use \`default\`. A member with several roles gets the most eager
      strategy of those roles. Only roles assigned to the member count, not roles they inherit.

      > **Note**: Setting \`notifications\` to \`startup\` is not recommended, due to its invasive nature.
      ",
                    "oneOf": [
                      {
                        "enum": [
                          "login",
                          "opt-in",
                          "startup",
                        ],
                      },
                      {
                        "additionalProperties": false,
                        "properties": {
                          "default": {
                            "description": "The strategy for roles that aren’t listed in \`roles\`, and for users without
      a role. Defaults to \`none\`.",
                            "enum": [
                              "login",
                              "none",
                              "opt-in",
                              "startup",
                            ],
                          },
                          "roles": {
                            "additionalProperties": {
                              "enum": [
                                "login",
                                "none",
                                "opt-in",
                              ],
                            },
                            "description": "The strategy per role.",
                            "minProperties": 1,
                            "type": "object",
                          },
                        },
                        "required": [
                          "roles",
                        ],
                        "type": "object",
                      },
                    ],
                  },
                  "pages": {
                    "description": "The pages of the app.",
                    "items": {
                      "anyOf": [
                        {
                          "$ref": "#/components/schemas/PageDefinition",
                        },
                        {
                          "$ref": "#/components/schemas/TabsPageDefinition",
                        },
                        {
                          "$ref": "#/components/schemas/FlowPageDefinition",
                        },
                        {
                          "$ref": "#/components/schemas/LoopPageDefinition",
                        },
                        {
                          "$ref": "#/components/schemas/ContainerPageDefinition",
                        },
                      ],
                      "x-appsemble-discriminator": {
                        "default": "basic",
                        "mapping": {
                          "basic": "#/components/schemas/PageDefinition",
                        },
                        "propertyNames": [
                          "type",
                        ],
                      },
                    },
                    "minItems": 1,
                    "type": "array",
                  },
                  "registry": {
                    "default": null,
                    "description": "The default registry used to pull images for companion containers.",
                    "type": "string",
                  },
                  "resources": {
                    "additionalProperties": {
                      "$ref": "#/components/schemas/ResourceDefinition",
                      "description": "A single resource definition.",
                    },
                    "description": "Resources define how Appsemble can store data for an app.

      The most basic resource has a \`schema\` property and defines the minimal security rules.
      ",
                    "type": "object",
                  },
                  "security": {
                    "$ref": "#/components/schemas/SecurityDefinition",
                    "description": "Role and guest definitions that may be used by the app.",
                  },
                  "theme": {
                    "$ref": "#/components/schemas/Theme",
                  },
                  "webhooks": {
                    "additionalProperties": {
                      "$ref": "#/components/schemas/WebhookDefinition",
                    },
                    "description": "A list of callable webhooks that are associated with this app.",
                    "minProperties": 1,
                    "type": "object",
                  },
                },
                "required": [
                  "name",
                  "defaultPage",
                  "pages",
                ],
                "type": "object",
              },
              "stack": "instance requires property "pages"",
            },
          ],
        },
        "error": "Bad Request",
        "message": "App validation failed",
        "statusCode": 400,
      }
    `);
  });

  it('should reject a page whose canonical URL segment a stored translation already uses', async () => {
    const app = await App.create({
      path: 'foo',
      definition: {
        name: 'Test App',
        defaultPage: 'Home',
        pages: [{ name: 'Home', blocks: [{ type: 'test', version: '0.0.0' }] }],
      },
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
    });
    await AppMessages.create({
      AppId: app.id,
      language: 'nl',
      messages: { app: { 'pages.home': 'Tasks' } },
    });

    authorizeStudio();
    const response = await request.patch(
      `/api/apps/${app.id}`,
      createFormData({
        yaml: stripIndent(`
          name: Test App
          defaultPage: Home
          pages:
            - name: Home
              blocks:
                - type: test
                  version: 0.0.0
            - name: Tasks
              blocks:
                - type: test
                  version: 0.0.0
        `),
      }),
    );

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 400 Bad Request
      Content-Type: application/json; charset=utf-8

      {
        "error": "Bad Request",
        "message": "Language “nl”: pages “Tasks” and “Home” share the URL segment “tasks”",
        "statusCode": 400,
      }
    `);
    await app.reload();
    expect(app.definition.pages).toHaveLength(1);
  });

  it('should accept a page rename that leaves a stale translation key behind', async () => {
    const app = await App.create({
      path: 'foo',
      definition: {
        name: 'Test App',
        defaultPage: 'Home',
        pages: [{ name: 'Home', blocks: [{ type: 'test', version: '0.0.0' }] }],
      },
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
    });
    await AppMessages.create({
      AppId: app.id,
      language: 'nl',
      messages: { app: { 'pages.home': 'Welcome' } },
    });

    authorizeStudio();
    const response = await request.patch(
      `/api/apps/${app.id}`,
      createFormData({
        yaml: stripIndent(`
          name: Test App
          defaultPage: Start
          pages:
            - name: Start
              blocks:
                - type: test
                  version: 0.0.0
        `),
      }),
    );

    expect(response.status).toBe(200);
    await app.reload();
    expect(app.definition.pages[0].name).toBe('Start');
  });

  it('should reject removing an icon key which is still used by stored SSO settings', async () => {
    const app = await App.create({
      path: 'foo',
      definition: {
        name: 'Test App',
        defaultPage: 'Test Page',
        icons: { google: { asset: 'google-logo' }, okta: { asset: 'okta-logo' } },
        pages: [{ name: 'Test Page', blocks: [{ type: 'test', version: '0.0.0' }] }],
      },
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
    });
    const { AppOAuth2Secret, AppSamlSecret } = await getAppDB(app.id);
    await AppOAuth2Secret.create({
      authorizationUrl: 'https://example.com/oauth/authorize',
      clientId: 'example_client_id',
      clientSecret: 'example_client_secret',
      icon: 'icon:google',
      name: 'Google',
      scope: 'email openid profile',
      tokenUrl: 'https://example.com/oauth/token',
    });
    await AppSamlSecret.create({
      entityId: 'https://example.com/saml/metadata.xml',
      ssoUrl: 'https://example.com/saml/login',
      idpCertificate: '-----BEGIN CERTIFICATE-----\nIDP\n-----END CERTIFICATE-----',
      icon: 'icon:okta',
      name: 'Okta',
      spCertificate: '-----BEGIN CERTIFICATE-----\nSP\n-----END CERTIFICATE-----',
      spPrivateKey: '-----BEGIN PRIVATE KEY-----\nSP\n-----END PRIVATE KEY-----',
      spPublicKey: '-----BEGIN PUBLIC KEY-----\nSP\n-----END PUBLIC KEY-----',
    });

    authorizeStudio();
    const response = await request.patch(
      `/api/apps/${app.id}`,
      createFormData({
        yaml: stripIndent(`
          name: Test App
          defaultPage: Test Page
          icons:
            microsoft:
              asset: microsoft-logo
          pages:
            - name: Test Page
              blocks:
                - type: test
                  version: 0.0.0
        `),
      }),
    );

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 400 Bad Request
      Content-Type: application/json; charset=utf-8

      {
        "data": {
          "code": "APP_VALIDATION_FAILED",
          "errors": [
            {
              "instance": {
                "microsoft": {
                  "asset": "microsoft-logo",
                },
              },
              "message": "is missing the icon key “google”, which is used by the OAuth2 secret “Google” (id 1)",
              "path": [
                "icons",
              ],
              "property": "instance.icons",
              "stack": "instance.icons is missing the icon key “google”, which is used by the OAuth2 secret “Google” (id 1)",
            },
            {
              "instance": {
                "microsoft": {
                  "asset": "microsoft-logo",
                },
              },
              "message": "is missing the icon key “okta”, which is used by the SAML secret “Okta” (id 1)",
              "path": [
                "icons",
              ],
              "property": "instance.icons",
              "stack": "instance.icons is missing the icon key “okta”, which is used by the SAML secret “Okta” (id 1)",
            },
          ],
        },
        "error": "Bad Request",
        "message": "App validation failed",
        "statusCode": 400,
      }
    `);
    await app.reload();
    expect(app.definition.icons).toStrictEqual({
      google: { asset: 'google-logo' },
      okta: { asset: 'okta-logo' },
    });
  });

  it('should allow changing the asset of an icon key which is used by stored SSO settings', async () => {
    const app = await App.create({
      path: 'foo',
      definition: {
        name: 'Test App',
        defaultPage: 'Test Page',
        icons: { google: { asset: 'google-logo' } },
        pages: [{ name: 'Test Page', blocks: [{ type: 'test', version: '0.0.0' }] }],
      },
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
    });
    const { AppOAuth2Secret } = await getAppDB(app.id);
    await AppOAuth2Secret.create({
      authorizationUrl: 'https://example.com/oauth/authorize',
      clientId: 'example_client_id',
      clientSecret: 'example_client_secret',
      icon: 'icon:google',
      name: 'Google',
      scope: 'email openid profile',
      tokenUrl: 'https://example.com/oauth/token',
    });

    authorizeStudio();
    const response = await request.patch(
      `/api/apps/${app.id}`,
      createFormData({
        yaml: stripIndent(`
          name: Test App
          defaultPage: Test Page
          icons:
            google:
              asset: google-logo-v2
          pages:
            - name: Test Page
              blocks:
                - type: test
                  version: 0.0.0
        `),
      }),
    );

    expect(response.status).toBe(200);
    await app.reload();
    expect(app.definition.icons).toStrictEqual({ google: { asset: 'google-logo-v2' } });
  });

  it('should validate and update css when updating an app', async () => {
    const app = await App.create({
      path: 'bar',
      definition: { name: 'Test App', defaultPage: 'Test Page' },
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
    });

    const form = createFormData({
      definition: {
        name: 'Foobar',
        defaultPage: app.definition.defaultPage,
        pages: [
          {
            name: 'Test Page',
            blocks: [{ type: 'test', version: '0.0.0' }],
          },
        ],
      },
      coreStyle: 'body { color: yellow; }',
      sharedStyle: 'body { color: blue; }',
    });
    authorizeStudio();
    const response = await request.patch<AppType>(`/api/apps/${app.id}`, form);

    const coreStyle = await request.get(`/api/apps/${response.data.id}/style/core`);
    const sharedStyle = await request.get(`/api/apps/${response.data.id}/style/shared`);

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      {
        "$created": "1970-01-01T00:00:00.000Z",
        "$updated": "1970-01-01T00:00:00.000Z",
        "OrganizationId": "testorganization",
        "OrganizationName": "Test Organization",
        "controllerCode": null,
        "controllerImplementations": null,
        "coreStyle": "body { color: yellow; }",
        "definition": {
          "defaultPage": "Test Page",
          "name": "Test App",
        },
        "demoMode": false,
        "displayAppMemberName": false,
        "displayInstallationPrompt": false,
        "domain": null,
        "emailName": null,
        "enableSelfRegistration": true,
        "enableUnsecuredServiceSecrets": false,
        "googleAnalyticsID": null,
        "hasIcon": false,
        "hasMaskableIcon": false,
        "iconBackground": "#ffffff",
        "iconUrl": null,
        "id": 1,
        "locked": "unlocked",
        "metaPixelID": null,
        "msClarityID": null,
        "path": "bar",
        "screenshotUrls": [],
        "sentryDsn": null,
        "sentryEnvironment": null,
        "sharedStyle": "body { color: blue; }",
        "showAppDefinition": false,
        "showAppsembleLogin": false,
        "showAppsembleOAuth2Login": true,
        "skipGroupInvites": false,
        "supportedLanguages": null,
        "template": false,
        "totp": "disabled",
        "version": -1,
        "visibility": "unlisted",
        "yaml": "name: Test App
      defaultPage: Test Page
      ",
      }
    `);
    expect(coreStyle).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: text/css; charset=utf-8

      body { color: yellow; }
    `);
    expect(sharedStyle).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: text/css; charset=utf-8

      body { color: blue; }
    `);
  });

  it('should reject invalid asset references when updating an app', async () => {
    const app = await App.create({
      path: 'bar',
      definition: { name: 'Test App', defaultPage: 'Test Page' },
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
    });

    authorizeStudio();
    const response = await request.patch(
      `/api/apps/${app.id}`,
      createFormData({
        coreStyle: "a{background-image:asset('../admin')}b{background-image:asset('a%2fb')}",
      }),
    );

    expect(response.status).toBe(400);
    expect(response.data.message).toBe('Provided CSS was invalid.');
  });

  it("should create a new app member with role `cron` if doesn't exist already", async () => {
    const app = await App.create(
      {
        path: 'bar',
        definition: {
          name: 'Test App',
          defaultPage: 'Test Page',
          cron: { testCron: { schedule: '*/5 * * * *', action: { type: 'noop' } } },
        },
        vapidPublicKey: 'a',
        vapidPrivateKey: 'b',
        OrganizationId: organization.id,
      },
      { raw: true },
    );
    authorizeStudio();
    const member = await findAppMemberByRole(app.id, 'cron');
    expect(member).toBeNull();
    const response = await request.patch(
      `/api/apps/${app.id}`,
      createFormData({
        yaml: stripIndent(`
          name: 'Test App'
          defaultPage: 'Test Page'
          security:
            cron:
              permissions: []
          pages:
            - name: Test Page
              blocks:
                - type: 'test'
                  version: 0.0.0
          cron:
            testCron:
              schedule: '*/5 * * * *'
              action:
                type: noop
        `),
      }),
    );
    expect(response.status).toBe(200);
    const foundMember = (await findAppMemberByRole(app.id, 'cron'))!;
    expect(foundMember.dataValues).toMatchObject({
      roles: ['cron'],
      email: expect.stringMatching('cron.*example'),
    });
  });

  it('should not allow invalid core stylesheets when updating an app', async () => {
    const app = await App.create(
      {
        path: 'bar',
        definition: { name: 'Test App', defaultPage: 'Test Page' },
        vapidPublicKey: 'a',
        vapidPrivateKey: 'b',
        OrganizationId: organization.id,
      },
      { raw: true },
    );

    const formA = createFormData({
      definition: {
        name: 'Test App',
        defaultPage: 'Test Page',
        path: 'a',
        pages: [
          {
            name: 'Test Page',
            blocks: [{ type: 'test', version: '0.0.0' }],
          },
        ],
      },
      coreStyle: 'this is invalid css',
    });
    authorizeStudio();
    const responseA = await request.patch(`/api/apps/${app.id}`, formA);

    const formB = createFormData({
      definition: {
        name: 'Test App',
        defaultPage: 'Test Page',
        path: 'a',
        pages: [
          {
            name: 'Test Page',
            blocks: [{ type: 'test', version: '0.0.0' }],
          },
        ],
      },
    });
    formB.append('coreStyle', '.foo { margin: 0 auto; }', {
      contentType: 'application/json',
      filename: 'style.json',
    });
    authorizeStudio();
    const responseB = await request.patch(`/api/apps/${app.id}`, formB);

    expect(responseA).toMatchInlineSnapshot(`
      HTTP/1.1 400 Bad Request
      Content-Type: application/json; charset=utf-8

      {
        "error": "Bad Request",
        "message": "Provided CSS was invalid.",
        "statusCode": 400,
      }
    `);
    expect(responseB).toMatchInlineSnapshot(`
      HTTP/1.1 400 Bad Request
      Content-Type: application/json; charset=utf-8

      {
        "errors": [
          {
            "argument": "text",
            "instance": {
              "coreStyle": "",
              "definition": "{"name":"Test App","defaultPage":"Test Page","path":"a","pages":[{"name":"Test Page","blocks":[{"type":"test","version":"0.0.0"}]}]}",
            },
            "message": "must be sent as text, not as a file",
            "name": "format",
            "path": [
              "coreStyle",
            ],
            "property": "instance.coreStyle",
            "schema": {},
            "stack": "instance must be sent as text, not as a file",
          },
        ],
        "message": "Invalid content types found",
      }
    `);
  });

  it('should not allow malformed sentry DSNs when updating an app', async () => {
    const app = await App.create(
      {
        path: 'bar',
        definition: { name: 'Test App', defaultPage: 'Test Page' },
        vapidPublicKey: 'a',
        vapidPrivateKey: 'b',
        OrganizationId: organization.id,
      },
      { raw: true },
    );

    authorizeStudio();
    const response = await request.patch(
      `/api/apps/${app.id}`,
      createFormData({
        sentryDsn: 'https://0123456789abcdef@sentry.io/%',
      }),
    );

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 400 Bad Request
      Content-Type: application/json; charset=utf-8

      {
        "error": "Bad Request",
        "message": "Invalid Sentry DSN",
        "statusCode": 400,
      }
    `);
  });

  it('should not allow invalid shared stylesheets when updating an app', async () => {
    const app = await App.create({
      path: 'bar',
      definition: { name: 'Test App', defaultPage: 'Test Page' },
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
    });

    const formA = createFormData({
      yaml: stripIndent(`
        name: Test App
        defaultPage: Test Page
        pages:
          - name: Test Page
            blocks:
              - type: testblock
      `),
      sharedStyle: 'this is invalid css',
    });
    authorizeStudio();
    const responseA = await request.patch(`/api/apps/${app.id}`, formA);

    const formB = createFormData({
      yaml: stripIndent(`
        name: Test App
        defaultPage: Test Page
        pages:
          - name: Test Page
            blocks:
              - type: testblock
      `),
      sharedStyle: '.foo { margin: 0 auto; }',
    });
    authorizeStudio();
    const responseB = await request.patch(`/api/apps/${app.id}`, formB);

    expect(responseA).toMatchSnapshot();
    expect(responseB).toMatchSnapshot();
  });

  it('should allow removing stylesheets when updating an app', async () => {
    const app = await App.create({
      definition: { name: 'Test App', defaultPage: 'Test Page' },
      path: 'test-app',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
      coreStyle: 'body { color: yellow; }',
      sharedStyle: 'body { color: blue; }',
    });

    authorizeStudio(user);
    const response = await request.patch(
      `/api/apps/${app.id}`,
      createFormData({
        coreStyle: '',
        sharedStyle: '',
      }),
    );
    expect(response.status).toBe(200);
    await app.reload();
    expect(app.coreStyle).toBeNull();
    expect(app.sharedStyle).toBeNull();
  });

  it('should update the app demo mode flag', async () => {
    const app = await App.create(
      {
        path: 'bar',
        definition: { name: 'Test App', defaultPage: 'Test Page' },
        vapidPublicKey: 'a',
        vapidPrivateKey: 'b',
        OrganizationId: organization.id,
      },
      { raw: true },
    );

    authorizeStudio();
    const response = await request.patch(`/api/apps/${app.id}`, createFormData({ demoMode: true }));

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      {
        "$created": "1970-01-01T00:00:00.000Z",
        "$updated": "1970-01-01T00:00:00.000Z",
        "OrganizationId": "testorganization",
        "OrganizationName": "Test Organization",
        "controllerCode": null,
        "controllerImplementations": null,
        "definition": {
          "defaultPage": "Test Page",
          "name": "Test App",
        },
        "demoMode": true,
        "displayAppMemberName": false,
        "displayInstallationPrompt": false,
        "domain": null,
        "emailName": null,
        "enableSelfRegistration": true,
        "enableUnsecuredServiceSecrets": false,
        "googleAnalyticsID": null,
        "hasIcon": false,
        "hasMaskableIcon": false,
        "iconBackground": "#ffffff",
        "iconUrl": null,
        "id": 1,
        "locked": "unlocked",
        "metaPixelID": null,
        "msClarityID": null,
        "path": "bar",
        "screenshotUrls": [],
        "sentryDsn": null,
        "sentryEnvironment": null,
        "showAppDefinition": false,
        "showAppsembleLogin": false,
        "showAppsembleOAuth2Login": true,
        "skipGroupInvites": false,
        "supportedLanguages": null,
        "template": false,
        "totp": "disabled",
        "version": -1,
        "visibility": "unlisted",
        "yaml": "name: Test App
      defaultPage: Test Page
      ",
      }
    `);

    const response2 = await request.patch(
      `/api/apps/${app.id}`,
      createFormData({ demoMode: false }),
    );

    expect(response2).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      {
        "$created": "1970-01-01T00:00:00.000Z",
        "$updated": "1970-01-01T00:00:00.000Z",
        "OrganizationId": "testorganization",
        "OrganizationName": "Test Organization",
        "controllerCode": null,
        "controllerImplementations": null,
        "definition": {
          "defaultPage": "Test Page",
          "name": "Test App",
        },
        "demoMode": false,
        "displayAppMemberName": false,
        "displayInstallationPrompt": false,
        "domain": null,
        "emailName": null,
        "enableSelfRegistration": true,
        "enableUnsecuredServiceSecrets": false,
        "googleAnalyticsID": null,
        "hasIcon": false,
        "hasMaskableIcon": false,
        "iconBackground": "#ffffff",
        "iconUrl": null,
        "id": 1,
        "locked": "unlocked",
        "metaPixelID": null,
        "msClarityID": null,
        "path": "bar",
        "screenshotUrls": [],
        "sentryDsn": null,
        "sentryEnvironment": null,
        "showAppDefinition": false,
        "showAppsembleLogin": false,
        "showAppsembleOAuth2Login": true,
        "skipGroupInvites": false,
        "supportedLanguages": null,
        "template": false,
        "totp": "disabled",
        "version": -1,
        "visibility": "unlisted",
        "yaml": "name: Test App
      defaultPage: Test Page
      ",
      }
    `);
  });

  it('should update the app seed flag', async () => {
    const app = await App.create(
      {
        path: 'bar',
        definition: { name: 'Test App', defaultPage: 'Test Page' },
        vapidPublicKey: 'a',
        vapidPrivateKey: 'b',
        OrganizationId: organization.id,
      },
      { raw: true },
    );

    expect(app.toJSON()).toMatchInlineSnapshot(`
      {
        "$created": "1970-01-01T00:00:00.000Z",
        "$updated": "1970-01-01T00:00:00.000Z",
        "OrganizationId": "testorganization",
        "OrganizationName": undefined,
        "controllerCode": null,
        "controllerImplementations": null,
        "coreStyle": undefined,
        "definition": {
          "defaultPage": "Test Page",
          "name": "Test App",
        },
        "demoMode": false,
        "displayAppMemberName": false,
        "displayInstallationPrompt": false,
        "domain": null,
        "emailName": null,
        "enableSelfRegistration": true,
        "enableUnsecuredServiceSecrets": false,
        "googleAnalyticsID": null,
        "hasIcon": false,
        "hasMaskableIcon": false,
        "iconBackground": "#ffffff",
        "iconUrl": null,
        "id": 1,
        "locked": "unlocked",
        "messages": undefined,
        "metaPixelID": null,
        "msClarityID": null,
        "passwordProtected": undefined,
        "path": "bar",
        "rating": undefined,
        "readmeUrl": undefined,
        "screenshotUrls": undefined,
        "sentryDsn": null,
        "sentryEnvironment": null,
        "sharedStyle": undefined,
        "showAppDefinition": false,
        "showAppsembleLogin": false,
        "showAppsembleOAuth2Login": true,
        "skipGroupInvites": false,
        "supportedLanguages": null,
        "template": false,
        "totp": "disabled",
        "version": -1,
        "visibility": "unlisted",
        "yaml": "name: Test App
      defaultPage: Test Page
      ",
      }
    `);

    authorizeStudio();

    const response = await request.patch(`/api/apps/${app.id}`, createFormData({ demoMode: true }));

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      {
        "$created": "1970-01-01T00:00:00.000Z",
        "$updated": "1970-01-01T00:00:00.000Z",
        "OrganizationId": "testorganization",
        "OrganizationName": "Test Organization",
        "controllerCode": null,
        "controllerImplementations": null,
        "definition": {
          "defaultPage": "Test Page",
          "name": "Test App",
        },
        "demoMode": true,
        "displayAppMemberName": false,
        "displayInstallationPrompt": false,
        "domain": null,
        "emailName": null,
        "enableSelfRegistration": true,
        "enableUnsecuredServiceSecrets": false,
        "googleAnalyticsID": null,
        "hasIcon": false,
        "hasMaskableIcon": false,
        "iconBackground": "#ffffff",
        "iconUrl": null,
        "id": 1,
        "locked": "unlocked",
        "metaPixelID": null,
        "msClarityID": null,
        "path": "bar",
        "screenshotUrls": [],
        "sentryDsn": null,
        "sentryEnvironment": null,
        "showAppDefinition": false,
        "showAppsembleLogin": false,
        "showAppsembleOAuth2Login": true,
        "skipGroupInvites": false,
        "supportedLanguages": null,
        "template": false,
        "totp": "disabled",
        "version": -1,
        "visibility": "unlisted",
        "yaml": "name: Test App
      defaultPage: Test Page
      ",
      }
    `);

    const response2 = await request.patch(`/api/apps/${app.id}`, createFormData({ seed: false }));

    expect(response2).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      {
        "$created": "1970-01-01T00:00:00.000Z",
        "$updated": "1970-01-01T00:00:00.000Z",
        "OrganizationId": "testorganization",
        "OrganizationName": "Test Organization",
        "controllerCode": null,
        "controllerImplementations": null,
        "definition": {
          "defaultPage": "Test Page",
          "name": "Test App",
        },
        "demoMode": true,
        "displayAppMemberName": false,
        "displayInstallationPrompt": false,
        "domain": null,
        "emailName": null,
        "enableSelfRegistration": true,
        "enableUnsecuredServiceSecrets": false,
        "googleAnalyticsID": null,
        "hasIcon": false,
        "hasMaskableIcon": false,
        "iconBackground": "#ffffff",
        "iconUrl": null,
        "id": 1,
        "locked": "unlocked",
        "metaPixelID": null,
        "msClarityID": null,
        "path": "bar",
        "screenshotUrls": [],
        "sentryDsn": null,
        "sentryEnvironment": null,
        "showAppDefinition": false,
        "showAppsembleLogin": false,
        "showAppsembleOAuth2Login": true,
        "skipGroupInvites": false,
        "supportedLanguages": null,
        "template": false,
        "totp": "disabled",
        "version": -1,
        "visibility": "unlisted",
        "yaml": "name: Test App
      defaultPage: Test Page
      ",
      }
    `);
  });

  it('should require permission to update app settings to name a bucket', async () => {
    setArgv({ ...argv, s3AppBucketPrefix: 'tst-' });
    const app = await App.create({
      path: 'bar',
      definition: { name: 'Test App', defaultPage: 'Test Page' },
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
    });
    await OrganizationMember.update(
      { role: PredefinedOrganizationRole.Member },
      { where: { OrganizationId: organization.id, UserId: user.id } },
    );

    authorizeStudio();
    const response = await request.patch(
      `/api/apps/${app.id}`,
      createFormData({ s3Bucket: 'tst-patched-bucket' }),
    );

    expect(response.status).toBe(403);
    await app.reload();
    expect(app.s3Bucket).toBeNull();
  });

  // The single-bucket test job only grants access to that one bucket.
  it.skipIf(process.env.S3_BUCKET)(
    'should keep later assets in the bucket the app is patched to name',
    async () => {
      vi.useRealTimers();
      setArgv({ ...argv, s3AppBucketPrefix: 'tst-' });
      const app = await App.create({
        path: 'bar',
        definition: { name: 'Test App', defaultPage: 'Test Page' },
        vapidPublicKey: 'a',
        vapidPrivateKey: 'b',
        OrganizationId: organization.id,
      });

      authorizeStudio();
      await request.patch(
        `/api/apps/${app.id}`,
        createFormData({ s3Bucket: 'tst-patched-bucket' }),
      );
      const file = Buffer.from('patched bucket');
      const { data: asset } = await request.post<{ id: string }>(
        `/api/apps/${app.id}/assets`,
        createFormData({ file, name: 'patched' }),
      );

      expect(await getS3FileBuffer('tst-patched-bucket', asset.id)).toStrictEqual(file);
    },
  );

  it('should not update the app if app limit is reached', async () => {
    await App.create(
      {
        definition: { name: 'Test App 1', defaultPage: 'Test Page' },
        path: 'test-app',
        vapidPublicKey: 'a',
        vapidPrivateKey: 'b',
        OrganizationId: organization.id,
        visibility: 'public',
      },
      { raw: true },
    );
    await App.create(
      {
        definition: { name: 'Test App 2', defaultPage: 'Test Page' },
        path: 'test-app-2',
        vapidPublicKey: 'c',
        vapidPrivateKey: 'd',
        OrganizationId: organization.id,
        visibility: 'public',
      },
      { raw: true },
    );
    await App.create(
      {
        definition: { name: 'Test App 3', defaultPage: 'Test Page' },
        path: 'test-app-3',
        vapidPublicKey: 'e',
        vapidPrivateKey: 'f',
        OrganizationId: organization.id,
        visibility: 'public',
      },
      { raw: true },
    );
    const testApp = await App.create(
      {
        definition: { name: 'Test App 4', defaultPage: 'Test Page' },
        path: 'test-app-4',
        vapidPublicKey: 'g',
        vapidPrivateKey: 'h',
        OrganizationId: organization.id,
        visibility: 'unlisted',
      },
      { raw: true },
    );

    authorizeStudio();
    const response = await request.patch(
      `/api/apps/${testApp.id}`,
      createFormData({ visibility: 'public' }),
    );

    expect(response.status).toBe(403);
    expect(response.data.message).toBe('App limit reached.');
  });

  it('should update the app if app limit is not reached', async () => {
    await App.create(
      {
        definition: { name: 'Test App 1', defaultPage: 'Test Page' },
        path: 'test-app',
        vapidPublicKey: 'a',
        vapidPrivateKey: 'b',
        OrganizationId: organization.id,
        visibility: 'public',
      },
      { raw: true },
    );
    await App.create(
      {
        definition: { name: 'Test App 2', defaultPage: 'Test Page' },
        path: 'test-app-2',
        vapidPublicKey: 'c',
        vapidPrivateKey: 'd',
        OrganizationId: organization.id,
        visibility: 'public',
      },
      { raw: true },
    );
    const testApp = await App.create(
      {
        definition: { name: 'Test App 3', defaultPage: 'Test Page' },
        path: 'test-app-4',
        vapidPublicKey: 'g',
        vapidPrivateKey: 'h',
        OrganizationId: organization.id,
        visibility: 'unlisted',
      },
      { raw: true },
    );

    authorizeStudio();
    const response = await request.patch(
      `/api/apps/${testApp.id}`,
      createFormData({ visibility: 'public' }),
    );

    expect(response.status).toBe(200);
  });

  it('should update the app if the organization has a subscription, increasing app limit.', async () => {
    const subscription = await OrganizationSubscription.findOne({
      where: { OrganizationId: organization.id },
    });
    expect(subscription).not.toBeNull();
    subscription!.subscriptionPlan = SubscriptionPlanType.Basic;
    await subscription!.save();
    await App.create(
      {
        definition: { name: 'Test App 1', defaultPage: 'Test Page' },
        path: 'test-app',
        vapidPublicKey: 'a',
        vapidPrivateKey: 'b',
        OrganizationId: organization.id,
        visibility: 'public',
      },
      { raw: true },
    );
    await App.create(
      {
        definition: { name: 'Test App 2', defaultPage: 'Test Page' },
        path: 'test-app-2',
        vapidPublicKey: 'c',
        vapidPrivateKey: 'd',
        OrganizationId: organization.id,
        visibility: 'public',
      },
      { raw: true },
    );
    await App.create(
      {
        definition: { name: 'Test App 3', defaultPage: 'Test Page' },
        path: 'test-app-3',
        vapidPublicKey: 'e',
        vapidPrivateKey: 'f',
        OrganizationId: organization.id,
        visibility: 'public',
      },
      { raw: true },
    );
    const testApp = await App.create(
      {
        definition: { name: 'Test App 4', defaultPage: 'Test Page' },
        path: 'test-app-4',
        vapidPublicKey: 'g',
        vapidPrivateKey: 'h',
        OrganizationId: organization.id,
        visibility: 'unlisted',
      },
      { raw: true },
    );

    authorizeStudio();
    const response = await request.patch(
      `/api/apps/${testApp.id}`,
      createFormData({ visibility: 'public' }),
    );

    expect(response.status).toBe(200);
  });
});
