import { readFile } from 'node:fs/promises';

import { logger } from '@appsemble/node-utils';
import { type InheritedAppSettingGroup } from '@appsemble/types';
import { normalized } from '@appsemble/utils';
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
  'Apply the deployment-managed app settings of the server, of organizations and of single apps';

export function builder(yargs: Argv): Argv {
  return databaseBuilder(yargs)
    .option('config', {
      desc: 'A YAML file with the app setting groups of the server, of organizations by ID, and of single apps by `<organization ID>/<app path>`.',
      type: 'string',
      demandOption: true,
    })
    .option('aes-secret', {
      desc: 'The key used to encrypt the secret values of app settings.',
      type: 'string',
      demandOption: true,
    });
}

/**
 * Check that a locked login provider trusts verified email addresses.
 *
 * A locked login provider turns off the other login methods of its apps. A member whose account
 * comes from another login method can then no longer link it, so the provider has to find members
 * by their verified email address.
 *
 * @param groups The setting groups of one level.
 * @param level The level in error messages, such as `organization example`.
 */
function assertLockedLoginTrustsEmail(groups: ParsedAppSettings, level: string): void {
  if (groups.login?.locked && !groups.login.value?.trustEmail) {
    throw new Error(
      `The login app setting of ${level} is locked, so it needs trustEmail: true. A lock turns off the other login methods through which app members link their accounts.`,
    );
  }
}

function toRows(
  OrganizationId: string | null,
  groups: ParsedAppSettings,
  path: string | null = null,
): Pick<
  DeploymentAppSetting,
  'group' | 'locked' | 'OrganizationId' | 'path' | 'secrets' | 'value'
>[] {
  return Object.entries(groups).map(([group, { locked, secrets, value }]) => ({
    OrganizationId,
    path,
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
    apps?: Record<string, unknown>;
  };
  if (
    !configuration ||
    typeof configuration !== 'object' ||
    Array.isArray(configuration) ||
    Object.keys(configuration).some((key) => !['server', 'organizations', 'apps'].includes(key))
  ) {
    throw new Error('The app settings must be a mapping of `server`, `organizations` and `apps`.');
  }
  const server = await parseAppSettings(configuration.server ?? {}, 'the server');
  assertLockedLoginTrustsEmail(server, 'the server');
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
      assertLockedLoginTrustsEmail(parsed, `organization ${organizationId}`);
      for (const [group, { value }] of Object.entries(parsed)) {
        if (!value) {
          throw new Error(`The ${group} app setting for ${organizationId} has no value.`);
        }
      }
      return [organizationId, parsed] as const;
    }),
  );
  // The app which gets a path in an organization when it is created gets the database server of
  // its key, nothing else.
  const apps = await Promise.all(
    Object.entries(configuration.apps ?? {}).map(async ([key, groups]) => {
      const [organizationId, path, ...rest] = key.split('/');
      if (rest.length || !normalized.test(path ?? '')) {
        throw new Error(`The app key ${key} must be \`<organization ID>/<app path>\`.`);
      }
      const parsed = await parseAppSettings(groups ?? {}, `app ${key}`);
      for (const [group, { locked, value }] of Object.entries(parsed)) {
        if (group !== 'database') {
          throw new Error(`The app ${key} takes only a database setting, not ${group}.`);
        }
        if (!value || locked) {
          throw new Error(`The database app setting for ${key} needs a value and no lock.`);
        }
      }
      return [organizationId, path, parsed] as const;
    }),
  );
  const rows = [
    ...toRows(null, server),
    ...organizations.flatMap(([organizationId, groups]) => toRows(organizationId, groups)),
    ...apps.flatMap(([organizationId, path, groups]) => toRows(organizationId, groups, path)),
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
      const organizationIds = [
        ...new Set([...organizations, ...apps].map(([organizationId]) => organizationId)),
      ];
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
        apps: Object.fromEntries(
          apps.map(([organizationId, path, groups]) => [
            `${organizationId}/${path}`,
            Object.keys(groups),
          ]),
        ),
      })}`,
    );
  } finally {
    await db.close();
  }
}
