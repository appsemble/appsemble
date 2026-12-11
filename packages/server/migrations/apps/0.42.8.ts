import { logger } from '@appsemble/node-utils';
import { DataTypes, type Sequelize, type Transaction } from 'sequelize';

export const key = '0.42.8';

/**
 * Summary:
 * - Add column `SourceAssetId` to `Asset`, referencing the asset an image copy is derived from.
 * - Link existing derived copies (`<id>-full`, `<id><width>x<height>`) to their source asset.
 * - Soft-delete the derived copies whose source asset no longer exists.
 * - Soft-delete the derived copies of soft-deleted assets, with the same timestamp.
 * - Add index `assetSourceAssetIdIndex`.
 * - Add index `assetResourceIndex`.
 * - Move the assets of resources to the group of their resource, so deleting the group a resource
 * was moved out of keeps its assets.
 *
 * @param transaction Sequelize transaction
 * @param db The Sequelize Database.
 */
export async function up(transaction: Transaction, db: Sequelize): Promise<void> {
  const queryInterface = db.getQueryInterface();

  logger.info('Adding column `SourceAssetId` to `Asset`');
  await queryInterface.addColumn(
    'Asset',
    'SourceAssetId',
    {
      type: DataTypes.STRING,
      allowNull: true,
      references: { model: 'Asset', key: 'id' },
      onUpdate: 'CASCADE',
      onDelete: 'CASCADE',
    },
    { transaction },
  );

  logger.info('Linking derived assets to their source asset');
  await db.query(
    `UPDATE "Asset" AS derived
      SET "SourceAssetId" = source.id
      FROM "Asset" AS source
      WHERE source.id = substring(derived.name FROM '^(.{36})(?:-full|[0-9]+x[0-9]+)$')
        AND derived.filename IS NULL
        AND derived."ResourceId" IS NULL`,
    { transaction },
  );

  logger.info('Soft-deleting derived assets whose source asset no longer exists');
  await db.query(
    `UPDATE "Asset" AS derived
      SET deleted = now()
      WHERE derived.name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(-full|[0-9]+x[0-9]+)$'
        AND derived.filename IS NULL
        AND derived."ResourceId" IS NULL
        AND derived."SourceAssetId" IS NULL
        AND derived.deleted IS NULL
        AND NOT EXISTS (SELECT 1 FROM "Asset" AS source WHERE source.id = left(derived.name, 36))`,
    { transaction },
  );

  logger.info('Soft-deleting derived assets of soft-deleted assets');
  await db.query(
    `WITH RECURSIVE "deletedTree" AS (
       SELECT id, deleted FROM "Asset" WHERE deleted IS NOT NULL
       UNION
       SELECT copy.id, "deletedTree".deleted
         FROM "Asset" AS copy JOIN "deletedTree" ON copy."SourceAssetId" = "deletedTree".id
     )
     UPDATE "Asset" SET deleted = "deletedTree".deleted
       FROM "deletedTree"
       WHERE "Asset".id = "deletedTree".id AND "Asset".deleted IS NULL`,
    { transaction },
  );

  logger.info('Adding index `assetSourceAssetIdIndex` to `Asset`');
  await queryInterface.addIndex('Asset', ['SourceAssetId'], {
    name: 'assetSourceAssetIdIndex',
    transaction,
  });

  logger.info('Adding index `assetResourceIndex` to `Asset`');
  await queryInterface.addIndex('Asset', ['ResourceId', 'ResourceType'], {
    name: 'assetResourceIndex',
    transaction,
  });

  logger.info('Moving the assets of resources to the group of their resource');
  await db.query(
    `UPDATE "Asset" SET "GroupId" = "Resource"."GroupId"
      FROM "Resource"
      WHERE "Asset"."ResourceId" = "Resource".id
        AND "Asset"."ResourceType" = "Resource".type
        AND "Asset"."GroupId" IS DISTINCT FROM "Resource"."GroupId"`,
    { transaction },
  );
}

/**
 * Summary:
 * - Remove index `assetResourceIndex`.
 * - Remove index `assetSourceAssetIdIndex`.
 * - Remove column `SourceAssetId` from `Asset`.
 *
 * @param transaction Sequelize transaction
 * @param db The Sequelize Database.
 */
export async function down(transaction: Transaction, db: Sequelize): Promise<void> {
  const queryInterface = db.getQueryInterface();

  logger.info('Removing index `assetResourceIndex` from `Asset`');
  await queryInterface.removeIndex('Asset', 'assetResourceIndex', { transaction });

  logger.info('Removing index `assetSourceAssetIdIndex` from `Asset`');
  await queryInterface.removeIndex('Asset', 'assetSourceAssetIdIndex', { transaction });

  logger.info('Removing column `SourceAssetId` from `Asset`');
  await queryInterface.removeColumn('Asset', 'SourceAssetId', { transaction });
}
