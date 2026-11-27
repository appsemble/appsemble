import {
  AllowNull,
  AutoIncrement,
  Column,
  CreatedAt,
  DataType,
  Default,
  Index,
  Model,
  PrimaryKey,
  type Sequelize,
  Table,
  UpdatedAt,
} from 'sequelize-typescript';

import { type AppMember, type AppModels } from '../index.js';

/**
 * A user of the OpenID Connect provider which an app inherits, identified by issuer and subject.
 */
export class AppOAuth2IdentityGlobal extends Model {
  declare id: number;

  declare issuer: string;

  declare subject: string;

  /**
   * The email address at the provider.
   */
  declare email: string;

  /**
   * Whether the provider verified the email address.
   */
  declare emailVerified: boolean;

  /**
   * The app member, or `null` while the user still has to link an existing app account.
   */
  declare AppMemberId?: string | null;

  declare created: Date;

  declare updated: Date;

  declare AppMember?: Awaited<AppMember>;
}

export function createAppOAuth2IdentityModel(sequelize: Sequelize): typeof AppOAuth2IdentityGlobal {
  @Table({ tableName: 'AppOAuth2Identity' })
  class AppOAuth2Identity extends AppOAuth2IdentityGlobal {
    @PrimaryKey
    @AutoIncrement
    @Column(DataType.INTEGER)
    declare id: number;

    @AllowNull(false)
    @Index({ name: 'AppOAuth2Identity_issuer_subject_key', unique: true })
    @Column(DataType.TEXT)
    declare issuer: string;

    @AllowNull(false)
    @Index({ name: 'AppOAuth2Identity_issuer_subject_key', unique: true })
    @Column(DataType.STRING)
    declare subject: string;

    @AllowNull(false)
    @Column(DataType.STRING)
    declare email: string;

    @Default(false)
    @AllowNull(false)
    @Column(DataType.BOOLEAN)
    declare emailVerified: boolean;

    @Column(DataType.UUID)
    declare AppMemberId?: string | null;

    @CreatedAt
    declare created: Date;

    @UpdatedAt
    declare updated: Date;

    static associate(models: AppModels): void {
      AppOAuth2Identity.belongsTo(models.AppMember, {
        foreignKey: 'AppMemberId',
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE',
      });
    }
  }

  sequelize.addModels([AppOAuth2Identity]);
  return AppOAuth2Identity;
}
