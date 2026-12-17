import { randomBytes } from 'node:crypto';

import {
  AppMemberPropertiesError,
  assertKoaCondition,
  logger,
  PhoneNumberValidationError,
  throwKoaError,
  uploadImageToBuffer,
} from '@appsemble/node-utils';
import { appOAuth2Scope, defaultLocale } from '@appsemble/utils';
import { hash } from 'bcrypt';
import { type Context } from 'koa';
import { parsePhoneNumber } from 'libphonenumber-js/min';
import { UniqueConstraintError } from 'sequelize';

import { App, type AppMember, AppMessages, getAppDB } from '../../../../models/index.js';
import { getAppUrl } from '../../../../utils/app.js';
import { parseAppMemberProperties } from '../../../../utils/appMember.js';
import { createAppMemberRefreshSession } from '../../../../utils/appMemberRefreshSession.js';
import { resolveInheritedAppSetting } from '../../../../utils/appSettings.js';
import { checkAppSecurityPolicy } from '../../../../utils/auth.js';
import { assertPasswordNotBreached } from '../../../../utils/breachedPassword.js';
import { createJWTResponse } from '../../../../utils/createJWTResponse.js';
import { assertSlidingWindowRateLimit } from '../../../../utils/ratelimit/assertSlidingWindowRateLimit.js';
import { requireTotp, throwTotpRequired } from '../../../../utils/totp.js';

export const MAX_REGISTRATION_ATTEMPTS = 5;
// 1 hour
export const MAX_REGISTRATION_ATTEMPTS_WINDOW = 60 * 60 * 1000;
const RATE_LIMIT_KEY = 'registerAppMemberWithEmail';

const DUPLICATE_APP_MEMBER_REGISTRATION_MESSAGE =
  'Unable to register with the provided information.';

export async function registerAppMemberWithEmail(ctx: Context): Promise<void> {
  const {
    mailer,
    pathParams: { appId },
    request: {
      body: { locale, name, password, phoneNumber, picture, properties = {}, timezone = '' },
    },
  } = ctx;
  const { AppMember, AppMemberEmailAuthorization } = await getAppDB(appId);
  const email = ctx.request.body.email.toLowerCase();
  const hashedPassword = await hash(password, 10);
  const key = randomBytes(40).toString('hex');

  const app = await App.findByPk(appId, {
    attributes: [
      'id',
      'definition',
      'domain',
      'OrganizationId',
      'emailName',
      'path',
      'showAppsembleLogin',
      'enableSelfRegistration',
      'demoMode',
      'totp',
    ],
    include: {
      model: AppMessages,
      required: false,
      where: {
        language: locale ?? defaultLocale,
      },
    },
  });

  assertKoaCondition(app != null, ctx, 404, 'App could not be found.');
  assertKoaCondition(
    app.showAppsembleLogin && !(await resolveInheritedAppSetting('login', app.id))?.locked,
    ctx,
    403,
    'Appsemble login is disabled for this app',
  );
  assertKoaCondition(
    app.enableSelfRegistration,
    ctx,
    401,
    'Self registration is disabled for this app.',
  );

  await assertSlidingWindowRateLimit(
    ctx,
    `${RATE_LIMIT_KEY}:${appId}`,
    MAX_REGISTRATION_ATTEMPTS,
    MAX_REGISTRATION_ATTEMPTS_WINDOW,
  );

  assertKoaCondition(
    app.definition?.security != null,
    ctx,
    401,
    'This app has no security definition',
  );

  assertKoaCondition(
    await checkAppSecurityPolicy(app),
    ctx,
    401,
    'App member is not allowed to register due to the app’s security policy',
    { isAllowed: false },
  );

  assertKoaCondition(
    app.definition?.security?.default?.role != null,
    ctx,
    401,
    'This app has no default role',
  );

  await assertPasswordNotBreached(ctx, password);

  const appMemberExists = (await AppMember.count({ where: { email } })) > 0;
  let phoneNumberExists = false;

  if (phoneNumber) {
    const enabled = app.definition?.members?.phoneNumber?.enable === true;
    assertKoaCondition(enabled, ctx, 400, 'App does not allow registering phone numbers');
    phoneNumberExists =
      (await AppMember.count({
        where: {
          phoneNumber: parsePhoneNumber(phoneNumber, 'NL').format('INTERNATIONAL'),
        },
      })) > 0;
  } else {
    const isRequired = app.definition?.members?.phoneNumber?.required === true;
    assertKoaCondition(
      !isRequired,
      ctx,
      400,
      'Phone number is required for registering with this app',
    );
  }

  // This assert is done with both conditions together, in here, to avoid a potential side channel attack where an attacker could check if an email is registered by the response time of the request. By checking both conditions together, we can ensure that the response time is consistent regardless of whether the email or phone number is already registered.
  assertKoaCondition(
    !appMemberExists && !phoneNumberExists,
    ctx,
    409,
    DUPLICATE_APP_MEMBER_REGISTRATION_MESSAGE,
  );

  let appMember = { id: '' } as AppMember;
  try {
    appMember = await AppMember.create({
      name,
      password: hashedPassword,
      email,
      role: app.definition.security.default.role,
      picture: picture ? await uploadImageToBuffer(picture) : null,
      properties: parseAppMemberProperties(properties),
      timezone,
      locale,
      demo: app.demoMode,
      phoneNumber,
    });
    await AppMemberEmailAuthorization.create({
      email,
      key,
      AppMemberId: appMember.id,
    });
  } catch (error: unknown) {
    if (error instanceof AppMemberPropertiesError) {
      throwKoaError(ctx, 400, error.message);
    }
    if (error instanceof PhoneNumberValidationError) {
      throwKoaError(ctx, 400, error.message);
    }
    if (
      error instanceof UniqueConstraintError &&
      'constraint' in error.parent &&
      ['UniqueAppMemberEmailIndex', 'UniqueAppMemberPhoneNumberIndex'].includes(
        String(error.parent.constraint),
      )
    ) {
      throwKoaError(ctx, 409, DUPLICATE_APP_MEMBER_REGISTRATION_MESSAGE);
    }

    throw error;
  }

  const url = new URL(`/${locale ?? defaultLocale}/Verify`, getAppUrl(app));
  url.searchParams.set('token', key);

  // This is purposely not awaited, so failure won’t make the request fail. If this fails, the user
  // will still be logged in, but will have to request a new verification email in order to verify
  // their account.
  mailer
    .sendTranslatedEmail({
      to: { email, name },
      from: app.emailName,
      appId,
      emailName: 'welcome',
      locale,
      values: {
        link: (text) => `[${text}](${url})`,
        appName: app.AppMessages?.[0]?.messages?.app?.name ?? app.definition.name,
        name: name || 'null',
      },
      app,
    })
    .catch((error: Error) => {
      logger.error(error);
    });

  const aud = `app:${appId}`;

  // A freshly registered app member still has to enroll in TOTP before they get a session on apps
  // where TOTP is required. The account was created, but this response carries no tokens, so it’s
  // the same challenge every other non OAuth2 endpoint responds with.
  const challenge = requireTotp(app, appMember, { aud, scope: appOAuth2Scope });
  if (challenge) {
    throwTotpRequired(ctx, challenge);
  }

  const refreshToken = await createAppMemberRefreshSession(ctx, {
    appId,
    aud,
    scope: appOAuth2Scope,
    sub: appMember.id,
  });

  const tokenResponse = createJWTResponse(appMember.id, {
    aud,
    refreshToken: false,
    scope: appOAuth2Scope,
  });
  tokenResponse.refresh_token = refreshToken;

  ctx.body = tokenResponse;
}
