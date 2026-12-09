import { createHash, randomBytes } from 'node:crypto';
import { readdir, readFile, stat } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  getAppAssetLocation,
  getS3ClientConfig,
  getS3FileBuffer,
  getUploadsBucket,
  readFixture,
} from '@appsemble/node-utils';
import { PredefinedOrganizationRole } from '@appsemble/types';
import {
  ListMultipartUploadsCommand,
  ListObjectsV2Command,
  S3,
  S3Client,
} from '@aws-sdk/client-s3';
import { type AxiosResponse } from 'axios';
import { request, setTestApp } from 'axios-test-instance';
import FormData from 'form-data';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { setArgv } from './argv.js';
import { createServer } from './createServer.js';
import {
  authorizeAppMember,
  authorizeStudio,
  createTestUser,
  unauthorize,
} from './test/authorization.js';
import { cleanupResourcesAndAssets } from '../commands/cleanupResourcesAndAssets.js';
import {
  App,
  type AppMember,
  getAppDB,
  Organization,
  OrganizationMember,
  type User,
} from '../models/index.js';

const tus = { 'tus-resumable': '1.0.0' };

let user: User;
let app: App;
let errors: unknown[];

// The start of an MP4 file, so uploads are validated as the video they claim to be.
const mp4Header = Buffer.from([
  0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x02, 0x00,
  0x69, 0x73, 0x6f, 0x6d, 0x6d, 0x70, 0x34, 0x31,
]);

function createVideo(size: number): Buffer {
  return Buffer.concat([mp4Header, randomBytes(size - mp4Header.length)]);
}

function sha256(data: Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

function encodeMetadata(metadata: Record<string, string>): string {
  return Object.entries(metadata)
    .map(([key, value]) => `${key} ${Buffer.from(value).toString('base64')}`)
    .join(',');
}

function createUpload(
  size: number,
  metadata: Record<string, string> = {},
  query = '',
): Promise<AxiosResponse> {
  return request.post(`/api/apps/${app.id}/uploads${query}`, undefined, {
    headers: {
      ...tus,
      'upload-length': String(size),
      ...(Object.keys(metadata).length && { 'upload-metadata': encodeMetadata(metadata) }),
    },
  });
}

function appendChunk(location: string, offset: number, chunk: Buffer): Promise<AxiosResponse> {
  return request.patch(location, chunk, {
    headers: {
      ...tus,
      'content-type': 'application/offset+octet-stream',
      'upload-offset': String(offset),
    },
  });
}

/**
 * Upload a file in chunks the way a tus client does.
 *
 * @param data The content of the file.
 * @param metadata The upload metadata.
 * @param query The query string of the creation request.
 * @returns The URL of the finished upload.
 */
async function uploadInChunks(
  data: Buffer,
  metadata: Record<string, string> = {},
  query = '',
): Promise<string> {
  const { headers, status } = await createUpload(data.length, metadata, query);
  expect(status).toBe(201);
  const chunkSize = 100 * 1024;
  for (let offset = 0; offset < data.length; offset += chunkSize) {
    const response = await appendChunk(
      headers.location,
      offset,
      data.subarray(offset, offset + chunkSize),
    );
    expect(response.status).toBe(204);
  }
  return headers.location;
}

async function createAppMember(role: string): Promise<AppMember> {
  const { AppMember } = await getAppDB(app.id);
  return AppMember.create({ email: 'member@example.com', role, timezone: 'Europe/Amsterdam' });
}

function getUploadId(location: string): string {
  return location.split('/').at(-1)!;
}

async function getStagedObjects(
  location: string,
): Promise<{ multipartUploads: number; objects: number }> {
  const client = new S3Client(getS3ClientConfig());
  const bucket = getUploadsBucket();
  // Some object stores list multipart uploads only for a complete key.
  const key = `uploads/${getUploadId(location)}`;
  const { Uploads = [] } = await client.send(
    new ListMultipartUploadsCommand({ Bucket: bucket, Prefix: key }),
  );
  const { Contents = [] } = await client.send(
    new ListObjectsV2Command({ Bucket: bucket, Prefix: key }),
  );
  return { multipartUploads: Uploads.length, objects: Contents.length };
}

describe('uploads', () => {
  beforeAll(async () => {
    setArgv({ host: 'http://localhost', secret: 'test' });
    const server = await createServer();
    await setTestApp(server);
    server.on('error', (error) => errors.push(error));
  });

  beforeEach(async () => {
    errors = [];
    setArgv({ host: 'http://localhost', secret: 'test' });
    user = await createTestUser();
    const organization = await Organization.create({ id: 'testorganization' });
    await OrganizationMember.create({
      OrganizationId: organization.id,
      UserId: user.id,
      role: PredefinedOrganizationRole.Maintainer,
    });
    app = await App.create({
      definition: {
        name: 'Test App',
        defaultPage: 'Test Page',
        resources: {
          video: {
            schema: {
              type: 'object',
              additionalProperties: false,
              properties: {
                poster: { type: 'string', format: 'binary' },
                video: { type: 'string', format: 'binary' },
              },
            },
          },
        },
        security: {
          guest: { permissions: [] },
          default: { role: 'Viewer', policy: 'everyone' },
          roles: {
            Viewer: { permissions: ['$resource:video:query'] },
            Uploader: { permissions: ['$resource:video:create'] },
            Author: { permissions: ['$resource:video:own:update'] },
          },
        },
      },
      path: 'test-app',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
    });
    authorizeStudio(user);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('should create the same asset from chunks as from a single request', async () => {
    const data = createVideo(300 * 1024);
    const location = await uploadInChunks(data, {
      filename: 'video.mp4',
      filetype: 'video/mp4',
    });

    const chunked = new FormData();
    chunked.append('file', getUploadId(location));
    chunked.append('name', 'chunked');
    chunked.append('clonable', 'true');
    const chunkedResponse = await request.post(`/api/apps/${app.id}/assets`, chunked, {
      params: { seed: true },
    });

    const single = new FormData();
    single.append('file', data, { filename: 'video.mp4', contentType: 'video/mp4' });
    single.append('name', 'single');
    single.append('clonable', 'true');
    const singleResponse = await request.post(`/api/apps/${app.id}/assets`, single, {
      params: { seed: true },
    });

    expect(chunkedResponse.status).toBe(201);
    expect(chunkedResponse.data).toStrictEqual({
      ...singleResponse.data,
      id: chunkedResponse.data.id,
      name: 'chunked',
    });
    const { Asset } = await getAppDB(app.id);
    const attributes = ['filename', 'mime', 'sha256', 'clonable', 'seed', 'ephemeral'];
    const chunkedAsset = await Asset.findByPk(chunkedResponse.data.id, { attributes, raw: true });
    const singleAsset = await Asset.findByPk(singleResponse.data.id, { attributes, raw: true });
    expect(chunkedAsset).toStrictEqual(singleAsset);
    expect(chunkedAsset!.sha256).toBe(sha256(data));
    const { bucket, key } = getAppAssetLocation(app, chunkedResponse.data.id);
    expect(await getS3FileBuffer(bucket, key)).toStrictEqual(data);
  });

  it('should remove an upload once a request uses it', async () => {
    const location = await uploadInChunks(createVideo(1024), { filetype: 'video/mp4' });
    const form = new FormData();
    form.append('file', getUploadId(location));
    await request.post(`/api/apps/${app.id}/assets`, form);

    await vi.waitFor(async () => {
      expect(await getStagedObjects(location)).toStrictEqual({ multipartUploads: 0, objects: 0 });
    });
    const head = await request.head(location, { headers: tus });
    const reuse = new FormData();
    reuse.append('file', getUploadId(location));
    const reused = await request.post(`/api/apps/${app.id}/assets`, reuse);
    expect(head.status).toBe(404);
    expect(reused.status).toBe(404);
  });

  it('should keep an upload for another try when a request that uses it fails', async () => {
    const location = await uploadInChunks(createVideo(1024), { filetype: 'video/mp4' });
    const existing = new FormData();
    existing.append('file', Buffer.from('taken'));
    existing.append('name', 'taken');
    await request.post(`/api/apps/${app.id}/assets`, existing);

    const conflict = new FormData();
    conflict.append('file', getUploadId(location));
    conflict.append('name', 'taken');
    const refused = await request.post(`/api/apps/${app.id}/assets`, conflict);
    const retry = new FormData();
    retry.append('file', getUploadId(location));
    retry.append('name', 'free');
    const accepted = await request.post(`/api/apps/${app.id}/assets`, retry);

    expect(refused.status).toBe(409);
    expect(accepted.status).toBe(201);
  });

  it('should leave no copy of an upload on disk when a request that uses it fails', async () => {
    const data = createVideo(1024);
    const location = await uploadInChunks(data, { filetype: 'video/mp4' });
    const before = new Set(await readdir(tmpdir()));

    const form = new FormData();
    form.append('resource', JSON.stringify({}));
    form.append('assets', getUploadId(location));
    const response = await request.post(`/api/apps/${app.id}/resources/unknown`, form);

    expect(response.status).toBe(404);
    await vi.waitFor(async () => {
      const copies: string[] = [];
      for (const name of await readdir(tmpdir())) {
        const path = join(tmpdir(), name);
        if (
          !before.has(name) &&
          (await stat(path).catch(() => null))?.size === data.length &&
          (await readFile(path)).equals(data)
        ) {
          copies.push(name);
        }
      }
      expect(copies).toStrictEqual([]);
    });
  });

  it('should take an upload only in place of the file of an asset or a resource', async () => {
    authorizeAppMember(app, await createAppMember('Uploader'));
    const location = await uploadInChunks(await readFixture('tux.png'), {
      filetype: 'image/png',
      operation: 'create',
      resource: 'video',
    });

    const member = new FormData();
    member.append('picture', getUploadId(location));
    await request.patch(`/api/apps/${app.id}/members/current`, member);
    const form = new FormData();
    form.append('resource', JSON.stringify({ poster: '0' }));
    form.append('assets', getUploadId(location));
    const response = await request.post(`/api/apps/${app.id}/resources/video`, form);

    expect(response.status).toBe(201);
  });

  it('should refuse an upload that is not finished', async () => {
    const data = createVideo(200 * 1024);
    const { headers } = await createUpload(data.length);
    await appendChunk(headers.location, 0, data.subarray(0, 100 * 1024));

    const form = new FormData();
    form.append('file', getUploadId(headers.location));
    const response = await request.post(`/api/apps/${app.id}/assets`, form);

    expect(response.status).toBe(400);
  });

  it('should resume an interrupted chunk from the offset the server received', async () => {
    const data = createVideo(300 * 1024);
    const { headers } = await createUpload(data.length);
    const received = 100 * 1024;
    const { hostname, port } = new URL(request.defaults.baseURL!);
    await new Promise<void>((resolve) => {
      const req = httpRequest({
        hostname,
        port,
        path: headers.location,
        method: 'PATCH',
        headers: {
          ...tus,
          authorization: request.defaults.headers.common.authorization as string,
          'content-length': data.length,
          'content-type': 'application/offset+octet-stream',
          'upload-offset': '0',
        },
      });
      req.on('error', () => resolve());
      req.write(data.subarray(0, received), () => {
        setTimeout(() => req.destroy(), 200);
      });
    });

    let offset = 0;
    await vi.waitFor(
      async () => {
        const head = await request.head(headers.location, { headers: tus });
        offset = Number(head.headers['upload-offset']);
        expect(offset).toBe(received);
      },
      { timeout: 10_000 },
    );
    const response = await appendChunk(headers.location, offset, data.subarray(offset));
    const form = new FormData();
    form.append('file', getUploadId(headers.location));
    const asset = await request.post(`/api/apps/${app.id}/assets`, form);

    expect(response.status).toBe(204);
    const { bucket, key } = getAppAssetLocation(app, asset.data.id);
    expect(await getS3FileBuffer(bucket, key)).toStrictEqual(data);
  });

  it('should let only one of two chunks for the same offset through', async () => {
    const data = createVideo(200 * 1024);
    const { headers } = await createUpload(data.length);

    const responses = await Promise.all([
      appendChunk(headers.location, 0, data),
      appendChunk(headers.location, 0, data),
    ]);

    expect(responses.map(({ status }) => status).sort()).toStrictEqual([204, 409]);
  });

  it('should not let anyone but its creator read, append to, cancel or use an upload', async () => {
    const data = createVideo(200 * 1024);
    const { headers } = await createUpload(data.length);
    await appendChunk(headers.location, 0, data.subarray(0, 100 * 1024));
    const other = await createTestUser('other@example.com');
    await OrganizationMember.create({
      OrganizationId: app.OrganizationId,
      UserId: other.id,
      role: PredefinedOrganizationRole.Owner,
    });
    authorizeStudio(other);

    const form = new FormData();
    form.append('file', getUploadId(headers.location));
    const responses = [
      await request.head(headers.location, { headers: tus }),
      await appendChunk(headers.location, 100 * 1024, data.subarray(100 * 1024)),
      await request.delete(headers.location, { headers: tus }),
      await request.post(`/api/apps/${app.id}/assets`, form),
    ];

    expect(responses.map(({ status }) => status)).toStrictEqual([404, 404, 404, 404]);
    authorizeStudio(user);
    const head = await request.head(headers.location, { headers: tus });
    expect(head.headers['upload-offset']).toBe(String(100 * 1024));
  });

  it('should not use an upload created for another app', async () => {
    const location = await uploadInChunks(createVideo(1024));
    const otherApp = await App.create({
      definition: app.definition,
      path: 'other-app',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: app.OrganizationId,
    });

    const form = new FormData();
    form.append('file', getUploadId(location));
    const response = await request.post(`/api/apps/${otherApp.id}/assets`, form);

    expect(response.status).toBe(404);
  });

  it('should let its creator cancel an upload', async () => {
    const data = createVideo(200 * 1024);
    const { headers } = await createUpload(data.length);
    await appendChunk(headers.location, 0, data.subarray(0, 100 * 1024));

    const response = await request.delete(headers.location, { headers: tus });

    expect(response.status).toBe(204);
    expect((await request.head(headers.location, { headers: tus })).status).toBe(404);
    expect(await getStagedObjects(headers.location)).toStrictEqual({
      multipartUploads: 0,
      objects: 0,
    });
  });

  it('should require the permission to create app assets', async () => {
    const outsider = await createTestUser('outsider@example.com');
    authorizeStudio(outsider);

    const response = await createUpload(1024);

    expect(response.status).toBe(403);
  });

  it('should let an app member upload files for a resource they may create', async () => {
    authorizeAppMember(app, await createAppMember('Uploader'));
    const poster = Buffer.from('poster');
    const video = createVideo(300 * 1024);
    const location = await uploadInChunks(video, {
      filename: 'video.mp4',
      filetype: 'video/mp4',
      operation: 'create',
      resource: 'video',
    });

    const form = new FormData();
    form.append('resource', JSON.stringify({ video: '0', poster: '1' }));
    form.append('assets', getUploadId(location));
    form.append('assets', poster, { filename: 'poster.txt', contentType: 'text/plain' });
    const response = await request.post(`/api/apps/${app.id}/resources/video`, form);

    expect(response.status).toBe(201);
    const posterLocation = getAppAssetLocation(app, response.data.poster);
    const videoLocation = getAppAssetLocation(app, response.data.video);
    expect(await getS3FileBuffer(posterLocation.bucket, posterLocation.key)).toStrictEqual(poster);
    expect(await getS3FileBuffer(videoLocation.bucket, videoLocation.key)).toStrictEqual(video);
    const { Asset } = await getAppDB(app.id);
    expect(
      await Asset.findByPk(response.data.video, {
        attributes: ['filename', 'mime', 'ResourceId', 'sha256'],
        raw: true,
      }),
    ).toStrictEqual({
      filename: 'video.mp4',
      mime: 'video/mp4',
      ResourceId: response.data.id,
      sha256: sha256(video),
    });
  });

  it('should let an app member update a resource of their own with an upload', async () => {
    const member = await createAppMember('Author');
    authorizeAppMember(app, member);
    const { Resource } = await getAppDB(app.id);
    const resource = await Resource.create({ type: 'video', data: {}, AuthorId: member.id });
    const video = createVideo(1024);
    const location = await uploadInChunks(video, {
      filetype: 'video/mp4',
      operation: 'update',
      resource: 'video',
    });

    const form = new FormData();
    form.append('resource', JSON.stringify({ video: '0' }));
    form.append('assets', getUploadId(location));
    const response = await request.put(`/api/apps/${app.id}/resources/video/${resource.id}`, form);

    expect(response.status).toBe(200);
    const { bucket, key } = getAppAssetLocation(app, response.data.video);
    expect(await getS3FileBuffer(bucket, key)).toStrictEqual(video);
  });

  it('should refuse an upload for a resource the app member may not create', async () => {
    authorizeAppMember(app, await createAppMember('Viewer'));

    const response = await createUpload(1024, { operation: 'create', resource: 'video' });

    expect(response.status).toBe(403);
  });

  it('should refuse an upload for a write other than create, update or patch', async () => {
    authorizeAppMember(app, await createAppMember('Uploader'));

    const response = await createUpload(1024, { operation: 'delete', resource: 'video' });

    expect(response.status).toBe(400);
  });

  it('should let guests upload for a resource guests may create', async () => {
    await app.update({
      definition: {
        ...app.definition,
        security: {
          ...app.definition.security!,
          guest: { permissions: ['$resource:video:create'] },
        },
      },
    });
    unauthorize();
    const video = createVideo(1024);
    const location = await uploadInChunks(video, {
      filetype: 'video/mp4',
      operation: 'create',
      resource: 'video',
    });

    const form = new FormData();
    form.append('resource', JSON.stringify({ video: '0' }));
    form.append('assets', getUploadId(location));
    const response = await request.post(`/api/apps/${app.id}/resources/video`, form);

    expect(response.status).toBe(201);
  });

  it('should refuse metadata that does not follow the protocol', async () => {
    const response = await request.post(`/api/apps/${app.id}/uploads`, undefined, {
      headers: { ...tus, 'upload-length': '1024', 'upload-metadata': 'filename not-base64!' },
    });

    expect(response.status).toBe(400);
  });

  it('should refuse uploads above the maximum size', async () => {
    setArgv({ host: 'http://localhost', secret: 'test', uploadMaxSize: 1024 });

    const response = await createUpload(1025);

    expect(response.status).toBe(413);
  });

  it('should report a failure of the object store and answer 500', async () => {
    const error = new Error('Access Denied');
    vi.spyOn(S3.prototype, 'createMultipartUpload').mockRejectedValue(error);

    const response = await createUpload(1024);

    expect(response.status).toBe(500);
    expect(errors).toStrictEqual([error]);
  });

  it('should not report a request the protocol refuses', async () => {
    const { headers } = await createUpload(1024);

    const response = await appendChunk(headers.location, 1, Buffer.alloc(1));

    expect(response.status).toBe(409);
    expect(errors).toStrictEqual([]);
  });

  it('should let apps on other origins read the headers of the protocol', async () => {
    const response = await request.post(`/api/apps/${app.id}/uploads`, undefined, {
      headers: { ...tus, origin: 'https://app.example.com', 'upload-length': '1024' },
    });

    expect(response.headers['access-control-allow-origin']).toBe('https://app.example.com');
    expect(response.headers['access-control-expose-headers'].split(', ')).toStrictEqual(
      expect.arrayContaining(['Location', 'Upload-Offset', 'Tus-Resumable']),
    );
  });

  it('should remove unfinished and unused uploads a day old in the daily cleanup', async () => {
    const data = createVideo(200 * 1024);
    const { headers } = await createUpload(data.length);
    await appendChunk(headers.location, 0, data.subarray(0, 100 * 1024));
    const unused = await uploadInChunks(createVideo(1024));
    const staged = [await getStagedObjects(headers.location), await getStagedObjects(unused)];

    vi.useFakeTimers({ now: Date.now() + 23 * 60 * 60 * 1000, toFake: ['Date'] });
    await cleanupResourcesAndAssets();
    const dayLater = [await getStagedObjects(headers.location), await getStagedObjects(unused)];
    vi.setSystemTime(Date.now() + 2 * 60 * 60 * 1000);
    await cleanupResourcesAndAssets();

    expect(staged[0].multipartUploads).toBe(1);
    expect(staged[1].objects).toBeGreaterThan(0);
    expect(dayLater).toStrictEqual(staged);
    expect([
      await getStagedObjects(headers.location),
      await getStagedObjects(unused),
    ]).toStrictEqual([
      { multipartUploads: 0, objects: 0 },
      { multipartUploads: 0, objects: 0 },
    ]);
  });
});
