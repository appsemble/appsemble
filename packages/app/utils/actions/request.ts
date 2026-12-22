import { type HTTPMethods, uuidPattern } from '@appsemble/lang-sdk';
import {
  formatRequestAction,
  serializeResource,
  uploadLargeAssets,
  xmlToJson,
} from '@appsemble/utils';
import axios, { type RawAxiosRequestConfig } from 'axios';

import { type ActionCreator } from './index.js';
import { emitResourceChange } from '../resourceChanges.js';
import { apiUrl, appId, uploadChunkSize } from '../settings.js';

const resourceOperations = { POST: 'create', PUT: 'update', PATCH: 'patch' } as const;

const resourcesUrl = `${apiUrl}/api/apps/${appId}/resources/`;

/**
 * Get the IDs of the resources that a successful write to the resource API changed.
 *
 * @param req The request that was made.
 * @param responseBody The response to the request.
 * @returns The resource IDs.
 */
function getChangedResourceIds(
  { data, method, url }: RawAxiosRequestConfig,
  responseBody: any,
): (number | string)[] {
  const [, id] = url!.slice(resourcesUrl.length).split('/');
  // A request to delete several resources holds their IDs. Other writes respond with the resources.
  const ids = id
    ? [/^\d+$/.test(id) ? Number(id) : id]
    : [method === 'DELETE' ? data : responseBody]
        .flat()
        .map((resource) => resource?.id ?? resource);
  return ids.map((resourceId) =>
    typeof resourceId === 'string' && uuidPattern.test(resourceId)
      ? resourceId.toLowerCase()
      : resourceId,
  );
}

export const request = (({
  appDefinition,
  definition,
  ee,
  getAppMemberInfo,
  prefixIndex,
  remap,
  getSignal,
}) => {
  const { body, method: uncasedMethod = 'GET', proxy = true, schema, url } = definition;
  const method = uncasedMethod.toUpperCase() as HTTPMethods;
  const resourceType = 'resource' in definition ? (definition.resource as string) : undefined;
  const resourceDefinition = resourceType ? appDefinition?.resources?.[resourceType] : undefined;
  return [
    async (data, context, uploads?: Map<Blob, string>) => {
      const memberId = getAppMemberInfo?.()?.sub;
      const signal = getSignal?.();
      // Once the block that made the change is gone, the change is new to what the page shows.
      const emitChange = (resourceIds: (number | string)[]): void =>
        emitResourceChange(ee, { resourceIds, resourceType: resourceType! }, !signal?.aborted);
      const req: RawAxiosRequestConfig = proxy
        ? {
            method,
            url: `${apiUrl}/api/apps/${appId}/actions/${prefixIndex}`,
            responseType: 'arraybuffer',
          }
        : formatRequestAction(definition, data, remap, context);

      if (!proxy && !req.url) {
        return null;
      }

      const isResourceBodyWrite =
        'resource' in definition && (method === 'PUT' || method === 'PATCH');

      if (
        'resource' in definition &&
        (method === 'PUT' || method === 'PATCH' || method === 'DELETE') &&
        data &&
        typeof data === 'object' &&
        !Array.isArray(data) &&
        typeof (data as Record<string, unknown>).$etag === 'string'
      ) {
        req.headers = {
          ...req.headers,
          'If-Match': (data as Record<string, unknown>).$etag as string,
        };
      }

      // $etag is transport metadata, not part of the resource. Strip it before
      // the body is built so it does not end up persisted as resource.data.
      const stripEtag = (value: unknown): unknown => {
        if (
          value &&
          typeof value === 'object' &&
          !Array.isArray(value) &&
          !(value instanceof Blob) &&
          !(value instanceof Date) &&
          '$etag' in (value as Record<string, unknown>)
        ) {
          const { $etag, ...rest } = value as Record<string, unknown>;
          return rest;
        }
        return value;
      };

      if (method === 'PUT' || method === 'POST' || method === 'PATCH') {
        const remappedBody = body ? remap(body, data, context) : data;
        const requestData = isResourceBodyWrite ? stripEtag(remappedBody) : remappedBody;
        if (requestData instanceof Blob) {
          req.headers = {
            ...req.headers,
            'Content-Type': requestData.type,
          };
          req.data = requestData;
        } else {
          // Content type inferred from the blob type should be preferred
          // Excluding some common types which should be inferred from BLOB type.
          const contentType = definition.headers?.['Content-Type'];
          if (contentType) {
            req.headers = {
              ...req.headers,
              'Content-Type': contentType,
            };
          }
          req.data = serializeResource(requestData);
          if (
            !proxy &&
            !resourceDefinition?.offline &&
            req.data instanceof FormData &&
            req.url!.startsWith(resourcesUrl)
          ) {
            await uploadLargeAssets(req.data, {
              baseURL: apiUrl,
              chunkSize: uploadChunkSize,
              endpoint: axios.getUri({
                url: `${apiUrl}/api/apps/${appId}/uploads`,
                params: { selectedGroupId: req.params?.selectedGroupId },
              }),
              metadata: {
                operation: resourceOperations[method],
                resource: req.url!.slice(resourcesUrl.length).split(/[/?]/)[0],
              },
              uploads,
            });
          }
        }
      } else if (method === 'DELETE' && body) {
        req.data = remap(body, data, context);
      } else if (proxy) {
        req.params = { data: JSON.stringify(data) };
      }

      if (proxy && definition.query) {
        req.params ??= {};
        Object.assign(req.params, {
          params: JSON.stringify(remap(definition.query, data, context)),
        });
      }

      if (
        typeof definition.query === 'string' ||
        typeof definition.query === 'number' ||
        typeof definition.query === 'boolean'
      ) {
        req.url = `${req.url}/${definition.query}`;
        req.params = null;
      }

      if (resourceDefinition?.offline) {
        const { createOfflineResourceAdapter } = await import('../offlineResources/index.js');
        req.adapter = createOfflineResourceAdapter(resourceType!, resourceDefinition, (id) =>
          emitChange([id]),
        );
      }

      // Intended behavior
      // nosemgrep: nodejs_scan.javascript-ssrf-rule-node_ssrf
      const response = await axios(req);
      let responseBody = response.data;
      // Check if it's safe to represent the response as a string (i.e. not a binary file)
      if (responseBody instanceof ArrayBuffer) {
        const contentType = response.headers['content-type'];
        const blobOptions = typeof contentType === 'string' ? { type: contentType } : undefined;
        try {
          const view = new Uint8Array(responseBody);
          const text = new TextDecoder('utf-8').decode(responseBody);
          const arrayBuffer = new TextEncoder().encode(text);
          responseBody =
            arrayBuffer.byteLength === responseBody.byteLength &&
            arrayBuffer.every((byte, index) => byte === view[index])
              ? text
              : new Blob([responseBody], blobOptions);
        } catch {
          responseBody = new Blob([responseBody], blobOptions);
        }
      }

      const contentType = response.headers['content-type'];
      if (
        typeof responseBody === 'string' &&
        typeof contentType === 'string' &&
        /^application\/json/.test(contentType)
      ) {
        try {
          responseBody = JSON.parse(responseBody);
        } catch {
          // Do nothing
        }
      }

      if (
        typeof responseBody === 'string' &&
        typeof contentType === 'string' &&
        /^(application|text)\/(.+\+)?xml/.test(contentType)
      ) {
        // @ts-expect-error 2345 argument of type is not assignable to parameter of type
        // (strictNullChecks)
        responseBody = xmlToJson(responseBody, schema, new DOMParser());
      }

      if (
        resourceType &&
        !resourceDefinition?.offline &&
        method !== 'GET' &&
        req.url!.startsWith(resourcesUrl) &&
        memberId === getAppMemberInfo?.()?.sub
      ) {
        const resourceIds = getChangedResourceIds(req, responseBody);
        if (resourceIds.length) {
          emitChange(resourceIds);
        }
      }

      if (
        'resource' in definition &&
        response.headers.etag &&
        responseBody &&
        typeof responseBody === 'object' &&
        !Array.isArray(responseBody) &&
        !(responseBody instanceof Blob)
      ) {
        responseBody = {
          ...responseBody,
          $etag: response.headers.etag,
        };
      }

      return responseBody;
    },
    {
      method,
      // This is required for `request` actions, but not for `resource` actions. Because they
      // "inherit" from request actions (actually RequestLike). Odd stuff.
      url: url!,
    },
  ];
}) satisfies ActionCreator<'request'>;
