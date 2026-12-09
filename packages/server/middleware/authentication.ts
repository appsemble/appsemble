import { type AuthSubject, type SecurityOptions } from '@appsemble/node-utils';
import { type App as AppType } from '@appsemble/types';
import { compare } from 'bcrypt';
import jwt, { type JwtPayload } from 'jsonwebtoken';
import { type Context } from 'koa';
import { Op } from 'sequelize';

import {
  App,
  type AppMember,
  EmailAuthorization,
  getAppDB,
  OAuth2ClientCredentials,
  OrganizationSsoIdentity,
  OrganizationSsoSession,
  User,
} from '../models/index.js';
import { argv } from '../utils/argv.js';
import { decrypt } from '../utils/crypto.js';
import { validateOrganizationSsoCredential } from '../utils/organizationSsoSession.js';
import {
  assertSlidingWindowRateLimit,
  resetSlidingWindowRateLimit,
} from '../utils/ratelimit/assertSlidingWindowRateLimit.js';

// 10 attempts per 15 minutes for each email from each IP address keep a password from being
// guessed, while colleagues behind one shared IP address keep their own attempts.
export const MAX_PASSWORD_LOGIN_ATTEMPTS = 10;
// 15 minutes
export const MAX_PASSWORD_LOGIN_ATTEMPTS_WINDOW = 15 * 60 * 1000;

async function authenticateAppAccessToken(
  accessToken: string,
  secret: string,
): Promise<[AuthSubject, { scope: string; app: AppType }] | null> {
  let payload: JwtPayload;
  try {
    payload = jwt.verify(accessToken, secret) as JwtPayload;
  } catch {
    return null;
  }

  if (payload.token_use !== 'access') {
    return null;
  }
  const { aud, scope, sub } = payload;
  const [prefix, id] = (aud as string).split(':');

  if (prefix !== 'app') {
    return null;
  }

  const persistedApp = await App.findByPk(id);
  if (!persistedApp) {
    return null;
  }
  const app = persistedApp.toJSON(['yaml']);

  const { AppMember } = await getAppDB(app.id!);
  const appMember = await AppMember.findByPk(sub, {
    attributes: ['id'],
  });

  if (!appMember) {
    return null;
  }

  return [appMember, { scope, app }];
}

export function authentication(): SecurityOptions {
  const { host, secret } = argv;

  return {
    // @ts-expect-error Messed up
    async basic(email: string, password: string, ctx: Context) {
      const rateLimitOptions = {
        identifierFunction: (context: Context) => `${context.ip}:${email.toLowerCase()}`,
      };
      await assertSlidingWindowRateLimit(
        ctx,
        'passwordLogin',
        MAX_PASSWORD_LOGIN_ATTEMPTS,
        MAX_PASSWORD_LOGIN_ATTEMPTS_WINDOW,
        rateLimitOptions,
      );

      const emailAuthorization = await EmailAuthorization.findOne({
        include: [
          {
            model: User,
            attributes: ['id', 'password'],
          },
        ],
        where: { email: email.toLowerCase() },
      });

      const user = emailAuthorization?.User;
      // A user who signed up through a third party login has no password to compare against.
      if (!user?.password) {
        return null;
      }

      const isValidPassword = await compare(password, user.password);

      if (isValidPassword) {
        // Only failed attempts add up, so a user who signs in often is never limited.
        await resetSlidingWindowRateLimit(ctx, 'passwordLogin', rateLimitOptions);
        ctx.state.loginMethod = 'password';
        ctx.state.authTime = Math.floor(Date.now() / 1000);
        return user;
      }

      return null;
    },

    // @ts-expect-error Messed up
    app(accessToken: string) {
      if (!accessToken) {
        return null;
      }

      return authenticateAppAccessToken(accessToken, secret);
    },

    // @ts-expect-error Messed up
    async cli(accessToken: string, ctx: Context) {
      const payload = jwt.verify(accessToken, secret) as JwtPayload;
      if (payload.token_use !== 'access') {
        return;
      }
      const { aud, scope, sub } = payload;
      const credentials = await OAuth2ClientCredentials.findOne({
        where: {
          id: aud,
          expires: { [Op.or]: [null, { [Op.gt]: new Date() }] },
          UserId: sub,
        },
      });

      const user = await User.findByPk(sub, {
        attributes: ['id'],
      });

      if (!credentials) {
        return;
      }

      if (!user) {
        return;
      }

      if (!(await validateOrganizationSsoCredential(ctx, credentials))) {
        return;
      }

      ctx.state.loginMethod = credentials.loginMethod;
      ctx.state.organizationSsoSessionId = credentials.OrganizationSsoSessionId;
      ctx.state.clientCredentials = true;

      const result: [AuthSubject, { scope: string }] = [user, { scope }];
      return result;
    },

    // @ts-expect-error Messed up
    async scim(scimToken: string, { path }: { path: string }) {
      // This runs before the path parameter parsing, so we can’t use pathParams
      const match = path.match(/^\/api\/apps\/(\d+)\/scim/);
      if (!match) {
        return;
      }

      const app = await App.findOne({
        where: {
          id: Number(match[1]),
          scimEnabled: true,
        },
        attributes: ['id', 'scimToken'],
      });

      // @ts-expect-error 18048 variable is possibly null (strictNullChecks)
      if (decrypt(app.scimToken, argv.aesSecret) === scimToken) {
        return {} as User;
      }
    },

    // @ts-expect-error Messed up
    async studio(accessToken: string, ctx: Context) {
      try {
        const payload = jwt.verify(accessToken, secret, { audience: host }) as JwtPayload;
        if (payload.token_use !== 'access') {
          return null;
        }
        ctx.state.loginMethod = payload.loginMethod;
        ctx.state.organizationSsoSessionId = payload.organizationSsoSessionId;
        ctx.state.authTime = payload.authTime;
        if (payload.organizationSsoSessionId) {
          const session = await OrganizationSsoSession.findOne({
            where: {
              id: payload.organizationSsoSessionId,
              expires: { [Op.gt]: new Date() },
              interactiveRevoked: false,
            },
            include: [{ model: OrganizationSsoIdentity, where: { UserId: payload.sub } }],
          });
          if (!session) {
            return null;
          }
        }
        return User.findByPk(payload.sub, {
          attributes: ['id'],
        });
      } catch {
        return null;
      }
    },

    // @ts-expect-error Messed up
    async webhook(webhookToken: string, ctx: Context) {
      const match = ctx.path.match(/^\/api\/apps\/(\d+)\/webhooks\/(.+)$/);
      if (!match) {
        return;
      }

      const { AppWebhookSecret } = await getAppDB(Number(match[1])!);
      const appWebhookSecrets = await AppWebhookSecret.findAll({
        where: {
          webhookName: match[2],
        },
        attributes: ['secret'],
      });

      const webhookSecret = appWebhookSecrets.find(
        (whSecret) =>
          decrypt(whSecret.secret, argv.aesSecret) ===
          decrypt(Buffer.from(webhookToken, 'hex'), argv.aesSecret),
      );

      if (webhookSecret) {
        ctx.state.webhookAuthenticated = true;
        return {} as AppMember;
      }
    },
  };
}
