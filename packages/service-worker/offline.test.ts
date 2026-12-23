import { locks } from 'node:worker_threads';

import { noop } from '@appsemble/utils';
import makeServiceWorkerEnv from 'service-worker-mock';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { onFetch } from './onFetch.js';

let online: boolean;
let networkResponse: Response;

async function browserFetch(request: Request): Promise<Response> {
  const response = await trigger('fetch', request);
  return response ?? fetch(request);
}

beforeEach(() => {
  const env = makeServiceWorkerEnv();
  for (const [name, value] of Object.entries(env)) {
    vi.stubGlobal(name, value);
  }
  vi.stubGlobal('navigator', { locks });
  // @ts-expect-error The mock environment uses the service worker fetch event.
  env.addEventListener('fetch', onFetch);
  online = true;
  vi.stubGlobal('fetch', () => {
    if (!online) {
      return Promise.reject(new TypeError('Network unavailable'));
    }
    return Promise.resolve(networkResponse.clone());
  });
});

afterEach(() => vi.unstubAllGlobals());

it.each<[string, number]>([
  ['messages/en', 401],
  ['messages/en', 403],
  ['variables', 401],
  ['variables', 403],
  ['resources/note', 401],
  ['resources/note', 403],
  ['assets/logo', 401],
  ['assets/logo', 403],
])('honors a %s access refusal with status %s after caching its content', async (path, status) => {
  const request = new Request(`https://studio.example/api/apps/2/${path}`);
  networkResponse = new Response('Protected content');
  await browserFetch(request);
  networkResponse = new Response('Access refused', { status });

  const response = await browserFetch(request);

  expect([response.status, await response.text()]).toStrictEqual([status, 'Access refused']);
});

it.each([
  ['messages/en', { messages: { title: 'Routine' } }],
  ['variables', [{ name: 'deviceName', value: 'Nursery lamp' }]],
])('serves app %s offline when the API uses another origin', async (path, data) => {
  const request = new Request(`https://studio.example/api/apps/2/${path}`);
  networkResponse = new Response(JSON.stringify(data));
  expect(await (await browserFetch(request)).json()).toStrictEqual(data);

  online = false;
  expect(await (await browserFetch(request)).json()).toStrictEqual(data);
});

it.each([
  ['messages/en', { messages: { title: 'Routine' } }, { messages: { title: 'Updated routine' } }],
  [
    'variables',
    [{ name: 'deviceName', value: 'Nursery lamp' }],
    [{ name: 'deviceName', value: 'Bedroom lamp' }],
  ],
])(
  'serves cached app %s when the browser adds Origin, preserving other Vary headers',
  async (path, data, updatedData) => {
    const url = `https://studio.example/api/apps/2/${path}`;
    const cache = await caches.open('appsemble');
    await cache.put(
      new Request(url, { headers: { 'Accept-Language': 'en' } }),
      new Response(JSON.stringify(data), { headers: { Vary: 'Origin, Accept-Language' } }),
    );
    // Model Vary at the cache IO boundary; service-worker-mock matches URLs only.
    const match = cache.match.bind(cache);
    vi.spyOn(cache, 'match').mockImplementation(async (input, options = {}) => {
      const response = await match(input, options);
      if (!response || options.ignoreVary) {
        return response;
      }
      const request = new Request(input);
      const [cachedRequest] = await cache.keys(request, options);
      const vary = response.headers.get('Vary')?.split(',') ?? [];
      return !cachedRequest ||
        vary.some(
          (header) =>
            cachedRequest.headers.get(header.trim()) !== request.headers.get(header.trim()),
        )
        ? undefined
        : response;
    });
    vi.spyOn(caches, 'match').mockImplementation((input, options) => cache.match(input, options));
    online = false;

    const request = new Request(url, {
      mode: 'cors',
      credentials: 'include',
      headers: { Origin: 'https://www.test.com', 'Accept-Language': 'en' },
    });
    expect(await (await browserFetch(request)).json()).toStrictEqual(data);
    online = true;
    networkResponse = new Response(JSON.stringify(updatedData), {
      headers: { Vary: 'Origin, Accept-Language' },
    });
    expect(await (await browserFetch(request)).json()).toStrictEqual(updatedData);
    online = false;
    expect(await (await browserFetch(request)).json()).toStrictEqual(updatedData);
    await expect(
      browserFetch(
        new Request(request, {
          headers: { Origin: 'https://www.test.com', 'Accept-Language': 'nl' },
        }),
      ),
    ).rejects.toThrow('Network unavailable');
  },
);

it('serves a public cross-origin app image offline after loading its replacement', async () => {
  const request = new Request('https://studio.example/api/apps/2/assets/lamp', { mode: 'no-cors' });
  Object.defineProperty(request, 'destination', { value: 'image' });
  await (await caches.open('appsemble')).put(request, new Response('Declared lamp'));
  networkResponse = new Response('Replacement lamp');
  expect(await (await browserFetch(request)).text()).toBe('Replacement lamp');

  online = false;
  expect(await (await browserFetch(request)).text()).toBe('Replacement lamp');
});

it('loads the replacement of a named app asset', async () => {
  const request = new Request('https://studio.example/api/apps/2/assets/lamp');
  networkResponse = new Response('Original lamp');
  await browserFetch(request);
  networkResponse = new Response('Replacement lamp');

  expect(await (await browserFetch(request)).text()).toBe('Replacement lamp');
});

it('loads the theme stylesheet that replaces one not marked immutable', async () => {
  const request = new Request('/bulma/current-sources/bulma.min.css');
  networkResponse = new Response('Theme of other sources');
  await browserFetch(request);
  networkResponse = new Response('Theme of current sources');

  expect(await (await browserFetch(request)).text()).toBe('Theme of current sources');
});

it('keeps serving a theme stylesheet marked immutable', async () => {
  const request = new Request('/bulma/current-sources/bulma.min.css');
  networkResponse = new Response('Stored theme', {
    headers: { 'Cache-Control': 'max-age=31536000,immutable' },
  });
  await browserFetch(request);
  networkResponse = new Response('Other theme');

  expect(await (await browserFetch(request)).text()).toBe('Stored theme');
});

it('serves a successful response that the cache cannot store', async () => {
  const request = new Request('https://studio.example/api/apps/2/messages/en');
  const cache = await caches.open('appsemble');
  vi.spyOn(cache, 'put').mockRejectedValue(
    new DOMException('Quota exceeded', 'QuotaExceededError'),
  );
  networkResponse = new Response(JSON.stringify({ messages: { title: 'Routine' } }));
  expect(await (await browserFetch(request)).json()).toStrictEqual({
    messages: { title: 'Routine' },
  });
});

it('responds while the response is still being stored', async () => {
  const request = new Request('https://studio.example/api/apps/2/messages/en');
  const cache = await caches.open('appsemble');
  vi.spyOn(cache, 'put').mockReturnValue(new Promise(noop));
  networkResponse = new Response(JSON.stringify({ messages: { title: 'Routine' } }));
  expect(await (await browserFetch(request)).json()).toStrictEqual({
    messages: { title: 'Routine' },
  });
});

it('does not retain an unsuccessful image response for offline use', async () => {
  const request = new Request('https://studio.example/api/apps/2/assets/missing');
  Object.defineProperty(request, 'destination', { value: 'image' });
  networkResponse = new Response('Missing image', { status: 404 });
  expect((await browserFetch(request)).status).toBe(404);

  online = false;
  await expect(browserFetch(request)).rejects.toThrow('Network unavailable');
});
