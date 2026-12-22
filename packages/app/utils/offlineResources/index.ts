import { type ResourceDefinition, stripResource, validateResource } from '@appsemble/lang-sdk';
import axios, { type AxiosAdapter, AxiosError, type InternalAxiosRequestConfig } from 'axios';

import { filterResources, queryResources } from './query.js';
import {
  changeResource,
  createResource,
  type OfflineResource,
  readResource,
  readResources,
} from './store.js';
import { broadcastResourceChange } from '../resourceChanges.js';

const supportedParams = new Set(['$filter', '$orderby', '$own', '$select', '$skip', '$top']);

const errors = {
  400: 'Bad Request',
  404: 'Not Found',
  412: 'Precondition Failed',
  500: 'Internal Server Error',
  507: 'Insufficient Storage',
};

interface Result {
  data: unknown;
  headers?: Record<string, string>;
  status: number;
}

class OfflineResourceError extends Error {
  status: keyof typeof errors;

  data?: Record<string, unknown>;

  constructor(status: keyof typeof errors, message: string, data?: Record<string, unknown>) {
    super(message);
    this.name = 'OfflineResourceError';
    this.status = status;
    this.data = data;
  }
}

function getEtag({ id, revision }: OfflineResource): string {
  return `"${id}-${revision}"`;
}

function toJSON({ created, data, id, updated }: OfflineResource): Record<string, unknown> {
  return { ...data, id, $created: created, $updated: updated };
}

function toResult(resource: OfflineResource, status: number): Result {
  return { data: toJSON(resource), headers: { etag: getEtag(resource) }, status };
}

/**
 * Get the data to store from the body of a request.
 *
 * @param body The body of the request.
 * @param definition The definition of the resource type.
 * @param isPatch Whether the body contains only the properties to change.
 * @returns The validated data. In a patch, a property to clear is undefined.
 */
function parseBody(
  body: unknown,
  definition: ResourceDefinition,
  isPatch = false,
): Record<string, unknown> {
  let value;
  try {
    value = JSON.parse(String(body));
  } catch {
    // Other data, such as a file, is not a JSON object either.
  }
  if (typeof value !== 'object' || value == null || Array.isArray(value)) {
    throw new OfflineResourceError(400, 'An offline resource must be a single JSON object');
  }
  // Forms always send the thumbnails of their files, so the list is empty here.
  const { $thumbnails, id, ...data } = stripResource(value);
  const unsupported = Object.keys(data).find((name) => name.startsWith('$'));
  if (unsupported) {
    throw new OfflineResourceError(400, `${unsupported} is not supported for offline resources`);
  }
  const result = validateResource(data, definition, { isPatch });
  if (!result.valid) {
    throw new OfflineResourceError(400, 'Resource validation failed', { errors: result.errors });
  }
  return data;
}

function parseQuery<T>(query: () => T): T {
  try {
    return query();
  } catch (error: unknown) {
    throw new OfflineResourceError(400, 'Unable to process this query', {
      syntaxError: (error as Error).message,
    });
  }
}

async function handleRequest(
  config: InternalAxiosRequestConfig,
  type: string,
  definition: ResourceDefinition,
  onChange: (id: string) => void,
): Promise<Result> {
  const { pathname, searchParams } = new URL(axios.getUri(config));
  const match = /\/resources\/[^/]+(?:\/([^/]+))?$/.exec(pathname);
  const method = config.method?.toUpperCase();
  if (!match || (!match[1] && method !== 'GET' && method !== 'POST')) {
    throw new OfflineResourceError(400, 'This action is not supported for offline resources');
  }
  const id = match[1]?.toLowerCase();
  for (const name of searchParams.keys()) {
    if (!supportedParams.has(name)) {
      throw new OfflineResourceError(400, `${name} is not supported for offline resources`);
    }
  }
  const language = document.documentElement.lang;

  if (method === 'GET' && !id) {
    const resources = await readResources(type);
    const names = searchParams
      .get('$select')
      ?.split(',')
      .map((name) => name.trim());
    const data = parseQuery(() => queryResources(resources, searchParams, language)).map(toJSON);
    return {
      data: names
        ? data.map((resource) =>
            Object.fromEntries(Object.entries(resource).filter(([name]) => names.includes(name))),
          )
        : data,
      status: 200,
    };
  }

  if (method === 'GET' && id === '$count') {
    const resources = await readResources(type);
    const { length } = parseQuery(() => filterResources(resources, searchParams, language));
    return { data: length, status: 200 };
  }

  if (method === 'POST' && !id) {
    const resource = await createResource(type, parseBody(config.data, definition));
    onChange(resource.id);
    // The browser may otherwise delete the data when the device runs out of space. Whether it
    // agrees does not affect the resource.
    navigator.storage?.persist?.().catch(() => false);
    return toResult(resource, 201);
  }

  let resource: OfflineResource | null | undefined;
  if (method === 'GET') {
    resource = await readResource(type, id);
  } else {
    const ifMatch = config.headers.get('If-Match');
    let before: OfflineResource | undefined;
    resource = await changeResource(type, id, (stored) => {
      before = stored;
      const change =
        method === 'DELETE' ? null : parseBody(config.data, definition, method === 'PATCH');
      if (ifMatch && ifMatch !== getEtag(stored)) {
        throw new OfflineResourceError(
          412,
          'This resource has changed since it was loaded. Fetch the latest version and try again.',
          { code: 'RESOURCE_PRECONDITION_FAILED', resourceId: id, resourceType: type },
        );
      }
      return method === 'PATCH' && change
        ? Object.fromEntries(
            Object.entries({ ...stored.data, ...change }).filter(
              ([, value]) => value !== undefined,
            ),
          )
        : change;
    });
    if (before?.revision !== resource?.revision) {
      onChange(id);
    }
  }
  if (resource === undefined) {
    throw new OfflineResourceError(404, 'Resource not found');
  }
  return resource ? toResult(resource, 200) : { data: '', status: 204 };
}

/**
 * Create an Axios adapter that answers resource requests from the device instead of the server.
 *
 * @param type The name of the resource type.
 * @param definition The definition of the resource type.
 * @param onChange Called with the ID of a resource after its change is stored.
 * @returns The Axios adapter.
 */
export function createOfflineResourceAdapter(
  type: string,
  definition: ResourceDefinition,
  onChange: (id: string) => void,
): AxiosAdapter {
  return async (config) => {
    try {
      return {
        config,
        headers: {},
        statusText: '',
        ...(await handleRequest(config, type, definition, (id) => {
          onChange(id);
          broadcastResourceChange({ resourceIds: [id], resourceType: type });
        })),
      };
    } catch (error: unknown) {
      const { data, message, status } =
        error instanceof OfflineResourceError
          ? error
          : new OfflineResourceError(
              (error as Error).name === 'QuotaExceededError' ? 507 : 500,
              (error as Error).message,
            );
      throw new AxiosError(
        `Request failed with status code ${status}`,
        status < 500 ? AxiosError.ERR_BAD_REQUEST : AxiosError.ERR_BAD_RESPONSE,
        config,
        null,
        {
          config,
          data: { error: errors[status], message, statusCode: status, ...(data && { data }) },
          headers: {},
          status,
          statusText: errors[status],
        },
      );
    }
  };
}
