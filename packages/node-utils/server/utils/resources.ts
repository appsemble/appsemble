import { type AppDefinition, type ResourceDefinition, uuidPattern } from '@appsemble/lang-sdk';
import { type App } from '@appsemble/types';
import { type Context } from 'koa';

import { throwKoaError } from '../../koa.js';
import { logger } from '../../logger.js';
import { type FindOptions, type Options, type OrderItem, type WhereOptions } from '../types.js';

/**
 * The `selectedGroupId` value representing the app-wide (ungrouped) scope, as
 * opposed to a concrete group id.
 */
export const appWideGroupId = -1;

/**
 * Get which resources of its type a request selects.
 *
 * Offline resources don't belong to a group, so a selected group has no effect on them, and an app
 * member only reaches their own.
 *
 * @param ctx The Koa context of the request.
 * @param definition The app definition.
 * @returns Whether to select only the resources of the user, and the IDs of the selected groups.
 */
export function getResourceSelection(
  { client, pathParams: { resourceType }, queryParams: { $own, selectedGroupId } }: Context,
  { resources }: AppDefinition,
): { own?: boolean; selectedGroupId?: number[] } {
  return resources?.[resourceType]?.offline
    ? { own: $own || Boolean(client && 'app' in client) }
    : { own: $own, selectedGroupId };
}

/**
 * Collapse a `selectedGroupId` selection to a single group for operations that
 * are inherently scoped to one group (create, update, reorder).
 *
 * @param selectedGroupId The selected group ids from the query parameters.
 * @returns The first concrete group id, or null for the app-wide scope.
 */
export function getSingleGroupId(selectedGroupId: number[] = []): number | null {
  const [groupId] = selectedGroupId;
  return groupId != null && groupId > 0 ? groupId : null;
}

/**
 * Build a resource `GroupId` filter for operations that may span multiple
 * groups (query, delete).
 *
 * The app-wide scope (`appWideGroupId`, or an empty selection) matches
 * resources without a group; concrete ids match resources in those groups.
 *
 * @param selectedGroupId The selected group ids from the query parameters.
 * @returns A value for a resource `GroupId` where clause.
 */
export function getGroupIdWhere(selectedGroupId: number[] = []): WhereOptions[string] {
  const groupIds = selectedGroupId.filter((id) => id > 0);
  const includeUngrouped = selectedGroupId.length === 0 || selectedGroupId.includes(appWideGroupId);

  if (!groupIds.length) {
    return null;
  }

  return includeUngrouped ? { or: [{ in: groupIds }, null] } : { in: groupIds };
}

/**
 * Parse the ID of a resource in a request path.
 *
 * @param id The ID as it occurs in the path.
 * @returns The number the server assigned, or the UUID the client created the resource with.
 */
export function parseResourceId(id: string): number | string {
  return uuidPattern.test(id) ? id.toLowerCase() : Number(id);
}

/**
 * Build a filter that matches a resource by its public ID.
 *
 * A resource with a UUID also has a numeric database key. That key is internal, so a numeric ID
 * only matches resources without a UUID.
 *
 * @param id The public ID of the resource.
 * @returns The where clause entries that match the resource.
 */
export function getResourceIdWhere(id: unknown): WhereOptions {
  return typeof id === 'string' && uuidPattern.test(id) ? { uuid: id } : { id, uuid: null };
}

/**
 * Build the resource filter for the resources an app member can reach: those that have not
 * expired and, in demo apps, the ephemeral resources that are not seed resources.
 *
 * @param demoMode Whether the app is a demo app.
 * @returns Resource where clause attributes to combine with the other filters of a lookup.
 */
export function getReachableResourceWhere(demoMode: boolean): WhereOptions {
  return {
    expires: { or: [{ gt: new Date() }, null] },
    ...(demoMode ? { seed: false, ephemeral: true } : {}),
  };
}

export function generateResourceQuery(
  ctx: Context,
  { parseQuery }: Options,
  resourceDefinition?: ResourceDefinition,
): { order: OrderItem[]; where: WhereOptions } {
  try {
    return parseQuery({
      $filter: ctx.queryParams.$filter,
      $orderby: ctx.queryParams.$orderby,
      // @ts-expect-error 2322 null is not assignable to type (strictNullChecks)
      resourceDefinition,
      tableName: 'Resource',
      view: ctx.queryParams.view,
    });
  } catch (error: unknown) {
    if (error instanceof Error) {
      throwKoaError(ctx, 400, 'Unable to process this query', { syntaxError: error.message });
    }
    logger.error(error);
    throwKoaError(ctx, 400, 'Unable to process this query');
  }
}

export async function deleteResourcesRecursively(
  type: string,
  app: App,
  options: Options,
  context: Context,
): Promise<void> {
  const { deleteAppResource, getAppResources } = options;

  const referencingResources = Object.entries(app.definition.resources ?? {}).filter(
    ([, resourceDefinition]) =>
      Object.values(resourceDefinition.references ?? {}).find(
        (resourceReference) => resourceReference.resource === type,
      ),
  );

  for (const [referencingResourceType] of referencingResources) {
    await deleteResourcesRecursively(referencingResourceType, app, options, context);
  }

  const resourcesToDeleteFindOptions: FindOptions = {
    attributes: ['id'],
    where: {
      type,
      or: [{ seed: true }, { ephemeral: true }],
    },
  };

  const resourcesToDelete = await getAppResources({
    app,
    findOptions: resourcesToDeleteFindOptions,
    type,
    context,
  });

  for (const resourceToDelete of resourcesToDelete) {
    await deleteAppResource({
      app,
      context,
      options,
      id: resourceToDelete.id,
      type,
    });
  }
}
