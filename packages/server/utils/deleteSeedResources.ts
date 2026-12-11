import { type Context } from 'koa';
import { Op, type Transaction } from 'sequelize';

import { deleteResourceAssetObjects } from './assets.js';
import { processHooks, processReferenceHooks, processReferenceTriggers } from './resource.js';
import { type App, getAppDB } from '../models/index.js';
import { options } from '../options/options.js';

export async function deleteSeedResources(
  app: App,
  context: Context,
  transaction: Transaction,
): Promise<void> {
  const { Resource, sequelize } = await getAppDB(app.id);
  const where = { [Op.or]: [{ seed: true }, ...(app.demoMode ? [{ ephemeral: true }] : [])] };
  const resources = await Resource.findAll({ where, transaction });

  await Resource.destroy({ where: { ...where, ephemeral: false }, transaction });
  if (app.demoMode) {
    const ephemeralResources = await Resource.findAll({
      attributes: ['id', 'type'],
      where: { ephemeral: true },
      paranoid: false,
      transaction,
    });
    await deleteResourceAssetObjects(app.id, sequelize, ephemeralResources, transaction);
    await Resource.destroy({ where: { ephemeral: true }, force: true, transaction });
  }

  for (const resource of resources) {
    await processReferenceTriggers(app, resource, 'delete', context, transaction);
  }

  transaction.afterCommit(() => {
    for (const resource of resources) {
      if (app.definition.resources?.[resource.type]) {
        processReferenceHooks(app, resource, 'delete', options, context);
        processHooks(app, resource, 'delete', options, context);
      }
    }
  });
}
