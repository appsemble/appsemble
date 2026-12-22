import { isDeepStrictEqual } from 'node:util';

import {
  type CreateAppResourcesWithAssetsParams,
  deleteAppAssetObjects,
  getCompressedFileMeta,
  getResourceDefinition,
  logger,
  uploadAssets,
} from '@appsemble/node-utils';
import { type Resource as ResourceInterface } from '@appsemble/types';
import { literal, Op, type Transaction, type UniqueConstraintError } from 'sequelize';

import { getCurrentAppMember } from './getCurrentAppMember.js';
import { App, getAppDB, type Resource } from '../models/index.js';
import { processHooks, processReferenceHooks } from '../utils/resource.js';
import {
  isUniqueConstraintErrorLike,
  throwResourceUniqueConstraintKoaErrorForResource,
} from '../utils/resourceUniqueIndexes.js';

interface ServerCreateAppResourcesWithAssetsParams extends CreateAppResourcesWithAssetsParams {
  transaction?: Transaction;

  /**
   * The public ID to create a single resource under.
   */
  uuid?: string;
}

export async function createAppResourcesWithAssets({
  app,
  context,
  groupId,
  options,
  preparedAssets,
  resourceType,
  resources,
  transaction: publicationTransaction,
  uuid,
}: ServerCreateAppResourcesWithAssetsParams): Promise<ResourceInterface[]> {
  const { Asset, Resource, sequelize } = await getAppDB(app.id!);
  const appMember = await getCurrentAppMember({ context, app });
  const resourceDefinition = getResourceDefinition(app.definition, resourceType);
  const persistedApp = (await App.findOne({ where: { id: app.id } }))!;

  if (preparedAssets.length) {
    await uploadAssets(persistedApp, preparedAssets);
  }

  let createdResources: Resource[] = [];
  try {
    const createResources = async (transaction: Transaction): Promise<void> => {
      const { enforceOrderingGroupByFields, positioning } = resourceDefinition;
      // The new resources of one ordering group continue from the same last position, so it is
      // read once per group.
      const lastPositionResources = new Map<string, Promise<Resource | null>>();
      createdResources = await Resource.bulkCreate(
        await Promise.all(
          resources.map(
            // Exclude id from body
            async ({ $clonable, $ephemeral, $expires, $seed, $thumbnails, id, ...data }, idx) => {
              const orderingKey = JSON.stringify([
                $seed ?? false,
                $ephemeral ?? false,
                ...(enforceOrderingGroupByFields ?? []).map((field) => data[field] ?? null),
              ]);
              if (positioning && !lastPositionResources.has(orderingKey)) {
                // The scope of this read has to be the scope the unique position index enforces,
                // or the position it derives is free to collide. That means comparing the ordering
                // fields as jsonb the way the index does, and matching seed and ephemeral exactly
                // rather than only when they are set.
                const orderingGroup = (enforceOrderingGroupByFields ?? []).map((field) =>
                  literal(
                    `COALESCE(data->${sequelize.escape(field)}, 'null'::jsonb) = ${sequelize.escape(
                      JSON.stringify(data[field] ?? null),
                    )}::jsonb`,
                  ),
                );

                lastPositionResources.set(
                  orderingKey,
                  Resource.findOne({
                    attributes: ['Position'],
                    where: {
                      type: resourceType,
                      GroupId: groupId ?? null,
                      Position: { [Op.not]: null },
                      seed: $seed ?? false,
                      ephemeral: $ephemeral ?? false,
                      ...(orderingGroup.length ? { [Op.and]: orderingGroup } : {}),
                    },
                    order: [['Position', 'DESC']],
                    transaction,
                  }),
                );
              }
              const lastPositionResource = await lastPositionResources.get(orderingKey);

              return {
                GroupId: groupId ?? null,
                type: resourceType,
                uuid,
                data,
                AuthorId: appMember?.sub,
                EditorId: appMember?.sub,
                seed: $seed,
                expires: $expires,
                clonable: $clonable,
                ephemeral: $ephemeral,
                Position: positioning
                  ? Number.parseFloat(String(lastPositionResource?.Position ?? 0)) + (idx + 1) * 10
                  : null,
              };
            },
          ),
        ),
        { transaction },
      );

      for (const createdResource of createdResources) {
        createdResource.AuthorId = appMember?.sub;
      }

      const cleanResources = resources.map((resource) => {
        const { $clonable, $ephemeral, $seed, $thumbnails, ...rest } = resource;
        return rest;
      });

      await Asset.bulkCreate(
        preparedAssets.map((asset) => {
          const index = cleanResources.findIndex((resource) => {
            // @ts-expect-error Messed up
            const { $clonable, $ephemeral, $seed, $thumbnails, ...cleanAssetResource } =
              asset.resource;
            return isDeepStrictEqual(resource, cleanAssetResource);
          });
          const {
            clonable = false,
            ephemeral = false,
            id: ResourceId,
            seed = false,
          } = createdResources[index];
          return {
            ...asset,
            ...getCompressedFileMeta(asset),
            GroupId: groupId ?? null,
            ResourceId,
            ResourceType: resourceType,
            AppMemberId: appMember?.sub,
            seed,
            clonable,
            ephemeral,
          };
        }),
        { logging: false, transaction },
      );
    };
    await (publicationTransaction
      ? createResources(publicationTransaction)
      : sequelize.transaction(createResources));
  } catch (error) {
    if (preparedAssets.length) {
      await deleteAppAssetObjects(
        persistedApp,
        preparedAssets.map((asset) => asset.id),
      ).catch(logger.error);
    }

    if (isUniqueConstraintErrorLike(error)) {
      throwResourceUniqueConstraintKoaErrorForResource(
        context,
        resourceType,
        resourceDefinition,
        error as UniqueConstraintError,
      );
    }

    throw error;
  }

  const notify = (): void => {
    processReferenceHooks(persistedApp, createdResources[0], 'create', options, context);
    processHooks(persistedApp, createdResources[0], 'create', options, context);
  };
  if (publicationTransaction) {
    publicationTransaction.afterCommit(notify);
  } else {
    notify();
  }

  return createdResources.map((resource) => resource.toJSON());
}
