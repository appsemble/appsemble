import { locks } from 'node:worker_threads';

import makeServiceWorkerEnv from 'service-worker-mock';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { guestCacheName, holdCache, identifyCacheClient } from './memberCache.js';
import {
  appStylesheetFirst,
  assetFirst,
  cacheFirstIfImmutable,
  finishCacheWrites,
} from './utils.js';

const assetUrl = 'http://localhost/api/apps/1/assets/logo';

async function cacheResponse(cacheControl: string, body: string): Promise<void> {
  const cache = await caches.open('appsemble');
  await cache.put(
    new Request(assetUrl),
    new Response(body, { status: 200, headers: { 'Cache-Control': cacheControl } }),
  );
}

describe('appStylesheetFirst', () => {
  beforeEach(() => {
    for (const [name, value] of Object.entries(makeServiceWorkerEnv())) {
      vi.stubGlobal(name, value);
    }
  });

  it('should serve a stored stylesheet before a fresh one', async () => {
    await cacheResponse('max-age=3600', 'stored');
    vi.spyOn(global, 'fetch').mockResolvedValue(new Response('fresh', { status: 200 }));

    const response = await appStylesheetFirst(new Request(assetUrl));

    expect(await response.text()).toBe('stored');
  });

  it('should request a fresh response when the stored one may not be reused', async () => {
    await cacheResponse('private,no-store', 'stored');
    vi.spyOn(global, 'fetch').mockResolvedValue(new Response('fresh', { status: 200 }));

    const response = await appStylesheetFirst(new Request(assetUrl));

    expect(await response.text()).toBe('fresh');
  });

  it('should serve a stored response that may not be reused when the network is unreachable', async () => {
    await cacheResponse('private,no-store', 'stored');
    vi.spyOn(global, 'fetch').mockRejectedValue(new Error('offline'));

    const response = await appStylesheetFirst(new Request(assetUrl));

    expect(await response.text()).toBe('stored');
  });
});

describe('cacheFirstIfImmutable', () => {
  beforeEach(() => {
    for (const [name, value] of Object.entries(makeServiceWorkerEnv())) {
      vi.stubGlobal(name, value);
    }
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('should serve a stored response that is marked immutable without going to the network', async () => {
    await cacheResponse('max-age=31536000,immutable', 'stored');
    const fetchSpy = vi.spyOn(global, 'fetch');

    const response = await cacheFirstIfImmutable(new Request(assetUrl));

    expect(await response.text()).toBe('stored');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('should request a fresh response when the stored one may be replaced', async () => {
    await cacheResponse('max-age=3600', 'stored');
    vi.spyOn(global, 'fetch').mockResolvedValue(new Response('fresh', { status: 200 }));

    const response = await cacheFirstIfImmutable(new Request(assetUrl));

    expect(await response.text()).toBe('fresh');
  });

  it('should fall back to a replaceable stored response when the network is unreachable', async () => {
    await cacheResponse('max-age=3600', 'stored');
    vi.spyOn(global, 'fetch').mockRejectedValue(new Error('offline'));

    const response = await cacheFirstIfImmutable(new Request(assetUrl));

    expect(await response.text()).toBe('stored');
  });

  it('should serve a replaceable stored response when the network does not respond in time', async () => {
    vi.useFakeTimers();
    await cacheResponse('max-age=3600', 'stored');
    vi.spyOn(global, 'fetch').mockReturnValue(
      new Promise((resolve) => {
        setTimeout(() => resolve(new Response('fresh', { status: 200 })), 10_000);
      }),
    );

    const pending = cacheFirstIfImmutable(new Request(assetUrl));
    await vi.advanceTimersByTimeAsync(3000);
    const response = await pending;

    expect(await response.text()).toBe('stored');
  });

  it('should keep waiting on a slow network when nothing is stored', async () => {
    vi.useFakeTimers();
    vi.spyOn(global, 'fetch').mockReturnValue(
      new Promise((resolve) => {
        setTimeout(() => resolve(new Response('fresh', { status: 200 })), 10_000);
      }),
    );

    const pending = cacheFirstIfImmutable(new Request(assetUrl));
    await vi.advanceTimersByTimeAsync(10_000);
    const response = await pending;

    expect(await response.text()).toBe('fresh');
  });

  it('should request a response that is not stored yet', async () => {
    vi.spyOn(global, 'fetch').mockResolvedValue(new Response('fresh', { status: 200 }));

    const response = await cacheFirstIfImmutable(new Request(assetUrl));

    expect(await response.text()).toBe('fresh');
  });

  it('should return 404 for a deleted asset and keep it unavailable offline', async () => {
    await cacheResponse('max-age=3600', 'stored');
    const fetchSpy = vi
      .spyOn(global, 'fetch')
      .mockResolvedValue(new Response('Asset not found', { status: 404 }));

    const response = await cacheFirstIfImmutable(new Request(assetUrl));

    expect(response.status).toBe(404);
    expect(await response.text()).toBe('Asset not found');

    fetchSpy.mockRejectedValue(new Error('offline'));

    await expect(cacheFirstIfImmutable(new Request(assetUrl))).rejects.toThrow('offline');
  });

  it('should serve the stored asset when the server temporarily fails', async () => {
    await cacheResponse('max-age=3600', 'stored');
    vi.spyOn(global, 'fetch').mockResolvedValue(new Response('Unavailable', { status: 503 }));

    const response = await cacheFirstIfImmutable(new Request(assetUrl));

    expect(response.status).toBe(200);
    expect(await response.text()).toBe('stored');
  });

  it('should evict all query variants on 404 while preserving other assets', async () => {
    const deletedUrls = [
      assetUrl,
      `${assetUrl}?width=150&height=150`,
      `${assetUrl}?width=300&height=300`,
    ];
    const otherUrls = [
      `${assetUrl}-other?width=150&height=150`,
      'http://localhost/api/apps/2/assets/logo?width=150&height=150',
      'http://other.localhost/api/apps/1/assets/logo?width=150&height=150',
    ];
    const cache = await caches.open('appsemble');
    for (const url of [...deletedUrls, ...otherUrls]) {
      await cache.put(
        new Request(url),
        new Response('stored', { headers: { 'Cache-Control': 'max-age=3600' } }),
      );
    }
    const fetchSpy = vi
      .spyOn(global, 'fetch')
      .mockResolvedValue(new Response('Asset not found', { status: 404 }));

    const response = await cacheFirstIfImmutable(new Request(deletedUrls[1]));

    expect(response.status).toBe(404);
    fetchSpy.mockRejectedValue(new Error('offline'));
    for (const url of deletedUrls) {
      await expect(cacheFirstIfImmutable(new Request(url))).rejects.toThrow('offline');
    }
    for (const url of otherUrls) {
      const stored = await cacheFirstIfImmutable(new Request(url));
      expect(await stored.text()).toBe('stored');
    }
  });
});

describe('assetFirst', () => {
  beforeEach(() => {
    for (const [name, value] of Object.entries(makeServiceWorkerEnv())) {
      vi.stubGlobal(name, value);
    }
    vi.stubGlobal('navigator', { locks });
  });

  it('should serve an asset stored with an earlier password token', async () => {
    vi.spyOn(global, 'fetch').mockImplementation((request) =>
      Promise.resolve(
        new URL((request as Request).url).searchParams.get('passwordToken') === 'first'
          ? new Response('stored', { headers: { 'Cache-Control': 'max-age=31536000,immutable' } })
          : new Response('Unauthorized', { status: 401 }),
      ),
    );
    const clientId = 'test-client';
    await identifyCacheClient(clientId);
    await holdCache(guestCacheName);
    await assetFirst(new Request(`${assetUrl}?passwordToken=first`), clientId);
    await finishCacheWrites();

    const response = await assetFirst(new Request(`${assetUrl}?passwordToken=second`), clientId);

    expect(await response.text()).toBe('stored');
  });
});
