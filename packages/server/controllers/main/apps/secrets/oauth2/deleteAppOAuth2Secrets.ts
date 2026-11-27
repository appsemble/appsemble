import { assertKoaCondition } from '@appsemble/node-utils';
import { OrganizationPermission } from '@appsemble/types';
import { type Context } from 'koa';

import { App, getAppDB } from '../../../../../models/index.js';
import { touchApp } from '../../../../../utils/app.js';
import { keepInheritedAppOAuth2Authorizations } from '../../../../../utils/appLogin.js';
import { checkUserOrganizationPermissions } from '../../../../../utils/authorization.js';
import { checkAppLock } from '../../../../../utils/checkAppLock.js';

export async function deleteAppOAuth2Secrets(ctx: Context): Promise<void> {
  const {
    pathParams: { appId },
  } = ctx;
  const app = await App.findByPk(appId, { attributes: ['OrganizationId'] });
  assertKoaCondition(app != null, ctx, 404, 'App not found');

  checkAppLock(ctx, app);

  await checkUserOrganizationPermissions({
    context: ctx,
    organizationId: app.OrganizationId,
    requiredPermissions: [OrganizationPermission.DeleteAppSecrets],
  });

  const { AppOAuth2Authorization, AppOAuth2Secret } = await getAppDB(appId);
  const appOAuth2Secrets = await AppOAuth2Secret.findAll({ where: { inherited: false } });
  await keepInheritedAppOAuth2Authorizations(
    app,
    { AppOAuth2Authorization, AppOAuth2Secret },
    appOAuth2Secrets.map(({ id }) => id),
  );
  for (const appOAuth2Secret of appOAuth2Secrets) {
    await appOAuth2Secret.destroy();
  }
  await touchApp(appId);

  ctx.status = 204;
}
