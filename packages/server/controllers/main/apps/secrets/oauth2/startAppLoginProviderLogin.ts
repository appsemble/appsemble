import { assertKoaCondition } from '@appsemble/node-utils';
import { type Context } from 'koa';

import { App } from '../../../../../models/index.js';
import { appLoginFlowCookie, getAppLoginConfiguration } from '../../../../../utils/appLogin.js';
import { resolveAppSetting } from '../../../../../utils/appSettings.js';
import { assertSameOrigin } from '../../../../../utils/auth.js';
import { startOidcAuthorization } from '../../../../../utils/organizationOidc.js';

export async function startAppLoginProviderLogin(ctx: Context): Promise<void> {
  assertSameOrigin(ctx);
  const { appId } = ctx.pathParams;

  const app = await App.findByPk(appId, { attributes: ['id'] });
  assertKoaCondition(app != null, ctx, 404, 'App not found');

  const provider = await resolveAppSetting('login', appId);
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
