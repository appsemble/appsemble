import { readFile } from 'node:fs/promises';

import { logger } from '@appsemble/node-utils';
import { Op } from 'sequelize';
import { parse } from 'yaml';
import { type Argv } from 'yargs';

import { databaseBuilder } from './builder/database.js';
import { AppPathSetting, initDB, Organization, OrganizationAppSetting } from '../models/index.js';
import { parseAppSettings } from '../utils/appSettings.js';
import { argv } from '../utils/argv.js';
import { encrypt } from '../utils/crypto.js';

export const command = 'configure-organization-app-settings';
export const description =
  'Apply the deployment-managed settings which organizations give their apps';

export function builder(yargs: Argv): Argv {
  return databaseBuilder(yargs)
    .option('config', {
      desc: 'A YAML mapping of organization IDs, and of `<organization ID>/<app path>` keys for single apps, to their app setting groups.',
      type: 'string',
      demandOption: true,
    })
    .option('aes-secret', {
      desc: 'The key used to encrypt the secret values of app settings.',
      type: 'string',
      demandOption: true,
    });
}

export async function handler({ config }: { config: string }): Promise<void> {
  const definitions = parse(await readFile(config, 'utf8')) as Record<string, unknown>;
  if (!definitions || typeof definitions !== 'object' || Array.isArray(definitions)) {
    throw new Error('The app settings must be a mapping of organization IDs and app keys.');
  }
  const settings = (
    await Promise.all(
      Object.entries(definitions).map(async ([owner, groups]) => {
        // A key `<organization>/<path>` holds the settings of the app with that path.
        const [organizationId, path] = owner.split('/');
        return Object.entries(
          await parseAppSettings(groups ?? {}, `${path ? 'app' : 'organization'} ${owner}`),
        ).map(([group, { locked, secrets, value }]) => {
          if (!value) {
            throw new Error(`The ${group} app setting for ${owner} has no value.`);
          }
          if (path && group !== 'database') {
            throw new Error(`The app ${owner} takes only a database setting, not ${group}.`);
          }
          if (path && locked) {
            throw new Error(
              `Nothing comes below the app ${owner}, so its setting cannot be locked.`,
            );
          }
          return {
            OrganizationId: organizationId,
            path,
            group,
            locked,
            value,
            secrets: Object.keys(secrets).length
              ? encrypt(JSON.stringify(secrets), argv.aesSecret)
              : null,
          };
        });
      }),
    )
  ).flat();
  const organizationSettings = settings.filter(({ path }) => !path);
  const appSettings = settings.filter(({ path }) => path);
  const organizationIds = [
    ...new Set(Object.keys(definitions).map((owner) => owner.split('/')[0])),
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
      const organizations = await Organization.findAll({
        attributes: ['id'],
        where: { id: organizationIds },
        transaction,
      });
      const missing = organizationIds.filter(
        (id) => !organizations.some((organization) => organization.id === id),
      );
      if (missing.length) {
        throw new Error(`Organization not found: ${missing.join(', ')}`);
      }
      await OrganizationAppSetting.destroy({
        where: {
          [Op.not]: {
            [Op.or]: organizationSettings.map(({ OrganizationId, group }) => ({
              OrganizationId,
              group,
            })),
          },
        },
        transaction,
      });
      await OrganizationAppSetting.bulkCreate(organizationSettings, {
        updateOnDuplicate: ['value', 'secrets', 'locked', 'updated'],
        transaction,
      });
      await AppPathSetting.destroy({
        where: {
          [Op.not]: {
            [Op.or]: appSettings.map(({ OrganizationId, group, path }) => ({
              OrganizationId,
              path,
              group,
            })),
          },
        },
        transaction,
      });
      await AppPathSetting.bulkCreate(appSettings, {
        updateOnDuplicate: ['value', 'secrets', 'updated'],
        transaction,
      });
    });
    logger.info(
      `Applied deployment-managed app settings: ${JSON.stringify(
        Object.fromEntries(
          Object.entries(definitions).map(([organizationId, groups]) => [
            organizationId,
            Object.keys(groups ?? {}),
          ]),
        ),
      )}`,
    );
  } finally {
    await db.close();
  }
}
