import { type Context } from 'koa';

import { Organization, OrganizationSso, OrganizationSsoDomain } from '../../../../models/index.js';
import { isOrganizationSsoIssuerAllowed } from '../../../../utils/organizationOidc.js';
import { normalizeOrganizationSsoDomain } from '../../../../utils/organizationSsoDomain.js';
import { assertSlidingWindowRateLimit } from '../../../../utils/ratelimit/assertSlidingWindowRateLimit.js';

export async function discoverOrganizationSso(ctx: Context): Promise<void> {
  // The answers are the same for every account, so one generous limit per IP address stops bulk
  // lookups while a whole organization behind one shared IP address signs in.
  await assertSlidingWindowRateLimit(ctx, 'discoverOrganizationSso', 1000, 15 * 60 * 1000);
  const { email } = ctx.request.body;
  ctx.set('Cache-Control', 'no-store');
  let domain: string;
  try {
    domain = normalizeOrganizationSsoDomain(email.slice(email.lastIndexOf('@') + 1));
  } catch {
    ctx.body = { organizations: [] };
    return;
  }
  const claims = await OrganizationSsoDomain.findAll({
    where: { domain },
    include: [
      {
        model: OrganizationSso,
        required: true,
        include: [{ model: Organization, required: true }],
      },
    ],
    order: [['OrganizationId', 'ASC']],
  });
  ctx.body = {
    organizations: claims
      .map((claim) => claim.OrganizationSso!)
      .filter((sso) => isOrganizationSsoIssuerAllowed(sso))
      .map((sso) => ({
        id: sso.OrganizationId,
        name: sso.Organization!.name || sso.OrganizationId,
        ssoName: sso.name,
      })),
  };
}
