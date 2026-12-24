import { type CustomAppPermission } from '@appsemble/lang-sdk';
import {
  assertKoaCondition,
  getReachableResourceWhere,
  getResourceDefinition,
  getResourceIdWhere,
} from '@appsemble/node-utils';
import { type Context } from 'koa';
import { Op } from 'sequelize';

import { App, getAppDB } from '../../../../models/index.js';
import { options } from '../../../../options/options.js';
import { checkAppPermissions, getPermittedGroups } from '../../../../utils/authorization.js';
import {
  getGroupIdWhere,
  processHooks,
  processReferenceHooks,
  processReferenceTriggers,
} from '../../../../utils/resource.js';
import { mapKeysRecursively } from '../../../../utils/sequelize.js';

export async function deleteAppResources(ctx: Context): Promise<void> {
  const {
    pathParams: { appId, resourceType },
    queryParams: { selectedGroupId },
    request: { body },
  } = ctx;
  const app = await App.findByPk(appId, {
    attributes: ['definition', 'demoMode', 'id'],
  });
  assertKoaCondition(app != null, ctx, 404, 'App not found');

  const { Resource } = await getAppDB(appId);

  const requiredPermissions: CustomAppPermission[] = [`$resource:${resourceType}:delete`];

  // Across multiple selected groups the permission acts as a filter: only
  // resources in the groups the subject may delete are removed. When no
  // selected group is deletable, the strict permission check throws its 403.
  const allowedGroups = await getPermittedGroups({
    context: ctx,
    appId,
    requiredPermissions,
    groupId: selectedGroupId,
  });

  getResourceDefinition(app.definition, resourceType, ctx);

  if (!allowedGroups.length) {
    await checkAppPermissions({
      context: ctx,
      appId,
      requiredPermissions,
      groupId: selectedGroupId,
    });
  }

  let deletedAmount = 0;
  while (deletedAmount < body.length) {
    for (const resource of await Resource.findAll({
      where: {
        [Op.or]: body.slice(deletedAmount, deletedAmount + 100).map(getResourceIdWhere),
        type: resourceType,
        GroupId: getGroupIdWhere(allowedGroups.length ? allowedGroups : selectedGroupId),
        ...mapKeysRecursively(getReachableResourceWhere(app.demoMode)),
      },
      limit: 100,
    })) {
      processReferenceHooks(app, resource, 'delete', options, ctx);
      processHooks(app, resource, 'delete', options, ctx);

      await processReferenceTriggers(app, resource, 'delete', ctx);

      await resource.destroy();
    }
    deletedAmount += 100;
  }

  ctx.status = 204;
}
