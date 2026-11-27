import { type OpenAPIV3 } from 'openapi-types';

export const pathItems: OpenAPIV3.PathItemObject = {
  parameters: [{ $ref: '#/components/parameters/appId' }],
  get: {
    tags: ['main', 'app'],
    description:
      'Get the database server which holds the database of the app, without credentials.',
    operationId: 'getAppDatabase',
    responses: {
      200: {
        description: 'The database server of the app',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                source: {
                  type: 'string',
                  enum: ['app', 'organization', 'server'],
                  description:
                    'Whether the app, its organization or the server set the database server.',
                },
                host: { type: 'string', description: 'The host of the database server.' },
                port: { type: 'integer', description: 'The port of the database server.' },
                name: { type: 'string', description: 'The name of the database of the app.' },
                locked: {
                  type: 'boolean',
                  description:
                    'Whether the system administrator fixed the database server, so the app cannot name one of its own.',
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
