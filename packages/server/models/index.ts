import { logger } from '@appsemble/node-utils';
import { type Options, type Sequelize as RootSequelize, type Transaction } from 'sequelize';
import { type Repository, Sequelize } from 'sequelize-typescript';

import {
  type AppBlockStyleGlobal as AppBlockStyle,
  createAppBlockStyleModel,
} from './apps/AppBlockStyle.js';
import { type AppInviteGlobal as AppInvite, createAppInviteModel } from './apps/AppInvite.js';
import {
  type AppMemberAssignedRoleGlobal as AppMemberAssignedRole,
  createAppMemberAssignedRoleModel,
} from './apps/AppMemberAssignedRole.js';
import { type AppMemberGlobal as AppMember, createAppMemberModel } from './apps/AppMember.js';
import {
  type AppMemberEmailAuthorizationGlobal as AppMemberEmailAuthorization,
  createAppMemberEmailAuthorizationModel,
} from './apps/AppMemberEmailAuthorization.js';
import { type AppMetaGlobal as AppMeta, createAppMetaModel } from './apps/AppMeta.js';
import {
  type AppOAuth2AuthorizationGlobal as AppOAuth2Authorization,
  createAppOAuth2AuthorizationModel,
} from './apps/AppOAuth2Authorization.js';
import {
  type AppOAuth2IdentityGlobal as AppOAuth2Identity,
  createAppOAuth2IdentityModel,
} from './apps/AppOAuth2Identity.js';
import {
  type AppOAuth2SecretGlobal as AppOAuth2Secret,
  createAppOAuth2SecretModel,
} from './apps/AppOAuth2Secret.js';
import {
  type AppSamlAuthorizationGlobal as AppSamlAuthorization,
  createAppSamlAuthorizationModel,
} from './apps/AppSamlAuthorization.js';
import {
  type AppSamlSecretGlobal as AppSamlSecret,
  createAppSamlSecretModel,
} from './apps/AppSamlSecret.js';
import {
  type AppServiceSecretGlobal as AppServiceSecret,
  createAppServiceSecretModel,
} from './apps/AppServiceSecret.js';
import {
  type AppSubscriptionGlobal as AppSubscription,
  createAppSubscriptionModel,
} from './apps/AppSubscription.js';
import {
  type AppVariableGlobal as AppVariable,
  createAppVariableModel,
} from './apps/AppVariable.js';
import {
  type AppWebhookSecretGlobal as AppWebhookSecret,
  createAppWebhookSecretModel,
} from './apps/AppWebhookSecret.js';
import { type AssetGlobal as Asset, createAssetModel } from './apps/Asset.js';
import { createGroupModel, type GroupGlobal as Group } from './apps/Group.js';
import {
  createAppMemberRefreshSessionModel,
  type AppMemberRefreshSessionGlobal as AppMemberRefreshSession,
} from './apps/AppMemberRefreshSession.js';
import {
  createGroupInviteModel,
  type GroupInviteGlobal as GroupInvite,
} from './apps/GroupInvite.js';
import {
  createGroupMemberModel,
  type GroupMemberGlobal as GroupMember,
} from './apps/GroupMember.js';
import {
  createOAuth2AuthorizationCodeModel,
  type OAuth2AuthorizationCodeGlobal as OAuth2AuthorizationCode,
} from './apps/OAuth2AuthorizationCode.js';
import { createResourceModel, type ResourceGlobal as Resource } from './apps/Resource.js';
import {
  createResourceSubscriptionModel,
  type ResourceSubscriptionGlobal as ResourceSubscription,
} from './apps/ResourceSubscription.js';
import {
  createResourceVersionModel,
  type ResourceVersionGlobal as ResourceVersion,
} from './apps/ResourceVersion.js';
import {
  createSamlLoginRequestModel,
  type SamlLoginRequestGlobal as SamlLoginRequest,
} from './apps/SamlLoginRequest.js';
import { App } from './main/App.js';
import { AppBuildSnapshot } from './main/AppBuildSnapshot.js';
import { AppCollection } from './main/AppCollection.js';
import { AppCollectionApp } from './main/AppCollectionApp.js';
import { AppEmailQuotaLog } from './main/AppEmailQuotaLog.js';
import { AppMessages } from './main/AppMessages.js';
import { AppRating } from './main/AppRating.js';
import { AppReadme } from './main/AppReadme.js';
import { AppScreenshot } from './main/AppScreenshot.js';
import { AppSnapshot } from './main/AppSnapshot.js';
import { BlockAsset } from './main/BlockAsset.js';
import { BlockMessages } from './main/BlockMessages.js';
import { BlockVersion } from './main/BlockVersion.js';
import { Coupon } from './main/Coupon.js';
import { DeploymentAppSetting } from './main/DeploymentAppSetting.js';
import { EmailAuthorization } from './main/EmailAuthorization.js';
import { Invoice } from './main/Invoice.js';
import { InvoiceTransaction } from './main/InvoiceTransaction.js';
import { Meta } from './main/Meta.js';
import { OAuth2ClientCredentials } from './main/OAuth2ClientCredentials.js';
import { OAuthAuthorization } from './main/OAuthAuthorization.js';
import { Organization } from './main/Organization.js';
import { OrganizationInvite } from './main/OrganizationInvite.js';
import { OrganizationMember } from './main/OrganizationMember.js';
import { OrganizationSso } from './main/OrganizationSso.js';
import { OrganizationSsoDomain } from './main/OrganizationSsoDomain.js';
import { OrganizationSsoIdentity } from './main/OrganizationSsoIdentity.js';
import { OrganizationSsoSession } from './main/OrganizationSsoSession.js';
import { OrganizationSubscription } from './main/OrganizationSubscription.js';
import { ResetPasswordToken } from './main/ResetPasswordToken.js';
import { Theme } from './main/Theme.js';
import { TrainingCompleted } from './main/TrainingCompleted.js';
import { User } from './main/User.js';
import { UserAppAccount } from './main/UserAppAccount.js';
import { migrations } from '../migrations/apps/index.js';
import { argv } from '../utils/argv.js';
import { decrypt } from '../utils/crypto.js';
import { dropAllTablesWithPartitions } from '../utils/dropAllTablesWithPartitions.js';
import { addResourceCompositeForeignKeys } from '../utils/resourceForeignKeys.js';
import { migrate } from '../utils/migrate.js';
import { handleDBError, logSQL } from '../utils/sqlUtils.js';

let db: Sequelize;
const schemas: Record<string, Sequelize> = {};

export interface InitDBParams {
  host?: string;
  port?: number;
  username?: string;
  password?: string;
  database?: string;
  uri?: string;
  ssl?: boolean;
  schema?: string;
}

export {
  App,
  type AppMember,
  type AppMemberAssignedRole,
  type AppServiceSecret,
  type AppBlockStyle,
  AppBuildSnapshot,
  AppCollection,
  AppCollectionApp,
  AppEmailQuotaLog,
  type AppInvite,
  type AppOAuth2Authorization,
  type AppOAuth2Identity,
  type AppOAuth2Secret,
  type AppMemberEmailAuthorization,
  AppRating,
  AppReadme,
  type AppSamlAuthorization,
  type AppSamlSecret,
  AppScreenshot,
  AppSnapshot,
  type AppSubscription,
  type AppVariable,
  AppMessages,
  type AppWebhookSecret,
  type Asset,
  BlockAsset,
  BlockMessages,
  BlockVersion,
  Coupon,
  DeploymentAppSetting,
  EmailAuthorization,
  Meta,
  type OAuth2AuthorizationCode,
  OAuth2ClientCredentials,
  OAuthAuthorization,
  Organization,
  OrganizationInvite,
  OrganizationMember,
  OrganizationSso,
  OrganizationSsoDomain,
  OrganizationSsoIdentity,
  OrganizationSsoSession,
  ResetPasswordToken,
  type ResourceVersion,
  OrganizationSubscription,
  Invoice,
  InvoiceTransaction,
  type ResourceSubscription,
  type Group,
  type GroupInvite,
  type GroupMember,
  Theme,
  type SamlLoginRequest,
  User,
  UserAppAccount,
  TrainingCompleted,
  type Resource,
};

export function initDB({
  database,
  host = process.env.NODE_ENV === 'production' ? 'postgres' : 'localhost',
  password,
  port,
  schema,
  ssl = false,
  uri,
  username,
}: InitDBParams): Sequelize {
  if (schema && schemas[schema]) {
    throw new Error(
      'initDB() was called multiple times within the same context with the same schema.',
    );
  } else if (db) {
    throw new Error('initDB() was called multiple times within the same context.');
  }

  const options = {
    logging: logSQL,
    benchmark: argv.databaseBenchmark,
    retry: { max: 3 },
    models: [
      App,
      AppCollection,
      AppCollectionApp,
      AppEmailQuotaLog,
      AppRating,
      AppReadme,
      AppScreenshot,
      AppSnapshot,
      AppBuildSnapshot,
      AppMessages,
      BlockAsset,
      BlockMessages,
      BlockVersion,
      Coupon,
      DeploymentAppSetting,
      OrganizationSubscription,
      Invoice,
      InvoiceTransaction,
      EmailAuthorization,
      Meta,
      OAuth2ClientCredentials,
      OAuthAuthorization,
      Organization,
      OrganizationInvite,
      OrganizationMember,
      OrganizationSso,
      OrganizationSsoDomain,
      OrganizationSsoIdentity,
      OrganizationSsoSession,
      ResetPasswordToken,
      Theme,
      User,
      UserAppAccount,
      TrainingCompleted,
    ],
    ...(schema
      ? {
          dialectOptions: {
            prependSearchPath: true,
          },
          searchPath: schema,
        }
      : {}),
  };
  const args: [Options] | [string, Options] = uri
    ? [uri, options]
    : [
        Object.assign(options, {
          dialect: 'postgres' as const,
          host,
          port,
          username,
          password,
          database,
          dialectOptions: {
            ssl: ssl && { rejectUnauthorized: false },
          },
        }),
      ];

  if (schema) {
    schemas[schema] = new Sequelize(...(args as [Options]));
    return schemas[schema];
  }

  db = new Sequelize(...(args as [Options]));
  return db;
}

export function getDB(): Sequelize {
  if (!db) {
    throw new Error('The database hasn’t been initialized yet. Call initDB() first.');
  }
  return db;
}

/**
 * Run queries in a transaction.
 *
 * If the callback function fails, the transaction will be rolled back.
 *
 * @param callback The function that will be called with a transaction.
 * @returns The result of the callback function.
 */
export function transactional<T>(callback: (transaction: Transaction) => Promise<T>): Promise<T> {
  return getDB().transaction(callback);
}

export interface AppModels {
  AppBlockStyle: Repository<AppBlockStyle>;
  AppMemberRefreshSession: Repository<AppMemberRefreshSession>;
  AppInvite: Repository<AppInvite>;
  AppMember: Repository<AppMember>;
  AppMemberAssignedRole: Repository<AppMemberAssignedRole>;
  AppMemberEmailAuthorization: Repository<AppMemberEmailAuthorization>;
  AppOAuth2Authorization: Repository<AppOAuth2Authorization>;
  AppOAuth2Identity: Repository<AppOAuth2Identity>;
  AppOAuth2Secret: Repository<AppOAuth2Secret>;
  AppSamlAuthorization: Repository<AppSamlAuthorization>;
  AppSamlSecret: Repository<AppSamlSecret>;
  AppServiceSecret: Repository<AppServiceSecret>;
  AppSubscription: Repository<AppSubscription>;
  AppVariable: Repository<AppVariable>;
  AppWebhookSecret: Repository<AppWebhookSecret>;
  Asset: Repository<Asset>;
  Group: Repository<Group>;
  GroupInvite: Repository<GroupInvite>;
  GroupMember: Repository<GroupMember>;
  Meta: Repository<AppMeta>;
  OAuth2AuthorizationCode: Repository<OAuth2AuthorizationCode>;
  Resource: Repository<Resource>;
  ResourceSubscription: Repository<ResourceSubscription>;
  ResourceVersion: Repository<ResourceVersion>;
  SamlLoginRequest: Repository<SamlLoginRequest>;
}

export interface AppDB extends AppModels {
  sequelize: Sequelize;
}

/**
 * Cache of app database instances, ordered from least to most recently used.
 *
 * Each entry holds a Sequelize instance with its own connection pool and model definitions, so
 * the cache is bounded by `argv.appDbCacheLimit` to keep memory usage bounded.
 */
const appDBs = new Map<number, AppDB>();

/**
 * In-flight app database initializations, used to deduplicate concurrent `getAppDB()` calls.
 */
const pendingAppDBs = new Map<number, Promise<void>>();

/**
 * The teardown that is currently dropping and closing every cached app database, if any.
 *
 * While it is set, `getAppDB()` waits for it to finish before initializing anything, so no
 * migration runs against an app database whose tables are being dropped.
 */
let activeTeardown: Promise<void> | undefined;

/**
 * Fire-and-forget work that queries app databases after a request has already responded, such as
 * resource notification hooks. It is tracked so a teardown can wait for it to finish instead of
 * dropping an app database's tables out from under an in-flight query.
 */
const backgroundTasks = new Set<Promise<unknown>>();

/**
 * Track a fire-and-forget promise so {@link dropAndCloseAllAppDBs} waits for it before dropping app
 * database tables, and so its rejection is logged instead of becoming an unhandled rejection.
 *
 * @param task The background promise to track.
 * @returns A settled-safe promise for the task; awaiting it never rejects.
 */
export function trackBackgroundTask(task: Promise<unknown>): Promise<void> {
  const tracked = Promise.resolve(task)
    .catch((error: unknown) => {
      logger.error(error as Error);
    })
    .finally(() => {
      backgroundTasks.delete(tracked);
    }) as Promise<void>;
  backgroundTasks.add(tracked);
  return tracked;
}

/**
 * Wait for all tracked background tasks to settle.
 *
 * A task may schedule further tasks (a hook triggering another hook), so this drains until quiescent
 * rather than awaiting a single snapshot. It is bounded so a task that keeps scheduling work cannot
 * hang teardown forever.
 */
async function settleBackgroundTasks(): Promise<void> {
  for (let round = 0; backgroundTasks.size && round < 100; round += 1) {
    await Promise.allSettled(backgroundTasks);
  }
}

/**
 * Interval in milliseconds between idle checks when lazily closing a displaced app database.
 */
const appDBCloseInterval = 10_000;

/**
 * Close a displaced app database once its connection pool is fully idle.
 *
 * Callers that still hold a reference from before a replacement or eviction keep a working
 * instance while it drains: the close only happens at an idle check, so such callers get at least
 * one full interval to finish their queries.
 *
 * @param appId The id of the app the displaced instance belongs to.
 * @param sequelize The displaced Sequelize instance to close.
 */
function closeWhenIdle(appId: number, sequelize: Sequelize): void {
  const { pool } = sequelize.connectionManager as unknown as {
    pool?: { using: number; waiting: number };
  };
  const interval = setInterval(() => {
    if (pool && (pool.using > 0 || pool.waiting > 0)) {
      return;
    }
    clearInterval(interval);
    logger.info(`Closing displaced app database for app ${appId}`);
    sequelize.close().catch((error: Error) => logger.error(error));
  }, appDBCloseInterval);
  interval.unref();
}

/**
 * Connect to the database server of an app whose database lives on the database server of its
 * organization or of the app itself.
 *
 * @param app The app, with its database connection.
 * @param aesSecret The key which encrypts the database password of the app.
 * @returns A connection to the `postgres` database of the server, as the user of the app.
 */
export function connectAppDatabaseServer(app: App, aesSecret?: string): Sequelize {
  return new Sequelize({
    database: 'postgres',
    host: app.dbHost,
    port: app.dbPort,
    username: app.dbUser,
    password: decrypt(
      app.dbPassword,
      aesSecret || argv.aesSecret || 'Local Appsemble development AES secret',
    ),
    logging: logSQL,
    dialect: 'postgres',
    dialectOptions: { ssl: app.dbSsl && { rejectUnauthorized: false } },
  });
}

export async function initAppDB(
  appId: number,
  rootDB?: RootSequelize,
  transaction?: Transaction,
  replace?: boolean,
  aesSecret?: string,
): Promise<void> {
  const mainDB = rootDB ?? getDB();

  if (appDBs.has(appId) && !replace) {
    throw new Error('initAppDB() was called multiple times within the same context.');
  }

  const replaced = appDBs.get(appId);
  if (replaced) {
    appDBs.delete(appId);
    closeWhenIdle(appId, replaced.sequelize);
  }

  // Soft-deleted apps keep their database, so it can be migrated and the app restored.
  const app = (await mainDB.models.App.findOne({
    attributes: [
      'id',
      'dbName',
      'dbHost',
      'dbPort',
      'dbUser',
      'dbPassword',
      'dbSource',
      'dbSsl',
      'definition',
      'demoMode',
    ],
    where: { id: appId },
    paranoid: false,
    transaction,
  })) as App;

  if (!app) {
    throw new Error('App not found');
  }

  const appDBName = app.dbName || `app-${app.id}`;
  const ownServer = app.dbSource != null && app.dbSource !== 'server';

  if (ownServer || app.dbHost === (argv.databaseHost || process.env.DATABASE_HOST || 'localhost')) {
    // The database should be dynamically created and managed by appsemble
    const server = ownServer ? connectAppDatabaseServer(app, aesSecret) : mainDB;
    try {
      const [[{ exists }]] = (await server.query(
        `SELECT EXISTS (SELECT FROM pg_database WHERE datname = '${appDBName}');`,
      )) as { exists: boolean }[][];

      if (!exists) {
        const [[{ exists: templateExists }]] = (await server.query(
          "SELECT EXISTS (SELECT FROM pg_database WHERE datname = 'app_template');",
        )) as { exists: boolean }[][];

        await server.query(
          `CREATE DATABASE "${appDBName}" ${templateExists ? 'WITH TEMPLATE app_template' : ''}`,
        );
      }
    } catch (err) {
      logger.error(err);
    } finally {
      if (ownServer) {
        await server.close();
      }
    }
  }

  let appDB!: Sequelize;
  try {
    appDB = new Sequelize({
      database: appDBName,
      host: app.dbHost,
      port: app.dbPort,
      password: decrypt(
        app.dbPassword,
        aesSecret || argv.aesSecret || 'Local Appsemble development AES secret',
      ),
      username: app.dbUser,
      logging: logSQL,
      benchmark: argv.databaseBenchmark,
      dialect: 'postgres',
      dialectOptions: {
        ssl: (app.dbSsl ?? argv.databaseSsl) && { rejectUnauthorized: false },
      },
    });

    const models: AppModels = {
      AppBlockStyle: createAppBlockStyleModel(appDB),
      AppMemberRefreshSession: createAppMemberRefreshSessionModel(appDB),
      AppInvite: createAppInviteModel(appDB),
      AppMember: createAppMemberModel(appDB),
      AppMemberAssignedRole: createAppMemberAssignedRoleModel(appDB),
      AppMemberEmailAuthorization: createAppMemberEmailAuthorizationModel(appDB),
      Meta: createAppMetaModel(appDB),
      AppOAuth2Authorization: createAppOAuth2AuthorizationModel(appDB),
      AppOAuth2Identity: createAppOAuth2IdentityModel(appDB),
      AppOAuth2Secret: createAppOAuth2SecretModel(appDB),
      AppSamlAuthorization: createAppSamlAuthorizationModel(appDB),
      AppSamlSecret: createAppSamlSecretModel(appDB),
      AppServiceSecret: createAppServiceSecretModel(appDB),
      AppSubscription: createAppSubscriptionModel(appDB),
      AppVariable: createAppVariableModel(appDB),
      AppWebhookSecret: createAppWebhookSecretModel(appDB),
      Asset: createAssetModel(appDB),
      Group: createGroupModel(appDB),
      GroupInvite: createGroupInviteModel(appDB),
      GroupMember: createGroupMemberModel(appDB),
      OAuth2AuthorizationCode: createOAuth2AuthorizationCodeModel(appDB),
      Resource: createResourceModel(appDB),
      ResourceSubscription: createResourceSubscriptionModel(appDB),
      ResourceVersion: createResourceVersionModel(appDB),
      SamlLoginRequest: createSamlLoginRequestModel(appDB),
    };

    for (const model of Object.values(models)) {
      if (typeof model.associate === 'function') {
        model.associate(models);
      }
      if (typeof model.addHooks === 'function') {
        model.addHooks(models, app.toJSON());
      }
    }

    // Sequelize associations cannot express the composite foreign keys to the partitioned Resource
    // table, so add them after a full model sync to match the schema the migrations produce.
    // `afterBulkSync` runs once when every table exists, unlike `afterSync` which fires per model.
    appDB.addHook('afterBulkSync', async () => {
      await addResourceCompositeForeignKeys(appDB);
    });

    await migrate(appDB, argv.migrateTo ?? 'next', migrations);

    appDBs.set(appId, {
      sequelize: appDB,
      ...models,
    });

    const cacheLimit = Math.max(argv.appDbCacheLimit, 1);
    while (appDBs.size > cacheLimit) {
      const [lruAppId, lruAppDB] = appDBs.entries().next().value!;
      appDBs.delete(lruAppId);
      logger.info(
        `Evicting least recently used app database for app ${lruAppId} (cache size ${appDBs.size}, limit ${cacheLimit})`,
      );
      closeWhenIdle(lruAppId, lruAppDB.sequelize);
    }
  } catch (error) {
    // Close the instance so failed initializations do not leak Sequelize instances.
    if (appDB) {
      await appDB.close().catch((closeError: Error) => logger.error(closeError));
    }
    handleDBError(error as Error);
  }
}

export async function getAppDB(
  appId: number,
  rootDB?: RootSequelize,
  transaction?: Transaction,
  replace?: boolean,
  aesSecret?: string,
): Promise<AppDB> {
  // Never initialize an app database while a teardown is dropping tables. Waiting keeps
  // initialization from running its migrations against a database whose tables are being dropped,
  // and lets the fresh instance start from the cleared cache once teardown has finished.
  while (activeTeardown) {
    await activeTeardown;
  }

  const cached = appDBs.get(appId);
  if (cached && replace !== true) {
    // Re-insert the entry so eviction targets the least recently used app database.
    appDBs.delete(appId);
    appDBs.set(appId, cached);
    return cached;
  }

  let pending = pendingAppDBs.get(appId);
  if (!pending || replace === true) {
    // A replacement waits for the in-flight initialization to settle instead of racing it, so at
    // most one initAppDB() runs per app at any time.
    const previous: Promise<unknown> = pending ? Promise.allSettled([pending]) : Promise.resolve();
    const tracked: Promise<void> = previous
      .then(() => initAppDB(appId, rootDB, transaction, replace, aesSecret))
      .finally(() => {
        // Only delete the pending entry this initialization owns; a replacement may have set a
        // newer one.
        if (pendingAppDBs.get(appId) === tracked) {
          pendingAppDBs.delete(appId);
        }
      });
    pendingAppDBs.set(appId, tracked);
    pending = tracked;
  }
  await pending;

  const initialized = appDBs.get(appId);
  if (initialized) {
    return initialized;
  }

  // The entry was evicted again between initialization and this lookup; go through the cache once
  // more so callers never receive undefined.
  return getAppDB(appId, rootDB, transaction, undefined, aesSecret);
}

export async function closeAppDB(appId: number): Promise<void> {
  const appDB = appDBs.get(appId);

  if (!appDB) {
    return;
  }

  appDBs.delete(appId);
  await appDB.sequelize.close();
}

export async function dropAndCloseAllAppDBs(): Promise<void> {
  // Serialize concurrent teardowns so each one drops and closes a consistent snapshot.
  while (activeTeardown) {
    await activeTeardown;
  }

  // Let fire-and-forget background work (resource hooks querying app databases) finish before
  // dropping any tables, so a drop never races an in-flight query. This runs before `activeTeardown`
  // is published so the background work's own getAppDB() calls are not blocked by this teardown.
  await settleBackgroundTasks();

  // Snapshotting the pending initializations and publishing the teardown both happen in this
  // synchronous run, so a racing `getAppDB()` is either already in the snapshot below or observes
  // `activeTeardown` and waits instead of initializing against the databases being dropped.
  const teardown = (async () => {
    await Promise.allSettled(pendingAppDBs.values());

    // Detach every instance from the cache before dropping and closing it. Removing entries up
    // front keeps the cache consistent even if a close is interrupted or a connection was already
    // closed, so a single failed teardown cannot leave a closed instance behind that breaks every
    // subsequent teardown.
    const appDBsToClose = [...appDBs.values()];
    appDBs.clear();

    await Promise.all(
      appDBsToClose.map(async ({ sequelize }) => {
        try {
          await dropAllTablesWithPartitions(sequelize);
          await sequelize.close();
        } catch (error) {
          logger.error(error as Error);
        }
      }),
    );
  })();

  activeTeardown = teardown;
  try {
    await teardown;
  } finally {
    activeTeardown = undefined;
  }
}

/**
 * Close the main database connection pool and those of every app database open in this process.
 *
 * Used when the process shuts down, so the connections are released rather than dropped by the
 * kernel when it exits.
 */
export async function closeDBs(): Promise<void> {
  const appDBsToClose = [...appDBs.values()];
  appDBs.clear();
  await Promise.all(appDBsToClose.map(({ sequelize }) => sequelize.close()));
  await db?.close();
}
