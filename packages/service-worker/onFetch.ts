import { partialNormalized } from '@appsemble/utils';

import {
  appStylesheetFirst,
  assetFirst,
  cacheFirst,
  cacheFirstIfImmutable,
  handleModifyAndInvalidateCache,
  requestFirst,
  resourceFirst,
  tryCached,
} from './utils.js';

/**
 * Map all requests to a caching behavior based on the HTTP method and URL.
 *
 * @param event The request map.
 */
export function onFetch(event: FetchEvent): void {
  const { request } = event;

  const { origin, pathname } = new URL(request.url);

  // Match all modifying requests (POST, PUT, PATCH, DELETE) for resource endpoints
  if (
    (['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method) &&
      /^\/api\/apps\/\d+\/resources\/[^/?]+/.test(pathname)) ||
    (request.method === 'PUT' &&
      /^\/api\/apps\/\d+\/resources\/[^/]+\/\d+\/positions$/.test(pathname))
  ) {
    event.respondWith(handleModifyAndInvalidateCache(request, event.clientId));
    return;
  }

  // Pass through any non GET or HEAD requests.
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return;
  }

  // App assets addressed by id are immutable and can be served from the cache. Addressed by name
  // they can be replaced, so they are served from the cache only when the network is unreachable
  // or slow.
  if (/^\/api\/apps\/\d+\/assets\//.test(pathname)) {
    event.respondWith(
      request.method === 'HEAD'
        ? fetch(new Request(request, { cache: 'no-store', mode: 'cors' }))
        : assetFirst(request, event.clientId),
    );
    return;
  }

  // Resource data should prefer fresh responses and only fall back to cache offline.
  if (/^\/api\/apps\/\d+\/resources\/[^/?]+/.test(pathname)) {
    event.respondWith(resourceFirst(request, event.clientId));
    return;
  }

  // App startup data may be served by a separate API origin.
  if (/^\/api\/apps\/\d+\/(messages(?:\/|$)|variables$)/.test(pathname)) {
    // Precache requests omit Origin, while browser preload requests include it.
    const headers = new Headers(request.headers);
    headers.delete('Origin');
    event.respondWith(requestFirst(request, new Request(request, { headers })));
    return;
  }

  // Cached scripts, stylesheets, fonts and images may come from another origin, such as a CDN.
  // Other requests to an external service or the Appsemble API are left to the browser.
  if (origin !== globalThis.location.origin) {
    if (['font', 'image', 'script', 'style'].includes(request.destination)) {
      event.respondWith(tryCached(request, () => fetch(request)));
    }
    return;
  }

  // Caching range requests cause issues in Safari. Also, range requests shouldn’t be made to this
  // origin anyway.
  if (request.headers.has('range')) {
    return;
  }

  // This is a request made by webpack dev server.
  if (process.env.NODE_ENV !== 'production' && pathname.endsWith('.hot-update.json')) {
    return;
  }

  // Block version requests are immutable and should be cached.
  if (/^\/api\/blocks\/@(?:[\da-z-]+\/){2}versions\//.test(pathname)) {
    event.respondWith(cacheFirst(request));
    return;
  }

  // The server marks a theme stylesheet immutable only when it compiled the sources its URL names.
  if (/\/bulma\.min\.css$/.test(pathname)) {
    event.respondWith(cacheFirstIfImmutable(request));
    return;
  }

  if (/\/fa.*all\.min\.css$/.test(pathname)) {
    event.respondWith(cacheFirst(request));
    return;
  }

  // Cache block styles
  if (/^\/@appsemble\/[^/?]+\.css/.test(pathname)) {
    event.respondWith(appStylesheetFirst(request));
    return;
  }

  // Cache shared styles
  if (/^\/shared.css/.test(pathname)) {
    event.respondWith(appStylesheetFirst(request));
    return;
  }

  // Static app files are immutable, because they are hashed, and should be cached.
  if (/^\/_\/.+/.test(pathname)) {
    event.respondWith(cacheFirst(request));
    return;
  }

  // This is a generated app file. It should be attempted to use the most recent version, but it is
  // acceptable to fallback to the cache, so the app works offline. E.g. '/manifest.json',
  // '/icon.png', '/core.css'.
  if (pathname.includes('.')) {
    event.respondWith(requestFirst(request));
    return;
  }

  // If the URL either consists of a normalized path, it should be remapped to the cached url which
  // consists of the client URL path. E.g. '/', '/home', '/my-page''
  const match = pathname.match(`^/${partialNormalized.source}?`);
  if (match) {
    event.respondWith(requestFirst(new Request(`${origin}${match[0]}`)));
  }

  // This is unhandled. Let’s just use the default browser behaviour to be safe.
}
