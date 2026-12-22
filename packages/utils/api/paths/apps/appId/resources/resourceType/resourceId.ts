import { type OpenAPIV3 } from 'openapi-types';

const resourceContent: Record<string, OpenAPIV3.MediaTypeObject> = {
  'application/json': {
    schema: { $ref: '#/components/schemas/Resource' },
  },
  'text/csv': {
    schema: { type: 'string' },
  },
};

const etagResponseHeader: Record<string, OpenAPIV3.HeaderObject> = {
  ETag: {
    description: 'Strong validator for the current version of the resource.',
    schema: { type: 'string' },
  },
};

const ifMatchParameter: OpenAPIV3.ParameterObject = {
  name: 'If-Match',
  in: 'header',
  required: false,
  description:
    'Strong ETag from a prior response. The request only proceeds if the resource still matches; otherwise the server responds with 412 Precondition Failed.',
  schema: { type: 'string' },
};

const ifNoneMatchParameter: OpenAPIV3.ParameterObject = {
  name: 'If-None-Match',
  in: 'header',
  required: false,
  description:
    'Use `*` to create the resource under the UUID in the path instead of updating it. This requires the permission to create resources and only supports a JSON body.',
  schema: { type: 'string' },
};

const preconditionFailedResponse: OpenAPIV3.ResponseObject = {
  description:
    'The `If-Match` header did not match the current ETag of the resource. The caller should fetch the latest version and retry.',
};

export const pathItems: OpenAPIV3.PathItemObject = {
  parameters: [
    { $ref: '#/components/parameters/appId' },
    { $ref: '#/components/parameters/resourceType' },
    { $ref: '#/components/parameters/resourceId' },
    { $ref: '#/components/parameters/selectedGroupId' },
  ],
  get: {
    tags: ['common', 'app', 'resource'],
    parameters: [
      { $ref: '#/components/parameters/view' },
      {
        name: '$own',
        schema: { type: 'boolean' },
        description: 'If the resources created by the authenticated app member should be included',
        in: 'query',
      },
    ],
    description: 'Get a single app resource.',
    operationId: 'getAppResourceById',
    responses: {
      200: {
        description:
          'The resource that matches the given id. Omits the `ETag` header on view responses.',
        content: resourceContent,
        headers: etagResponseHeader,
      },
    },
    security: [{ studio: [] }, { app: ['resources:manage'] }, { cli: ['resources:read'] }, {}],
  },
  put: {
    tags: ['common', 'app', 'resource'],
    description:
      'Update an existing app resource, or create one under a client-generated UUID using `If-None-Match: *`.',
    operationId: 'updateAppResource',
    parameters: [ifMatchParameter, ifNoneMatchParameter],
    requestBody: {
      required: true,
      $ref: '#/components/requestBodies/resource',
    },
    responses: {
      200: {
        description: 'The updated resource.',
        content: resourceContent,
        headers: etagResponseHeader,
      },
      // The status code plugin supports one success status per operation, but ignores ranges.
      '2XX': {
        description:
          'The resource created using `If-None-Match: *`, with status 201 and always as JSON.',
        content: { 'application/json': resourceContent['application/json'] },
        headers: etagResponseHeader,
      },
      410: {
        description:
          'The request used `If-None-Match: *` for the UUID of a resource that has been deleted.',
      },
      412: {
        description:
          'The `If-Match` header did not match the current ETag of the resource, or the request used `If-None-Match: *` for a UUID that is in use. The code in the response is `RESOURCE_PRECONDITION_FAILED` or `RESOURCE_ALREADY_EXISTS`.',
      },
    },
    security: [{ studio: [] }, { app: ['resources:manage'] }, { cli: ['resources:write'] }, {}],
  },
  patch: {
    tags: ['common', 'app', 'resource'],
    description: 'Patch an existing app resource.',
    operationId: 'patchAppResource',
    parameters: [ifMatchParameter],
    requestBody: {
      required: true,
      $ref: '#/components/requestBodies/resource',
    },
    responses: {
      200: {
        description: 'The patched resource.',
        content: resourceContent,
        headers: etagResponseHeader,
      },
      412: preconditionFailedResponse,
    },
    security: [{ studio: [] }, { app: ['resources:manage'] }, { cli: ['resources:write'] }, {}],
  },
  delete: {
    tags: ['common', 'app', 'resource'],
    description: 'Delete an existing app resource.',
    operationId: 'deleteAppResource',
    parameters: [ifMatchParameter],
    responses: {
      204: {
        description: 'The app resource has been deleted successfully.',
      },
      412: preconditionFailedResponse,
    },
    security: [{ studio: [] }, { app: ['resources:manage'] }, { cli: ['resources:write'] }, {}],
  },
};
