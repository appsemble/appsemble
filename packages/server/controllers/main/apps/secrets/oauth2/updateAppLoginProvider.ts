import { getAppRoles } from '@appsemble/lang-sdk';
import { assertKoaCondition } from '@appsemble/node-utils';
import { OrganizationPermission } from '@appsemble/types';
import { type Context } from 'koa';

import { App, getAppDB } from '../../../../../models/index.js';
import { touchApp } from '../../../../../utils/app.js';
import { checkUserOrganizationPermissions } from '../../../../../utils/authorization.js';
import { checkAppLock } from '../../../../../utils/checkAppLock.js';
import {
  normalizeLoginRoleMappings,
  validateLoginRoleMappings,
} from '../../../../../utils/loginRoleMappings.js';

export async function updateAppLoginProvider(ctx: Context): Promise<void> {
  const {
    pathParams: { appId },
    request: {
      body: { roleMappings },
    },
  } = ctx;

  const app = await App.findByPk(appId, { attributes: ['OrganizationId', 'definition', 'locked'] });
  assertKoaCondition(app != null, ctx, 404, 'App not found');

  checkAppLock(ctx, app);

  await checkUserOrganizationPermissions({
    context: ctx,
    organizationId: app.OrganizationId,
    requiredPermissions: [OrganizationPermission.UpdateAppSecrets],
  });

  const roleMappingsError = validateLoginRoleMappings(
    roleMappings,
    getAppRoles(app.definition.security),
  );
  assertKoaCondition(
    roleMappingsError == null,
    ctx,
    400,
    roleMappingsError || 'Invalid role mappings',
  );

  const { AppOAuth2Secret } = await getAppDB(appId);
  await AppOAuth2Secret.update(
    { roleMappings: normalizeLoginRoleMappings(roleMappings) ?? null },
    { where: { inherited: true } },
  );
  await touchApp(appId);

  ctx.status = 204;
}
