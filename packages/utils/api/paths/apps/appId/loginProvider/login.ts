import { type OpenAPIV3 } from 'openapi-types';

export const pathItems: OpenAPIV3.PathItemObject = {
  parameters: [{ $ref: '#/components/parameters/appId' }],
  post: {
    tags: ['main', 'app', 'oauth2'],
    operationId: 'startAppLoginProviderLogin',
    description:
      'Start a login of an app member through the login provider which the app inherits.',
    responses: {
      200: {
        description: 'The authorization URL of the login provider.',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              required: ['authorizationUrl'],
              properties: { authorizationUrl: { type: 'string', format: 'uri' } },
            },
          },
        },
      },
    },
  },
};
