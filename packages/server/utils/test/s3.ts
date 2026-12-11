import { DeleteObjectsCommand, S3Client } from '@aws-sdk/client-s3';
import { vi } from 'vitest';

/**
 * Make the object store refuse every deletion, as it does for a storage key without the permission
 * to delete: it answers the request and lists each object as not deleted.
 */
export function refuseS3Deletions(): void {
  const { send } = S3Client.prototype;
  vi.spyOn(S3Client.prototype, 'send').mockImplementation(function refuseDeletion(
    this: S3Client,
    ...args: Parameters<typeof send>
  ) {
    const [command] = args;
    if (command instanceof DeleteObjectsCommand) {
      return Promise.resolve({
        Errors: command.input.Delete?.Objects?.map(({ Key }) => ({ Key, Code: 'AccessDenied' })),
      });
    }
    return send.apply(this, args);
  } as typeof send);
}
