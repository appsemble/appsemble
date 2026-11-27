import { assertKoaCondition } from '@appsemble/node-utils';
import { OrganizationPermission } from '@appsemble/types';
import { type Context } from 'koa';

import { App } from '../../../models/index.js';
import { resolveAppSetting } from '../../../utils/appSettings.js';
import { argv } from '../../../utils/argv.js';
import { checkUserOrganizationPermissions } from '../../../utils/authorization.js';

export async function getAppDatabase(ctx: Context): Promise<void> {
  const {
    pathParams: { appId },
  } = ctx;

  const app = await App.findByPk(appId, {
    attributes: [
      'id',
      'OrganizationId',
      'dbHost',
      'dbPort',
      'dbName',
      'dbUser',
      'dbPassword',
      'dbSsl',
      'dbSource',
    ],
  });
  assertKoaCondition(app != null, ctx, 404, 'App not found');

  await checkUserOrganizationPermissions({
    context: ctx,
    organizationId: app.OrganizationId,
    requiredPermissions: [OrganizationPermission.ReadAppSettings],
  });

  ctx.body = {
    // The database stays where the server created it, so the source is the level which the app
    // got it from then. Apps without a recorded source got their database before the levels
    // existed, or named a database server of their own through the API.
    source:
      app.dbSource ??
      (app.dbHost === argv.databaseHost && app.dbPort === argv.databasePort ? 'server' : 'app'),
    host: app.dbHost,
    port: app.dbPort,
    name: app.dbName || `app-${app.id}`,
    locked: Boolean((await resolveAppSetting('database', app))?.locked),
  };
}
