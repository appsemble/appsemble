import {
  type InheritedAppSetting,
  type InheritedAppSettingGroup,
  type InheritedAppSettings,
} from '@appsemble/types';
import { type Schema } from 'jsonschema';

import { argv } from './argv.js';
import { decrypt } from './crypto.js';
import { OrganizationAppSetting } from '../models/index.js';

/**
 * The secret values of the app setting groups. They never leave the server.
 */
export interface AppSettingSecrets {
  email: { password?: string };
  login: { clientSecret: string };
}

/**
 * The value an app inherits for a setting group, secrets included.
 */
export interface InheritedAppSettingWithSecrets<
  G extends InheritedAppSettingGroup,
> extends InheritedAppSetting<G> {
  secrets: AppSettingSecrets[G];
}

interface AppSettingGroupDefinition<G extends InheritedAppSettingGroup> {
  /**
   * The JSON schema of an organization value, secrets included.
   */
  schema: Schema;

  /**
   * The properties of an organization value which are stored encrypted.
   */
  secrets: (keyof AppSettingSecrets[G])[];

  /**
   * The values of the optional properties which a level leaves out.
   */
  defaults?: Partial<InheritedAppSettings[G]>;

  /**
   * The server default, if the server has one.
   */
  server: () => Omit<InheritedAppSettingWithSecrets<G>, 'source'> | null;
}

const loginDefaults = { icon: 'user', scope: 'openid email profile', groupClaim: 'groups' };

export const appSettingGroups: {
  [G in InheritedAppSettingGroup]: AppSettingGroupDefinition<G>;
} = {
  email: {
    schema: {
      type: 'object',
      required: ['host', 'port', 'secure', 'user', 'password'],
      additionalProperties: false,
      properties: {
        host: { type: 'string', minLength: 1 },
        port: { type: 'integer', minimum: 1, maximum: 65_535 },
        secure: { type: 'boolean' },
        user: { type: 'string', minLength: 1 },
        password: { type: 'string', minLength: 1 },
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
            },
            secrets: argv.smtpPass ? { password: argv.smtpPass } : {},
            locked: Boolean(argv.appEmailLocked),
          }
        : null,
  },
  login: {
    schema: {
      type: 'object',
      required: ['issuer', 'clientId', 'clientSecret', 'name'],
      additionalProperties: false,
      properties: {
        issuer: { type: 'string', format: 'uri' },
        clientId: { type: 'string', minLength: 1 },
        clientSecret: { type: 'string', minLength: 1 },
        name: { type: 'string', minLength: 1 },
        icon: { type: 'string', minLength: 1 },
        scope: { type: 'string', pattern: '(^|\\s)openid(\\s|$)' },
        groupClaim: { type: 'string', minLength: 1 },
      },
    },
    secrets: ['clientSecret'],
    defaults: loginDefaults,
    server: () =>
      argv.appLoginIssuer
        ? {
            value: {
              issuer: argv.appLoginIssuer,
              clientId: argv.appLoginClientId!,
              name: argv.appLoginName!,
              icon: argv.appLoginIcon || loginDefaults.icon,
              scope: argv.appLoginScope || loginDefaults.scope,
              groupClaim: argv.appLoginGroupClaim || loginDefaults.groupClaim,
            },
            secrets: { clientSecret: argv.appLoginClientSecret! },
            locked: Boolean(argv.appLoginLocked),
          }
        : null,
  },
};

/**
 * Get the value which the apps of an organization inherit for a setting group.
 *
 * An app uses it unless the app has its own value and the inherited value is not locked. A level
 * replaces the whole group, so all values of a group always come from the same level. A locked
 * level cannot be replaced by a lower level.
 *
 * @param group The setting group.
 * @param organizationId The ID of the organization.
 * @returns A locked server default, else the organization's value, else the server default, else
 *   `null`.
 */
export async function getInheritedAppSetting<G extends InheritedAppSettingGroup>(
  group: G,
  organizationId: string,
): Promise<InheritedAppSettingWithSecrets<G> | null> {
  const server = appSettingGroups[group].server();
  if (server?.locked) {
    return { source: 'server', ...server };
  }
  const setting = await OrganizationAppSetting.findOne({
    attributes: ['value', 'secrets', 'locked'],
    where: { OrganizationId: organizationId, group },
  });
  if (setting) {
    return {
      source: 'organization',
      value: setting.value as unknown as InheritedAppSettings[G],
      secrets: setting.secrets ? JSON.parse(decrypt(setting.secrets, argv.aesSecret)) : {},
      locked: setting.locked,
    };
  }
  return server && { source: 'server', ...server };
}
