import { createHash } from 'node:crypto';

import {
  assertKoaCondition,
  type AssetOwner,
  assetValidators,
  getAppAssetLocation,
  getS3File,
  getS3FileBuffer,
  getS3FileStats,
  isS3ErrorCode,
  setAssetHeaders,
  throwKoaError,
  uploadS3File,
} from '@appsemble/node-utils';
import { type Context } from 'koa';
import { extension } from 'mime-types';
import { ForeignKeyConstraintError, Op, UniqueConstraintError } from 'sequelize';
import sharp from 'sharp';

import { App, getAppDB } from '../../../../models/index.js';
import { isPublicAppAsset } from '../../../../utils/assets.js';

// Longest edge for the no-bounds ("full") derivative. Viewers are overwhelmingly mobile, so
// re-encoding 12+ MP originals at native resolution is wasted CPU and a memory risk; cap it.
const FULL_DERIVED_MAX_EDGE = 1024;
const JPEG_DERIVATIVE_OPTIONS = {
  chromaSubsampling: '4:4:4',
} as const;

function getAssetFilename(assetId: string, filename?: string | null, mime?: string | null): string {
  if (filename) {
    return filename;
  }

  if (mime) {
    const ext = extension(mime);
    if (ext) {
      return `${assetId}.${ext}`;
    }
  }

  return assetId;
}

// Cache names are codec-independent because they are resolved before the source is decoded; the
// actual codec of each derivative is recorded in its `mime` column and read back when serving.
function getDerivedAssetName(assetId: string, width: number, height: number): string {
  return `${assetId}${width}x${height}`;
}

function getFullDerivedAssetName(assetId: string): string {
  return `${assetId}-full`;
}

function getDerivedFilename(
  assetId: string,
  filename: string | null | undefined,
  mime: string,
): string {
  const ext = extension(mime) || 'bin';
  if (!filename) {
    return `${assetId}.${ext}`;
  }

  const dotIndex = filename.lastIndexOf('.');
  return dotIndex === -1 ? `${filename}.${ext}` : `${filename.slice(0, dotIndex)}.${ext}`;
}

async function serveCachedDerivedAsset(
  ctx: Context,
  app: AssetOwner,
  sourceAsset: { id: string; filename?: string | null },
  cachedAsset: { id: string; mime?: string | null; destroy: () => Promise<unknown> },
  immutable: boolean,
  cacheable: boolean,
): Promise<boolean> {
  try {
    const { bucket, key } = getAppAssetLocation(app, cachedAsset.id);
    const stats = await getS3FileStats(bucket, key);
    const mime = cachedAsset.mime ?? 'application/octet-stream';
    setAssetHeaders(ctx, {
      mime,
      filename: getDerivedFilename(sourceAsset.id, sourceAsset.filename, mime),
      immutable,
      cacheable,
      ...assetValidators(stats),
    });
    // Koa only reports a request as fresh for a 2xx or 304 status.
    ctx.status = 200;
    if (ctx.fresh) {
      ctx.status = 304;
      return true;
    }
    ctx.body = await getS3File(bucket, key);
    return true;
  } catch (error) {
    if (!isS3ErrorCode(error, 'NotFound') && !isS3ErrorCode(error, 'NoSuchKey')) {
      throw error;
    }

    await cachedAsset.destroy();
    return false;
  }
}

export async function getAppAssetById(ctx: Context): Promise<void> {
  const {
    pathParams: { appId, assetId },
    queryParams: { height, width },
  } = ctx;
  const app = await App.findByPk(appId, {
    attributes: ['id', 'OrganizationId', 'definition', 'demoMode', 's3Bucket'],
  });
  assertKoaCondition(app != null, ctx, 404, 'App not found');
  const { Asset } = await getAppDB(appId);
  const parsedWidth = Math.round(Number(width));
  const parsedHeight = Math.round(Number(height));
  const shouldResize =
    Number.isFinite(parsedWidth) &&
    Number.isFinite(parsedHeight) &&
    parsedWidth > 0 &&
    parsedHeight > 0;
  const sourceAsset = await Asset.findOne({
    where: {
      [Op.or]: [{ id: assetId }, { name: assetId }],
      ...(app.demoMode ? { seed: false, ephemeral: true } : {}),
    },
    attributes: ['id', 'mime', 'filename', 'name', 'seed', 'AppMemberId', 'GroupId', 'ResourceId'],
  });
  assertKoaCondition(sourceAsset != null, ctx, 404, 'Asset not found');

  // Both the asset id and the asset name resolve here. Only the id keeps addressing these bytes
  // after the name is pointed at a different asset.
  const immutable = assetId === sourceAsset.id;
  const cacheable = isPublicAppAsset(app.definition, sourceAsset);

  // SVG is vector XML, not a raster source; a rasterized copy discards the vector, so serve it
  // unmodified below. Match the media type exactly, ignoring any parameter and case.
  const isSvg = sourceAsset.mime?.toLowerCase().split(';', 1)[0].trim() === 'image/svg+xml';

  if (sourceAsset.mime?.startsWith('image') && !isSvg) {
    const fullDerivedAssetName = getFullDerivedAssetName(sourceAsset.id);

    if (shouldResize) {
      const cachedAsset = await Asset.findOne({
        where: {
          name: getDerivedAssetName(sourceAsset.id, parsedWidth, parsedHeight),
          ...(app.demoMode ? { seed: false, ephemeral: true } : {}),
        },
        attributes: ['id', 'mime', 'filename', 'name'],
      });

      if (
        cachedAsset &&
        (await serveCachedDerivedAsset(ctx, app, sourceAsset, cachedAsset, immutable, cacheable))
      ) {
        return;
      }
    } else {
      const cachedAsset = await Asset.findOne({
        where: {
          name: fullDerivedAssetName,
          ...(app.demoMode ? { seed: false, ephemeral: true } : {}),
        },
        attributes: ['id', 'mime', 'filename', 'name'],
      });

      if (
        cachedAsset &&
        (await serveCachedDerivedAsset(ctx, app, sourceAsset, cachedAsset, immutable, cacheable))
      ) {
        return;
      }
    }

    const source = getAppAssetLocation(app, sourceAsset.id);
    const sourceBuffer = await getS3FileBuffer(source.bucket, source.key);
    const refuseAsset = (): never => throwKoaError(ctx, 422, 'Invalid asset');
    // Sharp throws on an empty buffer before it returns a promise.
    const image = sourceBuffer.length ? sharp(sourceBuffer) : refuseAsset();
    const metadata = await image.metadata().catch(refuseAsset);

    const shouldDownscale =
      shouldResize && (metadata.width > parsedWidth || metadata.height > parsedHeight);
    const derivedAssetName = shouldDownscale
      ? getDerivedAssetName(sourceAsset.id, parsedWidth, parsedHeight)
      : fullDerivedAssetName;

    // Keep alpha-capable WebP for transparent sources (map markers, logos); JPEG is far faster to
    // encode for the common opaque photo case. hasAlpha is read from the header metadata above.
    const alpha = metadata.hasAlpha === true;
    const derivedMime = alpha ? 'image/webp' : 'image/jpeg';

    if (!shouldDownscale && shouldResize) {
      const cachedAsset = await Asset.findOne({
        where: {
          name: fullDerivedAssetName,
          ...(app.demoMode ? { seed: false, ephemeral: true } : {}),
        },
        attributes: ['id', 'mime', 'filename', 'name'],
      });

      if (
        cachedAsset &&
        (await serveCachedDerivedAsset(ctx, app, sourceAsset, cachedAsset, immutable, cacheable))
      ) {
        return;
      }
    }

    // Downscale to the requested bounds, or, with no usable bounds, cap the longest edge instead
    // of re-encoding at native resolution.
    const pipeline = shouldDownscale
      ? image.rotate().resize(parsedWidth, parsedHeight, {
          kernel: sharp.kernel.lanczos3,
          fit: 'cover',
          withoutEnlargement: true,
        })
      : image.rotate().resize(FULL_DERIVED_MAX_EDGE, FULL_DERIVED_MAX_EDGE, {
          kernel: sharp.kernel.lanczos3,
          fit: 'inside',
          withoutEnlargement: true,
        });
    const derivedImage = await (alpha ? pipeline.webp() : pipeline.jpeg(JPEG_DERIVATIVE_OPTIONS))
      .toBuffer()
      .catch(refuseAsset);

    try {
      const newAsset = await Asset.create({
        name: derivedAssetName,
        mime: derivedMime,
        SourceAssetId: sourceAsset.id,
        sha256: createHash('sha256').update(derivedImage).digest('hex'),
        ...(app.demoMode ? { seed: false, ephemeral: true } : {}),
      });

      const derived = getAppAssetLocation(app, newAsset.id);
      await uploadS3File(derived.bucket, derived.key, derivedImage);
    } catch (error) {
      // A concurrent request already cached this derived asset, or the source asset was
      // hard-deleted meanwhile. The name is deterministic, so a unique-constraint clash just means
      // the other request won the race; either way, serve our in-memory copy.
      if (!(error instanceof UniqueConstraintError || error instanceof ForeignKeyConstraintError)) {
        throw error;
      }
    }

    setAssetHeaders(ctx, {
      mime: derivedMime,
      filename: getDerivedFilename(sourceAsset.id, sourceAsset.filename, derivedMime),
      immutable,
      cacheable,
    });
    ctx.body = derivedImage;
    return;
  }

  const sourceFilename = getAssetFilename(sourceAsset.id, sourceAsset.filename, sourceAsset.mime);
  const { bucket, key } = getAppAssetLocation(app, sourceAsset.id);
  const stats = await getS3FileStats(bucket, key);

  setAssetHeaders(ctx, {
    mime: sourceAsset.mime ?? 'application/octet-stream',
    filename: sourceFilename,
    immutable,
    cacheable,
    ...assetValidators(stats),
  });

  if (isSvg) {
    // An inline SVG renders as a document on this origin; sandbox it and block all resource loading
    // to neutralize scripts and external references in user-uploaded SVGs.
    ctx.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
  }

  // Koa only reports a request as fresh for a 2xx or 304 status.
  ctx.status = 200;
  if (ctx.fresh) {
    ctx.status = 304;
    return;
  }
  ctx.body = await getS3File(bucket, key);
}
