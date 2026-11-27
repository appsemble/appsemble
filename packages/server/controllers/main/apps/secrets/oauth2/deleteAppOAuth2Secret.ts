import { assertKoaCondition } from '@appsemble/node-utils';
import { OrganizationPermission } from '@appsemble/types';
import { type Context } from 'koa';

import { App, getAppDB } from '../../../../../models/index.js';
import { touchApp } from '../../../../../utils/app.js';
import { keepInheritedAppOAuth2Authorizations } from '../../../../../utils/appLogin.js';
import { checkUserOrganizationPermissions } from '../../../../../utils/authorization.js';

export async function deleteAppOAuth2Secret(ctx: Context): Promise<void> {
  const {
    pathParams: { appId, appOAuth2SecretId },
  } = ctx;
  const app = await App.findByPk(appId, { attributes: ['OrganizationId'] });
  assertKoaCondition(app != null, ctx, 404, 'App not found');

  const { AppOAuth2Authorization, AppOAuth2Secret } = await getAppDB(appId);
  const appOAuth2Secret = await AppOAuth2Secret.findOne({
    where: { id: appOAuth2SecretId, inherited: false },
  });
  assertKoaCondition(appOAuth2Secret != null, ctx, 404, 'OAuth2 secret not found');

  await checkUserOrganizationPermissions({
    context: ctx,
    organizationId: app.OrganizationId,
    requiredPermissions: [OrganizationPermission.DeleteAppSecrets],
  });

  await keepInheritedAppOAuth2Authorizations(app, { AppOAuth2Authorization, AppOAuth2Secret }, [
    appOAuth2Secret.id,
  ]);
  await appOAuth2Secret.destroy();
  await touchApp(appId);
}
