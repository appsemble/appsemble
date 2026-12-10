import { getAppAssetLocation, getS3FileStats, uploadS3File } from '@appsemble/node-utils';
import { describe, expect, it } from 'vitest';

import { cleanupDemoAppMembers } from './cleanupDemoAppMembers.js';
import { App, getAppDB, Organization } from '../models/index.js';

describe('cleanupDemoAppMembers', () => {
  it('deletes the asset files of the resources of demo members with their copies', async () => {
    await Organization.create({ id: 'testorganization', name: 'Test Organization' });
    const app = await App.create({
      definition: { name: 'Test App', defaultPage: 'Test Page' },
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: 'testorganization',
      demoMode: true,
    });
    const { AppMember, Asset, Resource } = await getAppDB(app.id);
    const [demo, member] = await Promise.all(
      [true, false].map((isDemo) =>
        AppMember.create({
          email: `${isDemo ? 'demo' : 'member'}@example.com`,
          role: 'Member',
          timezone: 'Europe/Amsterdam',
          demo: isDemo,
        }),
      ),
    );
    const demoResource = await Resource.create({ type: 'photo', data: {}, AuthorId: demo.id });
    const memberResource = await Resource.create({ type: 'photo', data: {}, AuthorId: member.id });
    const demoAsset = await Asset.create({ ResourceId: demoResource.id, ResourceType: 'photo' });
    const copy = await Asset.create({ name: `${demoAsset.id}-full`, SourceAssetId: demoAsset.id });
    const deletedResource = await Resource.create({ type: 'photo', data: {}, AuthorId: demo.id });
    const deletedResourceAsset = await Asset.create({
      ResourceId: deletedResource.id,
      ResourceType: 'photo',
    });
    await deletedResource.destroy();
    const memberAsset = await Asset.create({
      ResourceId: memberResource.id,
      ResourceType: 'photo',
    });
    for (const { id } of [demoAsset, copy, deletedResourceAsset, memberAsset]) {
      const { bucket, key } = getAppAssetLocation(app, id);
      await uploadS3File(bucket, key, Buffer.from('file'));
    }

    await cleanupDemoAppMembers();
    // The command closes the app database, so open it again for the teardown to drop it.
    await getAppDB(app.id, undefined, undefined, true);

    for (const { id } of [demoAsset, copy, deletedResourceAsset]) {
      const { bucket, key } = getAppAssetLocation(app, id);
      await expect(getS3FileStats(bucket, key)).rejects.toMatchObject({ name: 'NotFound' });
    }
    const { bucket, key } = getAppAssetLocation(app, memberAsset.id);
    expect(await getS3FileStats(bucket, key)).toMatchObject({ size: 4 });
  });
});
