import { type OpenAPIV3 } from 'openapi-types';

export const pathItems: OpenAPIV3.PathItemObject = {
  parameters: [
    { $ref: '#/components/parameters/appId' },
    { $ref: '#/components/parameters/uploadId' },
  ],
  head: {
    tags: ['main', 'app', 'asset'],
    description: 'Get the number of bytes the server received of an upload.',
    operationId: 'getAppUploadOffset',
    responses: {
      200: { description: 'The offset of the upload is in the `Upload-Offset` header.' },
    },
    security: [{ studio: [] }, { app: ['resources:manage'] }, { cli: ['assets:write'] }, {}],
  },
  patch: {
    tags: ['main', 'app', 'asset'],
    description:
      'Append a chunk of type `application/offset+octet-stream` to an upload, at the offset in the `Upload-Offset` header.',
    operationId: 'appendAppUpload',
    responses: {
      204: { description: 'The new offset of the upload is in the `Upload-Offset` header.' },
    },
    security: [{ studio: [] }, { app: ['resources:manage'] }, { cli: ['assets:write'] }, {}],
  },
  delete: {
    tags: ['main', 'app', 'asset'],
    description: 'Cancel an upload.',
    operationId: 'deleteAppUpload',
    responses: {
      204: { description: 'The upload was removed.' },
    },
    security: [{ studio: [] }, { app: ['resources:manage'] }, { cli: ['assets:write'] }, {}],
  },
};
