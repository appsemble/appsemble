import { locks } from 'node:worker_threads';

import makeServiceWorkerEnv from 'service-worker-mock';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { guestCacheName } from './memberCache.js';
import { onFetch } from './onFetch.js';
import { precache } from './precache.js';
import { finishCacheWrites } from './utils.js';

const notesUrl = 'https://studio.example/api/apps/2/resources/note';
const photoUrl = 'https://studio.example/api/apps/2/assets/photo';
const logoUrl = 'https://studio.example/api/apps/2/assets/logo';

type Tab = typeof import('./memberCache.js') & { clientId: string };

let respond: () => Promise<Response> | Response;
let tab: Tab;
let tabs: Tab[];

/**
 * Open the app in a new tab, which has its own copy of the module.
 *
 * @returns The functions the app calls in that tab.
 */
async function openTab(): Promise<Tab> {
  vi.resetModules();
  const newTab = { ...(await import('./memberCache.js')), clientId: `tab-${tabs.length}` };
  await newTab.identifyCacheClient(newTab.clientId);
  tabs.push(newTab);
  return newTab;
}

async function signOut(memberId: string): Promise<void> {
  await tab.deleteMemberCache(memberId);
  await tab.holdCache(guestCacheName);
}

function goOffline(): void {
  respond = () => {
    throw new TypeError('Network unavailable');
  };
}

function respondWith(body: string, status = 200): void {
  respond = () => new Response(body, { status });
}

function createAuthorization(memberId: string): string {
  return `Bearer header.${btoa(JSON.stringify({ sub: memberId }))}.signature`;
}

/**
 * Request a URL from a page of the app.
 *
 * @param url The URL to request.
 * @param memberId The app member whose access token the page holds, if any.
 * @param clientId The id of the client that made the request.
 * @returns The response text, or the message of the network error.
 */
async function load(url: string, memberId?: string, clientId?: string): Promise<string> {
  const headers = memberId ? { Authorization: createAuthorization(memberId) } : undefined;
  try {
    const request = new Request(url, { headers });
    const client = clientId ?? tab.clientId;
    const response =
      // @ts-expect-error The mock accepts fetch event options as well as a Request.
      (await trigger('fetch', { request, clientId: client })) ?? (await fetch(request));
    const text = await response.clone().text();
    await finishCacheWrites();
    return text;
  } catch (error) {
    return (error as Error).message;
  }
}

beforeEach(async () => {
  const env = makeServiceWorkerEnv();
  for (const [name, value] of Object.entries(env)) {
    vi.stubGlobal(name, value);
  }
  vi.stubGlobal('navigator', { locks });
  // @ts-expect-error The mock environment uses the service worker fetch event.
  env.addEventListener('fetch', onFetch);
  vi.stubGlobal('fetch', () => Promise.resolve().then(respond));
  tabs = [];
  tab = await openTab();
});

afterEach(async () => {
  // Release the locks of all tabs.
  await Promise.all(tabs.map(({ holdCache }) => holdCache('closed')));
  vi.unstubAllGlobals();
});

describe.each([
  ['offline', goOffline, 'Network unavailable'],
  ['on a server error', () => respondWith('Server error', 500), 'Server error'],
  ['on a missing resource', () => respondWith('Not found', 404), 'Not found'],
])('%s', (name, fail, failure) => {
  beforeEach(async () => {
    await tab.startMemberCache('alice');
    respondWith('Private to Alice');
    await load(notesUrl, 'alice');
    await load(photoUrl);
  });

  it('should not serve the responses of an app member who signed out to a guest', async () => {
    await signOut('alice');
    fail();

    expect([await load(notesUrl), await load(photoUrl)]).toStrictEqual([failure, failure]);
  });

  it('should not serve the responses of the previous app member to the next one', async () => {
    await tab.startMemberCache('bob');
    fail();

    expect([await load(notesUrl, 'bob'), await load(photoUrl)]).toStrictEqual([failure, failure]);
  });

  it('should not serve them to a second tab that still uses the ended session', async () => {
    const otherTab = await openTab();
    await otherTab.startMemberCache('alice');
    await signOut('alice');
    fail();

    expect(await load(notesUrl, 'alice', otherTab.clientId)).toBe(failure);
  });

  it('should not serve them to a guest in another tab', async () => {
    const guestTab = await openTab();
    await guestTab.holdCache(guestCacheName);
    fail();

    expect([
      await load(notesUrl),
      await load(photoUrl, undefined, guestTab.clientId),
    ]).toStrictEqual([failure, failure]);
  });

  it('should not serve them to a guest while the session is unavailable', async () => {
    await tab.holdCache(guestCacheName);
    fail();

    expect([await load(notesUrl), await load(photoUrl)]).toStrictEqual([failure, failure]);
  });
});

it('should not serve a private resource cache to a client without its ownership lock', async () => {
  await tab.startMemberCache('alice');
  respondWith('Private to Alice');
  await load(notesUrl, 'alice');
  goOffline();
  expect(await load(notesUrl, 'alice', 'unregistered')).toBe('Network unavailable');

  const guest = await openTab();
  await guest.holdCache(guestCacheName);
  expect(await load(notesUrl, 'alice', guest.clientId)).toBe('Network unavailable');
  expect(await load(notesUrl, 'alice')).toBe('Private to Alice');
});

it('should serve an app member their own responses offline', async () => {
  await tab.startMemberCache('alice');
  respondWith('Private to Alice');
  await load(notesUrl, 'alice');
  await load(photoUrl);
  goOffline();

  expect([await load(notesUrl, 'alice'), await load(photoUrl)]).toStrictEqual([
    'Private to Alice',
    'Private to Alice',
  ]);
});

it('should store private no-store API responses in the member cache for offline use', async () => {
  await tab.startMemberCache('alice');
  respond = () =>
    new Response('Private to Alice', { headers: { 'Cache-Control': 'private,no-store' } });
  await load(notesUrl, 'alice');
  await load(photoUrl);
  goOffline();
  expect(await load(notesUrl, 'alice')).toBe('Private to Alice');
  expect(await load(photoUrl)).toBe('Private to Alice');
});

it('should not store a private asset when caching declared public assets', async () => {
  respond = () =>
    new Response('Private', { headers: { 'Cache-Control': 'private,no-store,immutable' } });
  await precache([photoUrl]);
  await finishCacheWrites();
  goOffline();

  expect(await load(photoUrl, undefined, 'unregistered')).toBe('Network unavailable');
});

it('should not store a response to a name that points to a private asset in the public cache', async () => {
  respondWith('Public asset');
  await precache([logoUrl]);
  await finishCacheWrites();
  respond = () => new Response('Private', { headers: { 'Cache-Control': 'private,no-store' } });
  expect(await load(logoUrl)).toBe('Private');
  goOffline();

  expect(await load(logoUrl, undefined, 'unregistered')).toBe('Network unavailable');
});

it('should read the cache policy before updating a public image requested without CORS', async () => {
  respondWith('Public asset');
  await precache([logoUrl]);
  await finishCacheWrites();

  vi.stubGlobal('fetch', (request: Request) => {
    if (request.mode === 'cors') {
      return Promise.resolve(
        new Response('Private image', { headers: { 'Cache-Control': 'private,no-store' } }),
      );
    }
    const opaque = new Response('Private image');
    Object.defineProperty(opaque, 'type', { value: 'opaque' });
    return Promise.resolve(opaque);
  });
  const request = new Request(logoUrl, { mode: 'no-cors' });
  Object.defineProperty(request, 'destination', { value: 'image' });
  // @ts-expect-error The mock accepts fetch event options as well as a Request.
  await trigger('fetch', { request, clientId: tab.clientId });
  await finishCacheWrites();
  vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Network unavailable')));

  expect(await load(logoUrl, undefined, 'unregistered')).toBe('Network unavailable');
});

it('should keep the responses of an app member whose session was temporarily unavailable', async () => {
  await tab.startMemberCache('alice');
  respondWith('Private to Alice');
  await load(notesUrl, 'alice');
  await tab.holdCache(guestCacheName);
  await tab.startMemberCache('alice');
  goOffline();

  expect(await load(notesUrl, 'alice')).toBe('Private to Alice');
});

it.each([
  [photoUrl, undefined],
  [notesUrl, 'alice'],
] as const)(
  'should not return or store a late response to %s after its app member signed out',
  async (url, memberId) => {
    await tab.startMemberCache('alice');
    let resolve: (response: Response) => void;
    const requested = new Promise<void>((onRequest) => {
      respond = () => {
        onRequest();
        return new Promise((r) => {
          resolve = r;
        });
      };
    });
    const pending = load(url, memberId);
    await requested;
    await tab.startMemberCache('bob');
    resolve!(new Response('Private to Alice'));
    expect(await pending).toBe('The app member session changed');
    goOffline();

    expect(await load(url, memberId && 'bob')).toBe('Network unavailable');
    // Not even for Alice, whose responses are gone from this device.
    await tab.startMemberCache('alice');
    expect(await load(url, memberId)).toBe('Network unavailable');
  },
);

it('should not return a late resource mutation response after the member switches', async () => {
  await tab.startMemberCache('alice');
  let finish: (response: Response) => void;
  const started = new Promise<void>((resolve) => {
    respond = () => {
      resolve();
      return new Promise((complete) => {
        finish = complete;
      });
    };
  });
  const request = new Request(`${notesUrl}/1`, {
    method: 'PATCH',
    headers: { Authorization: createAuthorization('alice') },
  });
  // @ts-expect-error The mock accepts fetch event options as well as a Request.
  const pending = trigger('fetch', { request, clientId: tab.clientId });
  await started;
  await tab.startMemberCache('bob');
  finish!(new Response('Private mutation response'));
  await expect(pending).rejects.toThrow('The app member session changed');
});

it('should not return a private response that replaces a public asset after the member switches', async () => {
  await tab.startMemberCache('alice');
  respondWith('Public logo');
  await precache([logoUrl]);
  await finishCacheWrites();
  let finish: (response: Response) => void;
  const started = new Promise<void>((resolve) => {
    respond = () => {
      resolve();
      return new Promise((complete) => {
        finish = complete;
      });
    };
  });
  const pending = load(logoUrl);
  await started;
  await tab.startMemberCache('bob');
  finish!(new Response('Private logo', { headers: { 'Cache-Control': 'private,no-store' } }));
  expect(await pending).toBe('The app member session changed');
});

it('should not recreate a cache deleted while an old request opens it', async () => {
  await tab.startMemberCache('alice');
  let finishLookup: () => void;
  let startedLookup: () => void;
  const started = new Promise<void>((resolve) => {
    startedLookup = resolve;
  });
  const has = caches.has.bind(caches);
  vi.spyOn(caches, 'has').mockImplementationOnce(async (name) => {
    const exists = await has(name);
    startedLookup();
    await new Promise<void>((resolve) => {
      finishLookup = resolve;
    });
    return exists;
  });
  respondWith('Private to Alice');
  const oldRequest = load(notesUrl, 'alice');
  await started;

  const logout = signOut('alice');
  finishLookup!();
  await Promise.all([oldRequest, logout]);

  expect(await caches.has('appsemble-member-alice')).toBe(false);
});

it('should serve private assets only to the client holding that cache', async () => {
  await tab.startMemberCache('alice');
  respondWith('Private to Alice');
  await load(photoUrl);
  goOffline();
  expect(await load(photoUrl, undefined, 'unregistered')).toBe('Network unavailable');

  const guest = await openTab();
  await guest.holdCache(guestCacheName);
  expect(await load(photoUrl)).toBe('Private to Alice');
  expect(await load(photoUrl, undefined, guest.clientId)).toBe('Network unavailable');
});

it('should not store the responses of a tab that still uses an ended session', async () => {
  await tab.startMemberCache('alice');
  await signOut('alice');
  respondWith('Private to Alice');
  await load(notesUrl, 'alice');
  goOffline();

  expect(await load(notesUrl, 'alice')).toBe('Network unavailable');
});

it('should reject a fresh response to a resource request with the previous member token', async () => {
  await tab.startMemberCache('alice');
  await tab.startMemberCache('bob');
  respondWith('Private to Alice');

  expect(await load(notesUrl, 'alice')).toBe('The app member session changed');
});

it('should not let a stale tab end the session of the next app member', async () => {
  await tab.startMemberCache('bob');
  respondWith('Private to Bob');
  await load(notesUrl, 'bob');
  await load(photoUrl);
  await tab.deleteMemberCache('alice');
  goOffline();

  expect([await load(notesUrl, 'bob'), await load(photoUrl)]).toStrictEqual([
    'Private to Bob',
    'Private to Bob',
  ]);
});

it('should delete the responses of every app member when a session of unknown origin is refused', async () => {
  await tab.startMemberCache('alice');
  respondWith('Private to Alice');
  await load(notesUrl, 'alice');
  await tab.deleteMemberCache();
  await tab.startMemberCache('alice');
  goOffline();

  expect(await load(notesUrl, 'alice')).toBe('Network unavailable');
});

it('should not serve an app member their own responses from before a change', async () => {
  await tab.startMemberCache('alice');
  respondWith('Old note');
  await load(notesUrl, 'alice');
  respondWith('Saved');
  await trigger(
    // @ts-expect-error The mock accepts fetch event options as well as a Request.
    'fetch',
    {
      request: new Request(`${notesUrl}/1`, {
        method: 'PATCH',
        headers: { Authorization: createAuthorization('alice') },
      }),
      clientId: tab.clientId,
    },
  );
  goOffline();

  expect(await load(notesUrl, 'alice')).toBe('Network unavailable');
});

it('should cache assets for the requesting member while a guest remains in another tab', async () => {
  const guestTab = await openTab();
  await guestTab.holdCache(guestCacheName);
  await tab.startMemberCache('alice');
  respondWith('Private to Alice');
  await load(photoUrl);
  goOffline();

  expect(await load(photoUrl)).toBe('Private to Alice');
  expect(await load(photoUrl, undefined, guestTab.clientId)).toBe('Network unavailable');
});

it('should serve all tabs of an app member the same assets offline', async () => {
  const otherTab = await openTab();
  await tab.startMemberCache('alice');
  await otherTab.startMemberCache('alice');
  respondWith('Private to Alice');
  await load(photoUrl);
  goOffline();

  expect(await load(photoUrl, undefined, otherTab.clientId)).toBe('Private to Alice');
});

it('should serve the headers of a cached resource offline', async () => {
  respondWith('Public notes');
  await load(notesUrl);
  goOffline();

  const response = await trigger('fetch', new Request(notesUrl, { method: 'HEAD' }));

  expect(response).toMatchObject({ status: 200, body: null });
});

it('should serve a guest resource offline after reloading before either client registers', async () => {
  respondWith('Public notes');
  await load(notesUrl, undefined, 'first-visit');
  goOffline();

  expect(await load(notesUrl, undefined, 'reloaded')).toBe('Public notes');
});

it('should keep the files of the app available offline after signing out', async () => {
  await tab.startMemberCache('alice');
  respondWith('Logo');
  // The page requests the logo before the service worker stores the files of the app.
  await load(logoUrl);
  await precache([logoUrl]);
  await finishCacheWrites();
  await signOut('alice');
  goOffline();

  expect(await load(logoUrl)).toBe('Logo');
});

it.each([
  [photoUrl, false],
  [notesUrl, true],
] as const)(
  'should not serve %s from the shared HTTP cache after its app member signed out',
  async (url, resource) => {
    const httpCache = new Map<string, Response>();
    // The mock environment doesn't implement the cache mode of a request.
    vi.stubGlobal(
      'Request',
      class extends Request {
        cache: RequestCache;

        constructor(input: Request | string, init: RequestInit = {}) {
          super(input, init);
          this.cache = init.cache ?? (input instanceof Request ? input.cache : 'default');
        }
      },
    );
    vi.stubGlobal('fetch', async (request: Request) => {
      const stored = httpCache.get(request.url);
      if (stored && request.cache !== 'no-store') {
        return stored.clone();
      }
      const response = await respond();
      if (request.cache !== 'no-store') {
        httpCache.set(request.url, response.clone());
      }
      return response;
    });
    await tab.startMemberCache('alice');
    respondWith('Private to Alice');
    await load(url, resource ? 'alice' : undefined);
    await tab.startMemberCache('bob');
    goOffline();

    expect(await load(url, resource ? 'bob' : undefined)).toBe('Network unavailable');
    httpCache.set(url, new Response('Private metadata'));
    const request = new Request(url, { method: 'HEAD' });
    await expect(
      trigger('fetch', request).then((response) => response ?? fetch(request)),
    ).rejects.toThrow('Network unavailable');
  },
);
