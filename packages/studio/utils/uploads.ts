import { uploadLargeAssets } from '@appsemble/utils';

import { uploadChunkSize } from './settings.js';

/**
 * @param appId The ID of the app.
 * @returns The URL that creates uploads for the app.
 */
export function getUploadsUrl(appId: number): string {
  return `${window.location.origin}/api/apps/${appId}/uploads`;
}

/**
 * Upload the largest files of a serialized resource in chunks, as apps do.
 *
 * @param body The serialized resource.
 * @param appId The ID of the app of the resource.
 * @param resource The type of the resource.
 * @param operation The write the body is sent with.
 */
export async function uploadLargeResourceAssets(
  body: unknown,
  appId: number,
  resource: string,
  operation: 'create' | 'update',
): Promise<void> {
  if (body instanceof FormData) {
    await uploadLargeAssets(body, {
      chunkSize: uploadChunkSize,
      endpoint: getUploadsUrl(appId),
      metadata: { operation, resource },
    });
  }
}
