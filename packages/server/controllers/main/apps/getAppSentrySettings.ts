import { assertKoaCondition } from '@appsemble/node-utils';
import { OrganizationPermission } from '@appsemble/types';
import { type Context } from 'koa';

import { App } from '../../../models/index.js';
import { resolveAppSetting } from '../../../utils/appSettings.js';
import { checkUserOrganizationPermissions } from '../../../utils/authorization.js';

export async function getAppSentrySettings(ctx: Context): Promise<void> {
  const {
    pathParams: { appId },
  } = ctx;

  const app = await App.findByPk(appId, {
    attributes: ['OrganizationId', 'sentryDsn', 'sentryEnvironment'],
  });
  assertKoaCondition(app != null, ctx, 404, 'App not found');

  await checkUserOrganizationPermissions({
    context: ctx,
    organizationId: app.OrganizationId,
    requiredPermissions: [OrganizationPermission.ReadAppSettings],
  });

  const setting = await resolveAppSetting('sentry', app);

  ctx.body = {
    setting: setting && { source: setting.source, value: setting.value, locked: setting.locked },
  };
}
