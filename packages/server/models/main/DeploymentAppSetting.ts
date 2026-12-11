import { type InheritedAppSettingGroup } from '@appsemble/types';
import {
  AllowNull,
  AutoIncrement,
  BelongsTo,
  Column,
  CreatedAt,
  DataType,
  Default,
  ForeignKey,
  Index,
  Model,
  PrimaryKey,
  Table,
  UpdatedAt,
} from 'sequelize-typescript';

import { Organization } from './Organization.js';

/**
 * A setting group which apps inherit unless they set their own, at the server level or the level of
 * an organization, or which the app with a path in an organization gets.
 *
 * The command `configure-app-settings` manages these rows from the deployment configuration.
 */
@Table({ tableName: 'DeploymentAppSetting' })
export class DeploymentAppSetting extends Model {
  @PrimaryKey
  @AutoIncrement
  @Column(DataType.INTEGER)
  declare id: number;

  /**
   * The organization whose apps inherit the value, or `null` for the server level.
   */
  @ForeignKey(() => Organization)
  @Index({
    name: 'DeploymentAppSetting_OrganizationId_group_key',
    unique: true,
    where: { path: null },
  })
  @Index({ name: 'DeploymentAppSetting_OrganizationId_path_group_key', unique: true })
  @Column(DataType.STRING)
  declare OrganizationId: string | null;

  /**
   * The path of the app in the organization which gets the value when it is created, or `null` for
   * the server and organization levels.
   */
  @Index({ name: 'DeploymentAppSetting_OrganizationId_path_group_key', unique: true })
  @Column(DataType.STRING)
  declare path: string | null;

  @AllowNull(false)
  @Index({
    name: 'DeploymentAppSetting_OrganizationId_group_key',
    unique: true,
    where: { path: null },
  })
  @Index({ name: 'DeploymentAppSetting_OrganizationId_path_group_key', unique: true })
  @Index({
    name: 'DeploymentAppSetting_group_server_key',
    unique: true,
    where: { OrganizationId: null },
  })
  @Column(DataType.STRING)
  declare group: InheritedAppSettingGroup;

  /**
   * The values of the group which are not secret, or `null` for a lock of a server value which
   * comes from the server configuration.
   */
  @Column(DataType.JSONB)
  declare value: Record<string, unknown> | null;

  /**
   * The secret values of the group as encrypted JSON.
   */
  @Column(DataType.BLOB)
  declare secrets?: Buffer;

  /**
   * Whether apps of the level are refused a value of their own.
   */
  @AllowNull(false)
  @Default(false)
  @Column(DataType.BOOLEAN)
  declare locked: boolean;

  @CreatedAt
  declare created: Date;

  @UpdatedAt
  declare updated: Date;

  @BelongsTo(() => Organization, { onDelete: 'CASCADE' })
  declare Organization?: Awaited<Organization>;
}
