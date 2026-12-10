import axios from 'axios';
import { type DetailedError, type HttpStack, type Upload } from 'tus-js-client';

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
      // Retry for about two minutes, so an upload outlasts a restart of the server or a brief loss
      // of the network.
      retryDelays: [0, 1000, 3000, 5000, 10_000, 20_000, 30_000, 30_000, 30_000],
      // Retry as tus-js-client does by default, also while the browser reports it is offline, as a
      // phone does when it loses its network for a moment. A request without a response counts as 0.
      onShouldRetry(error) {
        const status = error.originalResponse?.getStatus() ?? 0;
        return status < 400 || status >= 500 || status === 409 || status === 423;
      },
      storeFingerprintForResuming: false,
      // A request that does not complete fails the upload with its own error, so callers treat it as
      // any failed request.
      onError: (error) => reject((error as DetailedError).causingError ?? error),
      onSuccess() {
        resolve(upload.url!.split('/').at(-1)!);
      },
    });
    upload.start();
  });
}

/**
 * Upload the largest assets of a serialized resource in chunks, until the rest of its multipart
 * body fits in one chunk. Each upload takes the place of its asset.
 *
 * @param form The serialized resource.
 * @param options The options of the uploads. The metadata names the resource type as `resource`
 *   and the write as `operation`. The `uploads` map holds the IDs of the finished uploads by asset.
 *   A refused request keeps its uploads, so a request sent again with the same map reuses them.
 */
export async function uploadLargeAssets(
  form: FormData,
  {
    uploads = new Map<Blob, string>(),
    ...options
  }: UploadFileOptions & { uploads?: Map<Blob, string> },
): Promise<void> {
  const assets = form.getAll('assets') as File[];
  let size = assets.reduce((total, asset) => total + asset.size, 0);
  for (const asset of assets.toSorted((a, b) => b.size - a.size)) {
    if (size <= options.chunkSize) {
      break;
    }
    size -= asset.size;
    if (uploads.has(asset)) {
      continue;
    }
    uploads.set(
      asset,
      await uploadFile(asset, {
        ...options,
        // The same name and type as a multipart part of the file.
        metadata: {
          ...options.metadata,
          filename: asset.name,
          filetype: asset.type || 'application/octet-stream',
        },
      }),
    );
  }
  form.delete('assets');
  for (const asset of assets) {
    form.append('assets', uploads.get(asset) ?? asset);
  }
}
