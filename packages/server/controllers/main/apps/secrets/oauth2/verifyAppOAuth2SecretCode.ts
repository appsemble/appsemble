import { assertKoaCondition, throwKoaError } from '@appsemble/node-utils';
import { type Context } from 'koa';

import {
  App,
  type AppMember,
  type AppOAuth2Authorization,
  getAppDB,
} from '../../../../../models/index.js';
import {
  adoptInheritedAppOAuth2Authorization,
  getAppOAuth2Connection,
} from '../../../../../utils/appLogin.js';
import { argv } from '../../../../../utils/argv.js';
import { handleUniqueAppMemberEmailIndex } from '../../../../../utils/auth.js';
import {
  createAppOAuth2AuthorizationCode,
  getAccessToken,
  getUserInfo,
} from '../../../../../utils/oauth2.js';
import {
  hasLoginRoleMappings,
  resolveLoginRoleMappings,
  syncLoginRoleMappings,
} from '../../../../../utils/loginRoleMappings.js';
import { isSecretIncomplete } from '../../../../../utils/secrets.js';

export async function verifyAppOAuth2SecretCode(ctx: Context): Promise<void> {
  const {
    headers,
    pathParams: { appId, appOAuth2SecretId },
    request: {
      body: { code, redirectUri, scope, timezone },
    },
  } = ctx;
  // XXX Replace this with an imported language array when supporting more languages
  try {
    const referer = new URL(headers.referer!);
    assertKoaCondition(
      referer.origin === new URL(argv.host).origin,
      ctx,
      400,
      'The referer header is invalid',
    );
  } catch {
    throwKoaError(ctx, 400, 'The referer header is invalid');
  }

  const app = await App.findByPk(appId, {
    // It is VERY important to include domain here
    // It is used to verify the oauth2 redirectUrl
    attributes: ['id', 'path', 'OrganizationId', 'definition', 'domain'],
  });
  assertKoaCondition(app != null, ctx, 404, 'App not found');

  const { AppMember, AppMemberAssignedRole, AppOAuth2Authorization, AppOAuth2Secret } =
    await getAppDB(appId);
  const secret = await AppOAuth2Secret.unscoped().findByPk(appOAuth2SecretId);
  assertKoaCondition(secret != null, ctx, 404, 'OAuth2 secret not found');
  const connection = await getAppOAuth2Connection(app, secret);
  assertKoaCondition(connection != null, ctx, 404, 'OAuth2 secret not found');

  assertKoaCondition(
    !isSecretIncomplete(connection.clientSecret),
    ctx,
    503,
    'OAuth2 secret is incomplete',
  );
  const {
    access_token: accessToken,
    id_token: idToken,
    refresh_token: refreshToken,
  } = await getAccessToken(
    connection.tokenUrl,
    code,
    String(new URL('/callback', argv.host)),
    connection.clientId,
    connection.clientSecret,
  );

  const {
    email,
    email_verified: emailVerified,
    groups,
    name,
    sub,
  } = await getUserInfo(
    accessToken,
    idToken,
    connection.userInfoUrl,
    connection.remapper,
    undefined,
    connection.groupClaim,
  );
  const resolvedRoleMappings = resolveLoginRoleMappings(groups, connection.roleMappings);
  const shouldSyncRoleMappings = hasLoginRoleMappings(connection.roleMappings);
  if (connection.provider) {
    await adoptInheritedAppOAuth2Authorization(
      { AppOAuth2Authorization, AppOAuth2Secret },
      secret,
      connection,
      sub!,
    );
  }
  const authorization = await AppOAuth2Authorization.findOne({
    where: { sub, AppOAuth2SecretId: secret.id },
    include: [{ model: AppMember, attributes: ['id'] }],
  });

  function handleAuthorization(appMember?: AppMember): Promise<AppOAuth2Authorization> {
    return authorization
      ? authorization.update({
          accessToken,
          refreshToken,
          email,
          emailVerified,
          ...(appMember ? { AppMemberId: appMember.id } : {}),
        })
      : AppOAuth2Authorization.create({
          accessToken,
          AppOAuth2SecretId: secret!.id,
          refreshToken,
          sub,
          email,
          emailVerified,
          AppMemberId: appMember?.id,
        });
  }

  let appMember = authorization?.AppMember;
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
    await handleAuthorization(appMember);

    if (shouldSyncRoleMappings) {
      await syncLoginRoleMappings(AppMemberAssignedRole, appMember, resolvedRoleMappings);
    }
  } else {
    const role = app.definition.security?.default?.role;
    try {
      appMember = await AppMember.create({
        ...(shouldSyncRoleMappings ? {} : { role }),
        name,
        email,
        emailVerified,
        timezone,
      });
      await handleAuthorization(appMember);
      if (shouldSyncRoleMappings) {
        await syncLoginRoleMappings(AppMemberAssignedRole, appMember, resolvedRoleMappings);
      }
    } catch (error) {
      // @ts-expect-error 2345 argument of type is not assignable to parameter of type
      // (strictNullChecks) - Severe
      await handleUniqueAppMemberEmailIndex(ctx, error, email, emailVerified, async (data) => {
        const { AppOAuth2SecretId, sub: subject } = await handleAuthorization();
        throwKoaError(ctx, 409, 'Account already exists for this email.', {
          externalId: subject,
          secret: `oauth2:${AppOAuth2SecretId}`,
          ...data,
        });
      });
    }
    appMember = appMember!;
  }

  const appOAuth2AuthorizationCode = await createAppOAuth2AuthorizationCode(
    app,
    redirectUri,
    scope,
    appMember,
    ctx,
  );
  ctx.body = { code: appOAuth2AuthorizationCode.code };
}
