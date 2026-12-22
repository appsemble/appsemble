import { assertKoaCondition } from '@appsemble/node-utils';
import { type SubscriptionResponse } from '@appsemble/types';
import { type Context } from 'koa';

import { App, getAppDB } from '../../../models/index.js';

export async function getAppSubscription(ctx: Context): Promise<void> {
  const {
    pathParams: { appId },
    query: { endpoint },
  } = ctx;
  const app = await App.findByPk(appId, {
    attributes: ['definition'],
  });
  assertKoaCondition(app != null, ctx, 404, 'App not found');

  const { AppSubscription, Resource, ResourceSubscription } = await getAppDB(appId);
  const appSubscription = await AppSubscription.findOne({
    attributes: ['id'],
    include: [
      {
        model: ResourceSubscription,
        include: [{ model: Resource, attributes: ['id', 'uuid'], paranoid: false }],
      },
    ],
    where: { endpoint },
  });

  assertKoaCondition(appSubscription != null, ctx, 404, 'Subscription not found');

  const resources: SubscriptionResponse = {};
  if (app.definition.resources) {
    for (const resource of Object.keys(app.definition.resources)) {
      resources[resource] = { create: false, update: false, delete: false };
    }
  }

  for (const { Resource: resource, action, type } of appSubscription.ResourceSubscriptions) {
    if (!action || !type || !resources[type]) {
      continue;
    }

    if (resource) {
      const { publicId } = resource;
      if (!resources[type].subscriptions) {
        resources[type].subscriptions = {};
      }

      if (!resources[type].subscriptions[publicId]) {
        resources[type].subscriptions[publicId] = { update: false, delete: false };
      }

      resources[type].subscriptions[publicId][action] = true;
    } else {
      resources[type][action] = true;
    }
  }
  ctx.body = resources;
}
