import { assertKoaCondition } from '@appsemble/node-utils';
import { OrganizationPermission } from '@appsemble/types';
import { type Context } from 'koa';
import { Op } from 'sequelize';

import { App, getAppDB } from '../../../../models/index.js';
import { checkUserOrganizationPermissions } from '../../../../utils/authorization.js';

export async function deleteSeedAppMembers(ctx: Context): Promise<void> {
  const {
    pathParams: { appId },
  } = ctx;

  const app = await App.findByPk(appId, { attributes: ['demoMode', 'OrganizationId'] });
  assertKoaCondition(app != null, ctx, 404, 'App not found');
  assertKoaCondition(app.demoMode, ctx, 403, 'App should be in demo mode');

  await checkUserOrganizationPermissions({
    context: ctx,
    organizationId: app.OrganizationId,
    requiredPermissions: [OrganizationPermission.DeleteAppMembers],
  });

  const { AppMember } = await getAppDB(appId);
  await AppMember.destroy({
    where: {
      [Op.or]: {
        seed: true,
        ephemeral: true,
      },
    },
  });
}
