import { jwtDecode } from 'jwt-decode';
import { type Promisable } from 'type-fest';

import {
  getHeldCacheName,
  getMemberCacheName,
  guestCacheName,
  isMemberCache,
  openPrivateCache,
} from './memberCache.js';

/**
 * The cache for everything that is the same for every visitor.
 */
const publicCacheName = 'appsemble';

/**
 * The cache to use for a request. Without a cache, only the network is used.
 */
type RequestCacheSource = Promisable<Cache | null>;

const cacheWrites = new Set<Promise<unknown>>();

function put(
  request: Request,
  response: Response,
  fallback: () => Promisable<Response>,
  cache: Cache | null,
  cacheRequest: Request = request,
  privateCache = false,
): Promisable<Response> {
  if (response.status === 401 || response.status === 403) {
    return response;
  }
  // Cache successful responses and opaque image responses.
  if (response.ok || (response.type === 'opaque' && request.destination === 'image')) {
    if (!cache) {
      return response;
    }
    // A private API response may only be stored in a cache owned by the requesting member or guest.
    if (
      !privateCache &&
      response.headers.get('Cache-Control')?.includes('no-store') &&
      /^\/api\/apps\/\d+\/(?:assets|resources)(?:\/|$)/.test(new URL(request.url).pathname)
    ) {
      return cache.delete(cacheRequest).then(
        () => response,
        () => response,
      );
    }
    // The response streams to the page while it is stored. A failed write, for example when the
    // storage quota is exceeded, keeps the response usable.
    const write = cache.put(cacheRequest, response.clone()).catch((): null => null);
    cacheWrites.add(write);
    write.finally(() => cacheWrites.delete(write));
    return response;
  }
  return fallback();
}

/**
 * Wait until the cache writes that have started are finished.
 */
export async function finishCacheWrites(): Promise<void> {
  await Promise.all(cacheWrites);
}

export async function tryCached(
  request: Request,
  fallback: () => Promisable<Response>,
  cacheSource: RequestCacheSource = caches.open(publicCacheName),
): Promise<Response> {
  const cache = await cacheSource;
  if (request.method === 'HEAD') {
    const cached = await cache?.match(new Request(request.url, { method: 'GET' }));
    if (cached) {
      return new Response(null, {
        status: cached.status || 200,
        headers: new Headers(cached.headers),
      });
    }
    return fallback();
  }

  const cached = await cache?.match(request);
  if (cached) {
    return cached;
  }
  return fallback();
}

/**
 * Try returning a response from the cache first.
 *
 * If no response could be found in the cache, the resource is requested anyway and cached.
 *
 * @param request The request for which to get a response.
 * @returns The fetch response object.
 */
export function cacheFirst(request: Request): Promise<Response> {
  return tryCached(request, async () => {
    const response = await fetch(request);
    return put(request, response, () => response, await caches.open(publicCacheName));
  });
}

/**
 * Try returning a response from a request first.
 *
 * If the request fails for whatever reason, a cached response is returned.
 *
 * @param request The request for which to get a response.
 * @param cacheRequest The request used to identify the cached response.
 * @param cacheSource The cache to use. By default this is the public cache.
 * @param privateCache Whether the cache belongs to a member or guest.
 * @returns The fetch response object.
 */
export async function requestFirst(
  request: Request,
  cacheRequest: Request = request,
  cacheSource: RequestCacheSource = caches.open(publicCacheName),
  privateCache = false,
): Promise<Response> {
  // Opened before the request is made. If the cache is deleted in the meantime, a response is
  // stored in the deleted cache instead of a new one.
  const cache = await cacheSource;
  let response: Response;
  try {
    // Not SSRF: a service worker fetches from the visitor's browser.
    // nosemgrep: nodejs_scan.javascript-ssrf-rule-node_ssrf
    response = await fetch(request);
  } catch (error: unknown) {
    // This might happen if the API could not be reached.
    return tryCached(
      cacheRequest,
      () => {
        throw error;
      },
      cache,
    );
  }
  return put(
    cacheRequest,
    response,
    () => tryCached(cacheRequest, () => response, cache),
    cache,
    cacheRequest,
    privateCache,
  );
}

/**
 * Get the id of the app member who makes a request.
 *
 * @param request The request to check.
 * @returns The id of the app member, or undefined if the request holds no readable access token.
 */
function getRequestMemberId(request: Request): string | undefined {
  try {
    return jwtDecode(request.headers.get('Authorization')!).sub;
  } catch {
    // The token is not one of an app member.
  }
}

/**
 * Determine the cache that holds the resource responses of whoever makes a request.
 *
 * @param request The resource request.
 * @returns The name of the cache, if the resource request identifies an app member or guest.
 */
function getResourceCacheName(request: Request): string | undefined {
  if (!request.headers.has('Authorization')) {
    return guestCacheName;
  }
  const memberId = getRequestMemberId(request);
  return memberId && getMemberCacheName(memberId);
}

async function openResourceCache(
  request: Request,
  clientId: string,
): Promise<{ name?: string; cache: Cache | null }> {
  const name = getResourceCacheName(request);
  const owner = name && isMemberCache(name) ? name : undefined;
  const cache = await openPrivateCache(
    owner && owner !== (await getHeldCacheName(clientId)) ? undefined : name,
  );
  return { name, cache };
}

async function checkResourceSession(
  name: string | undefined,
  clientId: string,
  cache: Cache | null,
): Promise<void> {
  if (name && isMemberCache(name)) {
    const currentName = await getHeldCacheName(clientId);
    if (((cache || currentName) && currentName !== name) || (cache && !(await caches.has(name)))) {
      throw new TypeError('The app member session changed');
    }
  }
}

/**
 * Request a resource first, falling back to a response cached for the same app member or guest.
 *
 * @param request The resource request.
 * @param clientId The client that made the request.
 * @returns The fetch response object.
 */
export async function resourceFirst(request: Request, clientId: string): Promise<Response> {
  const { name, cache } = await openResourceCache(request, clientId);
  const response = await requestFirst(
    new Request(request, { cache: 'no-store' }),
    request,
    cache,
    true,
  );
  await checkResourceSession(name, clientId, cache);
  return response;
}

/**
 * Serve a stored stylesheet of an app first, unless the server marked it `no-store`.
 *
 * Stylesheets of a password protected app hold the password token of the visitor, which changes
 * when the visitor enters the password again. Those are only served from the cache when the
 * network is unreachable.
 *
 * @param request The request for which to get a response.
 * @returns The fetch response object.
 */
export async function appStylesheetFirst(request: Request): Promise<Response> {
  const cache = await caches.open(publicCacheName);
  const cached = await cache.match(request);
  if (!cached) {
    return cacheFirst(request);
  }
  return cached.headers.get('Cache-Control')?.includes('no-store') ? requestFirst(request) : cached;
}

/**
 * Serve a cached response only if it is marked immutable, and request a fresh one otherwise.
 *
 * Only the server knows whether a URL addresses one fixed set of bytes. An app asset id does, while
 * an asset name can be pointed at a different asset at any time. A theme stylesheet URL does only
 * when the server compiled the stylesheet sources the URL names. The server records that verdict in
 * `Cache-Control`, so read the verdict back off the stored response instead of deriving it from the
 * URL.
 *
 * A stored response that may be replaced is still served when the network fails or takes longer
 * than 3 seconds to respond, so a stalled connection does not hold up an asset that is available.
 *
 * @param request The request for which to get a response.
 * @param cacheRequest The request used to identify the cached response.
 * @param cacheSource The cache to use. By default this is the public cache.
 * @param privateCache Whether the cache belongs to a member or guest.
 * @returns The fetch response object.
 */
export async function cacheFirstIfImmutable(
  request: Request,
  cacheRequest: Request = request,
  cacheSource: RequestCacheSource = caches.open(publicCacheName),
  privateCache = false,
): Promise<Response> {
  const cache = await cacheSource;
  const cached = await cache?.match(cacheRequest);
  if (cached?.headers.get('Cache-Control')?.includes('immutable')) {
    return cached;
  }
  let response: Response;
  try {
    // Not SSRF: a service worker fetches from the visitor's browser.
    // nosemgrep: nodejs_scan.javascript-ssrf-rule-node_ssrf
    const fetching = fetch(request);
    response = await (cached
      ? Promise.race([
          fetching,
          new Promise<never>((resolve, reject) => {
            setTimeout(() => reject(new Error('The network did not respond in time')), 3000);
          }),
        ])
      : fetching);
  } catch (error: unknown) {
    return tryCached(
      cacheRequest,
      () => {
        throw error;
      },
      cache,
    );
  }

  if (cache && response.status === 404) {
    const { origin, pathname } = new URL(request.url);
    const cacheKeys = await cache.keys();
    for (const key of cacheKeys) {
      const cachedUrl = new URL(key.url);
      if (cachedUrl.origin === origin && cachedUrl.pathname === pathname) {
        await cache.delete(key);
      }
    }
    return response;
  }

  return put(
    request,
    response,
    () => tryCached(cacheRequest, () => response, cache),
    cache,
    cacheRequest,
    privateCache,
  );
}

/**
 * Serve an app asset, matching SVG images independently of raster resize parameters and stored
 * assets independently of the password token.
 *
 * The files an app declares are stored in the public cache when the app loads. Other assets belong
 * to the guest or app member shown by the client making the request.
 *
 * @param request The asset request.
 * @param clientId The client that made the request.
 * @returns The requested asset response.
 */
export async function assetFirst(request: Request, clientId: string): Promise<Response> {
  // The password token of a protected app changes with every password entry, while the asset is
  // the same for everyone who may see it.
  const url = new URL(request.url);
  url.searchParams.delete('passwordToken');
  let cache: Cache | null = await caches.open(publicCacheName);
  const publicAsset = Boolean(await cache.match(`${url.origin}${url.pathname}`));
  const name = await getHeldCacheName(clientId);
  if (!publicAsset) {
    const memberId = getRequestMemberId(request);
    if (memberId && name && name !== getMemberCacheName(memberId)) {
      throw new TypeError('The app member session changed');
    }
    cache = await openPrivateCache(name);
  }
  // Read the cache policy even when a cross-origin image is requested by an app whose formerly
  // public asset name serves private content. CORS also preserves a media element's range request.
  const assetRequest = new Request(request, {
    mode: 'cors',
    ...(publicAsset ? {} : { cache: 'no-store' }),
  });
  let response: Response;
  try {
    response = await cacheFirstIfImmutable(assetRequest, new Request(url), cache, !publicAsset);
  } catch (error) {
    if (!url.searchParams.has('width') && !url.searchParams.has('height')) {
      throw error;
    }
    url.searchParams.delete('width');
    url.searchParams.delete('height');
    const cached = await cache?.match(new Request(url));
    if (cached?.headers.get('content-type')?.split(';', 1)[0].trim() === 'image/svg+xml') {
      response = cached;
    } else {
      throw error;
    }
  }
  if (
    (!publicAsset || response.headers.get('Cache-Control')?.includes('no-store')) &&
    name &&
    (name !== (await getHeldCacheName(clientId)) ||
      (isMemberCache(name) && cache && !(await caches.has(name))))
  ) {
    throw new TypeError('The app member session changed');
  }
  return response;
}

/**
 * Handles modifying requests (POST, PUT, PATCH, DELETE) by invalidating the cache
 * for all related resources. This ensures that after a resource is modified,
 * the next fetch request retrieves fresh data.
 *
 * Steps:
 * 1. Performs the actual API request.
 * 2. If the request is successful, deletes all cached responses that match the resource type.
 * 3. Ensures that future GET requests to this resource type will fetch fresh data.
 *
 * @param request The modifying request (POST, PUT, PATCH, DELETE) that affects resources.
 * @param clientId The client that made the request.
 * @returns A promise that resolves with the original fetch response.
 */
export async function handleModifyAndInvalidateCache(
  request: Request,
  clientId: string,
): Promise<Response> {
  const clonedRequest = request.clone();
  const { name, cache } = await openResourceCache(request, clientId);
  const response = await fetch(request);

  if (response.ok && cache) {
    const resourceUrl = new URL(clonedRequest.url);
    const resourceListPrefix = resourceUrl.pathname.replace(/\/[^/]+$/, '');
    const positionListPrefix = resourceUrl.pathname.replace(
      /(\/api\/apps\/\d+\/resources\/[^/]+).*/,
      '$1',
    );

    const cacheKeys = await cache.keys();
    for (const cacheRequest of cacheKeys) {
      if (
        cacheRequest.url.startsWith(resourceUrl.origin + resourceListPrefix) ||
        cacheRequest.url.startsWith(resourceUrl.origin + positionListPrefix)
      ) {
        await cache.delete(cacheRequest);
      }
    }
  }
  await checkResourceSession(name, clientId, cache);
  return response;
}

/**
 * Remove legacy shared resource and asset responses from each public cache once.
 */
export async function deleteSharedPrivateResponses(): Promise<void> {
  const cache = await caches.open(publicCacheName);
  const marker = new Request('https://appsemble.invalid/private-cache-migrated');
  if (await cache.match(marker)) {
    return;
  }
  const requests = await cache.keys();
  await Promise.all(
    requests
      .filter(({ url }) => /^\/api\/apps\/\d+\/(assets|resources)\//.test(new URL(url).pathname))
      .map((request) => cache.delete(request)),
  );
  await cache.put(marker, new Response(''));
}
