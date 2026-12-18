import { uploadImageToBuffer } from '@appsemble/node-utils';
import { OrganizationPermission } from '@appsemble/types';
import { type Context } from 'koa';

import { AppCollection, Organization } from '../../../../models/index.js';
import { checkUserOrganizationPermissions } from '../../../../utils/authorization.js';
import {
  handleAppCollectionDomainValidationError,
  normalizeDomain,
} from '../../../../utils/domain.js';

export async function createOrganizationAppCollection(ctx: Context): Promise<void> {
  const {
    pathParams: { organizationId },
    request: { body },
  } = ctx;

  await checkUserOrganizationPermissions({
    context: ctx,
    organizationId,
    requiredPermissions: [OrganizationPermission.CreateAppCollections],
  });

  try {
    const collection = await AppCollection.create({
      name: body.name,
      expertName: body.expertName,
      expertDescription: body.expertDescription,
      expertProfileImage: await uploadImageToBuffer(body.expertProfileImage, true),
      expertProfileImageMimeType: body.expertProfileImage.mime,
      headerImage: await uploadImageToBuffer(body.headerImage, true),
      headerImageMimeType: body.headerImage.mime,
      OrganizationId: organizationId,
      visibility: body.visibility ?? 'public',
      domain: normalizeDomain(body.domain),
    });

    await collection.reload({
      include: [
        {
          model: Organization,
          attributes: ['name'],
        },
      ],
    });

    ctx.response.status = 201;
    ctx.response.body = collection.toJSON();
  } catch (error: unknown) {
    handleAppCollectionDomainValidationError(ctx, error, normalizeDomain(body.domain));
  }
}
