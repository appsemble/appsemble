import { type InheritedAppSettingGroup } from '@appsemble/types';
import {
  AllowNull,
  BelongsTo,
  Column,
  CreatedAt,
  DataType,
  Default,
  ForeignKey,
  Model,
  PrimaryKey,
  Table,
  UpdatedAt,
} from 'sequelize-typescript';

import { Organization } from './Organization.js';

/**
 * A setting group which the apps of an organization inherit unless they set their own.
 *
 * The deployment configuration manages these rows.
 */
@Table({ tableName: 'OrganizationAppSetting' })
export class OrganizationAppSetting extends Model {
  @PrimaryKey
  @ForeignKey(() => Organization)
  @Column(DataType.STRING)
  declare OrganizationId: string;

  @PrimaryKey
  @Column(DataType.STRING)
  declare group: InheritedAppSettingGroup;

  /**
   * The values of the group which are not secret.
   */
  @AllowNull(false)
  @Column(DataType.JSONB)
  declare value: Record<string, unknown>;

  /**
   * The secret values of the group as encrypted JSON.
   */
  @Column(DataType.BLOB)
  declare secrets?: Buffer;

  /**
   * Whether apps of the organization are refused a value of their own.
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
