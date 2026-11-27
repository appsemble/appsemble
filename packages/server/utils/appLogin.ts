import { type Remapper } from '@appsemble/lang-sdk';
import { type AppLoginRoleMapping } from '@appsemble/types';
import { type ServerMetadata } from 'openid-client';

import { getInheritedAppSetting, type InheritedAppSettingWithSecrets } from './appSettings.js';
import { discoverOidcProvider } from './organizationOidc.js';
import { type App, type AppModels, type AppOAuth2Secret, getAppDB } from '../models/index.js';

/**
 * How an app OAuth2 secret connects to its provider.
 */
export interface AppOAuth2Connection {
  authorizationUrl: string;
  tokenUrl: string;
  userInfoUrl?: string;
  clientId: string;
  clientSecret: string;
  scope: string;
  remapper?: Remapper;
  roleMappings?: AppLoginRoleMapping[];

  /**
   * The claim which holds the groups of a user.
   */
  groupClaim?: string;

  /**
   * The inherited provider, if the secret is the app's row for it.
   */
  provider?: InheritedAppSettingWithSecrets<'login'>;
}

const metadata = new Map<string, Promise<ServerMetadata>>();

function getIssuerMetadata({
  secrets,
  value,
}: InheritedAppSettingWithSecrets<'login'>): Promise<ServerMetadata> {
  const cached = metadata.get(value.issuer);
  if (cached) {
    return cached;
  }
  const discovered = discoverOidcProvider(value.issuer, value.clientId, secrets.clientSecret).then(
    (configuration) => configuration.serverMetadata(),
  );
  metadata.set(value.issuer, discovered);
  discovered.catch(() => metadata.delete(value.issuer));
  return discovered;
}

/**
 * Get the login provider which an app inherits and uses.
 *
 * An app uses the inherited provider when it has no OAuth2 secret of its own, or when the inherited
 * provider is locked.
 *
 * @param app The app.
 * @returns The inherited provider, or `null` if the app does not use one.
 */
export async function getActiveInheritedAppLogin(
  app: Pick<App, 'id' | 'OrganizationId'>,
): Promise<InheritedAppSettingWithSecrets<'login'> | null> {
  const inherited = await getInheritedAppSetting('login', app.OrganizationId);
  if (!inherited || inherited.locked) {
    return inherited;
  }
  const { AppOAuth2Secret } = await getAppDB(app.id);
  return (await AppOAuth2Secret.count({ where: { inherited: false } })) ? null : inherited;
}

/**
 * Get how an app OAuth2 secret connects to its provider.
 *
 * The app's row for the inherited provider uses the endpoints discovered from the issuer.
 *
 * @param app The app of the secret.
 * @param secret The OAuth2 secret.
 * @returns The connection, or `null` if the app does not use the secret.
 */
export async function getAppOAuth2Connection(
  app: Pick<App, 'id' | 'OrganizationId'>,
  secret: AppOAuth2Secret,
): Promise<AppOAuth2Connection | null> {
  if (!secret.inherited) {
    const inherited = await getInheritedAppSetting('login', app.OrganizationId);
    return inherited?.locked ? null : (secret as AppOAuth2Connection);
  }
  const inherited = await getActiveInheritedAppLogin(app);
  if (!inherited) {
    return null;
  }
  const endpoints = await getIssuerMetadata(inherited);
  return {
    authorizationUrl: endpoints.authorization_endpoint!,
    tokenUrl: endpoints.token_endpoint!,
    userInfoUrl: endpoints.userinfo_endpoint,
    clientId: inherited.value.clientId,
    clientSecret: inherited.secrets.clientSecret,
    scope: inherited.value.scope,
    roleMappings: secret.roleMappings,
    groupClaim: inherited.value.groupClaim,
    provider: inherited,
  };
}

/**
 * Prepare the authorizations of an app's row for the inherited provider for a login of a subject.
 *
 * Subjects are unique per issuer, so the authorizations of another issuer are removed. A user who
 * signed in through an OAuth2 secret of the app for the same client at the same token endpoint keeps
 * the app account: the authorization moves to the row of the inherited provider.
 *
 * @param models The models of the app database.
 * @param secret The app's row for the inherited provider.
 * @param connection The connection of the inherited provider.
 * @param sub The subject which logs in.
 */
export async function adoptInheritedAppOAuth2Authorization(
  {
    AppOAuth2Authorization,
    AppOAuth2Secret,
  }: Pick<AppModels, 'AppOAuth2Authorization' | 'AppOAuth2Secret'>,
  secret: AppOAuth2Secret,
  connection: AppOAuth2Connection,
  sub: string,
): Promise<void> {
  const { issuer } = connection.provider!.value;
  if (secret.issuer !== issuer) {
    await AppOAuth2Authorization.destroy({ where: { AppOAuth2SecretId: secret.id } });
    await secret.update({ issuer });
  }
  if (await AppOAuth2Authorization.count({ where: { sub, AppOAuth2SecretId: secret.id } })) {
    return;
  }
  const sameClient = await AppOAuth2Secret.findAll({
    attributes: ['id'],
    where: { inherited: false, clientId: connection.clientId, tokenUrl: connection.tokenUrl },
  });
  const authorization = await AppOAuth2Authorization.findOne({
    attributes: ['AppOAuth2SecretId'],
    where: { sub, AppOAuth2SecretId: sameClient.map(({ id }) => id) },
  });
  if (authorization) {
    await AppOAuth2Authorization.update(
      { AppOAuth2SecretId: secret.id },
      { where: { sub, AppOAuth2SecretId: authorization.AppOAuth2SecretId } },
    );
  }
}
