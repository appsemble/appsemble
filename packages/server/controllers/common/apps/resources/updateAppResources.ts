import {
  assertKoaCondition,
  deleteAppAssetObjects,
  extractResourceBody,
  getCompressedFileMeta,
  getResourceDefinition,
  getSingleGroupId,
  logger,
  processResourceBody,
  throwKoaError,
  uploadAssets,
  validateResourceReferences,
} from '@appsemble/node-utils';
import { type Resource as ResourceInterface } from '@appsemble/types';
import { type Context } from 'koa';

import { App, getAppDB, type Resource } from '../../../../models/index.js';
import { getCurrentAppMember } from '../../../../options/index.js';
import { options } from '../../../../options/options.js';
import { checkAuthSubjectAppPermissions } from '../../../../utils/authorization.js';
import { processHooks, processReferenceHooks } from '../../../../utils/resource.js';

export async function updateAppResources(ctx: Context): Promise<void> {
  const {
    pathParams: { appId, resourceType },
    queryParams: { selectedGroupId },
  } = ctx;
  const groupId = getSingleGroupId(selectedGroupId);
  const app = await App.findByPk(appId, {
    attributes: ['definition', 'demoMode', 'id', 's3Bucket'],
  });
  assertKoaCondition(app != null, ctx, 404, 'App not found');

  const { Asset, Resource, ResourceVersion, sequelize } = await getAppDB(appId);

  await checkAuthSubjectAppPermissions({
    context: ctx,
    appId,
    requiredPermissions: [`$resource:${resourceType}:update`],
    // The operation acts on a single group; authorize against that group only.
    groupId,
  });

  const appMember = await getCurrentAppMember({ context: ctx, app: app.toJSON() });

  const definition = getResourceDefinition(app.definition, resourceType, ctx);

  const resourcesPayload = extractResourceBody(ctx)[0] as ResourceInterface[];

  if (!resourcesPayload.length) {
    ctx.body = [];
    return;
  }

  if (resourcesPayload.some((resource) => !resource.id)) {
    throwKoaError(
      ctx,
      400,
      'There is a resource with a missing id.',
      resourcesPayload.filter((resource) => !resource.id),
    );
  }

  const existingResources = await Resource.findAll({
    where: {
      id: resourcesPayload.map((resource) => Number(resource.id)),
      type: resourceType,
      GroupId: groupId,
      ...(app.demoMode ? { seed: false, ephemeral: true } : {}),
    },
    include: [
      { association: 'Author', attributes: ['id', 'name'], required: false },
      { association: 'Editor', attributes: ['id', 'name'], required: false },
      { model: Asset, attributes: ['id'], required: false },
    ],
  });

  const [preparedResources, preparedAssets, unusedAssetIds] = await processResourceBody(
    ctx,
    definition,
    existingResources.flatMap((resource) => resource.Assets.map((asset) => asset.id)),
  );

  const processedResources = preparedResources as ResourceInterface[];

  if (existingResources.length !== processedResources.length) {
    const resourceIds = new Set(existingResources.map((resource) => resource.id));

    throwKoaError(
      ctx,
      400,
      'One or more resources could not be found.',
      processedResources.filter((resource) => !resourceIds.has(resource.id)),
    );
  }

  await validateResourceReferences(
    ctx,
    app.toJSON(),
    definition,
    preparedResources,
    options.getAppResources,
  );

  let updatedResources: Resource[];
  if (preparedAssets.length) {
    await uploadAssets(app, preparedAssets);
  }

  try {
    await sequelize.transaction(async (transaction) => {
      updatedResources = await Promise.all(
        processedResources.map(async ({ $author, $created, $editor, $updated, id, ...data }) => {
          const [, [resource]] = await Resource.update(
            {
              data,
              EditorId: appMember?.sub ?? null,
            },
            { where: { id }, transaction, returning: true },
          );
          return resource;
        }),
      );

      if (definition.history) {
        const historyDefinition = definition.history;
        await ResourceVersion.bulkCreate(
          existingResources.map((resource) => ({
            ResourceId: resource.id,
            ResourceType: resourceType,
            AppMemberId: resource.EditorId,
            created: resource.updated,
            data: historyDefinition === true || historyDefinition.data ? resource.data : undefined,
          })),
          { transaction },
        );
      } else if (unusedAssetIds.length) {
        await Asset.destroy({
          where: { id: unusedAssetIds },
          transaction,
        });

        transaction.afterCommit(async () => {
          try {
            await deleteAppAssetObjects(app, unusedAssetIds);
          } catch (error) {
            logger.error(error);
          }
        });
      }

      if (preparedAssets.length) {
        await Asset.bulkCreate(
          preparedAssets.map((asset) => {
            const index = processedResources.indexOf(asset.resource as ResourceInterface);
            const { id: ResourceId } = processedResources[index];
            return {
              ...asset,
              ...getCompressedFileMeta(asset),
              GroupId: groupId,
              ResourceId,
              ResourceType: resourceType,
              AppMemberId: appMember?.sub,
            };
          }),
          { logging: false, transaction },
        );
      }

      ctx.body = updatedResources;

      for (const resource of updatedResources) {
        processReferenceHooks(app, resource, 'update', options, ctx);
        processHooks(app, resource, 'update', options, ctx);
      }
    });
  } catch (error) {
    if (preparedAssets.length) {
      await deleteAppAssetObjects(
        app,
        preparedAssets.map((asset) => asset.id),
      );
    }
    throw error;
  }
}
