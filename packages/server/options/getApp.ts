import { type GetAppParams } from '@appsemble/node-utils';
import { type App as AppInterface } from '@appsemble/types';
import { type FindOptions } from 'sequelize';

import { AppSnapshot } from '../models/index.js';
import { getApp as getServerApp } from '../utils/app.js';

export async function getApp({ context, query }: GetAppParams): Promise<AppInterface | null> {
  const { app } = await getServerApp(context, {
    ...query,
    include: [
      ...(query?.include || []),
      { model: AppSnapshot, attributes: ['id'], order: [['created', 'DESC']], limit: 1 },
    ],
  } as FindOptions);
  return app ? app.toJSON(['yaml']) : null;
}
