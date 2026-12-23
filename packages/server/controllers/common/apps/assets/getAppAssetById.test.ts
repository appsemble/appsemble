import { createHash } from 'node:crypto';

import { getAppAssetLocation, getS3FileBuffer, uploadS3File } from '@appsemble/node-utils';
import { PredefinedOrganizationRole } from '@appsemble/types';
import { request, setTestApp } from 'axios-test-instance';
import { Op } from 'sequelize';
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
import { authorizeStudio, createTestUser } from '../../../../utils/test/authorization.js';

let organization: Organization;
let user: User;
let app: App;

describe('getAppAssetById', () => {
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

  it('should be able to fetch an asset', async () => {
    const { Asset } = await getAppDB(app.id);
    const asset = await Asset.create({
      mime: 'application/octet-stream',
      filename: 'test.bin',
    });

    const { bucket, key } = getAppAssetLocation({ id: app.id }, asset.id);
    await uploadS3File(bucket, key, Buffer.from('buffer'));

    const response = await request.get(`/api/apps/${app.id}/assets/${asset.id}`, {
      responseType: 'arraybuffer',
    });

    expect(response).toMatchObject({
      status: 200,
      headers: expect.objectContaining({
        'content-type': 'application/octet-stream',
        'content-disposition': 'attachment; filename="test.bin"',
        'cache-control': 'private,no-store,immutable',
      }),
    });
  });

  it.each(['seed', 'icon'] as const)(
    'should allow the browser to cache a public %s asset',
    async (kind) => {
      if (kind === 'icon') {
        await app.update({
          definition: { ...app.definition, icons: { logo: { asset: 'public-asset' } } },
        });
      }
      const { Asset } = await getAppDB(app.id);
      const asset = await Asset.create({
        name: 'public-asset',
        mime: 'application/octet-stream',
        seed: kind === 'seed',
      });
      const { bucket, key } = getAppAssetLocation({ id: app.id }, asset.id);
      await uploadS3File(bucket, key, Buffer.from('public'));
      const url = `/api/apps/${app.id}/assets/${asset.id}`;
      const namedUrl = `/api/apps/${app.id}/assets/public-asset`;
      const responses = await Promise.all([
        request.get(url),
        request.head(url),
        request.get(`${url}/download`),
        request.get(namedUrl),
        request.head(namedUrl),
        request.get(`${namedUrl}/download`),
      ]);
      for (const [index, response] of responses.entries()) {
        expect(response.status).toBe(200);
        expect(response.headers['cache-control']).toBe(
          index < 3 ? 'max-age=31536000,immutable' : 'max-age=3600',
        );
      }
    },
  );

  it('should not allow HTTP caching of a member asset named as a shell icon', async () => {
    await app.update({
      definition: { ...app.definition, icons: { logo: { asset: 'member-icon' } } },
    });
    const { AppMember, Asset } = await getAppDB(app.id);
    const owner = await AppMember.create({
      email: 'member@example.com',
      role: 'Reader',
      timezone: 'Europe/Amsterdam',
    });
    const asset = await Asset.create({
      name: 'member-icon',
      mime: 'application/octet-stream',
      AppMemberId: owner.id,
    });
    const { bucket, key } = getAppAssetLocation({ id: app.id }, asset.id);
    await uploadS3File(bucket, key, Buffer.from('private'));
    const url = `/api/apps/${app.id}/assets/${asset.id}`;
    const responses = await Promise.all([
      request.get(url),
      request.head(url),
      request.get(`${url}/download`),
    ]);
    for (const response of responses) {
      expect(response.status).toBe(200);
      expect(response.headers['cache-control']).toBe('private,no-store,immutable');
    }
  });

  // The single-bucket test job only grants access to that one bucket.
  it.skipIf(process.env.S3_BUCKET)(
    'should serve an asset from the bucket the app names',
    async () => {
      await app.update({ s3Bucket: 'tst-served-bucket' });
      const { Asset } = await getAppDB(app.id);
      const asset = await Asset.create({ mime: 'application/octet-stream' });
      await uploadS3File('tst-served-bucket', asset.id, Buffer.from('own bucket'));

      const response = await request.get(`/api/apps/${app.id}/assets/${asset.id}`, {
        responseType: 'arraybuffer',
      });

      expect(response.status).toBe(200);
      expect(Buffer.from(response.data)).toStrictEqual(Buffer.from('own bucket'));
    },
  );

  it('should be able to fetch an asset by name', async () => {
    const { Asset } = await getAppDB(app.id);
    const asset = await Asset.create({
      mime: 'application/octet-stream',
      filename: 'test.mp3',
      name: 'test-asset',
    });

    const { bucket, key } = getAppAssetLocation({ id: app.id }, asset.id);
    await uploadS3File(bucket, key, Buffer.from('buffer'));

    const response = await request.get(`/api/apps/${app.id}/assets/test-asset`);

    expect(response).toMatchObject({
      status: 200,
      headers: expect.objectContaining({
        'content-type': 'application/octet-stream',
        'content-disposition': 'attachment; filename="test.mp3"',
        'cache-control': 'private,no-store',
      }),
    });
  });

  it('should send the ETag of the stored object as a quoted string', async () => {
    const { Asset } = await getAppDB(app.id);
    const asset = await Asset.create({
      mime: 'application/octet-stream',
      filename: 'test.bin',
    });

    const { bucket, key } = getAppAssetLocation({ id: app.id }, asset.id);
    await uploadS3File(bucket, key, Buffer.from('buffer'));

    const response = await request.get(`/api/apps/${app.id}/assets/${asset.id}`, {
      responseType: 'arraybuffer',
    });

    expect(response.status).toBe(200);
    expect(response.headers.etag).toMatch(/^"[^"]+"$/);
  });

  it('should not mark a derived image fetched by name as immutable', async () => {
    const { Asset } = await getAppDB(app.id);
    const asset = await Asset.create({
      mime: 'image/png',
      name: 'logo',
    });
    const image = await sharp({
      create: {
        width: 300,
        height: 300,
        channels: 3,
        background: { r: 255, g: 0, b: 0 },
      },
    })
      .png()
      .toBuffer();

    const { bucket, key } = getAppAssetLocation({ id: app.id }, asset.id);
    await uploadS3File(bucket, key, image);

    // The first request encodes the derivative, the second serves the stored copy. Both address a
    // name that can be aimed elsewhere, so neither may be cached as immutable.
    const freshResponse = await request.get(
      `/api/apps/${app.id}/assets/logo?width=150&height=150`,
      {
        responseType: 'arraybuffer',
      },
    );
    const cachedResponse = await request.get(
      `/api/apps/${app.id}/assets/logo?width=150&height=150`,
      { responseType: 'arraybuffer' },
    );

    expect(freshResponse).toMatchObject({
      status: 200,
      headers: expect.objectContaining({ 'cache-control': 'private,no-store' }),
    });
    expect(cachedResponse).toMatchObject({
      status: 200,
      headers: expect.objectContaining({ 'cache-control': 'private,no-store' }),
    });
  });

  it('should store the hash of a derived image', async () => {
    const { Asset } = await getAppDB(app.id);
    const asset = await Asset.create({ mime: 'image/png', name: 'logo' });
    const image = await sharp({
      create: { width: 300, height: 300, channels: 3, background: { r: 255, g: 0, b: 0 } },
    })
      .png()
      .toBuffer();
    const { bucket, key } = getAppAssetLocation({ id: app.id }, asset.id);
    await uploadS3File(bucket, key, image);

    const { data } = await request.get<Buffer>(
      `/api/apps/${app.id}/assets/logo?width=150&height=150`,
      { responseType: 'arraybuffer' },
    );

    const derived = await Asset.findOne({ where: { id: { [Op.ne]: asset.id } } });
    expect(derived!.sha256).toBe(createHash('sha256').update(data).digest('hex'));
  });

  it('should answer 304 without a body when a named asset is unchanged', async () => {
    const { Asset } = await getAppDB(app.id);
    const asset = await Asset.create({
      mime: 'application/octet-stream',
      filename: 'test.bin',
      name: 'test-asset',
    });

    const { bucket, key } = getAppAssetLocation({ id: app.id }, asset.id);
    await uploadS3File(bucket, key, Buffer.from('buffer'));

    const { headers } = await request.get(`/api/apps/${app.id}/assets/test-asset`);
    const response = await request.get(`/api/apps/${app.id}/assets/test-asset`, {
      headers: { 'If-None-Match': headers.etag },
    });

    expect(response.status).toBe(304);
    expect(response.data).toBe('');
  });

  it('should send a replaced named asset in full', async () => {
    const { Asset } = await getAppDB(app.id);
    const oldAsset = await Asset.create({
      mime: 'application/octet-stream',
      filename: 'test.bin',
      name: 'test-asset',
    });
    const oldLocation = getAppAssetLocation({ id: app.id }, oldAsset.id);
    await uploadS3File(oldLocation.bucket, oldLocation.key, Buffer.from('old'));
    const { headers } = await request.get(`/api/apps/${app.id}/assets/test-asset`);

    await oldAsset.destroy();
    const newAsset = await Asset.create({
      mime: 'application/octet-stream',
      filename: 'test.bin',
      name: 'test-asset',
    });
    const newLocation = getAppAssetLocation({ id: app.id }, newAsset.id);
    await uploadS3File(newLocation.bucket, newLocation.key, Buffer.from('new'));

    const response = await request.get(`/api/apps/${app.id}/assets/test-asset`, {
      headers: { 'If-None-Match': headers.etag },
      responseType: 'arraybuffer',
    });

    expect(response.status).toBe(200);
    expect(Buffer.from(response.data).toString()).toBe('new');
  });

  it('should answer 304 without a body when a stored derived image is unchanged', async () => {
    const { Asset } = await getAppDB(app.id);
    const asset = await Asset.create({
      mime: 'image/png',
      name: 'logo',
    });
    const image = await sharp({
      create: {
        width: 300,
        height: 300,
        channels: 3,
        background: { r: 255, g: 0, b: 0 },
      },
    })
      .png()
      .toBuffer();

    const { bucket, key } = getAppAssetLocation({ id: app.id }, asset.id);
    await uploadS3File(bucket, key, image);

    // The first request encodes and stores the derivative, the second serves the stored copy.
    const url = `/api/apps/${app.id}/assets/logo?width=150&height=150`;
    await request.get(url, { responseType: 'arraybuffer' });
    const { headers } = await request.get(url, { responseType: 'arraybuffer' });
    const response = await request.get(url, { headers: { 'If-None-Match': headers.etag } });

    expect(response.status).toBe(304);
    expect(response.data).toBe('');
  });

  it('should return a full-size jpeg derivative when larger size is specified.', async () => {
    const { Asset } = await getAppDB(app.id);
    const asset = await Asset.create({
      mime: 'image/png',
    });
    const image = await sharp({
      create: {
        width: 100,
        height: 100,
        channels: 3,
        background: { r: 255, g: 0, b: 0 },
      },
    })
      .png()
      .toBuffer();

    const { bucket, key } = getAppAssetLocation({ id: app.id }, asset.id);
    await uploadS3File(bucket, key, image);

    const response = await request.get(
      `/api/apps/${app.id}/assets/${asset.id}?width=150&height=150`,
      {
        responseType: 'arraybuffer',
      },
    );

    expect(response).toMatchObject({
      status: 200,
      headers: expect.objectContaining({
        'content-type': 'image/jpeg',
        'content-disposition': `inline; filename="${asset.id}.jpg"`,
        'cache-control': 'private,no-store,immutable',
      }),
    });

    const metadata = await sharp(response.data).metadata();

    expect(metadata.width).toBe(100);
    expect(metadata.height).toBe(100);
  });

  it('should return a full-size jpeg derivative when no size is specified.', async () => {
    const { Asset } = await getAppDB(app.id);
    const asset = await Asset.create({
      mime: 'image/png',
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

    const response = await request.get(`/api/apps/${app.id}/assets/${asset.id}`, {
      responseType: 'arraybuffer',
    });

    expect(response).toMatchObject({
      status: 200,
      headers: expect.objectContaining({
        'content-type': 'image/jpeg',
        'content-disposition': `inline; filename="${asset.id}.jpg"`,
        'cache-control': 'private,no-store,immutable',
      }),
    });

    const metadata = await sharp(response.data).metadata();

    expect(metadata.width).toBe(120);
    expect(metadata.height).toBe(80);
  });

  it('should cap the no-bounds derivative to 1024px on the longest edge.', async () => {
    const { Asset } = await getAppDB(app.id);
    const asset = await Asset.create({
      mime: 'image/png',
    });
    const image = await sharp({
      create: {
        width: 2000,
        height: 1500,
        channels: 3,
        background: { r: 255, g: 0, b: 0 },
      },
    })
      .png()
      .toBuffer();

    const { bucket, key } = getAppAssetLocation({ id: app.id }, asset.id);
    await uploadS3File(bucket, key, image);

    const response = await request.get(`/api/apps/${app.id}/assets/${asset.id}`, {
      responseType: 'arraybuffer',
    });

    expect(response).toMatchObject({
      status: 200,
      headers: expect.objectContaining({
        'content-type': 'image/jpeg',
      }),
    });

    const metadata = await sharp(response.data).metadata();

    // Longest edge capped to 1024, aspect ratio preserved (2000x1500 -> 1024x768).
    expect(metadata.width).toBe(1024);
    expect(metadata.height).toBe(768);
  });

  it('should cap the no-bounds derivative on the longest edge for portrait sources.', async () => {
    const { Asset } = await getAppDB(app.id);
    const asset = await Asset.create({
      mime: 'image/png',
    });
    const image = await sharp({
      create: {
        width: 1500,
        height: 2000,
        channels: 3,
        background: { r: 255, g: 0, b: 0 },
      },
    })
      .png()
      .toBuffer();

    const { bucket, key } = getAppAssetLocation({ id: app.id }, asset.id);
    await uploadS3File(bucket, key, image);

    const response = await request.get(`/api/apps/${app.id}/assets/${asset.id}`, {
      responseType: 'arraybuffer',
    });

    expect(response).toMatchObject({
      status: 200,
      headers: expect.objectContaining({
        'content-type': 'image/jpeg',
      }),
    });

    const metadata = await sharp(response.data).metadata();

    // The tall edge (height) is capped, not the width (1500x2000 -> 768x1024).
    expect(metadata.width).toBe(768);
    expect(metadata.height).toBe(1024);
  });

  it('should encode a transparent source as webp to preserve alpha.', async () => {
    const { Asset } = await getAppDB(app.id);
    const asset = await Asset.create({
      mime: 'image/png',
    });
    const image = await sharp({
      create: {
        width: 120,
        height: 80,
        channels: 4,
        background: { r: 255, g: 0, b: 0, alpha: 0.5 },
      },
    })
      .png()
      .toBuffer();

    const { bucket, key } = getAppAssetLocation({ id: app.id }, asset.id);
    await uploadS3File(bucket, key, image);

    const response = await request.get(`/api/apps/${app.id}/assets/${asset.id}`, {
      responseType: 'arraybuffer',
    });

    expect(response).toMatchObject({
      status: 200,
      headers: expect.objectContaining({
        'content-type': 'image/webp',
        'content-disposition': `inline; filename="${asset.id}.webp"`,
      }),
    });

    const metadata = await sharp(response.data).metadata();

    expect(metadata.format).toBe('webp');
    expect(metadata.hasAlpha).toBe(true);

    // The codec-neutral cache row records the real codec in its mime column.
    const cachedAssets = await Asset.findAll({
      where: { name: `${asset.id}-full` },
      attributes: ['id', 'mime'],
    });
    expect(cachedAssets).toHaveLength(1);
    expect(cachedAssets[0].mime).toBe('image/webp');

    // A second request serves the cached bytes and must read the webp codec back from the row.
    const cachedResponse = await request.get(`/api/apps/${app.id}/assets/${asset.id}`, {
      responseType: 'arraybuffer',
    });
    expect(cachedResponse).toMatchObject({
      status: 200,
      headers: expect.objectContaining({
        'content-type': 'image/webp',
        'content-disposition': `inline; filename="${asset.id}.webp"`,
      }),
    });
    expect(Buffer.from(cachedResponse.data)).toStrictEqual(Buffer.from(response.data));
  });

  it('should cache and reuse the full-size jpeg derivative.', async () => {
    const { Asset } = await getAppDB(app.id);
    const asset = await Asset.create({
      mime: 'image/png',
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

    const firstResponse = await request.get(`/api/apps/${app.id}/assets/${asset.id}`, {
      responseType: 'arraybuffer',
    });

    expect(firstResponse).toMatchObject({
      status: 200,
      headers: expect.objectContaining({
        'content-type': 'image/jpeg',
        'content-disposition': `inline; filename="${asset.id}.jpg"`,
      }),
    });

    const cachedAssets = await Asset.findAll({
      where: { name: `${asset.id}-full` },
      attributes: ['id'],
    });
    expect(cachedAssets).toHaveLength(1);

    const cachedLocation = getAppAssetLocation({ id: app.id }, cachedAssets[0].id);
    const cachedBuffer = await getS3FileBuffer(cachedLocation.bucket, cachedLocation.key);

    const secondResponse = await request.get(`/api/apps/${app.id}/assets/${asset.id}`, {
      responseType: 'arraybuffer',
    });

    expect(secondResponse).toMatchObject({
      status: 200,
      headers: expect.objectContaining({
        'content-type': 'image/jpeg',
        'content-disposition': `inline; filename="${asset.id}.jpg"`,
      }),
    });
    expect(Buffer.from(secondResponse.data)).toStrictEqual(cachedBuffer);

    const cachedAssetsAfter = await Asset.findAll({
      where: { name: `${asset.id}-full` },
      attributes: ['id'],
    });
    expect(cachedAssetsAfter).toHaveLength(1);
    expect(cachedAssetsAfter[0].id).toBe(cachedAssets[0].id);
  });

  it('should serve concurrent requests for an uncached derivative without failing.', async () => {
    const { Asset } = await getAppDB(app.id);
    const asset = await Asset.create({
      mime: 'image/png',
    });
    const image = await sharp({
      create: {
        width: 120,
        height: 80,
        channels: 3,
        background: { r: 0, g: 128, b: 255 },
      },
    })
      .png()
      .toBuffer();

    const { bucket, key } = getAppAssetLocation({ id: app.id }, asset.id);
    await uploadS3File(bucket, key, image);

    // Fire several requests together so they all miss the cache and race to create the derivative
    // with the same deterministic name; the loser(s) hit the unique constraint.
    const responses = await Promise.all(
      Array.from({ length: 8 }, () =>
        request.get(`/api/apps/${app.id}/assets/${asset.id}`, { responseType: 'arraybuffer' }),
      ),
    );

    for (const response of responses) {
      expect(response).toMatchObject({
        status: 200,
        headers: expect.objectContaining({
          'content-type': 'image/jpeg',
        }),
      });
    }

    const cachedAssets = await Asset.findAll({
      where: { name: `${asset.id}-full` },
      attributes: ['id'],
    });
    expect(cachedAssets).toHaveLength(1);
  });

  it('should resize the image when the requested size is smaller.', async () => {
    const { Asset } = await getAppDB(app.id);
    const asset = await Asset.create({
      mime: 'image/png',
    });
    const image = await sharp({
      create: {
        width: 300,
        height: 300,
        channels: 3,
        background: { r: 255, g: 0, b: 0 },
      },
    })
      .png()
      .toBuffer();

    const { bucket, key } = getAppAssetLocation({ id: app.id }, asset.id);
    await uploadS3File(bucket, key, image);

    const response = await request.get(
      `/api/apps/${app.id}/assets/${asset.id}?width=150&height=150`,
      {
        responseType: 'arraybuffer',
      },
    );

    expect(response).toMatchObject({
      status: 200,
      headers: expect.objectContaining({
        'content-type': 'image/jpeg',
        'content-disposition': `inline; filename="${asset.id}.jpg"`,
        'cache-control': 'private,no-store,immutable',
      }),
    });

    const metadata = await sharp(response.data).metadata();

    expect(metadata.width).toBe(150);
    expect(metadata.height).toBe(150);
  });

  it.each([
    ['is empty', () => Buffer.alloc(0)],
    ['is not an image', () => Buffer.from('not an image')],
    [
      'is cut off',
      async () => {
        const image = await sharp({
          create: { width: 300, height: 300, channels: 3, background: 'red' },
        })
          .jpeg()
          .toBuffer();
        return image.subarray(0, image.length / 2);
      },
    ],
  ])('should respond with 422 if the content of an image %s', async (description, getContent) => {
    const { Asset } = await getAppDB(app.id);
    const asset = await Asset.create({ mime: 'image/jpeg' });
    const { bucket, key } = getAppAssetLocation({ id: app.id }, asset.id);
    await uploadS3File(bucket, key, await getContent());

    const response = await request.get(`/api/apps/${app.id}/assets/${asset.id}`);

    expect(response).toMatchObject({ status: 422, data: { message: 'Invalid asset' } });
  });

  it('should not resize the asset when its not an image, only return original.', async () => {
    const { Asset } = await getAppDB(app.id);
    const asset = await Asset.create({
      mime: 'application/octet-stream',
      filename: 'test.bin',
    });

    const { bucket, key } = getAppAssetLocation({ id: app.id }, asset.id);
    await uploadS3File(bucket, key, Buffer.from('buffer'));

    const response = await request.get(
      `/api/apps/${app.id}/assets/${asset.id}?width=100&height=100`,
      {
        responseType: 'arraybuffer',
      },
    );

    expect(response).toMatchObject({
      status: 200,
      headers: expect.objectContaining({
        'content-type': 'application/octet-stream',
        'content-disposition': 'attachment; filename="test.bin"',
        'cache-control': 'private,no-store,immutable',
      }),
    });
  });

  it('should return an SVG unmodified and sandbox it against embedded scripts.', async () => {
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

    const response = await request.get(
      `/api/apps/${app.id}/assets/${asset.id}?width=10&height=10`,
      { responseType: 'arraybuffer' },
    );

    expect(response).toMatchObject({
      status: 200,
      headers: expect.objectContaining({
        'content-type': 'image/svg+xml',
        'content-disposition': 'inline; filename="logo.svg"',
        'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
        'cache-control': 'private,no-store,immutable',
      }),
    });
    // The bytes are streamed through untouched, including the resize params being ignored.
    expect(Buffer.from(response.data)).toStrictEqual(svg);

    const cachedAssets = await Asset.findAll();
    expect(cachedAssets).toHaveLength(1);
  });

  it('should treat a parameterized SVG mime as SVG and serve it unmodified.', async () => {
    const { Asset } = await getAppDB(app.id);
    const asset = await Asset.create({
      mime: 'image/svg+xml; charset=utf-8',
      filename: 'logo.svg',
    });

    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
    const { bucket, key } = getAppAssetLocation({ id: app.id }, asset.id);
    await uploadS3File(bucket, key, svg);

    const response = await request.get(`/api/apps/${app.id}/assets/${asset.id}`, {
      responseType: 'arraybuffer',
    });

    expect(response).toMatchObject({
      status: 200,
      headers: expect.objectContaining({
        'content-type': 'image/svg+xml; charset=utf-8',
        'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      }),
    });
    // Not rasterized: the original bytes stream through and no derivative row is created.
    expect(Buffer.from(response.data)).toStrictEqual(svg);
    expect(await Asset.findAll()).toHaveLength(1);
  });

  it('should resize the image, store it in s3 and return it.', async () => {
    const { Asset } = await getAppDB(app.id);
    const asset = await Asset.create({
      mime: 'image/png',
    });
    const image = await sharp({
      create: {
        width: 100,
        height: 100,
        channels: 3,
        background: { r: 255, g: 0, b: 0 },
      },
    })
      .png()
      .toBuffer();

    const { bucket, key } = getAppAssetLocation({ id: app.id }, asset.id);
    await uploadS3File(bucket, key, image);

    const response = await request.get(
      `/api/apps/${app.id}/assets/${asset.id}?width=10&height=10`,
      {
        responseType: 'arraybuffer',
      },
    );

    expect(response).toMatchObject({
      status: 200,
      headers: expect.objectContaining({
        'content-type': 'image/jpeg',
        'content-disposition': `inline; filename="${asset.id}.jpg"`,
        'cache-control': 'private,no-store,immutable',
      }),
    });

    const metadata = await sharp(response.data).metadata();

    expect(metadata.width).toBe(10);
    expect(metadata.height).toBe(10);
    expect(metadata.chromaSubsampling).toBe('4:4:4');
  });

  it('should append an jpeg extension when resizing images without a filename extension', async () => {
    const { Asset } = await getAppDB(app.id);
    const asset = await Asset.create({
      mime: 'image/png',
      filename: 'logo',
    });
    const image = await sharp({
      create: {
        width: 100,
        height: 100,
        channels: 3,
        background: { r: 255, g: 0, b: 0 },
      },
    })
      .png()
      .toBuffer();

    const { bucket, key } = getAppAssetLocation({ id: app.id }, asset.id);
    await uploadS3File(bucket, key, image);

    const response = await request.get(
      `/api/apps/${app.id}/assets/${asset.id}?width=10&height=10`,
      {
        responseType: 'arraybuffer',
      },
    );

    expect(response).toMatchObject({
      status: 200,
      headers: expect.objectContaining({
        'content-type': 'image/jpeg',
        'content-disposition': 'inline; filename="logo.jpg"',
      }),
    });
  });

  it('should reuse cached resized assets on later requests', async () => {
    const { Asset } = await getAppDB(app.id);
    const asset = await Asset.create({
      mime: 'image/png',
    });
    const image = await sharp({
      create: {
        width: 100,
        height: 100,
        channels: 3,
        background: { r: 255, g: 0, b: 0 },
      },
    })
      .png()
      .toBuffer();

    const { bucket, key } = getAppAssetLocation({ id: app.id }, asset.id);
    await uploadS3File(bucket, key, image);

    const firstResponse = await request.get(
      `/api/apps/${app.id}/assets/${asset.id}?width=10&height=10`,
      {
        responseType: 'arraybuffer',
      },
    );

    expect(firstResponse).toMatchObject({
      status: 200,
      headers: expect.objectContaining({
        'content-type': 'image/jpeg',
        'content-disposition': `inline; filename="${asset.id}.jpg"`,
      }),
    });

    const cachedAssets = await Asset.findAll({
      where: { name: `${asset.id}10x10` },
      attributes: ['id'],
    });
    expect(cachedAssets).toHaveLength(1);

    const cachedLocation = getAppAssetLocation({ id: app.id }, cachedAssets[0].id);
    const cachedBuffer = await getS3FileBuffer(cachedLocation.bucket, cachedLocation.key);

    const secondResponse = await request.get(
      `/api/apps/${app.id}/assets/${asset.id}?width=10&height=10`,
      {
        responseType: 'arraybuffer',
      },
    );

    expect(secondResponse).toMatchObject({
      status: 200,
      headers: expect.objectContaining({
        'content-type': 'image/jpeg',
        'content-disposition': `inline; filename="${asset.id}.jpg"`,
      }),
    });
    expect(Buffer.from(secondResponse.data)).toStrictEqual(cachedBuffer);

    const cachedAssetsAfter = await Asset.findAll({
      where: { name: `${asset.id}10x10` },
      attributes: ['id'],
    });
    expect(cachedAssetsAfter).toHaveLength(1);
    expect(cachedAssetsAfter[0].id).toBe(cachedAssets[0].id);
  });

  it('should delete derived images with their source asset', async () => {
    const { Asset } = await getAppDB(app.id);
    const asset = await Asset.create({ mime: 'image/png' });
    const image = await sharp({
      create: { width: 100, height: 100, channels: 3, background: { r: 255, g: 0, b: 0 } },
    })
      .png()
      .toBuffer();
    const { bucket, key } = getAppAssetLocation({ id: app.id }, asset.id);
    await uploadS3File(bucket, key, image);

    await request.get(`/api/apps/${app.id}/assets/${asset.id}?width=10&height=10`);
    expect(await Asset.count()).toBe(2);

    await asset.destroy({ force: true });

    expect(await Asset.count({ paranoid: false })).toBe(0);
  });

  it('should regenerate resized assets when cached image is missing from s3', async () => {
    const { Asset } = await getAppDB(app.id);
    const asset = await Asset.create({
      mime: 'image/png',
    });
    const staleResizedAsset = await Asset.create({
      name: `${asset.id}10x10`,
      mime: 'image/jpeg',
    });
    const image = await sharp({
      create: {
        width: 100,
        height: 100,
        channels: 3,
        background: { r: 255, g: 0, b: 0 },
      },
    })
      .png()
      .toBuffer();

    const { bucket, key } = getAppAssetLocation({ id: app.id }, asset.id);
    await uploadS3File(bucket, key, image);

    const response = await request.get(
      `/api/apps/${app.id}/assets/${asset.id}?width=10&height=10`,
      {
        responseType: 'arraybuffer',
      },
    );

    expect(response).toMatchObject({
      status: 200,
      headers: expect.objectContaining({
        'content-type': 'image/jpeg',
        'content-disposition': `inline; filename="${asset.id}.jpg"`,
        'cache-control': 'private,no-store,immutable',
      }),
    });

    const metadata = await sharp(response.data).metadata();

    expect(metadata.width).toBe(10);
    expect(metadata.height).toBe(10);

    const deletedCachedAsset = await Asset.findByPk(staleResizedAsset.id, {
      paranoid: false,
      attributes: ['deleted'],
    });
    expect(deletedCachedAsset?.deleted).toBeTruthy();

    const regeneratedCachedAsset = await Asset.findOne({
      where: { name: `${asset.id}10x10` },
      attributes: ['id', 'deleted'],
    });
    expect(regeneratedCachedAsset).toBeTruthy();
    expect(regeneratedCachedAsset?.id).not.toBe(staleResizedAsset.id);
    expect(regeneratedCachedAsset?.deleted).toBeFalsy();
  });

  it('should regenerate the full-size jpeg derivative when the cached image is missing from s3.', async () => {
    const { Asset } = await getAppDB(app.id);
    const asset = await Asset.create({
      mime: 'image/png',
    });
    const staleFullAsset = await Asset.create({
      name: `${asset.id}-full`,
      mime: 'image/jpeg',
    });
    const image = await sharp({
      create: {
        width: 100,
        height: 100,
        channels: 3,
        background: { r: 255, g: 0, b: 0 },
      },
    })
      .png()
      .toBuffer();

    const { bucket, key } = getAppAssetLocation({ id: app.id }, asset.id);
    await uploadS3File(bucket, key, image);

    const response = await request.get(`/api/apps/${app.id}/assets/${asset.id}`, {
      responseType: 'arraybuffer',
    });

    expect(response).toMatchObject({
      status: 200,
      headers: expect.objectContaining({
        'content-type': 'image/jpeg',
        'content-disposition': `inline; filename="${asset.id}.jpg"`,
        'cache-control': 'private,no-store,immutable',
      }),
    });

    const metadata = await sharp(response.data).metadata();

    expect(metadata.width).toBe(100);
    expect(metadata.height).toBe(100);

    const deletedCachedAsset = await Asset.findByPk(staleFullAsset.id, {
      paranoid: false,
      attributes: ['deleted'],
    });
    expect(deletedCachedAsset?.deleted).toBeTruthy();

    const regeneratedCachedAsset = await Asset.findOne({
      where: { name: `${asset.id}-full` },
      attributes: ['id', 'deleted'],
    });
    expect(regeneratedCachedAsset).toBeTruthy();
    expect(regeneratedCachedAsset?.id).not.toBe(staleFullAsset.id);
    expect(regeneratedCachedAsset?.deleted).toBeFalsy();
  });

  it('should fallback to the asset id as the filename', async () => {
    const { Asset } = await getAppDB(app.id);
    const asset = await Asset.create();

    const { bucket, key } = getAppAssetLocation({ id: app.id }, asset.id);
    await uploadS3File(bucket, key, Buffer.from('buffer'));

    const response = await request.get(`/api/apps/${app.id}/assets/${asset.id}`, {
      responseType: 'arraybuffer',
    });

    expect(response).toMatchObject({
      status: 200,
      headers: expect.objectContaining({
        'content-type': 'application/octet-stream',
        'content-disposition': `attachment; filename="${asset.id}"`,
      }),
    });
  });

  it('should determine the file extension based on the mime type', async () => {
    const { Asset } = await getAppDB(app.id);
    const asset = await Asset.create({
      mime: 'text/plain',
    });

    const { bucket, key } = getAppAssetLocation({ id: app.id }, asset.id);
    await uploadS3File(bucket, key, Buffer.from('buffer'));

    const response = await request.get(`/api/apps/${app.id}/assets/${asset.id}`, {
      responseType: 'arraybuffer',
    });

    expect(response).toMatchObject({
      status: 200,
      headers: expect.objectContaining({
        'content-type': 'text/plain',
        'content-disposition': `attachment; filename="${asset.id}.txt"`,
      }),
    });
  });

  it('should not fetch assets from other apps', async () => {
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
    });
    const { bucket, key } = getAppAssetLocation({ id: app.id }, asset.id);
    await uploadS3File(bucket, key, Buffer.from('buffer'));

    const response = await request.get(`/api/apps/${app.id}/assets/${asset.id}`);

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

  it('should not fetch deleted assets', async () => {
    const { Asset } = await getAppDB(app.id);
    const asset = await Asset.create({
      mime: 'application/octet-stream',
      filename: 'test.bin',
    });

    const { bucket, key } = getAppAssetLocation({ id: app.id }, asset.id);
    await uploadS3File(bucket, key, Buffer.from('buffer'));

    const assetId = asset.id;
    const { status } = await request.get(`/api/apps/${app.id}/assets/${assetId}`);
    expect(status).toBe(200);
    authorizeStudio(user);
    const deletedAsset = await request.delete(`/api/apps/${app.id}/assets/${assetId}`);
    expect(deletedAsset.status).toBe(204);
    const response = await request.get(`/api/apps/${app.id}/assets/${assetId}`);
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

  it('should not fetch assets from apps that don’t exist', async () => {
    const response = await request.get('/api/apps/0/assets/0');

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
});
