import { assertKoaCondition } from '@appsemble/node-utils';
import { type Context } from 'koa';

import { App } from '../../../../../models/index.js';
import { appLoginFlowCookie, getAppLoginConfiguration } from '../../../../../utils/appLogin.js';
import { resolveAppSetting } from '../../../../../utils/appSettings.js';
import { startOidcAuthorization } from '../../../../../utils/organizationOidc.js';

export async function startAppLoginProviderLogin(ctx: Context): Promise<void> {
  const { appId } = ctx.pathParams;

  const app = await App.findByPk(appId, { attributes: ['id', 'OrganizationId'] });
  assertKoaCondition(app != null, ctx, 404, 'App not found');

  const provider = await resolveAppSetting('login', app);
  assertKoaCondition(
    provider != null && provider.source !== 'app',
    ctx,
    404,
    'The app does not log in through an inherited login provider',
  );

  ctx.body = {
    authorizationUrl: await startOidcAuthorization(
      ctx,
      await getAppLoginConfiguration(provider),
      appLoginFlowCookie(appId),
      provider.value.scope,
      { appId },
    ),
  };
}
