import { randomBytes, randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';

import {
  addDeleteObjectsContentMd5,
  assertKoaCondition,
  deleteS3Files,
  ensureBucket,
  getS3ClientConfig,
  getUploadsBucket,
  listS3KeysModifiedBefore,
  logger,
  TempFile,
} from '@appsemble/node-utils';
import { type MetadataValue, type Options, S3Store } from '@tus/s3-store';
import { ERRORS, type KvStore, type Locker, MemoryLocker, Server, type Upload } from '@tus/server';
import { type Context } from 'koa';
import { Mutex } from 'redis-semaphore';

import { argv } from './argv.js';
import { getValkeyClient } from './valkey.js';

// The store uses upload IDs as S3 keys, so the ID carries the prefix of the staging area.
const keyPrefix = 'uploads/';

const uploadIdPattern = /^[\da-f]{32}$/;

// The writes that stream their files to S3. Others hold files in memory, so their files stay
// within the request body limit of the proxy in front.
const uploadOperations = new Set([
  'createAppAsset',
  'createAppResource',
  'updateAppResource',
  'updateAppResources',
  'patchAppResource',
]);

const uploadExpiration = 24 * 60 * 60 * 1000;

class UploadStore extends S3Store {
  constructor(options: Options) {
    super(options);
    addDeleteObjectsContentMd5(this.client);
  }
}

// Every request reads the metadata of an upload from S3, so no replica acts on metadata another
// replica changed, and abandoned uploads leave nothing behind outside S3.
const noCache: KvStore<MetadataValue> = {
  // eslint-disable-next-line unicorn/no-useless-undefined
  get: () => Promise.resolve(undefined),
  set: () => Promise.resolve(),
  delete: () => Promise.resolve(),
};

let store: UploadStore | undefined;

function getStore(): UploadStore {
  store ??= new UploadStore({
    cache: noCache,
    expirationPeriodInMilliseconds: uploadExpiration,
    partSize: argv.uploadChunkSize,
    s3ClientConfig: { ...getS3ClientConfig(), bucket: getUploadsBucket() },
    useTags: false,
  });
  return store;
}

const memoryLocker = new MemoryLocker();

// Chunks of one upload may reach different replicas.
const valkeyLocker: Locker = {
  newLock(id) {
    let mutex: Mutex;
    return {
      async lock(signal, requestRelease) {
        mutex = new Mutex(getValkeyClient()!, `upload:${id}`, {
          acquireTimeout: 30_000,
          lockTimeout: 30_000,
          retryInterval: 100,
          onLockLost: requestRelease,
        });
        await mutex.acquire(signal);
      },
      unlock: () => mutex.release(),
    };
  },
};

function getCreator({ client, user }: Context): string | null {
  if (!user) {
    return null;
  }
  return `${client && 'app' in client ? 'member' : 'user'}:${user.id}`;
}

async function getOwnUpload(ctx: Context, uploadId: string): Promise<Upload> {
  let upload: Upload | undefined;
  try {
    upload = await getStore().getUpload(`${keyPrefix}${uploadId}`);
  } catch (error) {
    if (error !== ERRORS.FILE_NOT_FOUND) {
      throw error;
    }
  }
  assertKoaCondition(
    upload?.metadata?.appId === String(ctx.pathParams.appId) &&
      (upload.metadata.creator ?? null) === getCreator(ctx),
    ctx,
    404,
    'Upload not found',
  );
  return upload;
}

/**
 * Hand a request of the tus protocol over to the tus server.
 *
 * Only the creator of an upload can read, append to or cancel it.
 *
 * @param ctx The Koa context of the request.
 */
export async function handleUploadRequest(ctx: Context): Promise<void> {
  const { appId, uploadId } = ctx.pathParams;
  await (uploadId ? getOwnUpload(ctx, uploadId) : ensureBucket(getUploadsBucket()));

  const server = new Server({
    datastore: getStore(),
    locker: getValkeyClient() ? valkeyLocker : memoryLocker,
    maxSize: argv.uploadMaxSize,
    path: `/api/apps/${appId}/uploads`,
    // The CORS middleware of the server already answers for the origin of the request.
    allowedOrigins: () => false,
    namingFunction: () => `${keyPrefix}${randomBytes(16).toString('hex')}`,
    // A relative URL survives a proxy that rewrites the host or the scheme.
    generateUrl: (req, { id, path }) => `${path}/${id.slice(keyPrefix.length)}`,
    getFileIdFromRequest: () => `${keyPrefix}${uploadId}`,
    onUploadCreate: (req, upload) =>
      Promise.resolve({
        metadata: { ...upload.metadata, appId: String(appId), creator: getCreator(ctx) },
      }),
    // The tus server answers errors itself and throws its protocol errors as plain objects, so
    // only an `Error` is a failure to report like those of other requests.
    onResponseError(req, error): undefined {
      if (error instanceof Error) {
        ctx.app.emit('error', error, ctx);
      }
    },
  });
  ctx.respond = false;
  await server.handle(ctx.req, ctx.res);
}

async function useUpload(ctx: Context, uploadId: string): Promise<TempFile> {
  const upload = await getOwnUpload(ctx, uploadId);
  assertKoaCondition(upload.offset === upload.size, ctx, 400, 'Upload is not finished');

  const id = `${keyPrefix}${uploadId}`;
  const path = join(tmpdir(), `${Date.now()}-${randomUUID()}`);
  // The copy goes with the request, also when the request fails before its files are stored.
  ctx.res.once('close', () => {
    rm(path, { force: true }).catch(logger.error);
  });
  await pipeline(await getStore().read(id), createWriteStream(path));
  // A refused request can be sent again with the same upload.
  ctx.res.once('finish', () => {
    if (ctx.status < 400) {
      deleteS3Files(getUploadsBucket(), [id, `${id}.info`, `${id}.part`]).catch(logger.error);
    }
  });

  const { filename, filetype } = upload.metadata!;
  return new TempFile({
    filename: filename ?? undefined,
    mime: filetype ?? 'application/octet-stream',
    path,
  });
}

/**
 * Move a finished upload, which a request refers to in place of a file, to a temporary file.
 *
 * Only the creator of the upload can use it, for the app it was created for. The upload is removed
 * once a request that uses it succeeds.
 *
 * @param ctx The Koa context of the request that refers to the upload.
 * @param value The text sent in place of a file.
 * @returns The temporary file holding the content of the upload, or `undefined` if the request
 *   takes no upload or the text is not an upload ID.
 */
export function resolveUpload(ctx: Context, value: string): Promise<TempFile> | undefined {
  return uploadOperations.has(ctx.openApi!.operationObject!.operationId!) &&
    uploadIdPattern.test(value)
    ? useUpload(ctx, value)
    : undefined;
}

/**
 * Remove what uploads left in S3 more than a day ago, finished or not.
 */
export async function deleteExpiredUploads(): Promise<void> {
  const bucket = getUploadsBucket();
  const expired = await listS3KeysModifiedBefore(
    bucket,
    keyPrefix,
    new Date(Date.now() - uploadExpiration),
  );
  // The store writes the metadata of an upload when it creates the upload. Removing the upload
  // aborts its multipart upload, if it is unfinished.
  for (const key of expired) {
    if (key.endsWith('.info')) {
      try {
        await getStore().remove(key.slice(0, -'.info'.length));
      } catch (error) {
        if (error !== ERRORS.FILE_NOT_FOUND) {
          throw error;
        }
      }
    }
  }
  await deleteS3Files(bucket, expired);
}
