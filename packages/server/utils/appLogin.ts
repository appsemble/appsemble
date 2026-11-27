import { type Remapper } from '@appsemble/lang-sdk';
import { type AppLoginProvider, type AppLoginRoleMapping } from '@appsemble/types';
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
 * Move authorizations of the app's OAuth2 secrets to the app's row for the inherited provider.
 *
 * Subjects are unique per issuer, so the row's authorizations are removed when the issuer of the
 * inherited provider changes. A user who logged in through an OAuth2 secret of the app for the same
 * client at the same token endpoint has the same subject at the inherited provider, so the
 * authorization moves and the user keeps the app account.
 *
 * @param models The models of the app database.
 * @param provider The inherited provider.
 * @param tokenUrl The token endpoint of the inherited provider.
 * @param from Which authorizations of the app's OAuth2 secrets may move.
 */
async function moveToInheritedAppOAuth2Secret(
  {
    AppOAuth2Authorization,
    AppOAuth2Secret,
  }: Pick<AppModels, 'AppOAuth2Authorization' | 'AppOAuth2Secret'>,
  { clientId, issuer }: AppLoginProvider,
  tokenUrl: string,
  from: { secretIds?: number[]; sub?: string },
): Promise<void> {
  await AppOAuth2Secret.sequelize!.transaction(async (transaction) => {
    const secret = (await AppOAuth2Secret.findOne({
      attributes: ['id', 'issuer'],
      where: { inherited: true },
      lock: transaction.LOCK.UPDATE,
      transaction,
    }))!;
    if (secret.issuer !== issuer) {
      await AppOAuth2Authorization.destroy({
        where: { AppOAuth2SecretId: secret.id },
        transaction,
      });
      await secret.update({ issuer }, { transaction });
    }
    const sameClient = await AppOAuth2Secret.findAll({
      attributes: ['id'],
      where: {
        inherited: false,
        clientId,
        tokenUrl,
        ...(from.secretIds ? { id: from.secretIds } : {}),
      },
      transaction,
    });
    const subs = new Set(
      (
        await AppOAuth2Authorization.findAll({
          attributes: ['sub'],
          where: { AppOAuth2SecretId: secret.id },
          transaction,
        })
      ).map(({ sub }) => sub),
    );
    const authorizations = await AppOAuth2Authorization.findAll({
      attributes: ['sub', 'AppOAuth2SecretId'],
      where: {
        AppOAuth2SecretId: sameClient.map(({ id }) => id),
        ...(from.sub ? { sub: from.sub } : {}),
      },
      transaction,
    });
    for (const { AppOAuth2SecretId, sub } of authorizations) {
      if (!subs.has(sub)) {
        subs.add(sub);
        await AppOAuth2Authorization.update(
          { AppOAuth2SecretId: secret.id },
          { where: { sub, AppOAuth2SecretId }, transaction },
        );
      }
    }
  });
}

/**
 * Prepare the app's row for the inherited provider for a login of a subject.
 *
 * @param models The models of the app database.
 * @param connection The connection of the inherited provider.
 * @param sub The subject which logs in.
 */
export async function adoptInheritedAppOAuth2Authorization(
  models: Pick<AppModels, 'AppOAuth2Authorization' | 'AppOAuth2Secret'>,
  connection: AppOAuth2Connection,
  sub: string,
): Promise<void> {
  await moveToInheritedAppOAuth2Secret(models, connection.provider!.value, connection.tokenUrl, {
    sub,
  });
}

/**
 * Keep the app accounts of users of OAuth2 secrets which are about to be deleted.
 *
 * @param app The app of the secrets.
 * @param models The models of the app database.
 * @param secretIds The IDs of the secrets which are about to be deleted.
 */
export async function keepInheritedAppOAuth2Authorizations(
  app: Pick<App, 'OrganizationId'>,
  models: Pick<AppModels, 'AppOAuth2Authorization' | 'AppOAuth2Secret'>,
  secretIds: number[],
): Promise<void> {
  const provider = await getInheritedAppSetting('login', app.OrganizationId);
  if (provider) {
    const endpoints = await getIssuerMetadata(provider);
    await moveToInheritedAppOAuth2Secret(models, provider.value, endpoints.token_endpoint!, {
      secretIds,
    });
  }
}
