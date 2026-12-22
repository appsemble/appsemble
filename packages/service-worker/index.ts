import { onFetch } from './onFetch.js';
import { precache } from './precache.js';
import { deleteSharedPrivateResponses, finishCacheWrites, requestFirst } from './utils.js';

declare const self: ServiceWorkerGlobalScope;
declare const appAssets: { url: string }[];

interface NotificationPayload extends NotificationOptions {
  link?: string;
  title: string;
}

function getNotificationUrl(link = ''): string {
  const targetUrl = new URL(self.registration.scope + link);
  targetUrl.searchParams.set('utm_source', 'notification');
  return targetUrl.toString();
}

self.addEventListener('fetch', onFetch);
self.addEventListener('push', (event: PushEvent) => {
  if (!event.data) {
    return;
  }

  const notification = event.data.json() as NotificationPayload;
  const { title, ...options } = notification;

  event.waitUntil(
    Promise.all([
      self.registration.showNotification(title, { ...options, data: options }),
      self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
        for (const client of clientList) {
          // eslint-disable-next-line unicorn/require-post-message-target-origin
          client.postMessage({ type: 'appsemble.notification', notification });
        }
      }),
    ]),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  const url = getNotificationUrl(event.notification.data?.link);

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          client.navigate(url);
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(url);
      }
    }),
  );
});

self.addEventListener('install', (event) =>
  event.waitUntil(
    caches.open('appsemble').then((cache) => cache.addAll(appAssets.map((entry) => entry.url))),
  ),
);

self.addEventListener('activate', (event) => {
  event.waitUntil(deleteSharedPrivateResponses().then(() => self.clients.claim()));
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'appsemble.cache-client' && event.source && 'id' in event.source) {
    // eslint-disable-next-line unicorn/require-post-message-target-origin
    event.ports[0]?.postMessage(event.source.id);
  }
  if (event.data?.type === 'appsemble.precache') {
    event.waitUntil(
      Promise.all([
        requestFirst(new Request(event.data.documentUrl)),
        precache(event.data.urls),
      ]).then(finishCacheWrites),
    );
  }
  if (event.data?.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});
