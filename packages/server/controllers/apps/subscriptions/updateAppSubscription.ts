import {
  assertKoaCondition,
  getResourceDefinition,
  getResourceIdWhere,
} from '@appsemble/node-utils';
import { type Context } from 'koa';

import { App, getAppDB } from '../../../models/index.js';

export async function updateAppSubscription(ctx: Context): Promise<void> {
  const {
    pathParams: { appId },
    request: {
      body: { action, endpoint, resource, resourceId, value },
    },
    user: appMember,
  } = ctx;

  const app = await App.findByPk(appId, { attributes: ['definition', 'id'] });
  assertKoaCondition(app != null, ctx, 404, 'App not found');
  const { offline } = getResourceDefinition(app.definition, resource, ctx);
  assertKoaCondition(!offline, ctx, 403, 'Offline resources do not support subscriptions');

  const { AppSubscription, Resource, ResourceSubscription } = await getAppDB(appId);
  const target =
    resourceId == null
      ? null
      : await Resource.findOne({
          attributes: ['id'],
          where: { ...getResourceIdWhere(resourceId), type: resource },
          paranoid: false,
        });
  const appSubscriptions = await AppSubscription.findAll({
    attributes: ['id', 'AppMemberId'],
    include: [
      {
        model: ResourceSubscription,
        where: {
          type: resource,
          action,
          ResourceId: target?.id ?? null,
        },
        required: false,
      },
    ],
    where: { endpoint },
  });

  const [appSubscription] = appSubscriptions;
  assertKoaCondition(appSubscription != null, ctx, 404, 'Subscription not found');
  assertKoaCondition(resourceId == null || target != null, ctx, 404, 'Resource not found');

  if (appMember?.id && !appSubscription.AppMemberId) {
    await appSubscription.update({ AppMemberId: appMember.id });
  }

  const [resourceSubscription] = appSubscription.ResourceSubscriptions;
  if (value !== undefined) {
    if (!value) {
      if (!resourceSubscription) {
        // Subscription didn’t exist in the first place, do nothing
        return;
      }

      // Remove the subscription
      await resourceSubscription.destroy();
      return;
    }

    if (resourceSubscription) {
      // Subscription already exists, do nothing
      return;
    }

    await ResourceSubscription.create({
      AppSubscriptionId: appSubscription.id,
      type: resource,
      action,
      ResourceId: target?.id,
    });
    return;
  }

  // Toggle subscription
  await (resourceSubscription
    ? resourceSubscription.destroy()
    : ResourceSubscription.create({
        AppSubscriptionId: appSubscription.id,
        type: resource,
        action,
        ResourceId: target?.id,
      }));
}
