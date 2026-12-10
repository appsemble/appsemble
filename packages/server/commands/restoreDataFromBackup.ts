import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { StringDecoder } from 'node:string_decoder';
import { createGunzip } from 'node:zlib';

import {
  getS3FileInRanges,
  initS3Client,
  listS3Objects,
  logger,
  type S3ObjectReference,
} from '@appsemble/node-utils';
import { type Argv } from 'yargs';

import { backupsBuilder } from './builder/backups.js';
import { databaseBuilder } from './builder/database.js';
import { App, DeploymentAppSetting, initDB } from '../models/index.js';
import { argv } from '../utils/argv.js';
import { encrypt } from '../utils/crypto.js';
import { buildPostgresUri, getDirectPostgresConnection } from '../utils/database.js';
import { handleDBError } from '../utils/sqlUtils.js';

export const command = 'restore-data-from-backup';
export const description =
  'Restore appsemble data from a specified backup for the main database and app databases';

const localDevelopmentAesSecret = 'Local Appsemble development AES secret';
const restoreAttempts = 3;

export function assertRestoreDataFromBackupAesSecret(
  aesSecret: string | null | undefined,
  nodeEnv = process.env.NODE_ENV,
): void {
  if (nodeEnv !== 'development' && (aesSecret == null || aesSecret.trim() === '')) {
    throw new Error('The --aes-secret argument is required and cannot be empty.');
  }
}

export interface RestoreDataFromBackupOptions {
  aesSecret: string | undefined;
  backupsAccessKey: string;
  backupsBucket: string;
  backupsFilename: string | undefined;
  backupsHost: string;
  backupsPathStyle?: boolean;
  backupsPort: number | undefined;
  backupsRegion?: string;
  backupsSecretKey: string;
  backupsSecure: boolean;
  databaseHost: string;
  databaseDirectHost: string;
  databaseDirectPort: number;
  databaseName: string;
  databasePassword: string;
  databasePort: number;
  databaseSsl: boolean;
  databaseUrl: string;
  databaseUser: string;
  restoreBackupFilename: string;
}

export function builder(yargs: Argv): Argv {
  return backupsBuilder(databaseBuilder(yargs)).option('restoreBackupFilename', {
    type: 'string',
    describe:
      'The appsemble backup file to restore data from, e.g., appsemble_prod_backup_20250101.sql.gz, or latest',
    demandOption: true,
  });
}

function sleep(timeout: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, timeout);
  });
}

function isConnectionTimeout(error: unknown): boolean {
  return (
    typeof error === 'object' && error != null && 'code' in error && error.code === 'ETIMEDOUT'
  );
}

async function listRestoreBackups(bucket: string, prefix: string): Promise<S3ObjectReference[]> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await listS3Objects(bucket, prefix);
    } catch (error) {
      if (attempt >= restoreAttempts || !isConnectionTimeout(error)) {
        throw error;
      }

      logger.warn(
        `S3 connection timed out while resolving the latest backup. Retrying ${attempt}/${restoreAttempts}`,
      );
      await sleep(attempt * 1000);
    }
  }
}

async function resolveRestoreBackupFilename({
  backupsBucket,
  backupsFilename,
  restoreBackupFilename,
}: Pick<
  RestoreDataFromBackupOptions,
  'backupsBucket' | 'backupsFilename' | 'restoreBackupFilename'
>): Promise<string> {
  if (restoreBackupFilename !== 'latest') {
    return restoreBackupFilename;
  }

  if (!backupsFilename) {
    throw new Error('The backups filename prefix must be configured to restore the latest backup');
  }

  const prefix = `sql/main/${backupsFilename}_`;
  const backups = (await listRestoreBackups(backupsBucket, prefix)).flatMap((backup) =>
    backup.key && backup.lastModified && backup.key.endsWith('.sql.gz')
      ? [{ key: backup.key, lastModified: backup.lastModified }]
      : [],
  );
  const [latest] = backups.sort((a, b) => {
    const dateDifference = b.lastModified.getTime() - a.lastModified.getTime();
    return dateDifference || b.key.localeCompare(a.key);
  });

  if (!latest?.key) {
    throw new Error(`No backups found in ${backupsBucket}/${prefix}`);
  }

  const filename = latest.key.slice('sql/main/'.length);
  logger.info(`Resolved latest backup to ${filename}`);
  return filename;
}

async function recreateDatabase(dbName: string, adminUri: string): Promise<void> {
  logger.info(`Dropping and recreating database: ${dbName}`);

  // The Appsemble deployment keeps sessions open on the database, which makes PostgreSQL refuse to
  // drop it.
  const terminateProc = spawn(
    'psql',
    [
      `--dbname=${adminUri}`,
      '-X',
      '-v',
      'ON_ERROR_STOP=1',
      '-c',
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${dbName}' AND pid <> pg_backend_pid();`,
    ],
    {
      stdio: ['inherit', 'inherit', 'inherit'],
    },
  );

  const [terminateCode] = await once(terminateProc, 'close');
  if (terminateCode !== 0) {
    throw new Error(
      `Failed to terminate connections to database ${dbName} (exit code ${terminateCode})`,
    );
  }

  const dropProc = spawn(
    'psql',
    [
      `--dbname=${adminUri}`,
      '-X',
      '-v',
      'ON_ERROR_STOP=1',
      '-c',
      `DROP DATABASE IF EXISTS "${dbName}";`,
    ],
    {
      stdio: ['inherit', 'inherit', 'inherit'],
    },
  );

  const [dropCode] = await once(dropProc, 'close');
  if (dropCode !== 0) {
    throw new Error(`Failed to drop database ${dbName} (exit code ${dropCode})`);
  }

  const createProc = spawn(
    'psql',
    [`--dbname=${adminUri}`, '-X', '-v', 'ON_ERROR_STOP=1', '-c', `CREATE DATABASE "${dbName}";`],
    {
      stdio: ['inherit', 'inherit', 'inherit'],
    },
  );

  const [createCode] = await once(createProc, 'close');
  if (createCode !== 0) {
    throw new Error(`Failed to create database ${dbName} (exit code ${createCode})`);
  }

  logger.info(`Database ${dbName} recreated successfully`);
}

/**
 * Drop the statements the application role is not allowed to run.
 *
 * @param text The dump fragment to filter, ending on a statement boundary.
 * @returns The fragment without extension statements.
 */
function stripExtensionStatements(text: string): string {
  return text
    .split('\n')
    .filter((line) => !/^(?:CREATE|COMMENT ON) EXTENSION\b/.test(line))
    .join('\n');
}

/**
 * Create a stream that drops statements the restore role is not allowed to run.
 *
 * `pg_dump` includes the server level `pg_stat_statements` extension and its comment.
 * Creating or commenting on an extension requires superuser, while the restore connects as the
 * application role, so `ON_ERROR_STOP` turns those statements into a failed restore.
 *
 * @returns A transform stream that forwards the dump without those statements.
 */
export function skipUnprivilegedStatements(): Transform {
  const decoder = new StringDecoder('utf8');
  let carry = '';

  return new Transform({
    transform(chunk, encoding, callback) {
      // A row of binary data is a single line of many megabytes. Searching only the new text for
      // the end of the line keeps the work linear in the size of such a row.
      const text = decoder.write(chunk);
      const lastNewline = text.lastIndexOf('\n');
      if (lastNewline === -1) {
        carry += text;
        callback();
        return;
      }
      const stripped = stripExtensionStatements(carry + text.slice(0, lastNewline + 1));
      carry = text.slice(lastNewline + 1);
      callback(null, stripped === '' ? undefined : stripped);
    },
    flush(callback) {
      const stripped = stripExtensionStatements(carry + decoder.end());
      callback(null, stripped === '' ? undefined : stripped);
    },
  });
}

async function restoreDatabaseFromS3(
  connectionString: string,
  bucket: string,
  key: string,
): Promise<void> {
  const gunzip = createGunzip();
  const restore = spawn('psql', [`--dbname=${connectionString}`, '-X', '-v', 'ON_ERROR_STOP=1'], {
    stdio: ['pipe', 'inherit', 'pipe'],
  });

  let stderr = '';
  restore.stderr.on('data', (chunk) => {
    const text = String(chunk);
    stderr += text;
    if (text.includes('ERROR') || text.includes('WARNING')) {
      logger.warn(`[psql stderr] ${text.trim()}`);
    }
  });

  const restoreExited = once(restore, 'close').then(([code]) => {
    if (code !== 0) {
      const message = stderr.trim() || '(no stderr output)';
      throw new Error(`psql exited with code ${code}: ${message}`);
    }
  });

  const controller = new AbortController();
  const transfer = pipeline(
    getS3FileInRanges(bucket, key, controller.signal),
    gunzip,
    skipUnprivilegedStatements(),
    restore.stdin,
    { signal: controller.signal },
  );
  try {
    await Promise.all([transfer, restoreExited]);
  } catch (error) {
    controller.abort();
    await Promise.allSettled([transfer, restoreExited]);
    throw error;
  }
  logger.info(`Database restored from ${key}`);
}

export async function restoreDataFromBackup({
  aesSecret,
  backupsAccessKey,
  backupsBucket,
  backupsFilename,
  backupsHost,
  backupsPathStyle,
  backupsPort,
  backupsRegion,
  backupsSecretKey,
  backupsSecure,
  databaseHost,
  databaseDirectHost,
  databaseDirectPort,
  databaseName,
  databasePassword,
  databasePort,
  databaseSsl,
  databaseUrl,
  databaseUser,
  restoreBackupFilename,
}: RestoreDataFromBackupOptions): Promise<boolean> {
  let db;

  assertRestoreDataFromBackupAesSecret(aesSecret);
  const effectiveAesSecret = aesSecret || localDevelopmentAesSecret;

  const adminUri = buildPostgresUri({
    dbUser: databaseUser,
    dbPassword: databasePassword,
    dbHost: databaseDirectHost,
    dbPort: databaseDirectPort,
    dbName: 'postgres',
    ssl: databaseSsl,
  });

  try {
    initS3Client({
      endPoint: backupsHost,
      port: backupsPort,
      useSSL: backupsSecure,
      accessKey: backupsAccessKey,
      secretKey: backupsSecretKey,
      region: backupsRegion,
      pathStyle: backupsPathStyle,
      bucket: backupsBucket,
    });
  } catch (error: unknown) {
    logger.warn(`S3Error: ${error}`);
    logger.warn('Features related to file uploads will not work correctly!');
  }

  const resolvedRestoreBackupFilename = await resolveRestoreBackupFilename({
    backupsBucket,
    backupsFilename,
    restoreBackupFilename,
  });
  await recreateDatabase(databaseName, adminUri);

  try {
    db = initDB({
      host: databaseDirectHost,
      port: databaseDirectPort,
      username: databaseUser,
      password: databasePassword,
      database: databaseName,
      ssl: databaseSsl,
      uri:
        databaseDirectHost === databaseHost && databaseDirectPort === databasePort
          ? databaseUrl
          : undefined,
    });
  } catch (error: unknown) {
    handleDBError(error as Error);
  }

  let failed = false;

  // Restore main database
  try {
    logger.info('Restoring main database...');
    const key = `sql/main/${resolvedRestoreBackupFilename}`;
    const mainDbUrl = buildPostgresUri({
      dbUser: databaseUser,
      dbPassword: databasePassword,
      dbHost: databaseDirectHost,
      dbPort: databaseDirectPort,
      dbName: databaseName,
      ssl: databaseSsl,
    });
    await restoreDatabaseFromS3(mainDbUrl, backupsBucket, key);
  } catch (err) {
    failed = true;
    logger.error('Failed to restore main database:', err);
  }

  if (failed) {
    await db.close();
    return true;
  }

  // The deployment-managed app settings belong to the installation the backup comes from. This
  // installation applies its own with the next run of `configure-app-settings`.
  await DeploymentAppSetting.destroy({ truncate: true });

  // Restore app databases
  const apps = await App.findAll({
    attributes: ['id', 'dbName', 'dbUser', 'dbPassword', 'dbHost', 'dbPort'],
    paranoid: false,
  });
  const dbPassword = databasePassword;
  const failedAppIds: number[] = [];

  // Most app databases are small, so the time per database goes to connecting and recreating it.
  // Restoring several at once keeps that from adding up over hundreds of apps.
  const queue = [...apps];
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      for (let app = queue.shift(); app; app = queue.shift()) {
        // Point the app at the new database. This is not a restore: until it lands the app row
        // still holds the source database credentials, so a failure here must abort rather than be
        // tolerated. This also moves apps whose database was on the database server of their
        // organization or the app.
        await app.update({
          dbHost: databaseHost,
          dbPort: databasePort,
          dbUser: databaseUser,
          dbPassword: encrypt(dbPassword, effectiveAesSecret),
          dbSsl: null,
          dbSource: 'server',
        });

        const dbName = app.dbName ?? `app-${app.id}`;
        const appDbUrl = buildPostgresUri({
          dbHost: databaseDirectHost,
          dbName,
          dbPassword,
          dbPort: databaseDirectPort,
          dbUser: databaseUser,
          ssl: databaseSsl,
        });
        const key = `sql/apps/${app.id}/${resolvedRestoreBackupFilename}`;

        for (let attempt = 1; ; attempt += 1) {
          try {
            await recreateDatabase(dbName, adminUri);
            await restoreDatabaseFromS3(appDbUrl, backupsBucket, key);
            break;
          } catch (err) {
            logger.error(
              `Failed to restore app ${app.id} database (attempt ${attempt}/${restoreAttempts}):`,
            );
            logger.error(err);
            if (attempt >= restoreAttempts) {
              failedAppIds.push(app.id);
              break;
            }
            await sleep(attempt * 10_000);
          }
        }
      }
    }),
  );

  await db.close();

  if (failedAppIds.length) {
    logger.error(`Failed to restore the databases of apps ${failedAppIds.join(', ')}`);
  }

  return failedAppIds.length > 0;
}

export async function handler(): Promise<void> {
  const directDatabase = getDirectPostgresConnection({
    dbHost: argv.databaseHost,
    dbPort: argv.databasePort,
  });
  const failed = await restoreDataFromBackup({
    aesSecret: argv.aesSecret,
    backupsAccessKey: argv.backupsAccessKey,
    backupsBucket: argv.backupsBucket,
    backupsFilename: argv.backupsFilename,
    backupsHost: argv.backupsHost,
    backupsPathStyle: argv.backupsPathStyle,
    backupsPort: argv.backupsPort,
    backupsRegion: argv.backupsRegion,
    backupsSecretKey: argv.backupsSecretKey,
    backupsSecure: argv.backupsSecure,
    databaseHost: argv.databaseHost,
    databaseDirectHost: directDatabase.dbHost,
    databaseDirectPort: directDatabase.dbPort,
    databaseName: argv.databaseName,
    databasePassword: argv.databasePassword,
    databasePort: argv.databasePort,
    databaseSsl: argv.databaseSsl,
    databaseUrl: argv.databaseUrl,
    databaseUser: argv.databaseUser,
    restoreBackupFilename: argv.restoreBackupFilename,
  });

  process.exit(failed ? 1 : 0);
}
