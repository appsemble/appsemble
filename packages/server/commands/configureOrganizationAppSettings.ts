import { readFile } from 'node:fs/promises';

import { logger } from '@appsemble/node-utils';
import { type InheritedAppSettingGroup } from '@appsemble/types';
import { Validator } from 'jsonschema';
import { Op } from 'sequelize';
import { parse } from 'yaml';
import { type Argv } from 'yargs';

import { databaseBuilder } from './builder/database.js';
import { initDB, Organization, OrganizationAppSetting } from '../models/index.js';
import { appSettingGroups } from '../utils/appSettings.js';
import { argv } from '../utils/argv.js';
import { encrypt } from '../utils/crypto.js';

export const command = 'configure-organization-app-settings';
export const description =
  'Apply the deployment-managed settings which organizations give their apps';

export function builder(yargs: Argv): Argv {
  return databaseBuilder(yargs)
    .option('config', {
      desc: 'A YAML mapping of organization IDs to their app setting groups.',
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
  const definitions = parse(await readFile(config, 'utf8')) as Record<
    string,
    Record<string, Record<string, unknown>>
  >;
  if (!definitions || typeof definitions !== 'object' || Array.isArray(definitions)) {
    throw new Error('The app settings must be a mapping of organization IDs.');
  }
  const validator = new Validator();
  const settings = await Promise.all(
    Object.entries(definitions).flatMap(([organizationId, groups]) =>
      Object.entries(groups).map(async ([group, definition]) => {
        if (!Object.hasOwn(appSettingGroups, group)) {
          throw new Error(`Unknown app setting group ${group} for ${organizationId}.`);
        }
        const { defaults, schema, secrets } = appSettingGroups[group as InheritedAppSettingGroup];
        // A property whose name ends in `File` names the file which holds the property's value.
        const setting = Object.fromEntries([
          ...Object.entries(defaults ?? {}),
          ...(await Promise.all(
            Object.entries(definition).map(async ([key, value]) =>
              key.endsWith('File')
                ? [key.slice(0, -'File'.length), (await readFile(String(value), 'utf8')).trim()]
                : [key, value],
            ),
          )),
        ]);
        const { locked = false, ...values } = setting;
        const result = validator.validate(values, schema, { throwError: false });
        if (!result.valid) {
          throw new Error(
            `Invalid ${group} app setting for ${organizationId}: ${result.errors
              .map(({ stack }) => stack)
              .join('; ')}`,
          );
        }
        const secretValues = Object.fromEntries(
          Object.entries(values).filter(([key]) => (secrets as string[]).includes(key)),
        );
        return {
          OrganizationId: organizationId,
          group,
          locked,
          value: Object.fromEntries(
            Object.entries(values).filter(([key]) => !(secrets as string[]).includes(key)),
          ),
          secrets: Object.keys(secretValues).length
            ? encrypt(JSON.stringify(secretValues), argv.aesSecret)
            : null,
        };
      }),
    ),
  );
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
        where: { id: Object.keys(definitions) },
        transaction,
      });
      const missing = Object.keys(definitions).filter(
        (id) => !organizations.some((organization) => organization.id === id),
      );
      if (missing.length) {
        throw new Error(`Organization not found: ${missing.join(', ')}`);
      }
      await OrganizationAppSetting.destroy({
        where: {
          [Op.not]: {
            [Op.or]: settings.map(({ OrganizationId, group }) => ({ OrganizationId, group })),
          },
        },
        transaction,
      });
      await OrganizationAppSetting.bulkCreate(settings, {
        updateOnDuplicate: ['value', 'secrets', 'locked', 'updated'],
        transaction,
      });
    });
    logger.info(
      `Applied deployment-managed app settings: ${JSON.stringify(
        Object.fromEntries(
          Object.entries(definitions).map(([organizationId, groups]) => [
            organizationId,
            Object.keys(groups),
          ]),
        ),
      )}`,
    );
  } finally {
    await db.close();
  }
}
