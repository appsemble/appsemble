import {
  getAppAssetLocation,
  getS3FileBuffer,
  readFixture,
  resolveFixture,
} from '@appsemble/node-utils';
import { createServer, createTestUser, models, setArgv } from '@appsemble/server';
import { PredefinedOrganizationRole } from '@appsemble/types';
import { type AxiosTestInstance, setTestApp } from 'axios-test-instance';
import { type Context } from 'koa';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { publishAsset } from './asset.js';
import { initAxios } from './initAxios.js';
import { authorizeCLI } from './testUtils.js';

const argv = { host: 'http://localhost', secret: 'test', aesSecret: 'testSecret' };
let user: models.User;
let organization: models.Organization;
let testApp: AxiosTestInstance;
let requests: { length: number; method: string; offset: string; path: string }[];
let dropRequest: ((ctx: Context) => boolean) | undefined;

/**
 * Answer a request in place of the server, as a proxy in front of it would.
 */
let proxy: ((ctx: Context) => boolean) | undefined;

const { App, Organization, OrganizationMember, getAppDB } = models;

describe('asset', () => {
  beforeAll(() => {
    vi.useFakeTimers();
    setArgv(argv);
  });

  beforeEach(async () => {
    vi.clearAllTimers();
    vi.setSystemTime(0);
    requests = [];
    dropRequest = undefined;
    proxy = undefined;
    const server = await createServer({
      middleware(ctx, next) {
        requests.push({
          length: ctx.request.length ?? 0,
          method: ctx.method,
          offset: ctx.get('upload-offset'),
          path: ctx.path,
        });
        if (dropRequest?.(ctx)) {
          ctx.req.socket.destroy();
          return;
        }
        if (proxy?.(ctx)) {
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
  });

  afterAll(() => {
    vi.useRealTimers();
  });

  describe('publishAsset', () => {
    it('should publish an asset from a file', async () => {
      vi.useRealTimers();
      const app = await App.create({
        path: 'test-app',
        definition: { name: 'Test App', defaultPage: 'Test Page' },
        vapidPublicKey: 'a',
        vapidPrivateKey: 'b',
        visibility: 'public',
        OrganizationId: organization.id,
      });
      await authorizeCLI('assets:write', testApp);
      await publishAsset({
        appId: app.id,
        clonable: false,
        name: 'test',
        path: resolveFixture('apps/tux.png'),
        remote: testApp.defaults.baseURL!,
        seed: false,
      });
      const { Asset } = await getAppDB(app.id);
      const asset = (await Asset.findOne())!;
      expect(asset).toStrictEqual(
        expect.objectContaining({
          filename: 'tux.png',
          name: 'test',
          mime: 'image/png',
        }),
      );
      const { bucket, key } = getAppAssetLocation({ id: app.id }, asset.id);
      expect(await getS3FileBuffer(bucket, key)).toStrictEqual(await readFixture('apps/tux.png'));
    });

    it('should publish a file larger than the chunk size in chunks as the same asset', async () => {
      vi.useRealTimers();
      const app = await App.create({
        path: 'test-app',
        definition: { name: 'Test App', defaultPage: 'Test Page' },
        vapidPublicKey: 'a',
        vapidPrivateKey: 'b',
        OrganizationId: organization.id,
      });
      await authorizeCLI('assets:write', testApp);
      const chunkSize = 16 * 1024;

      await publishAsset({
        appId: app.id,
        chunkSize,
        clonable: false,
        name: 'test',
        path: resolveFixture('apps/tux.png'),
        remote: testApp.defaults.baseURL!,
        seed: false,
      });

      const { Asset } = await getAppDB(app.id);
      const asset = (await Asset.findOne())!;
      expect(asset).toStrictEqual(
        expect.objectContaining({ filename: 'tux.png', name: 'test', mime: 'image/png' }),
      );
      const { bucket, key } = getAppAssetLocation({ id: app.id }, asset.id);
      expect(await getS3FileBuffer(bucket, key)).toStrictEqual(await readFixture('apps/tux.png'));
      const chunks = requests.filter(({ method }) => method === 'PATCH');
      expect(chunks.length).toBeGreaterThan(1);
      // Proxies judge a request by the length it declares.
      expect(chunks.every(({ length }) => length > 0)).toBe(true);
      expect(Math.max(...requests.map(({ length }) => length))).toBeLessThanOrEqual(chunkSize);
    });

    it('should resume an interrupted chunk from the offset the server received', async () => {
      vi.useRealTimers();
      const app = await App.create({
        path: 'test-app',
        definition: { name: 'Test App', defaultPage: 'Test Page' },
        vapidPublicKey: 'a',
        vapidPrivateKey: 'b',
        OrganizationId: organization.id,
      });
      await authorizeCLI('assets:write', testApp);
      const chunkSize = 16 * 1024;
      dropRequest = ({ method }) =>
        method === 'PATCH' && requests.filter((request) => request.method === 'PATCH').length === 2;

      await publishAsset({
        appId: app.id,
        chunkSize,
        clonable: false,
        path: resolveFixture('apps/tux.png'),
        remote: testApp.defaults.baseURL!,
        seed: false,
      });

      expect(
        requests.filter(({ method, path }) => method === 'POST' && path.endsWith('/uploads')),
      ).toHaveLength(1);
      expect(
        requests.filter(({ method }) => method === 'PATCH').map(({ offset }) => Number(offset)),
      ).toStrictEqual([0, chunkSize, chunkSize, 2 * chunkSize]);
      const { Asset } = await getAppDB(app.id);
      const asset = (await Asset.findOne())!;
      const { bucket, key } = getAppAssetLocation({ id: app.id }, asset.id);
      expect(await getS3FileBuffer(bucket, key)).toStrictEqual(await readFixture('apps/tux.png'));
    });

    it('should publish a file up to the chunk size in a single request', async () => {
      vi.useRealTimers();
      const app = await App.create({
        path: 'test-app',
        definition: { name: 'Test App', defaultPage: 'Test Page' },
        vapidPublicKey: 'a',
        vapidPrivateKey: 'b',
        OrganizationId: organization.id,
      });
      await authorizeCLI('assets:write', testApp);

      await publishAsset({
        appId: app.id,
        chunkSize: (await readFixture('apps/tux.png')).length,
        clonable: false,
        path: resolveFixture('apps/tux.png'),
        remote: testApp.defaults.baseURL!,
        seed: false,
      });

      expect(requests.map(({ method, path }) => `${method} ${path}`)).toContain(
        `POST /api/apps/${app.id}/assets`,
      );
      expect(requests.some(({ path }) => path.includes('/uploads'))).toBe(false);
    });

    it('should publish a file in chunks after the access token of the login expired', async () => {
      vi.useRealTimers();
      const app = await App.create({
        path: 'test-app',
        definition: { name: 'Test App', defaultPage: 'Test Page' },
        vapidPublicKey: 'a',
        vapidPrivateKey: 'b',
        OrganizationId: organization.id,
      });
      // The login took place two hours ago, longer than its access token lasts.
      vi.useFakeTimers({ now: Date.now() - 2 * 60 * 60 * 1000, toFake: ['Date'] });
      await authorizeCLI('assets:write', testApp);
      vi.useRealTimers();

      await publishAsset({
        appId: app.id,
        chunkSize: 16 * 1024,
        clonable: false,
        path: resolveFixture('apps/tux.png'),
        remote: testApp.defaults.baseURL!,
        seed: false,
      });

      const { Asset } = await getAppDB(app.id);
      const asset = (await Asset.findOne())!;
      const { bucket, key } = getAppAssetLocation({ id: app.id }, asset.id);
      expect(await getS3FileBuffer(bucket, key)).toStrictEqual(await readFixture('apps/tux.png'));
    });

    it('should fail if a proxy answers the upload with a redirect', async () => {
      vi.useRealTimers();
      const app = await App.create({
        path: 'test-app',
        definition: { name: 'Test App', defaultPage: 'Test Page' },
        vapidPublicKey: 'a',
        vapidPrivateKey: 'b',
        OrganizationId: organization.id,
      });
      await authorizeCLI('assets:write', testApp);
      // Some proxies refuse a large request body with a redirect to their front page.
      proxy = (ctx) => {
        if (ctx.method === 'POST' && ctx.path === `/api/apps/${app.id}/assets`) {
          ctx.redirect('/');
          return true;
        }
        if (ctx.path === '/') {
          ctx.body = 'Front page';
          return true;
        }
        return false;
      };

      await expect(
        publishAsset({
          appId: app.id,
          clonable: false,
          path: resolveFixture('apps/tux.png'),
          remote: testApp.defaults.baseURL!,
          seed: false,
        }),
      ).rejects.toThrow('Request failed with status code 302');
    });

    it('should throw an error if the app does not exist', async () => {
      const app = await App.create({
        path: 'test-app',
        definition: { name: 'Test App', defaultPage: 'Test Page' },
        vapidPublicKey: 'a',
        vapidPrivateKey: 'b',
        visibility: 'public',
        OrganizationId: organization.id,
      });
      await app.destroy();
      await authorizeCLI('assets:write', testApp);
      await expect(() =>
        publishAsset({
          appId: app.id,
          clonable: false,
          name: 'test',
          path: resolveFixture('apps/tux.png'),
          remote: testApp.defaults.baseURL!,
          seed: false,
        }),
      ).rejects.toThrow('Request failed with status code 404');
    });
  });
});
