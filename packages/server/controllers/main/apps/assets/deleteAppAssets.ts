import { assertKoaCondition, deleteAppAssetObjects } from '@appsemble/node-utils';
import { OrganizationPermission } from '@appsemble/types';
import { type Context } from 'koa';
import { type FindOptions, Op } from 'sequelize';

import { App, getAppDB } from '../../../../models/index.js';
import { getAssetIdsWithCopies } from '../../../../utils/assets.js';
import { checkUserOrganizationPermissions } from '../../../../utils/authorization.js';

export async function deleteAppAssets(ctx: Context): Promise<void> {
  const {
    pathParams: { appId },
    query: { seed },
    request: { body },
  } = ctx;
  const app = await App.findByPk(appId, {
    attributes: ['id', 'OrganizationId', 'demoMode', 's3Bucket'],
  });
  assertKoaCondition(app != null, ctx, 404, 'App not found');

  const isSeed = !(ctx.client && 'app' in ctx.client) && seed === 'true';

  await checkUserOrganizationPermissions({
    context: ctx,
    organizationId: app.OrganizationId,
    requiredPermissions: [
      OrganizationPermission.QueryAppAssets,
      OrganizationPermission.DeleteAppAssets,
    ],
  });

  const handleEphemeral = app.demoMode ? { seed: false, ephemeral: true } : {};
  const query: FindOptions = {
    attributes: ['id', 'name', 'ephemeral'],
    where: {
      ...(isSeed
        ? { [Op.or]: [{ seed: true, ephemeral: false }, handleEphemeral] }
        : { id: body, ...handleEphemeral }),
    },
  };

  const { Asset, sequelize } = await getAppDB(appId);
  const assets = await Asset.findAll(query);

  assertKoaCondition(isSeed || assets.length !== 0, ctx, 404, 'No assets found');

  // Ephemeral assets are hard-deleted, which cascades to their derived copies. Other assets are
  // soft-deleted and keep their files until cleanup-soft-deleted-records removes them.
  const hardDeletedAssetIds = await getAssetIdsWithCopies(
    sequelize,
    assets.filter((asset) => asset.ephemeral).map((asset) => asset.id),
  );
  // Deleting the files first keeps the rows to retry from if it fails.
  await deleteAppAssetObjects(app, hardDeletedAssetIds);

  for (const asset of assets) {
    await asset.destroy();
  }

  ctx.status = 204;
}
