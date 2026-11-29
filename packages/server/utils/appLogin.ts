import { type Configuration } from 'openid-client';
import { Op } from 'sequelize';

import { type InheritedAppSettingWithSecrets, resolveInheritedAppSetting } from './appSettings.js';
import { discoverOidcProvider } from './organizationOidc.js';
import { type App, getAppDB } from '../models/index.js';

const configurations = new Map<string, Promise<Configuration>>();

/**
 * The flow cookie of a login through the provider which an app inherits.
 *
 * @param appId The ID of the app.
 * @returns The name and path of the cookie.
 */
export function appLoginFlowCookie(appId: number): { name: string; path: string } {
  return { name: 'app-login-provider', path: `/api/apps/${appId}/login-provider` };
}

/**
 * Discover the login provider which an app inherits, using the shared outbound request policy.
 *
 * A provider reuses its successful discovery until its issuer or client changes.
 *
 * @param provider The inherited login provider.
 * @returns The discovered OpenID Connect client configuration.
 */
export function getAppLoginConfiguration({
  secrets,
  value,
}: InheritedAppSettingWithSecrets<'login'>): Promise<Configuration> {
  const key = JSON.stringify([value.issuer, value.clientId, secrets.clientSecret]);
  const cached = configurations.get(key);
  if (cached) {
    return cached;
  }
  const configuration = discoverOidcProvider(value.issuer, value.clientId, secrets.clientSecret);
  configurations.set(key, configuration);
  configuration.catch(() => configurations.delete(key));
  return configuration;
}

/**
 * Delete OAuth2 secrets of an app.
 *
 * When no OAuth2 secret remains, the app returns to the login provider it inherits. A member who
 * logged in through a deleted secret at the token endpoint of that provider gets an identity there
 * with the subject of the secret, so the member keeps the app account.
 *
 * @param app The app, loaded with its `id` and `OrganizationId`.
 * @param ids The IDs of the secrets to delete, or `undefined` to delete all of them.
 */
export async function deleteAppOAuth2Secrets(app: App, ids?: number[]): Promise<void> {
  const { AppOAuth2Authorization, AppOAuth2Identity, AppOAuth2Secret, sequelize } = await getAppDB(
    app.id,
  );
  const provider = await resolveInheritedAppSetting('login', app);
  // Discovery requests the provider, so it happens before the transaction.
  const tokenUrl =
    provider && !(ids && (await AppOAuth2Secret.count({ where: { id: { [Op.notIn]: ids } } })))
      ? (await getAppLoginConfiguration(provider)).serverMetadata().token_endpoint
      : undefined;
  await sequelize.transaction(async (transaction) => {
    const secrets = await AppOAuth2Secret.findAll({
      attributes: ['id', 'tokenUrl'],
      where: ids ? { id: ids } : {},
      transaction,
    });
    const secretIds = secrets.map(({ id }) => id);
    if (provider && tokenUrl) {
      const authorizations = await AppOAuth2Authorization.findAll({
        attributes: ['AppMemberId', 'email', 'emailVerified', 'sub'],
        where: {
          AppOAuth2SecretId: secrets
            .filter((secret) => secret.tokenUrl === tokenUrl)
            .map(({ id }) => id),
          AppMemberId: { [Op.ne]: null },
        },
        order: [['created', 'ASC']],
        transaction,
      });
      await AppOAuth2Identity.bulkCreate(
        authorizations.map(({ AppMemberId, email, emailVerified, sub }) => ({
          issuer: provider.value.issuer,
          subject: sub,
          email,
          emailVerified,
          AppMemberId,
        })),
        { ignoreDuplicates: true, transaction },
      );
    }
    await AppOAuth2Secret.destroy({ where: { id: secretIds }, transaction });
  });
}
