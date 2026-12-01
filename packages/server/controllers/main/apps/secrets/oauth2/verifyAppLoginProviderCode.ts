import { assertKoaCondition, throwKoaError } from '@appsemble/node-utils';
import { type Context } from 'koa';
import { authorizationCodeGrant, fetchUserInfo } from 'openid-client';
import { Op } from 'sequelize';

import { App, type AppMember, getAppDB } from '../../../../../models/index.js';
import { appLoginFlowCookie, getAppLoginConfiguration } from '../../../../../utils/appLogin.js';
import { resolveAppSetting } from '../../../../../utils/appSettings.js';
import { argv } from '../../../../../utils/argv.js';
import {
  assertSameOrigin,
  checkAppSecurityPolicy,
  handleUniqueAppMemberEmailIndex,
} from '../../../../../utils/auth.js';
import {
  hasLoginRoleMappings,
  normalizeLoginGroups,
  resolveLoginRoleMappings,
  syncLoginRoleMappings,
} from '../../../../../utils/loginRoleMappings.js';
import { createAppOAuth2AuthorizationCode } from '../../../../../utils/oauth2.js';
import { type OidcFlow, takeOidcFlow } from '../../../../../utils/organizationOidc.js';

export async function verifyAppLoginProviderCode(ctx: Context): Promise<void> {
  const {
    pathParams: { appId },
    request: {
      body: { code, iss, redirectUri, scope, state, timezone },
    },
    user: authSubject,
  } = ctx;
  assertSameOrigin(ctx);
  const flow = takeOidcFlow<OidcFlow & { appId: number }>(ctx, appLoginFlowCookie(appId));
  assertKoaCondition(
    flow != null && flow.appId === appId && flow.expires > Date.now() && flow.state === state,
    ctx,
    401,
    'The login has expired',
  );

  const app = await App.findByPk(appId, {
    // The domain verifies the redirect URI.
    attributes: [
      'definition',
      'domain',
      'id',
      'inheritedLoginRoleMappings',
      'OrganizationId',
      'path',
    ],
  });
  assertKoaCondition(app != null, ctx, 404, 'App not found');

  const provider = await resolveAppSetting('login', appId);
  assertKoaCondition(
    provider != null && provider.source !== 'app',
    ctx,
    404,
    'The app does not log in through an inherited login provider',
  );
  const { issuer } = provider.value;

  const {
    AppMember,
    AppMemberAssignedRole,
    AppOAuth2Authorization,
    AppOAuth2Identity,
    AppOAuth2Secret,
  } = await getAppDB(appId);
  const roleMappings = app.inheritedLoginRoleMappings;
  // Inheriting the provider never drops the group gating of the app's own OAuth2 secrets, such as
  // under a lock or while they lack a client secret.
  assertKoaCondition(
    hasLoginRoleMappings(roleMappings) ||
      !(await AppOAuth2Secret.findAll({ attributes: ['roleMappings'] })).some((secret) =>
        hasLoginRoleMappings(secret.roleMappings),
      ),
    ctx,
    403,
    'The app needs role mappings for its inherited login provider before its members can log in',
    { error: 'access_denied' },
  );

  const callbackUrl = new URL('/callback', argv.host);
  callbackUrl.searchParams.set('code', code);
  callbackUrl.searchParams.set('state', state);
  if (iss) {
    callbackUrl.searchParams.set('iss', iss);
  }
  let info: Record<string, unknown>;
  let sub: string;
  let tokenUrl: string;
  try {
    const config = await getAppLoginConfiguration(provider);
    const tokens = await authorizationCodeGrant(config, callbackUrl, {
      expectedState: flow.state,
      expectedNonce: flow.nonce,
      pkceCodeVerifier: flow.codeVerifier,
      idTokenExpected: true,
    });
    const claims = tokens.claims()!;
    ({ sub } = claims);
    tokenUrl = config.serverMetadata().token_endpoint!;
    info = config.serverMetadata().userinfo_endpoint
      ? { ...claims, ...(await fetchUserInfo(config, tokens.access_token, sub)) }
      : claims;
    if (typeof info.email !== 'string') {
      throw new TypeError('The login provider returned no email address');
    }
  } catch {
    throwKoaError(ctx, 401, 'The login provider response is invalid');
  }
  const email = info.email as string;
  const emailVerified = info.email_verified === true;
  const resolvedRoleMappings = resolveLoginRoleMappings(
    normalizeLoginGroups(info[provider.value.groupClaim] as string[] | string | undefined),
    roleMappings,
  );
  const shouldSyncRoleMappings = hasLoginRoleMappings(roleMappings);

  const identity = await AppOAuth2Identity.findOne({
    where: { issuer, subject: sub },
    include: [{ model: AppMember, attributes: ['id'] }],
  });
  // A member who logged in through an OAuth2 secret of the app at the token endpoint of the
  // provider is found by subject.
  let appMember =
    identity?.AppMember ??
    (
      await AppOAuth2Authorization.findOne({
        attributes: ['AppMemberId'],
        where: { sub, AppMemberId: { [Op.ne]: null } },
        include: [
          { model: AppOAuth2Secret, attributes: [], where: { tokenUrl } },
          { model: AppMember, attributes: ['id'] },
        ],
        order: [['created', 'ASC']],
      })
    )?.AppMember;
  // A provider trusted with email addresses finds a member by an email address which both the
  // provider and the member verified.
  if (!appMember && provider.value.trustEmail && emailVerified) {
    appMember =
      (await AppMember.findOne({
        where: { email, emailVerified: true, ephemeral: false },
        attributes: ['id'],
      })) ?? undefined;
  }

  function saveIdentity(member?: AppMember): Promise<unknown> {
    const values = { email, emailVerified, AppMemberId: member?.id ?? null };
    return identity
      ? identity.update(values)
      : AppOAuth2Identity.create({ issuer, subject: sub, ...values });
  }

  if (shouldSyncRoleMappings && !resolvedRoleMappings.length) {
    if (appMember) {
      await syncLoginRoleMappings(AppMemberAssignedRole, appMember, []);
    }
    throwKoaError(
      ctx,
      403,
      'User is not allowed to login because no external group matched an app role.',
      { error: 'access_denied', error_description: 'noRoleMatch' },
    );
  }

  if (appMember) {
    await saveIdentity(appMember);
  } else {
    // A user whose email address belongs to an app member links that account instead.
    assertKoaCondition(
      (await checkAppSecurityPolicy(app, authSubject?.id, ctx)) ||
        (await AppMember.count({ where: { email, ephemeral: false } })) > 0,
      ctx,
      403,
      'User is not allowed to login due to the app’s security policy',
      { error: 'access_denied' },
    );
    try {
      appMember = await AppMember.create({
        ...(shouldSyncRoleMappings ? {} : { role: app.definition.security?.default?.role }),
        name: info.name,
        email,
        emailVerified,
        timezone,
      });
      await saveIdentity(appMember);
    } catch (error) {
      await handleUniqueAppMemberEmailIndex(ctx, error, email, emailVerified, async (data) => {
        await saveIdentity();
        throwKoaError(ctx, 409, 'Account already exists for this email.', {
          externalId: sub,
          secret: 'oauth2:inherited',
          ...data,
        });
      });
    }
  }
  if (shouldSyncRoleMappings) {
    await syncLoginRoleMappings(AppMemberAssignedRole, appMember!, resolvedRoleMappings);
  }

  const { code: appCode } = await createAppOAuth2AuthorizationCode(
    app,
    redirectUri,
    scope,
    appMember!,
    ctx,
  );
  ctx.body = { code: appCode };
}
