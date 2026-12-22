import {
  bodyParser,
  conditional,
  errorMiddleware,
  frontend,
  loggerMiddleware,
  parameters,
  parseResourceId,
  security,
  serializer,
  throwKoaError,
  version,
} from '@appsemble/node-utils';
import { api } from '@appsemble/utils';
import cors from '@koa/cors';
import { startSpan } from '@sentry/node';
import Koa, { type Context, type Middleware, type Next } from 'koa';
import compose from 'koa-compose';
import compress from 'koa-compress';
import range from 'koa-range';
import { koas } from 'koas-core';
import { operations } from 'koas-operations';
import { specHandler } from 'koas-spec-handler';
import { statusCode } from 'koas-status-code';
import { swaggerUI } from 'koas-swagger-ui';
import { type Configuration } from 'webpack';

import { argv } from './argv.js';
import { Mailer } from './email/Mailer.js';
import * as controllers from '../controllers/index.js';
import {
  appMapper,
  appPasswordProtection,
  authentication,
  stripeMiddleware,
} from '../middleware/index.js';
import { appRouter, operationalRouter, studioRouter } from '../routes/index.js';
import { resolveUpload } from './uploads.js';

interface CreateServerOptions {
  /**
   * Additional middleware to inject before any other middleware.
   *
   * This is used for testing purposes.
   */
  middleware?: Middleware;

  /**
   * Webpack configurations to serve using Webpack dev server middleware.
   */
  webpackConfigs?: Configuration[];
}

/**
 * Convert the resource ID in the request path to the type the API returns it as.
 *
 * The parameters plugin converts a parameter by its only type, but a resource ID has two.
 *
 * @param ctx The Koa context.
 * @param next Call the next middleware.
 * @returns The result of the next middleware.
 */
function resourceIdParameter(ctx: Context, next: Next): Promise<unknown> {
  if (ctx.pathParams?.resourceId != null) {
    ctx.pathParams.resourceId = parseResourceId(String(ctx.pathParams.resourceId));
  }
  return next();
}

export async function createServer({
  middleware,
  webpackConfigs,
}: CreateServerOptions = {}): Promise<Koa> {
  const app = new Koa();
  app.keys = [argv.secret];
  app.proxy = argv.proxy;

  if (middleware) {
    app.use(middleware);
  }

  // Fold bracketed array query keys (`selectedGroupId[]=1&selectedGroupId[]=2`,
  // the default array serialization for axios and browsers) into their base key
  // so they are parsed as arrays. Only keys with a trailing `[]` are touched;
  // every other parameter keeps Koa's default flat parsing, so no other endpoint
  // is affected.
  app.use((ctx, next) => {
    if (Object.keys(ctx.query).some((key) => key.endsWith('[]'))) {
      const query = Object.fromEntries(
        Object.entries(ctx.query).map(([key, value]) => [
          key.endsWith('[]') ? key.slice(0, -2) : key,
          value,
        ]),
      );
      Object.defineProperty(ctx.request, 'query', { configurable: true, value: query });
    }
    return next();
  });

  app.use(loggerMiddleware());
  app.use(errorMiddleware());
  app.use(range);
  app.use(async (ctx, next) => {
    ctx.set('x-content-type-options', 'nosniff');
    await next();
  });
  app.use((ctx, next) =>
    startSpan(
      {
        name: `${ctx.method} ${ctx.path}`,
        op: 'http.server',
        attributes: {
          'http.method': ctx.method,
          'http.url': ctx.href,
          'http.user_agent': ctx.headers['user-agent'],
          'user.ip': ctx.ip,
        },
      },
      async () => {
        await next();
        return {
          'http.status_code': ctx.status,
          'http.response.size': ctx.length,
        };
      },
    ),
  );

  Object.assign(app.context, { mailer: new Mailer(argv) });

  if (process.env.NODE_ENV === 'production') {
    app.use(compress());
  }

  if (!['test', 'production'].includes(process.env.NODE_ENV ?? '')) {
    // @ts-expect-error 2345 argument of type is not assignable to parameter of type
    // (strictNullChecks)
    app.use(await frontend(webpackConfigs, argv, true));
  }

  app.use(
    conditional(
      (ctx) => ctx.path === '/api',
      async (ctx, next) => {
        ctx.set('Access-Control-Expose-Headers', 'ETag, X-Appsemble-Version');
        ctx.set('X-Appsemble-Version', version);
        await next();
      },
    ),
  );

  app.use(operationalRouter);

  app.use(
    appMapper(
      compose([
        conditional(
          (ctx) =>
            ctx.path.startsWith('/api') ||
            ctx.path === '/auth/oauth2/token' ||
            /\/apps\/\d+\/auth\/oauth2\/token/.test(ctx.path),
          cors({
            credentials: true,
            origin: (ctx) => ctx.get('origin') || '',
            exposeHeaders: ['ETag', 'X-Appsemble-Version'],
          }),
        ),
        conditional(
          (ctx) => ctx.path === '/api' && ctx.method === 'HEAD',
          (ctx) => {
            ctx.status = 200;
          },
        ),
        conditional(
          (ctx) =>
            ['GET', 'HEAD'].includes(ctx.method) &&
            /^\/api\/apps\/\d+\/(?:resources(?:\/|$)|assets$)/.test(ctx.path),
          async (ctx, next) => {
            ctx.set('Cache-Control', 'private,no-store');
            await next();
          },
        ),
        conditional((ctx) => ctx.path === '/api/payments/accept-payment', stripeMiddleware()),
        conditional((ctx) => /\/apps\/\d+\/accept-payment$/.test(ctx.path), stripeMiddleware()),
        koas(api(version, argv), [
          specHandler(),
          swaggerUI({ url: '/api-explorer' }),
          security(authentication()),
          parameters(),
          () => resourceIdParameter,
          appPasswordProtection(),
          bodyParser({ resolveUpload }),
          serializer(),
          statusCode(),
          operations({ controllers }),
        ]),
        (ctx, next) => {
          if (ctx.path.startsWith('/api/')) {
            throwKoaError(ctx as Context, 404, 'URL not found');
          }
          return next();
        },
        studioRouter,
      ]),
      appRouter,
    ),
  );

  return app;
}
