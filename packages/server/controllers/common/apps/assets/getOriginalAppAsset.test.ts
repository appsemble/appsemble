import { getAppAssetLocation, uploadS3File } from '@appsemble/node-utils';
import { PredefinedOrganizationRole } from '@appsemble/types';
import { request, setTestApp } from 'axios-test-instance';
import sharp from 'sharp';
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
import {
  authorizeAppMember,
  authorizeStudio,
  createTestAppMember,
  createTestUser,
} from '../../../../utils/test/authorization.js';

let organization: Organization;
let user: User;
let app: App;

describe('getOriginalAppAsset', () => {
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

  it('should allow studio users to download the original image binary.', async () => {
    const { Asset } = await getAppDB(app.id);
    const asset = await Asset.create({
      mime: 'image/png',
      filename: 'logo.png',
    });
    const image = await sharp({
      create: {
        width: 120,
        height: 80,
        channels: 3,
        background: { r: 255, g: 0, b: 0 },
      },
    })
      .png()
      .toBuffer();

    const { bucket, key } = getAppAssetLocation({ id: app.id }, asset.id);
    await uploadS3File(bucket, key, image);

    authorizeStudio(user);
    const response = await request.get(`/api/apps/${app.id}/assets/${asset.id}/download`, {
      responseType: 'arraybuffer',
    });

    expect(response).toMatchObject({
      status: 200,
      headers: expect.objectContaining({
        'content-type': 'image/png',
        'content-disposition': 'inline; filename="logo.png"',
        'cache-control': 'private,no-store,immutable',
      }),
    });
    expect(Buffer.from(response.data)).toStrictEqual(image);
  });

  it('should allow logged-in app members to download the original image binary.', async () => {
    const { Asset } = await getAppDB(app.id);
    const asset = await Asset.create({
      mime: 'image/png',
      filename: 'logo.png',
    });
    const image = await sharp({
      create: {
        width: 120,
        height: 80,
        channels: 3,
        background: { r: 255, g: 0, b: 0 },
      },
    })
      .png()
      .toBuffer();

    const { bucket, key } = getAppAssetLocation({ id: app.id }, asset.id);
    await uploadS3File(bucket, key, image);

    const appMember = await createTestAppMember(app.id, user.primaryEmail);
    authorizeAppMember(app, appMember);
    const response = await request.get(`/api/apps/${app.id}/assets/${asset.id}/download`, {
      responseType: 'arraybuffer',
    });

    expect(response).toMatchObject({
      status: 200,
      headers: expect.objectContaining({
        'content-type': 'image/png',
        'content-disposition': 'inline; filename="logo.png"',
        'cache-control': 'private,no-store,immutable',
      }),
    });
    expect(Buffer.from(response.data)).toStrictEqual(image);
  });

  it('should sandbox an original SVG download against embedded scripts.', async () => {
    const { Asset } = await getAppDB(app.id);
    const asset = await Asset.create({
      mime: 'image/svg+xml',
      filename: 'logo.svg',
    });

    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
    );
    const { bucket, key } = getAppAssetLocation({ id: app.id }, asset.id);
    await uploadS3File(bucket, key, svg);

    const response = await request.get(`/api/apps/${app.id}/assets/${asset.id}/download`, {
      responseType: 'arraybuffer',
    });

    expect(response).toMatchObject({
      status: 200,
      headers: expect.objectContaining({
        'content-type': 'image/svg+xml',
        'content-disposition': 'inline; filename="logo.svg"',
        'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
        'cache-control': 'private,no-store,immutable',
      }),
    });
    expect(Buffer.from(response.data)).toStrictEqual(svg);
  });

  it('should allow public original downloads.', async () => {
    const { Asset } = await getAppDB(app.id);
    const asset = await Asset.create({
      mime: 'image/png',
      filename: 'logo.png',
    });
    const image = await sharp({
      create: {
        width: 120,
        height: 80,
        channels: 3,
        background: { r: 255, g: 0, b: 0 },
      },
    })
      .png()
      .toBuffer();

    const { bucket, key } = getAppAssetLocation({ id: app.id }, asset.id);
    await uploadS3File(bucket, key, image);

    const response = await request.get(`/api/apps/${app.id}/assets/${asset.id}/download`, {
      responseType: 'arraybuffer',
    });

    expect(response).toMatchObject({
      status: 200,
      headers: expect.objectContaining({
        'content-type': 'image/png',
        'content-disposition': 'inline; filename="logo.png"',
        'cache-control': 'private,no-store,immutable',
      }),
    });
    expect(Buffer.from(response.data)).toStrictEqual(image);
  });

  it('should not mark an asset downloaded by name as immutable', async () => {
    const { Asset } = await getAppDB(app.id);
    const asset = await Asset.create({
      mime: 'image/png',
      filename: 'logo.png',
      name: 'logo',
    });

    const { bucket, key } = getAppAssetLocation({ id: app.id }, asset.id);
    await uploadS3File(bucket, key, Buffer.from('buffer'));

    const response = await request.get(`/api/apps/${app.id}/assets/logo/download`, {
      responseType: 'arraybuffer',
    });

    expect(response).toMatchObject({
      status: 200,
      headers: expect.objectContaining({ 'cache-control': 'private,no-store' }),
    });
  });

  it('should answer 304 without a body when a downloaded named asset is unchanged', async () => {
    const { Asset } = await getAppDB(app.id);
    const asset = await Asset.create({
      mime: 'image/png',
      filename: 'logo.png',
      name: 'logo',
    });

    const { bucket, key } = getAppAssetLocation({ id: app.id }, asset.id);
    await uploadS3File(bucket, key, Buffer.from('buffer'));

    const url = `/api/apps/${app.id}/assets/logo/download`;
    const { headers } = await request.get(url);
    const response = await request.get(url, { headers: { 'If-None-Match': headers.etag } });

    expect(response.status).toBe(304);
    expect(response.data).toBe('');
  });
});
