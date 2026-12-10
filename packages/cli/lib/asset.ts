import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';

import { normalize } from '@appsemble/lang-sdk';
import { logger } from '@appsemble/node-utils';
import axios from 'axios';
import FormData from 'form-data';

import { defaultChunkSize, uploadAssetFile } from './upload.js';

interface PublishAssetParams {
  /**
   * The name of the asset being uploaded.
   * This must be a unique name for the app. If left empty, the ID is used instead.
   */
  name?: string;

  /**
   * The path in which the resource JSON is located.
   */
  path: string;

  /**
   * The ID of the app to publish a resource entry for.
   */
  appId: number;

  /**
   * The remote server to publish the asset on.
   */
  remote: string;

  /**
   * Whether the published asset should be used as seed.
   */
  seed: boolean;

  /**
   * Whether the asset should be clonable.
   */
  clonable: boolean;

  /**
   * The largest number of bytes to send in one request. A larger file is sent in chunks.
   */
  chunkSize?: number;

  /**
   * The ID of the asset with the same name that the published asset replaces.
   */
  replaces?: string;
}

export async function publishAsset({
  appId,
  chunkSize = defaultChunkSize,
  clonable,
  name,
  path,
  remote,
  replaces,
  seed,
}: PublishAssetParams): Promise<void> {
  try {
    const formData = new FormData();
    const { size } = await stat(path);
    // Asset names are unique, so a replacement is uploaded before the asset it replaces is deleted.
    // The replaced asset stays if the upload fails.
    formData.append(
      'file',
      size > chunkSize || replaces
        ? await uploadAssetFile({ appId, chunkSize, path, remote })
        : createReadStream(path),
    );
    if (replaces) {
      await axios.delete(`/api/apps/${appId}/assets`, { data: [replaces], baseURL: remote });
    }
    formData.append('clonable', String(clonable));
    if (name) {
      formData.append('name', normalize(name));
    }

    const {
      data: { id },
    } = await axios.post<{ id: string }>(`/api/apps/${appId}/assets`, formData, {
      baseURL: remote,
      params: { seed },
    });
    logger.info(`Published asset ${id}${name ? ` with name ${normalize(name)}` : ''}`);
  } catch (error) {
    logger.error(error);
    throw error;
  }
}
