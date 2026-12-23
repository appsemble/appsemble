import { defaultLocale, remap } from '@appsemble/lang-sdk';
import {
  assertKoaCondition,
  type FindOptions,
  getRemapperContext,
  getResourceDefinition,
  type Options,
  setResourceEtagHeader,
} from '@appsemble/node-utils';
import { type Context, type Middleware } from 'koa';

import {
  appWideGroupId,
  getGroupIdWhere,
  getReachableResourceWhere,
  getResourceIdWhere,
  getResourceSelection,
} from '../../../../utils/resources.js';

export function createGetAppResourceByIdController(options: Options): Middleware {
  return async (ctx: Context) => {
    const {
      pathParams: { appId, resourceId, resourceType },
      queryParams: { view },
      user: authSubject,
    } = ctx;

    const { checkAppPermissions, getApp, getAppResource, parseQuery } = options;

    const app = await getApp({
      context: ctx,
      query: { attributes: ['demoMode', 'definition', 'id'], where: { id: appId } },
    });

    assertKoaCondition(app != null, ctx, 404, 'App not found');

    const resourceDefinition = view
      ? getResourceDefinition(app.definition, resourceType, ctx, view)
      : undefined;

    const { selectedGroupId } = getResourceSelection(ctx, app.definition);

    const where: FindOptions['where'] = {
      ...getResourceIdWhere(resourceId),
      type: resourceType,
      GroupId: getGroupIdWhere(selectedGroupId),
      ...getReachableResourceWhere(app.demoMode),
    };

    const resource = await getAppResource({
      app,
      id: resourceId,
      type: resourceType,
      context: ctx,
      findOptions: { where },
    });

    assertKoaCondition(resource != null, ctx, 404, 'Resource not found');

    // The resource is searched across the selected groups; authorization is
    // then scoped to the group the resource actually belongs to.
    await checkAppPermissions({
      context: ctx,
      permissions: [
        resource.$author?.id === authSubject?.id
          ? `$resource:${resourceType}:own:get`
          : view
            ? `$resource:${resourceType}:get:${view}`
            : `$resource:${resourceType}:get`,
      ],
      app,
      groupId: resource.$group?.id ?? appWideGroupId,
    });

    if (view) {
      // The filter of the view applies after the permission check, so a caller without the
      // permission cannot tell which resources match it.
      const viewFilter = parseQuery({
        resourceDefinition: resourceDefinition!,
        tableName: 'Resource',
        view,
      }).where;
      const resourceInView = viewFilter
        ? await getAppResource({
            app,
            id: resourceId,
            type: resourceType,
            context: ctx,
            findOptions: {
              where: { and: [viewFilter, where, { GroupId: resource.$group?.id ?? null }] },
            },
          })
        : resource;
      assertKoaCondition(resourceInView != null, ctx, 404, 'Resource not found');

      const context = await getRemapperContext(
        app,
        app.definition.defaultLanguage || defaultLocale,
        options,
        ctx,
      );

      // No ETag for view responses: the response body is a remapped projection
      // that does not uniquely identify the raw resource representation, so a
      // shared ETag across views would violate RFC 7232's representation-
      // identity requirement and confuse conditional GETs/caches.
      ctx.body = remap(resourceDefinition!.views?.[view].remap ?? null, resourceInView, context);
      return;
    }

    setResourceEtagHeader(ctx, resource);
    ctx.body = resource;
  };
}
