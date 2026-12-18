import { type Middleware } from 'koa';

import { AssetUploadValidationError } from '../uploadValidation.js';

export function errorMiddleware(): Middleware {
  return async (ctx, next) => {
    try {
      await next();
    } catch (error: unknown) {
      // Keep JSON based media types, such as application/scim+json.
      if (!ctx.response.is('+json')) {
        ctx.response.type = 'json';
      }
      if (ctx.status && ctx.body) {
        ctx.app.emit('event', error, ctx);
      } else if (
        error instanceof AssetUploadValidationError ||
        (error instanceof Error &&
          error.message === 'Fields "subject" and "body" must be a valid string')
      ) {
        ctx.response.status = 400;
        ctx.response.body = {
          error: 'Bad Request',
          message: error.message,
          statusCode: 400,
        };
        ctx.app.emit('event', error, ctx);
      } else {
        throw error;
      }
    }
  };
}
