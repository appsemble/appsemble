import { type ResourceDefinition } from '@appsemble/lang-sdk';
import {
  createFixtureStream,
  getAppAssetLocation,
  getS3FileBuffer,
  getS3FileStats,
  logger,
  readFixture,
  uploadS3File,
} from '@appsemble/node-utils';
import { S3Client } from '@aws-sdk/client-s3';
import { describe, expect, it, vi } from 'vitest';

import { cleanupResourcesAndAssets } from './cleanupResourcesAndAssets.js';
import {
  App,
  getAppDB,
  OAuth2ClientCredentials,
  Organization,
  OrganizationSsoIdentity,
  OrganizationSsoSession,
  User,
} from '../models/index.js';

vi.mock('@appsemble/node-utils', async (importOriginal) => {
  const actual = (await importOriginal()) as any;
  return {
    ...actual,
    logger: {
      error: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
    },
    deleteS3Files: vi.fn(() => Promise.resolve()),
  };
});

vi.mock('../models/index.js', async (importOriginal) => {
  const actual = (await importOriginal()) as any;
  return {
    ...actual,
    getAppDB: vi.fn(actual.getAppDB),
  };
});

describe('cleanupResourcesAndAssets', () => {
  const appDB = {
    Asset: {
      create: vi.fn(),
      destroy: vi.fn(),
      findAll: vi.fn(),
    },
    Resource: {
      destroy: vi.fn(),
      findAll: vi.fn(),
    },
    sequelize: {
      close: vi.fn(),
    },
  };

  it('skips an app whose getAppDB fails and still cleans up the other apps', async () => {
    // The command queries demo apps first, then regular apps.
    vi.spyOn(App, 'findAll').mockImplementation((options: any) =>
      Promise.resolve(options?.where?.demoMode ? [] : ([{ id: 1 }, { id: 2 }, { id: 3 }] as any)),
    );
    vi.mocked(getAppDB).mockImplementation((appId: number) =>
      appId === 2
        ? Promise.reject(new Error('Unsupported state or unable to authenticate data'))
        : Promise.resolve(appDB as any),
    );

    appDB.Asset.findAll.mockResolvedValue([]);
    appDB.Asset.destroy.mockResolvedValue(0);
    appDB.Resource.findAll.mockResolvedValue([]);
    appDB.Resource.destroy.mockResolvedValue(0);
    appDB.sequelize.close.mockImplementation(() => Promise.resolve());

    expect(await cleanupResourcesAndAssets()).toBeUndefined();

    expect(getAppDB).toHaveBeenCalledTimes(3);
    expect(logger.warn).toHaveBeenCalledWith(
      'Failed to connect to database for app 2, skipping cleanup.',
    );
    // Apps 1 and 3 are processed; app 2 is skipped before opening a connection.
    expect(appDB.Asset.destroy).toHaveBeenCalledTimes(2);
    expect(appDB.Resource.destroy).toHaveBeenCalledTimes(2);
    expect(appDB.sequelize.close).toHaveBeenCalledTimes(2);
  });

  it('deletes expired organization SSO sessions unless unexpired personal credentials use them', async () => {
    await Organization.create({ id: 'staff' });
    const user = await User.create({ timezone: 'Europe/Amsterdam' });
    const identity = await OrganizationSsoIdentity.create({
      issuer: 'https://identity.example.com',
      subject: 'staff',
      UserId: user.id,
    });
    const past = new Date(Date.now() - 60_000);
    const createSession = (expires: Date): Promise<OrganizationSsoSession> =>
      OrganizationSsoSession.create({
        OrganizationId: 'staff',
        OrganizationSsoIdentityId: identity.id,
        refreshTokenHash: 'hash',
        accessTokenExpires: expires,
        expires,
        configurationUpdated: past,
      });
    await createSession(past);
    const active = await createSession(new Date(Date.now() + 60_000));
    const usedByCredentials = await createSession(past);
    const usedByExpiredCredentials = await createSession(past);
    for (const [id, session, expires] of [
      ['personal', usedByCredentials, null],
      ['expired', usedByExpiredCredentials, past],
    ] as const) {
      await OAuth2ClientCredentials.create({
        id,
        description: 'Personal CLI',
        secret: 'secret',
        scopes: 'apps:write',
        expires,
        UserId: user.id,
        loginMethod: 'oidc',
        OrganizationSsoSessionId: session.id,
      });
    }

    await cleanupResourcesAndAssets();

    const remaining = await OrganizationSsoSession.findAll({ attributes: ['id'] });
    expect(remaining.map(({ id }) => id).sort()).toStrictEqual(
      [active.id, usedByCredentials.id].sort(),
    );
  });

  it('hard-deletes the ephemeral assets of a regular app with their derived copies and files', async () => {
    await Organization.create({ id: 'testorganization', name: 'Test Organization' });
    const app = await App.create({
      definition: { name: 'Test App', defaultPage: 'Test Page' },
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: 'testorganization',
    });
    const { Asset } = await getAppDB(app.id);
    const asset = await Asset.create({ mime: 'image/png', ephemeral: true });
    const copy = await Asset.create({ mime: 'image/jpeg', SourceAssetId: asset.id });
    const deleted = await Asset.create({ mime: 'image/png', ephemeral: true });
    await Asset.destroy({ where: { id: deleted.id } });
    const locations = [asset, copy, deleted].map(({ id }) => getAppAssetLocation(app, id));
    for (const { bucket, key } of locations) {
      await uploadS3File(bucket, key, Buffer.from('asset'));
    }

    await cleanupResourcesAndAssets();

    // The command closes the app database, so open it again to read the result.
    const { Asset: ReopenedAsset } = await getAppDB(app.id, undefined, undefined, true);
    expect(await ReopenedAsset.count({ paranoid: false })).toBe(0);
    for (const { bucket, key } of locations) {
      await expect(getS3FileBuffer(bucket, key)).rejects.toMatchObject({ name: 'NoSuchKey' });
    }
  });

  it('hard-deletes the soft-deleted ephemeral assets of a demo app with their copies and files', async () => {
    await Organization.create({ id: 'testorganization', name: 'Test Organization' });
    const app = await App.create({
      demoMode: true,
      definition: { name: 'Test App', defaultPage: 'Test Page' },
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: 'testorganization',
    });
    const { Asset } = await getAppDB(app.id);
    const asset = await Asset.create({ mime: 'image/png', ephemeral: true });
    const copy = await Asset.create({ mime: 'image/jpeg', SourceAssetId: asset.id });
    await Asset.destroy({ where: { id: asset.id } });
    const locations = [asset, copy].map(({ id }) => getAppAssetLocation(app, id));
    for (const { bucket, key } of locations) {
      await uploadS3File(bucket, key, Buffer.from('asset'));
    }

    await cleanupResourcesAndAssets();

    // The command closes the app database, so open it again to read the result.
    const { Asset: ReopenedAsset } = await getAppDB(app.id, undefined, undefined, true);
    expect(await ReopenedAsset.count({ paranoid: false })).toBe(0);
    for (const { bucket, key } of locations) {
      await expect(getS3FileBuffer(bucket, key)).rejects.toMatchObject({ name: 'NoSuchKey' });
    }
  });

  it('permanently deletes an expired resource with its history and asset files', async () => {
    await Organization.create({ id: 'testorganization', name: 'Test Organization' });
    const app = await App.create({
      definition: {
        name: 'Test App',
        defaultPage: 'Test Page',
        resources: { photo: { schema: { type: 'object' }, history: true } },
      },
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: 'testorganization',
    });
    const { Asset, Resource, ResourceVersion } = await getAppDB(app.id);
    const expired = await Resource.create({
      type: 'photo',
      data: {},
      expires: new Date(Date.now() - 60_000),
    });
    const current = await Resource.create({
      type: 'photo',
      data: {},
      expires: new Date(Date.now() + 60_000),
    });
    await ResourceVersion.create({ ResourceId: expired.id, ResourceType: 'photo', data: {} });
    const expiredAsset = await Asset.create({ ResourceId: expired.id, ResourceType: 'photo' });
    const deletedAsset = await Asset.create({ ResourceId: expired.id, ResourceType: 'photo' });
    const copy = await Asset.create({
      name: `${expiredAsset.id}-full`,
      SourceAssetId: expiredAsset.id,
    });
    const currentAsset = await Asset.create({ ResourceId: current.id, ResourceType: 'photo' });
    for (const asset of [expiredAsset, deletedAsset, copy, currentAsset]) {
      const { bucket, key } = getAppAssetLocation(app, asset.id);
      await uploadS3File(bucket, key, Buffer.from('file'));
    }
    await deletedAsset.destroy();

    await cleanupResourcesAndAssets();

    // The command closes the app database, so open it again to read the result.
    const reopened = await getAppDB(app.id, undefined, undefined, true);
    const resources = await reopened.Resource.findAll({ attributes: ['id'], paranoid: false });
    expect(resources.map(({ id }) => id)).toStrictEqual([current.id]);
    expect(await reopened.ResourceVersion.count()).toBe(0);
    const assets = await reopened.Asset.findAll({ attributes: ['id'], paranoid: false });
    expect(assets.map(({ id }) => id)).toStrictEqual([currentAsset.id]);
    for (const asset of [expiredAsset, deletedAsset, copy]) {
      const { bucket, key } = getAppAssetLocation(app, asset.id);
      await expect(getS3FileStats(bucket, key)).rejects.toMatchObject({ name: 'NotFound' });
    }
    const currentFile = getAppAssetLocation(app, currentAsset.id);
    expect(await getS3FileStats(currentFile.bucket, currentFile.key)).toMatchObject({ size: 4 });
  });

  it('permanently deletes a resource that was deleted before it expired', async () => {
    await Organization.create({ id: 'testorganization', name: 'Test Organization' });
    const app = await App.create({
      definition: { name: 'Test App', defaultPage: 'Test Page' },
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: 'testorganization',
    });
    const { Asset, Resource } = await getAppDB(app.id);
    const deleted = await Resource.create({
      type: 'photo',
      data: {},
      expires: new Date(Date.now() - 60_000),
    });
    const asset = await Asset.create({ ResourceId: deleted.id, ResourceType: 'photo' });
    const { bucket, key } = getAppAssetLocation(app, asset.id);
    await uploadS3File(bucket, key, Buffer.from('file'));
    await deleted.destroy();

    await cleanupResourcesAndAssets();

    // The command closes the app database, so open it again to read the result.
    const reopened = await getAppDB(app.id, undefined, undefined, true);
    expect(await reopened.Resource.count({ paranoid: false })).toBe(0);
    expect(await reopened.Asset.count({ paranoid: false })).toBe(0);
    await expect(getS3FileStats(bucket, key)).rejects.toMatchObject({ name: 'NotFound' });
  });

  describe('references', () => {
    const pet = (cascade?: 'delete' | 'update'): ResourceDefinition => ({
      schema: { type: 'object', properties: { ownerId: { type: 'integer' } } },
      references: {
        ownerId: {
          resource: 'owner',
          delete: { triggers: [{ type: 'delete', ...(cascade ? { cascade } : {}) }] },
        },
      },
    });

    async function createApp(): Promise<App> {
      await Organization.create({ id: 'testorganization', name: 'Test Organization' });
      return App.create({
        definition: {
          name: 'Test App',
          defaultPage: 'Test Page',
          resources: {
            owner: { schema: { type: 'object' } },
            vet: { schema: { type: 'object' } },
            housePet: pet(),
            farmPet: {
              schema: {
                type: 'object',
                properties: { ownerId: { type: 'integer' }, vetId: { type: 'integer' } },
              },
              references: {
                ownerId: pet('update').references!.ownerId,
                vetId: {
                  resource: 'vet',
                  delete: { triggers: [{ type: 'delete', cascade: 'update' }] },
                },
              },
            },
            wildPet: pet('delete'),
          },
        },
        vapidPublicKey: 'a',
        vapidPrivateKey: 'b',
        OrganizationId: 'testorganization',
      });
    }

    it('applies the delete triggers of references when a resource expires', async () => {
      const app = await createApp();
      const { Asset, Resource } = await getAppDB(app.id);
      const expired = await Resource.create({
        type: 'owner',
        data: {},
        expires: new Date(Date.now() - 60_000),
      });
      const current = await Resource.create({ type: 'owner', data: {} });
      const wildPet = await Resource.create({ type: 'wildPet', data: { ownerId: expired.id } });
      const deletedWildPet = await Resource.create({
        type: 'wildPet',
        data: { ownerId: expired.id },
      });
      await deletedWildPet.destroy();
      const otherWildPet = await Resource.create({
        type: 'wildPet',
        data: { ownerId: current.id },
      });
      const farmPet = await Resource.create({ type: 'farmPet', data: { ownerId: expired.id } });
      const otherFarmPet = await Resource.create({
        type: 'farmPet',
        data: { ownerId: current.id },
      });
      const files = [];
      for (const { id } of [wildPet, deletedWildPet]) {
        const asset = await Asset.create({ ResourceId: id, ResourceType: 'wildPet' });
        const file = getAppAssetLocation(app, asset.id);
        await uploadS3File(file.bucket, file.key, Buffer.from('file'));
        files.push(file);
      }

      await cleanupResourcesAndAssets();

      // The command closes the app database, so open it again to read the result.
      const reopened = await getAppDB(app.id, undefined, undefined, true);
      const resources = await reopened.Resource.findAll({
        paranoid: false,
        order: [['id', 'ASC']],
      });
      expect(resources.map(({ data, id }) => ({ id, data }))).toStrictEqual([
        { id: current.id, data: {} },
        { id: otherWildPet.id, data: { ownerId: current.id } },
        { id: farmPet.id, data: { ownerId: null } },
        { id: otherFarmPet.id, data: { ownerId: current.id } },
      ]);
      expect(await reopened.Asset.count({ paranoid: false })).toBe(0);
      for (const { bucket, key } of files) {
        await expect(getS3FileStats(bucket, key)).rejects.toMatchObject({ name: 'NotFound' });
      }
    });

    it('clears every reference to resources that expire together', async () => {
      const app = await createApp();
      const { Resource } = await getAppDB(app.id);
      const expires = new Date(Date.now() - 60_000);
      const owner = await Resource.create({ type: 'owner', data: {}, expires });
      const vet = await Resource.create({ type: 'vet', data: {}, expires });
      const farmPet = await Resource.create({
        type: 'farmPet',
        data: { ownerId: owner.id, vetId: vet.id },
      });

      await cleanupResourcesAndAssets();

      // The command closes the app database, so open it again to read the result.
      const reopened = await getAppDB(app.id, undefined, undefined, true);
      expect((await reopened.Resource.findByPk(farmPet.id))?.data).toStrictEqual({
        ownerId: null,
        vetId: null,
      });
    });

    it('keeps the references for the next run if the files cannot be deleted', async () => {
      const app = await createApp();
      const { Asset, Resource } = await getAppDB(app.id);
      const owner = await Resource.create({
        type: 'owner',
        data: {},
        expires: new Date(Date.now() - 60_000),
      });
      await Asset.create({ ResourceId: owner.id, ResourceType: 'owner' });
      const farmPet = await Resource.create({ type: 'farmPet', data: { ownerId: owner.id } });
      vi.spyOn(S3Client.prototype, 'send').mockRejectedValueOnce(new Error('S3 unavailable'));

      await cleanupResourcesAndAssets();

      // The command closes the app database, so open it again to read the result.
      const reopened = await getAppDB(app.id, undefined, undefined, true);
      expect((await reopened.Resource.findByPk(farmPet.id))?.data).toStrictEqual({
        ownerId: owner.id,
      });
    });

    it('keeps an expired resource that a reference without cascade prevents deleting', async () => {
      const app = await createApp();
      const { Resource } = await getAppDB(app.id);
      const expires = new Date(Date.now() - 60_000);
      const referenced = await Resource.create({ type: 'owner', data: {}, expires });
      await Resource.create({ type: 'housePet', data: { ownerId: referenced.id } });
      // The cascades of other references do not apply to a resource that is kept.
      const wildPet = await Resource.create({ type: 'wildPet', data: { ownerId: referenced.id } });
      const farmPet = await Resource.create({ type: 'farmPet', data: { ownerId: referenced.id } });
      const unreferenced = await Resource.create({ type: 'owner', data: {}, expires });
      const deletedPet = await Resource.create({
        type: 'housePet',
        data: { ownerId: unreferenced.id },
      });
      await deletedPet.destroy();

      await cleanupResourcesAndAssets();

      // The command closes the app database, so open it again to read the result.
      const reopened = await getAppDB(app.id, undefined, undefined, true);
      const owners = await reopened.Resource.findAll({
        where: { type: 'owner' },
        paranoid: false,
      });
      expect(owners.map(({ id }) => id)).toStrictEqual([referenced.id]);
      for (const { id } of [wildPet, farmPet]) {
        expect((await reopened.Resource.findByPk(id))?.data).toStrictEqual({
          ownerId: referenced.id,
        });
      }
    });
  });

  it('keeps an expired resource for the next run if its files cannot be deleted', async () => {
    await Organization.create({ id: 'testorganization', name: 'Test Organization' });
    const app = await App.create({
      definition: { name: 'Test App', defaultPage: 'Test Page' },
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: 'testorganization',
    });
    const { Asset, Resource } = await getAppDB(app.id);
    const expired = await Resource.create({
      type: 'photo',
      data: {},
      expires: new Date(Date.now() - 60_000),
    });
    const asset = await Asset.create({ ResourceId: expired.id, ResourceType: 'photo' });
    vi.spyOn(S3Client.prototype, 'send').mockRejectedValueOnce(new Error('S3 unavailable'));

    await cleanupResourcesAndAssets();

    // The command closes the app database, so open it again to read the result.
    const reopened = await getAppDB(app.id, undefined, undefined, true);
    expect(await reopened.Resource.findByPk(expired.id)).not.toBeNull();
    expect(await reopened.Asset.findByPk(asset.id)).not.toBeNull();
  });

  it('reseeds the seed assets of a demo app as ephemeral copies', async () => {
    await Organization.create({ id: 'testorganization', name: 'Test Organization' });
    const { id: appId } = await App.create({
      demoMode: true,
      definition: { name: 'Test App', defaultPage: 'Test Page' },
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: 'testorganization',
    });
    const { Asset } = await getAppDB(appId);
    const { id: seedAssetId } = await Asset.create({ name: 'tasks', seed: true, sha256: 'hash' });
    const seed = getAppAssetLocation({ id: appId }, seedAssetId);
    await uploadS3File(seed.bucket, seed.key, createFixtureStream('standing.png'));

    await cleanupResourcesAndAssets();

    // The command closes the app database, so open it again to read the result.
    const { Asset: ReopenedAsset } = await getAppDB(appId, undefined, undefined, true);
    const copy = await ReopenedAsset.findOne({ where: { ephemeral: true } });
    expect(copy).toMatchObject({ name: 'tasks', seed: false, sha256: 'hash' });
    const target = getAppAssetLocation({ id: appId }, copy!.id);
    expect(await getS3FileBuffer(target.bucket, target.key)).toStrictEqual(
      await readFixture('standing.png'),
    );
  });

  it('points a reseeded resource of a demo app at the reseeded copy it references', async () => {
    await Organization.create({ id: 'testorganization', name: 'Test Organization' });
    const { id: appId } = await App.create({
      demoMode: true,
      definition: {
        name: 'Test App',
        defaultPage: 'Test Page',
        resources: {
          survey: { schema: { type: 'object' } },
          answer: {
            schema: { type: 'object', properties: { surveyId: { type: 'integer' } } },
            references: { surveyId: { resource: 'survey' } },
          },
        },
      },
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: 'testorganization',
    });
    const { Resource } = await getAppDB(appId);
    await Resource.create({ type: 'survey', seed: true, data: {} });
    await Resource.create({ type: 'answer', seed: true, data: { $survey: 0 } });

    await cleanupResourcesAndAssets();

    // The command closes the app database, so open it again to read the result.
    const { Resource: ReopenedResource } = await getAppDB(appId, undefined, undefined, true);
    const survey = await ReopenedResource.findOne({ where: { type: 'survey', ephemeral: true } });
    const answer = await ReopenedResource.findOne({ where: { type: 'answer', ephemeral: true } });
    expect(answer?.data).toMatchObject({ surveyId: survey?.id });
  });

  it('does not leave a stream open if reading the asset stats fails', async () => {
    await Organization.create({ id: 'testorganization', name: 'Test Organization' });
    const { id: appId } = await App.create({
      demoMode: true,
      definition: { name: 'Test App', defaultPage: 'Test Page' },
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: 'testorganization',
    });
    const { Asset } = await getAppDB(appId);
    const { id: seedAssetId } = await Asset.create({ name: 'tasks', seed: true });
    const seed = getAppAssetLocation({ id: appId }, seedAssetId);
    await uploadS3File(seed.bucket, seed.key, createFixtureStream('standing.png'));
    const nodeUtils = await import('@appsemble/node-utils');
    const getFile = vi.spyOn(nodeUtils, 'getS3File');
    vi.spyOn(nodeUtils, 'getS3FileStats').mockRejectedValueOnce(new Error('S3 unavailable'));

    await cleanupResourcesAndAssets();

    // The command closes the app database, so open it again for the teardown to drop it.
    await getAppDB(appId, undefined, undefined, true);
    const streams = await Promise.all(getFile.mock.results.map(({ value }) => value));
    expect(streams.every(({ destroyed }) => destroyed)).toBe(true);
  });
});
