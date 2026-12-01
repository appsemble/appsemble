import { AppsembleError, initS3Client, logger } from '@appsemble/node-utils';
import semver from 'semver';
import { QueryTypes, type Sequelize } from 'sequelize';
import { type Argv } from 'yargs';

import { databaseBuilder } from './builder/database.js';
import { migrations } from '../migrations/main/index.js';
import { App, closeAppDB, getAppDB, initDB, Meta } from '../models/index.js';
import { argv } from '../utils/argv.js';
import { getDirectPostgresConnection } from '../utils/database.js';
import { syncAppDefinitionIndexes } from '../utils/appDefinitionIndexes.js';
import { migrate } from '../utils/migrate.js';
import { handleDBError } from '../utils/sqlUtils.js';

export const command = 'migrate [migrate-to]';
export const description = 'Migrate the Appsemble database.';

export function builder(yargs: Argv): Argv {
  return databaseBuilder(yargs).positional('migrate-to', {
    desc: 'The database version to migrate to.',
    default: 'next',
  });
}

/**
 * Migrate every app database, including those of soft-deleted apps, so they can still be restored.
 *
 * @param db The main database.
 */
export async function migrateAppDatabases(db: Sequelize): Promise<void> {
  const apps = await App.findAll({ attributes: ['definition', 'id'], paranoid: false });
  for (const app of apps) {
    const { sequelize: appDB } = await getAppDB(app.id, db);
    const [{ relkind }] = await appDB.query<{ relkind: string }>(
      `SELECT relkind FROM pg_class WHERE relname = 'Resource'`,
      { type: QueryTypes.SELECT },
    );
    if (relkind === 'p') {
      await appDB.transaction((transaction) =>
        syncAppDefinitionIndexes({
          resources: app.definition.resources,
          sequelize: appDB,
          transaction,
        }),
      );
    }
    await closeAppDB(app.id);
  }
}

export async function handler(): Promise<void> {
  const { migrateTo } = argv;
  if (migrateTo !== 'next' && !semver.valid(migrateTo)) {
    throw new AppsembleError(`A valid semver is required. Got ${migrateTo}`);
  }
  const { dbHost, dbPort } = getDirectPostgresConnection({
    dbHost: argv.databaseHost,
    dbPort: argv.databasePort,
  });
  let db;
  try {
    db = initDB({
      host: dbHost,
      port: dbPort,
      username: argv.databaseUser,
      password: argv.databasePassword,
      database: argv.databaseName,
      ssl: argv.databaseSsl,
      uri: argv.databaseUrl,
    });
  } catch (error: unknown) {
    handleDBError(error as Error);
  }

  try {
    initS3Client({
      endPoint: argv.s3Host,
      port: argv.s3Port,
      useSSL: argv.s3Secure,
      accessKey: argv.s3AccessKey,
      secretKey: argv.s3SecretKey,
      region: argv.s3Region,
      pathStyle: argv.s3PathStyle,
      bucket: argv.s3Bucket,
    });
  } catch (error: unknown) {
    logger.warn(`S3Error: ${error}`);
    logger.warn('Features related to file uploads will not work correctly!');
  }

  // A downgrade migrates the app databases first, because the server reaches them through columns
  // of the main database which its down migrations may remove.
  const current =
    (await db.getQueryInterface().tableExists('Meta')) && (await Meta.findOne())?.version;
  if (current && migrateTo !== 'next' && semver.lt(migrateTo, current)) {
    await migrateAppDatabases(db);
    await migrate(db, migrateTo, migrations);
  } else {
    await migrate(db, migrateTo, migrations);
    await migrateAppDatabases(db);
  }
  await db.close();
  process.exit();
}
