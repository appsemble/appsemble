import { type OpenAPIV3 } from 'openapi-types';

export const pathItems: OpenAPIV3.PathItemObject = {
  parameters: [{ $ref: '#/components/parameters/appId' }],
  get: {
    tags: ['main', 'app'],
    description: 'Get the Sentry DSN which the app inherits.',
    operationId: 'getAppSentrySettings',
    responses: {
      200: {
        description: 'The Sentry DSN which the app inherits',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                inherited: {
                  description: 'The Sentry DSN which the app uses without one of its own.',
                  nullable: true,
                  type: 'object',
                  properties: {
                    source: {
                      type: 'string',
                      enum: ['organization', 'server'],
                      description: 'Whether the organization or the server sets the DSN.',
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
