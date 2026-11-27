import { logger } from '@appsemble/node-utils';
import { DataTypes, type Sequelize, type Transaction } from 'sequelize';

export const key = '0.42.2';

export async function up(transaction: Transaction, db: Sequelize): Promise<void> {
  const queryInterface = db.getQueryInterface();
  logger.info('Add table `AppPathSetting`');
  await queryInterface.createTable(
    'AppPathSetting',
    {
      OrganizationId: {
        type: DataTypes.STRING,
        primaryKey: true,
        allowNull: false,
        references: { model: 'Organization', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE',
      },
      path: { type: DataTypes.STRING, primaryKey: true, allowNull: false },
      group: { type: DataTypes.STRING, primaryKey: true, allowNull: false },
      value: { type: DataTypes.JSONB, allowNull: false },
      secrets: { type: DataTypes.BLOB },
      created: { type: DataTypes.DATE, allowNull: false },
      updated: { type: DataTypes.DATE, allowNull: false },
    },
    { transaction },
  );
  logger.info('Add columns `dbSource` and `dbSsl` to table `App`');
  await queryInterface.addColumn('App', 'dbSource', { type: DataTypes.STRING }, { transaction });
  await queryInterface.addColumn('App', 'dbSsl', { type: DataTypes.BOOLEAN }, { transaction });
}

export async function down(transaction: Transaction, db: Sequelize): Promise<void> {
  const queryInterface = db.getQueryInterface();
  logger.info('Remove columns `dbSource` and `dbSsl` from table `App`');
  await queryInterface.removeColumn('App', 'dbSsl', { transaction });
  await queryInterface.removeColumn('App', 'dbSource', { transaction });
  logger.info('Remove table `AppPathSetting`');
  await queryInterface.dropTable('AppPathSetting', { transaction });
}
