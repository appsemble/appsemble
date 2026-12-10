import { createReadStream } from 'node:fs';
import { basename } from 'node:path';

import { uploadFile } from '@appsemble/utils';
import { lookup } from 'mime-types';

export const defaultChunkSize = 8 * 1024 * 1024;

interface UploadAssetFileParams {
  /**
   * The ID of the app to upload the file for.
   */
  appId: number;

  /**
   * The largest number of bytes to send in one request.
   */
  chunkSize: number;

  /**
   * The path of the file to upload.
   */
  path: string;

  /**
   * The remote server to upload the file to.
   */
  remote: string;
}

/**
 * Upload a file in chunks, as a multipart file part would send it.
 *
 * @param params The parameters of the upload.
 * @returns The ID of the finished upload, which may take the place of the file in a request.
 */
export function uploadAssetFile({
  appId,
  chunkSize,
  path,
  remote,
}: UploadAssetFileParams): Promise<string> {
  // In Node.js tus-js-client reads slices of a file stream, which its types leave out.
  return uploadFile(createReadStream(path) as unknown as Buffer, {
    // The authorization of the CLI applies to requests with the remote as base URL.
    baseURL: remote,
    chunkSize,
    endpoint: new URL(`/api/apps/${appId}/uploads`, remote).href,
    metadata: {
      filename: basename(path),
      filetype: lookup(path) || 'application/octet-stream',
    },
  });
}
