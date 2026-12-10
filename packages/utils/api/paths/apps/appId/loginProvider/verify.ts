import { type OpenAPIV3 } from 'openapi-types';

export const pathItems: OpenAPIV3.PathItemObject = {
  parameters: [{ $ref: '#/components/parameters/appId' }],
  post: {
    tags: ['main', 'app', 'oauth2'],
    operationId: 'verifyAppLoginProviderCode',
    description:
      'Complete a login of an app member through the login provider which the app inherits.',
    security: [{ studio: [] }, {}],
    requestBody: {
      content: {
        'application/json': {
          schema: {
            type: 'object',
            required: ['code', 'state', 'scope', 'redirectUri', 'timezone'],
            properties: {
              code: { type: 'string' },
              state: { type: 'string' },
              iss: { type: 'string' },
              scope: { type: 'string' },
              redirectUri: { type: 'string' },
              timezone: { type: 'string' },
            },
          },
        },
      },
    },
    responses: {
      200: {
        description: 'The authorization code of the app.',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                code: { type: 'string' },
              },
            },
          },
        },
      },
    },
  },
};
