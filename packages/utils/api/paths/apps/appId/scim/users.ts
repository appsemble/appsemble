import { type OpenAPIV3 } from 'openapi-types';

export const pathItems: OpenAPIV3.PathItemObject = {
  parameters: [{ $ref: '#/components/parameters/appId' }],
  post: {
    tags: ['main', 'app', 'scim'],
    security: [{ scim: [] }],
    operationId: 'createAppScimUser',
    requestBody: {
      content: {
        'application/json': {
          schema: {
            type: 'object',
            additionalProperties: true,
          },
        },
        'application/scim+json': {
          schema: {
            type: 'object',
            additionalProperties: true,
          },
        },
      },
    },
    responses: {
      201: {
        description: 'Integrated SCIM user schema',
        content: {
          'application/scim+json': {
            schema: {
              $ref: '#/components/schemas/ScimUser',
            },
          },
        },
      },
    },
  },
  get: {
    tags: ['main', 'app', 'scim'],
    security: [{ scim: [] }],
    operationId: 'getAppScimUsers',
    parameters: [
      {
        name: 'filter',
        in: 'query',
        description: 'A SCIM filter, such as `userName eq "user@example.com"`.',
        schema: { type: 'string' },
      },
      { name: 'count', in: 'query', schema: { type: 'number' } },
      { name: 'startIndex', in: 'query', schema: { type: 'number' } },
    ],
    responses: {
      200: {
        description: 'A page of the SCIM users that match the filter',
        content: {
          'application/scim+json': {
            schema: {
              type: 'object',
              additionalProperties: false,
              description: 'A SCIM list response',
              required: ['schemas', 'totalResults', 'startIndex', 'itemsPerPage', 'Resources'],
              properties: {
                schemas: { type: 'array', items: { type: 'string' } },
                totalResults: { type: 'integer' },
                startIndex: { type: 'integer' },
                itemsPerPage: { type: 'integer' },
                Resources: { type: 'array', items: { $ref: '#/components/schemas/ScimUser' } },
              },
            },
          },
        },
      },
    },
  },
};
