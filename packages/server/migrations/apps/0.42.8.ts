import { logger } from '@appsemble/node-utils';
import { DataTypes, type Sequelize, type Transaction } from 'sequelize';

export const key = '0.42.8';

/**
 * Summary:
 * - Add column `SourceAssetId` to `Asset`, referencing the asset an image copy is derived from.
 * - Link existing derived copies (`<id>-full`, `<id><width>x<height>`) to their source asset.
 * - Add index `assetSourceAssetIdIndex`.
 * - Add index `assetResourceIndex`.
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
