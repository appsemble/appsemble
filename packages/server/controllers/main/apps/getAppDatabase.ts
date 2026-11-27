import { assertKoaCondition } from '@appsemble/node-utils';
import { OrganizationPermission } from '@appsemble/types';
import { type Context } from 'koa';

import { App } from '../../../models/index.js';
import { getInheritedAppSetting } from '../../../utils/appSettings.js';
import { argv } from '../../../utils/argv.js';
import { checkUserOrganizationPermissions } from '../../../utils/authorization.js';

export async function getAppDatabase(ctx: Context): Promise<void> {
  const {
    pathParams: { appId },
  } = ctx;

  const app = await App.findByPk(appId, {
    attributes: ['id', 'OrganizationId', 'dbHost', 'dbPort', 'dbName', 'dbSource'],
  });
  assertKoaCondition(app != null, ctx, 404, 'App not found');

  await checkUserOrganizationPermissions({
    context: ctx,
    organizationId: app.OrganizationId,
    requiredPermissions: [OrganizationPermission.ReadAppSettings],
  });

  const inherited = await getInheritedAppSetting('database', app.OrganizationId);

  ctx.body = {
    // Apps without a recorded source got their database before the levels existed, or named a
    // database server of their own through the API.
    source:
      app.dbSource ??
      (app.dbHost === argv.databaseHost && app.dbPort === argv.databasePort ? 'server' : 'app'),
    host: app.dbHost,
    port: app.dbPort,
    name: app.dbName || `app-${app.id}`,
    locked: Boolean(inherited?.locked),
  };
}
