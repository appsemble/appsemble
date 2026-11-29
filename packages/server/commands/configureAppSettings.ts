import { readFile } from 'node:fs/promises';

import { logger } from '@appsemble/node-utils';
import { type InheritedAppSettingGroup } from '@appsemble/types';
import { parse } from 'yaml';
import { type Argv } from 'yargs';

import { databaseBuilder } from './builder/database.js';
import { DeploymentAppSetting, initDB, Organization } from '../models/index.js';
import {
  appSettingGroups,
  parseAppSettings,
  type ParsedAppSettings,
} from '../utils/appSettings.js';
import { argv } from '../utils/argv.js';
import { encrypt } from '../utils/crypto.js';

export const command = 'configure-app-settings';
export const description =
  'Apply the deployment-managed settings which apps inherit at the server and organization level';

export function builder(yargs: Argv): Argv {
  return databaseBuilder(yargs)
    .option('config', {
      desc: 'A YAML file with the app setting groups of the server, and of organizations by ID.',
      type: 'string',
      demandOption: true,
    })
    .option('aes-secret', {
      desc: 'The key used to encrypt the secret values of app settings.',
      type: 'string',
      demandOption: true,
    });
}

function toRows(
  OrganizationId: string | null,
  groups: ParsedAppSettings,
): Pick<DeploymentAppSetting, 'group' | 'locked' | 'OrganizationId' | 'secrets' | 'value'>[] {
  return Object.entries(groups).map(([group, { locked, secrets, value }]) => ({
    OrganizationId,
    group: group as InheritedAppSettingGroup,
    locked,
    value: (value as Record<string, unknown> | undefined) ?? null,
    secrets: Object.keys(secrets).length
      ? encrypt(JSON.stringify(secrets), argv.aesSecret)
      : undefined,
  }));
}

export async function handler({ config }: { config: string }): Promise<void> {
  const configuration = parse(await readFile(config, 'utf8')) as {
    server?: unknown;
    organizations?: Record<string, unknown>;
  };
  if (
    !configuration ||
    typeof configuration !== 'object' ||
    Array.isArray(configuration) ||
    Object.keys(configuration).some((key) => key !== 'server' && key !== 'organizations')
  ) {
    throw new Error('The app settings must be a mapping of `server` and `organizations`.');
  }
  const server = await parseAppSettings(configuration.server ?? {}, 'the server');
  for (const [group, { locked, value }] of Object.entries(server)) {
    const { server: fromServerConfiguration } = appSettingGroups[group as InheritedAppSettingGroup];
    if (fromServerConfiguration && value) {
      throw new Error(
        `The server value of the ${group} app setting comes from the server configuration, so it can only be locked.`,
      );
    }
    if (locked && !(fromServerConfiguration ? fromServerConfiguration() : value)) {
      throw new Error(`The ${group} app setting is locked, but the server has no value for it.`);
    }
  }
  const organizations = await Promise.all(
    Object.entries(configuration.organizations ?? {}).map(async ([organizationId, groups]) => {
      const parsed = await parseAppSettings(groups ?? {}, `organization ${organizationId}`);
      for (const [group, { value }] of Object.entries(parsed)) {
        if (!value) {
          throw new Error(`The ${group} app setting for ${organizationId} has no value.`);
        }
      }
      return [organizationId, parsed] as const;
    }),
  );
  const rows = [
    ...toRows(null, server),
    ...organizations.flatMap(([organizationId, groups]) => toRows(organizationId, groups)),
  ];
  const db = initDB({
    host: argv.databaseHost,
    port: argv.databasePort,
    username: argv.databaseUser,
    password: argv.databasePassword,
    database: argv.databaseName,
    ssl: argv.databaseSsl,
    uri: argv.databaseUrl,
  });
  try {
    await db.transaction(async (transaction) => {
      const organizationIds = organizations.map(([organizationId]) => organizationId);
      const existing = await Organization.findAll({
        attributes: ['id'],
        where: { id: organizationIds },
        transaction,
      });
      const missing = organizationIds.filter((id) => !existing.some((o) => o.id === id));
      if (missing.length) {
        throw new Error(`Organization not found: ${missing.join(', ')}`);
      }
      await DeploymentAppSetting.destroy({ where: {}, transaction });
      await DeploymentAppSetting.bulkCreate(rows, { transaction });
    });
    logger.info(
      `Applied deployment-managed app settings: ${JSON.stringify({
        server: Object.keys(server),
        organizations: Object.fromEntries(
          organizations.map(([organizationId, groups]) => [organizationId, Object.keys(groups)]),
        ),
      })}`,
    );
  } finally {
    await db.close();
  }
}
