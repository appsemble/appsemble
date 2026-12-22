import { type AppDefinition } from '@appsemble/lang-sdk';
import {
  assertKoaCondition,
  getResourceDefinition,
  getSingleGroupId,
  processResourceBody,
  setResourceEtagHeader,
  throwKoaError,
  throwResourcePreconditionFailedKoaError,
} from '@appsemble/node-utils';
import { uuidPattern } from '@appsemble/utils';
import { type Context } from 'koa';

import { App, getAppDB } from '../../../../models/index.js';
import { createAppResourcesWithAssets, getAppAssets } from '../../../../options/index.js';
import { options } from '../../../../options/options.js';
import { checkAppPermissions } from '../../../../utils/authorization.js';

/**
 * Check whether resources of a type refer to other resources, or can be referred to.
 *
 * @param definition The app definition.
 * @param resourceType The name of the resource type.
 * @returns Whether the resource type takes part in a reference.
 */
function hasReferences({ members, resources }: AppDefinition, resourceType: string): boolean {
  return (
    Object.keys(resources![resourceType].references ?? {}).length > 0 ||
    Object.values(resources!)
      .flatMap(({ references }) => Object.values(references ?? {}))
      .concat(Object.values(members?.properties ?? {}).flatMap(({ reference }) => reference ?? []))
      .some(({ resource }) => resource === resourceType)
  );
}

/**
 * Create a resource under a UUID the client generated.
 *
 * Only the request that stores the resource creates it. Every other request for the same ID is told
 * that the ID is in use, so a client can safely repeat a request whose response it did not receive.
 *
 * @param ctx The Koa context.
 */
export async function createAppResourceWithId(ctx: Context): Promise<void> {
  const {
    pathParams: { appId, resourceId, resourceType },
    queryParams: { selectedGroupId },
  } = ctx;
  const groupId = getSingleGroupId(selectedGroupId);

  const app = await App.findByPk(appId, { attributes: ['definition', 'demoMode', 'id'] });
  assertKoaCondition(app != null, ctx, 404, 'App not found');
  assertKoaCondition(ctx.user != null, ctx, 401, 'User is not authenticated');
  const definition = getResourceDefinition(app.definition, resourceType, ctx);
  await checkAppPermissions({
    context: ctx,
    appId,
    requiredPermissions: [`$resource:${resourceType}:create`],
    groupId,
  });

  assertKoaCondition(
    uuidPattern.test(String(resourceId)),
    ctx,
    400,
    'A resource can only be created under an ID that is a UUID',
  );
  assertKoaCondition(
    Boolean(ctx.is('application/json')),
    ctx,
    400,
    'A resource created under its own ID must be sent as JSON',
  );
  const { Resource } = await getAppDB(appId);
  const assertIdIsFree = async (): Promise<void> => {
    const existing = await Resource.findOne({
      attributes: ['id', 'deleted'],
      where: { type: resourceType, uuid: resourceId },
      paranoid: false,
    });
    if (existing?.deleted) {
      throwKoaError(ctx, 410, 'This resource has been deleted');
    }
    if (existing) {
      throwKoaError(ctx, 412, 'A resource with this ID already exists', {
        code: 'RESOURCE_ALREADY_EXISTS',
        resourceId,
        resourceType,
      });
    }
  };

  // This comes before the validation, so a repeated request gets the same answer after the definition
  // of the resource type changed.
  await assertIdIsFree();

  // `If-Match` requires a current version, which a free ID does not have.
  if (ctx.get('If-Match')) {
    throwResourcePreconditionFailedKoaError(ctx, resourceType, resourceId);
  }
  assertKoaCondition(
    !hasReferences(app.definition, resourceType),
    ctx,
    400,
    'A resource type with references does not support client-generated IDs',
  );

  const assets = await getAppAssets({ app: app.toJSON(), context: ctx });
  const [resource] = await processResourceBody(
    ctx,
    definition,
    assets.map(({ id }) => id),
    undefined,
    assets.map(({ id, name }) => ({ id, name })),
  );

  try {
    const [created] = await createAppResourcesWithAssets({
      app: app.toJSON(),
      context: ctx,
      groupId,
      options,
      preparedAssets: [],
      resources: [
        {
          ...resource,
          $seed: false,
          $ephemeral: app.demoMode,
          ...(app.demoMode ? { $clonable: false } : {}),
        },
      ],
      resourceType,
      uuid: String(resourceId),
    });
    ctx.status = 201;
    ctx.body = created;
    setResourceEtagHeader(ctx, created);
  } catch (error) {
    // A concurrent request for the same ID can fail on any unique index.
    await assertIdIsFree();
    throw error;
  }
}
