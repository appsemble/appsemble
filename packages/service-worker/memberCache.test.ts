import makeServiceWorkerEnv from 'service-worker-mock';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { endMemberSession, startMemberSession } from './memberCache.js';
import { onFetch } from './onFetch.js';
import { precache } from './precache.js';
import { finishCacheWrites } from './utils.js';

const notesUrl = 'https://studio.example/api/apps/2/resources/note';
const photoUrl = 'https://studio.example/api/apps/2/assets/photo';
const logoUrl = 'https://studio.example/api/apps/2/assets/logo';

let respond: () => Promise<Response> | Response;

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

beforeEach(() => {
  const env = makeServiceWorkerEnv();
  for (const [name, value] of Object.entries(env)) {
    vi.stubGlobal(name, value);
  }
  // A cache returns a new response for every match.
  const match: (...args: Parameters<CacheStorage['match']>) => Promise<Response | undefined> =
    caches.match.bind(caches);
  vi.spyOn(caches, 'match').mockImplementation(async (...args) => (await match(...args))?.clone());
  // @ts-expect-error The mock environment uses the service worker fetch event.
  env.addEventListener('fetch', onFetch);
  vi.stubGlobal('fetch', () => Promise.resolve().then(respond));
});

afterEach(() => vi.unstubAllGlobals());

describe.each([
  ['offline', goOffline, 'Network unavailable'],
  ['on a server error', () => respondWith('Server error', 500), 'Server error'],
  ['on a missing resource', () => respondWith('Not found', 404), 'Not found'],
])('%s', (name, fail, failure) => {
  beforeEach(async () => {
    await startMemberSession('alice');
    respondWith('Private to Alice');
    await load(notesUrl, 'alice');
    await load(photoUrl);
  });

  it('should not serve the responses of an app member who signed out to a guest', async () => {
    await endMemberSession('alice');
    fail();

    expect([await load(notesUrl), await load(photoUrl)]).toStrictEqual([failure, failure]);
  });

  it('should not serve the responses of the previous app member to the next one', async () => {
    await startMemberSession('bob');
    fail();

    expect([await load(notesUrl, 'bob'), await load(photoUrl)]).toStrictEqual([failure, failure]);
  });

  it('should not serve them to a second tab that still uses the ended session', async () => {
    await endMemberSession('alice');
    fail();

    expect(await load(notesUrl, 'alice')).toBe(failure);
  });

  it('should not serve them to a guest while the session is unavailable', async () => {
    await endMemberSession('alice', true);
    fail();

    expect([await load(notesUrl), await load(photoUrl)]).toStrictEqual([failure, failure]);
  });
});

it('should serve an app member their own responses offline', async () => {
  await startMemberSession('alice');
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
  await startMemberSession('alice');
  respondWith('Private to Alice');
  await load(notesUrl, 'alice');
  await endMemberSession('alice', true);
  await startMemberSession('alice');
  goOffline();

  expect(await load(notesUrl, 'alice')).toBe('Private to Alice');
});

it('should not store a response that arrives after its app member signed out', async () => {
  await startMemberSession('alice');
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
  await startMemberSession('bob');
  resolve!(new Response('Private to Alice'));
  await pending;
  goOffline();

  expect(await load(photoUrl)).toBe('Network unavailable');
  // Not even for Alice, whose responses are gone from this device.
  await startMemberSession('alice');
  expect(await load(photoUrl)).toBe('Network unavailable');
});

it('should not store the responses of a tab that still uses an ended session', async () => {
  await startMemberSession('alice');
  await endMemberSession('alice');
  respondWith('Private to Alice');
  await load(notesUrl, 'alice');
  goOffline();

  expect(await load(notesUrl, 'alice')).toBe('Network unavailable');
});

it('should not let a stale tab end the session of the next app member', async () => {
  await startMemberSession('bob');
  respondWith('Private to Bob');
  await load(notesUrl, 'bob');
  await load(photoUrl);
  await endMemberSession('alice');
  goOffline();

  expect([await load(notesUrl, 'bob'), await load(photoUrl)]).toStrictEqual([
    'Private to Bob',
    'Private to Bob',
  ]);
});

it('should delete the responses of every app member when a session of unknown origin is refused', async () => {
  await startMemberSession('alice');
  respondWith('Private to Alice');
  await load(notesUrl, 'alice');
  await endMemberSession();
  await startMemberSession('alice');
  goOffline();

  expect(await load(notesUrl, 'alice')).toBe('Network unavailable');
});

it('should not serve an app member their own responses from before a change', async () => {
  await startMemberSession('alice');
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

it('should serve guests the resources they loaded before offline', async () => {
  respondWith('Public notes');
  await load(notesUrl);
  goOffline();

  expect(await load(notesUrl)).toBe('Public notes');
});

it('should keep the files of the app available offline after signing out', async () => {
  await startMemberSession('alice');
  respondWith('Logo');
  // The page requests the logo before the service worker stores the files of the app.
  await load(logoUrl);
  await precache([logoUrl]);
  await finishCacheWrites();
  await endMemberSession('alice');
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
  await startMemberSession('alice');
  respondWith('Private to Alice');
  await load(photoUrl);
  await startMemberSession('bob');
  goOffline();

  expect(await load(photoUrl)).toBe('Network unavailable');
});
