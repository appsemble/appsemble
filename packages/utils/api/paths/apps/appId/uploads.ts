import { type OpenAPIV3 } from 'openapi-types';

export const pathItems: OpenAPIV3.PathItemObject = {
  parameters: [{ $ref: '#/components/parameters/appId' }],
  post: {
    tags: ['main', 'app', 'asset'],
    description: `Create a resumable upload, following the [tus 1.0](https://tus.io/protocols/resumable-upload) protocol.

The \`Upload-Metadata\` header may name the \`filename\` and \`filetype\` of the file. The finished
upload is used by sending its ID in place of a file, as the \`file\` of a new asset, or in the
\`assets\` of a resource. Creating an upload for a resource requires the permission of that write:
name the resource type as \`resource\` and the write as \`operation\` (\`create\`, \`update\` or
\`patch\`). Otherwise it requires the permission to create app assets.

Unused uploads are removed after a day.`,
    operationId: 'createAppUpload',
    parameters: [{ $ref: '#/components/parameters/selectedGroupId' }],
    responses: {
      201: {
        description: 'The upload was created. Its URL is in the `Location` header.',
      },
    },
    security: [{ studio: [] }, { app: ['resources:manage'] }, { cli: ['assets:write'] }, {}],
  },
};
