import { createUpdateAppResourceController } from '@appsemble/node-utils';
import { type Middleware } from 'koa';

import { createAppResourceWithId } from './createAppResourceWithId.js';
import { options } from '../../../../options/options.js';

const updateExistingAppResource = createUpdateAppResourceController(options);

export const updateAppResource: Middleware = (ctx, next) =>
  ctx.get('If-None-Match') === '*'
    ? createAppResourceWithId(ctx)
    : updateExistingAppResource(ctx, next);
