import { assertKoaCondition, type FindOptions, type Options } from '@appsemble/node-utils';
import { type Context, type Middleware } from 'koa';

import {
  appWideGroupId,
  getGroupIdWhere,
  getResourceIdWhere,
} from '../../../../utils/resources.js';

export function createDeleteAppResourceController(options: Options): Middleware {
  return async (ctx: Context) => {
    const {
      pathParams: { appId, resourceId, resourceType },
      queryParams: { selectedGroupId },
      user: authSubject,
    } = ctx;

    const { checkAppPermissions, deleteAppResource, getApp, getAppResource } = options;

    const app = await getApp({
      context: ctx,
      query: { attributes: ['demoMode', 'id'], where: { id: appId } },
    });

    assertKoaCondition(app != null, ctx, 404, 'App not found');

    const findOptions: FindOptions = {
      where: {
        ...getResourceIdWhere(resourceId),
        type: resourceType,
        GroupId: getGroupIdWhere(selectedGroupId),
        expires: { or: [{ gt: new Date() }, { eq: null }] },
        ...(app.demoMode ? { seed: false, ephemeral: true } : {}),
      },
    };

    const resource = await getAppResource({
      app,
      id: resourceId,
      type: resourceType,
      context: ctx,
      findOptions,
    });

    assertKoaCondition(resource != null, ctx, 404, 'Resource not found');

    // The resource is searched across the selected groups; authorization is
    // then scoped to the group the resource actually belongs to.
    await checkAppPermissions({
      context: ctx,
      permissions: [
        authSubject && resource.$author?.id === authSubject.id
          ? `$resource:${resourceType}:own:delete`
          : `$resource:${resourceType}:delete`,
      ],
      app,
      groupId: resource.$group?.id ?? appWideGroupId,
    });

    await deleteAppResource({
      app,
      context: ctx,
      id: resourceId,
      type: resourceType,
      options,
      lockWhere: findOptions.where,
      ifMatch: ctx.get('If-Match') || undefined,
    });

    ctx.status = 204;
  };
}
