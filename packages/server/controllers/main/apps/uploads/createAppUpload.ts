import { assertKoaCondition, getSingleGroupId, throwKoaError } from '@appsemble/node-utils';
import { OrganizationPermission } from '@appsemble/types';
import { Metadata } from '@tus/server';
import { type Context } from 'koa';

import { App } from '../../../../models/index.js';
import {
  checkAppPermissions,
  checkUserOrganizationPermissions,
} from '../../../../utils/authorization.js';
import { handleUploadRequest } from '../../../../utils/uploads.js';

export async function createAppUpload(ctx: Context): Promise<void> {
  const {
    pathParams: { appId },
    queryParams: { selectedGroupId },
  } = ctx;
  const app = await App.findByPk(appId, { attributes: ['OrganizationId'] });
  assertKoaCondition(app != null, ctx, 404, 'App not found');

  let metadata: Record<string, string | null> = {};
  try {
    if (ctx.get('upload-metadata')) {
      metadata = Metadata.parse(ctx.get('upload-metadata'));
    }
  } catch {
    throwKoaError(ctx, 400, 'Invalid Upload-Metadata header');
  }

  const { operation, resource } = metadata;
  if (resource) {
    assertKoaCondition(
      operation === 'create' || operation === 'update' || operation === 'patch',
      ctx,
      400,
      'The operation of an upload for a resource must be create, update or patch',
    );
    await checkAppPermissions({
      context: ctx,
      appId,
      groupId: getSingleGroupId(selectedGroupId),
      // The write checks the resource itself. A member who may change any resource also holds the
      // permission to change their own.
      requiredPermissions: [
        operation === 'create'
          ? `$resource:${resource}:create`
          : `$resource:${resource}:own:${operation}`,
      ],
    });
  } else {
    await checkUserOrganizationPermissions({
      context: ctx,
      organizationId: app.OrganizationId,
      requiredPermissions: [OrganizationPermission.CreateAppAssets],
    });
  }

  await handleUploadRequest(ctx);
}
