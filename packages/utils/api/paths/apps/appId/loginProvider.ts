import { type OpenAPIV3 } from 'openapi-types';

const roleMappings: OpenAPIV3.SchemaObject = {
  type: 'array',
  description: 'The exact external-group to app-role mappings of the inherited login provider.',
  items: {
    type: 'object',
    required: ['group', 'role'],
    additionalProperties: false,
    properties: {
      group: { type: 'string', description: 'The exact external group value to match.' },
      role: { type: 'string', description: 'The app role to assign when the group matches.' },
    },
  },
};

export const pathItems: OpenAPIV3.PathItemObject = {
  parameters: [{ $ref: '#/components/parameters/appId' }],
  get: {
    tags: ['main', 'app', 'secret', 'oauth2'],
    description: 'Get the login provider which the app uses and the one it inherits.',
    operationId: 'getAppLoginProvider',
    responses: {
      200: {
        description: 'The login providers and the role mappings of the inherited one.',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                setting: {
                  nullable: true,
                  type: 'object',
                  description: 'The login provider the app uses, without its client secret.',
                  properties: {
                    source: {
                      type: 'string',
                      enum: ['app', 'organization', 'server'],
                      description:
                        'Where the provider comes from. `app` means its own OAuth2 secrets.',
                    },
                    locked: {
                      type: 'boolean',
                      description: 'Whether the app is refused login providers of its own.',
                    },
                    value: {},
                  },
                },
                inherited: {
                  nullable: true,
                  type: 'object',
                  description: 'The login provider the app inherits, without its client secret.',
                  properties: {
                    source: { type: 'string', enum: ['organization', 'server'] },
                    locked: { type: 'boolean' },
                    value: {
                      type: 'object',
                      properties: {
                        issuer: { type: 'string' },
                        clientId: { type: 'string' },
                        name: { type: 'string' },
                        icon: { type: 'string' },
                        scope: { type: 'string' },
                        groupClaim: { type: 'string' },
                      },
                    },
                  },
                },
                roleMappings,
              },
            },
          },
        },
      },
    },
    security: [{ studio: [] }, { cli: ['apps:write'] }],
  },
  patch: {
    tags: ['main', 'app', 'secret', 'oauth2'],
    description: 'Update the role mappings of the login provider which the app inherits.',
    operationId: 'updateAppLoginProvider',
    requestBody: {
      content: {
        'application/json': {
          schema: {
            type: 'object',
            required: ['roleMappings'],
            additionalProperties: false,
            properties: { roleMappings },
          },
        },
      },
    },
    responses: {
      204: { description: 'The role mappings were updated.' },
    },
    security: [{ studio: [] }, { cli: ['apps:write'] }],
  },
};
