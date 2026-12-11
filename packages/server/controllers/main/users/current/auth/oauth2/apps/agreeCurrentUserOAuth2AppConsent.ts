import { assertKoaCondition, throwKoaError } from '@appsemble/node-utils';
import { type Context } from 'koa';

import {
  App,
  EmailAuthorization,
  getAppDB,
  User,
  UserAppAccount,
} from '../../../../../../../models/index.js';
import { resolveInheritedAppSetting } from '../../../../../../../utils/appSettings.js';
import { handleUniqueAppMemberEmailIndex, mayJoinApp } from '../../../../../../../utils/auth.js';
import { createAppOAuth2AuthorizationCode } from '../../../../../../../utils/oauth2.js';

export async function agreeCurrentUserOAuth2AppConsent(ctx: Context): Promise<void> {
  const {
    pathParams: { appId },
    request: {
      body: { redirectUri, scope },
    },
    user: authSubject,
  } = ctx;
  const user = (await User.findByPk(authSubject!.id))!;

  const app = await App.findByPk(appId, {
    attributes: [
      'domain',
      'definition',
      'id',
      'path',
      'OrganizationId',
      'showAppsembleOAuth2Login',
    ],
  });
  assertKoaCondition(app != null, ctx, 404, 'App not found');
  assertKoaCondition(
    app.showAppsembleOAuth2Login && !(await resolveInheritedAppSetting('login', app.id))?.locked,
    ctx,
    403,
    'Appsemble OAuth2 login is disabled for this app',
  );

  const { AppMember } = await getAppDB(appId);
  let appMember = await AppMember.findOne({
    where: {
      userId: user.id,
    },
  });

  if (appMember) {
    await appMember.update({ consent: new Date() });
  } else {
    assertKoaCondition(
      await mayJoinApp(app, user.primaryEmail, authSubject!.id, ctx),
      ctx,
      401,
      'User is not allowed to login due to the app’s security policy',
      { isAllowed: false },
    );
    const emailAuthorization = await EmailAuthorization.findOne({
      where: {
        email: user.primaryEmail,
      },
    });

    try {
      appMember = await AppMember.create({
        userId: user.id,
        name: user.name,
        email: user.primaryEmail,
        timezone: user.timezone,
        emailVerified: emailAuthorization?.verified ?? false,
        role: app.definition.security?.default?.role,
        consent: new Date(),
      });
    } catch (error) {
      await handleUniqueAppMemberEmailIndex(
        ctx,
        error,
        // @ts-expect-error 2345 argument of type is not assignable to parameter of type
        // (strictNullChecks)
        user.primaryEmail,
        emailAuthorization?.verified ?? false,
        (data) => {
          throwKoaError(ctx, 409, 'Account already exists for this email.', {
            externalId: user.id,
            secret: 'user:',
            ...data,
          });
        },
      );
    }
  }
  await UserAppAccount.upsert({ UserId: user.id, AppId: app.id });

  // @ts-expect-error 2345 argument of type is not assignable to parameter of type
  // (strictNullChecks)
  ctx.body = await createAppOAuth2AuthorizationCode(app, redirectUri, scope, appMember, ctx);
}
