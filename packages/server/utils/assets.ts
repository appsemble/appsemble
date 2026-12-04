import { QueryTypes, type Sequelize, type Transaction } from 'sequelize';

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
  transaction?: Transaction,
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
