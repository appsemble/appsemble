import { type IconReference, type Remapper } from '@appsemble/lang-sdk';
import { type AppLoginRoleMapping } from '@appsemble/types';
import {
  AllowNull,
  AutoIncrement,
  Column,
  CreatedAt,
  DataType,
  Default,
  DefaultScope,
  Model,
  PrimaryKey,
  type Sequelize,
  Table,
  UpdatedAt,
} from 'sequelize-typescript';

import { type AppModels, type AppOAuth2Authorization } from '../index.js';

/**
 * An OAuth2 login provider of an app.
 *
 * Every app database holds one row with `inherited` set. It stands for the login provider which the
 * app inherits from its organization or the server: it holds the app's role mappings for that
 * provider and the authorizations of its users, but none of its connection values.
 */
export class AppOAuth2SecretGlobal extends Model {
  declare id: number;

  declare inherited: boolean;

  declare issuer?: string;

  declare authorizationUrl: string;

  declare tokenUrl: string;

  declare userInfoUrl?: string;

  declare remapper?: Remapper;

  declare roleMappings?: AppLoginRoleMapping[];

  declare clientId: string;

  declare clientSecret: string;

  declare icon: IconReference;

  declare name: string;

  declare scope: string;

  declare created: Date;

  declare updated: Date;

  declare AppOAuth2Authorizations: AppOAuth2Authorization[];
}

export function createAppOAuth2SecretModel(sequelize: Sequelize): typeof AppOAuth2SecretGlobal {
  @DefaultScope(() => ({
    attributes: [
      'authorizationUrl',
      'clientId',
      'clientSecret',
      'created',
      'icon',
      'id',
      'name',
      'remapper',
      'roleMappings',
      'scope',
      'tokenUrl',
      'updated',
      'userInfoUrl',
    ],
  }))
  @Table({ tableName: 'AppOAuth2Secret' })
  class AppOAuth2Secret extends AppOAuth2SecretGlobal {
    @PrimaryKey
    @AutoIncrement
    @Column(DataType.INTEGER)
    declare id: number;

    @AllowNull(false)
    @Default(false)
    @Column(DataType.BOOLEAN)
    declare inherited: boolean;

    /**
     * The issuer of the inherited provider whose subjects the authorizations belong to.
     */
    @Column(DataType.STRING)
    declare issuer?: string;

    @Column(DataType.STRING)
    declare authorizationUrl: string;

    @Column(DataType.STRING)
    declare tokenUrl: string;

    @Column(DataType.STRING)
    declare userInfoUrl?: string;

    @Column(DataType.JSON)
    declare remapper?: Remapper;

    @Column(DataType.JSON)
    declare roleMappings?: AppLoginRoleMapping[];

    @Column(DataType.STRING)
    declare clientId: string;

    @Column(DataType.STRING)
    declare clientSecret: string;

    @Column(DataType.STRING)
    declare icon: IconReference;

    @Column(DataType.STRING)
    declare name: string;

    @Column(DataType.STRING)
    declare scope: string;

    @CreatedAt
    declare created: Date;

    @UpdatedAt
    declare updated: Date;

    static associate(models: AppModels): void {
      AppOAuth2Secret.hasMany(models.AppOAuth2Authorization, { onDelete: 'CASCADE' });
    }
  }

  sequelize.addModels([AppOAuth2Secret]);
  return AppOAuth2Secret;
}
