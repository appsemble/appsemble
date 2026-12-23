import { type CustomAppPermission, defaultLocale, remap } from '@appsemble/lang-sdk';
import {
  assertKoaCondition,
  type FindOptions,
  getRemapperContext,
  getResourceDefinition,
  type Options,
} from '@appsemble/node-utils';
import { type Context, type Middleware } from 'koa';

import {
  generateResourceQuery,
  getGroupIdWhere,
  getReachableResourceWhere,
  getResourceSelection,
} from '../../../../utils/resources.js';

export function createQueryAppResourcesController(options: Options): Middleware {
  return async (ctx: Context) => {
    const {
      pathParams: { appId, resourceType },
      queryParams: { $select, $skip, $top, view },
      user: authSubject,
    } = ctx;

    const { checkAppPermissions, getAllowedGroups, getApp, getAppResources } = options;

    const app = await getApp({
      context: ctx,
      query: { attributes: ['definition', 'demoMode', 'id', 'template'], where: { id: appId } },
    });

    assertKoaCondition(app != null, ctx, 404, 'App not found');

    const resourceDefinition = getResourceDefinition(app.definition, resourceType, ctx, view);

    const { order, where } = generateResourceQuery(ctx, options, resourceDefinition);
    const { own, selectedGroupId } = getResourceSelection(ctx, app.definition);

    const permissions: CustomAppPermission[] = [
      own
        ? `$resource:${resourceType}:own:query`
        : view
          ? `$resource:${resourceType}:query:${view}`
          : `$resource:${resourceType}:query`,
    ];

    // Across multiple selected groups the permission acts as a filter: only the
    // groups the subject may query are returned. When no selected group is
    // queryable, the strict permission check throws its usual 403.
    const allowedGroups = await getAllowedGroups({
      context: ctx,
      permissions,
      app,
      groupId: selectedGroupId,
    });

    if (!allowedGroups.length) {
      await checkAppPermissions({ context: ctx, permissions, app, groupId: selectedGroupId });
    }

    const isSameOrigin = ctx?.headers?.origin === ctx?.headers?.host;

    const findOptions: FindOptions = {
      limit: $top,
      offset: $skip,
      // A view remaps the selected properties, so a selection could change what the view hides.
      attributes: view ? undefined : $select?.split(',').map((s) => s.trim()),
      where: {
        and: [
          where,
          {
            type: resourceType,
            GroupId: getGroupIdWhere(allowedGroups.length ? allowedGroups : selectedGroupId),
            ...getReachableResourceWhere(app.demoMode && !isSameOrigin),
            ...(own ? { AuthorId: authSubject?.id } : {}),
          },
        ],
      },
      order,
    };

    const resources = await getAppResources({
      app,
      etag: resourceDefinition.offline,
      findOptions,
      type: resourceType,
      context: ctx,
    });

    if (view) {
      const context = await getRemapperContext(
        app,
        app.definition.defaultLanguage || defaultLocale,
        options,
        ctx,
      );

      ctx.body = resources.map((resource) =>
        remap(resourceDefinition.views?.[view].remap ?? null, resource, context),
      );
      return;
    }

    ctx.body = resources;
  };
}
