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

type Tab = typeof import('./memberCache.js');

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
  const newTab = await import('./memberCache.js');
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
 * @returns The response text, or the message of the network error.
 */
async function load(url: string, memberId?: string): Promise<string> {
  const headers = memberId ? { Authorization: createAuthorization(memberId) } : undefined;
  try {
    const request = new Request(url, { headers });
    const response = (await trigger('fetch', request)) ?? (await fetch(request));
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
    await signOut('alice');
    fail();

    expect(await load(notesUrl, 'alice')).toBe(failure);
  });

  it('should not serve them to a guest in another tab', async () => {
    const guestTab = await openTab();
    await guestTab.holdCache(guestCacheName);
    fail();

    expect([await load(notesUrl), await load(photoUrl)]).toStrictEqual([failure, failure]);
  });

  it('should not serve them to a guest while the session is unavailable', async () => {
    await tab.holdCache(guestCacheName);
    fail();

    expect([await load(notesUrl), await load(photoUrl)]).toStrictEqual([failure, failure]);
  });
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

it('should keep the responses of an app member whose session was temporarily unavailable', async () => {
  await tab.startMemberCache('alice');
  respondWith('Private to Alice');
  await load(notesUrl, 'alice');
  await tab.holdCache(guestCacheName);
  await tab.startMemberCache('alice');
  goOffline();

  expect(await load(notesUrl, 'alice')).toBe('Private to Alice');
});

it('should not store a response that arrives after its app member signed out', async () => {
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
  const pending = load(photoUrl);
  await requested;
  await tab.startMemberCache('bob');
  resolve!(new Response('Private to Alice'));
  await pending;
  goOffline();

  expect(await load(photoUrl)).toBe('Network unavailable');
  // Not even for Alice, whose responses are gone from this device.
  await tab.startMemberCache('alice');
  expect(await load(photoUrl)).toBe('Network unavailable');
});

it('should not store the responses of a tab that still uses an ended session', async () => {
  await tab.startMemberCache('alice');
  await signOut('alice');
  respondWith('Private to Alice');
  await load(notesUrl, 'alice');
  goOffline();

  expect(await load(notesUrl, 'alice')).toBe('Network unavailable');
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
    'fetch',
    new Request(`${notesUrl}/1`, {
      method: 'PATCH',
      headers: { Authorization: createAuthorization('alice') },
    }),
  );
  goOffline();

  expect(await load(notesUrl, 'alice')).toBe('Network unavailable');
});

it('should not store assets while the tabs show the app to different people', async () => {
  const guestTab = await openTab();
  await guestTab.holdCache(guestCacheName);
  await tab.startMemberCache('alice');
  respondWith('Private to Alice');
  await load(photoUrl);
  await signOut('alice');
  goOffline();

  expect(await load(photoUrl)).toBe('Network unavailable');
});

it('should serve all tabs of an app member the same assets offline', async () => {
  const otherTab = await openTab();
  await tab.startMemberCache('alice');
  await otherTab.startMemberCache('alice');
  respondWith('Private to Alice');
  await load(photoUrl);
  goOffline();

  expect(await load(photoUrl)).toBe('Private to Alice');
});

it('should serve the headers of a cached resource offline', async () => {
  respondWith('Public notes');
  await load(notesUrl);
  goOffline();

  const response = await trigger('fetch', new Request(notesUrl, { method: 'HEAD' }));

  expect(response).toMatchObject({ status: 200, body: null });
});

it('should serve guests the resources they loaded before offline', async () => {
  respondWith('Public notes');
  await load(notesUrl);
  goOffline();

  expect(await load(notesUrl)).toBe('Public notes');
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

it('should not serve an asset from the HTTP cache of the browser after its app member signed out', async () => {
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
  await load(photoUrl);
  await tab.startMemberCache('bob');
  goOffline();

  expect(await load(photoUrl)).toBe('Network unavailable');
});
