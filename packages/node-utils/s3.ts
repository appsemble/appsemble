import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { addAbortSignal, Readable } from 'node:stream';
import { buffer as streamToBuffer } from 'node:stream/consumers';

import {
  type BucketLocationConstraint,
  CreateBucketCommand,
  DeleteBucketCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  ListBucketsCommand,
  ListObjectsV2Command,
  PutBucketPolicyCommand,
  PutObjectCommand,
  S3Client,
  type S3ClientConfig,
  S3ServiceException,
} from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';

import { logger } from './logger.js';

let s3Client: S3Client;
let s3ClientConfig: S3ClientConfig;
let s3Bucket: string | undefined;
let s3Region: string;

export const blockAssetsBucketName = 'appsemble-block-assets';

const uploadsBucketName = 'appsemble-uploads';

// S3 limits the number of keys in a single DeleteObjects request.
const deleteBatchSize = 1000;

export interface S3Location {
  bucket: string;
  key: string;
}

export interface S3ObjectReference {
  etag: string;
  key: string;
  lastModified: Date;
  size: number;
}

export interface S3FileStats {
  etag: string;
  lastModified: Date;
  metadata: Record<string, string>;
  size: number;
}

export interface S3FileReference extends S3FileStats {
  key: string;
}

export interface InitS3ClientParams {
  endPoint: string;
  port?: number;
  useSSL?: boolean;
  accessKey: string;
  secretKey: string;
  region?: string;
  pathStyle?: boolean;

  /**
   * The single, pre-provisioned bucket that holds all objects.
   *
   * When set, app assets live under `apps/<appId>/` and block assets under `blocks/` in this
   * bucket, and buckets are never created or listed. When unset, every app gets its own
   * `app-<appId>` bucket and block assets live in the `appsemble-block-assets` bucket, both created
   * on demand.
   */
  bucket?: string;

  /**
   * The time in milliseconds a request may go without socket activity before it fails with a
   * `TimeoutError`, which the client retries.
   *
   * When unset, a stalled connection lasts until the operating system gives up on it.
   */
  socketTimeout?: number;
}

/**
 * S3 requires a checksum on DeleteObjects. The SDK sends CRC32, which object stores from before
 * the flexible checksums reject in favour of Content-MD5.
 *
 * @param client The client whose DeleteObjects requests get a Content-MD5 header.
 */
export function addDeleteObjectsContentMd5(client: S3Client): void {
  client.middlewareStack.add(
    (next, context) => (args) => {
      const request = args.request as { body?: string; headers: Record<string, string> };
      if (context.commandName === 'DeleteObjectsCommand' && request.body) {
        request.headers['content-md5'] = createHash('md5').update(request.body).digest('base64');
      }
      return next(args);
    },
    { step: 'finalizeRequest', name: 'deleteObjectsContentMd5' },
  );
}

export function initS3Client({
  accessKey,
  bucket,
  endPoint,
  pathStyle = true,
  port = 9000,
  region = 'us-east-1',
  secretKey,
  socketTimeout,
  useSSL = true,
}: InitS3ClientParams): void {
  try {
    s3ClientConfig = {
      endpoint: `${useSSL ? 'https' : 'http'}://${endPoint}:${port}`,
      region,
      forcePathStyle: pathStyle,
      credentials: { accessKeyId: accessKey, secretAccessKey: secretKey },
      // Only add checksums where S3 requires them, so requests stay compatible with
      // S3-compatible stores that do not implement flexible checksums.
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
      // Without a connection timeout, each attempt to reach an unreachable object store lasts
      // until the operating system gives up on it, which takes minutes.
      requestHandler: { connectionTimeout: 10_000, socketTimeout },
    };
    s3Client = new S3Client(s3ClientConfig);
    addDeleteObjectsContentMd5(s3Client);
    s3Bucket = bucket || undefined;
    s3Region = region;
  } catch (error) {
    logger.error(error);
    throw error;
  }
}

/**
 * @returns The configuration of the shared client, for libraries that create their own client.
 */
export function getS3ClientConfig(): S3ClientConfig {
  return s3ClientConfig;
}

/**
 * @returns The configured single bucket, or `undefined` in the bucket-per-app layout.
 */
export function getS3Bucket(): string | undefined {
  return s3Bucket;
}

/**
 * The app that owns an asset.
 */
export interface AssetOwner {
  id: number;

  /**
   * The pre-provisioned bucket that holds all assets of this app, overriding the layout.
   */
  s3Bucket?: string | null;
}

function getAppAssetsBucket(app: AssetOwner): string {
  return app.s3Bucket ?? s3Bucket ?? `app-${app.id}`;
}

export function getAppAssetLocation(app: AssetOwner, assetId: string): S3Location {
  return {
    bucket: getAppAssetsBucket(app),
    key: s3Bucket && !app.s3Bucket ? `apps/${app.id}/${assetId}` : assetId,
  };
}

/**
 * @param name The name of a bucket.
 * @returns Whether the server names this bucket itself: the single bucket, the block assets bucket,
 *   the uploads bucket or an app’s default bucket. No app may name it as its own bucket.
 */
export function isLayoutBucket(name: string): boolean {
  return (
    name === s3Bucket ||
    name === blockAssetsBucketName ||
    name === uploadsBucketName ||
    /^app-\d+$/.test(name)
  );
}

/**
 * @returns The bucket that stages resumable uploads until they are used.
 */
export function getUploadsBucket(): string {
  return s3Bucket ?? uploadsBucketName;
}

export function getBlockAssetLocation(storageKey: string): S3Location {
  return s3Bucket
    ? { bucket: s3Bucket, key: `blocks/${storageKey}` }
    : { bucket: blockAssetsBucketName, key: storageKey };
}

export function isS3ErrorCode(error: unknown, code: string): boolean {
  return error instanceof S3ServiceException && error.name === code;
}

export async function ensureBucket(name: string): Promise<void> {
  // An app's own bucket is provisioned by its owner and never created by the server.
  if (s3Bucket || !isLayoutBucket(name)) {
    return;
  }
  try {
    await s3Client.send(new HeadBucketCommand({ Bucket: name }));
    return;
  } catch (error) {
    if (!isS3ErrorCode(error, 'NotFound')) {
      logger.error(error);
      throw error;
    }
  }
  try {
    await s3Client.send(
      new CreateBucketCommand({
        Bucket: name,
        // S3 rejects a location constraint for its default region.
        ...(s3Region === 'us-east-1'
          ? {}
          : {
              CreateBucketConfiguration: {
                LocationConstraint: s3Region as BucketLocationConstraint,
              },
            }),
      }),
    );
  } catch (error) {
    if (isS3ErrorCode(error, 'BucketAlreadyOwnedByYou')) {
      logger.warn(error);
      logger.info('This was probably called in an asynchronous batch upload.');
      return;
    }
    logger.error(error);
    throw error;
  }
}

function splitMetadata(metadata: Record<string, string> = {}): {
  CacheControl?: string;
  ContentType?: string;
  Metadata: Record<string, string>;
} {
  const result: ReturnType<typeof splitMetadata> = { Metadata: {} };
  for (const [name, value] of Object.entries(metadata)) {
    switch (name.toLowerCase()) {
      case 'cache-control':
        result.CacheControl = value;
        break;
      case 'content-type':
        result.ContentType = value;
        break;
      default:
        result.Metadata[name] = value;
    }
  }
  return result;
}

async function putObject(
  bucket: string,
  key: string,
  content: Buffer | Readable | string,
  size?: number,
  metadata?: Record<string, string>,
): Promise<void> {
  const params = { Bucket: bucket, Key: key, Body: content, ...splitMetadata(metadata) };
  if (content instanceof Readable && size == null) {
    // S3 needs the object size up front, so a stream of unknown length goes through a multipart
    // upload.
    await new Upload({ client: s3Client, params }).done();
    return;
  }
  await s3Client.send(
    new PutObjectCommand({
      ...params,
      ContentLength: size ?? Buffer.byteLength(content as Buffer | string),
    }),
  );
}

export async function uploadS3File(
  bucket: string,
  key: string,
  content: Buffer | Readable | string,
  size?: number,
  metadata?: Record<string, string>,
): Promise<void> {
  try {
    await ensureBucket(bucket);
    await putObject(bucket, key, content, size, metadata);
  } catch (error) {
    if (
      isS3ErrorCode(error, 'NoSuchBucket') &&
      !s3Bucket &&
      isLayoutBucket(bucket) &&
      !(content instanceof Readable)
    ) {
      logger.warn(error);
      await ensureBucket(bucket);
      await putObject(bucket, key, content, size, metadata);
      return;
    }

    // A stream the upload did not read to its end stays open until it is destroyed.
    if (content instanceof Readable) {
      content.destroy();
    }
    logger.error(error);
    throw error;
  }
}

export async function uploadS3FileFromPath(
  bucket: string,
  key: string,
  path: string,
): Promise<void> {
  const { size } = await stat(path);
  await uploadS3File(bucket, key, createReadStream(path), size);
}

export async function getS3File(bucket: string, key: string): Promise<Readable> {
  const { Body } = await s3Client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  return Body as Readable;
}

/**
 * Read an object in bounded ranges so a dropped connection only costs the current range.
 *
 * A single connection to the object storage can be far slower than the storage itself, so the
 * ranges after the first one are read several at a time. They are still returned in order.
 *
 * @param bucket The bucket containing the object.
 * @param key The object key.
 * @param signal The signal that cancels the in-progress ranges.
 * @returns Complete, contiguous byte ranges of the same object version.
 */
export async function* getS3FileInRanges(
  bucket: string,
  key: string,
  signal?: AbortSignal,
): AsyncIterable<Buffer> {
  const rangeSize = 8 * 1024 * 1024;
  let size: number | undefined;
  let etag: string | undefined;

  async function getRange(start: number): Promise<Buffer> {
    const end = (size === undefined ? start + rangeSize : Math.min(start + rangeSize, size)) - 1;
    const range = `bytes=${start}-${end}`;
    for (let attempt = 1; ; attempt += 1) {
      const { Body, ContentLength, ContentRange, ETag, $metadata } = await s3Client.send(
        new GetObjectCommand({ Bucket: bucket, Key: key, Range: range, IfMatch: etag }),
        { abortSignal: signal },
      );
      const body = Body as Readable | undefined;
      const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(ContentRange ?? '');
      const total = Number(match?.[3]);
      const last = Math.min(end, total - 1);
      if (
        $metadata.httpStatusCode !== 206 ||
        !body ||
        !ETag ||
        (etag !== undefined && ETag !== etag) ||
        (size !== undefined && total !== size) ||
        !Number.isSafeInteger(total) ||
        total <= start ||
        Number(match?.[1]) !== start ||
        Number(match?.[2]) !== last ||
        ContentLength !== last - start + 1
      ) {
        body?.destroy();
        throw new Error(`Invalid S3 response for ${key} range ${range}`);
      }
      etag = ETag;
      size = total;
      let contents: Buffer;
      try {
        contents = await streamToBuffer(signal ? addAbortSignal(signal, body) : body);
      } catch (error) {
        const { code } = error as NodeJS.ErrnoException;
        if (
          signal?.aborted ||
          attempt === 3 ||
          !['ECONNRESET', 'ETIMEDOUT', 'ERR_STREAM_PREMATURE_CLOSE'].includes(code ?? '')
        ) {
          throw new Error(
            `Failed to read S3 object ${key} range ${range} (${code ?? 'stream error'})`,
            {
              cause: error,
            },
          );
        }
        continue;
      }
      if (contents.length !== ContentLength) {
        throw new Error(`Incomplete S3 response for ${key} range ${range}`);
      }
      return contents;
    }
  }

  // The first range reveals the size and the version of the object the other ranges are pinned to.
  let chunk: Buffer | undefined = await getRange(0);
  const pending: Promise<Buffer>[] = [];
  let offset = chunk.length;
  while (chunk) {
    while (pending.length < 8 && offset < size!) {
      const range = getRange(offset);
      // A range can fail while an earlier one is awaited. Awaiting it in turn still throws.
      range.catch(() => null);
      pending.push(range);
      offset += rangeSize;
    }
    yield chunk;
    chunk = await pending.shift();
  }
}

export async function getS3FileBuffer(bucket: string, key: string): Promise<Buffer> {
  const { Body } = await s3Client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  return streamToBuffer(Body as Readable);
}

export async function getS3FileStats(bucket: string, key: string): Promise<S3FileStats> {
  try {
    const { CacheControl, ContentLength, ContentType, ETag, LastModified, Metadata } =
      await s3Client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    return {
      etag: ETag!,
      lastModified: LastModified!,
      metadata: {
        ...(CacheControl && { 'cache-control': CacheControl }),
        ...(ContentType && { 'content-type': ContentType }),
        ...Metadata,
      },
      size: ContentLength!,
    };
  } catch (error) {
    logger.error(error);
    throw error;
  }
}

export async function listS3Objects(bucket: string, prefix?: string): Promise<S3ObjectReference[]> {
  const objects: S3ObjectReference[] = [];
  let continuationToken: string | undefined;
  do {
    const { Contents, NextContinuationToken } = await s3Client.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: prefix,
        ContinuationToken: continuationToken,
      }),
    );
    for (const { ETag, Key, LastModified, Size } of Contents ?? []) {
      if (Key) {
        objects.push({
          etag: ETag!,
          key: Key,
          lastModified: LastModified!,
          size: Size!,
        });
      }
    }
    continuationToken = NextContinuationToken;
  } while (continuationToken);
  return objects;
}

async function listS3Keys(bucket: string, prefix?: string): Promise<string[]> {
  return (await listS3Objects(bucket, prefix)).map(({ key }) => key);
}

export async function listS3Files(bucket: string, prefix?: string): Promise<S3FileReference[]> {
  const keys = await listS3Keys(bucket, prefix);

  return Promise.all(keys.map(async (key) => ({ key, ...(await getS3FileStats(bucket, key)) })));
}

export async function setS3BucketPolicy(bucket: string, policy: string): Promise<void> {
  try {
    await ensureBucket(bucket);
    await s3Client.send(new PutBucketPolicyCommand({ Bucket: bucket, Policy: policy }));
  } catch (error) {
    logger.error(error);
    throw error;
  }
}

async function deleteObjects(bucket: string, keys: string[]): Promise<void> {
  const failures: string[] = [];
  for (let index = 0; index < keys.length; index += deleteBatchSize) {
    const { Errors } = await s3Client.send(
      new DeleteObjectsCommand({
        Bucket: bucket,
        Delete: {
          Objects: keys.slice(index, index + deleteBatchSize).map((Key) => ({ Key })),
          Quiet: true,
        },
      }),
    );
    // S3 reports objects it failed to delete in a successful response.
    failures.push(...(Errors ?? []).map(({ Code, Key }) => `${Key} (${Code})`));
  }
  if (failures.length) {
    throw new Error(
      `Failed to delete ${failures.length} objects from S3 bucket "${bucket}": ${failures.join(', ')}`,
    );
  }
}

export async function deleteS3Files(bucket: string, keys: string[]): Promise<void> {
  try {
    await deleteObjects(bucket, keys);
  } catch (error) {
    if (isS3ErrorCode(error, 'NoSuchBucket')) {
      logger.warn(`S3 bucket "${bucket}" does not exist; skipping deletion`);
      return;
    }
    logger.error(error);
    throw error;
  }
}

/**
 * @param bucket The bucket to list.
 * @param prefix The key prefix to list.
 * @param before The date to compare the last modification of objects to.
 * @returns The keys of the objects under the prefix that were last modified before the date.
 */
export async function listS3KeysModifiedBefore(
  bucket: string,
  prefix: string,
  before: Date,
): Promise<string[]> {
  try {
    const objects = await listS3Objects(bucket, prefix);
    return objects.filter(({ lastModified }) => lastModified < before).map(({ key }) => key);
  } catch (error) {
    if (isS3ErrorCode(error, 'NoSuchBucket')) {
      return [];
    }
    logger.error(error);
    throw error;
  }
}

export async function deleteS3File(bucket: string, key: string): Promise<void> {
  await deleteS3Files(bucket, [key]);
}

export async function deleteAppAssetObjects(app: AssetOwner, assetIds: string[]): Promise<void> {
  await deleteS3Files(
    getAppAssetsBucket(app),
    assetIds.map((assetId) => getAppAssetLocation(app, assetId).key),
  );
}

/**
 * Remove every object this client can reach.
 *
 * In the single-bucket layout this empties the configured bucket. In the bucket-per-app layout
 * this empties and removes every bucket.
 */
export async function clearAllS3Buckets(): Promise<void> {
  try {
    if (s3Bucket) {
      await deleteObjects(s3Bucket, await listS3Keys(s3Bucket));
      return;
    }
    const { Buckets } = await s3Client.send(new ListBucketsCommand({}));
    for (const { Name: bucket } of Buckets ?? []) {
      try {
        await deleteObjects(bucket!, await listS3Keys(bucket!));
        try {
          await s3Client.send(new DeleteBucketCommand({ Bucket: bucket }));
        } catch (error) {
          if (!isS3ErrorCode(error, 'BucketNotEmpty')) {
            throw error;
          }
          // Objects uploaded while the bucket was being emptied.
          await deleteObjects(bucket!, await listS3Keys(bucket!));
          await s3Client.send(new DeleteBucketCommand({ Bucket: bucket }));
        }
      } catch (error) {
        if (!isS3ErrorCode(error, 'NoSuchBucket')) {
          throw error;
        }
      }
    }
  } catch (error) {
    logger.error(error);
    throw error;
  }
}
