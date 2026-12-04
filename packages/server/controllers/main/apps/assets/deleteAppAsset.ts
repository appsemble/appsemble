import { assertKoaCondition, deleteAppAssetObjects } from '@appsemble/node-utils';
import { OrganizationPermission } from '@appsemble/types';
import { type Context } from 'koa';

import { App, getAppDB } from '../../../../models/index.js';
import { getAssetIdsWithCopies } from '../../../../utils/assets.js';
import { checkUserOrganizationPermissions } from '../../../../utils/authorization.js';

export async function deleteAppAsset(ctx: Context): Promise<void> {
  const {
    pathParams: { appId, assetId },
  } = ctx;
  const app = await App.findByPk(appId, {
    attributes: ['id', 'OrganizationId', 'demoMode', 's3Bucket'],
  });
  assertKoaCondition(app != null, ctx, 404, 'App not found');

  await checkUserOrganizationPermissions({
    context: ctx,
    organizationId: app.OrganizationId,
    requiredPermissions: [
      OrganizationPermission.QueryAppAssets,
      OrganizationPermission.DeleteAppAssets,
    ],
  });

  const { Asset, sequelize } = await getAppDB(appId);
  const asset = await Asset.findOne({
    attributes: ['id', 'name', 'ephemeral'],
    where: {
      id: assetId,
      ...(app.demoMode ? { seed: false, ephemeral: true } : {}),
    },
  });

  assertKoaCondition(asset != null, ctx, 404, 'Asset not found');

  // Ephemeral assets are hard-deleted, which cascades to their derived copies. Other assets are
  // soft-deleted and keep their files until cleanup-soft-deleted-records removes them.
  const hardDeletedAssetIds = asset.ephemeral
    ? await getAssetIdsWithCopies(sequelize, [asset.id])
    : [];
  // Deleting the files first keeps the rows to retry from if it fails.
  await deleteAppAssetObjects(app, hardDeletedAssetIds);

  await asset.destroy();
}
