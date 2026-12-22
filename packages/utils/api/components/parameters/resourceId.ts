import { type OpenAPIV3 } from 'openapi-types';

import { resourceIdPattern } from '../../../constants/index.js';

export const resourceId: OpenAPIV3.ParameterObject = {
  name: 'resourceId',
  in: 'path',
  description:
    'The ID of the resource on which to perform an operation. This is either a number or a UUID.',
  required: true,
  schema: { type: 'string', pattern: resourceIdPattern.source },
};
