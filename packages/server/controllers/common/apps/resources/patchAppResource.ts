import {
  assertKoaCondition,
  deleteAppAssetObjects,
  getCompressedFileMeta,
  getDereferencedAssetIds,
  getReachableResourceWhere,
  getResourceDefinition,
  getResourceIdWhere,
  getResourceSelection,
  getSingleGroupId,
  processResourceBody,
  setResourceEtagHeader,
  uploadAssets,
  validateResourceReferences,
} from '@appsemble/node-utils';
import { type Context } from 'koa';

import { App, getAppDB } from '../../../../models/index.js';
import { getAppResources, getCurrentAppMember } from '../../../../options/index.js';
import { checkAppPermissions } from '../../../../utils/authorization.js';
import { lockResourceWithIfMatch } from '../../../../utils/optimisticResourceLock.js';
import { mapKeysRecursively } from '../../../../utils/sequelize.js';

export async function patchAppResource(ctx: Context): Promise<void> {
  const {
    pathParams: { appId, resourceId, resourceType },
    user: authSubject,
  } = ctx;
  const app = await App.findByPk(appId, {
    attributes: ['definition', 'demoMode', 'id', 's3Bucket'],
  });
  assertKoaCondition(app != null, ctx, 404, 'App not found');

  const groupId = getSingleGroupId(getResourceSelection(ctx, app.definition).selectedGroupId);
  const { Asset, Resource, ResourceVersion, sequelize } = await getAppDB(appId);

  const lockWhere = {
    ...getResourceIdWhere(resourceId),
    type: resourceType,
    GroupId: groupId,
    ...mapKeysRecursively(getReachableResourceWhere(app.demoMode)),
  };

  const resource = await Resource.findOne({
    where: lockWhere,
    include: [{ association: 'Author', attributes: ['id', 'name'], required: false }],
  });

  assertKoaCondition(resource != null, ctx, 404, 'Resource not found');

  await checkAppPermissions({
    context: ctx,
    appId,
    requiredPermissions: [
      resource.AuthorId === authSubject?.id
        ? `$resource:${resourceType}:own:patch`
        : `$resource:${resourceType}:patch`,
    ],
    // The operation acts on a single group; authorize against that group only.
    groupId,
  });

  const appMember = await getCurrentAppMember({ context: ctx, app: app.toJSON() });
  const ifMatch = ctx.get('If-Match') || undefined;

  const definition = getResourceDefinition(app.definition, resourceType, ctx);

  const appAssets = await Asset.findAll({
    attributes: ['id', 'name', 'ResourceId'],
    where: { GroupId: groupId },
  });

  const [updatedResource, preparedAssets, deletedAssetIds] = await processResourceBody(
    ctx,
    definition,
    appAssets.filter((asset) => asset.ResourceId === resource.id).map((asset) => asset.id),
    resource.expires,
    appAssets.map((asset) => ({ id: asset.id, name: asset.name })),
  );

  await validateResourceReferences(ctx, app.toJSON(), definition, updatedResource, getAppResources);

  const {
    $clonable: clonable,
    $expires: expires,
    // Exclude id from body
    id,
    ...patchData
  } = updatedResource as Record<string, unknown>;

  let uploadedAssetIds: string[] = [];

  try {
    ctx.body = await sequelize.transaction(async (transaction) => {
      const lockedResource = await lockResourceWithIfMatch({
        context: ctx,
        transaction,
        Resource,
        where: lockWhere,
        ifMatch,
        resourceType,
        resourceId,
      });

      if (preparedAssets.length) {
        await uploadAssets(app, preparedAssets);
        uploadedAssetIds = preparedAssets.map((asset) => asset.id);
      }

      const oldData = lockedResource.data;
      const data = { ...oldData, ...patchData };
      const previousEditorId = lockedResource.EditorId;
      const previousUpdated = lockedResource.updated;
      const patchedResource = await lockedResource.update(
        { data, clonable, expires, EditorId: appMember?.sub ?? null },
        { transaction },
      );
      const promises: Promise<unknown>[] = [];

      if (preparedAssets.length) {
        promises.push(
          Asset.bulkCreate(
            preparedAssets.map((asset) => ({
              ...asset,
              ...getCompressedFileMeta(asset),
              GroupId: groupId,
              ResourceId: patchedResource.id,
              ResourceType: resourceType,
              AppMemberId: appMember?.sub,
              seed: patchedResource.seed,
              clonable: patchedResource.clonable,
              ephemeral: patchedResource.ephemeral,
            })),
            { logging: false, transaction },
          ),
        );
      }

      if (definition.history) {
        promises.push(
          ResourceVersion.create(
            {
              ResourceId: resource.id,
              ResourceType: resourceType,
              AppMemberId: previousEditorId,
              created: previousUpdated,
              data: definition.history === true || definition.history.data ? oldData : undefined,
            },
            { transaction },
          ),
        );
      } else {
        // Assets of properties the patch leaves out stay referenced.
        const dereferencedAssetIds = getDereferencedAssetIds(
          appAssets.filter((asset) => deletedAssetIds.includes(asset.id)),
          data,
        );
        if (dereferencedAssetIds.length) {
          promises.push(Asset.destroy({ where: { id: dereferencedAssetIds }, transaction }));
        }
      }

      await Promise.all(promises);

      const reloaded = await lockedResource.reload({
        include: [
          { association: 'Author', attributes: ['id', 'name'], required: false },
          { association: 'Editor', attributes: ['id', 'name'], required: false },
          { association: 'Group', attributes: ['id', 'name'], required: false },
        ],
        transaction,
      });

      return reloaded.toJSON();
    });
  } catch (error) {
    if (uploadedAssetIds.length) {
      await deleteAppAssetObjects(app, uploadedAssetIds);
    }
    throw error;
  }

  setResourceEtagHeader(ctx, ctx.body as Record<string, unknown> | null | undefined);
}
