import {
  defaultLocale,
  remap,
  type ResourceCreateActionDefinition,
  type ResourceDeleteActionDefinition,
  type ResourceDeleteAllActionDefinition,
  type ResourceDeleteBulkActionDefinition,
  type ResourceGetActionDefinition,
  type ResourcePatchActionDefinition,
  type ResourceQueryActionDefinition,
  type ResourceUpdateActionDefinition,
} from '@appsemble/lang-sdk';
import {
  addResourceEtag,
  deleteAppAssetObjects,
  getCompressedFileMeta,
  getDereferencedAssetIds,
  getReachableResourceWhere,
  getRemapperContext,
  getResourceDefinition,
  getResourceIdWhere,
  processResourceBody,
  type QueryParams,
  serializeServerResource,
  uploadAssets,
} from '@appsemble/node-utils';
import { Op } from 'sequelize';

import { type ServerActionParameters } from './index.js';
import { getAppDB } from '../../models/index.js';
import { type ResourceGlobal } from '../../models/apps/Resource.js';
import { lockResourceWithIfMatch } from '../optimisticResourceLock.js';
import {
  parseQuery,
  processHooks,
  processReferenceHooks,
  processReferenceTriggers,
} from '../resource.js';
import { mapKeysRecursively } from '../sequelize.js';

function resolveImplicitIfMatch(actionData: unknown): string | undefined {
  if (actionData && typeof actionData === 'object' && !Array.isArray(actionData)) {
    const etag = (actionData as Record<string, unknown>).$etag;
    if (typeof etag === 'string') {
      return etag;
    }
  }
  return undefined;
}

export async function get({
  action,
  app,
  context,
  data,
  internalContext,
  options,
}: ServerActionParameters<ResourceGetActionDefinition>): Promise<unknown> {
  const { Resource } = await getAppDB(app.id);
  // @ts-expect-error 2345 argument of type is not assignable to parameter of type
  // (strictNullChecks)
  const body = (remap(action.body ?? null, data, internalContext) ?? data) as Record<
    string,
    unknown
  >;

  // Support action.id remapper (like client-side) or fallback to body.id
  // @ts-expect-error 2345 argument of type is not assignable to parameter of type
  const resourceId = action.id ? remap(action.id, data, internalContext) : body?.id;
  if (!resourceId) {
    throw new Error('Missing id');
  }
  body.id = resourceId;

  const { view } = action;
  const resourceDefinition = getResourceDefinition(app.definition, action.resource, context, view);

  const resource = await Resource.findOne({
    include: [
      { association: 'Author', attributes: ['id', 'name'], required: false },
      { association: 'Editor', attributes: ['id', 'name'], required: false },
    ],
    where: {
      [Op.and]: [
        parseQuery({ resourceDefinition, tableName: 'Resource', view }).query,
        {
          ...getResourceIdWhere(resourceId),
          type: action.resource,
          ...mapKeysRecursively(getReachableResourceWhere(app.demoMode)),
        },
      ],
    },
  });

  if (!resource) {
    throw new Error('Resource not found');
  }

  if (!view) {
    return addResourceEtag(resource.toJSON());
  }

  const remapperContext = await getRemapperContext(
    app.toJSON(),
    app.definition.defaultLanguage || defaultLocale,
    options,
    context,
  );

  Object.assign(remapperContext, {
    history: internalContext?.history ?? [],
  });

  // View responses do not carry an $etag: the projection is not the raw
  // resource representation, so an ETag here would either share with the raw
  // resource (RFC 7232 violation) or be meaningless for If-Match round-trips.
  return remap(resourceDefinition.views?.[view].remap ?? null, resource.toJSON(), remapperContext);
}

export async function query({
  action,
  app,
  context,
  data,
  internalContext,
  options,
}: ServerActionParameters<ResourceQueryActionDefinition>): Promise<unknown> {
  const { Resource } = await getAppDB(app.id);
  const { view } = action;
  const queryRemapper = action?.query ?? app.definition.resources?.[action.resource]?.query?.query;

  // @ts-expect-error 2345 argument of type is not assignable to parameter of type
  // (strictNullChecks)
  const queryParams = (remap(queryRemapper ?? null, data, internalContext) || {}) as QueryParams;

  const resourceDefinition = getResourceDefinition(app.definition, action.resource, context, view);

  const parsed = parseQuery({ ...queryParams, resourceDefinition, tableName: 'Resource', view });
  const include = queryParams?.$select?.split?.(',').map((s) => s.trim());

  const resources = await Resource.findAll({
    include: [
      { association: 'Author', attributes: ['id', 'name'], required: false },
      { association: 'Editor', attributes: ['id', 'name'], required: false },
    ],
    order: parsed.order,
    limit: queryParams.$top,
    offset: queryParams.$skip,
    where: {
      [Op.and]: [
        parsed.query,
        {
          type: action.resource,
          ...mapKeysRecursively(getReachableResourceWhere(app.demoMode)),
        },
      ],
    },
  });

  const mappedResources = resources.map((resource) => resource.toJSON({ include }));

  if (!view) {
    return mappedResources.map((resource) => addResourceEtag(resource));
  }

  const remapperContext = await getRemapperContext(
    app.toJSON(),
    app.definition.defaultLanguage || defaultLocale,
    options,
    context,
  );
  Object.assign(remapperContext, {
    history: internalContext?.history ?? [],
  });

  // View responses omit `$etag`; see the same reasoning in `get`.
  return mappedResources.map((resource) =>
    remap(resourceDefinition.views?.[view].remap ?? null, resource, remapperContext),
  );
}

export async function create({
  action,
  app,
  context,
  data,
  internalContext,
  options,
}: ServerActionParameters<ResourceCreateActionDefinition>): Promise<unknown> {
  const { createAppResourcesWithAssets, getAppAssets } = options;

  const body = action.body
    ? ((remap(action.body ?? null, data, internalContext!) ?? data) as
        Record<string, unknown> | Record<string, unknown>[])
    : (data as any);

  const definition = getResourceDefinition(app.definition, action.resource, context);

  const appAssets = await getAppAssets({ context, app: app.toJSON() });

  const [processedBody, preparedAssets] = await processResourceBody(
    context,
    definition,
    undefined,
    undefined,
    appAssets.map((asset) => ({ id: asset.id, name: asset.name })),
    false,
    serializeServerResource(body),
  );

  const resources = Array.isArray(processedBody) ? processedBody : [processedBody];

  const createdResources = await createAppResourcesWithAssets({
    app: app.toJSON(),
    context,
    resources: resources.map((resource) => ({
      ...resource,
      $seed: false,
      $ephemeral: app.demoMode,
      ...(app.demoMode ? { $clonable: false } : {}),
    })),
    preparedAssets,
    resourceType: action.resource,
    options,
  });

  return Array.isArray(processedBody) ? createdResources : addResourceEtag(createdResources[0]);
}

export async function update({
  action,
  app,
  context,
  data: actionData,
  internalContext,
  options,
}: ServerActionParameters<ResourceUpdateActionDefinition>): Promise<unknown> {
  const { Asset, Resource, ResourceVersion, sequelize } = await getAppDB(app.id);
  const body = action.body
    ? ((remap(action.body ?? null, actionData, internalContext!) ?? actionData) as Record<
        string,
        unknown
      >)
    : (actionData as any);

  // Support action.id remapper (like client-side) or fallback to body.id
  // @ts-expect-error 2345 argument of type is not assignable to parameter of type
  const resourceId = action.id ? remap(action.id, actionData, internalContext) : body?.id;
  if (!resourceId) {
    throw new Error('Missing id');
  }
  body.id = resourceId;

  const ifMatch = resolveImplicitIfMatch(actionData);

  const definition = getResourceDefinition(app.definition, action.resource, context);

  const where = {
    ...getResourceIdWhere(resourceId),
    type: action.resource,
    ...mapKeysRecursively(getReachableResourceWhere(app.demoMode)),
  };
  const resource = await Resource.findOne({
    where,
    include: [{ association: 'Author', attributes: ['id', 'name'], required: false }],
  });

  if (!resource) {
    throw new Error('Resource not found');
  }
  const { getAppAssets, getCurrentAppMember } = options;
  const appAssets = await getAppAssets({ context, app: app.toJSON() });
  const appMember = await getCurrentAppMember({ context, app: app.toJSON() });

  const [updatedResource, preparedAssets, deletedAssetIds] = await processResourceBody(
    context,
    definition,
    appAssets
      .filter(
        (asset) => asset.resourceId === resource.publicId && asset.resourceType === action.resource,
      )
      .map((asset) => asset.id),
    resource.expires,
    appAssets.map((asset) => ({ id: asset.id, name: asset.name })),
    false,
    serializeServerResource(body),
  );

  const {
    $clonable: clonable,
    $expires: expires,
    // Exclude id from body
    id,
    ...data
  } = updatedResource as Record<string, unknown>;

  let uploadedAssetIds: string[] = [];

  let updatedResourceModel: ResourceGlobal | undefined;
  try {
    updatedResourceModel = await sequelize.transaction(async (transaction) => {
      const lockedResource = await lockResourceWithIfMatch({
        context,
        transaction,
        Resource,
        where,
        ifMatch,
        resourceType: action.resource,
        resourceId,
      });

      if (preparedAssets.length) {
        await uploadAssets(app, preparedAssets);
        uploadedAssetIds = preparedAssets.map((asset) => asset.id);
      }

      const oldData = lockedResource.data;
      const previousEditorId = lockedResource.EditorId;
      const previousUpdated = lockedResource.updated;
      const promises: Promise<unknown>[] = [
        lockedResource.update(
          { data, clonable, expires, EditorId: appMember?.sub ?? null },
          { transaction },
        ),
      ];

      if (preparedAssets.length) {
        promises.push(
          Asset.bulkCreate(
            preparedAssets.map((asset) => ({
              ...asset,
              ...getCompressedFileMeta(asset),
              GroupId: lockedResource.GroupId,
              ResourceId: lockedResource.id,
              ResourceType: action.resource,
            })),
            { logging: false, transaction },
          ),
        );
      }

      if (definition.history) {
        promises.push(
          ResourceVersion.create(
            {
              ResourceId: lockedResource.id,
              ResourceType: action.resource,
              AppMemberId: previousEditorId,
              created: previousUpdated,
              data: definition.history === true || definition.history.data ? oldData : undefined,
            },
            { transaction },
          ),
        );
      } else if (deletedAssetIds.length) {
        promises.push(Asset.destroy({ where: { id: deletedAssetIds }, transaction }));
      }

      await Promise.all(promises);

      return lockedResource.reload({ include: [{ association: 'Editor' }], transaction });
    });
  } catch (error) {
    if (uploadedAssetIds.length) {
      await deleteAppAssetObjects(app, uploadedAssetIds);
    }
    throw error;
  }

  processReferenceHooks(app, updatedResourceModel!, 'update', options, context);
  processHooks(app, updatedResourceModel!, 'update', options, context);

  return addResourceEtag(updatedResourceModel!.toJSON());
}

export async function patch({
  action,
  app,
  context,
  data: actionData,
  internalContext,
  options,
}: ServerActionParameters<ResourcePatchActionDefinition>): Promise<unknown> {
  const { Asset, Resource, ResourceVersion, sequelize } = await getAppDB(app.id);
  const nestedActionData =
    actionData && typeof actionData === 'object' && !Array.isArray(actionData)
      ? (actionData as Record<string, unknown>)
      : undefined;
  const usesNestedBody =
    !action.body &&
    nestedActionData &&
    nestedActionData.resource &&
    typeof nestedActionData.resource === 'object' &&
    !Array.isArray(nestedActionData.resource) &&
    ('id' in nestedActionData || action.id);
  const body = action.body
    ? ((remap(action.body ?? null, actionData, internalContext!) ?? actionData) as Record<
        string,
        unknown
      >)
    : ((usesNestedBody ? nestedActionData.resource : actionData) as any);

  // Support action.id remapper (like client-side) or fallback to body.id
  // @ts-expect-error 2345 argument of type is not assignable to parameter of type
  const remappedResourceId = action.id ? remap(action.id, actionData, internalContext) : undefined;
  const resourceId = remappedResourceId ?? body?.id ?? nestedActionData?.id;
  if (!resourceId) {
    throw new Error('Missing id');
  }
  // Ensure id is available in body for downstream processing
  body.id = resourceId;

  const ifMatch = resolveImplicitIfMatch(actionData);

  const definition = getResourceDefinition(app.definition, action.resource, context);

  const where = {
    ...getResourceIdWhere(resourceId),
    type: action.resource,
    ...mapKeysRecursively(getReachableResourceWhere(app.demoMode)),
  };
  const resource = await Resource.findOne({
    where,
    include: [{ association: 'Author', attributes: ['id', 'name'], required: false }],
  });

  if (!resource) {
    throw new Error('Resource not found');
  }

  const { getAppAssets, getCurrentAppMember } = options;
  const appAssets = await getAppAssets({ context, app: app.toJSON() });
  const appMember = await getCurrentAppMember({ context, app: app.toJSON() });

  const [patchedResource, preparedAssets, deletedAssetIds] = await processResourceBody(
    context,
    definition,
    appAssets
      .filter(
        (asset) => asset.resourceId === resource.publicId && asset.resourceType === action.resource,
      )
      .map((asset) => asset.id),
    resource.expires,
    appAssets.map((asset) => ({ id: asset.id, name: asset.name })),
    true,
    serializeServerResource(body),
  );

  const {
    $clonable: clonable,
    $expires: expires,
    // Exclude id from body
    id,
    ...data
  } = patchedResource as Record<string, unknown>;

  let uploadedAssetIds: string[] = [];

  let patchedResourceModel: ResourceGlobal | undefined;
  try {
    patchedResourceModel = await sequelize.transaction(async (transaction) => {
      const lockedResource = await lockResourceWithIfMatch({
        context,
        transaction,
        Resource,
        where,
        ifMatch,
        resourceType: action.resource,
        resourceId,
      });

      if (preparedAssets.length) {
        await uploadAssets(app, preparedAssets);
        uploadedAssetIds = preparedAssets.map((asset) => asset.id);
      }

      const oldData = lockedResource.data;
      const patchedData = { ...oldData, ...data };
      const previousEditorId = lockedResource.EditorId;
      const previousUpdated = lockedResource.updated;
      const promises: Promise<unknown>[] = [
        lockedResource.update(
          { data: patchedData, clonable, expires, EditorId: appMember?.sub ?? null },
          { transaction },
        ),
      ];

      if (preparedAssets.length) {
        promises.push(
          Asset.bulkCreate(
            preparedAssets.map((asset) => ({
              ...asset,
              ...getCompressedFileMeta(asset),
              GroupId: lockedResource.GroupId,
              ResourceId: lockedResource.id,
              ResourceType: action.resource,
            })),
            { logging: false, transaction },
          ),
        );
      }

      if (definition.history) {
        promises.push(
          ResourceVersion.create(
            {
              ResourceId: lockedResource.id,
              ResourceType: action.resource,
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
          patchedData,
        );
        if (dereferencedAssetIds.length) {
          promises.push(Asset.destroy({ where: { id: dereferencedAssetIds }, transaction }));
        }
      }

      await Promise.all(promises);

      return lockedResource.reload({ include: [{ association: 'Editor' }], transaction });
    });
  } catch (error) {
    if (uploadedAssetIds.length) {
      await deleteAppAssetObjects(app, uploadedAssetIds);
    }
    throw error;
  }

  return addResourceEtag(patchedResourceModel!.toJSON());
}

export async function remove({
  action,
  app,
  context,
  data,
  internalContext,
  options,
}: ServerActionParameters<ResourceDeleteActionDefinition>): Promise<unknown> {
  const { Resource, sequelize } = await getAppDB(app.id);
  // @ts-expect-error 2345 argument of type is not assignable to parameter of type
  // (strictNullChecks)
  const body = (remap(action.body ?? null, data, internalContext) ?? data) as Record<
    string,
    unknown
  >;

  getResourceDefinition(app.definition, action.resource, context);

  // Support action.id remapper (like client-side) or fallback to body.id
  // @ts-expect-error 2345 argument of type is not assignable to parameter of type
  const resourceId = action.id ? remap(action.id, data, internalContext) : body?.id;
  if (typeof resourceId !== 'string' && typeof resourceId !== 'number') {
    throw new TypeError('Missing id');
  }
  body.id = resourceId;

  const where = {
    ...getResourceIdWhere(resourceId),
    type: action.resource,
    ...mapKeysRecursively(getReachableResourceWhere(app.demoMode)),
  };
  const resource = await Resource.findOne({ where });

  if (!resource) {
    throw new Error('Resource not found');
  }

  const ifMatch = resolveImplicitIfMatch(data);

  await sequelize.transaction(async (transaction) => {
    const locked = await lockResourceWithIfMatch({
      context,
      transaction,
      Resource,
      where,
      ifMatch,
      resourceType: action.resource,
      resourceId,
    });

    processReferenceHooks(app, locked, 'delete', options, context);
    processHooks(app, locked, 'delete', options, context);

    await locked.destroy({ transaction });
  });

  // Returning empty string just like in the client-side resource.delete action.
  return '';
}

export async function removeAll({
  action,
  app,
  context,
  options,
}: ServerActionParameters<ResourceDeleteAllActionDefinition>): Promise<unknown> {
  const { Asset, Resource } = await getAppDB(app.id);
  getResourceDefinition(app.definition, action.resource, context);

  const resources = await Resource.findAll({
    attributes: ['id'],
    where: {
      type: action.resource,
      ...mapKeysRecursively(getReachableResourceWhere(app.demoMode)),
    },
  });

  let deletedAmount = 0;
  while (deletedAmount < resources.length) {
    for (const resource of await Resource.findAll({
      where: {
        id: resources.slice(deletedAmount, deletedAmount + 100).map(({ id }) => id),
      },
      include: [
        {
          model: Asset,
          required: false,
          where: { id: null },
        },
      ],
      limit: 100,
    })) {
      processReferenceHooks(app, resource, 'delete', options, context);
      processHooks(app, resource, 'delete', options, context);

      await processReferenceTriggers(app, resource, 'delete', context);

      await resource.destroy();
    }
    deletedAmount += 100;
  }

  // Returning empty string just like in the client-side resource.delete action.
  return '';
}

export async function removeBulk({
  action,
  app,
  context,
  data,
  options,
}: ServerActionParameters<ResourceDeleteBulkActionDefinition>): Promise<unknown> {
  const { Asset, Resource } = await getAppDB(app.id);
  const body = data as (number | string)[];

  getResourceDefinition(app.definition, action.resource, context);

  let deletedAmount = 0;
  while (deletedAmount < body.length) {
    for (const resource of await Resource.findAll({
      where: {
        [Op.or]: body.slice(deletedAmount, deletedAmount + 100).map(getResourceIdWhere),
        type: action.resource,
        ...mapKeysRecursively(getReachableResourceWhere(app.demoMode)),
      },
      include: [
        {
          model: Asset,
          required: false,
          where: { id: null },
        },
      ],
      limit: 100,
    })) {
      processReferenceHooks(app, resource, 'delete', options, context);
      processHooks(app, resource, 'delete', options, context);

      await processReferenceTriggers(app, resource, 'delete', context);

      await resource.destroy();
    }
    deletedAmount += 100;
  }

  // Returning empty string just like in the client-side resource.delete action.
  return '';
}
