import { type InheritedAppSettingGroup } from '@appsemble/types';
import {
  AllowNull,
  BelongsTo,
  Column,
  CreatedAt,
  DataType,
  ForeignKey,
  Model,
  PrimaryKey,
  Table,
  UpdatedAt,
} from 'sequelize-typescript';

import { Organization } from './Organization.js';

/**
 * A setting group which the app with a path in an organization gets when it is created.
 *
 * The deployment configuration manages these rows, so they may name an app which does not exist
 * yet.
 */
@Table({ tableName: 'AppPathSetting' })
export class AppPathSetting extends Model {
  @PrimaryKey
  @ForeignKey(() => Organization)
  @Column(DataType.STRING)
  declare OrganizationId: string;

  @PrimaryKey
  @Column(DataType.STRING)
  declare path: string;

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

  @CreatedAt
  declare created: Date;

  @UpdatedAt
  declare updated: Date;

  @BelongsTo(() => Organization, { onDelete: 'CASCADE' })
  declare Organization?: Awaited<Organization>;
}
