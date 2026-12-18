import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { type IncomingMessage, request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import * as nodeUtils from '@appsemble/node-utils';
import {
  createFixtureStream,
  createFormData,
  getAppAssetLocation,
  getS3FileBuffer,
  readFixture,
} from '@appsemble/node-utils';
import { type Asset as AssetType, PredefinedOrganizationRole } from '@appsemble/types';
import { uuid4Pattern } from '@appsemble/utils';
import { request, setTestApp } from 'axios-test-instance';
import FormData from 'form-data';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  App,
  type Asset,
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

describe('createAppAsset', () => {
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

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('should be able to create an asset', async () => {
    authorizeStudio();
    const data = Buffer.from([0xc0, 0xff, 0xee, 0xba, 0xbe]);
    const response = await request.post<Asset>(
      `/api/apps/${app.id}/assets`,
      createFormData({ file: data, name: 'test-asset' }),
    );
    expect(response).toMatchInlineSnapshot(
      { data: { id: expect.stringMatching(uuid4Pattern) } },
      `
      HTTP/1.1 201 Created
      Content-Type: application/json; charset=utf-8

      {
        "id": StringMatching /\\^\\[\\\\d\\[a-f\\]\\{8\\}-\\[\\\\da-f\\]\\{4\\}-4\\[\\\\da-f\\]\\{3\\}-\\[\\\\da-f\\]\\{4\\}-\\[\\\\d\\[a-f\\]\\{12\\}\\$/,
        "mime": "application/octet-stream",
        "name": "test-asset",
      }
    `,
    );

    const { Asset } = await getAppDB(app.id);
    const asset = await Asset.findByPk(response.data.id);
    expect(asset).toMatchObject({
      filename: null,
      mime: 'application/octet-stream',
      name: 'test-asset',
      AppMemberId: null,
      sha256: createHash('sha256').update(data).digest('hex'),
    });
  });

  it('should save files to s3', async () => {
    authorizeStudio();
    const data = Buffer.from([0xc0, 0xff, 0xee, 0xba, 0xbe]);
    const response = await request.post<Asset>(
      `/api/apps/${app.id}/assets`,
      createFormData({ file: data, name: 'test-asset' }),
    );
    const { bucket, key } = getAppAssetLocation({ id: app.id }, response.data.id);
    expect(await getS3FileBuffer(bucket, key)).toStrictEqual(data);
  });

  it('should not allow using conflicting names', async () => {
    authorizeStudio();
    const { Asset } = await getAppDB(app.id);
    await Asset.create({
      data: Buffer.alloc(0),
      name: 'conflict',
    });
    const response = await request.post(
      `/api/apps/${app.id}/assets`,
      createFormData({ file: Buffer.alloc(0), name: 'conflict' }),
    );
    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 409 Conflict
      Content-Type: application/json; charset=utf-8

      {
        "error": "Conflict",
        "message": "An asset named conflict already exists",
        "statusCode": 409,
      }
    `);
  });

  it('should not allow using conflicting names even if the store refuses to delete the upload', async () => {
    const { Asset } = await getAppDB(app.id);
    await Asset.create({ data: Buffer.alloc(0), name: 'conflict' });
    refuseS3Deletions();

    authorizeStudio();
    const response = await request.post(
      `/api/apps/${app.id}/assets`,
      createFormData({ file: Buffer.alloc(0), name: 'conflict' }),
    );

    expect(response.status).toBe(409);
  });

  it('should not allow if user has insufficient permissions', async () => {
    authorizeStudio();
    await OrganizationMember.update(
      { role: 'Member' },
      { where: { OrganizationId: organization.id, UserId: user.id } },
    );
    const response = await request.post(
      `/api/apps/${app.id}/assets`,
      createFormData({ file: Buffer.alloc(0) }),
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

  it('should refuse an anonymous upload before receiving it', async () => {
    // The announced body is never sent, so only a response that does not wait for it arrives.
    const upload = httpRequest(new URL(`/api/apps/${app.id}/assets`, request.defaults.baseURL), {
      method: 'POST',
      headers: {
        'content-length': 2 ** 20,
        'content-type': 'multipart/form-data; boundary=boundary',
      },
    });
    upload.flushHeaders();
    const [response] = (await once(upload, 'response')) as [IncomingMessage];
    upload.destroy();

    expect(response.statusCode).toBe(401);
  });

  describe('temporary files', () => {
    let tempDirectory: string;

    beforeEach(() => {
      tempDirectory = mkdtempSync(join(tmpdir(), 'assets-'));
      vi.stubEnv('TMPDIR', tempDirectory);
    });

    afterEach(() => {
      vi.unstubAllEnvs();
      rmSync(tempDirectory, { recursive: true });
    });

    it('should remove the uploaded file after refusing it', async () => {
      authorizeStudio();
      await OrganizationMember.update(
        { role: 'Member' },
        { where: { OrganizationId: organization.id, UserId: user.id } },
      );

      const response = await request.post(
        `/api/apps/${app.id}/assets`,
        createFormData({ file: Buffer.from('test') }),
      );

      expect([response.status, readdirSync(tempDirectory)]).toStrictEqual([403, []]);
    });

    it('should remove the uploaded file if the upload is aborted', async () => {
      const { access_token: accessToken } = authorizeStudio();
      const upload = httpRequest(new URL(`/api/apps/${app.id}/assets`, request.defaults.baseURL), {
        method: 'POST',
        headers: {
          authorization: `Bearer ${accessToken}`,
          'content-type': 'multipart/form-data; boundary=boundary',
        },
      });
      upload.write(
        '--boundary\r\nContent-Disposition: form-data; name="file"; filename="test.txt"\r\n\r\ntest',
      );
      await vi.waitFor(() => expect(readdirSync(tempDirectory)).toHaveLength(1));

      const hangUp = once(upload, 'error');
      upload.destroy();
      await hangUp;

      await vi.waitFor(() => expect(readdirSync(tempDirectory)).toStrictEqual([]));
    });

    it('should remove the uploaded file if the form is incomplete', async () => {
      authorizeStudio();
      const response = await request.post(
        `/api/apps/${app.id}/assets`,
        '--boundary\r\nContent-Disposition: form-data; name="file"; filename="test.txt"\r\n\r\ntest',
        { headers: { 'content-type': 'multipart/form-data; boundary=boundary' } },
      );

      expect([response.status, readdirSync(tempDirectory)]).toStrictEqual([400, []]);
    });
  });

  it('should accept empty files', async () => {
    authorizeStudio();
    const response = await request.post(
      `/api/apps/${app.id}/assets`,
      createFormData({ file: Buffer.alloc(0) }),
    );
    expect(response).toMatchInlineSnapshot(
      { data: { id: expect.stringMatching(uuid4Pattern) } },
      `
      HTTP/1.1 201 Created
      Content-Type: application/json; charset=utf-8

      {
        "id": StringMatching /\\^\\[\\\\d\\[a-f\\]\\{8\\}-\\[\\\\da-f\\]\\{4\\}-4\\[\\\\da-f\\]\\{3\\}-\\[\\\\da-f\\]\\{4\\}-\\[\\\\d\\[a-f\\]\\{12\\}\\$/,
        "mime": "application/octet-stream",
      }
    `,
    );
  });

  it('should support filenames', async () => {
    authorizeStudio();
    const response = await request.post(
      `/api/apps/${app.id}/assets`,
      createFormData({ file: createFixtureStream('10x50.png') }),
    );
    expect(response).toMatchInlineSnapshot(
      { data: { id: expect.stringMatching(uuid4Pattern) } },
      `
      HTTP/1.1 201 Created
      Content-Type: application/json; charset=utf-8

      {
        "filename": "10x50.png",
        "id": StringMatching /\\^\\[\\\\d\\[a-f\\]\\{8\\}-\\[\\\\da-f\\]\\{4\\}-4\\[\\\\da-f\\]\\{3\\}-\\[\\\\da-f\\]\\{4\\}-\\[\\\\d\\[a-f\\]\\{12\\}\\$/,
        "mime": "image/png",
      }
    `,
    );
  });

  it('should sniff image uploads from content', async () => {
    authorizeStudio();
    const image = await readFixture('10x50.png');
    const form = new FormData();
    form.append('file', image, {
      contentType: 'application/octet-stream',
      filename: 'uploaded.bin',
    });

    const response = await request.post<Asset>(`/api/apps/${app.id}/assets`, form);

    expect(response.status).toBe(201);
    expect(response.data).toMatchObject({
      filename: 'uploaded.bin',
      mime: 'image/png',
    });

    const { Asset } = await getAppDB(app.id);
    const asset = await Asset.findByPk(response.data.id);

    expect(asset).toMatchObject({
      filename: 'uploaded.bin',
      mime: 'image/png',
    });
    const { bucket, key } = getAppAssetLocation({ id: app.id }, response.data.id);
    expect(await getS3FileBuffer(bucket, key)).toStrictEqual(image);
  });

  it.each([
    ['text', () => Buffer.from('not an image')],
    ['PDF', () => readFixture('sample.pdf')],
  ])('should reject %s uploaded as an image', async (description, getContent) => {
    authorizeStudio();
    const form = new FormData();
    form.append('file', await getContent(), {
      contentType: 'image/png',
      filename: 'broken.png',
    });

    const response = await request.post(`/api/apps/${app.id}/assets`, form);

    expect(response).toMatchObject({
      status: 400,
      data: {
        error: 'Bad Request',
        message: 'Image uploads must contain a valid image',
        statusCode: 400,
      },
    });
  });

  it('should return an internal server error for unexpected upload validation failures', async () => {
    authorizeStudio();
    vi.spyOn(nodeUtils, 'validateUploadedFile').mockRejectedValue(new Error('boom'));

    const response = await request.post(
      `/api/apps/${app.id}/assets`,
      createFormData({ file: Buffer.from('Test asset') }),
    );

    expect(response).toMatchObject({
      status: 500,
      data: 'Internal Server Error',
    });
  });

  it('should not create assets for apps that don’t exist', async () => {
    authorizeStudio();
    const response = await request.post(
      '/api/apps/0/assets',
      createFormData({ file: Buffer.alloc(0) }),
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

  it('should create seed assets in all apps', async () => {
    authorizeStudio();
    const response = await request.post<AssetType>(
      `/api/apps/${app.id}/assets`,
      createFormData({ file: Buffer.from('Test asset') }),
      { params: { seed: 'true' } },
    );
    const { Asset } = await getAppDB(app.id);
    const asset = (await Asset.findByPk(response.data.id))!;

    expect(asset.AppMemberId).toBeNull();
    expect(response).toMatchInlineSnapshot(
      { data: { id: expect.stringMatching(uuid4Pattern) } },
      `
      HTTP/1.1 201 Created
      Content-Type: application/json; charset=utf-8

      {
        "id": StringMatching /\\^\\[\\\\d\\[a-f\\]\\{8\\}-\\[\\\\da-f\\]\\{4\\}-4\\[\\\\da-f\\]\\{3\\}-\\[\\\\da-f\\]\\{4\\}-\\[\\\\d\\[a-f\\]\\{12\\}\\$/,
        "mime": "application/octet-stream",
      }
    `,
    );

    const seedAsset = (await Asset.findOne({
      where: {
        seed: true,
        ephemeral: false,
      },
    }))!;
    expect(seedAsset.dataValues).toStrictEqual(
      expect.objectContaining({
        id: expect.any(String),
        created: expect.any(Date),
        updated: expect.any(Date),
        AppMemberId: null,
        GroupId: null,
        ResourceId: null,
        clonable: false,
        deleted: null,
        ephemeral: false,
        filename: null,
        mime: 'application/octet-stream',
        name: null,
        seed: true,
        sha256: createHash('sha256').update('Test asset').digest('hex'),
      }),
    );
  });

  it('should create seed assets and ephemeral assets in demo apps', async () => {
    await app.update({ demoMode: true });
    authorizeStudio();
    const response = await request.post<AssetType>(
      `/api/apps/${app.id}/assets?seed=true`,
      createFormData({ file: Buffer.from('Test asset') }),
    );
    const { Asset } = await getAppDB(app.id);
    const asset = (await Asset.findByPk(response.data.id))!;

    expect(asset.AppMemberId).toBeNull();
    expect(response).toMatchInlineSnapshot(
      { data: { id: expect.stringMatching(uuid4Pattern) } },
      `
      HTTP/1.1 201 Created
      Content-Type: application/json; charset=utf-8

      {
        "id": StringMatching /\\^\\[\\\\d\\[a-f\\]\\{8\\}-\\[\\\\da-f\\]\\{4\\}-4\\[\\\\da-f\\]\\{3\\}-\\[\\\\da-f\\]\\{4\\}-\\[\\\\d\\[a-f\\]\\{12\\}\\$/,
        "mime": "application/octet-stream",
      }
    `,
    );

    const seedAsset = (await Asset.findOne({
      where: {
        seed: true,
        ephemeral: false,
      },
    }))!;
    expect(seedAsset.dataValues).toStrictEqual(
      expect.objectContaining({
        id: expect.any(String),
        created: expect.any(Date),
        updated: expect.any(Date),
        AppMemberId: null,
        GroupId: null,
        ResourceId: null,
        clonable: false,
        deleted: null,
        ephemeral: false,
        filename: null,
        mime: 'application/octet-stream',
        name: null,
        seed: true,
        sha256: createHash('sha256').update('Test asset').digest('hex'),
      }),
    );

    const ephemeralAsset = (await Asset.findOne({
      where: {
        seed: false,
        ephemeral: true,
      },
    }))!;
    expect(ephemeralAsset.dataValues).toStrictEqual(
      expect.objectContaining({
        id: expect.any(String),
        created: expect.any(Date),
        updated: expect.any(Date),
        AppMemberId: null,
        GroupId: null,
        ResourceId: null,
        clonable: false,
        deleted: null,
        ephemeral: true,
        filename: null,
        mime: 'application/octet-stream',
        name: null,
        seed: false,
        sha256: createHash('sha256').update('Test asset').digest('hex'),
      }),
    );
  });
});
