import {
  type AppDefinition,
  defaultLocale,
  getAppInheritedRoles,
  getAppRoles,
  type NotificationDefinition,
  remap,
  type ResourceDefinition,
  type ResourceReferenceActionTrigger,
} from '@appsemble/lang-sdk';
import {
  appWideGroupId,
  getRemapperContext,
  type Options,
  type QueryParams,
  throwKoaError,
} from '@appsemble/node-utils';
import { type DefaultContext, type DefaultState, type ParameterizedContext } from 'koa';
import { isEqual } from 'lodash-es';
import {
  literal,
  type ModelStatic,
  Op,
  type Order,
  type Transaction,
  type WhereAttributeHashValue,
  type WhereOptions,
} from 'sequelize';
import { type Literal } from 'sequelize/types/utils';

import { getAppMemberIdsByRoles } from './appMember.js';
import { type FieldType, odataFilterToSequelize, odataOrderbyToSequelize } from './odata.js';
import { sendNotification, type SendNotificationOptions } from './sendNotification.js';
import {
  type App,
  type AppSubscription,
  getAppDB,
  getDB,
  type Resource,
  trackBackgroundTask,
} from '../models/index.js';

function renameOData(name: string): string {
  switch (name) {
    case '__created__':
      return 'created';
    case '__updated__':
      return 'updated';
    case '__author__':
      return 'AuthorId';
    case '__group__':
      return 'GroupId';
    case '__seed__':
      return 'seed';
    case '__ephemeral__':
      return 'ephemeral';
    case '__clonable__':
      return 'clonable';
    case 'id':
      return name;
    case 'Position':
      return 'Position';
    default:
      return `data.${name}`;
  }
}

export function renameODataWithCasting(name: string, type?: FieldType): Literal | string {
  switch (name) {
    case '__created__':
      return 'created';
    case '__updated__':
      return 'updated';
    case '__author__':
      return 'AuthorId';
    case '__group__':
      return 'GroupId';
    case 'id':
      return name;
    case 'Position':
      return 'Position';
    default:
      return type === 'string'
        ? `data.${name}`
        : literal(`("Resource"."data"#>${getDB().escape(`{${name}}`)})`);
  }
}

async function sendSubscriptionNotifications(
  app: App,
  notification: NotificationDefinition,
  resourceAppMemberId: string,
  resourceType: string,
  action: 'create' | 'delete' | 'update',
  resourceId: number,
  options: SendNotificationOptions,
): Promise<void> {
  const { AppSubscription, ResourceSubscription } = await getAppDB(app.id);
  const to = notification.to || [];
  const roles = to.filter((n) => n !== '$author');
  const author = resourceAppMemberId && to.includes('$author');
  const subscribers = notification.subscribe;

  if (!roles.length && !author && !subscribers) {
    return;
  }

  const subscriptions: AppSubscription[] = [];

  if (roles.length || author) {
    const { security } = app.definition;
    // Members whose role inherits a listed role are notified as well.
    const notifiedRoles = new Set([
      ...roles,
      ...getAppRoles(security).filter((role) =>
        getAppInheritedRoles(security!, [role]).some((inherited) => roles.includes(inherited)),
      ),
    ]);
    const memberIds = [
      ...(await getAppMemberIdsByRoles(app.id, [...notifiedRoles])),
      ...(author ? [resourceAppMemberId] : []),
    ];
    const roleSubscribers = await AppSubscription.findAll({
      attributes: ['id', 'auth', 'p256dh', 'endpoint'],
      where: { AppMemberId: memberIds },
    });

    subscriptions.push(...roleSubscribers);
  }

  if (subscribers) {
    const resourceSubscribers = await AppSubscription.findAll({
      attributes: ['id', 'auth', 'p256dh', 'endpoint'],
      include: [
        {
          model: ResourceSubscription,
          attributes: ['ResourceId'],
          where: {
            type: resourceType,
            action,
            ...(resourceId
              ? { ResourceId: { [Op.or]: [null, resourceId] } }
              : { ResourceId: null }),
          },
        },
      ],
    });

    subscriptions.push(...resourceSubscribers);
  }

  for (const subscription of subscriptions) {
    sendNotification(app, subscription, options);
  }
}

async function runHooks(
  app: App,
  resource: Resource,
  action: 'create' | 'delete' | 'update',
  options: Options,
  context: ParameterizedContext<DefaultState, DefaultContext, any>,
): Promise<void> {
  if (!resource) {
    return;
  }

  // Since we're accepting a resource from arguments, it's quite likely a defined one
  const resourceDefinition = app.definition.resources![resource.type]!;

  if (resourceDefinition[action]?.hooks?.notification) {
    const { notification } = resourceDefinition[action].hooks;
    const { data } = notification;

    const r = {
      ...resource.data,
      id: resource.publicId,
      $created: resource.created,
      $updated: resource.updated,
    };

    const remapperContext = await getRemapperContext(
      app.toJSON(),
      app.definition.defaultLanguage || defaultLocale,
      options,
      context,
    );

    const title = (data?.title ? remap(data.title, r, remapperContext) : resource.type) as string;
    const content = (
      data?.content
        ? remap(data.content, r, remapperContext)
        : `${action.charAt(0).toUpperCase()}${action.slice(1)}d ${resource.publicId}`
    ) as string;
    const link = data?.link ? remap(data.link, r, remapperContext) : undefined;

    await sendSubscriptionNotifications(
      app,
      notification,
      // Don't send notifications to the creator when creating
      // @ts-expect-error 2322 null is not assignable to type (strictNullChecks)
      action === 'create' ? null : resource.AuthorId,
      resource.type,
      action,
      resource.id,
      {
        title,
        body: content,
        link,
      },
    );
  }
}

// Run resource notification hooks as tracked background work so a caller can leave it running after
// responding, without a teardown dropping the app database out from under its queries and without
// leaking an unhandled rejection.
export function processHooks(
  app: App,
  resource: Resource,
  action: 'create' | 'delete' | 'update',
  options: Options,
  context: ParameterizedContext<DefaultState, DefaultContext, any>,
): Promise<void> {
  return trackBackgroundTask(runHooks(app, resource, action, options, context));
}

async function runReferenceHooks(
  app: App,
  resource: Resource,
  action: 'create' | 'delete' | 'update',
  options: Options,
  context: ParameterizedContext<DefaultState, DefaultContext, any>,
): Promise<void> {
  const { Resource } = await getAppDB(app.id);
  if (!resource) {
    return;
  }
  await Promise.all(
    Object.entries(app.definition.resources?.[resource.type].references ?? {}).map(
      async ([propertyName, reference]) => {
        if (!reference[action]?.triggers?.length) {
          // Do nothing
          return;
        }

        const { triggers } = reference[action];
        const ids = [].concat(resource.data[propertyName]);
        const parents = await Resource.findAll({
          where: { id: ids, type: reference.resource },
        });

        await Promise.all(
          parents.map((parent) =>
            Promise.all(
              triggers.map((trigger) => processHooks(app, parent, trigger.type, options, context)),
            ),
          ),
        );
      },
    ),
  );
}

// Run resource reference hooks as tracked background work (see trackBackgroundTask).
export function processReferenceHooks(
  app: App,
  resource: Resource,
  action: 'create' | 'delete' | 'update',
  options: Options,
  context: ParameterizedContext<DefaultState, DefaultContext, any>,
): Promise<void> {
  return trackBackgroundTask(runReferenceHooks(app, resource, action, options, context));
}

/**
 * Get the references to a resource type that define triggers for an action on its resources.
 *
 * @param definition The app definition whose resources to search.
 * @param type The referenced resource type.
 * @param action The action on a resource of the referenced type.
 * @returns For each referencing resource type, its name, its referencing property and the
 *   triggers of the reference.
 */
export function getReferenceTriggers(
  definition: AppDefinition,
  type: string,
  action: 'create' | 'delete' | 'update',
): { childName: string; referencedProperty: string; triggers: ResourceReferenceActionTrigger[] }[] {
  const resourceReferences = [];
  for (const [resourceName, resourceDefinition] of Object.entries(definition.resources || {})) {
    const [referencedProperty, referenceToParent] =
      Object.entries(resourceDefinition.references ?? {}).find(
        ([, reference]) => reference.resource === type && Boolean(reference[action]),
      ) ?? [];

    if (referenceToParent) {
      resourceReferences.push({
        childName: resourceName,
        referencedProperty: referencedProperty!,
        triggers: referenceToParent[action]!.triggers,
      });
    }
  }
  return resourceReferences;
}

export async function processReferenceTriggers(
  app: App,
  parent: Resource,
  action: 'create' | 'delete' | 'update',
  context: ParameterizedContext<DefaultState, DefaultContext, any>,
  transaction?: Transaction,
): Promise<void> {
  const { Resource } = await getAppDB(app.id);
  const resourceReferences = getReferenceTriggers(app.definition, parent.type, action);

  const childResources: Record<string, Resource[]> = {};
  const childPromises = resourceReferences.map(async ({ childName, referencedProperty }) => {
    childResources[childName] = await Resource.findAll({
      where: { type: childName, [`data.${referencedProperty}`]: parent.id },
      transaction,
    });
  });

  await Promise.all(childPromises);

  const triggerPromises = [];
  for (const resourceReference of resourceReferences) {
    const { childName, referencedProperty, triggers } = resourceReference;

    if (childResources[childName].length > 0) {
      switch (action) {
        case 'delete':
          if (triggers.some((trigger) => !trigger.cascade)) {
            return throwKoaError(
              context,
              400,
              `Cannot delete resource ${parent.id}. There is a resource of type ${childName} that references it.`,
            );
          }
          break;
        default:
          break;
      }
    }

    for (const child of childResources[childName]) {
      triggerPromises.push(
        await Promise.all(
          triggers.map(async (trigger) => {
            switch (trigger.cascade) {
              case 'update':
                await child.update(
                  {
                    data: { ...child.data, [referencedProperty]: null },
                  },
                  { transaction },
                );
                break;
              case 'delete':
                await child.destroy({ transaction });
                break;
              default:
                break;
            }
          }),
        ),
      );
    }
  }

  await Promise.all(triggerPromises);
}

/**
 * Build a Sequelize resource `GroupId` filter for operations that may span
 * multiple groups (query, delete).
 *
 * The app-wide scope (`appWideGroupId`, or an empty selection) matches
 * resources without a group; concrete ids match resources in those groups.
 *
 * @param selectedGroupId The selected group ids from the query parameters.
 * @returns A value for a resource `GroupId` where clause.
 */
export function getGroupIdWhere(
  selectedGroupId: number[] = [],
): WhereAttributeHashValue<number | null> {
  const groupIds = selectedGroupId.filter((id) => id > 0);
  const includeUngrouped = selectedGroupId.length === 0 || selectedGroupId.includes(appWideGroupId);

  if (!groupIds.length) {
    return null;
  }

  return includeUngrouped ? { [Op.or]: [{ [Op.in]: groupIds }, null] } : { [Op.in]: groupIds };
}

/**
 * Generate Sequelize filter objects based on ODATA filters present in the request.
 *
 * A query through a view only selects the resources that match the view's filter, and filters
 * and sorts only on the properties the view returns unchanged: all of them for `root: null`, or
 * those of `object.from` entries such as `table: { prop: table }`. Otherwise it could select
 * resources by what the view leaves out.
 *
 * @param query The query parameters to extract the parameters from.
 * @returns An object containing the generated order and query options.
 */
export function parseQuery({
  $filter,
  $orderby,
  resourceDefinition,
  tableName,
  view,
}: Pick<QueryParams, '$filter' | '$orderby'> & {
  resourceDefinition: ResourceDefinition;
  tableName: string;
  view?: string;
}): {
  order: Order;
  query: WhereOptions;
} {
  const viewDefinition = view ? resourceDefinition.views?.[view] : undefined;
  const remapper = viewDefinition?.remap as { 'object.from'?: Record<string, unknown> } | undefined;
  const assertViewReturns = (name: string): void => {
    // The query passes `$created` and the like as `__created__`.
    const property = name.split('/')[0].replace(/^__(\w+)__$/, '$$$1');
    if (
      viewDefinition &&
      !isEqual(remapper, { root: null }) &&
      !isEqual(remapper?.['object.from']?.[property], { prop: property })
    ) {
      throw new Error(`View ${view} does not return ${property}`);
    }
  };
  const order = $orderby
    ? odataOrderbyToSequelize(
        $orderby
          .replaceAll(/(^|\B)\$created(\b|$)/g, '__created__')
          .replaceAll(/(^|\B)\$updated(\b|$)/g, '__updated__'),
        (name, type) => {
          assertViewReturns(name);
          return renameODataWithCasting(name, type);
        },
        resourceDefinition,
      )
    : undefined;
  const filterToSequelize = (filter: string, rename: (name: string) => string): WhereOptions =>
    odataFilterToSequelize(
      filter
        .replaceAll(/(^|\B)\$created(\b|$)/g, '__created__')
        .replaceAll(/(^|\B)\$updated(\b|$)/g, '__updated__')
        .replaceAll(/(^|\B)\$author\/id(\b|$)/g, '__author__')
        .replaceAll(/(^|\B)\$group\/id(\b|$)/g, '__group__')
        .replaceAll(/(^|\B)\$clonable(\b|$)/g, '__clonable__')
        .replaceAll(/(^|\B)\$seed(\b|$)/g, '__seed__')
        .replaceAll(/(^|\B)\$ephemeral(\b|$)/g, '__ephemeral__'),
      tableName,
      rename,
      ['data'],
      'uuid',
    );
  const requestFilter =
    $filter &&
    filterToSequelize($filter, (name) => {
      assertViewReturns(name);
      return renameOData(name);
    });
  const viewFilter =
    viewDefinition?.filter && filterToSequelize(viewDefinition.filter, renameOData);
  const toSql = (where: WhereOptions): string =>
    (
      getDB().getQueryInterface().queryGenerator as {
        whereItemsQuery: (where: WhereOptions) => string;
      }
    ).whereItemsQuery(where);
  // PostgreSQL evaluates the conditions of a query in any order. A filter of the request that
  // raises an error, such as a substring of negative length, would then tell resources outside
  // the view apart, so a CASE runs it only for the resources of the view.
  const query =
    requestFilter && viewFilter
      ? {
          [Op.and]: [
            viewFilter,
            literal(`CASE WHEN ${toSql(viewFilter)} THEN ${toSql(requestFilter)} ELSE false END`),
          ],
        }
      : requestFilter || viewFilter;

  // @ts-expect-error 2322 null is not assignable to type (strictNullChecks)
  return { order, query };
}

export async function reseedResourcesRecursively(
  appDefinition: AppDefinition,
  Resource: ModelStatic<Resource>,
  resourcesToReseed: Resource[],
): Promise<void> {
  const reseededIds: Record<string, number[]> = {};
  const seededTypes = new Set(resourcesToReseed.map(({ type }) => type));

  const reseedType = async (type: string): Promise<void> => {
    if (reseededIds[type]) {
      return;
    }
    reseededIds[type] = [];

    const references = Object.entries(appDefinition.resources?.[type]?.references ?? {});
    for (const [, { resource: referencedType }] of references) {
      if (seededTypes.has(referencedType)) {
        await reseedType(referencedType);
      }
    }

    for (const resource of resourcesToReseed.filter((seed) => seed.type === type)) {
      const data = { ...resource.dataValues.data };
      for (const [property, { resource: referencedType }] of references) {
        const index = data[`$${referencedType}`];
        if (index != null && reseededIds[referencedType]) {
          data[property] = reseededIds[referencedType][index];
        }
      }
      const { id } = await Resource.create({
        ...resource.dataValues,
        ephemeral: true,
        seed: false,
        data,
      });
      reseededIds[type].push(id);
    }
  };

  for (const type of seededTypes) {
    await reseedType(type);
  }
}
