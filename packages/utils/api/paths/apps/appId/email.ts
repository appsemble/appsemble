import { type OpenAPIV3 } from 'openapi-types';

export const pathItems: OpenAPIV3.PathItemObject = {
  parameters: [{ $ref: '#/components/parameters/appId' }],
  get: {
    tags: ['main', 'app'],
    description: 'Get the app’s email settings.',
    operationId: 'getAppEmailSettings',
    responses: {
      200: {
        description: 'The current app email settings',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                emailName: {
                  type: 'string',
                  description: 'The name used for emails.',
                },
                emailHost: {
                  type: 'string',
                  description: 'The hostname of the SMTP server.',
                },
                emailPassword: {
                  type: 'boolean',
                  description: 'Whether a password is set.',
                },
                emailUser: {
                  type: 'string',
                  description: 'The username used to authenticate against the SMTP server.',
                },
                emailPort: {
                  type: 'string',
                  description: 'The port used for the SMTP server.',
                },
                emailSecure: {
                  type: 'boolean',
                  description: 'Whether TLS is being used.',
                },
                setting: {
                  description: `
                    The SMTP connection which the app uses, without its password, or null if it has
                    none.
                  `,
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
                      description: 'Whether the app is refused an SMTP connection of its own.',
                    },
                    value: {
                      type: 'object',
                      properties: {
                        host: { type: 'string' },
                        port: { type: 'integer' },
                        secure: { type: 'boolean' },
                        user: { type: 'string' },
                        from: { type: 'string' },
                        name: { type: 'string' },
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
  delete: {
    tags: ['main', 'app'],
    description: 'Remove the app’s own SMTP connection, so the app uses the inherited one.',
    operationId: 'deleteAppEmailSettings',
    responses: {
      204: { description: 'The app’s own SMTP connection was removed.' },
    },
    security: [{ studio: [] }, { cli: ['apps:write'] }],
  },
};
