import { assertKoaCondition } from '@appsemble/node-utils';
import { type Context } from 'koa';

import {
  App,
  EmailAuthorization,
  getAppDB,
  User,
  UserAppAccount,
} from '../../../../models/index.js';
import { resolveInheritedAppSetting } from '../../../../utils/appSettings.js';

export async function linkCurrentAppMember(ctx: Context): Promise<void> {
  const {
    pathParams: { appId },
    request: {
      body: { email, externalId, secret },
    },
    user: appMember,
  } = ctx;
  const { AppMember, AppOAuth2Authorization, AppOAuth2Identity, AppSamlAuthorization } =
    await getAppDB(appId);
  const { id: AppMemberId } = appMember!;
  function assertNotNull(
    value: unknown,
    thing: string,
  ): asserts value is NonNullable<typeof value> {
    assertKoaCondition(value != null, ctx, 404, `${thing} not found`);
  }
  function assert(emailVerified: boolean): asserts emailVerified {
    assertKoaCondition(
      emailVerified,
      ctx,
      403,
      `Account linking is only allowed to a verified account. Please verify your email ${email}.`,
    );
  }

  const [type, secretId] = secret.split(':');
  switch (type) {
    case 'oauth2': {
      if (secretId === 'inherited') {
        const app = await App.findByPk(appId, { attributes: ['OrganizationId'] });
        const provider = app && (await resolveInheritedAppSetting('login', app));
        const member = await AppMember.findByPk(AppMemberId, { attributes: ['email'] });
        // Only a pending identity with the member's own email address can be linked.
        const identity =
          provider && member?.email === email
            ? await AppOAuth2Identity.findOne({
                where: {
                  issuer: provider.value.issuer,
                  subject: externalId,
                  email,
                  AppMemberId: null,
                },
                attributes: ['id', 'emailVerified'],
              })
            : null;
        assertNotNull(identity, 'OAuth2 identity');
        assert(identity.emailVerified);
        await identity.update({ AppMemberId });
        break;
      }
      const authorization = await AppOAuth2Authorization.findOne({
        where: { sub: externalId, AppOAuth2SecretId: secretId, email },
        attributes: ['sub', 'AppOAuth2SecretId', 'emailVerified'],
      });
      assertNotNull(authorization, 'OAuth2 authorization');
      assert(authorization.emailVerified);
      authorization.update({ AppMemberId });
      break;
    }
    case 'saml': {
      const authorization = await AppSamlAuthorization.findOne({
        where: { nameId: externalId, AppSamlSecretId: secretId, email },
        attributes: ['nameId', 'AppSamlSecretId', 'emailVerified'],
      });
      assertNotNull(authorization, 'SAML authorization');
      assert(authorization.emailVerified);
      authorization.update({ AppMemberId });
      break;
    }
    case 'user': {
      const user = await User.findByPk(externalId, {
        include: {
          model: EmailAuthorization,
          where: { email, verified: true },
          required: true,
          limit: 1,
        },
        attributes: ['id'],
      });
      assertNotNull(user, 'User');
      assert(user.EmailAuthorizations[0].verified);
      await AppMember.update({ userId: externalId }, { where: { id: AppMemberId } });
      await UserAppAccount.upsert({ UserId: externalId, AppId: appId });
      break;
    }
    default:
      break;
  }
}
