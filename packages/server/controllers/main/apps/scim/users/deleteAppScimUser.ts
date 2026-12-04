import { scimAssert } from '@appsemble/node-utils';
import { type Context } from 'koa';

import { getAppDB } from '../../../../../models/index.js';

export async function deleteAppScimUser(ctx: Context): Promise<void> {
  const {
    pathParams: { appId, userId },
  } = ctx;
  const { AppMember } = await getAppDB(appId);
  const deletedRows = await AppMember.destroy({ where: { id: userId } });
  scimAssert(deletedRows, ctx, 404, 'User not found');
}
