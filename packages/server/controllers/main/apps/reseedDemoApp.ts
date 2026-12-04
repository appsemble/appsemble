import {
  assertKoaCondition,
  deleteAppAssetObjects,
  getAppAssetLocation,
  getS3File,
  getS3FileStats,
  logger,
  uploadS3File,
} from '@appsemble/node-utils';
import { OrganizationPermission } from '@appsemble/types';
import { type Context } from 'koa';
import { Op } from 'sequelize';

import { App, getAppDB } from '../../../models/index.js';
import { parseAppMemberProperties } from '../../../utils/appMember.js';
import { getAssetIdsWithCopies } from '../../../utils/assets.js';
import { checkUserOrganizationPermissions } from '../../../utils/authorization.js';
import { reseedResourcesRecursively } from '../../../utils/resource.js';

export async function reseedDemoApp(ctx: Context): Promise<void> {
  const {
    pathParams: { appId },
  } = ctx;
  const app = await App.findByPk(appId, {
    attributes: ['id', 'demoMode', 'definition', 'OrganizationId', 's3Bucket'],
  });

  assertKoaCondition(app != null, ctx, 404, 'App not found');

  assertKoaCondition(app.demoMode, ctx, 400, 'App is not in demo mode');

  logger.info('Cleaning up ephemeral assets.');

  await checkUserOrganizationPermissions({
    context: ctx,
    organizationId: app.OrganizationId,
    requiredPermissions: [
      OrganizationPermission.DeleteAppAssets,
      OrganizationPermission.DeleteAppResources,
      OrganizationPermission.CreateAppAssets,
      OrganizationPermission.CreateAppResources,
      OrganizationPermission.DeleteAppMembers,
      OrganizationPermission.QueryAppMembers,
    ],
  });

  const { AppMember, Asset, Resource, sequelize } = await getAppDB(appId);
  const demoAssetsToDelete = await Asset.findAll({
    attributes: ['id'],
    where: { ephemeral: true },
    paranoid: false,
  });

  const demoAssetIds = await getAssetIdsWithCopies(
    sequelize,
    demoAssetsToDelete.map((asset) => asset.id),
  );
  await deleteAppAssetObjects(app, demoAssetIds);

  const demoAssetsDeletionResult = await Asset.destroy({
    where: { id: { [Op.in]: demoAssetIds } },
    force: true,
  });

  logger.info(`Removed ${demoAssetsDeletionResult} ephemeral assets.`);

  const demoAssetsToReseed = await Asset.findAll({
    attributes: ['id', 'mime', 'filename', 'name', 'sha256', 'ResourceId', 'ResourceType'],
    where: { seed: true },
  });

  logger.info('Reseeding ephemeral assets.');

  for (const asset of demoAssetsToReseed) {
    const { id, ...values } = asset.dataValues;
    const created = await Asset.create({
      ...values,
      ephemeral: true,
      seed: false,
    });
    const source = getAppAssetLocation(app, id);
    const target = getAppAssetLocation(app, created.id);
    const stats = await getS3FileStats(source.bucket, source.key);
    const stream = await getS3File(source.bucket, source.key);
    await uploadS3File(target.bucket, target.key, stream, stats.size);
  }

  logger.info(`Reseeded ${demoAssetsToReseed.length} ephemeral assets.`);

  const demoMembersToDelete = await AppMember.findAll({
    attributes: ['id'],
    where: {
      [Op.and]: {
        ephemeral: true,
      },
    },
  });

  const demoMembersDeletionResult = await AppMember.destroy({
    where: {
      id: {
        [Op.in]: demoMembersToDelete.map((member) => member.id),
      },
    },
  });

  logger.info(`Removed ${demoMembersDeletionResult} ephemeral members`);

  const demoMembersToReseed = await AppMember.findAll({ where: { seed: true } });

  logger.info('Reseeding ephemeral App members');
  await AppMember.bulkCreate(
    demoMembersToReseed.map((member) => {
      const { id, properties, ...values } = member.dataValues;
      return {
        ...values,
        properties: parseAppMemberProperties(properties ?? {}),
        ephemeral: true,
        seed: false,
      };
    }),
  );
  logger.info(`Reseeded ${demoMembersToReseed.length} demo members`);

  const date = new Date();

  logger.info(
    `Cleaning up ephemeral resources and resources with an expiry date earlier than ${date.toISOString()}.`,
  );

  const demoResourcesDeletionResult = await Resource.destroy({
    where: {
      [Op.or]: [{ seed: false, expires: { [Op.lt]: date } }, { ephemeral: true }],
    },
  });

  logger.info(`Removed ${demoResourcesDeletionResult} ephemeral resources.`);

  const demoResourcesToReseed = await Resource.findAll({
    attributes: ['type', 'data', 'AuthorId'],
    where: { seed: true },
  });

  logger.info('Reseeding ephemeral resources.');

  await reseedResourcesRecursively(app.definition, Resource, demoResourcesToReseed);

  logger.info(`Reseeded ${demoResourcesToReseed.length} ephemeral resources.`);
}
