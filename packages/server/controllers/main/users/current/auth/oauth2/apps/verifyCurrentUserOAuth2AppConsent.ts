import { assertKoaCondition } from '@appsemble/node-utils';
import { type Context } from 'koa';

import { App, getAppDB, User, UserAppAccount } from '../../../../../../../models/index.js';
import { resolveInheritedAppSetting } from '../../../../../../../utils/appSettings.js';
import { mayJoinApp } from '../../../../../../../utils/auth.js';
import { createAppOAuth2AuthorizationCode } from '../../../../../../../utils/oauth2.js';

export async function verifyCurrentUserOAuth2AppConsent(ctx: Context): Promise<void> {
  const {
    pathParams: { appId },
    request: {
      body: { redirectUri, scope },
    },
    user: authSubject,
  } = ctx;
  const app = await App.findByPk(appId, {
    attributes: [
      'definition',
      'domain',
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
  const appMember = await AppMember.findOne({ where: { userId: authSubject!.id } });
  // The security policy decides who may become an app member, not who may log in as one.
  const isAllowed =
    appMember != null ||
    (await mayJoinApp(
      app,
      (await User.findByPk(authSubject!.id, { attributes: ['primaryEmail'] }))?.primaryEmail,
      authSubject!.id,
      ctx,
    ));

  assertKoaCondition(
    isAllowed,
    ctx,
    400,
    'User is not allowed to login due to the app’s security policy',
    {
      isAllowed,
      appName: app.definition.name,
    },
  );

  assertKoaCondition(
    appMember != null && appMember.consent != null,
    ctx,
    400,
    'User has not agreed to the requested scopes',
    {
      isAllowed,
      appName: app.definition.name,
    },
  );
  // Recording the account on every sign-in restores it if it was ever missed.
  await UserAppAccount.upsert({ UserId: authSubject!.id, AppId: app.id });

  const appOauth2AuthorizationCode = await createAppOAuth2AuthorizationCode(
    app,
    redirectUri,
    scope,
    appMember,
    ctx,
  );

  ctx.body = {
    code: appOauth2AuthorizationCode.code,
    isAllowed: true,
  };
}
