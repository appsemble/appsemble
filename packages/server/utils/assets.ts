import { deleteAppAssetObjects, logger } from '@appsemble/node-utils';
import { QueryTypes, type Sequelize, type Transaction } from 'sequelize';

import { App } from '../models/index.js';

/**
 * Get the ids of app assets and of all image copies derived from them.
 *
 * Hard-deleting an asset cascades to its derived copies, so their ids are needed beforehand to
 * delete the files of the copies as well.
 *
 * @param sequelize The app database.
 * @param assetIds The ids of the assets to start from.
 * @param transaction The transaction to query in.
 * @returns The given asset ids and the ids of the copies derived from them, recursively.
 */
export async function getAssetIdsWithCopies(
  sequelize: Sequelize,
  assetIds: string[],
  transaction?: Transaction | null,
): Promise<string[]> {
  if (!assetIds.length) {
    return [];
  }
  const rows = await sequelize.query<{ id: string }>(
    `WITH RECURSIVE "assetTree" AS (
       SELECT id FROM "Asset" WHERE id IN (:assetIds)
       UNION
       SELECT copy.id FROM "Asset" AS copy JOIN "assetTree" ON copy."SourceAssetId" = "assetTree".id
     )
     SELECT id FROM "assetTree"`,
    { replacements: { assetIds }, type: QueryTypes.SELECT, transaction },
  );
  return rows.map(({ id }) => id);
}

/**
 * Get the ids of the assets of resources and of all image copies derived from them.
 *
 * @param sequelize The app database.
 * @param resources The resources to get the asset ids of.
 * @param transaction The transaction to query in.
 * @returns The ids of the assets of the resources and of the copies derived from them.
 */
export async function getResourceAssetIds(
  sequelize: Sequelize,
  resources: { id: number; type: string }[],
  transaction?: Transaction | null,
): Promise<string[]> {
  if (!resources.length) {
    return [];
  }
  const assets = await sequelize.query<{ id: string }>(
    'SELECT id FROM "Asset" WHERE ("ResourceId", "ResourceType") IN (:resources)',
    {
      replacements: { resources: resources.map(({ id, type }) => [id, type]) },
      type: QueryTypes.SELECT,
      transaction,
    },
  );
  return getAssetIdsWithCopies(
    sequelize,
    assets.map(({ id }) => id),
    transaction,
  );
}

/**
 * Delete the files of the assets of resources and of the image copies derived from them.
 *
 * Hard-deleting a resource cascades to its assets, so their ids are collected beforehand. Within a
 * transaction, the files are deleted once it commits, so a rollback keeps the files of the
 * restored rows. A failure after the commit is logged, because the rows are already gone.
 *
 * @param appId The id of the app that owns the resources.
 * @param sequelize The app database.
 * @param resources The resources to delete the asset files of.
 * @param transaction The transaction the resources are deleted in.
 */
export async function deleteResourceAssetObjects(
  appId: number,
  sequelize: Sequelize,
  resources: { id: number; type: string }[],
  transaction?: Transaction | null,
): Promise<void> {
  const assetIds = await getResourceAssetIds(sequelize, resources, transaction);
  if (!assetIds.length) {
    return;
  }
  const deleteObjects = async (): Promise<void> => {
    const app = await App.findByPk(appId, { attributes: ['id', 's3Bucket'], paranoid: false });
    await deleteAppAssetObjects(app!, assetIds);
  };
  if (!transaction) {
    await deleteObjects();
    return;
  }
  transaction.afterCommit(() =>
    deleteObjects().catch((error) => {
      logger.error(error);
    }),
  );
}
