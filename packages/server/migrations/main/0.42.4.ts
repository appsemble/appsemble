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

  logger.info('Add column `App.inheritedLoginRoleMappings`');
  await db
    .getQueryInterface()
    .addColumn('App', 'inheritedLoginRoleMappings', { type: DataTypes.JSONB }, { transaction });

  logger.info('Clear the app email names which Studio stored as the text `null`');
  await db.query('UPDATE "App" SET "emailName" = NULL WHERE "emailName" = \'null\'', {
    transaction,
  });
}

export async function down(transaction: Transaction, db: Sequelize): Promise<void> {
  logger.info('Remove column `App.inheritedLoginRoleMappings`');
  await db.getQueryInterface().removeColumn('App', 'inheritedLoginRoleMappings', { transaction });

  logger.info('Remove table `OrganizationAppSetting`');
  await db.getQueryInterface().dropTable('OrganizationAppSetting', { transaction });
}
