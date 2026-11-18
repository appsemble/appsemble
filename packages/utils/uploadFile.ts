import axios from 'axios';
import { type HttpStack, type Upload } from 'tus-js-client';

import { noop } from './noop.js';

/**
 * Send the requests of tus-js-client through axios, so they carry the headers the request
 * interceptors of the client add, such as the authorization.
 *
 * @param baseURL The base URL the request interceptors of the client expect.
 * @returns The HTTP stack for tus-js-client.
 */
function createHttpStack(baseURL: string | undefined): HttpStack {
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
          const { pathname, search } = new URL(url);
          const response = await axios.request<string>({
            baseURL,
            url: `${pathname}${search}`,
            method,
            // Proxies judge a request by its length. Browsers declare the length of a blob, Node.js
            // sends a stream with chunked encoding unless told its length.
            headers:
              body?.size == null || body instanceof Blob
                ? headers
                : { ...headers, 'content-length': body.size },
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

interface UploadFileOptions {
  /**
   * The URL that creates uploads: `/api/apps/{appId}/uploads` of the Appsemble API.
   */
  endpoint: string;

  /**
   * The base URL the request interceptors of the client expect.
   */
  baseURL?: string;

  /**
   * The largest number of bytes to send in one request.
   */
  chunkSize: number;

  /**
   * The metadata of the upload, such as the `filename` and `filetype`.
   */
  metadata: Record<string, string>;
}

/**
 * Upload a file in chunks. A failed chunk is sent again from the offset the server received.
 *
 * @param file The file to upload.
 * @param options The options of the upload.
 * @returns The ID of the finished upload, which may take the place of the file in a request.
 */
export async function uploadFile(
  file: Upload['file'],
  { baseURL, chunkSize, endpoint, metadata }: UploadFileOptions,
): Promise<string> {
  // Clients only load the upload library once they send a file in chunks.
  const { Upload: TusUpload } = await import('tus-js-client');
  return new Promise((resolve, reject) => {
    const upload = new TusUpload(file, {
      endpoint,
      chunkSize,
      httpStack: createHttpStack(baseURL),
      metadata,
      storeFingerprintForResuming: false,
      onError: reject,
      onSuccess() {
        resolve(upload.url!.split('/').at(-1)!);
      },
    });
    upload.start();
  });
}
