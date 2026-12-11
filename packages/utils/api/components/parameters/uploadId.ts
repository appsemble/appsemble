import { type OpenAPIV3 } from 'openapi-types';

export const uploadId: OpenAPIV3.ParameterObject = {
  name: 'uploadId',
  in: 'path',
  description: 'The ID of the upload on which to perform an operation',
  required: true,
  schema: { type: 'string', pattern: '^[\\da-f]{32}$' },
};
