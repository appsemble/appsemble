import { type OpenAPIV3 } from 'openapi-types';

export const pathItems: OpenAPIV3.PathItemObject = {
  parameters: [{ $ref: '#/components/parameters/appId' }],
  get: {
    tags: ['main', 'app'],
    description: 'Get the Sentry DSN to which the app reports errors.',
    operationId: 'getAppSentrySettings',
    responses: {
      200: {
        description: 'The Sentry DSN to which the app reports errors',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                setting: {
                  description: 'The Sentry DSN which the app uses, or null if it has none.',
                  nullable: true,
                  type: 'object',
                  properties: {
                    source: {
                      type: 'string',
                      enum: ['app', 'organization', 'server'],
                      description: 'Whether the app, its organization or the server sets it.',
                    },
                    locked: {
                      type: 'boolean',
                      description: 'Whether the app is refused a Sentry DSN of its own.',
                    },
                    value: {
                      type: 'object',
                      properties: {
                        dsn: { type: 'string' },
                        environment: { type: 'string' },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
    security: [{ studio: [] }, { cli: ['apps:write'] }],
  },
};
