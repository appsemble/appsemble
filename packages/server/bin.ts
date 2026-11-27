#!/usr/bin/env node
import { configureAxios, configureLogger, handleError, version } from '@appsemble/node-utils';
import yargs, { type CommandModule } from 'yargs';

import * as backupProductionData from './commands/backupProductionData.js';
import * as chargeOrganizationSubscriptions from './commands/chargeOrganizationSubscriptions.js';
import * as checkDownMigrations from './commands/checkDownMigrations.js';
import * as checkMigrations from './commands/checkMigrations.js';
import * as cleanup from './commands/cleanup.js';
import * as cleanupDemoAppMembers from './commands/cleanupDemoAppMembers.js';
import * as cleanupExpiredDomains from './commands/cleanupExpiredDomains.js';
import * as cleanupResourcesAndAssets from './commands/cleanupResourcesAndAssets.js';
import * as cleanupSoftDeletedRecords from './commands/cleanupSoftDeletedRecords.js';
import * as configureOrganizationAppSettings from './commands/configureOrganizationAppSettings.js';
import * as configureOrganizationSso from './commands/configureOrganizationSso.js';
import * as fuzzMigrations from './commands/fuzzMigrations.js';
import * as health from './commands/health.js';
import * as migrate from './commands/migrate.js';
import * as provision from './commands/provision.js';
import * as migrateAppDefinitions from './commands/migrateAppDefinitions.js';
import * as migrateBlockAssetsToS3 from './commands/migrateBlockAssetsToS3.js';
import * as reconcile from './commands/reconcileDNS.js';
import * as reencryptSecrets from './commands/reencryptSecrets.js';
import * as restoreDataFromBackup from './commands/restoreDataFromBackup.js';
import * as runCronJobs from './commands/runCronJobs.js';
import * as scaleContainers from './commands/scaleContainers.js';
import * as start from './commands/start.js';
import * as syncOrganizationBlocks from './commands/syncOrganizationBlocks.js';
import './types.js';
import { loadServerAppSettings } from './utils/appSettings.js';
import { argv, setArgv } from './utils/argv.js';

process.title = 'appsemble-server';

configureAxios('AppsembleServer', version);

const parser = yargs()
  .usage('Usage:\n  $0 [command]')
  .version(version)
  .scriptName(`docker run -p ${start.PORT} -ti appsemble/appsemble`)
  .option('verbose', {
    alias: 'v',
    describe: 'Increase verbosity',
    type: 'count',
  })
  .option('quiet', {
    alias: 'q',
    describe: 'Decrease verbosity',
    type: 'count',
  })
  .option('sentry-dsn', {
    desc: 'The Sentry DSN to use for error reporting. See https://sentry.io for details.',
    type: 'string',
  })
  .option('sentry-environment', {
    desc: 'The Sentry environment to use for error reporting. See https://sentry.io for details.',
    type: 'string',
  })
  .option('smtp-host', {
    desc: 'The host of the SMTP server to connect to.',
    type: 'string',
  })
  .option('smtp-port', {
    desc: 'The port of the SMTP server to connect to.',
    type: 'number',
  })
  .option('smtp-secure', {
    desc: 'Use TLS when connecting to the SMTP server.',
    type: 'boolean',
    default: false,
  })
  .option('smtp-user', {
    desc: 'The user to use to login to the SMTP server.',
    type: 'string',
    implies: ['smtp-pass', 'smtp-from'],
  })
  .option('smtp-pass', {
    desc: 'The password to use to login to the SMTP server.',
    type: 'string',
    implies: ['smtp-user', 'smtp-from'],
  })
  .option('smtp-from', {
    desc: 'The address to use when sending emails.',
    type: 'string',
    implies: ['smtp-user', 'smtp-pass'],
  })
  .option('imap-host', {
    desc: 'The host of the IMAP server to connect to.',
    type: 'string',
  })
  .option('imap-port', {
    desc: 'The port of the IMAP server to connect to.',
    type: 'number',
  })
  .option('imap-secure', {
    desc: 'Use TLS when connecting to the IMAP server.',
    type: 'boolean',
    default: false,
  })
  .option('imap-user', {
    desc: 'The user to use to login to the IMAP server.',
    type: 'string',
  })
  .option('imap-pass', {
    desc: 'The password to use to login to the IMAP server.',
    type: 'string',
  })
  .option('imap-copy-to-sent-folder', {
    desc: 'Copy sent emails to the Sent folder of the IMAP server.',
    type: 'boolean',
    default: false,
  })
  .option('app-settings', {
    desc: 'A YAML file with the server values and locks of the settings which apps inherit.',
    type: 'string',
  })
  .middleware([
    setArgv as (...args: Parameters<typeof setArgv>) => void,
    configureLogger,
    () => loadServerAppSettings(argv.appSettings),
  ])
  .command(cleanup as CommandModule)
  .command(configureOrganizationAppSettings as unknown as CommandModule)
  .command(configureOrganizationSso as unknown as CommandModule)
  .command(reconcile as CommandModule)
  .command(cleanupResourcesAndAssets as CommandModule)
  .command(cleanupDemoAppMembers as CommandModule)
  .command(checkMigrations as CommandModule)
  .command(checkDownMigrations as CommandModule)
  .command(fuzzMigrations as CommandModule)
  .command(runCronJobs as CommandModule)
  .command(health as CommandModule)
  .command(scaleContainers as CommandModule)
  .command(start as CommandModule)
  .command(migrate as CommandModule)
  .command(provision as CommandModule)
  .command(migrateAppDefinitions as CommandModule)
  .command(migrateBlockAssetsToS3 as CommandModule)
  .command(reencryptSecrets as CommandModule)
  .command(cleanupSoftDeletedRecords as CommandModule)
  .command(chargeOrganizationSubscriptions as CommandModule)
  .command(backupProductionData as CommandModule)
  .command(cleanupExpiredDomains as CommandModule)
  .command(restoreDataFromBackup as CommandModule)
  .command(syncOrganizationBlocks as unknown as CommandModule)
  .fail(handleError)
  .help('help', 'Show this help message.')
  .alias('h', 'help')
  .env();
parser.wrap(Math.min(180, parser.terminalWidth())).parse(process.argv.slice(2));
