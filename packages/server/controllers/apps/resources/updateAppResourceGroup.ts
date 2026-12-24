import {
  assertKoaCondition,
  getReachableResourceWhere,
  getResourceIdWhere,
  getSingleGroupId,
} from '@appsemble/node-utils';
import { type Context } from 'koa';

import { App, getAppDB } from '../../../models/index.js';
import { checkAppPermissions } from '../../../utils/authorization.js';
import { lockResourceWithIfMatch } from '../../../utils/optimisticResourceLock.js';
import { mapKeysRecursively } from '../../../utils/sequelize.js';

export async function updateAppResourceGroup(ctx: Context): Promise<void> {
  const {
    pathParams: { appId, resourceId, resourceType },
    queryParams: { selectedGroupId },
    request: {
      body: { groupId },
    },
    user: authSubject,
  } = ctx;

  const fromGroupId = getSingleGroupId(selectedGroupId);
  const app = await App.findByPk(appId, {
    attributes: ['demoMode', 'id'],
  });
  assertKoaCondition(app != null, ctx, 404, 'App not found');
  const { Asset, Resource, sequelize } = await getAppDB(appId);
  const where = {
    ...getResourceIdWhere(resourceId),
    // The app-wide scope (getSingleGroupId returns null) matches ungrouped
    // resources via `IS NULL` rather than being omitted from the filter.
    GroupId: fromGroupId,
    type: resourceType,
    ...mapKeysRecursively(getReachableResourceWhere(app.demoMode)),
  };
  const resource = await Resource.findOne({ where });
  assertKoaCondition(resource != null, ctx, 404, 'Resource not found');
  // We should check for delete permissions in the group we're moving the resources from, because
  // we're removing a resource for that group
  await checkAppPermissions({
    context: ctx,
    appId,
    requiredPermissions: [
      resource.AuthorId === authSubject?.id
        ? `$resource:${resourceType}:own:delete`
        : `$resource:${resourceType}:delete`,
    ],
    // Authorize the removal against the single source group being acted on.
    groupId: fromGroupId,
  });
  // We should check for create permissions in the group we're moving the resources to, because
  // we're essentially creating a resource for that group
  await checkAppPermissions({
    context: ctx,
    appId,
    requiredPermissions: [`$resource:${resourceType}:create`],
    groupId,
  });

  // The assets of a resource are in its group, so deleting a group deletes them with its resources.
  // The lock keeps a concurrent move from leaving the assets in another group than the resource.
  await sequelize.transaction(async (transaction) => {
    const locked = await lockResourceWithIfMatch({
      context: ctx,
      transaction,
      Resource,
      where,
      resourceType,
      resourceId,
    });
    await locked.update({ GroupId: groupId }, { transaction });
    await Asset.update(
      { GroupId: groupId },
      { where: { ResourceId: resource.id, ResourceType: resourceType }, transaction },
    );
  });

  ctx.status = 200;
  ctx.body = groupId;
}
