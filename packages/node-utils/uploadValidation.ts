// CSpell:words nsgif theora
import { open, stat } from 'node:fs/promises';

import { MimeTypeCategory, getMimeTypeCategory } from '@appsemble/utils';
import { fileTypeFromBuffer } from 'file-type';
import { lookup } from 'mime-types';
import sharp from 'sharp';

interface UploadedFileLike {
  filename?: string | null;
  mime?: string;
  path: string;
}

// Load only the image formats Appsemble supports, whichever others libvips is built with. This
// applies to every use of sharp in the process, so also to icons, screenshots and resized assets.
sharp.block({ operation: ['VipsForeignLoad'] });
sharp.unblock({
  operation: [
    // AVIF and HEIC
    'VipsForeignLoadHeif',
    'VipsForeignLoadJpeg',
    // GIF
    'VipsForeignLoadNsgif',
    'VipsForeignLoadPng',
    'VipsForeignLoadSvg',
    'VipsForeignLoadTiff',
    'VipsForeignLoadWebp',
  ],
});

const headerLength = 4096;

export class AssetUploadValidationError extends Error {
  readonly Category: MimeTypeCategory.Image | MimeTypeCategory.Video;

  constructor(message: string, category: MimeTypeCategory.Image | MimeTypeCategory.Video) {
    super(message);
    this.name = 'AssetUploadValidationError';
    this.Category = category;
  }
}

function detectSvgMime(buffer: Buffer): string | null {
  const content = buffer
    .toString('utf8')
    .replace(/^\uFEFF/u, '')
    .trimStart();

  if (!content.startsWith('<')) {
    return null;
  }

  return /<svg[\s>]/i.test(content) ? 'image/svg+xml' : null;
}

function detectOggVideoMime(buffer: Buffer, declaredMime: string): string | null {
  if (buffer.length < 4 || buffer.toString('ascii', 0, 4) !== 'OggS') {
    return null;
  }

  const content = buffer.toString('ascii').toLowerCase();

  if (content.includes('theora') || declaredMime === 'video/ogg') {
    return 'video/ogg';
  }

  return null;
}

function normalizeDetectedMime(mime: string): string {
  if (mime === 'video/vnd.avi') {
    return 'video/x-msvideo';
  }

  return mime;
}

async function readHeader(path: string): Promise<Buffer> {
  const file = await open(path, 'r');

  try {
    const { size } = await file.stat();
    const buffer = Buffer.alloc(Math.min(size, headerLength));

    if (buffer.length) {
      await file.read(buffer, 0, buffer.length, 0);
    }

    return buffer;
  } finally {
    await file.close();
  }
}

async function detectMime(buffer: Buffer, declaredMime: string): Promise<string | null> {
  const svgMime = detectSvgMime(buffer);
  if (svgMime) {
    return svgMime;
  }

  const detected = await fileTypeFromBuffer(buffer);
  if (detected) {
    return normalizeDetectedMime(detected.mime);
  }

  return detectOggVideoMime(buffer, declaredMime);
}

/**
 * Check that a file or buffer holds an image in a supported format.
 *
 * @param image The path of the file, or its content.
 * @returns The MIME type and the dimensions of the image.
 * @throws {AssetUploadValidationError} If it holds anything else.
 */
export async function validateImage(
  image: Buffer | string,
): Promise<{ height: number; mime: string; width: number }> {
  try {
    const { height, mediaType, width } = await sharp(image).metadata();

    if (!mediaType) {
      throw new Error('Unsupported image format');
    }

    return { height, mime: mediaType, width };
  } catch {
    throw new AssetUploadValidationError(
      'Image uploads must contain a valid image',
      MimeTypeCategory.Image,
    );
  }
}

export async function validateUploadedFile({
  filename,
  mime,
  path,
}: UploadedFileLike): Promise<string> {
  const { size } = await stat(path);
  const buffer = await readHeader(path);
  const detectedMime = await detectMime(buffer, mime ?? '');
  const inputMime = mime ?? detectedMime ?? (lookup(filename ?? '') || 'application/octet-stream');
  const declaredCategory = getMimeTypeCategory(inputMime);
  const detectedCategory = detectedMime ? getMimeTypeCategory(detectedMime) : null;
  const category = detectedCategory ?? declaredCategory;

  if (
    declaredCategory &&
    detectedCategory &&
    declaredCategory !== detectedCategory &&
    [MimeTypeCategory.Image, MimeTypeCategory.Video].includes(declaredCategory)
  ) {
    throw new AssetUploadValidationError(
      declaredCategory === MimeTypeCategory.Image
        ? 'Image uploads must contain a valid image'
        : 'Video uploads must contain a supported video container',
      declaredCategory as MimeTypeCategory.Image | MimeTypeCategory.Video,
    );
  }

  if (category !== MimeTypeCategory.Image && category !== MimeTypeCategory.Video) {
    return inputMime;
  }

  if (size === 0) {
    throw new AssetUploadValidationError(
      `${category === MimeTypeCategory.Image ? 'Image' : 'Video'} uploads cannot be empty`,
      category,
    );
  }

  if (declaredCategory === MimeTypeCategory.Image || detectedCategory === MimeTypeCategory.Image) {
    return (await validateImage(path)).mime;
  }

  if (declaredCategory === MimeTypeCategory.Video || detectedCategory === MimeTypeCategory.Video) {
    if (detectedCategory !== MimeTypeCategory.Video || !detectedMime) {
      throw new AssetUploadValidationError(
        'Video uploads must contain a supported video container',
        MimeTypeCategory.Video,
      );
    }

    return detectedMime;
  }

  return inputMime;
}
