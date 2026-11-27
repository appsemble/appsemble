import { assertKoaCondition } from '@appsemble/node-utils';
import { type Context } from 'koa';

import { App, getAppDB } from '../../../../../models/index.js';
import { getAppOAuth2Connection } from '../../../../../utils/appLogin.js';

export async function getAppOAuth2Secret(ctx: Context): Promise<void> {
  const { appId, appOAuth2SecretId } = ctx.pathParams;
  const { AppOAuth2Secret } = await getAppDB(appId);

  const app = await App.findByPk(appId, { attributes: ['id', 'OrganizationId'] });
  assertKoaCondition(app != null, ctx, 404, 'App not found');

  const appOAuth2Secret = await AppOAuth2Secret.unscoped().findByPk(appOAuth2SecretId);
  const connection = appOAuth2Secret && (await getAppOAuth2Connection(app, appOAuth2Secret));

  assertKoaCondition(connection != null, ctx, 404, 'OAuth2 secret not found');

  const { authorizationUrl, clientId, scope } = connection;
  ctx.body = { authorizationUrl, clientId, scope };
}
