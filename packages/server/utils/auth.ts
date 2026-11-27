import { randomBytes } from 'node:crypto';

import { assertKoaCondition, throwKoaError } from '@appsemble/node-utils';
import { type Context } from 'koa';
import { Op, type Transaction, UniqueConstraintError } from 'sequelize';
import { type Promisable } from 'type-fest';

import { resolveInheritedAppSetting } from './appSettings.js';
import { argv } from './argv.js';
import { type Mailer } from './email/Mailer.js';
import { getOrganizationMemberAccess } from './organizationSso.js';
import { type App, EmailAuthorization, getAppDB, User } from '../models/index.js';

/**
 * Assert that a request comes from a page on the Studio host, such as the Studio callback of a
 * login.
 *
 * The `Origin` header decides, or the origin of the `Referer` header if the request has no
 * `Origin` header.
 *
 * @param ctx The Koa context of the request.
 */
export function assertSameOrigin(ctx: Context): void {
  let origin = ctx.get('origin');
  if (!origin && ctx.get('referer')) {
    try {
      origin = new URL(ctx.get('referer')).origin;
    } catch {
      throwKoaError(ctx, 403, 'The login request origin is invalid');
    }
  }
  assertKoaCondition(
    origin === new URL(argv.host).origin,
    ctx,
    403,
    'The login request origin is invalid',
  );
}

export async function processEmailAuthorization(
  mailer: Mailer,
  id: string,
  name: string,
  email: string,
  verified: boolean,
  transaction: Transaction,
): Promise<void> {
  const key = verified ? null : randomBytes(40).toString('hex');
  await EmailAuthorization.create(
    { UserId: id, email: email.toLowerCase(), key, verified },
    { transaction },
  );
  const user = await User.findByPk(id, { attributes: ['locale'] });
  if (!verified) {
    await mailer.sendTranslatedEmail({
      to: {
        name,
        email,
      },
      emailName: 'resend',
      ...(user ? { locale: user.locale } : {}),
      values: {
        link: (text) => `[${text}](${argv.host}/verify?token=${key})`,
        name: user ? user.name : 'null',
        appName: 'null',
      },
    });
  }
}

export async function checkAppSecurityPolicy(
  app: App,
  authSubjectId?: string,
  ctx?: Context,
): Promise<boolean> {
  const policy = app.definition?.security?.default?.policy ?? 'everyone';

  if (policy === 'invite') {
    return false;
  }

  if (policy === 'everyone') {
    return true;
  }

  if (policy === 'organization' && authSubjectId) {
    return Boolean(ctx && (await getOrganizationMemberAccess(ctx, app.OrganizationId)));
  }

  return false;
}

/**
 * Check whether a login which matches no app member may continue.
 *
 * The security policy of the app decides who may become an app member. A user whose email address
 * belongs to an app member continues too, to link that account.
 *
 * @param app The app, loaded with its `definition`, `id` and `OrganizationId`.
 * @param email The email address of the user, if the login has one.
 * @param authSubjectId The ID of the Appsemble user who is logged in, if any.
 * @param ctx The Koa context.
 * @returns Whether the login may create or link an app member.
 */
export async function mayJoinApp(
  app: App,
  email: string | undefined,
  authSubjectId?: string,
  ctx?: Context,
): Promise<boolean> {
  if (await checkAppSecurityPolicy(app, authSubjectId, ctx)) {
    return true;
  }
  if (!email) {
    return false;
  }
  const { AppMember } = await getAppDB(app.id);
  return (await AppMember.count({ where: { email, ephemeral: false } })) > 0;
}

export async function handleUniqueAppMemberEmailIndex(
  ctx: Context,
  error: unknown,
  email: string,
  emailVerified: boolean,

  /**
   * Callback which handles creation/authorization updates.
   *
   * The `externalId` is either the `sub` when using OAuth2, `nameId` when using SAML or `UserId`
   * when using the Appsemble OAuth2 flow.
   * The `secret` is the type of secret either oauth2 or saml combined with the id, or just user;
   * format `oauth2|saml:{id}` or `user:`.
   */
  handleAuthorization: (data: { email: string; user: boolean; logins: string }) => Promisable<void>,
): Promise<void> {
  const {
    AppMember,
    AppOAuth2Authorization,
    AppOAuth2Identity,
    AppOAuth2Secret,
    AppSamlAuthorization,
    AppSamlSecret,
  } = await getAppDB(ctx.pathParams.appId);

  if (
    error instanceof UniqueConstraintError &&
    'constraint' in error.parent &&
    error.parent.constraint === 'UniqueAppMemberEmailIndex'
  ) {
    assertKoaCondition(
      emailVerified,
      ctx,
      403,
      'Account linking requires an email address verified by the external login provider.',
    );
    const memberToLink = await AppMember.findOne({
      where: { email },
      attributes: ['id', 'email', 'userId'],
      include: [
        {
          model: AppOAuth2Authorization,
          include: [{ model: AppOAuth2Secret, attributes: ['id'] }],
          attributes: ['AppOAuth2SecretId'],
          required: false,
        },
        {
          model: AppSamlAuthorization,
          include: [{ model: AppSamlSecret, attributes: ['id'] }],
          attributes: ['AppSamlSecretId'],
          required: false,
        },
        { model: AppOAuth2Identity, attributes: ['issuer'], required: false },
      ],
    });
    const provider = await resolveInheritedAppSetting('login', ctx.pathParams.appId);
    // TODO: assert memberToLink is not null??
    const hasPassword = await AppMember.count({
      where: { id: memberToLink?.id, password: { [Op.ne]: null } },
    });
    const data = {
      email,
      user: Boolean(memberToLink?.userId),
      password: Boolean(hasPassword),
      logins: [
        ...(memberToLink?.AppOAuth2Authorizations.map(
          ({ AppOAuth2Secret: secret }) => `oauth2:${secret!.id}`,
        ) ?? []),
        ...(memberToLink?.AppSamlAuthorizations.map(
          ({ AppSamlSecret: secret }) => `saml:${secret!.id}`,
        ) ?? []),
        ...(memberToLink?.AppOAuth2Identities.some(
          ({ issuer }) => issuer === provider?.value.issuer,
        )
          ? ['oauth2:inherited']
          : []),
      ].join(','),
    };
    await handleAuthorization(data);
  } else {
    throw error;
  }
}
