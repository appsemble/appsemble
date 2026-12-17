import { createReadStream } from 'node:fs';
import { unlink } from 'node:fs/promises';
import { buffer as streamToBuffer } from 'node:stream/consumers';

import { logger } from './logger.js';
import { type TempFile } from './server/types.js';
import { validateImage } from './uploadValidation.js';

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
 * @returns The content of the file.
 * @throws {AssetUploadValidationError} If the file is not an image in a supported format.
 */
export async function uploadImageToBuffer({ path }: TempFile): Promise<Buffer> {
  await validateImage(path);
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
