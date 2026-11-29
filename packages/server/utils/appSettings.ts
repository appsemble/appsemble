import { readFile } from 'node:fs/promises';

import {
  type AppSetting,
  type InheritedAppSettingGroup,
  type InheritedAppSettings,
} from '@appsemble/types';
import addrs, { type ParsedMailbox } from 'email-addresses';
import { type Schema, Validator } from 'jsonschema';
import { Op, type Transaction } from 'sequelize';

import { argv } from './argv.js';
import { decrypt } from './crypto.js';
import { App, DeploymentAppSetting } from '../models/index.js';

/**
 * The secret values of the app setting groups. They never leave the server.
 */
export interface AppSettingSecrets {
  database: { password: string };
  email: { password?: string };
}

/**
 * The value of a setting group at one level, secrets included.
 */
export interface AppSettingValue<G extends InheritedAppSettingGroup> {
  value: InheritedAppSettings[G];
  secrets: AppSettingSecrets[G];
}

/**
 * The value an app uses for a setting group, secrets included.
 */
export interface AppSettingWithSecrets<G extends InheritedAppSettingGroup>
  extends AppSetting<G>, AppSettingValue<G> {}

/**
 * A setting group of one level of the deployment configuration.
 */
export interface ParsedAppSetting<G extends InheritedAppSettingGroup> {
  value?: InheritedAppSettings[G];
  secrets: AppSettingSecrets[G];
  locked: boolean;
}

export type ParsedAppSettings = { [G in InheritedAppSettingGroup]?: ParsedAppSetting<G> };

interface AppSettingGroupDefinition<G extends InheritedAppSettingGroup> {
  /**
   * The JSON schema of a value, secrets included.
   */
  schema: Schema;

  /**
   * The properties of a value which are secret.
   */
  secrets: (keyof AppSettingSecrets[G])[];

  /**
   * The server value, for a group whose server value comes from the server configuration. The
   * deployment configuration can then only lock it.
   */
  server?: () => AppSettingValue<G> | null;

  /**
   * The attributes of an app which hold its own value.
   */
  attributes: (keyof App)[];

  /**
   * Read the app's own value.
   *
   * @param app The app, loaded with `attributes`.
   * @returns The app's own value, or `null` if the app has no usable value.
   */
  app: (app: App) => AppSettingValue<G> | null;
}

export const appSettingGroups: {
  [G in InheritedAppSettingGroup]: AppSettingGroupDefinition<G>;
} = {
  database: {
    schema: {
      type: 'object',
      required: ['host', 'port', 'user', 'password', 'ssl'],
      additionalProperties: false,
      properties: {
        host: { type: 'string', minLength: 1 },
        port: { type: 'integer', minimum: 1, maximum: 65_535 },
        user: { type: 'string', minLength: 1 },
        password: { type: 'string', minLength: 1 },
        ssl: { type: 'boolean' },
      },
    },
    secrets: ['password'],
    server: () => ({
      value: {
        host: argv.databaseHost,
        port: argv.databasePort,
        user: argv.databaseUser,
        ssl: Boolean(argv.databaseSsl),
      },
      secrets: { password: argv.databasePassword },
    }),
    attributes: ['dbHost', 'dbPassword', 'dbPort', 'dbSsl', 'dbUser'],
    // The connection which the app records for its database.
    app: ({ dbHost, dbPassword, dbPort, dbSsl, dbUser }) =>
      dbHost
        ? {
            value: {
              host: dbHost,
              port: dbPort,
              user: dbUser,
              ssl: dbSsl ?? Boolean(argv.databaseSsl),
            },
            secrets: { password: decrypt(dbPassword, argv.aesSecret) },
          }
        : null,
  },
  email: {
    schema: {
      type: 'object',
      required: ['host', 'port', 'secure'],
      anyOf: [{ required: ['user'] }, { required: ['from'] }],
      dependencies: { user: ['password'], password: ['user'] },
      additionalProperties: false,
      properties: {
        host: { type: 'string', minLength: 1 },
        port: { type: 'integer', minimum: 1, maximum: 65_535 },
        secure: { type: 'boolean' },
        user: { type: 'string', minLength: 1 },
        password: { type: 'string', minLength: 1 },
        from: { type: 'string', format: 'email' },
        name: { type: 'string', minLength: 1 },
      },
    },
    secrets: ['password'],
    server: () =>
      argv.smtpHost
        ? {
            value: {
              host: argv.smtpHost,
              port: argv.smtpPort || (argv.smtpSecure ? 465 : 587),
              secure: Boolean(argv.smtpSecure),
              ...(argv.smtpUser ? { user: argv.smtpUser } : {}),
              ...(argv.smtpFrom
                ? { from: (addrs.parseOneAddress(argv.smtpFrom) as ParsedMailbox).address }
                : {}),
            },
            secrets: argv.smtpPass ? { password: argv.smtpPass } : {},
          }
        : null,
    attributes: ['emailHost', 'emailPassword', 'emailPort', 'emailSecure', 'emailUser'],
    app: ({ emailHost, emailPassword, emailPort, emailSecure, emailUser }) =>
      emailHost && emailUser && emailPassword?.length
        ? {
            value: { host: emailHost, port: emailPort, secure: emailSecure, user: emailUser },
            secrets: { password: decrypt(emailPassword, argv.aesSecret) },
          }
        : null,
  },
};

const validator = new Validator();

/**
 * Parse the setting groups of one level of the deployment configuration.
 *
 * Each group is a mapping of an optional `value` and an optional `locked`. A property of a value
 * whose name ends in `File` names the file which holds the property without the suffix, such as
 * `passwordFile` for `password`.
 *
 * @param groups The setting groups as parsed from YAML.
 * @param level The level of the groups in error messages, such as `organization example`.
 * @returns The groups, with the secrets of each value apart.
 */
export async function parseAppSettings(groups: unknown, level: string): Promise<ParsedAppSettings> {
  if (!groups || typeof groups !== 'object' || Array.isArray(groups)) {
    throw new Error(`The app settings of ${level} must be a mapping of setting groups.`);
  }
  return Object.fromEntries(
    await Promise.all(
      Object.entries(groups as Record<string, { value?: unknown; locked?: boolean } | null>).map(
        async ([group, setting]) => {
          if (!Object.hasOwn(appSettingGroups, group)) {
            throw new Error(`Unknown app setting group ${group} for ${level}.`);
          }
          const { schema, secrets } = appSettingGroups[group as InheritedAppSettingGroup];
          const definition = setting?.value;
          const value =
            definition && typeof definition === 'object'
              ? Object.fromEntries(
                  await Promise.all(
                    Object.entries(definition).map(async ([key, property]) =>
                      key.endsWith('File')
                        ? [
                            key.slice(0, -'File'.length),
                            (await readFile(String(property), 'utf8')).trim(),
                          ]
                        : [key, property],
                    ),
                  ),
                )
              : definition;
          const result = validator.validate(
            { ...setting, value },
            {
              type: 'object',
              additionalProperties: false,
              properties: { value: schema, locked: { type: 'boolean' } },
            },
          );
          if (!result.valid) {
            throw new Error(
              `Invalid ${group} app setting for ${level}: ${result.errors
                .map(({ stack }) => stack)
                .join('; ')}`,
            );
          }
          const isSecret = ([key]: [string, unknown]): boolean =>
            (secrets as string[]).includes(key);
          return [
            group,
            {
              ...(value
                ? { value: Object.fromEntries(Object.entries(value).filter((e) => !isSecret(e))) }
                : {}),
              secrets: Object.fromEntries(Object.entries(value ?? {}).filter(isSecret)),
              locked: Boolean(setting?.locked),
            },
          ];
        },
      ),
    ),
  );
}

/**
 * Resolve the value which an app uses for a setting group.
 *
 * A level replaces the whole group, so all values of a group always come from the same level. A
 * locked server value wins, then a locked organization value, then the app's own value, then the
 * value which the deployment configuration gives the app's path, then the organization's, then the
 * server's. A locked level ignores the app's own value without removing it, so the app uses it
 * again once the level is unlocked.
 *
 * @param group The setting group.
 * @param appId The ID of the app.
 * @param transaction The transaction to read the app and the deployment values in.
 * @returns The value the app uses, or `null` if no level has one.
 */
export async function resolveAppSetting<G extends InheritedAppSettingGroup>(
  group: G,
  appId: number,
  transaction?: Transaction | null,
): Promise<AppSettingWithSecrets<G> | null> {
  const definition = appSettingGroups[group];
  // A soft-deleted app keeps its settings, such as the database server it was created with.
  const app = await App.findByPk(appId, {
    attributes: ['OrganizationId', 'path', ...definition.attributes],
    paranoid: false,
    rejectOnEmpty: true,
    transaction,
  });
  const rows = await DeploymentAppSetting.findAll({
    attributes: ['OrganizationId', 'path', 'value', 'secrets', 'locked'],
    where: {
      group,
      [Op.or]: [
        { OrganizationId: null },
        { OrganizationId: app.OrganizationId, path: { [Op.or]: [null, app.path] } },
      ],
    },
    transaction,
  });
  const read = ({ secrets, value }: DeploymentAppSetting): AppSettingValue<G> => ({
    value: value as unknown as InheritedAppSettings[G],
    secrets: secrets ? JSON.parse(decrypt(secrets, argv.aesSecret)) : {},
  });
  const serverRow = rows.find(({ OrganizationId }) => !OrganizationId);
  const organizationRow = rows.find(({ OrganizationId, path }) => OrganizationId && !path);
  const pathRow = rows.find(({ path }) => path);
  const serverValue = definition.server
    ? definition.server()
    : serverRow?.value
      ? read(serverRow)
      : null;
  const server: AppSettingWithSecrets<G> | null = serverValue && {
    source: 'server',
    ...serverValue,
    locked: Boolean(serverRow?.locked),
  };
  if (server?.locked) {
    return server;
  }
  const organization: AppSettingWithSecrets<G> | null = organizationRow
    ? { source: 'organization', ...read(organizationRow), locked: organizationRow.locked }
    : null;
  if (organization?.locked) {
    return organization;
  }
  const own = definition.app(app) ?? (pathRow && read(pathRow));
  if (own) {
    return { source: 'app', ...own, locked: false };
  }
  return organization ?? server;
}
