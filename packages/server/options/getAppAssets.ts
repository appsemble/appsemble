import { type GetAppSubEntityParams } from '@appsemble/node-utils';
import { type Asset as AssetType } from '@appsemble/types';
import { Op } from 'sequelize';

import { getAppDB } from '../models/index.js';

export async function getAppAssets({ app }: GetAppSubEntityParams): Promise<AssetType[]> {
  const { Asset, Resource } = await getAppDB(app.id!);
  const assets = await Asset.findAll({
    attributes: ['id', 'name', 'ResourceId', 'ResourceType'],
    include: [
      {
        model: Resource,
        attributes: ['id', 'uuid'],
        where: { uuid: { [Op.not]: null } },
        required: false,
      },
    ],
    where: {
      ...(app.demoMode ? { seed: false, ephemeral: true } : {}),
    },
  });
  // @ts-expect-error 2322 null is not assignable to type (strictNullChecks)
  return assets.map((asset) => ({
    id: asset.id,
    name: asset.name,
    mime: asset.mime,
    resourceId: asset.Resource?.publicId ?? asset.ResourceId,
    resourceType: asset.ResourceType,
  }));
}
