import { readFile } from 'node:fs/promises';

import {
  type AppSetting,
  type InheritedAppSettingGroup,
  type InheritedAppSettings,
} from '@appsemble/types';
import addrs, { type ParsedMailbox } from 'email-addresses';
import { type Schema, Validator } from 'jsonschema';
import { type Transaction } from 'sequelize';
import { parse } from 'yaml';

import { argv } from './argv.js';
import { decrypt } from './crypto.js';
import { type App, OrganizationAppSetting } from '../models/index.js';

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
 * A setting group of one level of an app settings file.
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
   * The server value, for a group whose server value comes from the server configuration. The app
   * settings file can then only lock it.
   */
  server?: () => AppSettingValue<G> | null;

  /**
   * Read the app's own value.
   *
   * @param app The app, loaded with the attributes which hold the value.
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
    app: ({ emailHost, emailPassword, emailPort, emailSecure, emailUser }) =>
      emailHost
        ? {
            value: {
              host: emailHost,
              port: emailPort,
              secure: emailSecure,
              ...(emailUser ? { user: emailUser } : {}),
            },
            secrets: emailPassword?.length
              ? { password: decrypt(emailPassword, argv.aesSecret) }
              : {},
          }
        : null,
  },
};

const validator = new Validator();

/**
 * Parse the setting groups of one level of an app settings file.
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

let serverAppSettings: ParsedAppSettings = {};

/**
 * Read the server level of the app settings.
 *
 * @param path The app settings file of the server, if it has one. It holds the setting groups of
 *   one level, like one organization of `configure-organization-app-settings`.
 */
export async function loadServerAppSettings(path?: string): Promise<void> {
  const groups = path
    ? await parseAppSettings(parse(await readFile(path, 'utf8')), 'the server')
    : {};
  for (const [group, { locked, value }] of Object.entries(groups)) {
    const { server } = appSettingGroups[group as InheritedAppSettingGroup];
    if (server && value) {
      throw new Error(
        `The server value of the ${group} app setting comes from the server configuration, so the app settings file can only lock it.`,
      );
    }
    if (locked && !(server ? server() : value)) {
      throw new Error(`The ${group} app setting is locked, but the server has no value for it.`);
    }
  }
  serverAppSettings = groups;
}

function getServerAppSetting<G extends InheritedAppSettingGroup>(
  group: G,
): (AppSettingValue<G> & { locked: boolean }) | null {
  const setting = serverAppSettings[group] as ParsedAppSetting<G> | undefined;
  const { server } = appSettingGroups[group];
  const value = server
    ? server()
    : setting?.value && { value: setting.value, secrets: setting.secrets };
  return value ? { ...value, locked: Boolean(setting?.locked) } : null;
}

/**
 * Resolve the value which an app uses for a setting group.
 *
 * A level replaces the whole group, so all values of a group always come from the same level. A
 * locked server value wins, then a locked organization value, then the app's own value, then the
 * organization's, then the server's. A locked level ignores the app's own value without removing
 * it, so the app uses it again once the level is unlocked.
 *
 * @param group The setting group.
 * @param app The app, loaded with its `OrganizationId` and the attributes which hold its own value.
 * @param transaction The transaction to read the organization value in.
 * @returns The value the app uses, or `null` if no level has one.
 */
export async function resolveAppSetting<G extends InheritedAppSettingGroup>(
  group: G,
  app: App,
  transaction?: Transaction | null,
): Promise<AppSettingWithSecrets<G> | null> {
  const server = getServerAppSetting(group);
  if (server?.locked) {
    return { source: 'server', ...server };
  }
  const row = await OrganizationAppSetting.findOne({
    attributes: ['value', 'secrets', 'locked'],
    where: { OrganizationId: app.OrganizationId, group },
    transaction,
  });
  const organization: AppSettingWithSecrets<G> | null = row && {
    source: 'organization',
    value: row.value as unknown as InheritedAppSettings[G],
    secrets: row.secrets ? JSON.parse(decrypt(row.secrets, argv.aesSecret)) : {},
    locked: row.locked,
  };
  if (organization?.locked) {
    return organization;
  }
  const own = appSettingGroups[group].app(app);
  if (own) {
    return { source: 'app', ...own, locked: false };
  }
  return organization ?? (server && { source: 'server', ...server });
}
