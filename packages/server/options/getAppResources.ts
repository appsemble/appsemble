import { createResourceEtag, type GetAppResourcesParams } from '@appsemble/node-utils';
import { type Resource as ResourceInterface } from '@appsemble/types';
import { type Transaction } from 'sequelize';

import { getAppDB } from '../models/index.js';
import { mapKeysRecursively } from '../utils/sequelize.js';

export async function getAppResources({
  app,
  etag,
  findOptions,
  transaction,
}: GetAppResourcesParams & { transaction?: Transaction }): Promise<ResourceInterface[]> {
  const { attributes, ...clearOptions } = findOptions;
  const { Resource } = await getAppDB(app.id!);
  const resources = await Resource.findAll({
    ...clearOptions,
    transaction,
    where: mapKeysRecursively(clearOptions.where),
    include: [
      { association: 'Author', attributes: ['id', 'name'], required: false },
      { association: 'Editor', attributes: ['id', 'name'], required: false },
      { association: 'Group', attributes: ['id', 'name'], required: false },
    ],
  });
  return resources.map((resource) => {
    const result = resource.toJSON({
      include: attributes,
      exclude: app.template ? ['$seed'] : undefined,
    });
    if (etag) {
      // The ETag covers every property, also those that are not selected.
      result.$etag = createResourceEtag(resource.toJSON());
    }
    return result;
  });
}
