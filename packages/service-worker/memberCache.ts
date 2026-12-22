import { noop } from '@appsemble/utils';

/**
 * The cache that holds the resources and assets requested by guests.
 */
export const guestCacheName = 'appsemble-guest';

const memberCachePrefix = 'appsemble-member-';

let releaseCache = noop;
let cacheClientId: string | undefined;
let heldCacheName: string | undefined;

function withCacheLock<T>(change: () => Promise<T>): Promise<T> {
  return navigator.locks.request('appsemble-cache', change) as Promise<T>;
}

/**
 * Check whether a cache belongs to the session of an app member.
 *
 * @param name The name of the cache.
 * @returns Whether the cache lasts as long as the session.
 */
export function isMemberCache(name: string): boolean {
  return name.startsWith(memberCachePrefix);
}

/**
 * Get the name of the cache that holds the private API responses of an app member.
 *
 * @param memberId The id of the app member.
 * @returns The name of the cache.
 */
export function getMemberCacheName(memberId: string): string {
  return `${memberCachePrefix}${memberId}`;
}

/**
 * Declare which cache belongs to whoever this tab shows the app to.
 *
 * The tab holds a shared lock with the name of the cache, which the browser releases when the tab
 * closes. This way the service worker knows what all open tabs show, also after it restarts.
 *
 * @param name The name of the cache.
 * @returns A promise that resolves when the cache is held.
 */
function holdCacheLock(name: string): Promise<void> {
  heldCacheName = name;
  if (!cacheClientId) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    navigator.locks
      .request(`${name}/${cacheClientId}`, { mode: 'shared' }, () => {
        releaseCache();
        resolve();
        return new Promise<void>((release) => {
          releaseCache = release;
        });
      })
      .catch(reject);
  });
}

/**
 * Declare which cache belongs to whoever this tab shows the app to.
 *
 * @param name The name of the cache.
 * @returns A promise that resolves when the cache is held.
 */
export function holdCache(name: string): Promise<void> {
  return withCacheLock(() => holdCacheLock(name));
}

/**
 * Associate this page's cache lock with the client id supplied by its service worker.
 *
 * @param clientId The id of this service worker client.
 * @returns A promise that resolves when the cache lock is bound to the client.
 */
export function identifyCacheClient(clientId: string): Promise<void> {
  return withCacheLock(async () => {
    cacheClientId = clientId;
    if (heldCacheName) {
      await holdCacheLock(heldCacheName);
    }
  });
}

/**
 * Get the cache held by the service worker client which made a request.
 *
 * @param clientId The id of the client that made the request.
 * @returns The cache name, if the client has a session.
 */
export async function getHeldCacheName(clientId: string): Promise<string | undefined> {
  if (!clientId || !navigator.locks) {
    return undefined;
  }
  const { held = [] } = await navigator.locks.query();
  const suffix = `/${clientId}`;
  const names = new Set(
    held
      .map(({ name }) => name!)
      .filter((name) => name.endsWith(suffix))
      .map((name) => name.slice(0, -suffix.length))
      .filter((name) => name === guestCacheName || isMemberCache(name)),
  );
  return names.size === 1 ? [...names][0] : undefined;
}

/**
 * Open a private cache without recreating a cache that was deleted on sign-out.
 *
 * @param name The cache name, if known.
 * @returns The cache, if available.
 */
export function openPrivateCache(name?: string): Promise<Cache | null> {
  if (!name) {
    return Promise.resolve(null);
  }
  if (!isMemberCache(name)) {
    return caches.open(name);
  }
  return navigator.locks
    ? withCacheLock(async () => ((await caches.has(name)) ? caches.open(name) : null))
    : Promise.resolve(null);
}

/**
 * Give an app member who signed in their own cache, and delete those of all other app members.
 *
 * @param memberId The id of the app member who signed in.
 * @returns A promise that resolves when the member cache is ready.
 */
export function startMemberCache(memberId: string): Promise<void> {
  return withCacheLock(async () => {
    const memberCacheName = getMemberCacheName(memberId);
    await caches.open(memberCacheName);
    const names = await caches.keys();
    await Promise.all(
      names
        .filter((name) => isMemberCache(name) && name !== memberCacheName)
        .map((name) => caches.delete(name)),
    );
    await holdCacheLock(memberCacheName);
  });
}

/**
 * Delete the private API responses of an app member whose session ended.
 *
 * @param memberIds The ids of the app members. By default the responses of all app members are deleted.
 * @returns A promise that resolves when the caches are deleted.
 */
export function deleteMemberCache(...memberIds: string[]): Promise<void> {
  return withCacheLock(async () => {
    const names = memberIds.length
      ? [...new Set(memberIds)].map(getMemberCacheName)
      : await caches.keys();
    await Promise.all(names.filter(isMemberCache).map((name) => caches.delete(name)));
  });
}
