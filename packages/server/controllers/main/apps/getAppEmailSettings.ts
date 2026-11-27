import { assertKoaCondition } from '@appsemble/node-utils';
import { OrganizationPermission } from '@appsemble/types';
import { type Context } from 'koa';

import { App } from '../../../models/index.js';
import { getInheritedAppSetting } from '../../../utils/appSettings.js';
import { checkUserOrganizationPermissions } from '../../../utils/authorization.js';

export async function getAppEmailSettings(ctx: Context): Promise<void> {
  const {
    pathParams: { appId },
  } = ctx;

  const app = await App.findByPk(appId, {
    attributes: [
      'emailName',
      'emailHost',
      'emailUser',
      'emailPassword',
      'emailPort',
      'emailSecure',
      'id',
      'OrganizationId',
    ],
  });

  assertKoaCondition(app != null, ctx, 404, 'App not found');

  await checkUserOrganizationPermissions({
    context: ctx,
    organizationId: app.OrganizationId,
    requiredPermissions: [OrganizationPermission.ReadAppSettings],
  });

  const { emailHost, emailName, emailPassword, emailPort, emailSecure, emailUser } = app;
  const inherited = await getInheritedAppSetting('email', app.OrganizationId);

  ctx.body = {
    emailName,
    emailHost,
    emailUser,
    emailPort,
    emailSecure,
    emailPassword: Boolean(emailPassword?.length),
    inherited: inherited && {
      source: inherited.source,
      value: inherited.value,
      locked: inherited.locked,
    },
  };
}
