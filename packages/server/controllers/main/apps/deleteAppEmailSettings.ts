import { assertKoaCondition } from '@appsemble/node-utils';
import { OrganizationPermission } from '@appsemble/types';
import { type Context } from 'koa';

import { App } from '../../../models/index.js';
import { resolveAppSetting } from '../../../utils/appSettings.js';
import { checkUserOrganizationPermissions } from '../../../utils/authorization.js';
import { checkAppLock } from '../../../utils/checkAppLock.js';

export async function deleteAppEmailSettings(ctx: Context): Promise<void> {
  const {
    pathParams: { appId },
  } = ctx;

  const app = await App.findByPk(appId, {
    attributes: [
      'emailHost',
      'emailPassword',
      'emailPort',
      'emailSecure',
      'emailUser',
      'id',
      'locked',
      'OrganizationId',
    ],
  });
  assertKoaCondition(app != null, ctx, 404, 'App not found');

  checkAppLock(ctx, app);

  await checkUserOrganizationPermissions({
    context: ctx,
    organizationId: app.OrganizationId,
    requiredPermissions: [OrganizationPermission.UpdateAppSettings],
  });

  assertKoaCondition(
    !(await resolveAppSetting('email', app))?.locked,
    ctx,
    403,
    'The SMTP server of this app is fixed by the system administrator',
  );

  await app.update({
    emailHost: null,
    emailUser: null,
    emailPassword: null,
    emailPort: 587,
    emailSecure: true,
  });

  ctx.status = 204;
}
