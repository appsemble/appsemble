import { assertKoaCondition, formatServiceName, getLogs } from '@appsemble/node-utils';
import { OrganizationPermission } from '@appsemble/types';
import { type Context } from 'koa';

import { App } from '../../models/main/App.js';
import { checkUserOrganizationPermissions } from '../../utils/authorization.js';

export async function getContainerLogs(ctx: Context): Promise<void> {
  const {
    pathParams: { appId, container },
  } = ctx;

  const app = await App.findByPk(appId, { attributes: ['path', 'OrganizationId'] });
  assertKoaCondition(app != null, ctx, 404, 'App not found');

  await checkUserOrganizationPermissions({
    context: ctx,
    organizationId: app.OrganizationId,
    requiredPermissions: [OrganizationPermission.UpdateApps],
  });

  const serviceName = formatServiceName(container, app.path, String(appId));

  const logsAppsemble = await getLogs(serviceName, true);
  const logsContainer = await getLogs(serviceName);

  const logs = [...logsAppsemble, ...logsContainer];

  ctx.body = logs;
}
