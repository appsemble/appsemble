import { assertKoaCondition } from '@appsemble/node-utils';
import { OrganizationPermission } from '@appsemble/types';
import { type Context } from 'koa';

import { App, getAppDB } from '../../../../../models/index.js';
import { getInheritedAppSetting } from '../../../../../utils/appSettings.js';
import { checkUserOrganizationPermissions } from '../../../../../utils/authorization.js';

export async function getAppLoginProvider(ctx: Context): Promise<void> {
  const { appId } = ctx.pathParams;

  const app = await App.findByPk(appId, { attributes: ['OrganizationId'] });
  assertKoaCondition(app != null, ctx, 404, 'App not found');

  await checkUserOrganizationPermissions({
    context: ctx,
    organizationId: app.OrganizationId,
    requiredPermissions: [OrganizationPermission.QueryAppSecrets],
  });

  const { AppOAuth2Secret } = await getAppDB(appId);
  const secret = await AppOAuth2Secret.findOne({
    attributes: ['roleMappings'],
    where: { inherited: true },
  });
  const inherited = await getInheritedAppSetting('login', app.OrganizationId);

  ctx.body = {
    inherited: inherited && {
      source: inherited.source,
      value: inherited.value,
      locked: inherited.locked,
    },
    roleMappings: secret!.roleMappings ?? [],
  };
}
