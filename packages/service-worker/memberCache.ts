/**
 * The cache that records which app member is signed in.
 *
 * Service workers restart at any time, so they read the signed in app member from here.
 */
const memberSessionCacheName = 'appsemble-member';

const memberSessionUrl = '/member';

const memberCachePrefix = `${memberSessionCacheName}-`;

/**
 * Check whether a cache belongs to the session of an app member.
 *
 * @param name The name of the cache.
 * @returns Whether the cache lasts as long as the session.
 */
export function isMemberSessionCache(name: string): boolean {
  return name === memberSessionCacheName || name.startsWith(memberCachePrefix);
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
 * Get the id of the app member who is signed in to this app in this browser.
 *
 * @returns The id of the app member, or null for a guest.
 */
export async function getSignedInMemberId(): Promise<string | null> {
  const response = await caches.match(memberSessionUrl, { cacheName: memberSessionCacheName });
  return response ? response.text() : null;
}

/**
 * Give an app member who signed in their own cache, and delete those of all other app members.
 *
 * @param memberId The id of the app member who signed in.
 * @returns Whether someone else, or nobody, was signed in before.
 */
export async function startMemberSession(memberId: string): Promise<boolean> {
  const previousMemberId = await getSignedInMemberId();
  const session = await caches.open(memberSessionCacheName);
  await session.put(memberSessionUrl, new Response(memberId));
  await caches.open(getMemberCacheName(memberId));
  const names = await caches.keys();
  await Promise.all(
    names
      .filter((name) => name.startsWith(memberCachePrefix) && name !== getMemberCacheName(memberId))
      .map((name) => caches.delete(name)),
  );
  return previousMemberId !== memberId;
}

/**
 * Make the private API responses of an app member unavailable.
 *
 * @param memberId The id of the app member whose session ended. By default the sessions of all app
 *   members end.
 * @param keepResponses Whether to keep the responses for when the same app member signs in again.
 */
export async function endMemberSession(memberId?: string, keepResponses = false): Promise<void> {
  if (!memberId || (await getSignedInMemberId()) === memberId) {
    await caches.delete(memberSessionCacheName);
  }
  if (keepResponses) {
    return;
  }
  const names = await caches.keys();
  await Promise.all(
    names
      .filter((name) =>
        memberId ? name === getMemberCacheName(memberId) : name.startsWith(memberCachePrefix),
      )
      .map((name) => caches.delete(name)),
  );
}
