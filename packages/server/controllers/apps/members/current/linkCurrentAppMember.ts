import { assertKoaCondition } from '@appsemble/node-utils';
import { type Context } from 'koa';

import { EmailAuthorization, getAppDB, User, UserAppAccount } from '../../../../models/index.js';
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

  const member = await AppMember.findByPk(AppMemberId, { attributes: ['email'] });
  // Only a pending login with the member's own email address can be linked.
  const ownEmail = member?.email === email;

  const [type, secretId] = secret.split(':');
  switch (type) {
    case 'oauth2': {
      if (secretId === 'inherited') {
        const provider = await resolveInheritedAppSetting('login', appId);
        const identity =
          provider && ownEmail
            ? await AppOAuth2Identity.findOne({
                where: {
                  issuer: provider.value.issuer,
                  subject: externalId,
                  email,
                  AppMemberId: null,
                },
                attributes: ['issuer', 'subject', 'emailVerified'],
              })
            : null;
        assertNotNull(identity, 'OAuth2 identity');
        assert(identity.emailVerified);
        await identity.update({ AppMemberId });
        break;
      }
      const authorization = ownEmail
        ? await AppOAuth2Authorization.findOne({
            where: { sub: externalId, AppOAuth2SecretId: secretId, email, AppMemberId: null },
            attributes: ['sub', 'AppOAuth2SecretId', 'emailVerified'],
          })
        : null;
      assertNotNull(authorization, 'OAuth2 authorization');
      assert(authorization.emailVerified);
      await authorization.update({ AppMemberId });
      break;
    }
    case 'saml': {
      const authorization = ownEmail
        ? await AppSamlAuthorization.findOne({
            where: { nameId: externalId, AppSamlSecretId: secretId, email, AppMemberId: null },
            attributes: ['nameId', 'AppSamlSecretId', 'emailVerified'],
          })
        : null;
      assertNotNull(authorization, 'SAML authorization');
      assert(authorization.emailVerified);
      await authorization.update({ AppMemberId });
      break;
    }
    case 'user': {
      const user =
        ownEmail && !(await AppMember.count({ where: { userId: externalId } }))
          ? await User.findByPk(externalId, {
              include: {
                model: EmailAuthorization,
                where: { email, verified: true },
                required: true,
                limit: 1,
              },
              attributes: ['id'],
            })
          : null;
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
