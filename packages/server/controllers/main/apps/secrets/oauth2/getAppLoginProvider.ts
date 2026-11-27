import { assertKoaCondition } from '@appsemble/node-utils';
import { OrganizationPermission } from '@appsemble/types';
import { type Context } from 'koa';

import { App } from '../../../../../models/index.js';
import { resolveAppSetting, resolveInheritedAppSetting } from '../../../../../utils/appSettings.js';
import { checkUserOrganizationPermissions } from '../../../../../utils/authorization.js';

export async function getAppLoginProvider(ctx: Context): Promise<void> {
  const { appId } = ctx.pathParams;

  const app = await App.findByPk(appId, {
    attributes: ['id', 'inheritedLoginRoleMappings', 'OrganizationId'],
  });
  assertKoaCondition(app != null, ctx, 404, 'App not found');

  await checkUserOrganizationPermissions({
    context: ctx,
    organizationId: app.OrganizationId,
    requiredPermissions: [OrganizationPermission.QueryAppSecrets],
  });

  const setting = await resolveAppSetting('login', app);
  const inherited = await resolveInheritedAppSetting('login', app);

  ctx.body = {
    setting: setting && { source: setting.source, value: setting.value, locked: setting.locked },
    inherited: inherited && {
      source: inherited.source,
      value: inherited.value,
      locked: inherited.locked,
    },
    roleMappings: app.inheritedLoginRoleMappings ?? [],
  };
}
