import { logger } from '@appsemble/node-utils';
import { DataTypes, type Sequelize, type Transaction } from 'sequelize';

export const key = '0.42.1';

const connectionColumns = [
  'authorizationUrl',
  'tokenUrl',
  'clientId',
  'clientSecret',
  'icon',
  'name',
  'scope',
];

/**
 * Summary:
 * - Add the row of the inherited login provider to `AppOAuth2Secret`, without connection values.
 *
 * @param transaction Sequelize transaction
 * @param db The Sequelize Database.
 */
export async function up(transaction: Transaction, db: Sequelize): Promise<void> {
  const queryInterface = db.getQueryInterface();

  logger.info('Adding columns `inherited` and `issuer` to `AppOAuth2Secret`');
  await queryInterface.addColumn(
    'AppOAuth2Secret',
    'inherited',
    { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    { transaction },
  );
  await queryInterface.addColumn(
    'AppOAuth2Secret',
    'issuer',
    { type: DataTypes.STRING },
    { transaction },
  );

  logger.info('Making the connection columns of `AppOAuth2Secret` nullable');
  for (const column of connectionColumns) {
    await queryInterface.changeColumn(
      'AppOAuth2Secret',
      column,
      { type: DataTypes.STRING, allowNull: true },
      { transaction },
    );
  }

  logger.info('Adding the row of the inherited login provider to `AppOAuth2Secret`');
  await db.query(
    'INSERT INTO "AppOAuth2Secret" ("inherited", "created", "updated") VALUES (true, NOW(), NOW())',
    { transaction },
  );
}

/**
 * Summary:
 * - Remove the row of the inherited login provider and its authorizations from `AppOAuth2Secret`.
 *
 * @param transaction Sequelize transaction
 * @param db The Sequelize Database.
 */
export async function down(transaction: Transaction, db: Sequelize): Promise<void> {
  const queryInterface = db.getQueryInterface();

  logger.info('Removing the row of the inherited login provider from `AppOAuth2Secret`');
  await db.query('DELETE FROM "AppOAuth2Secret" WHERE "inherited"', { transaction });

  logger.info('Making the connection columns of `AppOAuth2Secret` required');
  for (const column of connectionColumns) {
    await queryInterface.changeColumn(
      'AppOAuth2Secret',
      column,
      { type: DataTypes.STRING, allowNull: false },
      { transaction },
    );
  }

  logger.info('Removing columns `inherited` and `issuer` from `AppOAuth2Secret`');
  await queryInterface.removeColumn('AppOAuth2Secret', 'issuer', { transaction });
  await queryInterface.removeColumn('AppOAuth2Secret', 'inherited', { transaction });
}
