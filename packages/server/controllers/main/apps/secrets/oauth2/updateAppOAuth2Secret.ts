import { getAppRoles } from '@appsemble/lang-sdk';
import { assertKoaCondition } from '@appsemble/node-utils';
import { OrganizationPermission } from '@appsemble/types';
import { type Context } from 'koa';

import { App, getAppDB } from '../../../../../models/index.js';
import { touchApp } from '../../../../../utils/app.js';
import { getInheritedAppSetting } from '../../../../../utils/appSettings.js';
import { checkUserOrganizationPermissions } from '../../../../../utils/authorization.js';
import { getSsoIconError } from '../../../../../utils/icons.js';
import {
  normalizeLoginRoleMappings,
  validateLoginRoleMappings,
} from '../../../../../utils/loginRoleMappings.js';
import { isSecretIncomplete } from '../../../../../utils/secrets.js';

export async function updateAppOAuth2Secret(ctx: Context): Promise<void> {
  const {
    pathParams: { appId, appOAuth2SecretId },
    request: {
      body: { id, ...body },
    },
  } = ctx;
  const app = await App.findByPk(appId, { attributes: ['OrganizationId', 'definition'] });
  assertKoaCondition(app != null, ctx, 404, 'App not found');

  const { AppOAuth2Secret } = await getAppDB(appId);
  const appOAuth2Secret = await AppOAuth2Secret.findOne({
    where: { id: appOAuth2SecretId, inherited: false },
  });

  await checkUserOrganizationPermissions({
    context: ctx,
    organizationId: app.OrganizationId,
    requiredPermissions: [OrganizationPermission.UpdateAppSecrets],
  });

  assertKoaCondition(appOAuth2Secret != null, ctx, 404, 'OAuth2 secret not found');
  const inheritedLogin = await getInheritedAppSetting('login', app.OrganizationId);
  assertKoaCondition(
    !inheritedLogin?.locked,
    ctx,
    403,
    'The login provider of this app is fixed by the system administrator',
  );
  // The stored client secret is sent to the token URL, so it may not move to another one.
  assertKoaCondition(
    body.clientSecret !== undefined || body.tokenUrl === appOAuth2Secret.tokenUrl,
    ctx,
    400,
    'A client secret is required when the token URL changes',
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

  await appOAuth2Secret.update({
    ...body,
    remapper: body.remapper ?? null,
    roleMappings: normalizeLoginRoleMappings(body.roleMappings) ?? null,
    userInfoUrl: body.userInfoUrl || null,
  });
  await touchApp(appId);

  const { clientSecret, ...configuration } = appOAuth2Secret.toJSON();
  ctx.body = { ...configuration, incomplete: isSecretIncomplete(clientSecret) };
}
