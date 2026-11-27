import { getAppRoles } from '@appsemble/lang-sdk';
import { assertKoaCondition } from '@appsemble/node-utils';
import { OrganizationPermission } from '@appsemble/types';
import { type Context } from 'koa';

import { App, getAppDB } from '../../../../../models/index.js';
import { touchApp } from '../../../../../utils/app.js';
import { getInheritedAppSetting } from '../../../../../utils/appSettings.js';
import { checkUserOrganizationPermissions } from '../../../../../utils/authorization.js';
import { checkAppLock } from '../../../../../utils/checkAppLock.js';
import { getSsoIconError } from '../../../../../utils/icons.js';
import {
  normalizeLoginRoleMappings,
  validateLoginRoleMappings,
} from '../../../../../utils/loginRoleMappings.js';
import { isSecretIncomplete } from '../../../../../utils/secrets.js';

export async function createAppOAuth2Secret(ctx: Context): Promise<void> {
  const {
    pathParams: { appId },
    request: { body },
  } = ctx;
  const app = await App.findByPk(appId, {
    attributes: ['OrganizationId', 'definition'],
  });
  assertKoaCondition(app != null, ctx, 404, 'App not found');

  checkAppLock(ctx, app);

  await checkUserOrganizationPermissions({
    context: ctx,
    organizationId: app.OrganizationId,
    requiredPermissions: [OrganizationPermission.CreateAppSecrets],
  });
  const inheritedLogin = await getInheritedAppSetting('login', app.OrganizationId);
  assertKoaCondition(
    !inheritedLogin?.locked,
    ctx,
    403,
    'The login provider of this app is fixed by the system administrator',
  );

  const iconError = getSsoIconError(body.icon, app.definition);
  assertKoaCondition(iconError == null, ctx, 400, iconError ?? 'Invalid icon');

  const roleMappingsError = validateLoginRoleMappings(
    body.roleMappings,
    getAppRoles(app.definition.security),
  );
  assertKoaCondition(
    roleMappingsError == null,
    ctx,
    400,
    roleMappingsError || 'Invalid role mappings',
  );

  const normalizedBody = {
    ...body,
    roleMappings: normalizeLoginRoleMappings(body.roleMappings),
    userInfoUrl: body.userInfoUrl || null,
  };

  const { AppOAuth2Secret } = await getAppDB(appId);
  const { id } = await AppOAuth2Secret.create(normalizedBody);
  await touchApp(appId);
  const { clientSecret, ...configuration } = normalizedBody;
  ctx.body = { ...configuration, id, incomplete: isSecretIncomplete(clientSecret) };
}
