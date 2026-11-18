import { createReadStream } from 'node:fs';
import { basename } from 'node:path';

import { noop } from '@appsemble/utils';
import axios from 'axios';
import { lookup } from 'mime-types';
import { type HttpStack, Upload } from 'tus-js-client';

export const defaultChunkSize = 8 * 1024 * 1024;

/**
 * Send the requests of tus-js-client through axios, so they carry the authorization, user agent
 * and proxy settings of the other requests to the remote.
 *
 * @param remote The remote the requests are sent to.
 * @returns The HTTP stack for tus-js-client.
 */
function createHttpStack(remote: string): HttpStack {
  return {
    getName: () => 'axios',
    createRequest(method, url) {
      const headers: Record<string, string> = {};
      const controller = new AbortController();
      let onProgress: (bytesSent: number) => void = noop;
      return {
        getMethod: () => method,
        getURL: () => url,
        getHeader: (name) => headers[name],
        setHeader(name, value) {
          headers[name] = value;
        },
        setProgressHandler(handler) {
          onProgress = handler;
        },
        async send(body) {
          const response = await axios.request<string>({
            baseURL: remote,
            url,
            method,
            // Proxies judge a request by its length, so a chunk is not sent with chunked encoding.
            headers: body?.size == null ? headers : { ...headers, 'content-length': body.size },
            data: body,
            maxBodyLength: Number.POSITIVE_INFINITY,
            onUploadProgress: ({ loaded }) => onProgress(loaded),
            responseType: 'text',
            signal: controller.signal,
            validateStatus: null,
          });
          return {
            getStatus: () => response.status,
            getHeader: (name) => response.headers[name.toLowerCase()],
            getBody: () => response.data,
            getUnderlyingObject: () => response,
          };
        },
        abort() {
          controller.abort();
          return Promise.resolve();
        },
        getUnderlyingObject: () => controller,
      };
    },
  };
}

interface UploadFileParams {
  /**
   * The ID of the app to upload the file for.
   */
  appId: number;

  /**
   * The largest number of bytes to send in one request.
   */
  chunkSize: number;

  /**
   * The path of the file to upload.
   */
  path: string;

  /**
   * The remote server to upload the file to.
   */
  remote: string;
}

/**
 * Upload a file in chunks. A failed chunk is sent again from the offset the server received.
 *
 * @param params The parameters of the upload.
 * @returns The ID of the finished upload, which may take the place of the file in a request.
 */
export function uploadFile({ appId, chunkSize, path, remote }: UploadFileParams): Promise<string> {
  return new Promise((resolve, reject) => {
    // In Node.js tus-js-client reads slices of a file stream, which its types leave out.
    const upload = new Upload(createReadStream(path) as unknown as Buffer, {
      endpoint: new URL(`/api/apps/${appId}/uploads`, remote).href,
      chunkSize,
      httpStack: createHttpStack(remote),
      metadata: {
        filename: basename(path),
        filetype: lookup(path) || 'application/octet-stream',
      },
      onError: reject,
      onSuccess() {
        resolve(upload.url!.split('/').at(-1)!);
      },
    });
    upload.start();
  });
}
