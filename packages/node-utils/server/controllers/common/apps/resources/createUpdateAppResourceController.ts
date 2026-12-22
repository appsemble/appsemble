import {
  assertKoaCondition,
  type FindOptions,
  getResourceDefinition,
  getResourceIdWhere,
  getSingleGroupId,
  type Options,
  processResourceBody,
  setResourceEtagHeader,
  validateResourceReferences,
} from '@appsemble/node-utils';
import { type Context, type Middleware } from 'koa';

export function createUpdateAppResourceController(options: Options): Middleware {
  return async (ctx: Context) => {
    const {
      pathParams: { appId, resourceId, resourceType },
      queryParams: { selectedGroupId },
      user: authSubject,
    } = ctx;

    const groupId = getSingleGroupId(selectedGroupId);

    const {
      checkAppPermissions,
      getApp,
      getAppAssets,
      getAppResource,
      getAppResources,
      updateAppResource,
    } = options;

    const app = await getApp({
      context: ctx,
      query: { attributes: ['id', 'demoMode', 'definition', 'template'], where: { id: appId } },
    });

    assertKoaCondition(app != null, ctx, 404, 'App not found');

    const findOptions: FindOptions = {
      where: {
        ...getResourceIdWhere(resourceId),
        type: resourceType,
        GroupId: groupId,
        expires: { or: [{ gt: new Date() }, null] },
        ...(app.demoMode ? { seed: false, ephemeral: true } : {}),
      },
    };

    const oldResource = await getAppResource({
      app,
      id: resourceId,
      type: resourceType,
      context: ctx,
      findOptions,
    });

    assertKoaCondition(oldResource != null, ctx, 404, 'Resource not found');

    await checkAppPermissions({
      context: ctx,
      permissions: [
        oldResource.$author?.id === authSubject?.id
          ? `$resource:${resourceType}:own:update`
          : `$resource:${resourceType}:update`,
      ],
      app,
      // The operation acts on a single group; authorize against that group only.
      groupId,
    });

    const appAssets = await getAppAssets({ context: ctx, app });

    const resourceDefinition = getResourceDefinition(app.definition, resourceType, ctx);

    const [processedBody, preparedAssets, deletedAssetIds] = await processResourceBody(
      ctx,
      resourceDefinition,
      appAssets
        .filter((asset) => asset.resourceId === resourceId && asset.resourceType === resourceType)
        .map((asset) => asset.id),
      oldResource.expires as Date,
      appAssets.map((asset) => ({ id: asset.id, name: asset.name })),
    );

    await validateResourceReferences(ctx, app, resourceDefinition, processedBody, getAppResources);

    const resources = Array.isArray(processedBody) ? processedBody : [processedBody];

    ctx.body = await updateAppResource({
      app,
      context: ctx,
      id: resourceId,
      type: resourceType,
      resource: resources[0],
      preparedAssets,
      deletedAssetIds,
      resourceDefinition,
      options,
      lockWhere: findOptions.where!,
      ifMatch: ctx.get('If-Match') || undefined,
    });

    setResourceEtagHeader(ctx, ctx.body as Record<string, unknown> | null | undefined);
  };
}
