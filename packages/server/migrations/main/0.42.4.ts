import { logger } from '@appsemble/node-utils';
import { DataTypes, type Sequelize, type Transaction } from 'sequelize';

export const key = '0.42.4';

export async function up(transaction: Transaction, db: Sequelize): Promise<void> {
  logger.info('Add table `OrganizationAppSetting`');
  await db.getQueryInterface().createTable(
    'OrganizationAppSetting',
    {
      OrganizationId: {
        type: DataTypes.STRING,
        primaryKey: true,
        allowNull: false,
        references: { model: 'Organization', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE',
      },
      group: { type: DataTypes.STRING, primaryKey: true, allowNull: false },
      value: { type: DataTypes.JSONB, allowNull: false },
      secrets: { type: DataTypes.BLOB },
      locked: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
      created: { type: DataTypes.DATE, allowNull: false },
      updated: { type: DataTypes.DATE, allowNull: false },
    },
    { transaction },
  );

  logger.info('Clear the app email names which Studio stored as the text `null`');
  await db.query('UPDATE "App" SET "emailName" = NULL WHERE "emailName" = \'null\'', {
    transaction,
  });

  logger.info('Add table `AppPathSetting`');
  await db.getQueryInterface().createTable(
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
  await db
    .getQueryInterface()
    .addColumn('App', 'dbSource', { type: DataTypes.STRING }, { transaction });
  await db
    .getQueryInterface()
    .addColumn('App', 'dbSsl', { type: DataTypes.BOOLEAN }, { transaction });
}

export async function down(transaction: Transaction, db: Sequelize): Promise<void> {
  logger.info('Remove columns `dbSource` and `dbSsl` from table `App`');
  await db.getQueryInterface().removeColumn('App', 'dbSsl', { transaction });
  await db.getQueryInterface().removeColumn('App', 'dbSource', { transaction });

  logger.info('Remove table `AppPathSetting`');
  await db.getQueryInterface().dropTable('AppPathSetting', { transaction });

  logger.info('Remove table `OrganizationAppSetting`');
  await db.getQueryInterface().dropTable('OrganizationAppSetting', { transaction });
}
