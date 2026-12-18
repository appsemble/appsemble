import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { type IncomingMessage, request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { buffer } from 'node:stream/consumers';
import { crc32, createDeflateRaw } from 'node:zlib';

import { type AppDefinition } from '@appsemble/lang-sdk';
import { getAppAssetLocation, getS3FileBuffer, readFixture } from '@appsemble/node-utils';
import { type App as AppType, PredefinedOrganizationRole } from '@appsemble/types';
import { S3Client } from '@aws-sdk/client-s3';
import { request, setTestApp } from 'axios-test-instance';
import JSZip from 'jszip';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { stringify } from 'yaml';

import {
  App,
  AppReadme,
  AppScreenshot,
  BlockVersion,
  getAppDB,
  Organization,
  OrganizationMember,
  type User,
} from '../../../../models/index.js';
import { setArgv } from '../../../../utils/argv.js';
import { createServer } from '../../../../utils/createServer.js';
import { resourcePartitionName } from '../../../../utils/resourcePartition.js';
import { getResourceUniqueIndexName } from '../../../../utils/resourceUniqueIndexes.js';
import { authorizeStudio, createTestUser } from '../../../../utils/test/authorization.js';

let organization: Organization;
let user: User;

const argv = { host: 'http://localhost', secret: 'test', aesSecret: 'testSecret' };

/**
 * Create a zip archive whose entries are deflated by zlib, which is much faster than JSZip for
 * entries that unpack to gigabytes.
 *
 * @param entries The chunks of each entry by its path.
 * @returns The zip archive.
 */
async function createZip(entries: Record<string, Buffer[]>): Promise<Buffer> {
  const localEntries: Buffer[] = [];
  const centralDirectory: Buffer[] = [];
  let offset = 0;
  for (const [path, chunks] of Object.entries(entries)) {
    const name = Buffer.from(path);
    const data = await buffer(Readable.from(chunks).pipe(createDeflateRaw({ level: 1 })));
    let checksum = 0;
    let size = 0;
    for (const chunk of chunks) {
      checksum = crc32(chunk, checksum);
      size += chunk.length;
    }
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04_03_4b_50);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(8, 8);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(data.length, 18);
    localHeader.writeUInt32LE(size, 22);
    localHeader.writeUInt16LE(name.length, 26);
    // A central directory header repeats the local header fields after its own version field.
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02_01_4b_50);
    centralHeader.writeUInt16LE(20, 4);
    localHeader.copy(centralHeader, 6, 4);
    centralHeader.writeUInt32LE(offset, 42);
    localEntries.push(localHeader, name, data);
    centralDirectory.push(centralHeader, name);
    offset += localHeader.length + name.length + data.length;
  }
  const centralDirectorySize = Buffer.concat(centralDirectory).length;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06_05_4b_50);
  end.writeUInt16LE(centralDirectory.length / 2, 8);
  end.writeUInt16LE(centralDirectory.length / 2, 10);
  end.writeUInt32LE(centralDirectorySize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...localEntries, ...centralDirectory, end]);
}

describe('importApp', () => {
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

    await BlockVersion.create({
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
  });

  afterAll(() => {
    vi.useRealTimers();
  });

  it('should not allow a user with insufficient permissions to import an App', async () => {
    const appDefinition = {
      name: 'Test App',
      defaultPage: 'Test Page',
      pages: [{ name: 'Test Page', blocks: [{ type: 'test', version: '0.0.0' }] }],
    } as AppDefinition;
    const zip = new JSZip();
    zip.file('app-definition.yaml', stringify(appDefinition));
    vi.useRealTimers();
    const content = zip.generateNodeStream();
    await OrganizationMember.update({ role: 'Member' }, { where: { UserId: user.id } });
    authorizeStudio();

    const response = await request.post(
      `/api/organizations/${organization.id}/apps/import`,
      content,
      {
        headers: {
          'Content-Type': 'application/zip',
        },
      },
    );
    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 403 Forbidden
      Content-Type: application/json; charset=utf-8

      {
        "error": "Forbidden",
        "message": "User does not have sufficient organization permissions.",
        "statusCode": 403,
      }
    `);
  });

  it('should refuse a user with insufficient permissions before receiving the zip', async () => {
    vi.useRealTimers();
    await OrganizationMember.update({ role: 'Member' }, { where: { UserId: user.id } });
    const { access_token: accessToken } = authorizeStudio();
    // The announced body is never sent, so only a response that does not wait for it arrives.
    const upload = httpRequest(
      new URL(`/api/organizations/${organization.id}/apps/import`, request.defaults.baseURL),
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${accessToken}`,
          'content-length': 2 ** 20,
          'content-type': 'application/zip',
        },
      },
    );
    upload.flushHeaders();
    const [response] = (await once(upload, 'response')) as [IncomingMessage];
    upload.destroy();

    expect(response.statusCode).toBe(403);
  });

  it('should refuse a file that is not a zip', async () => {
    vi.useRealTimers();
    authorizeStudio();

    const response = await request.post(
      `/api/organizations/${organization.id}/apps/import`,
      'not a zip',
      { headers: { 'Content-Type': 'application/zip' } },
    );

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 400 Bad Request
      Content-Type: application/json; charset=utf-8

      {
        "error": "Bad Request",
        "message": "The imported file is not a valid zip file",
        "statusCode": 400,
      }
    `);
  });

  it('should allow a user with sufficient permissions to import an App', async () => {
    const appDefinition = {
      name: 'Test App',
      defaultPage: 'Test Page',
      pages: [{ name: 'Test Page', blocks: [{ type: 'test', version: '0.0.0' }] }],
      security: {
        guest: {
          permissions: ['$resource:testResource:create'],
        },
      },
      resources: {
        testResource: {
          unique: ['foo'],
          schema: {
            type: 'object',
            additionalProperties: false,
            required: ['foo'],
            properties: { foo: { type: 'string' } },
          },
        },
      },
    } as AppDefinition;
    const zip = new JSZip();
    zip.file('app-definition.yaml', stringify(appDefinition));
    zip.file('icon.png', await readFixture('nodejs-logo.png'));
    zip.file('README.md', 'Default');
    zip.file('README.en.md', 'English');
    zip.file('README.nl.md', 'Dutch');
    zip.file('screenshots/0.png', await readFixture('standing.png'));
    zip.file('screenshots/en/0.png', await readFixture('en-standing.png'));
    zip.file('screenshots/nl/0.png', await readFixture('nl-standing.png'));
    zip.file(
      'resources/testResource.json',
      Buffer.from('[{"foo":"bar", "$clonable":false,"$seed":false, "$ephemeral":false }]'),
    );
    zip.file('assets/10x50.png', await readFixture('10x50.png'));
    vi.useRealTimers();
    const content = zip.generateNodeStream();
    await OrganizationMember.update(
      { role: PredefinedOrganizationRole.Maintainer },
      { where: { UserId: user.id } },
    );
    authorizeStudio();

    const response = await request.post(
      `/api/organizations/${organization.id}/apps/import`,
      content,
      {
        headers: {
          'Content-Type': 'application/zip',
        },
      },
    );

    const { Asset, Resource, sequelize } = await getAppDB(1);
    const indexes = (await sequelize
      .getQueryInterface()
      .showIndex(resourcePartitionName('testResource'))) as {
      name: string;
    }[];
    const resources = await Resource.findAll();

    for (const resource of resources) {
      expect(resource.toJSON()).toMatchInlineSnapshot(
        {
          id: 1,
          foo: 'bar',
          $created: expect.any(String),
          $updated: expect.any(String),
        },
        `
        {
          "$created": Any<String>,
          "$updated": Any<String>,
          "foo": "bar",
          "id": 1,
        }
      `,
      );
    }

    const asset = (await Asset.findOne())!;

    const { bucket, key } = getAppAssetLocation({ id: 1 }, asset.id);
    expect(await getS3FileBuffer(bucket, key)).toStrictEqual(await readFixture('10x50.png'));
    expect(indexes.map(({ name }) => name)).toContain(
      getResourceUniqueIndexName(
        'testResource',
        ['foo'],
        response.data.definition.resources.testResource,
      ),
    );

    const defaultScreenshot = await AppScreenshot.findOne({
      attributes: ['AppId', 'screenshot', 'language', 'index'],
      where: {
        AppId: 1,
        language: 'unspecified',
      },
    });
    expect(defaultScreenshot?.toJSON()).toStrictEqual({
      AppId: 1,
      screenshot: expect.any(Buffer),
      language: 'unspecified',
      index: 0,
    });

    const enScreenshot = await AppScreenshot.findOne({
      attributes: ['AppId', 'screenshot', 'language', 'index'],
      where: {
        AppId: 1,
        language: 'en',
      },
    });
    expect(enScreenshot?.toJSON()).toStrictEqual({
      AppId: 1,
      screenshot: expect.any(Buffer),
      language: 'en',
      index: 0,
    });

    const nlScreenshot = await AppScreenshot.findOne({
      attributes: ['AppId', 'screenshot', 'language', 'index'],
      where: {
        AppId: 1,
        language: 'nl',
      },
    });
    expect(nlScreenshot?.toJSON()).toStrictEqual({
      AppId: 1,
      screenshot: expect.any(Buffer),
      language: 'nl',
      index: 0,
    });

    const defaultReadme = await AppReadme.findOne({
      attributes: ['AppId', 'file', 'language'],
      where: {
        AppId: 1,
        language: 'unspecified',
      },
    });
    expect(defaultReadme?.toJSON()).toStrictEqual({
      AppId: 1,
      file: Buffer.from('Default'),
      language: 'unspecified',
    });

    const enReadme = (await AppReadme.findOne({
      attributes: ['AppId', 'file', 'language'],
      where: {
        AppId: 1,
        language: 'en',
      },
    }))!;
    expect(enReadme.toJSON()).toStrictEqual({
      AppId: 1,
      file: Buffer.from('English'),
      language: 'en',
    });

    const nlReadme = (await AppReadme.findOne({
      attributes: ['AppId', 'file', 'language'],
      where: {
        AppId: 1,
        language: 'nl',
      },
    }))!;
    expect(nlReadme.toJSON()).toStrictEqual({
      AppId: 1,
      file: Buffer.from('Dutch'),
      language: 'nl',
    });

    expect(response.status).toBe(201);
    expect(response).toMatchInlineSnapshot(
      {
        data: {
          $created: expect.any(String),
          $updated: expect.any(String),
          iconUrl: expect.any(String),
        },
      },
      `
      HTTP/1.1 201 Created
      Content-Type: application/json; charset=utf-8

      {
        "$created": Any<String>,
        "$updated": Any<String>,
        "OrganizationId": "testorganization",
        "controllerCode": null,
        "controllerImplementations": null,
        "definition": {
          "defaultPage": "Test Page",
          "name": "Test App",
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
          "resources": {
            "testResource": {
              "schema": {
                "additionalProperties": false,
                "properties": {
                  "foo": {
                    "type": "string",
                  },
                },
                "required": [
                  "foo",
                ],
                "type": "object",
              },
              "unique": [
                "foo",
              ],
            },
          },
          "security": {
            "guest": {
              "permissions": [
                "$resource:testResource:create",
              ],
            },
          },
        },
        "demoMode": false,
        "displayAppMemberName": false,
        "displayInstallationPrompt": false,
        "domain": null,
        "emailName": null,
        "enableSelfRegistration": true,
        "enableUnsecuredServiceSecrets": false,
        "googleAnalyticsID": null,
        "hasIcon": true,
        "hasMaskableIcon": false,
        "iconBackground": "#ffffff",
        "iconUrl": Any<String>,
        "id": 1,
        "locked": "unlocked",
        "metaPixelID": null,
        "msClarityID": null,
        "path": "test-app",
        "sentryDsn": null,
        "sentryEnvironment": null,
        "showAppDefinition": true,
        "showAppsembleLogin": false,
        "showAppsembleOAuth2Login": true,
        "skipGroupInvites": false,
        "supportedLanguages": null,
        "template": false,
        "totp": "disabled",
        "version": 1,
        "visibility": "unlisted",
        "yaml": "name: Test App
      defaultPage: Test Page
      pages:
        - name: Test Page
          blocks:
            - type: test
              version: 0.0.0
      security:
        guest:
          permissions:
            - $resource:testResource:create
      resources:
        testResource:
          unique:
            - foo
          schema:
            type: object
            additionalProperties: false
            required:
              - foo
            properties:
              foo:
                type: string
      ",
      }
    `,
    );
    // The faker time is needed for the rest of the tests to pass after using useRealTimers.
    vi.useFakeTimers();
  });

  it('should handle app path conflict on app import.', async () => {
    await App.create({
      definition: {
        name: 'Test App',
        defaultPage: 'Test Page',
        pages: [{ name: 'Test Page' }],
      },
      path: 'test-app',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
    });
    const appDefinition = {
      name: 'Test App',
      defaultPage: 'Test Page',
      pages: [{ name: 'Test Page', blocks: [{ type: 'test', version: '0.0.0' }] }],
    } as AppDefinition;
    const zip = new JSZip();
    zip.file('app-definition.yaml', stringify(appDefinition));
    zip.file('icon.png', await readFixture('nodejs-logo.png'));
    zip.file('assets/10x50.png', await readFixture('10x50.png'));
    vi.useRealTimers();
    const content = zip.generateNodeStream();
    await OrganizationMember.update(
      { role: PredefinedOrganizationRole.Maintainer },
      { where: { UserId: user.id } },
    );
    authorizeStudio();

    const response = await request.post(
      `/api/organizations/${organization.id}/apps/import`,
      content,
      {
        headers: {
          'Content-Type': 'application/zip',
        },
      },
    );
    expect(response.status).toBe(201);
    expect(response).toMatchInlineSnapshot(
      {
        data: {
          $created: expect.any(String),
          $updated: expect.any(String),
          iconUrl: expect.any(String),
        },
      },
      `
      HTTP/1.1 201 Created
      Content-Type: application/json; charset=utf-8

      {
        "$created": Any<String>,
        "$updated": Any<String>,
        "OrganizationId": "testorganization",
        "controllerCode": null,
        "controllerImplementations": null,
        "definition": {
          "defaultPage": "Test Page",
          "name": "Test App",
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
        "hasIcon": true,
        "hasMaskableIcon": false,
        "iconBackground": "#ffffff",
        "iconUrl": Any<String>,
        "id": 2,
        "locked": "unlocked",
        "metaPixelID": null,
        "msClarityID": null,
        "path": "test-app-2",
        "sentryDsn": null,
        "sentryEnvironment": null,
        "showAppDefinition": true,
        "showAppsembleLogin": false,
        "showAppsembleOAuth2Login": true,
        "skipGroupInvites": false,
        "supportedLanguages": null,
        "template": false,
        "totp": "disabled",
        "version": 1,
        "visibility": "unlisted",
        "yaml": "name: Test App
      defaultPage: Test Page
      pages:
        - name: Test Page
          blocks:
            - type: test
              version: 0.0.0
      ",
      }
    `,
    );
    // The faker time is needed for the rest of the tests to pass after using useRealTimers.
    vi.useFakeTimers();
  });

  it('should store the hash of imported assets', async () => {
    const appDefinition = {
      name: 'Test App',
      defaultPage: 'Test Page',
      pages: [{ name: 'Test Page', blocks: [{ type: 'test', version: '0.0.0' }] }],
    } as AppDefinition;
    const asset = await readFixture('10x50.png');
    const zip = new JSZip();
    zip.file('app-definition.yaml', stringify(appDefinition));
    zip.file('icon.png', await readFixture('nodejs-logo.png'));
    zip.file('assets/10x50.png', asset);
    vi.useRealTimers();
    await OrganizationMember.update(
      { role: PredefinedOrganizationRole.Maintainer },
      { where: { UserId: user.id } },
    );
    authorizeStudio();

    const { data } = await request.post<AppType>(
      `/api/organizations/${organization.id}/apps/import`,
      zip.generateNodeStream(),
      { headers: { 'Content-Type': 'application/zip' } },
    );

    const { Asset } = await getAppDB(data.id!);
    expect((await Asset.findAll()).map(({ sha256 }) => sha256)).toStrictEqual([
      createHash('sha256').update(asset).digest('hex'),
    ]);
  });

  it('should report resource unique conflicts on app import when imported resources contain duplicates', async () => {
    const appDefinition = {
      name: 'Test App',
      defaultPage: 'Test Page',
      pages: [{ name: 'Test Page', blocks: [{ type: 'test', version: '0.0.0' }] }],
      resources: {
        person: {
          unique: ['email'],
          schema: {
            additionalProperties: false,
            properties: {
              email: { format: 'email', type: 'string' },
            },
            required: ['email'],
            type: 'object',
          },
        },
      },
    } as AppDefinition;
    const zip = new JSZip();
    zip.file('app-definition.yaml', stringify(appDefinition));
    zip.file('icon.png', await readFixture('nodejs-logo.png'));
    zip.file(
      'resources/person.json',
      Buffer.from(
        JSON.stringify([
          { email: 'alice@example.com', $clonable: false, $ephemeral: false, $seed: false },
          { email: 'alice@example.com', $clonable: false, $ephemeral: false, $seed: false },
        ]),
      ),
    );
    vi.useRealTimers();
    const content = zip.generateNodeStream();
    await OrganizationMember.update(
      { role: PredefinedOrganizationRole.Maintainer },
      { where: { UserId: user.id } },
    );
    authorizeStudio();

    const response = await request.post(
      `/api/organizations/${organization.id}/apps/import`,
      content,
      {
        headers: {
          'Content-Type': 'application/zip',
        },
      },
    );

    expect(response).toMatchObject({
      status: 409,
      data: {
        message:
          'A resource of type “person” with the same values for fields “email” already exists.',
        statusCode: 409,
      },
    });

    const importedApp = await App.findOne({ where: { path: 'test-app' }, paranoid: false });

    expect(importedApp).toBeNull();

    vi.useFakeTimers();
  });

  it('should reject invalid unique field types on app import', async () => {
    const appDefinition = {
      name: 'Test App',
      defaultPage: 'Test Page',
      pages: [{ name: 'Test Page', blocks: [{ type: 'test', version: '0.0.0' }] }],
      resources: {
        person: {
          unique: ['tags'],
          schema: {
            additionalProperties: false,
            properties: {
              tags: {
                items: { type: 'string' },
                type: 'array',
              },
            },
            type: 'object',
          },
        },
      },
    } as AppDefinition;
    const zip = new JSZip();
    zip.file('app-definition.yaml', stringify(appDefinition));
    zip.file('icon.png', await readFixture('nodejs-logo.png'));
    vi.useRealTimers();
    const content = zip.generateNodeStream();
    await OrganizationMember.update(
      { role: PredefinedOrganizationRole.Maintainer },
      { where: { UserId: user.id } },
    );
    authorizeStudio();

    const response = await request.post(
      `/api/organizations/${organization.id}/apps/import`,
      content,
      {
        headers: {
          'Content-Type': 'application/zip',
        },
      },
    );

    expect(response).toMatchObject({
      status: 400,
      data: {
        message: 'App validation failed',
        statusCode: 400,
      },
    });

    const importedApp = await App.findOne({ where: { path: 'test-app' }, paranoid: false });

    expect(importedApp).toBeNull();

    vi.useFakeTimers();
  });

  it('should report invalid resource values on app import for typed unique constraints', async () => {
    const appDefinition = {
      name: 'Test App',
      defaultPage: 'Test Page',
      pages: [{ name: 'Test Page', blocks: [{ type: 'test', version: '0.0.0' }] }],
      resources: {
        person: {
          unique: ['age'],
          schema: {
            additionalProperties: false,
            properties: {
              age: { type: 'integer' },
            },
            type: 'object',
          },
        },
      },
    } as AppDefinition;
    const zip = new JSZip();
    zip.file('app-definition.yaml', stringify(appDefinition));
    zip.file('icon.png', await readFixture('nodejs-logo.png'));
    zip.file(
      'resources/person.json',
      Buffer.from(
        JSON.stringify([{ age: 'abc', $clonable: false, $ephemeral: false, $seed: false }]),
      ),
    );
    vi.useRealTimers();
    const content = zip.generateNodeStream();
    await OrganizationMember.update(
      { role: PredefinedOrganizationRole.Maintainer },
      { where: { UserId: user.id } },
    );
    authorizeStudio();

    const response = await request.post(
      `/api/organizations/${organization.id}/apps/import`,
      content,
      {
        headers: {
          'Content-Type': 'application/zip',
        },
      },
    );

    expect(response).toMatchObject({
      status: 400,
      data: {
        message:
          'Can’t apply unique constraint to resource “person” for field “age” because some values do not comply with the field schema.',
        statusCode: 400,
      },
    });

    const importedApp = await App.findOne({ where: { path: 'test-app' }, paranoid: false });

    expect(importedApp).toBeNull();

    vi.useFakeTimers();
  });

  it('should reject translations that give two pages the same URL segment', async () => {
    const appDefinition = {
      name: 'Test App',
      defaultPage: 'Home',
      pages: [
        { name: 'Home', blocks: [{ type: 'test', version: '0.0.0' }] },
        { name: 'Tasks', blocks: [{ type: 'test', version: '0.0.0' }] },
      ],
    } as AppDefinition;
    const zip = new JSZip();
    zip.file('app-definition.yaml', stringify(appDefinition));
    zip.file('i18n/nl.json', JSON.stringify({ app: { 'pages.home': 'Tasks' } }));
    vi.useRealTimers();
    const content = zip.generateNodeStream();
    authorizeStudio();

    const response = await request.post(
      `/api/organizations/${organization.id}/apps/import`,
      content,
      { headers: { 'Content-Type': 'application/zip' } },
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
    expect(await App.count()).toBe(0);
  });

  describe('zip file contents', () => {
    let temporaryDirectory: string;

    beforeEach(async () => {
      temporaryDirectory = await mkdtemp(join(tmpdir(), 'appsemble-import-'));
      vi.stubEnv('TMPDIR', temporaryDirectory);
    });

    afterEach(async () => {
      vi.unstubAllEnvs();
      await rm(temporaryDirectory, { force: true, recursive: true });
    });

    async function importAppWithFiles(files: Record<string, Buffer>): Promise<number> {
      const zip = new JSZip();
      zip.file(
        'app-definition.yaml',
        stringify({
          name: 'Test App',
          defaultPage: 'Test Page',
          pages: [{ name: 'Test Page', blocks: [{ type: 'test', version: '0.0.0' }] }],
        }),
      );
      for (const [path, contents] of Object.entries(files)) {
        zip.file(path, contents);
      }
      vi.useRealTimers();
      authorizeStudio();

      const { status } = await request.post(
        `/api/organizations/${organization.id}/apps/import`,
        zip.generateNodeStream(),
        { headers: { 'Content-Type': 'application/zip' } },
      );
      return status;
    }

    it('should remove temporary asset files after uploading the assets', async () => {
      expect(await importAppWithFiles({ 'assets/10x50.png': await readFixture('10x50.png') })).toBe(
        201,
      );
      expect(await readdir(temporaryDirectory)).toStrictEqual([]);
    });

    it('should remove temporary asset files if uploading an asset fails', async () => {
      vi.spyOn(S3Client.prototype, 'send').mockRejectedValueOnce(new Error('S3 unavailable'));

      expect(await importAppWithFiles({ 'assets/10x50.png': await readFixture('10x50.png') })).toBe(
        500,
      );
      expect(await readdir(temporaryDirectory)).toStrictEqual([]);
    });

    it('should remove temporary screenshot files if storing a screenshot fails', async () => {
      // The English screenshot fails first, so the Dutch one is never read.
      const status = await importAppWithFiles({
        'screenshots/en/0.png': Buffer.from('not an image'),
        'screenshots/nl/0.png': await readFixture('standing.png'),
      });

      expect(status).toBe(400);
      expect(await readdir(temporaryDirectory)).toStrictEqual([]);
    });

    it('should refuse an icon that is not an image', async () => {
      expect(await importAppWithFiles({ 'icon.png': Buffer.from('not an image') })).toBe(400);
      expect(await App.count()).toBe(0);
    });

    it.each([
      ['logo.txt', '10x50.png', 'image/png'],
      ['logo.mp4', '10x50.png', 'image/png'],
      ['document.png', 'sample.pdf', 'application/pdf'],
    ])('should derive the MIME type of %s from its content', async (filename, fixture, mime) => {
      expect(await importAppWithFiles({ [`assets/${filename}`]: await readFixture(fixture) })).toBe(
        201,
      );
      const { id } = (await App.findOne())!;
      const response = await request.get(`/api/apps/${id}/assets`);
      expect(response).toMatchObject({ status: 200, data: [{ mime }] });
    });

    it('should keep screenshots with the same filename apart', async () => {
      const first = await readFixture('standing.png');
      const second = await readFixture('en-standing.png');

      const status = await importAppWithFiles({
        'screenshots/first/0.png': first,
        'screenshots/second/0.png': second,
      });

      expect(status).toBe(201);
      const screenshots = await AppScreenshot.findAll({ order: [['index', 'ASC']] });
      expect(screenshots.map(({ screenshot }) => screenshot)).toStrictEqual([first, second]);
    });

    it('should remove uploaded assets if the import fails', async () => {
      const upload = vi.spyOn(await import('@appsemble/node-utils'), 'uploadS3File');

      const status = await importAppWithFiles({
        'assets/10x50.png': await readFixture('10x50.png'),
        'screenshots/0.png': Buffer.from('not an image'),
      });

      expect(status).toBe(400);
      const [[bucket, key]] = upload.mock.calls;
      await expect(getS3FileBuffer(bucket, key)).rejects.toThrow(
        'The specified key does not exist.',
      );
    });
  });

  it.each([
    ['entries together unpack to more than 256 MB', ['README.md', 'README.nl.md'], 128],
    ['asset unpacks to more than 1 GB', ['assets/data.bin'], 1024],
  ])('should refuse a zip whose %s', async (scenario, paths, megabytes) => {
    const megabyte = Buffer.alloc(2 ** 20);
    vi.useRealTimers();
    const content = await createZip({
      'app-definition.yaml': [
        Buffer.from(
          stringify({
            name: 'Test App',
            defaultPage: 'Test Page',
            pages: [{ name: 'Test Page', blocks: [{ type: 'test', version: '0.0.0' }] }],
          }),
        ),
      ],
      ...Object.fromEntries(
        paths.map((path) => [
          path,
          [...Array.from({ length: megabytes }, () => megabyte), Buffer.alloc(1)],
        ]),
      ),
    });
    authorizeStudio();

    const response = await request.post(
      `/api/organizations/${organization.id}/apps/import`,
      content,
      { headers: { 'Content-Type': 'application/zip' } },
    );

    expect([response.status, await App.count()]).toStrictEqual([413, 0]);
  });
});
