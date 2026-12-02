import { logger } from '@appsemble/node-utils';
import { DataTypes, type Sequelize, type Transaction } from 'sequelize';

export const key = '0.42.6';

/**
 * Summary:
 * - Create table `AppOAuth2Identity`.
 *
 * @param transaction Sequelize transaction
 * @param db The Sequelize Database.
 */
export async function up(transaction: Transaction, db: Sequelize): Promise<void> {
  const queryInterface = db.getQueryInterface();

  logger.info('Creating table `AppOAuth2Identity`');
  await queryInterface.createTable(
    'AppOAuth2Identity',
    {
      issuer: { type: DataTypes.TEXT, allowNull: false, primaryKey: true },
      subject: { type: DataTypes.STRING, allowNull: false, primaryKey: true },
      email: { type: DataTypes.STRING, allowNull: false },
      emailVerified: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
      AppMemberId: {
        type: DataTypes.UUID,
        allowNull: true,
        references: { model: 'AppMember', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE',
      },
      created: { type: DataTypes.DATE, allowNull: false },
      updated: { type: DataTypes.DATE, allowNull: false },
    },
    { transaction },
  );
}

/**
 * Summary:
 * - Drop table `AppOAuth2Identity`.
 *
 * @param transaction Sequelize transaction
 * @param db The Sequelize Database.
 */
export async function down(transaction: Transaction, db: Sequelize): Promise<void> {
  logger.info('Dropping table `AppOAuth2Identity`');
  await db.getQueryInterface().dropTable('AppOAuth2Identity', { transaction });
}
