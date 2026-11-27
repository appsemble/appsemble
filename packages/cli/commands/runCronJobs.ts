import { type Argv } from 'yargs';

import { serverImport } from '../lib/serverImport.js';
import { type BaseArguments } from '../types.js';

export const command = 'run-cronjobs';
export const description = 'Runs all cronjobs associated with apps.';

export function builder(yargs: Argv): Argv<any> {
  return yargs
    .option('interval', {
      desc: 'How many minutes are between each cron job run.',
      type: 'number',
      default: 5,
    })
    .option('app-settings', {
      desc: 'A YAML file with the server values and locks of the settings which apps inherit.',
      type: 'string',
    })
    .option('database-host', {
      desc: 'The host of the database to connect to. This defaults to the connected database container.',
    })
    .option('database-port', {
      desc: 'The port of the database to connect to.',
      type: 'number',
      default: 5432,
    })
    .option('database-ssl', {
      desc: 'Use SSL to connect to the database.',
      type: 'boolean',
    })
    .option('database-name', {
      desc: 'The name of the database to connect to.',
      implies: ['database-user', 'database-password'],
    })
    .option('database-user', {
      desc: 'The user to use to login to the database.',
      implies: ['database-name', 'database-password'],
    })
    .option('database-password', {
      desc: 'The password to use to login to the database.',
      implies: ['database-name', 'database-user'],
    })
    .option('database-url', {
      desc: 'A connection string for the database to connect to. This is an alternative to the separate database related variables.',
      conflicts: ['database-host', 'database-name', 'database-user', 'database-password'],
    })
    .option('valkey-host', {
      desc: 'The host of the Valkey server to connect to.',
    })
    .option('valkey-port', {
      desc: 'The port of the Valkey server to connect to.',
      type: 'number',
      default: 6379,
    })
    .option('valkey-username', {
      desc: 'The username to use to login to the Valkey server.',
      default: 'default',
    })
    .option('valkey-password', {
      desc: 'The password to use to login to the Valkey server.',
    })
    .option('valkey-tls', {
      desc: 'Use TLS when connecting to the Valkey server.',
      type: 'boolean',
      default: false,
    });
}

export async function handler(argv: BaseArguments & { appSettings?: string }): Promise<void> {
  const { loadServerAppSettings, runCronJobs, setArgv } = await serverImport(
    'loadServerAppSettings',
    'runCronJobs',
    'setArgv',
  );
  setArgv(argv);
  await loadServerAppSettings(argv.appSettings);
  return runCronJobs();
}
