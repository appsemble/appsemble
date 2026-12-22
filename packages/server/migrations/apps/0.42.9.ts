import { logger } from '@appsemble/node-utils';
import { DataTypes, Op, type Sequelize, type Transaction } from 'sequelize';

export const key = '0.42.9';

/**
 * Summary:
 * - Add column `uuid` to `Resource`, the public ID of a resource created using a client-generated ID.
 * - Add unique index `resourceUuidIndex`. The new column is empty, so existing rows cannot violate it.
 *
 * @param transaction Sequelize transaction
 * @param db The Sequelize Database.
 */
export async function up(transaction: Transaction, db: Sequelize): Promise<void> {
  const queryInterface = db.getQueryInterface();

  logger.info('Adding column `uuid` to `Resource`');
  await queryInterface.addColumn(
    'Resource',
    'uuid',
    { type: DataTypes.UUID, allowNull: true },
    { transaction },
  );

  logger.info('Adding index `resourceUuidIndex` to `Resource`');
  await queryInterface.addIndex('Resource', ['type', 'uuid'], {
    name: 'resourceUuidIndex',
    unique: true,
    where: { uuid: { [Op.not]: null } },
    transaction,
  });
}

/**
 * Summary:
 * - Remove index `resourceUuidIndex`.
 * - Remove column `uuid` from `Resource`. Its resources keep their data and are known by their
 * database key.
 *
 * @param transaction Sequelize transaction
 * @param db The Sequelize Database.
 */
export async function down(transaction: Transaction, db: Sequelize): Promise<void> {
  const queryInterface = db.getQueryInterface();

  logger.info('Removing index `resourceUuidIndex` from `Resource`');
  await queryInterface.removeIndex('Resource', 'resourceUuidIndex', { transaction });

  logger.info('Removing column `uuid` from `Resource`');
  await queryInterface.removeColumn('Resource', 'uuid', { transaction });
}
