import { AppPermission } from '@appsemble/lang-sdk';
import { assertKoaCondition, deleteAppAssetObjects, logger } from '@appsemble/node-utils';
import { type Context } from 'koa';
import { Op } from 'sequelize';

import { App, getAppDB } from '../../../../models/index.js';
import { checkAuthSubjectAppPermissions } from '../../../../utils/authorization.js';

export async function deleteGroup(ctx: Context): Promise<void> {
  const {
    pathParams: { appId, groupId },
  } = ctx;
  const { Asset, Group, Resource } = await getAppDB(appId);
  const group = await Group.findByPk(groupId);

  assertKoaCondition(group != null, ctx, 404, 'Group not found');

  await checkAuthSubjectAppPermissions({
    context: ctx,
    appId,
    groupId,
    requiredPermissions: [AppPermission.DeleteGroups],
  });

  // The database cascades the delete to the resources of the group and to the assets of the group
  // and of those resources, so their stored files are collected first.
  const resources = await Resource.findAll({
    attributes: ['id'],
    where: { GroupId: groupId },
    paranoid: false,
  });
  const assets = await Asset.findAll({
    attributes: ['id'],
    where: {
      [Op.or]: [{ GroupId: groupId }, { ResourceId: resources.map(({ id }) => id) }],
    },
  });

  const app = (await App.findByPk(appId, { attributes: ['id', 's3Bucket'] }))!;

  await group.destroy();

  try {
    await deleteAppAssetObjects(
      app,
      assets.map(({ id }) => id),
    );
  } catch (error) {
    logger.error(error);
  }
}
