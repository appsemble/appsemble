import {
  getAppAssetLocation,
  getS3FileBuffer,
  readFixture,
  uploadS3File,
} from '@appsemble/node-utils';
import { PredefinedOrganizationRole } from '@appsemble/types';
import { request, setTestApp } from 'axios-test-instance';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  App,
  getAppDB,
  Organization,
  OrganizationMember,
  type User,
} from '../../../../models/index.js';
import { setArgv } from '../../../../utils/argv.js';
import { createServer } from '../../../../utils/createServer.js';
import { authorizeStudio, createTestUser } from '../../../../utils/test/authorization.js';
import { refuseS3Deletions } from '../../../../utils/test/s3.js';

let organization: Organization;
let user: User;
let app: App;

describe('deleteAppAsset', () => {
  beforeAll(async () => {
    setArgv({ host: 'http://localhost', secret: 'test' });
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
      definition: {
        name: 'Test App',
        defaultPage: 'Test Page',
        security: {
          default: {
            role: 'Reader',
            policy: 'everyone',
          },
          roles: {
            Reader: {},
          },
        },
      },
      path: 'test-app',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
    });
  });

  it('should delete existing assets', async () => {
    const { Asset } = await getAppDB(app.id);
    const asset = await Asset.create({
      mime: 'application/octet-stream',
      filename: 'test.bin',
    });
    const { bucket, key } = getAppAssetLocation({ id: app.id }, asset.id);
    await uploadS3File(bucket, key, Buffer.from('buffer'));

    authorizeStudio();
    const response = await request.delete(`/api/apps/${app.id}/assets/${asset.id}`);

    expect(response).toMatchInlineSnapshot('HTTP/1.1 204 No Content');
  });

  it('should soft-delete assets', async () => {
    const { Asset } = await getAppDB(app.id);
    const asset = await Asset.create({
      mime: 'application/octet-stream',
      filename: 'test.bin',
    });
    const { bucket, key } = getAppAssetLocation({ id: app.id }, asset.id);
    await uploadS3File(bucket, key, Buffer.from('buffer'));

    authorizeStudio();
    const assetId = asset.id;
    const response = await request.delete(`/api/apps/${app.id}/assets/${asset.id}`);

    expect(response).toMatchInlineSnapshot('HTTP/1.1 204 No Content');
    const deletedAsset = await Asset.findByPk(assetId, { paranoid: false });
    expect(deletedAsset).toMatchObject({
      mime: 'application/octet-stream',
      filename: 'test.bin',
      deleted: expect.any(Date),
    });
    expect(await getS3FileBuffer(bucket, key)).toStrictEqual(Buffer.from('buffer'));
  });

  it('should stop serving the derived copies of a deleted asset, keeping their files', async () => {
    const { Asset } = await getAppDB(app.id);
    const asset = await Asset.create({ mime: 'image/png' });
    const copy = await Asset.create({
      name: `${asset.id}-full`,
      mime: 'image/png',
      SourceAssetId: asset.id,
    });
    const image = await readFixture('standing.png');
    const { bucket, key } = getAppAssetLocation({ id: app.id }, copy.id);
    await uploadS3File(bucket, key, image);

    authorizeStudio();
    const response = await request.delete(`/api/apps/${app.id}/assets/${asset.id}`);
    const copyResponse = await request.get(`/api/apps/${app.id}/assets/${asset.id}-full`);

    expect(response).toMatchInlineSnapshot('HTTP/1.1 204 No Content');
    expect(copyResponse.status).toBe(404);
    expect(await Asset.findByPk(copy.id, { paranoid: false })).not.toBeNull();
    expect(await getS3FileBuffer(bucket, key)).toStrictEqual(image);
  });

  it('should hard-delete ephemeral assets and their derived copies in demo apps', async () => {
    await app.update({ demoMode: true });
    const { Asset } = await getAppDB(app.id);
    const asset = await Asset.create({ mime: 'image/png', seed: false, ephemeral: true });
    const copy = await Asset.create({
      mime: 'image/jpeg',
      seed: false,
      ephemeral: true,
      SourceAssetId: asset.id,
    });
    const locations = [asset, copy].map(({ id }) => getAppAssetLocation({ id: app.id }, id));
    for (const { bucket, key } of locations) {
      await uploadS3File(bucket, key, Buffer.from('buffer'));
    }

    authorizeStudio();
    const response = await request.delete(`/api/apps/${app.id}/assets/${asset.id}`);

    expect(response).toMatchInlineSnapshot('HTTP/1.1 204 No Content');
    expect(await Asset.count({ paranoid: false })).toBe(0);
    for (const { bucket, key } of locations) {
      await expect(getS3FileBuffer(bucket, key)).rejects.toMatchObject({ name: 'NoSuchKey' });
    }
  });

  it('should not delete seed assets of demo apps', async () => {
    await app.update({ demoMode: true });
    const { Asset } = await getAppDB(app.id);
    const asset = await Asset.create({ mime: 'text/plain', seed: true });

    authorizeStudio();
    const response = await request.delete(`/api/apps/${app.id}/assets/${asset.id}`);

    expect(response.status).toBe(404);
    expect(await Asset.findByPk(asset.id)).not.toBeNull();
  });

  it('should keep an ephemeral asset if the store refuses to delete its file', async () => {
    await app.update({ demoMode: true });
    const { Asset } = await getAppDB(app.id);
    const asset = await Asset.create({ mime: 'image/png', seed: false, ephemeral: true });
    refuseS3Deletions();

    authorizeStudio();
    const response = await request.delete(`/api/apps/${app.id}/assets/${asset.id}`);

    expect(response.status).toBe(500);
    expect(await Asset.findByPk(asset.id)).not.toBeNull();
  });

  it('should not delete assets if the user has insufficient permissions', async () => {
    await OrganizationMember.update(
      { role: PredefinedOrganizationRole.Member },
      { where: { UserId: user.id } },
    );

    const { Asset } = await getAppDB(app.id);
    const asset = await Asset.create({
      mime: 'application/octet-stream',
      filename: 'test.bin',
      data: Buffer.from('buffer'),
    });

    authorizeStudio();
    const response = await request.delete(`/api/apps/${app.id}/assets/${asset.id}`);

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

  it('should not delete existing assets from different apps', async () => {
    const appB = await App.create({
      definition: {
        name: 'Test App',
        defaultPage: 'Test Page',
        security: {
          default: {
            role: 'Reader',
            policy: 'everyone',
          },
          roles: {
            Reader: {},
          },
        },
      },
      path: 'test-app-B',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
    });

    const { Asset } = await getAppDB(appB.id);
    const asset = await Asset.create({
      mime: 'application/octet-stream',
      filename: 'test.bin',
      data: Buffer.from('buffer'),
    });

    authorizeStudio();
    const response = await request.delete(`/api/apps/${app.id}/assets/${asset.id}`);

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 404 Not Found
      Content-Type: application/json; charset=utf-8

      {
        "error": "Not Found",
        "message": "Asset not found",
        "statusCode": 404,
      }
    `);
  });
});
