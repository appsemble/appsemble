import { noop } from '@appsemble/utils';

/**
 * The cache that holds the resources and assets requested by guests.
 */
export const guestCacheName = 'appsemble-guest';

const memberCachePrefix = 'appsemble-member-';

let releaseCache = noop;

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
 */
export function holdCache(name: string): Promise<void> {
  return new Promise((resolve, reject) => {
    navigator.locks
      .request(name, { mode: 'shared' }, () => {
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
 * Get the name of the cache that belongs to whoever all open tabs show the app to.
 *
 * @returns The name of the cache, or undefined if the tabs show the app to different people.
 */
export async function getHeldCacheName(): Promise<string | undefined> {
  const { held = [] } = await navigator.locks.query();
  const names = new Set(
    held.map(({ name }) => name!).filter((name) => name === guestCacheName || isMemberCache(name)),
  );
  return names.size === 1 ? [...names][0] : undefined;
}

/**
 * Give an app member who signed in their own cache, and delete those of all other app members.
 *
 * @param memberId The id of the app member who signed in.
 */
export async function startMemberCache(memberId: string): Promise<void> {
  const memberCacheName = getMemberCacheName(memberId);
  await caches.open(memberCacheName);
  const names = await caches.keys();
  await Promise.all(
    names
      .filter((name) => isMemberCache(name) && name !== memberCacheName)
      .map((name) => caches.delete(name)),
  );
  await holdCache(memberCacheName);
}

/**
 * Delete the private API responses of an app member whose session ended.
 *
 * @param memberId The id of the app member. By default the responses of all app members are deleted.
 */
export async function deleteMemberCache(memberId?: string): Promise<void> {
  const names = memberId ? [getMemberCacheName(memberId)] : await caches.keys();
  await Promise.all(names.filter(isMemberCache).map((name) => caches.delete(name)));
}
