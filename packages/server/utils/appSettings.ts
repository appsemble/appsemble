import { readFile } from 'node:fs/promises';

import {
  type InheritedAppSetting,
  type InheritedAppSettingGroup,
  type InheritedAppSettings,
  type OwnAppSettings,
} from '@appsemble/types';
import addrs, { type ParsedMailbox } from 'email-addresses';
import { type Schema, Validator } from 'jsonschema';
import { Op, type Transaction } from 'sequelize';
import { type Promisable } from 'type-fest';

import { argv } from './argv.js';
import { decrypt } from './crypto.js';
import { isSecretIncomplete } from './secrets.js';
import { App, DeploymentAppSetting, getAppDB } from '../models/index.js';

/**
 * The secret values of the app setting groups. They never leave the server.
 */
export interface AppSettingSecrets {
  database: { password: string };
  email: { user?: string; password?: string };
  login: { clientSecret: string };
  sentry: Record<never, never>;
}

/**
 * The value of a setting group at one level, secrets included.
 */
export interface AppSettingValue<G extends InheritedAppSettingGroup> {
  value: InheritedAppSettings[G];
  secrets: AppSettingSecrets[G];
}

/**
 * The value an app inherits for a setting group, secrets included.
 */
export interface InheritedAppSettingWithSecrets<G extends InheritedAppSettingGroup>
  extends AppSettingValue<G>, InheritedAppSetting<G> {}

/**
 * The app's own value of a setting group, secrets included.
 */
interface OwnAppSettingValue<G extends InheritedAppSettingGroup> {
  value: OwnAppSettings[G];
  secrets: Partial<AppSettingSecrets[G]>;
}

/**
 * The value an app uses for a setting group, secrets included.
 */
export type AppSettingWithSecrets<G extends InheritedAppSettingGroup> =
  InheritedAppSettingWithSecrets<G> | (OwnAppSettingValue<G> & { source: 'app'; locked: false });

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
   * The values of the optional properties which a value leaves out.
   */
  defaults?: Partial<InheritedAppSettings[G]>;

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
  app: (app: App) => Promisable<OwnAppSettingValue<G> | null>;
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
    // Apps never choose their database server. The deployment configuration may give one to the
    // path of a new app, which resolveAppSetting takes as the app's value.
    attributes: [],
    app: () => null,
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
              ...(argv.smtpFrom
                ? { from: (addrs.parseOneAddress(argv.smtpFrom) as ParsedMailbox | null)?.address }
                : {}),
            },
            // The user of the installation's SMTP server is a credential, like its password.
            secrets: {
              ...(argv.smtpUser ? { user: argv.smtpUser } : {}),
              ...(argv.smtpPass ? { password: argv.smtpPass } : {}),
            },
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
  login: {
    schema: {
      type: 'object',
      required: [
        'issuer',
        'clientId',
        'clientSecret',
        'name',
        'icon',
        'scope',
        'groupClaim',
        'trustEmail',
      ],
      additionalProperties: false,
      properties: {
        issuer: { type: 'string', format: 'uri' },
        clientId: { type: 'string', minLength: 1 },
        clientSecret: { type: 'string', minLength: 1 },
        name: { type: 'string', minLength: 1 },
        icon: { type: 'string', minLength: 1 },
        scope: { type: 'string', pattern: '(^|\\s)openid(\\s|$)' },
        groupClaim: { type: 'string', minLength: 1 },
        trustEmail: { type: 'boolean' },
      },
    },
    secrets: ['clientSecret'],
    defaults: {
      icon: 'user',
      scope: 'openid email profile',
      groupClaim: 'groups',
      trustEmail: false,
    },
    attributes: ['id'],
    async app({ id }) {
      const { AppOAuth2Secret } = await getAppDB(id);
      const secrets = (
        await AppOAuth2Secret.findAll({
          attributes: ['clientSecret', 'icon', 'id', 'name'],
          order: [['id', 'ASC']],
        })
      ).filter(({ clientSecret }) => !isSecretIncomplete(clientSecret));
      return secrets.length
        ? {
            value: secrets.map(({ icon, id: secretId, name }) => ({ icon, id: secretId, name })),
            secrets: {},
          }
        : null;
    },
  },
  sentry: {
    schema: {
      type: 'object',
      required: ['dsn'],
      additionalProperties: false,
      properties: {
        dsn: { type: 'string', pattern: String.raw`^https?://[^\s/@]+@[^\s/]+/([^\s?#]*/)?\d+/?$` },
        environment: { type: 'string', minLength: 1 },
      },
    },
    secrets: [],
    attributes: ['sentryDsn', 'sentryEnvironment'],
    app: ({ sentryDsn, sentryEnvironment }) =>
      sentryDsn
        ? {
            value: {
              dsn: sentryDsn,
              ...(sentryEnvironment ? { environment: sentryEnvironment } : {}),
            },
            secrets: {},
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
 * `passwordFile` for `password`. A value gets the defaults of the properties it leaves out.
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
          const { defaults, schema, secrets } = appSettingGroups[group as InheritedAppSettingGroup];
          const definition = setting?.value;
          const value =
            definition && typeof definition === 'object'
              ? Object.fromEntries([
                  ...Object.entries(defaults ?? {}),
                  ...(await Promise.all(
                    Object.entries(definition).map(async ([key, property]) =>
                      key.endsWith('File')
                        ? [
                            key.slice(0, -'File'.length),
                            (await readFile(String(property), 'utf8')).trim(),
                          ]
                        : [key, property],
                    ),
                  )),
                ])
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
 * Resolve the value which the apps of an organization inherit for a setting group, ignoring the
 * own values of apps.
 *
 * A level replaces the whole group, so all values of a group always come from the same level. A
 * locked server value wins, then the organization's value, then the server's.
 *
 * @param group The setting group.
 * @param organizationId The ID of the organization of the apps.
 * @param transaction The transaction to read the deployment values in.
 * @returns The value the apps inherit, or `null` if no level has one.
 */
export async function resolveOrganizationAppSetting<G extends InheritedAppSettingGroup>(
  group: G,
  organizationId: string,
  transaction?: Transaction | null,
): Promise<InheritedAppSettingWithSecrets<G> | null> {
  const definition = appSettingGroups[group];
  const rows = await DeploymentAppSetting.findAll({
    attributes: ['OrganizationId', 'value', 'secrets', 'locked'],
    where: { group, OrganizationId: { [Op.or]: [null, organizationId] }, path: null },
    transaction,
  });
  const read = ({ secrets, value }: DeploymentAppSetting): AppSettingValue<G> => ({
    value: value as unknown as InheritedAppSettings[G],
    secrets: secrets ? JSON.parse(decrypt(secrets, argv.aesSecret)) : {},
  });
  const serverRow = rows.find(({ OrganizationId }) => !OrganizationId);
  const organizationRow = rows.find(({ OrganizationId }) => OrganizationId);
  const serverValue = definition.server
    ? definition.server()
    : serverRow?.value
      ? read(serverRow)
      : null;
  const server: InheritedAppSettingWithSecrets<G> | null = serverValue && {
    source: 'server',
    ...serverValue,
    locked: Boolean(serverRow?.locked),
  };
  if (server?.locked || !organizationRow) {
    return server;
  }
  return { source: 'organization', ...read(organizationRow), locked: organizationRow.locked };
}

/**
 * Resolve the value which an app inherits for a setting group, ignoring the app's own value.
 *
 * @param group The setting group.
 * @param appId The ID of the app.
 * @returns The value the app inherits, or `null` if no level has one.
 */
export async function resolveInheritedAppSetting<G extends InheritedAppSettingGroup>(
  group: G,
  appId: number,
): Promise<InheritedAppSettingWithSecrets<G> | null> {
  const { OrganizationId } = await App.findByPk(appId, {
    attributes: ['OrganizationId'],
    rejectOnEmpty: true,
  });
  return resolveOrganizationAppSetting(group, OrganizationId);
}

/**
 * Resolve the value which an app uses for a setting group.
 *
 * A locked server value wins, then a locked organization value, then the app's own value, then the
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
  const inherited = await resolveOrganizationAppSetting(group, app.OrganizationId, transaction);
  if (inherited?.locked) {
    return inherited;
  }
  const own = await definition.app(app);
  if (own) {
    return { source: 'app', ...own, locked: false };
  }
  const pathRow =
    app.path &&
    (await DeploymentAppSetting.findOne({
      attributes: ['value', 'secrets'],
      where: { group, OrganizationId: app.OrganizationId, path: app.path },
      transaction,
    }));
  return pathRow
    ? {
        source: 'app',
        value: pathRow.value as unknown as OwnAppSettings[G],
        secrets: pathRow.secrets ? JSON.parse(decrypt(pathRow.secrets, argv.aesSecret)) : {},
        locked: false,
      }
    : inherited;
}
