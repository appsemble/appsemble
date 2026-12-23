import { createHash } from 'node:crypto';
import { appendFile, cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  getAppAssetLocation,
  getS3FileBuffer,
  readFixture,
  resolveFixture,
} from '@appsemble/node-utils';
import { createServer, createTestUser, models, setArgv } from '@appsemble/server';
import { PredefinedOrganizationRole } from '@appsemble/types';
import { ISODateTimePattern } from '@appsemble/utils';
import { type AxiosTestInstance, setTestApp } from 'axios-test-instance';
import { compare } from 'bcrypt';
import FormData from 'form-data';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import yargs from 'yargs';

import { builder as publishBuilder } from '../commands/app/publish.js';
import { builder as updateBuilder } from '../commands/app/update.js';
import { builder as assetPublishBuilder } from '../commands/asset/publish.js';

import {
  deleteApp,
  getSeedAssetFiles,
  patchApp,
  publishApp,
  publishSeedAssets,
  publishSeedResources,
  resolveAppIdAndRemote,
  traverseAppDirectory,
  updateApp,
  uploadMessages,
  writeAppMessages,
} from './app.js';
import { initAxios } from './initAxios.js';
import { authorizeCLI, createClientCredentials } from './testUtils.js';

const {
  App,
  AppCollection,
  AppCollectionApp,
  AppMessages,
  AppScreenshot,
  BlockVersion,
  Organization,
  OrganizationMember,
  getAppDB,
} = models;
const argv = { host: 'http://localhost', secret: 'test', aesSecret: 'testSecret' };
let user: models.User;
let organization: models.Organization;
let testApp: AxiosTestInstance;
let requests: { length: number; path: string }[];

/**
 * The path of an endpoint the server answers with 404, as a server without that endpoint would.
 */
let missingEndpoint: string | undefined;

const parsedAppMembers = [
  {
    demo: true,
    email: expect.any(String),
    id: expect.any(String),
    name: 'Alice User, Staff',
    role: 'Staff',
    roles: ['Staff', 'User'],
    seed: true,
    timezone: 'Asia/Calcutta',
  },
  {
    demo: true,
    email: expect.any(String),
    id: expect.any(String),
    name: 'Bob Manager',
    role: 'Manager',
    roles: ['Manager'],
    seed: true,
    timezone: 'Europe/Amsterdam',
  },
  {
    demo: true,
    email: expect.any(String),
    id: expect.any(String),
    name: 'Charlie Staff',
    role: 'Staff',
    roles: ['Staff'],
    seed: true,
    timezone: 'Europe/London',
  },
  {
    demo: true,
    email: expect.any(String),
    id: expect.any(String),
    name: 'David User',
    role: 'User',
    roles: ['User'],
    seed: true,
    timezone: 'Australia/Sydney',
  },
  {
    demo: true,
    email: expect.any(String),
    id: expect.any(String),
    name: 'Eva Staff',
    role: 'Staff',
    roles: ['Staff'],
    seed: true,
    timezone: 'Asia/Tokyo',
  },
  {
    demo: true,
    email: expect.any(String),
    id: expect.any(String),
    name: 'Frank User',
    role: 'User',
    roles: ['User'],
    seed: true,
    timezone: 'America/Los_Angeles',
  },
  {
    demo: true,
    email: expect.any(String),
    id: expect.any(String),
    name: 'Grace Manager',
    role: 'Manager',
    roles: ['Manager'],
    seed: true,
    timezone: 'Europe/Berlin',
  },
  {
    demo: true,
    email: expect.any(String),
    id: expect.any(String),
    name: 'Hannah User',
    role: 'User',
    roles: ['User'],
    seed: true,
    timezone: 'Africa/Johannesburg',
  },
  {
    demo: true,
    email: expect.any(String),
    id: expect.any(String),
    name: 'Ian Staff',
    role: 'Staff',
    roles: ['Staff'],
    seed: true,
    timezone: 'America/Toronto',
  },
  {
    demo: true,
    email: expect.any(String),
    id: expect.any(String),
    name: 'Jasmine Manager',
    role: 'Manager',
    roles: ['Manager'],
    seed: true,
    timezone: 'Europe/Amsterdam',
  },
];

describe.each([
  { name: 'publish', builder: publishBuilder },
  { name: 'update', builder: updateBuilder },
])('app $name bucket option', ({ builder }) => {
  it('preserves numeric bucket names', () => {
    const args = builder(yargs(['--s3-bucket', '1e3'])).parseSync();

    expect(args['s3-bucket']).toBe('1e3');
  });

  it('requires a bucket name', () => {
    expect(() =>
      builder(yargs(['--s3-bucket']))
        .exitProcess(false)
        .showHelpOnFail(false)
        .parseSync(),
    ).toThrow('Not enough arguments following: s3-bucket');
  });
});

describe.each([
  { name: 'app publish', builder: publishBuilder },
  { name: 'app update', builder: updateBuilder },
  { name: 'asset publish', builder: assetPublishBuilder },
])('$name chunk size option', ({ builder }) => {
  it('accepts a positive integer', () => {
    const args = builder(yargs(['--chunk-size=1024'])).parseSync();

    expect(args.chunkSize).toBe(1024);
  });

  it.each(['0', '-1', '1.5', 'large'])('rejects %s', (value) => {
    expect(() =>
      builder(yargs([`--chunk-size=${value}`]))
        .exitProcess(false)
        .showHelpOnFail(false)
        .parseSync(),
    ).toThrow('--chunk-size must be a positive integer');
  });
});

describe('app', () => {
  beforeAll(() => {
    vi.useFakeTimers();
    setArgv(argv);
  });

  beforeEach(async () => {
    vi.clearAllTimers();
    vi.setSystemTime(0);
    requests = [];
    missingEndpoint = undefined;
    const server = await createServer({
      middleware(ctx, next) {
        // A body of undeclared length may be of any size.
        const length =
          ctx.request.length ??
          (ctx.request.get('transfer-encoding') ? Number.POSITIVE_INFINITY : 0);
        requests.push({ length, path: ctx.path });
        if (missingEndpoint && ctx.path.startsWith(missingEndpoint)) {
          ctx.status = 404;
          return;
        }
        return next();
      },
    });
    testApp = await setTestApp(server);
    initAxios({ remote: testApp.defaults.baseURL! });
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

  describe('publishSeedResources', () => {
    it.each(['{"foo":42}', '{invalid json'])(
      'rejects invalid replacement and preserves published resources: %s',
      async (contents) => {
        vi.useRealTimers();
        await authorizeCLI('resources:write', testApp);
        const app = await App.create({
          OrganizationId: organization.id,
          vapidPublicKey: '',
          vapidPrivateKey: '',
          definition: {
            name: 'Seed publication',
            defaultPage: '',
            pages: [],
            resources: {
              product: {
                schema: {
                  type: 'object',
                  required: ['foo'],
                  properties: { foo: { type: 'string' } },
                },
              },
            },
          },
        });
        const { Resource } = await getAppDB(app.id);
        const existing = await Resource.create({
          type: 'product',
          data: { foo: 'Heineken' },
          seed: true,
        });
        const path = await mkdtemp(join(tmpdir(), 'seed-publication-'));
        try {
          await mkdir(join(path, 'resources'));
          await writeFile(join(path, 'resources', 'product.json'), contents);
          await expect(
            publishSeedResources(path, app.toJSON(), testApp.defaults.baseURL!),
          ).rejects.toThrow(contents.startsWith('{invalid') ? /Error parsing/ : /400/);
          expect((await Resource.findByPk(existing.id))?.data).toStrictEqual({ foo: 'Heineken' });
          expect(await Resource.count()).toBe(1);
        } finally {
          await rm(path, { recursive: true, force: true });
        }
      },
    );

    it('publishes every file of a resource type and converts CSV fields', async () => {
      vi.useRealTimers();
      await authorizeCLI('resources:write', testApp);
      const app = await App.create({
        OrganizationId: organization.id,
        vapidPublicKey: '',
        vapidPrivateKey: '',
        definition: {
          name: 'Seed publication',
          defaultPage: '',
          pages: [],
          resources: {
            product: {
              schema: {
                type: 'object',
                required: ['foo'],
                properties: { foo: { type: 'string' }, amount: { type: 'number' } },
              },
            },
          },
        },
      });
      const path = await mkdtemp(join(tmpdir(), 'seed-publication-'));
      try {
        await mkdir(join(path, 'resources', 'product'), { recursive: true });
        await writeFile(join(path, 'resources', 'product', 'a.json'), '{"foo":"Heineken"}');
        await writeFile(join(path, 'resources', 'product', 'b.csv'), 'foo,amount\nBrand,5.5\n');
        await publishSeedResources(path, app.toJSON(), testApp.defaults.baseURL!);
        const { Resource } = await getAppDB(app.id);
        expect(
          (await Resource.findAll({ order: [['id', 'ASC']] })).map(({ data }) => data),
        ).toStrictEqual([{ foo: 'Heineken' }, { foo: 'Brand', amount: 5.5 }]);
      } finally {
        await rm(path, { recursive: true, force: true });
      }
    });
  });

  describe('publishSeedAssets', () => {
    let app: models.App;
    let path: string;

    async function publish(assetsClonable = false, chunkSize?: number): Promise<void> {
      const files = await getSeedAssetFiles(join(path, 'assets'));
      await publishSeedAssets(
        path,
        files,
        app.toJSON(),
        testApp.defaults.baseURL!,
        assetsClonable,
        chunkSize,
      );
    }

    async function findAssets(): Promise<models.Asset[]> {
      const { Asset } = await getAppDB(app.id);
      return Asset.findAll({ order: [['name', 'ASC']] });
    }

    function writeAsset(filename: string, content: string): Promise<void> {
      return writeFile(join(path, 'assets', filename), content);
    }

    beforeEach(async () => {
      vi.useRealTimers();
      await authorizeCLI('assets:write', testApp);
      app = await App.create({
        OrganizationId: organization.id,
        vapidPublicKey: '',
        vapidPrivateKey: '',
        definition: { name: 'Seed assets', defaultPage: '', pages: [] },
      });
      path = await mkdtemp(join(tmpdir(), 'seed-assets-'));
      await mkdir(join(path, 'assets'));
    });

    afterEach(async () => {
      await rm(path, { recursive: true, force: true });
      vi.useFakeTimers();
    });

    it('keeps the asset of an unchanged file', async () => {
      await writeAsset('foo.txt', 'foo');
      await publish();
      const [{ id }] = await findAssets();

      await publish();

      expect((await findAssets()).map((asset) => asset.id)).toStrictEqual([id]);
    });

    it('sends an asset larger than the chunk size in chunks', async () => {
      const content = 'x'.repeat(3000);
      await writeAsset('big.txt', content);

      await publish(false, 1024);

      const [asset] = await findAssets();
      const { bucket, key } = getAppAssetLocation({ id: app.id }, asset.id);
      expect(String(await getS3FileBuffer(bucket, key))).toBe(content);
      expect(requests.map(({ path: requestPath }) => requestPath)).toContain(
        `/api/apps/${app.id}/uploads`,
      );
      expect(Math.max(...requests.map(({ length }) => length))).toBeLessThanOrEqual(1024);
    });

    it('replaces the asset of a changed file', async () => {
      await writeAsset('Foo Bar.txt', 'old');
      await publish();
      const [{ id }] = await findAssets();

      await writeAsset('Foo Bar.txt', 'new');
      await publish();

      const assets = await findAssets();
      expect(assets).toHaveLength(1);
      expect(assets[0].id).not.toBe(id);
      const { bucket, key } = getAppAssetLocation({ id: app.id }, assets[0].id);
      expect(String(await getS3FileBuffer(bucket, key))).toBe('new');
    });

    it('replaces an asset without a stored hash once', async () => {
      await writeAsset('foo.txt', 'foo');
      await publish();
      const [legacy] = await findAssets();
      await legacy.update({ sha256: null });

      await publish();
      const [replaced] = await findAssets();
      await publish();

      expect(replaced.id).not.toBe(legacy.id);
      expect((await findAssets()).map((asset) => asset.id)).toStrictEqual([replaced.id]);
    });

    it('replaces an asset when its clonable value differs', async () => {
      await writeAsset('foo.txt', 'foo');
      await publish(false);
      const [{ id }] = await findAssets();

      await publish(true);

      const assets = await findAssets();
      expect(assets).toHaveLength(1);
      expect(assets[0].id).not.toBe(id);
      expect(assets[0].clonable).toBe(true);
    });

    it('keeps an unchanged asset that was uploaded in Studio', async () => {
      const { Asset } = await getAppDB(app.id);
      const { id } = await Asset.create({
        name: 'foo',
        mime: 'text/plain',
        seed: false,
        sha256: createHash('sha256').update('foo').digest('hex'),
      });
      await writeAsset('foo.txt', 'foo');

      await publish();

      expect((await findAssets()).map((asset) => [asset.id, asset.seed])).toStrictEqual([
        [id, false],
      ]);
    });

    it('replaces a changed asset that was uploaded in Studio', async () => {
      const { Asset } = await getAppDB(app.id);
      const { id } = await Asset.create({
        name: 'foo',
        mime: 'text/plain',
        seed: false,
        sha256: createHash('sha256').update('old').digest('hex'),
      });
      await writeAsset('foo.txt', 'new');

      await publish();

      const assets = await findAssets();
      expect(assets).toHaveLength(1);
      expect(assets[0].id).not.toBe(id);
      expect(assets[0].seed).toBe(true);
    });

    it('deletes seed assets without a local file', async () => {
      await writeAsset('foo.txt', 'foo');
      await writeAsset('bar.txt', 'bar');
      await publish();

      await rm(join(path, 'assets', 'bar.txt'));
      await publish();

      expect((await findAssets()).map((asset) => asset.name)).toStrictEqual(['foo']);
    });

    it('keeps non-seed assets without a local file', async () => {
      const { Asset } = await getAppDB(app.id);
      const { id } = await Asset.create({ name: 'studio', mime: 'text/plain', seed: false });

      await publish();

      expect((await findAssets()).map((asset) => asset.id)).toStrictEqual([id]);
    });

    it('changes nothing on the server if two files normalize to the same name', async () => {
      await writeAsset('foo.txt', 'foo');
      await publish();
      const [{ id }] = await findAssets();

      await writeAsset('foo.txt', 'changed');
      await writeAsset('FOO.png', 'collision');

      await expect(publish()).rejects.toThrow(
        /^Asset files (FOO\.png and foo\.txt|foo\.txt and FOO\.png) both normalize to foo$/,
      );
      expect((await findAssets()).map((asset) => asset.id)).toStrictEqual([id]);
    });

    it('changes nothing on the server if a file normalizes to an empty name', async () => {
      await writeAsset('foo.txt', 'foo');
      await publish();
      const [{ id }] = await findAssets();

      await writeAsset('foo.txt', 'changed');
      await writeAsset('日本語.txt', 'no name');

      await expect(publish()).rejects.toThrow('Asset file 日本語.txt normalizes to an empty name');
      expect((await findAssets()).map((asset) => asset.id)).toStrictEqual([id]);
    });

    it('fails and deletes nothing if an upload fails', async () => {
      await writeAsset('foo.txt', 'foo');
      await writeAsset('bar.txt', 'bar');
      await publish();
      const ids = (await findAssets()).map((asset) => asset.id);

      await rm(join(path, 'assets', 'bar.txt'));
      await writeAsset('broken.png', 'not an image');

      await expect(publish()).rejects.toThrow('Request failed with status code 400');
      expect((await findAssets()).map((asset) => asset.id)).toStrictEqual(ids);
    });

    it('fails and keeps the asset of a changed file if its replacement cannot be uploaded', async () => {
      await writeAsset('foo.txt', 'old');
      await publish();
      const [{ id }] = await findAssets();
      missingEndpoint = `/api/apps/${app.id}/uploads`;

      await writeAsset('foo.txt', 'new');

      await expect(publish()).rejects.toThrow('response code: 404');
      const assets = await findAssets();
      expect(assets.map((asset) => asset.id)).toStrictEqual([id]);
      const { bucket, key } = getAppAssetLocation({ id: app.id }, id);
      expect(String(await getS3FileBuffer(bucket, key))).toBe('old');
    });

    it('keeps an unchanged clonable asset', async () => {
      await writeAsset('foo.txt', 'foo');
      await publish(true);
      const [{ id }] = await findAssets();

      await publish(true);

      expect((await findAssets()).map((asset) => asset.id)).toStrictEqual([id]);
    });

    it('replaces all seed assets of a demo app', async () => {
      await app.update({ demoMode: true });
      await writeAsset('foo.txt', 'foo');
      await publish();
      const { Asset } = await getAppDB(app.id);
      const { id } = (await Asset.findOne({ where: { seed: true } }))!;

      await publish();

      const assets = await findAssets();
      expect(assets.map(({ ephemeral, seed }) => ({ ephemeral, seed }))).toStrictEqual(
        expect.arrayContaining([
          { ephemeral: false, seed: true },
          { ephemeral: true, seed: false },
        ]),
      );
      expect(assets).toHaveLength(2);
      expect(assets.map((asset) => asset.id)).not.toContain(id);
    });
  });

  describe('publishApp', () => {
    it('should publish app', async () => {
      vi.useRealTimers();
      const clientCredentials = await authorizeCLI('apps:write resources:write', testApp);
      await publishApp({
        path: resolveFixture('apps/test'),
        organization: organization.id,
        remote: testApp.defaults.baseURL!,
        clientCredentials,
        // Required defaults
        visibility: 'unlisted',
        iconBackground: '#ffffff',
      });
      vi.useFakeTimers();
      const app = (await App.findOne())!;
      expect(app.toJSON()).toMatchInlineSnapshot(
        {
          $created: expect.stringMatching(ISODateTimePattern),
          $updated: expect.stringMatching(ISODateTimePattern),
          iconUrl: expect.any(String),
        },
        `
        {
          "$created": StringMatching /\\\\d\\{4\\}\\(\\.\\\\d\\{2\\}\\)\\{2\\}\\(\\\\s\\|T\\)\\(\\\\d\\{2\\}\\.\\)\\{2\\}\\\\d\\{2\\}/,
          "$updated": StringMatching /\\\\d\\{4\\}\\(\\.\\\\d\\{2\\}\\)\\{2\\}\\(\\\\s\\|T\\)\\(\\\\d\\{2\\}\\.\\)\\{2\\}\\\\d\\{2\\}/,
          "OrganizationId": "testorganization",
          "OrganizationName": undefined,
          "controllerCode": null,
          "controllerImplementations": null,
          "coreStyle": ".tux {
          color: rgb(0 0 0);
        }
        ",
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
              "test": {
                "schema": {
                  "additionalProperties": false,
                  "properties": {
                    "test": {
                      "format": "binary",
                      "type": "string",
                    },
                  },
                  "type": "object",
                },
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
          "hasMaskableIcon": true,
          "iconBackground": "#ffffff",
          "iconUrl": Any<String>,
          "id": 1,
          "locked": "unlocked",
          "messages": undefined,
          "metaPixelID": null,
          "msClarityID": null,
          "passwordProtected": undefined,
          "path": "test-app",
          "rating": undefined,
          "readmeUrl": undefined,
          "screenshotUrls": undefined,
          "sentryDsn": null,
          "sentryEnvironment": null,
          "sharedStyle": ".tux {
          color: rgb(0 0 0);
        }
        ",
          "showAppDefinition": true,
          "showAppsembleLogin": false,
          "showAppsembleOAuth2Login": true,
          "skipGroupInvites": false,
          "supportedLanguages": [
            "en",
          ],
          "template": false,
          "totp": "disabled",
          "version": -1,
          "visibility": "unlisted",
          "yaml": "name: Test App
        defaultPage: Test Page
        resources:
          test:
            schema:
              additionalProperties: false
              type: object
              properties:
                test:
                  type: string
                  format: binary
        pages:
          - name: Test Page
            blocks:
              - type: test
                version: 0.0.0
        ",
        }
      `,
      );
      expect(app.icon).toStrictEqual(await readFixture('apps/test/icon.png'));
      expect(app.maskableIcon).toStrictEqual(await readFixture('apps/test/maskable-icon.png'));
      const { AppBlockStyle, Asset, Resource } = await getAppDB(app.id);
      const appBlockStyle = (await AppBlockStyle.findOne())!;
      expect(appBlockStyle.style).toBe(`.tux {
  color: rgb(0 0 0);
}`);
      const appScreenshot = (await AppScreenshot.findOne())!;
      expect(appScreenshot.screenshot).toStrictEqual(
        await readFixture('apps/test/screenshots/test_en-us.png'),
      );
      const appMessages = await AppMessages.findAll({ order: [['language', 'DESC']] });
      expect(appMessages.map(({ language, messages }) => [language, messages])).toStrictEqual([
        ['nl', JSON.parse(String(await readFixture('apps/test/i18n/nl.json')))],
        ['en', JSON.parse(String(await readFixture('apps/test/i18n/en.json')))],
      ]);
      const resource = await Resource.findAll();
      expect(resource).toStrictEqual([]);
      const asset = await Asset.findAll();
      expect(asset).toStrictEqual([]);
    });

    it('should publish a password protected app', async () => {
      vi.useRealTimers();
      const clientCredentials = await authorizeCLI('apps:write', testApp);
      await publishApp({
        path: resolveFixture('apps/test'),
        organization: organization.id,
        remote: testApp.defaults.baseURL!,
        clientCredentials,
        password: 'open sesame',
        // Required defaults
        visibility: 'unlisted',
        iconBackground: '#ffffff',
      });
      vi.useFakeTimers();
      const app = (await App.findOne())!;
      expect(await compare('open sesame', app.password!)).toBe(true);
    });

    it('should publish an app on the domain of the context', async () => {
      vi.useRealTimers();
      const clientCredentials = await authorizeCLI('apps:write', testApp);
      await publishApp({
        path: resolveFixture('apps/test'),
        context: 'production',
        organization: organization.id,
        remote: testApp.defaults.baseURL!,
        clientCredentials,
        // Required defaults
        visibility: 'unlisted',
        iconBackground: '#ffffff',
      });
      vi.useFakeTimers();
      const app = (await App.findOne())!;
      expect(app.domain).toBe('app.example.com');
    });

    it('should publish an app on the domain passed as a flag', async () => {
      vi.useRealTimers();
      const clientCredentials = await authorizeCLI('apps:write', testApp);
      await publishApp({
        path: resolveFixture('apps/test'),
        organization: organization.id,
        remote: testApp.defaults.baseURL!,
        clientCredentials,
        domain: 'app.example.com',
        // Required defaults
        visibility: 'unlisted',
        iconBackground: '#ffffff',
      });
      vi.useFakeTimers();
      const app = (await App.findOne())!;
      expect(app.domain).toBe('app.example.com');
    });

    it('should publish seed app members with an app', async () => {
      vi.useRealTimers();
      const clientCredentials = await authorizeCLI('apps:write', testApp);
      await publishApp({
        path: resolveFixture('apps/test'),
        organization: organization.id,
        remote: testApp.defaults.baseURL!,
        clientCredentials,
        // Required defaults
        visibility: 'unlisted',
        iconBackground: '#ffffff',
        members: true,
        demoMode: true,
        variant: 'members',
      });
      vi.useFakeTimers();
      const app = await App.findOne({ attributes: ['id', 'definition'] });
      expect(app).not.toBeNull();
      const { AppMember } = await getAppDB(app!.id);
      const members = await AppMember.findAll({
        attributes: ['id', 'name', 'email', 'roles', 'timezone', 'seed', 'demo'],
        where: { demo: true, seed: true },
      });
      expect(members.map((member) => member.dataValues)).toStrictEqual(parsedAppMembers);
    });

    it('should throw an error if the user doesn’t have enough scope permissions', async () => {
      const clientCredentials = await authorizeCLI('', testApp);
      vi.useRealTimers();
      await expect(() =>
        publishApp({
          path: resolveFixture('apps/test'),
          organization: organization.id,
          remote: testApp.defaults.baseURL!,
          clientCredentials,
          // Required defaults
          visibility: 'unlisted',
          iconBackground: '#ffffff',
        }),
      ).rejects.toThrow('Request failed with status code 400');
      vi.useFakeTimers();
      const app = await App.findOne();
      expect(app).toBeNull();
    });

    it('should not publish if dryRun is specified', async () => {
      const clientCredentials = await authorizeCLI('apps:write resources:write', testApp);
      await publishApp({
        path: resolveFixture('apps/test'),
        organization: organization.id,
        remote: testApp.defaults.baseURL!,
        clientCredentials,
        // Required defaults
        visibility: 'unlisted',
        iconBackground: '#ffffff',
        dryRun: true,
      });
      const apps = await App.findAll();
      expect(apps).toStrictEqual([]);
    });

    it('should publish app with resources and assets', async () => {
      vi.useRealTimers();
      const clientCredentials = await authorizeCLI(
        'apps:write resources:write assets:write',
        testApp,
      );
      await publishApp({
        path: resolveFixture('apps/test'),
        organization: organization.id,
        remote: testApp.defaults.baseURL!,
        clientCredentials,
        // Required defaults
        visibility: 'unlisted',
        iconBackground: '#ffffff',
        // Additional
        resources: true,
        assets: true,
      });
      vi.useFakeTimers();
      const app = (await App.findOne())!;
      expect(app.toJSON()).toMatchInlineSnapshot(
        {
          $created: expect.stringMatching(ISODateTimePattern),
          $updated: expect.stringMatching(ISODateTimePattern),
          iconUrl: expect.any(String),
        },
        `
        {
          "$created": StringMatching /\\\\d\\{4\\}\\(\\.\\\\d\\{2\\}\\)\\{2\\}\\(\\\\s\\|T\\)\\(\\\\d\\{2\\}\\.\\)\\{2\\}\\\\d\\{2\\}/,
          "$updated": StringMatching /\\\\d\\{4\\}\\(\\.\\\\d\\{2\\}\\)\\{2\\}\\(\\\\s\\|T\\)\\(\\\\d\\{2\\}\\.\\)\\{2\\}\\\\d\\{2\\}/,
          "OrganizationId": "testorganization",
          "OrganizationName": undefined,
          "controllerCode": null,
          "controllerImplementations": null,
          "coreStyle": ".tux {
          color: rgb(0 0 0);
        }
        ",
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
              "test": {
                "schema": {
                  "additionalProperties": false,
                  "properties": {
                    "test": {
                      "format": "binary",
                      "type": "string",
                    },
                  },
                  "type": "object",
                },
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
          "hasMaskableIcon": true,
          "iconBackground": "#ffffff",
          "iconUrl": Any<String>,
          "id": 1,
          "locked": "unlocked",
          "messages": undefined,
          "metaPixelID": null,
          "msClarityID": null,
          "passwordProtected": undefined,
          "path": "test-app",
          "rating": undefined,
          "readmeUrl": undefined,
          "screenshotUrls": undefined,
          "sentryDsn": null,
          "sentryEnvironment": null,
          "sharedStyle": ".tux {
          color: rgb(0 0 0);
        }
        ",
          "showAppDefinition": true,
          "showAppsembleLogin": false,
          "showAppsembleOAuth2Login": true,
          "skipGroupInvites": false,
          "supportedLanguages": [
            "en",
          ],
          "template": false,
          "totp": "disabled",
          "version": -1,
          "visibility": "unlisted",
          "yaml": "name: Test App
        defaultPage: Test Page
        resources:
          test:
            schema:
              additionalProperties: false
              type: object
              properties:
                test:
                  type: string
                  format: binary
        pages:
          - name: Test Page
            blocks:
              - type: test
                version: 0.0.0
        ",
        }
      `,
      );
      expect(app.icon).toStrictEqual(await readFixture('apps/test/icon.png'));
      expect(app.maskableIcon).toStrictEqual(await readFixture('apps/test/maskable-icon.png'));
      const { AppBlockStyle, Asset, Resource } = await getAppDB(app.id);
      const appBlockStyle = (await AppBlockStyle.findOne())!;
      expect(appBlockStyle.style).toBe(`.tux {
  color: rgb(0 0 0);
}`);
      const appScreenshot = (await AppScreenshot.findOne())!;
      expect(appScreenshot.screenshot).toStrictEqual(
        await readFixture('apps/test/screenshots/test_en-us.png'),
      );
      const appMessages = await AppMessages.findAll({ order: [['language', 'DESC']] });
      expect(appMessages.map(({ language, messages }) => [language, messages])).toStrictEqual([
        ['nl', JSON.parse(String(await readFixture('apps/test/i18n/nl.json')))],
        ['en', JSON.parse(String(await readFixture('apps/test/i18n/en.json')))],
      ]);
      const resources = await Resource.findAll();
      expect(resources.map((r) => r.toJSON())).toMatchInlineSnapshot(
        [
          {
            $created: expect.stringMatching(ISODateTimePattern),
            $updated: expect.stringMatching(ISODateTimePattern),
          },
        ],
        `
      [
        {
          "$created": StringMatching /\\\\d\\{4\\}\\(\\.\\\\d\\{2\\}\\)\\{2\\}\\(\\\\s\\|T\\)\\(\\\\d\\{2\\}\\.\\)\\{2\\}\\\\d\\{2\\}/,
          "$updated": StringMatching /\\\\d\\{4\\}\\(\\.\\\\d\\{2\\}\\)\\{2\\}\\(\\\\s\\|T\\)\\(\\\\d\\{2\\}\\.\\)\\{2\\}\\\\d\\{2\\}/,
          "id": 1,
          "test": "tux",
        },
      ]
    `,
      );
      const assets = await Asset.findAll({ order: [['filename', 'ASC']] });
      const tuxData = await readFixture('apps/test/assets/tux.png');
      expect(
        await Promise.all(
          assets.map((a) => {
            const { bucket, key } = getAppAssetLocation({ id: app.id }, a.id);
            return getS3FileBuffer(bucket, key);
          }),
        ),
      ).toStrictEqual([tuxData]);
    });

    it('should publish the assets of an app after publishing an app without assets', async () => {
      vi.useRealTimers();
      const clientCredentials = await createClientCredentials('apps:write assets:write');
      for (const assets of [false, true]) {
        await publishApp({
          path: resolveFixture('apps/test'),
          organization: organization.id,
          remote: testApp.defaults.baseURL!,
          clientCredentials,
          assets,
          // Required defaults
          visibility: 'unlisted',
          iconBackground: '#ffffff',
        });
      }
      vi.useFakeTimers();
      const { Asset } = await getAppDB(2);
      expect((await Asset.findAll()).map(({ name }) => name)).toStrictEqual(['tux']);
    });

    it('should not create the app if two asset files normalize to the same name', async () => {
      vi.useRealTimers();
      const clientCredentials = await authorizeCLI('apps:write assets:write', testApp);
      const path = await mkdtemp(join(tmpdir(), 'asset-collision-'));
      try {
        await cp(resolveFixture('apps/test'), path, { recursive: true });
        await writeFile(join(path, 'assets', 'TUX.txt'), 'collision');
        await expect(
          publishApp({
            path,
            organization: organization.id,
            remote: testApp.defaults.baseURL!,
            clientCredentials,
            assets: true,
            // Required defaults
            visibility: 'unlisted',
            iconBackground: '#ffffff',
          }),
        ).rejects.toThrow('both normalize to tux');
        expect(await App.count()).toBe(0);
      } finally {
        await rm(path, { recursive: true, force: true });
        vi.useFakeTimers();
      }
    });

    it('should publish app with runtime config', async () => {
      await AppCollection.create({
        name: 'test',
        expertName: 'Expert',
        expertProfileImage: Buffer.alloc(0),
        expertProfileImageMimeType: 'image/png',
        headerImage: Buffer.alloc(0),
        headerImageMimeType: 'image/png',
        OrganizationId: organization.id,
        visibility: 'public',
      });
      vi.useRealTimers();
      const clientCredentials = await authorizeCLI(
        'apps:write resources:write assets:write',
        testApp,
      );
      await publishApp({
        path: resolveFixture('apps/test'),
        organization: organization.id,
        remote: testApp.defaults.baseURL!,
        clientCredentials,
        // Required defaults
        visibility: 'unlisted',
        iconBackground: '#ffffff',
        // Define context
        context: 'test',
      });
      vi.useFakeTimers();
      const app = (await App.findOne())!;
      expect(app.toJSON()).toMatchInlineSnapshot(
        {
          $created: expect.stringMatching(ISODateTimePattern),
          $updated: expect.stringMatching(ISODateTimePattern),
          iconUrl: expect.any(String),
        },
        `
        {
          "$created": StringMatching /\\\\d\\{4\\}\\(\\.\\\\d\\{2\\}\\)\\{2\\}\\(\\\\s\\|T\\)\\(\\\\d\\{2\\}\\.\\)\\{2\\}\\\\d\\{2\\}/,
          "$updated": StringMatching /\\\\d\\{4\\}\\(\\.\\\\d\\{2\\}\\)\\{2\\}\\(\\\\s\\|T\\)\\(\\\\d\\{2\\}\\.\\)\\{2\\}\\\\d\\{2\\}/,
          "OrganizationId": "testorganization",
          "OrganizationName": undefined,
          "controllerCode": null,
          "controllerImplementations": null,
          "coreStyle": ".tux {
          color: rgb(0 0 0);
        }
        ",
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
              "test": {
                "schema": {
                  "additionalProperties": false,
                  "properties": {
                    "test": {
                      "format": "binary",
                      "type": "string",
                    },
                  },
                  "type": "object",
                },
              },
            },
          },
          "demoMode": true,
          "displayAppMemberName": false,
          "displayInstallationPrompt": false,
          "domain": null,
          "emailName": null,
          "enableSelfRegistration": true,
          "enableUnsecuredServiceSecrets": false,
          "googleAnalyticsID": "test",
          "hasIcon": true,
          "hasMaskableIcon": true,
          "iconBackground": "#000000",
          "iconUrl": Any<String>,
          "id": 1,
          "locked": "unlocked",
          "messages": undefined,
          "metaPixelID": null,
          "msClarityID": null,
          "passwordProtected": undefined,
          "path": "test-app",
          "rating": undefined,
          "readmeUrl": undefined,
          "screenshotUrls": undefined,
          "sentryDsn": "https://public@sentry.example.com/1",
          "sentryEnvironment": "test",
          "sharedStyle": ".tux {
          color: rgb(0 0 0);
        }
        ",
          "showAppDefinition": true,
          "showAppsembleLogin": false,
          "showAppsembleOAuth2Login": true,
          "skipGroupInvites": false,
          "supportedLanguages": [
            "en",
          ],
          "template": true,
          "totp": "disabled",
          "version": -1,
          "visibility": "public",
          "yaml": "name: Test App
        defaultPage: Test Page
        resources:
          test:
            schema:
              additionalProperties: false
              type: object
              properties:
                test:
                  type: string
                  format: binary
        pages:
          - name: Test Page
            blocks:
              - type: test
                version: 0.0.0
        ",
        }
      `,
      );
      expect(app.icon).toStrictEqual(await readFixture('apps/test/icon.png'));
      expect(app.maskableIcon).toStrictEqual(await readFixture('apps/test/maskable-icon.png'));
      const { AppBlockStyle, Asset, Resource } = await getAppDB(app.id);
      const appBlockStyle = (await AppBlockStyle.findOne())!;
      expect(appBlockStyle.style).toBe(`.tux {
  color: rgb(0 0 0);
}`);
      const appScreenshot = (await AppScreenshot.findOne())!;
      expect(appScreenshot.screenshot).toStrictEqual(
        await readFixture('apps/test/screenshots/test_en-us.png'),
      );
      const appMessages = await AppMessages.findAll({ order: [['language', 'DESC']] });
      expect(appMessages.map(({ language, messages }) => [language, messages])).toStrictEqual([
        ['nl', JSON.parse(String(await readFixture('apps/test/i18n/nl.json')))],
        ['en', JSON.parse(String(await readFixture('apps/test/i18n/en.json')))],
      ]);
      const resources = await Resource.findAll();
      expect(resources.map((r) => r.toJSON())).toMatchInlineSnapshot(
        [
          {
            $created: expect.stringMatching(ISODateTimePattern),
            $updated: expect.stringMatching(ISODateTimePattern),
          },
          {
            $created: expect.stringMatching(ISODateTimePattern),
            $updated: expect.stringMatching(ISODateTimePattern),
          },
        ],
        `
      [
        {
          "$created": StringMatching /\\\\d\\{4\\}\\(\\.\\\\d\\{2\\}\\)\\{2\\}\\(\\\\s\\|T\\)\\(\\\\d\\{2\\}\\.\\)\\{2\\}\\\\d\\{2\\}/,
          "$updated": StringMatching /\\\\d\\{4\\}\\(\\.\\\\d\\{2\\}\\)\\{2\\}\\(\\\\s\\|T\\)\\(\\\\d\\{2\\}\\.\\)\\{2\\}\\\\d\\{2\\}/,
          "id": 1,
          "test": "tux",
        },
        {
          "$created": StringMatching /\\\\d\\{4\\}\\(\\.\\\\d\\{2\\}\\)\\{2\\}\\(\\\\s\\|T\\)\\(\\\\d\\{2\\}\\.\\)\\{2\\}\\\\d\\{2\\}/,
          "$ephemeral": true,
          "$updated": StringMatching /\\\\d\\{4\\}\\(\\.\\\\d\\{2\\}\\)\\{2\\}\\(\\\\s\\|T\\)\\(\\\\d\\{2\\}\\.\\)\\{2\\}\\\\d\\{2\\}/,
          "id": 2,
          "test": "tux",
        },
      ]
    `,
      );
      const assets = await Asset.findAll({ order: [['filename', 'ASC']] });
      const tuxData = await readFixture('apps/test/assets/tux.png');
      expect(
        await Promise.all(
          assets.map((a) => {
            const { bucket, key } = getAppAssetLocation({ id: app.id }, a.id);
            return getS3FileBuffer(bucket, key);
          }),
        ),
      ).toStrictEqual([tuxData, tuxData]);
      const appCollectionApp = (await AppCollectionApp.findOne())!;
      expect(appCollectionApp.AppId).toBe(1);
      expect(appCollectionApp.AppCollectionId).toBe(1);
    });

    it('should publish app with app variant patches applied', async () => {
      vi.useRealTimers();
      const clientCredentials = await authorizeCLI(
        'apps:write resources:write assets:write',
        testApp,
      );
      await publishApp({
        path: resolveFixture('apps/test'),
        organization: organization.id,
        remote: testApp.defaults.baseURL!,
        clientCredentials,
        // Required defaults
        visibility: 'unlisted',
        iconBackground: '#ffffff',
        // Define app variant
        variant: 'tux',
        resources: true,
        assets: true,
      });
      vi.useFakeTimers();
      const app = (await App.findOne())!;
      expect(app.toJSON()).toMatchInlineSnapshot(
        {
          $created: expect.stringMatching(ISODateTimePattern),
          $updated: expect.stringMatching(ISODateTimePattern),
          iconUrl: expect.any(String),
        },
        `
        {
          "$created": StringMatching /\\\\d\\{4\\}\\(\\.\\\\d\\{2\\}\\)\\{2\\}\\(\\\\s\\|T\\)\\(\\\\d\\{2\\}\\.\\)\\{2\\}\\\\d\\{2\\}/,
          "$updated": StringMatching /\\\\d\\{4\\}\\(\\.\\\\d\\{2\\}\\)\\{2\\}\\(\\\\s\\|T\\)\\(\\\\d\\{2\\}\\.\\)\\{2\\}\\\\d\\{2\\}/,
          "OrganizationId": "testorganization",
          "OrganizationName": undefined,
          "controllerCode": null,
          "controllerImplementations": null,
          "coreStyle": ".tux{color:rgb(1 2 3)}",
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
              "test": {
                "schema": {
                  "additionalProperties": false,
                  "properties": {
                    "tux": {
                      "format": "binary",
                      "type": "string",
                    },
                  },
                  "type": "object",
                },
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
          "hasMaskableIcon": true,
          "iconBackground": "#ffffff",
          "iconUrl": Any<String>,
          "id": 1,
          "locked": "unlocked",
          "messages": undefined,
          "metaPixelID": null,
          "msClarityID": null,
          "passwordProtected": undefined,
          "path": "test-app",
          "rating": undefined,
          "readmeUrl": undefined,
          "screenshotUrls": undefined,
          "sentryDsn": null,
          "sentryEnvironment": null,
          "sharedStyle": ".tux{color:rgb(1 2 3)}",
          "showAppDefinition": true,
          "showAppsembleLogin": false,
          "showAppsembleOAuth2Login": true,
          "skipGroupInvites": false,
          "supportedLanguages": [
            "en",
          ],
          "template": false,
          "totp": "disabled",
          "version": -1,
          "visibility": "unlisted",
          "yaml": "name: Test App
        defaultPage: Test Page
        resources:
          test:
            schema:
              additionalProperties: false
              type: object
              properties:
                tux:
                  type: string
                  format: binary
        pages:
          - name: Test Page
            blocks:
              - type: test
                version: 0.0.0
        ",
        }
      `,
      );
      expect(app.icon).toStrictEqual(await readFixture('apps/test/variants/tux/icon.png'));
      expect(app.maskableIcon).toStrictEqual(
        await readFixture('apps/test/variants/tux/maskable-icon.png'),
      );
      const { AppBlockStyle, Asset, Resource } = await getAppDB(app.id);
      const appBlockStyle = (await AppBlockStyle.findOne())!;
      expect(appBlockStyle.style).toBe('.tux{color:rgb(1 2 3)}');
      const appScreenshot = (await AppScreenshot.findOne())!;
      expect(appScreenshot.screenshot).toStrictEqual(
        await readFixture('apps/test/variants/tux/screenshots/tux.png'),
      );
      const appMessages = await AppMessages.findAll({ order: [['language', 'DESC']] });
      const messages = JSON.parse(
        String(await readFixture('apps/test/variants/tux/patches/messages.json')),
      );
      expect(appMessages.map(({ language, messages: msgs }) => [language, msgs])).toStrictEqual([
        ['nl', messages.nl],
        ['en', messages.en],
      ]);
      const resources = await Resource.findAll();
      expect(resources.map((r) => r.toJSON())).toMatchInlineSnapshot(
        [
          {
            $created: expect.stringMatching(ISODateTimePattern),
            $updated: expect.stringMatching(ISODateTimePattern),
          },
        ],
        `
      [
        {
          "$created": StringMatching /\\\\d\\{4\\}\\(\\.\\\\d\\{2\\}\\)\\{2\\}\\(\\\\s\\|T\\)\\(\\\\d\\{2\\}\\.\\)\\{2\\}\\\\d\\{2\\}/,
          "$updated": StringMatching /\\\\d\\{4\\}\\(\\.\\\\d\\{2\\}\\)\\{2\\}\\(\\\\s\\|T\\)\\(\\\\d\\{2\\}\\.\\)\\{2\\}\\\\d\\{2\\}/,
          "id": 1,
          "tux": "small-tux",
        },
      ]
    `,
      );
      const assets = await Asset.findAll({ order: [['filename', 'ASC']] });
      const tuxData = await readFixture('apps/test/variants/tux/assets/small-tux.png');
      expect(
        await Promise.all(
          assets.map((a) => {
            const { bucket, key } = getAppAssetLocation({ id: app.id }, a.id);
            return getS3FileBuffer(bucket, key);
          }),
        ),
      ).toStrictEqual([tuxData]);
    });

    describe('app variant message patches', () => {
      let appPath: string;

      beforeEach(async () => {
        appPath = join(await mkdtemp(join(tmpdir(), 'appsemble-variant-')), 'test');
        await cp(resolveFixture('apps/test'), appPath, { recursive: true });
      });

      afterEach(async () => {
        await rm(join(appPath, '..'), { recursive: true, force: true });
      });

      async function publishTuxVariant(messagesPatch: unknown): Promise<Record<string, unknown>> {
        await writeFile(
          join(appPath, 'variants/tux/patches/messages.json'),
          JSON.stringify(messagesPatch),
        );
        vi.useRealTimers();
        try {
          const clientCredentials = await authorizeCLI('apps:write', testApp);
          await publishApp({
            path: appPath,
            organization: organization.id,
            remote: testApp.defaults.baseURL!,
            clientCredentials,
            // Required defaults
            visibility: 'unlisted',
            iconBackground: '#ffffff',
            variant: 'tux',
          });
        } finally {
          vi.useFakeTimers();
        }
        const appMessages = await AppMessages.findAll();
        return Object.fromEntries(
          appMessages.map(({ language, messages }) => [language, messages]),
        );
      }

      it('should delete message keys patched to null', async () => {
        // The base app has a login page which the variant removes, along with its translations.
        await appendFile(
          join(appPath, 'app-definition.yaml'),
          '  - name: Login\n    blocks:\n      - type: test\n        version: 0.0.0\n',
        );
        await writeFile(
          join(appPath, 'i18n/nl.json'),
          JSON.stringify({
            app: { name: 'Test App', 'pages.test-page': 'Test Pagina', 'pages.login': 'Inloggen' },
          }),
        );
        await writeFile(
          join(appPath, 'i18n/en.json'),
          JSON.stringify({
            app: { name: 'Test App', 'pages.test-page': 'Test Page', 'pages.login': 'Login' },
          }),
        );
        await writeFile(
          join(appPath, 'variants/tux/patches/app-definition.json'),
          JSON.stringify([[['pages', 1]]]),
        );

        const messages = await publishTuxVariant({
          nl: { app: { 'pages.login': null } },
          en: { app: { 'pages.login': null } },
        });

        expect(messages).toStrictEqual({
          nl: { app: { name: 'Test App', 'pages.test-page': 'Test Pagina' } },
          en: { app: { name: 'Test App', 'pages.test-page': 'Test Page' } },
        });
      });

      it('should deep merge message patches into the original messages', async () => {
        const messages = await publishTuxVariant({
          nl: { app: { name: 'Tux App' } },
        });

        expect(messages).toStrictEqual({
          nl: { app: { name: 'Tux App', 'pages.test-page': 'Test Pagina' } },
          en: { app: { name: 'Test App', 'pages.test-page': 'Test Page' } },
        });
      });

      it('should patch the remaining languages after a language without messages', async () => {
        const messages = await publishTuxVariant({
          fr: { app: { name: 'Tux App' } },
          nl: { app: { name: 'Tux App' } },
        });

        expect(messages).toStrictEqual({
          nl: { app: { name: 'Tux App', 'pages.test-page': 'Test Pagina' } },
          en: { app: { name: 'Test App', 'pages.test-page': 'Test Page' } },
        });
      });

      it('should delete the messages of a language patched to null', async () => {
        const messages = await publishTuxVariant({ nl: null });

        expect(messages).toStrictEqual({
          en: { app: { name: 'Test App', 'pages.test-page': 'Test Page' } },
        });
      });
    });

    it('should publish app variables and secrets', async () => {
      vi.useRealTimers();
      const clientCredentials = await authorizeCLI('apps:write resources:write', testApp);
      process.env.TEST_VARIABLE_1 = 'test-variable-1';
      process.env.TEST_VARIABLE_2 = 'test-variable-2';

      process.env.TEST_SECRET = 'test-secret';

      process.env.TEST_SERVICE_URL_PATTERNS = 'http://localhost:1234';
      process.env.TEST_SERVICE_IDENTIFIER = 'Authorization';
      process.env.TEST_SERVICE_SECRET = 'secret';

      process.env.TEST_SAML_IDP_CERTIFICATE = 'certificate';
      process.env.TEST_SAML_ENTITY_ID = 'http://localhost:1234';
      process.env.TEST_SAML_SSO_URL = 'http://localhost:1234';

      process.env.TEST_OAUTH2_AUTHORIZATION_URL = 'http://localhost:1234';
      process.env.TEST_OAUTH2_TOKEN_URL = 'http://localhost:1234';
      process.env.TEST_OAUTH2_USER_INFO_URL = 'http://localhost:1234';
      process.env.TEST_OAUTH2_CLIENT_ID = 'id';
      process.env.TEST_OAUTH2_CLIENT_SECRET = 'secret';

      process.env.TEST_SCIM_TOKEN = 'token';

      process.env.TEST_SSL_KEY = 'key';
      process.env.TEST_SSL_CERTIFICATE = 'certificate';

      await publishApp({
        path: resolveFixture('apps/test'),
        organization: organization.id,
        remote: testApp.defaults.baseURL!,
        clientCredentials,
        visibility: 'unlisted',
        iconBackground: '#ffffff',
      });

      vi.useFakeTimers();

      const app = (await App.findOne({
        attributes: ['id', 'scimEnabled', 'scimToken', 'sslKey', 'sslCertificate'],
        where: {
          id: 1,
        },
      }))!;

      expect({
        scimEnabled: app.scimEnabled,
        scimToken: app.scimToken,
        sslKey: app.sslKey,
        sslCertificate: app.sslCertificate,
      }).toStrictEqual({
        scimEnabled: true,
        scimToken: expect.any(Buffer),
        sslKey: 'key',
        sslCertificate: 'certificate',
      });

      const { AppOAuth2Secret, AppSamlSecret, AppServiceSecret, AppVariable } = await getAppDB(
        app.id,
      );
      const appVariables = await AppVariable.findAll({
        attributes: ['name', 'value'],
      });

      expect(appVariables[0].toJSON()).toStrictEqual({
        name: 'test-variable-inline',
        value: 'inline',
      });

      expect(appVariables[1].toJSON()).toStrictEqual({
        name: 'test-variable',
        value: 'test-variable-1.test-variable-2',
      });

      const appServiceSecret = (await AppServiceSecret.findOne({
        attributes: ['name', 'authenticationMethod', 'urlPatterns', 'identifier', 'secret'],
      }))!;

      expect(appServiceSecret.toJSON()).toStrictEqual({
        name: 'test-service-secret',
        authenticationMethod: 'custom-header',
        urlPatterns: 'http://localhost:1234',
        identifier: 'Authorization',
        secret: expect.any(Buffer),
      });

      const appSamlSecret = (await AppSamlSecret.findOne({
        attributes: [
          'name',
          'icon',
          'nameAttribute',
          'emailAttribute',
          'idpCertificate',
          'entityId',
          'ssoUrl',
        ],
      }))!;

      expect(appSamlSecret.toJSON()).toStrictEqual({
        emailAttribute: 'email',
        emailVerifiedAttribute: null,
        entityId: 'http://localhost:1234',
        groupAttribute: null,
        icon: 'redhat',
        id: 1,
        idpCertificate: 'certificate',
        name: 'test-saml-secret',
        nameAttribute: 'name',
        objectIdAttribute: null,
        roleMappings: null,
        ssoUrl: 'http://localhost:1234',
        spCertificate: expect.any(String),
      });

      const appOauth2Secret = (await AppOAuth2Secret.findOne({
        attributes: [
          'name',
          'icon',
          'scope',
          'remapper',
          'authorizationUrl',
          'tokenUrl',
          'userInfoUrl',
          'clientId',
          'clientSecret',
        ],
      }))!;

      expect({
        authorizationUrl: appOauth2Secret.authorizationUrl,
        clientId: appOauth2Secret.clientId,
        clientSecret: appOauth2Secret.clientSecret,
        icon: appOauth2Secret.icon,
        name: appOauth2Secret.name,
        remapper: appOauth2Secret.remapper,
        scope: appOauth2Secret.scope,
        tokenUrl: appOauth2Secret.tokenUrl,
        userInfoUrl: appOauth2Secret.userInfoUrl,
      }).toStrictEqual({
        authorizationUrl: 'http://localhost:1234',
        clientId: 'id',
        clientSecret: 'secret',
        icon: 'redhat',
        name: 'test-oauth2-secret',
        remapper: [{ prop: 'email' }],
        scope: 'email openid profile',
        tokenUrl: 'http://localhost:1234',
        userInfoUrl: 'http://localhost:1234',
      });
    });

    it('should validate and throw if there’s an error before publishing an app', async () => {
      await BlockVersion.destroy({
        where: {
          version: '0.0.0',
          OrganizationId: 'appsemble',
          name: 'test',
        },
      });
      vi.useRealTimers();
      const clientCredentials = await authorizeCLI('apps:write resources:write', testApp);
      await expect(() =>
        publishApp({
          path: resolveFixture('apps/test'),
          organization: organization.id,
          remote: testApp.defaults.baseURL!,
          clientCredentials,
          // Required defaults
          visibility: 'unlisted',
          iconBackground: '#ffffff',
        }),
      ).rejects.toThrow('is not a known block type');
      const app = await App.findOne();
      expect(app).toBeNull();
    });
  });

  describe('updateApp', () => {
    let app: models.App;

    beforeEach(async () => {
      app = await App.create({
        path: 'test-app',
        definition: { name: 'Test App', defaultPage: 'Test Page' },
        vapidPublicKey: 'a',
        vapidPrivateKey: 'b',
        visibility: 'public',
        OrganizationId: organization.id,
      });
    });

    it('should not update the app if two asset files normalize to the same name', async () => {
      vi.useRealTimers();
      const clientCredentials = await authorizeCLI('apps:write assets:write', testApp);
      const path = await mkdtemp(join(tmpdir(), 'asset-collision-'));
      const { definition } = app;
      try {
        await cp(resolveFixture('apps/test'), path, { recursive: true });
        await writeFile(join(path, 'assets', 'TUX.txt'), 'collision');
        await expect(
          updateApp({
            id: app.id,
            path,
            remote: testApp.defaults.baseURL!,
            clientCredentials,
            assets: true,
            // Required defaults
            visibility: 'unlisted',
            iconBackground: '#ffffff',
            force: false,
          }),
        ).rejects.toThrow('both normalize to tux');
        await app.reload();
        expect(app.definition).toStrictEqual(definition);
      } finally {
        await rm(path, { recursive: true, force: true });
        vi.useFakeTimers();
      }
    });

    it('should fail and not change the assets of an app without the assets:write scope', async () => {
      vi.useRealTimers();
      const { Asset } = await getAppDB(app.id);
      const { id } = await Asset.create({ name: 'tux', mime: 'text/plain', seed: true });
      const clientCredentials = await authorizeCLI('apps:write', testApp);

      await expect(
        updateApp({
          id: app.id,
          path: resolveFixture('apps/test'),
          remote: testApp.defaults.baseURL!,
          clientCredentials,
          assets: true,
          // Required defaults
          visibility: 'unlisted',
          iconBackground: '#ffffff',
          force: false,
        }),
      ).rejects.toThrow('Request failed with status code 400');
      vi.useFakeTimers();

      // Updating an app replaces its app database instance and closes the old one once idle.
      const appDB = await getAppDB(app.id);
      expect((await appDB.Asset.findAll()).map((asset) => asset.id)).toStrictEqual([id]);
    });

    it('should set the app password', async () => {
      vi.useRealTimers();
      const clientCredentials = await authorizeCLI('apps:write', testApp);

      await updateApp({
        id: app.id,
        path: resolveFixture('apps/test'),
        remote: testApp.defaults.baseURL!,
        clientCredentials,
        password: 'open sesame',
        // Required defaults
        visibility: 'unlisted',
        iconBackground: '#ffffff',
        force: false,
      });
      vi.useFakeTimers();

      await app.reload();
      expect(await compare('open sesame', app.password!)).toBe(true);
    });

    it('should set the domain of the context', async () => {
      vi.useRealTimers();
      const clientCredentials = await authorizeCLI('apps:write', testApp);

      await updateApp({
        id: app.id,
        path: resolveFixture('apps/test'),
        context: 'production',
        remote: testApp.defaults.baseURL!,
        clientCredentials,
        // Required defaults
        visibility: 'unlisted',
        iconBackground: '#ffffff',
        force: false,
      });
      vi.useFakeTimers();

      await app.reload();
      expect(app.domain).toBe('app.example.com');
    });

    it('should set the domain passed as a flag', async () => {
      vi.useRealTimers();
      const clientCredentials = await authorizeCLI('apps:write', testApp);

      await updateApp({
        id: app.id,
        path: resolveFixture('apps/test'),
        remote: testApp.defaults.baseURL!,
        clientCredentials,
        domain: 'app.example.com',
        // Required defaults
        visibility: 'unlisted',
        iconBackground: '#ffffff',
        force: false,
      });
      vi.useFakeTimers();

      await app.reload();
      expect(app.domain).toBe('app.example.com');
    });

    it('should keep the domain of the app if the context has none', async () => {
      vi.useRealTimers();
      await app.update({ domain: 'app.example.com' });
      const clientCredentials = await authorizeCLI('apps:write', testApp);

      await updateApp({
        id: app.id,
        path: resolveFixture('apps/test'),
        context: 'notFound',
        remote: testApp.defaults.baseURL!,
        clientCredentials,
        // Required defaults
        visibility: 'unlisted',
        iconBackground: '#ffffff',
        force: false,
      });
      vi.useFakeTimers();

      await app.reload();
      expect(app.domain).toBe('app.example.com');
    });

    it('should upload the seed assets of a demo app again on every update', async () => {
      vi.useRealTimers();
      const clientCredentials = await authorizeCLI('apps:write assets:write', testApp);
      const update = (): Promise<void> =>
        updateApp({
          id: app.id,
          path: resolveFixture('apps/test'),
          remote: testApp.defaults.baseURL!,
          clientCredentials,
          assets: true,
          demoMode: true,
          // Required defaults
          visibility: 'unlisted',
          iconBackground: '#ffffff',
          force: false,
        });
      const findSeedAssetIds = async (): Promise<string[]> => {
        const { Asset } = await getAppDB(app.id);
        return (await Asset.findAll({ where: { seed: true } })).map(({ id }) => id);
      };

      await update();
      const firstIds = await findSeedAssetIds();
      await update();
      const secondIds = await findSeedAssetIds();
      vi.useFakeTimers();

      expect(firstIds).not.toHaveLength(0);
      expect(secondIds).toHaveLength(firstIds.length);
      expect(secondIds.filter((id) => firstIds.includes(id))).toStrictEqual([]);
    });

    it('should update app', async () => {
      vi.useRealTimers();
      const clientCredentials = await authorizeCLI('apps:write resources:write', testApp);
      await updateApp({
        id: app.id,
        path: resolveFixture('apps/test'),
        remote: testApp.defaults.baseURL!,
        clientCredentials,
        // Required defaults
        visibility: 'unlisted',
        iconBackground: '#ffffff',
        force: false,
      });
      vi.useFakeTimers();
      await app.reload();
      expect(app.toJSON()).toMatchInlineSnapshot(
        {
          $created: expect.stringMatching(ISODateTimePattern),
          $updated: expect.stringMatching(ISODateTimePattern),
          iconUrl: expect.any(String),
        },
        `
        {
          "$created": StringMatching /\\\\d\\{4\\}\\(\\.\\\\d\\{2\\}\\)\\{2\\}\\(\\\\s\\|T\\)\\(\\\\d\\{2\\}\\.\\)\\{2\\}\\\\d\\{2\\}/,
          "$updated": StringMatching /\\\\d\\{4\\}\\(\\.\\\\d\\{2\\}\\)\\{2\\}\\(\\\\s\\|T\\)\\(\\\\d\\{2\\}\\.\\)\\{2\\}\\\\d\\{2\\}/,
          "OrganizationId": "testorganization",
          "OrganizationName": undefined,
          "controllerCode": null,
          "controllerImplementations": null,
          "coreStyle": ".tux {
          color: rgb(0 0 0);
        }
        ",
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
              "test": {
                "schema": {
                  "additionalProperties": false,
                  "properties": {
                    "test": {
                      "format": "binary",
                      "type": "string",
                    },
                  },
                  "type": "object",
                },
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
          "hasMaskableIcon": true,
          "iconBackground": "#ffffff",
          "iconUrl": Any<String>,
          "id": 1,
          "locked": "unlocked",
          "messages": undefined,
          "metaPixelID": null,
          "msClarityID": null,
          "passwordProtected": undefined,
          "path": "test-app",
          "rating": undefined,
          "readmeUrl": undefined,
          "screenshotUrls": undefined,
          "sentryDsn": null,
          "sentryEnvironment": null,
          "sharedStyle": ".tux {
          color: rgb(0 0 0);
        }
        ",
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
        resources:
          test:
            schema:
              additionalProperties: false
              type: object
              properties:
                test:
                  type: string
                  format: binary
        pages:
          - name: Test Page
            blocks:
              - type: test
                version: 0.0.0
        ",
        }
      `,
      );
      expect(app.icon).toStrictEqual(await readFixture('apps/test/icon.png'));
      expect(app.maskableIcon).toStrictEqual(await readFixture('apps/test/maskable-icon.png'));
      const { AppBlockStyle, Asset, Resource } = await getAppDB(app.id);
      const appBlockStyle = (await AppBlockStyle.findOne())!;
      expect(appBlockStyle.style).toBe(`.tux {
  color: rgb(0 0 0);
}`);
      const appScreenshot = (await AppScreenshot.findOne())!;
      expect(appScreenshot.screenshot).toStrictEqual(
        await readFixture('apps/test/screenshots/test_en-us.png'),
      );
      const appMessages = await AppMessages.findAll({ order: [['language', 'DESC']] });
      expect(appMessages.map(({ language, messages }) => [language, messages])).toStrictEqual([
        ['nl', JSON.parse(String(await readFixture('apps/test/i18n/nl.json')))],
        ['en', JSON.parse(String(await readFixture('apps/test/i18n/en.json')))],
      ]);
      const resource = await Resource.findAll();
      expect(resource).toStrictEqual([]);
      const asset = await Asset.findAll();
      expect(asset).toStrictEqual([]);
    });

    it('should publish seed app members if members is set to true', async () => {
      vi.useRealTimers();
      const clientCredentials = await authorizeCLI('apps:write', testApp);
      await updateApp({
        id: app.id,
        path: resolveFixture('apps/test'),
        remote: testApp.defaults.baseURL!,
        clientCredentials,
        // Required defaults
        visibility: 'unlisted',
        iconBackground: '#ffffff',
        demoMode: true,
        force: false,
        variant: 'members',
        members: true,
      });
      await app.reload({ attributes: ['id'] });
      const { AppMember } = await getAppDB(app!.id);
      const appMembers = await AppMember.findAll({
        attributes: ['id', 'name', 'email', 'roles', 'timezone', 'seed', 'demo'],
        where: { demo: true, seed: true },
      });
      expect(appMembers.map((member) => member.dataValues)).toStrictEqual(parsedAppMembers);
    });

    it('should throw an error if the user doesn’t have enough scope permissions', async () => {
      const clientCredentials = await authorizeCLI('', testApp);
      vi.useRealTimers();
      await expect(() =>
        updateApp({
          id: app.id,
          force: false,
          path: resolveFixture('apps/test'),
          remote: testApp.defaults.baseURL!,
          clientCredentials,
          // Required defaults
          visibility: 'unlisted',
          iconBackground: '#ffffff',
        }),
      ).rejects.toThrow('Request failed with status code 400');
      vi.useFakeTimers();
      await app.reload();
      expect(app).toMatchObject({
        path: 'test-app',
        definition: { name: 'Test App', defaultPage: 'Test Page' },
        vapidPublicKey: 'a',
        vapidPrivateKey: 'b',
        visibility: 'public',
        OrganizationId: organization.id,
      });
    });

    it('should update app with resources and assets', async () => {
      vi.useRealTimers();
      const clientCredentials = await authorizeCLI(
        'apps:write resources:write assets:write',
        testApp,
      );
      await updateApp({
        id: app.id,
        path: resolveFixture('apps/test'),
        remote: testApp.defaults.baseURL!,
        clientCredentials,
        // Required defaults
        visibility: 'unlisted',
        iconBackground: '#ffffff',
        force: false,
        // Additional
        resources: true,
        assets: true,
      });
      vi.useFakeTimers();
      await app.reload();
      expect(app.toJSON()).toMatchInlineSnapshot(
        {
          $created: expect.stringMatching(ISODateTimePattern),
          $updated: expect.stringMatching(ISODateTimePattern),
          iconUrl: expect.any(String),
        },
        `
        {
          "$created": StringMatching /\\\\d\\{4\\}\\(\\.\\\\d\\{2\\}\\)\\{2\\}\\(\\\\s\\|T\\)\\(\\\\d\\{2\\}\\.\\)\\{2\\}\\\\d\\{2\\}/,
          "$updated": StringMatching /\\\\d\\{4\\}\\(\\.\\\\d\\{2\\}\\)\\{2\\}\\(\\\\s\\|T\\)\\(\\\\d\\{2\\}\\.\\)\\{2\\}\\\\d\\{2\\}/,
          "OrganizationId": "testorganization",
          "OrganizationName": undefined,
          "controllerCode": null,
          "controllerImplementations": null,
          "coreStyle": ".tux {
          color: rgb(0 0 0);
        }
        ",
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
              "test": {
                "schema": {
                  "additionalProperties": false,
                  "properties": {
                    "test": {
                      "format": "binary",
                      "type": "string",
                    },
                  },
                  "type": "object",
                },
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
          "hasMaskableIcon": true,
          "iconBackground": "#ffffff",
          "iconUrl": Any<String>,
          "id": 1,
          "locked": "unlocked",
          "messages": undefined,
          "metaPixelID": null,
          "msClarityID": null,
          "passwordProtected": undefined,
          "path": "test-app",
          "rating": undefined,
          "readmeUrl": undefined,
          "screenshotUrls": undefined,
          "sentryDsn": null,
          "sentryEnvironment": null,
          "sharedStyle": ".tux {
          color: rgb(0 0 0);
        }
        ",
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
        resources:
          test:
            schema:
              additionalProperties: false
              type: object
              properties:
                test:
                  type: string
                  format: binary
        pages:
          - name: Test Page
            blocks:
              - type: test
                version: 0.0.0
        ",
        }
      `,
      );
      expect(app.icon).toStrictEqual(await readFixture('apps/test/icon.png'));
      expect(app.maskableIcon).toStrictEqual(await readFixture('apps/test/maskable-icon.png'));
      const { AppBlockStyle, Asset, Resource } = await getAppDB(app.id);
      const appBlockStyle = (await AppBlockStyle.findOne())!;
      expect(appBlockStyle.style).toBe(`.tux {
  color: rgb(0 0 0);
}`);
      const appScreenshot = (await AppScreenshot.findOne())!;
      expect(appScreenshot.screenshot).toStrictEqual(
        await readFixture('apps/test/screenshots/test_en-us.png'),
      );
      const appMessages = await AppMessages.findAll({ order: [['language', 'DESC']] });
      expect(appMessages.map(({ language, messages }) => [language, messages])).toStrictEqual([
        ['nl', JSON.parse(String(await readFixture('apps/test/i18n/nl.json')))],
        ['en', JSON.parse(String(await readFixture('apps/test/i18n/en.json')))],
      ]);
      const resources = await Resource.findAll();
      expect(resources.map((r) => r.toJSON())).toMatchInlineSnapshot(
        [
          {
            $created: expect.stringMatching(ISODateTimePattern),
            $updated: expect.stringMatching(ISODateTimePattern),
          },
        ],
        `
      [
        {
          "$created": StringMatching /\\\\d\\{4\\}\\(\\.\\\\d\\{2\\}\\)\\{2\\}\\(\\\\s\\|T\\)\\(\\\\d\\{2\\}\\.\\)\\{2\\}\\\\d\\{2\\}/,
          "$updated": StringMatching /\\\\d\\{4\\}\\(\\.\\\\d\\{2\\}\\)\\{2\\}\\(\\\\s\\|T\\)\\(\\\\d\\{2\\}\\.\\)\\{2\\}\\\\d\\{2\\}/,
          "id": 1,
          "test": "tux",
        },
      ]
    `,
      );
      const assets = await Asset.findAll({ order: [['filename', 'ASC']] });
      const tuxData = await readFixture('apps/test/assets/tux.png');
      expect(
        await Promise.all(
          assets.map((a) => {
            const { bucket, key } = getAppAssetLocation({ id: app.id }, a.id);
            return getS3FileBuffer(bucket, key);
          }),
        ),
      ).toStrictEqual([tuxData]);
    });

    it('should update app with runtime config', async () => {
      await AppCollection.create({
        name: 'test',
        expertName: 'Expert',
        expertProfileImage: Buffer.alloc(0),
        expertProfileImageMimeType: 'image/png',
        headerImage: Buffer.alloc(0),
        headerImageMimeType: 'image/png',
        OrganizationId: organization.id,
        visibility: 'public',
      });
      vi.useRealTimers();
      const clientCredentials = await authorizeCLI(
        'apps:write resources:write assets:write',
        testApp,
      );
      await updateApp({
        path: resolveFixture('apps/test'),
        id: app.id,
        remote: testApp.defaults.baseURL!,
        clientCredentials,
        // Required defaults
        visibility: 'unlisted',
        iconBackground: '#ffffff',
        force: false,
        // Define context
        context: 'test',
      });
      vi.useFakeTimers();
      await app.reload();
      expect(app.toJSON()).toMatchInlineSnapshot(
        {
          $created: expect.stringMatching(ISODateTimePattern),
          $updated: expect.stringMatching(ISODateTimePattern),
          iconUrl: expect.any(String),
        },
        `
        {
          "$created": StringMatching /\\\\d\\{4\\}\\(\\.\\\\d\\{2\\}\\)\\{2\\}\\(\\\\s\\|T\\)\\(\\\\d\\{2\\}\\.\\)\\{2\\}\\\\d\\{2\\}/,
          "$updated": StringMatching /\\\\d\\{4\\}\\(\\.\\\\d\\{2\\}\\)\\{2\\}\\(\\\\s\\|T\\)\\(\\\\d\\{2\\}\\.\\)\\{2\\}\\\\d\\{2\\}/,
          "OrganizationId": "testorganization",
          "OrganizationName": undefined,
          "controllerCode": null,
          "controllerImplementations": null,
          "coreStyle": ".tux {
          color: rgb(0 0 0);
        }
        ",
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
              "test": {
                "schema": {
                  "additionalProperties": false,
                  "properties": {
                    "test": {
                      "format": "binary",
                      "type": "string",
                    },
                  },
                  "type": "object",
                },
              },
            },
          },
          "demoMode": true,
          "displayAppMemberName": false,
          "displayInstallationPrompt": false,
          "domain": null,
          "emailName": null,
          "enableSelfRegistration": true,
          "enableUnsecuredServiceSecrets": false,
          "googleAnalyticsID": "test",
          "hasIcon": true,
          "hasMaskableIcon": true,
          "iconBackground": "#000000",
          "iconUrl": Any<String>,
          "id": 1,
          "locked": "studioLock",
          "messages": undefined,
          "metaPixelID": null,
          "msClarityID": null,
          "passwordProtected": undefined,
          "path": "test-app",
          "rating": undefined,
          "readmeUrl": undefined,
          "screenshotUrls": undefined,
          "sentryDsn": "https://public@sentry.example.com/1",
          "sentryEnvironment": "test",
          "sharedStyle": ".tux {
          color: rgb(0 0 0);
        }
        ",
          "showAppDefinition": false,
          "showAppsembleLogin": false,
          "showAppsembleOAuth2Login": true,
          "skipGroupInvites": false,
          "supportedLanguages": null,
          "template": true,
          "totp": "disabled",
          "version": -1,
          "visibility": "public",
          "yaml": "name: Test App
        defaultPage: Test Page
        resources:
          test:
            schema:
              additionalProperties: false
              type: object
              properties:
                test:
                  type: string
                  format: binary
        pages:
          - name: Test Page
            blocks:
              - type: test
                version: 0.0.0
        ",
        }
      `,
      );
      expect(app.icon).toStrictEqual(await readFixture('apps/test/icon.png'));
      expect(app.maskableIcon).toStrictEqual(await readFixture('apps/test/maskable-icon.png'));
      const { AppBlockStyle, Asset, Resource } = await getAppDB(app.id);
      const appBlockStyle = (await AppBlockStyle.findOne())!;
      expect(appBlockStyle.style).toBe(`.tux {
  color: rgb(0 0 0);
}`);
      const appScreenshot = (await AppScreenshot.findOne())!;
      expect(appScreenshot.screenshot).toStrictEqual(
        await readFixture('apps/test/screenshots/test_en-us.png'),
      );
      const appMessages = await AppMessages.findAll({ order: [['language', 'DESC']] });
      expect(appMessages.map(({ language, messages }) => [language, messages])).toStrictEqual([
        ['nl', JSON.parse(String(await readFixture('apps/test/i18n/nl.json')))],
        ['en', JSON.parse(String(await readFixture('apps/test/i18n/en.json')))],
      ]);
      const resources = await Resource.findAll();
      expect(resources.map((r) => r.toJSON())).toMatchInlineSnapshot(
        [
          {
            $created: expect.stringMatching(ISODateTimePattern),
            $updated: expect.stringMatching(ISODateTimePattern),
          },
          {
            $created: expect.stringMatching(ISODateTimePattern),
            $updated: expect.stringMatching(ISODateTimePattern),
          },
        ],
        `
      [
        {
          "$created": StringMatching /\\\\d\\{4\\}\\(\\.\\\\d\\{2\\}\\)\\{2\\}\\(\\\\s\\|T\\)\\(\\\\d\\{2\\}\\.\\)\\{2\\}\\\\d\\{2\\}/,
          "$updated": StringMatching /\\\\d\\{4\\}\\(\\.\\\\d\\{2\\}\\)\\{2\\}\\(\\\\s\\|T\\)\\(\\\\d\\{2\\}\\.\\)\\{2\\}\\\\d\\{2\\}/,
          "id": 1,
          "test": "tux",
        },
        {
          "$created": StringMatching /\\\\d\\{4\\}\\(\\.\\\\d\\{2\\}\\)\\{2\\}\\(\\\\s\\|T\\)\\(\\\\d\\{2\\}\\.\\)\\{2\\}\\\\d\\{2\\}/,
          "$ephemeral": true,
          "$updated": StringMatching /\\\\d\\{4\\}\\(\\.\\\\d\\{2\\}\\)\\{2\\}\\(\\\\s\\|T\\)\\(\\\\d\\{2\\}\\.\\)\\{2\\}\\\\d\\{2\\}/,
          "id": 2,
          "test": "tux",
        },
      ]
    `,
      );
      const assets = await Asset.findAll({ order: [['filename', 'ASC']] });
      const tuxData = await readFixture('apps/test/assets/tux.png');
      expect(
        await Promise.all(
          assets.map((a) => {
            const { bucket, key } = getAppAssetLocation({ id: app.id }, a.id);
            return getS3FileBuffer(bucket, key);
          }),
        ),
      ).toStrictEqual([tuxData, tuxData]);
      // TODO: not yet implemented
      // const appCollectionApp = await AppCollectionApp.findOne();
      // expect(appCollectionApp.AppId).toBe(1);
      // expect(appCollectionApp.AppCollectionId).toBe(1);
    });

    it('should update app with app variant patches applied', async () => {
      vi.useRealTimers();
      const clientCredentials = await authorizeCLI(
        'apps:write resources:write assets:write',
        testApp,
      );
      await updateApp({
        path: resolveFixture('apps/test'),
        id: app.id,
        remote: testApp.defaults.baseURL!,
        clientCredentials,
        // Required defaults
        visibility: 'unlisted',
        iconBackground: '#ffffff',
        force: false,
        // Define app variant
        variant: 'tux',
        resources: true,
        assets: true,
      });
      vi.useFakeTimers();
      await app.reload();
      expect(app.toJSON()).toMatchInlineSnapshot(
        {
          $created: expect.stringMatching(ISODateTimePattern),
          $updated: expect.stringMatching(ISODateTimePattern),
          iconUrl: expect.any(String),
        },
        `
        {
          "$created": StringMatching /\\\\d\\{4\\}\\(\\.\\\\d\\{2\\}\\)\\{2\\}\\(\\\\s\\|T\\)\\(\\\\d\\{2\\}\\.\\)\\{2\\}\\\\d\\{2\\}/,
          "$updated": StringMatching /\\\\d\\{4\\}\\(\\.\\\\d\\{2\\}\\)\\{2\\}\\(\\\\s\\|T\\)\\(\\\\d\\{2\\}\\.\\)\\{2\\}\\\\d\\{2\\}/,
          "OrganizationId": "testorganization",
          "OrganizationName": undefined,
          "controllerCode": null,
          "controllerImplementations": null,
          "coreStyle": ".tux{color:rgb(1 2 3)}",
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
              "test": {
                "schema": {
                  "additionalProperties": false,
                  "properties": {
                    "tux": {
                      "format": "binary",
                      "type": "string",
                    },
                  },
                  "type": "object",
                },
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
          "hasMaskableIcon": true,
          "iconBackground": "#ffffff",
          "iconUrl": Any<String>,
          "id": 1,
          "locked": "unlocked",
          "messages": undefined,
          "metaPixelID": null,
          "msClarityID": null,
          "passwordProtected": undefined,
          "path": "test-app",
          "rating": undefined,
          "readmeUrl": undefined,
          "screenshotUrls": undefined,
          "sentryDsn": null,
          "sentryEnvironment": null,
          "sharedStyle": ".tux{color:rgb(1 2 3)}",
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
        resources:
          test:
            schema:
              additionalProperties: false
              type: object
              properties:
                tux:
                  type: string
                  format: binary
        pages:
          - name: Test Page
            blocks:
              - type: test
                version: 0.0.0
        ",
        }
      `,
      );
      expect(app.icon).toStrictEqual(await readFixture('apps/test/variants/tux/icon.png'));
      expect(app.maskableIcon).toStrictEqual(
        await readFixture('apps/test/variants/tux/maskable-icon.png'),
      );
      const { AppBlockStyle, Asset, Resource } = await getAppDB(app.id);
      const appBlockStyle = (await AppBlockStyle.findOne())!;
      expect(appBlockStyle.style).toBe('.tux{color:rgb(1 2 3)}');
      const appScreenshot = (await AppScreenshot.findOne())!;
      expect(appScreenshot.screenshot).toStrictEqual(
        await readFixture('apps/test/variants/tux/screenshots/tux.png'),
      );
      const appMessages = await AppMessages.findAll({ order: [['language', 'DESC']] });
      const messages = JSON.parse(
        String(await readFixture('apps/test/variants/tux/patches/messages.json')),
      );
      expect(appMessages.map(({ language, messages: msgs }) => [language, msgs])).toStrictEqual([
        ['nl', messages.nl],
        ['en', messages.en],
      ]);
      const resources = await Resource.findAll();
      expect(resources.map((r) => r.toJSON())).toMatchInlineSnapshot(
        [
          {
            $created: expect.stringMatching(ISODateTimePattern),
            $updated: expect.stringMatching(ISODateTimePattern),
          },
        ],
        `
      [
        {
          "$created": StringMatching /\\\\d\\{4\\}\\(\\.\\\\d\\{2\\}\\)\\{2\\}\\(\\\\s\\|T\\)\\(\\\\d\\{2\\}\\.\\)\\{2\\}\\\\d\\{2\\}/,
          "$updated": StringMatching /\\\\d\\{4\\}\\(\\.\\\\d\\{2\\}\\)\\{2\\}\\(\\\\s\\|T\\)\\(\\\\d\\{2\\}\\.\\)\\{2\\}\\\\d\\{2\\}/,
          "id": 1,
          "tux": "small-tux",
        },
      ]
    `,
      );
      const assets = await Asset.findAll();
      expect(assets.map((a) => a.filename)).toStrictEqual(['small-tux.png']);
    });

    it('should update app variables and secrets', async () => {
      vi.useRealTimers();
      const clientCredentials = await authorizeCLI('apps:write resources:write', testApp);
      process.env.TEST_VARIABLE_1 = 'test-variable-1';
      process.env.TEST_VARIABLE_2 = 'test-variable-2';

      process.env.TEST_SECRET = 'test-secret';

      process.env.TEST_SERVICE_URL_PATTERNS = 'http://localhost:1234';
      process.env.TEST_SERVICE_IDENTIFIER = 'Authorization';
      process.env.TEST_SERVICE_SECRET = 'secret';

      process.env.TEST_SAML_IDP_CERTIFICATE = 'certificate';
      process.env.TEST_SAML_ENTITY_ID = 'http://localhost:1234';
      process.env.TEST_SAML_SSO_URL = 'http://localhost:1234';

      process.env.TEST_OAUTH2_AUTHORIZATION_URL = 'http://localhost:1234';
      process.env.TEST_OAUTH2_TOKEN_URL = 'http://localhost:1234';
      process.env.TEST_OAUTH2_USER_INFO_URL = 'http://localhost:1234';
      process.env.TEST_OAUTH2_CLIENT_ID = 'id';
      process.env.TEST_OAUTH2_CLIENT_SECRET = 'secret';

      process.env.TEST_SCIM_TOKEN = 'token';

      process.env.TEST_SSL_KEY = 'key';
      process.env.TEST_SSL_CERTIFICATE = 'certificate';

      await updateApp({
        id: 1,
        path: resolveFixture('apps/test'),
        remote: testApp.defaults.baseURL!,
        clientCredentials,
        visibility: 'unlisted',
        iconBackground: '#ffffff',
        force: true,
      });

      vi.useFakeTimers();

      const updatedApp = (await App.findOne({
        attributes: ['scimEnabled', 'scimToken', 'sslKey', 'sslCertificate'],
        where: {
          id: 1,
        },
      }))!;

      expect({
        scimEnabled: updatedApp.scimEnabled,
        scimToken: updatedApp.scimToken,
        sslKey: updatedApp.sslKey,
        sslCertificate: updatedApp.sslCertificate,
      }).toStrictEqual({
        scimEnabled: true,
        scimToken: expect.any(Buffer),
        sslKey: 'key',
        sslCertificate: 'certificate',
      });

      const { AppOAuth2Secret, AppSamlSecret, AppServiceSecret, AppVariable } = await getAppDB(
        app.id,
      );
      const appVariables = await AppVariable.findAll({
        attributes: ['name', 'value'],
      });

      expect(appVariables[0].toJSON()).toStrictEqual({
        name: 'test-variable-inline',
        value: 'inline',
      });

      expect(appVariables[1].toJSON()).toStrictEqual({
        name: 'test-variable',
        value: 'test-variable-1.test-variable-2',
      });

      const appServiceSecret = (await AppServiceSecret.findOne({
        attributes: ['name', 'authenticationMethod', 'urlPatterns', 'identifier', 'secret'],
      }))!;

      expect(appServiceSecret.toJSON()).toStrictEqual({
        name: 'test-service-secret',
        authenticationMethod: 'custom-header',
        urlPatterns: 'http://localhost:1234',
        identifier: 'Authorization',
        secret: expect.any(Buffer),
      });

      const appSamlSecret = (await AppSamlSecret.findOne({
        attributes: [
          'name',
          'icon',
          'nameAttribute',
          'emailAttribute',
          'idpCertificate',
          'entityId',
          'ssoUrl',
        ],
      }))!;

      expect(appSamlSecret.toJSON()).toStrictEqual({
        emailAttribute: 'email',
        emailVerifiedAttribute: null,
        entityId: 'http://localhost:1234',
        groupAttribute: null,
        icon: 'redhat',
        id: 1,
        idpCertificate: 'certificate',
        name: 'test-saml-secret',
        nameAttribute: 'name',
        objectIdAttribute: null,
        roleMappings: null,
        ssoUrl: 'http://localhost:1234',
        spCertificate: expect.any(String),
      });

      const appOauth2Secret = (await AppOAuth2Secret.findOne({
        attributes: [
          'name',
          'icon',
          'scope',
          'remapper',
          'authorizationUrl',
          'tokenUrl',
          'userInfoUrl',
          'clientId',
          'clientSecret',
        ],
      }))!;

      expect({
        authorizationUrl: appOauth2Secret.authorizationUrl,
        clientId: appOauth2Secret.clientId,
        clientSecret: appOauth2Secret.clientSecret,
        icon: appOauth2Secret.icon,
        name: appOauth2Secret.name,
        remapper: appOauth2Secret.remapper,
        scope: appOauth2Secret.scope,
        tokenUrl: appOauth2Secret.tokenUrl,
        userInfoUrl: appOauth2Secret.userInfoUrl,
      }).toStrictEqual({
        authorizationUrl: 'http://localhost:1234',
        clientId: 'id',
        clientSecret: 'secret',
        icon: 'redhat',
        name: 'test-oauth2-secret',
        remapper: [{ prop: 'email' }],
        scope: 'email openid profile',
        tokenUrl: 'http://localhost:1234',
        userInfoUrl: 'http://localhost:1234',
      });
    });

    it('should only replace the variables and secrets that have a config file', async () => {
      vi.useRealTimers();
      const clientCredentials = await authorizeCLI('apps:write', testApp);
      const { AppOAuth2Secret, AppSamlSecret, AppServiceSecret, AppVariable } = await getAppDB(
        app.id,
      );
      await AppVariable.create({ name: 'old-variable', value: 'old' });
      await AppServiceSecret.create({
        name: 'old-service',
        urlPatterns: 'http://localhost',
        authenticationMethod: 'query-parameter',
        identifier: 'key',
        secret: 'old',
      });
      await AppSamlSecret.create({
        name: 'old-saml',
        icon: '',
        entityId: 'http://localhost',
        ssoUrl: 'http://localhost',
        idpCertificate: 'certificate',
        spCertificate: 'certificate',
        spPrivateKey: 'key',
        spPublicKey: 'key',
      });
      await AppOAuth2Secret.create({
        name: 'old-oauth2',
        icon: '',
        authorizationUrl: 'http://localhost',
        tokenUrl: 'http://localhost',
        clientId: 'id',
        clientSecret: 'secret',
        scope: 'openid',
      });
      const path = await mkdtemp(join(tmpdir(), 'app-config-'));
      try {
        await cp(resolveFixture('apps/test'), path, { recursive: true });
        // The config directory has no variables.json and no oauth2.json
        await rm(join(path, 'config'), { recursive: true });
        await mkdir(join(path, 'config', 'secrets'), { recursive: true });
        await writeFile(
          join(path, 'config', 'secrets', 'service.json'),
          JSON.stringify([
            {
              name: 'new-service',
              urlPatterns: 'http://localhost',
              authenticationMethod: 'query-parameter',
              identifier: 'key',
              secret: 'new',
            },
          ]),
        );
        await writeFile(join(path, 'config', 'secrets', 'saml.json'), '[]');

        await updateApp({
          id: app.id,
          path,
          remote: testApp.defaults.baseURL!,
          clientCredentials,
          // Required defaults
          visibility: 'unlisted',
          iconBackground: '#ffffff',
          force: false,
        });
      } finally {
        await rm(path, { recursive: true, force: true });
        vi.useFakeTimers();
      }

      const appDB = await getAppDB(app.id);
      expect({
        variables: (await appDB.AppVariable.findAll()).map(({ name }) => name),
        service: (await appDB.AppServiceSecret.findAll()).map(({ name }) => name),
        saml: (await appDB.AppSamlSecret.findAll()).map(({ name }) => name),
        oauth2: (await appDB.AppOAuth2Secret.findAll()).map(({ name }) => name),
      }).toStrictEqual({
        variables: ['old-variable'],
        service: ['new-service'],
        saml: [],
        oauth2: ['old-oauth2'],
      });
    });

    it('should update login secrets by name and keep the app member links', async () => {
      vi.useRealTimers();
      const clientCredentials = await authorizeCLI('apps:write', testApp);
      const {
        AppMember,
        AppOAuth2Authorization,
        AppOAuth2Secret,
        AppSamlAuthorization,
        AppSamlSecret,
      } = await getAppDB(app.id);
      const oauth2Secret = {
        icon: 'redhat',
        authorizationUrl: 'http://localhost',
        tokenUrl: 'http://localhost',
        userInfoUrl: 'http://localhost',
        clientId: 'id',
        clientSecret: 'secret',
        scope: 'openid',
      };
      const samlSecret = {
        icon: 'redhat',
        entityId: 'http://localhost',
        ssoUrl: 'http://localhost',
        idpCertificate: 'certificate',
      };
      const spKeys = { spCertificate: 'certificate', spPrivateKey: 'key', spPublicKey: 'key' };
      const keptOAuth2 = await AppOAuth2Secret.create({
        ...oauth2Secret,
        name: 'kept',
        remapper: [{ prop: 'email' }],
      });
      await AppOAuth2Secret.create({ ...oauth2Secret, name: 'removed' });
      const keptSaml = await AppSamlSecret.create({
        ...samlSecret,
        ...spKeys,
        name: 'kept',
        emailVerifiedAttribute: 'email_verified',
        nameAttribute: 'name',
        objectIdAttribute: 'oid',
      });
      await AppSamlSecret.create({ ...samlSecret, ...spKeys, name: 'removed' });
      const member = await AppMember.create({ email: 'member@example.com', role: 'Reader' });
      await AppOAuth2Authorization.create({
        AppOAuth2SecretId: keptOAuth2.id,
        AppMemberId: member.id,
        email: member.email,
        accessToken: 'token',
        sub: 'oauth2-subject',
      });
      await AppSamlAuthorization.create({
        AppSamlSecretId: keptSaml.id,
        AppMemberId: member.id,
        email: member.email,
        nameId: 'saml-subject',
      });
      process.env.TEST_KEPT_OAUTH2_CLIENT_ID = 'new-id';
      const path = await mkdtemp(join(tmpdir(), 'app-config-'));
      try {
        await cp(resolveFixture('apps/test'), path, { recursive: true });
        await rm(join(path, 'config'), { recursive: true });
        await mkdir(join(path, 'config', 'secrets'), { recursive: true });
        await writeFile(
          join(path, 'config', 'secrets', 'oauth2.json'),
          JSON.stringify([
            { ...oauth2Secret, name: 'kept', clientId: '{{ TEST_KEPT_OAUTH2_CLIENT_ID }}' },
            { ...oauth2Secret, name: 'added' },
          ]),
        );
        await writeFile(
          join(path, 'config', 'secrets', 'saml.json'),
          JSON.stringify([
            { ...samlSecret, name: 'kept', idpCertificate: 'new-certificate' },
            { ...samlSecret, name: 'added' },
          ]),
        );

        await updateApp({
          id: app.id,
          path,
          remote: testApp.defaults.baseURL!,
          clientCredentials,
          // Required defaults
          visibility: 'unlisted',
          iconBackground: '#ffffff',
          force: false,
        });
      } finally {
        await rm(path, { recursive: true, force: true });
        vi.useFakeTimers();
      }

      const appDB = await getAppDB(app.id);
      expect({
        oauth2: (await appDB.AppOAuth2Secret.findAll({ order: [['id', 'ASC']] })).map(
          ({ clientId, id, name, remapper }) => ({ clientId, id, name, remapper }),
        ),
        oauth2Links: (await appDB.AppOAuth2Authorization.findAll()).map(
          ({ AppMemberId, AppOAuth2SecretId }) => ({ AppMemberId, AppOAuth2SecretId }),
        ),
        saml: (await appDB.AppSamlSecret.findAll({ order: [['id', 'ASC']] })).map(
          ({
            emailVerifiedAttribute,
            id,
            idpCertificate,
            name,
            nameAttribute,
            objectIdAttribute,
          }) => ({
            emailVerifiedAttribute,
            id,
            idpCertificate,
            name,
            nameAttribute,
            objectIdAttribute,
          }),
        ),
        samlLinks: (await appDB.AppSamlAuthorization.findAll()).map(
          ({ AppMemberId, AppSamlSecretId }) => ({ AppMemberId, AppSamlSecretId }),
        ),
      }).toStrictEqual({
        oauth2: [
          { clientId: 'new-id', id: keptOAuth2.id, name: 'kept', remapper: null },
          { clientId: 'id', id: expect.any(Number), name: 'added', remapper: null },
        ],
        oauth2Links: [{ AppMemberId: member.id, AppOAuth2SecretId: keptOAuth2.id }],
        saml: [
          {
            emailVerifiedAttribute: null,
            id: keptSaml.id,
            idpCertificate: 'new-certificate',
            name: 'kept',
            nameAttribute: null,
            objectIdAttribute: null,
          },
          {
            emailVerifiedAttribute: null,
            id: expect.any(Number),
            idpCertificate: 'certificate',
            name: 'added',
            nameAttribute: null,
            objectIdAttribute: null,
          },
        ],
        samlLinks: [{ AppMemberId: member.id, AppSamlSecretId: keptSaml.id }],
      });
    });

    it('should pair login secrets that share a name in order of creation', async () => {
      vi.useRealTimers();
      const clientCredentials = await authorizeCLI('apps:write', testApp);
      const { AppOAuth2Secret } = await getAppDB(app.id);
      const oauth2Secret = {
        name: 'shared',
        icon: 'redhat',
        authorizationUrl: 'http://localhost',
        tokenUrl: 'http://localhost',
        userInfoUrl: 'http://localhost',
        clientSecret: 'secret',
        scope: 'openid',
      };
      const first = await AppOAuth2Secret.create({ ...oauth2Secret, clientId: 'first' });
      const second = await AppOAuth2Secret.create({ ...oauth2Secret, clientId: 'second' });
      // Without an order, Postgres lists an updated row after the others, so the first comes last.
      await first.update({ scope: 'email' });
      const path = await mkdtemp(join(tmpdir(), 'app-config-'));
      try {
        await cp(resolveFixture('apps/test'), path, { recursive: true });
        await rm(join(path, 'config'), { recursive: true });
        await mkdir(join(path, 'config', 'secrets'), { recursive: true });
        await writeFile(
          join(path, 'config', 'secrets', 'oauth2.json'),
          JSON.stringify([
            { ...oauth2Secret, clientId: 'one' },
            { ...oauth2Secret, clientId: 'two' },
          ]),
        );

        await updateApp({
          id: app.id,
          path,
          remote: testApp.defaults.baseURL!,
          clientCredentials,
          // Required defaults
          visibility: 'unlisted',
          iconBackground: '#ffffff',
          force: false,
        });
      } finally {
        await rm(path, { recursive: true, force: true });
        vi.useFakeTimers();
      }

      const appDB = await getAppDB(app.id);
      expect(
        (await appDB.AppOAuth2Secret.findAll({ order: [['id', 'ASC']] })).map(
          ({ clientId, id }) => ({ clientId, id }),
        ),
      ).toStrictEqual([
        { clientId: 'one', id: first.id },
        { clientId: 'two', id: second.id },
      ]);
    });

    it('should update an app with `app.locked` set to `fullLock` if force is specified', async () => {
      await app.update({ locked: 'fullLock' });
      const clientCredentials = await authorizeCLI('apps:write', testApp);
      await updateApp({
        path: resolveFixture('apps/test'),
        force: true,
        remote: testApp.defaults.baseURL!,
        id: app.id,
        clientCredentials,
        visibility: 'public',
        iconBackground: '#fff999',
      });
      await app.reload();
      expect(app).toMatchInlineSnapshot(`
        {
          "$created": "1970-01-01T00:00:00.000Z",
          "$updated": "1970-01-01T00:00:00.000Z",
          "OrganizationId": "testorganization",
          "OrganizationName": undefined,
          "controllerCode": null,
          "controllerImplementations": null,
          "coreStyle": ".tux {
          color: rgb(0 0 0);
        }
        ",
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
              "test": {
                "schema": {
                  "additionalProperties": false,
                  "properties": {
                    "test": {
                      "format": "binary",
                      "type": "string",
                    },
                  },
                  "type": "object",
                },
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
          "hasMaskableIcon": true,
          "iconBackground": "#fff999",
          "iconUrl": "/api/apps/1/icon?maskable=true&updated=1970-01-01T00%3A00%3A00.000Z",
          "id": 1,
          "locked": "fullLock",
          "messages": undefined,
          "metaPixelID": null,
          "msClarityID": null,
          "passwordProtected": undefined,
          "path": "test-app",
          "rating": undefined,
          "readmeUrl": undefined,
          "screenshotUrls": undefined,
          "sentryDsn": null,
          "sentryEnvironment": null,
          "sharedStyle": ".tux {
          color: rgb(0 0 0);
        }
        ",
          "showAppDefinition": false,
          "showAppsembleLogin": false,
          "showAppsembleOAuth2Login": true,
          "skipGroupInvites": false,
          "supportedLanguages": null,
          "template": false,
          "totp": "disabled",
          "version": -1,
          "visibility": "public",
          "yaml": "name: Test App
        defaultPage: Test Page
        resources:
          test:
            schema:
              additionalProperties: false
              type: object
              properties:
                test:
                  type: string
                  format: binary
        pages:
          - name: Test Page
            blocks:
              - type: test
                version: 0.0.0
        ",
        }
      `);
    });

    it('should not update an app if the `app.locked` is set to `fullLock`', async () => {
      await app.update({ locked: 'fullLock' });
      const clientCredentials = await authorizeCLI('apps:write', testApp);
      await expect(
        updateApp({
          path: resolveFixture('apps/test'),
          force: false,
          remote: testApp.defaults.baseURL!,
          id: app.id,
          clientCredentials,
          visibility: 'public',
          iconBackground: '#fff999',
        }),
      ).rejects.toThrow('Request failed with status code 403');
      await app.reload();
      expect(app).toMatchInlineSnapshot(`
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
          "locked": "fullLock",
          "messages": undefined,
          "metaPixelID": null,
          "msClarityID": null,
          "passwordProtected": undefined,
          "path": "test-app",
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
          "visibility": "public",
          "yaml": "name: Test App
        defaultPage: Test Page
        ",
        }
      `);
    });

    it('should validate and throw if there’s an error before updating an app', async () => {
      await BlockVersion.destroy({
        where: {
          version: '0.0.0',
          OrganizationId: 'appsemble',
          name: 'test',
        },
      });
      vi.useRealTimers();
      const clientCredentials = await authorizeCLI('apps:write resources:write', testApp);
      await expect(
        updateApp({
          path: resolveFixture('apps/test'),
          id: app.id,
          force: false,
          remote: testApp.defaults.baseURL!,
          clientCredentials,
          // Required defaults
          visibility: 'unlisted',
          iconBackground: '#ffffff',
        }),
      ).rejects.toThrow('is not a known block type');
      vi.useFakeTimers();
      await app.reload();
      expect(app).toMatchInlineSnapshot(`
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
          "path": "test-app",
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
          "visibility": "public",
          "yaml": "name: Test App
        defaultPage: Test Page
        ",
        }
      `);
    });
  });

  describe('patchApp', () => {
    it('should apply patches to app', async () => {
      const patches = {
        demoMode: true,
        enableSelfRegistration: true,
        iconBackground: '#FFFFFF',
        locked: 'fullLock',
        path: 'updated-path',
        showAppDefinition: true,
        showAppsembleLogin: true,
        showAppsembleOAuth2Login: true,
        template: true,
        visibility: 'private',
      } as Partial<typeof App>;
      const app = await App.create(
        {
          path: 'test-app',
          definition: { name: 'Test App', defaultPage: 'Test Page' },
          vapidPublicKey: 'a',
          vapidPrivateKey: 'b',
          visibility: 'public',
          OrganizationId: organization.id,
        },
        { raw: true },
      );
      await authorizeCLI('apps:write', testApp);
      await patchApp({
        ...patches,
        remote: testApp.defaults.baseURL!,
        id: app.id,
      });
      await app.reload();
      expect(app.dataValues).toStrictEqual(
        expect.objectContaining({ ...app.dataValues, ...patches }),
      );
      expect(app).toMatchInlineSnapshot(`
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
          "iconBackground": "#FFFFFF",
          "iconUrl": null,
          "id": 1,
          "locked": "fullLock",
          "messages": undefined,
          "metaPixelID": null,
          "msClarityID": null,
          "passwordProtected": undefined,
          "path": "updated-path",
          "rating": undefined,
          "readmeUrl": undefined,
          "screenshotUrls": undefined,
          "sentryDsn": null,
          "sentryEnvironment": null,
          "sharedStyle": undefined,
          "showAppDefinition": true,
          "showAppsembleLogin": true,
          "showAppsembleOAuth2Login": true,
          "skipGroupInvites": false,
          "supportedLanguages": null,
          "template": true,
          "totp": "disabled",
          "version": -1,
          "visibility": "private",
          "yaml": "name: Test App
        defaultPage: Test Page
        ",
        }
      `);
    });

    it.each`
      key                           | from          | to
      ${'demoMode'}                 | ${false}      | ${true}
      ${'demoMode'}                 | ${true}       | ${false}
      ${'enableSelfRegistration'}   | ${false}      | ${true}
      ${'enableSelfRegistration'}   | ${true}       | ${false}
      ${'iconBackground'}           | ${''}         | ${'#FFFFFF'}
      ${'path'}                     | ${'before'}   | ${'after'}
      ${'locked'}                   | ${'unlocked'} | ${'studioLock'}
      ${'locked'}                   | ${'unlocked'} | ${'fullLock'}
      ${'locked'}                   | ${'fullLock'} | ${'unlocked'}
      ${'showAppDefinition'}        | ${false}      | ${true}
      ${'showAppDefinition'}        | ${true}       | ${false}
      ${'showAppsembleLogin'}       | ${false}      | ${true}
      ${'showAppsembleLogin'}       | ${true}       | ${false}
      ${'showAppsembleOAuth2Login'} | ${false}      | ${true}
      ${'showAppsembleOAuth2Login'} | ${true}       | ${false}
      ${'template'}                 | ${false}      | ${true}
      ${'template'}                 | ${true}       | ${false}
      ${'visibility'}               | ${'public'}   | ${'unlisted'}
      ${'visibility'}               | ${'public'}   | ${'private'}
      ${'visibility'}               | ${'private'}  | ${'public'}
    `('should patch $key from `$from` to `$to`', async ({ from, key, to }) => {
      const app = await App.create(
        {
          path: 'test-app',
          definition: { name: 'Test App', defaultPage: 'Test Page' },
          vapidPublicKey: 'a',
          vapidPrivateKey: 'b',
          visibility: 'public',
          OrganizationId: organization.id,
          [key]: from,
        },
        { raw: true },
      );
      await authorizeCLI('apps:write', testApp);
      await patchApp({
        [key]: to,
        remote: testApp.defaults.baseURL!,
        id: app.id,
      });
      expect(app.dataValues[key]).toStrictEqual(from);
      await app.reload();
      expect(app.dataValues[key]).toStrictEqual(to);
    });

    it('should not apply a patch if the `app.locked` is set to `fullLock`', async () => {
      const app = await App.create(
        {
          path: 'test-app',
          definition: { name: 'Test App', defaultPage: 'Test Page' },
          vapidPublicKey: 'a',
          vapidPrivateKey: 'b',
          visibility: 'public',
          OrganizationId: organization.id,
          locked: 'fullLock',
          showAppDefinition: false,
        },
        { raw: true },
      );
      await authorizeCLI('apps:write', testApp);
      await patchApp({
        remote: testApp.defaults.baseURL!,
        id: app.id,
        showAppDefinition: true,
      });
      expect(app.dataValues.showAppDefinition).toBe(false);
      await app.reload();
      expect(app.dataValues.showAppDefinition).toBe(false);
    });

    it('should apply a patch if the `app.locked` is set to `fullLock` and `force` is specified', async () => {
      const app = await App.create(
        {
          path: 'test-app',
          definition: { name: 'Test App', defaultPage: 'Test Page' },
          vapidPublicKey: 'a',
          vapidPrivateKey: 'b',
          visibility: 'public',
          OrganizationId: organization.id,
          locked: 'fullLock',
          showAppDefinition: false,
        },
        { raw: true },
      );
      await authorizeCLI('apps:write', testApp);
      await patchApp({
        remote: testApp.defaults.baseURL!,
        id: app.id,
        showAppDefinition: true,
        force: true,
      });
      expect(app.dataValues.showAppDefinition).toBe(false);
      await app.reload();
      expect(app.dataValues.showAppDefinition).toBe(true);
    });

    it('should set and remove the app password', async () => {
      const app = await App.create({
        path: 'test-app',
        definition: { name: 'Test App', defaultPage: 'Test Page' },
        vapidPublicKey: 'a',
        vapidPrivateKey: 'b',
        OrganizationId: organization.id,
      });
      await authorizeCLI('apps:write', testApp);
      const patch = (password: string): Promise<void> =>
        patchApp({ remote: testApp.defaults.baseURL!, id: app.id, password });

      await patch('open sesame');
      await app.reload();
      expect(await compare('open sesame', app.password!)).toBe(true);

      await patch('');
      await app.reload();
      expect(app.password).toBeNull();
    });
  });

  describe('traverseAppDirectory', () => {
    it('should read the app definition and appsembleRC from the directory', async () => {
      const formData = new FormData();
      const [appsembleContext, appsembleRC, yaml, app] = await traverseAppDirectory(
        resolveFixture('apps/test'),
        'test',
        formData,
      );
      expect(appsembleContext).toMatchInlineSnapshot(
        {
          icon: expect.any(String),
          maskableIcon: expect.any(String),
        },
        `
      {
        "appLock": "studioLock",
        "assets": true,
        "assetsClonable": true,
        "collections": [
          1,
        ],
        "demoMode": true,
        "googleAnalyticsId": "test",
        "icon": Any<String>,
        "iconBackground": "#000000",
        "id": 1,
        "maskableIcon": Any<String>,
        "organization": "testorganization",
        "resources": true,
        "sentryDsn": "https://public@sentry.example.com/1",
        "sentryEnvironment": "test",
        "showAppDefinition": true,
        "template": true,
        "visibility": "public",
      }
    `,
      );
      expect(appsembleRC).toMatchInlineSnapshot(
        {
          context: {
            test: {
              icon: expect.any(String),
              maskableIcon: expect.any(String),
            },
          },
        },
        `
      {
        "context": {
          "notFound": {
            "organization": "testorganization",
          },
          "production": {
            "domain": "app.example.com",
          },
          "resolve": {
            "id": 5,
            "remote": "http://localhost:5555",
          },
          "test": {
            "appLock": "studioLock",
            "assets": true,
            "assetsClonable": true,
            "collections": [
              1,
            ],
            "demoMode": true,
            "googleAnalyticsId": "test",
            "icon": Any<String>,
            "iconBackground": "#000000",
            "id": 1,
            "maskableIcon": Any<String>,
            "organization": "testorganization",
            "resources": true,
            "sentryDsn": "https://public@sentry.example.com/1",
            "sentryEnvironment": "test",
            "showAppDefinition": true,
            "template": true,
            "visibility": "public",
          },
        },
      }
    `,
      );
      expect(yaml).toMatchInlineSnapshot(`
        "name: Test App
        defaultPage: Test Page

        resources:
          test:
            schema:
              additionalProperties: false
              type: object
              properties:
                test:
                  type: string
                  format: binary

        pages:
          - name: Test Page
            blocks:
              - type: test
                version: 0.0.0
        "
      `);
      expect(app).toMatchInlineSnapshot(
        {
          iconUrl: expect.any(String),
        },
        `
      {
        "coreStyle": ".tux {
        color: rgb(0 0 0);
      }
      ",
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
            "test": {
              "schema": {
                "additionalProperties": false,
                "properties": {
                  "test": {
                    "format": "binary",
                    "type": "string",
                  },
                },
                "type": "object",
              },
            },
          },
        },
        "iconUrl": Any<String>,
        "readmeUrl": "README.md",
        "screenshotUrls": [
          "test_en-us.png",
        ],
        "sharedStyle": ".tux {
        color: rgb(0 0 0);
      }
      ",
      }
    `,
      );
    });

    it('should return an error if no app-definition is found in the given directory', async () => {
      const formData = new FormData();
      await expect(() =>
        // @ts-expect-error 2345 argument of type is not assignable to parameter of type
        // (strictNullChecks)
        traverseAppDirectory(resolveFixture('apps/empty'), null, formData),
      ).rejects.toThrow('No app definition found');
    });
  });

  describe('resolveAppIdAndRemote', () => {
    it('should find and return app id and remote from appsembleRC', async () => {
      const [appId, remote] = await resolveAppIdAndRemote(
        resolveFixture('apps/test'),
        'resolve',
        'http://localhost:8888',
        55,
      );
      expect(appId).toBe(5);
      expect(remote).toBe('http://localhost:5555/');
    });

    it('should fallback to default appId and remote if not found in context', async () => {
      const [appId, remote] = await resolveAppIdAndRemote(
        resolveFixture('apps/test'),
        'notFound',
        'http://localhost:8888',
        55,
      );
      expect(appId).toBe(55);
      expect(remote).toBe('http://localhost:8888/');
    });

    it('should throw if the appId is not found in context and defaultAppId is not specified', async () => {
      await expect(() =>
        resolveAppIdAndRemote(
          resolveFixture('apps/test'),
          'notFound',
          'http://localhost:8888',
          // @ts-expect-error 2322 null is not assignable to type (strictNullChecks)
          null,
        ),
      ).rejects.toThrow('App ID was not found');
    });

    it('should throw if the remote is not found in context and defaultAppRemote is not specified', async () => {
      const app = await App.create({
        path: 'test-app',
        definition: { name: 'Test App', defaultPage: 'Test Page' },
        vapidPublicKey: 'a',
        vapidPrivateKey: 'b',
        visibility: 'public',
        OrganizationId: organization.id,
      });
      await expect(() =>
        // @ts-expect-error 2322 null is not assignable to type (strictNullChecks)
        resolveAppIdAndRemote(resolveFixture('apps/test'), 'notFound', null, app.id),
      ).rejects.toThrow('App remote was not found');
    });
  });

  describe('deleteApp', () => {
    it('should throw if an error occurs', async () => {
      const clientCredentials = await authorizeCLI('apps:delete', testApp);
      await expect(() =>
        deleteApp({ id: 1, remote: testApp.defaults.baseURL!, clientCredentials }),
      ).rejects.toThrow('Request failed with status code 404');
    });

    it('should delete an app', async () => {
      const app = await App.create({
        path: 'test-app',
        definition: { name: 'Test App', defaultPage: 'Test Page' },
        vapidPublicKey: 'a',
        vapidPrivateKey: 'b',
        visibility: 'public',
        OrganizationId: organization.id,
      });
      const clientCredentials = await authorizeCLI('apps:delete', testApp);
      await deleteApp({ id: app.id, remote: testApp.defaults.baseURL!, clientCredentials });
      const foundApps = await App.findAll();
      expect(foundApps).toStrictEqual([]);
    });
  });

  describe('uploadMessages', () => {
    it('uploads translations whose catalogs are named with a POSIX locale', async () => {
      const app = await App.create(
        {
          path: 'test-app',
          definition: { name: 'Test App', defaultPage: 'Test Page' },
          vapidPublicKey: 'a',
          vapidPrivateKey: 'b',
          visibility: 'public',
          OrganizationId: organization.id,
        },
        { raw: true },
      );
      const directory = await mkdtemp(join(tmpdir(), 'appsemble-messages'));
      await mkdir(join(directory, 'i18n'));
      await writeFile(
        join(directory, 'i18n', 'zh_Hans.json'),
        JSON.stringify({ app: { name: '测试应用' } }),
      );
      await writeFile(
        join(directory, 'i18n', 'pt_BR.json'),
        JSON.stringify({ app: { name: 'Test App' } }),
      );
      await authorizeCLI('apps:write', testApp);

      await uploadMessages(directory, app.id, testApp.defaults.baseURL!, false);

      const messages = await AppMessages.findAll({ where: { AppId: app.id } });
      expect(messages.map(({ language }) => language).sort()).toStrictEqual(['pt-br', 'zh-hans']);
      await rm(directory, { force: true, recursive: true });
    });
  });

  describe('writeAppMessages', () => {
    let appPath: string;

    beforeEach(async () => {
      appPath = join(await mkdtemp(join(tmpdir(), 'appsemble-messages-')), 'test-messages');
      await cp(resolveFixture('apps/test-messages'), appPath, { recursive: true });
    });

    afterEach(async () => {
      await rm(join(appPath, '..'), { recursive: true, force: true });
    });

    async function readMessages(language: string): Promise<unknown> {
      return JSON.parse(await readFile(join(appPath, 'i18n', `${language}.json`), 'utf8'));
    }

    it('should extract messages from app-definition and write to file in i18n directory', async () => {
      expect(await readMessages('nl')).toMatchObject({
        app: {},
      });
      await writeAppMessages(appPath, ['nl'], [], 'json');
      expect(await readMessages('nl')).toMatchObject({
        app: {
          description: '',
          name: '',
          'pages.test-page': '',
        },
      });
    });

    it('should not delete the email messages', async () => {
      expect(await readMessages('en')).toMatchObject({
        app: {
          'emails.appInvite.body': 'test invite body',
          description: '',
          name: 'Test App',
          'pages.test-page': 'Test Page',
        },
      });
      await writeAppMessages(appPath, ['en'], [], 'json');
      expect(await readMessages('en')).toMatchObject({
        app: {
          'emails.appInvite.body': 'test invite body',
          description: '',
          name: 'Test App',
          'pages.test-page': 'Test Page',
        },
      });
    });

    it('should throw if the language file does not exist', async () => {
      await expect(() => writeAppMessages(appPath, ['hr'], [], 'json')).rejects.toThrow(
        'Missing translations file',
      );
    });

    it('should throw if there are empty messages in a verified file', async () => {
      expect(await readMessages('nl')).toMatchObject({
        app: {},
      });
      await expect(() => writeAppMessages(appPath, ['nl'], ['nl'], 'json')).rejects.toThrow(
        'Missing translation',
      );
    });

    it('should not require route segments in a verified file', async () => {
      await writeFile(
        join(appPath, 'i18n', 'nl.json'),
        JSON.stringify({
          app: {
            description: 'Dutch description',
            'emails.appInvite.body': 'Dutch invite',
            name: 'Test App',
            'pages.test-page': 'Testpagina',
          },
        }),
      );
      await writeAppMessages(appPath, ['nl'], ['nl'], 'json');
      expect(await readMessages('nl')).toMatchObject({ app: { 'routes.Login': '' } });
    });

    it('should throw if a route segment would be rejected on publish', async () => {
      await writeFile(
        join(appPath, 'i18n', 'nl.json'),
        JSON.stringify({ app: { 'routes.Login': 'Log in' } }),
      );
      await expect(() => writeAppMessages(appPath, ['nl'], [], 'json')).rejects.toThrow(
        'Language “nl”: the URL segment “Log in” of route “Login”',
      );
    });

    it('should throw if app definition does not exist in the app folder', async () => {
      await expect(() =>
        writeAppMessages(resolveFixture('apps/empty'), ['nl'], [], 'json'),
      ).rejects.toThrow('Couldn’t find app definition');
    });
  });
});
