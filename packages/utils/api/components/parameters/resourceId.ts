import { resourceIdPattern } from '@appsemble/lang-sdk';
import { type OpenAPIV3 } from 'openapi-types';

export const resourceId: OpenAPIV3.ParameterObject = {
  name: 'resourceId',
  in: 'path',
  description:
    'The ID of the resource on which to perform an operation. This is either a number or a UUID.',
  required: true,
  schema: { type: 'string', pattern: resourceIdPattern.source },
};
