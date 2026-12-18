import { createReadStream } from 'node:fs';
import { unlink } from 'node:fs/promises';
import { buffer as streamToBuffer } from 'node:stream/consumers';

import { MimeTypeCategory } from '@appsemble/utils';

import { logger } from './logger.js';
import { type TempFile } from './server/types.js';
import { AssetUploadValidationError, validateImage } from './uploadValidation.js';

// XXX: a bit severe
// @ts-expect-error 2366 - Function lacks ending return statement and return type does not include 'undefined'
export async function uploadToBuffer(path: string): Promise<Buffer> {
  try {
    return await streamToBuffer(await createReadStream(path));
  } catch (error) {
    logger.error(error);
  }
}

/**
 * Read an uploaded image into memory.
 *
 * @param image The uploaded file.
 * @param matchMime Whether the declared MIME type must match the image content.
 * @returns The content of the file.
 * @throws {AssetUploadValidationError} If the image or its required MIME type is invalid.
 */
export async function uploadImageToBuffer(
  { mime, path }: TempFile,
  matchMime = false,
): Promise<Buffer> {
  const { mime: detectedMime } = await validateImage(path);
  if (matchMime && mime !== detectedMime) {
    throw new AssetUploadValidationError(
      'Image uploads must match their declared MIME type',
      MimeTypeCategory.Image,
    );
  }
  return uploadToBuffer(path);
}

export async function removeUploads(paths: string[]): Promise<void> {
  for (const path of paths) {
    try {
      await unlink(path);
    } catch (error) {
      logger.error(error);
    }
  }
}
