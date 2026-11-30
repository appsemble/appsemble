import { logger } from '@appsemble/node-utils';
import { DataTypes, type Sequelize, type Transaction } from 'sequelize';

export const key = '0.42.6';

export async function up(transaction: Transaction, db: Sequelize): Promise<void> {
  const queryInterface = db.getQueryInterface();

  logger.info('Add table `DeploymentAppSetting`');
  await queryInterface.createTable(
    'DeploymentAppSetting',
    {
      id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true, allowNull: false },
      OrganizationId: {
        type: DataTypes.STRING,
        references: { model: 'Organization', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE',
      },
      group: { type: DataTypes.STRING, allowNull: false },
      value: { type: DataTypes.JSONB },
      secrets: { type: DataTypes.BLOB },
      locked: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
      created: { type: DataTypes.DATE, allowNull: false },
      updated: { type: DataTypes.DATE, allowNull: false },
    },
    { transaction },
  );
  await queryInterface.addIndex('DeploymentAppSetting', ['OrganizationId', 'group'], {
    name: 'DeploymentAppSetting_OrganizationId_group_key',
    unique: true,
    transaction,
  });
  await queryInterface.addIndex('DeploymentAppSetting', ['group'], {
    name: 'DeploymentAppSetting_group_server_key',
    unique: true,
    where: { OrganizationId: null },
    transaction,
  });

  logger.info('Add column `App.inheritedLoginRoleMappings`');
  await db
    .getQueryInterface()
    .addColumn('App', 'inheritedLoginRoleMappings', { type: DataTypes.JSONB }, { transaction });

  logger.info('Clear the app email names which Studio stored as the text `null`');
  await db.query('UPDATE "App" SET "emailName" = NULL WHERE "emailName" = \'null\'', {
    transaction,
  });

  logger.info('Add the level of an app path to table `DeploymentAppSetting`');
  await queryInterface.addColumn(
    'DeploymentAppSetting',
    'path',
    { type: DataTypes.STRING },
    { transaction },
  );
  await queryInterface.removeIndex(
    'DeploymentAppSetting',
    'DeploymentAppSetting_OrganizationId_group_key',
    { transaction },
  );
  await queryInterface.addIndex('DeploymentAppSetting', ['OrganizationId', 'group'], {
    name: 'DeploymentAppSetting_OrganizationId_group_key',
    unique: true,
    where: { path: null },
    transaction,
  });
  await queryInterface.addIndex('DeploymentAppSetting', ['OrganizationId', 'path', 'group'], {
    name: 'DeploymentAppSetting_OrganizationId_path_group_key',
    unique: true,
    transaction,
  });

  logger.info('Add columns `dbSource` and `dbSsl` to table `App`');
  await queryInterface.addColumn('App', 'dbSource', { type: DataTypes.STRING }, { transaction });
  await queryInterface.addColumn('App', 'dbSsl', { type: DataTypes.BOOLEAN }, { transaction });
}

export async function down(transaction: Transaction, db: Sequelize): Promise<void> {
  logger.info('Remove columns `dbSource` and `dbSsl` from table `App`');
  await db.getQueryInterface().removeColumn('App', 'dbSsl', { transaction });
  await db.getQueryInterface().removeColumn('App', 'dbSource', { transaction });

  logger.info('Remove column `App.inheritedLoginRoleMappings`');
  await db.getQueryInterface().removeColumn('App', 'inheritedLoginRoleMappings', { transaction });

  logger.info('Remove table `DeploymentAppSetting`');
  await db.getQueryInterface().dropTable('DeploymentAppSetting', { transaction });
}
