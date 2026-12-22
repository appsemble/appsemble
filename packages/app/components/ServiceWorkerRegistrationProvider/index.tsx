import { isMemberSessionCache } from '@appsemble/service-worker/memberCache.js';
import { type ResourceSubscribableAction } from '@appsemble/types';
import { urlB64ToUint8Array } from '@appsemble/web-utils';
import { addBreadcrumb, captureException, captureMessage } from '@sentry/browser';
import axios from 'axios';
import { type ComponentChildren, createContext, type VNode } from 'preact';
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { useParams } from 'wouter-preact';

import { messages } from './messages.js';
import { FormattedMessage } from '../IntlProvider/index.js';
import { ModalCard } from '../ModalCard/index.js';
import { type Permission, type ServiceWorkerRegistrationContextType } from '../../types.js';
import { getAppAssets } from '../../utils/appAssets.js';
import {
  apiUrl,
  appId,
  appUpdated,
  assetIds,
  bulmaVersion,
  e2e,
  languages,
  staticAssets,
  vapidPublicKey,
} from '../../utils/settings.js';
import { useAppDefinition } from '../AppDefinitionProvider/index.js';

interface ServiceWorkerRegistrationProviderProps {
  readonly children: ComponentChildren;
  readonly serviceWorkerRegistrationPromise: Promise<ServiceWorkerRegistration | null>;
}

// @ts-expect-error 2345 argument of type is not assignable to parameter of type (strictNullChecks)
const Context = createContext<ServiceWorkerRegistrationContextType>(null);

export function useServiceWorkerRegistration(): ServiceWorkerRegistrationContextType {
  return useContext(Context);
}

const apiVersionUrl = `${apiUrl}/api`;
// CSpell:ignore cooldown
const VERSION_CHECK_COOLDOWN_MS = 60_000;
const serviceWorkerScriptLoadErrorPattern = /service-worker\.js.*load failed/i;

interface ServiceWorkerNotificationMessage {
  notification?: {
    link?: string;
  };
  type?: string;
}

function isNotificationTargetingCurrentPage(link: string): boolean {
  const notificationUrl = new URL(link, window.location.origin);

  if (notificationUrl.origin !== window.location.origin) {
    return false;
  }

  const linkSegments = notificationUrl.pathname.split('/').filter(Boolean);
  if (!linkSegments.length) {
    return false;
  }

  const currentSegments = window.location.pathname.split('/').filter(Boolean);
  const matches = (segments: string[]): boolean =>
    linkSegments.every((segment, index) => segments[index] === segment);

  return matches(currentSegments) || matches(currentSegments.slice(1));
}

export const pageReloader = {
  reload(): void {
    window.location.reload();
  },
};

function isServiceWorkerScriptLoadError(
  error: unknown,
): error is { message: string; name: string } {
  return (
    typeof error === 'object' &&
    error != null &&
    'message' in error &&
    'name' in error &&
    error.name === 'SecurityError' &&
    typeof error.message === 'string' &&
    serviceWorkerScriptLoadErrorPattern.test(error.message)
  );
}

export function ServiceWorkerRegistrationProvider({
  children,
  serviceWorkerRegistrationPromise,
}: ServiceWorkerRegistrationProviderProps): VNode {
  const { definition, blockManifests } = useAppDefinition();
  const { lang } = useParams<{ lang: string }>();
  const [permission, setPermission] = useState<Permission>(window.Notification?.permission);
  const [subscription, setSubscription] = useState<PushSubscription | null>();
  const [serviceWorkerError, setServiceWorkerError] = useState<Error | null>(null);
  const hasReloadedForControllerChange = useRef(false);
  const lastVersionCheckAtRef = useRef(0);
  const versionCheckPromiseRef = useRef<Promise<string | null> | null>(null);
  const handleServiceWorkerError = useCallback((error: unknown) => {
    if (isServiceWorkerScriptLoadError(error)) {
      addBreadcrumb({
        category: 'appsemble.service-worker',
        data: {
          error: error.message,
        },
        level: 'warning',
      });
      return;
    }

    setServiceWorkerError(error as Error);
  }, []);

  useEffect(() => {
    // A URL without a language of the app, such as its root, is redirected to one, which then
    // caches its own messages and page.
    if (!languages.includes(lang)) {
      return;
    }
    serviceWorkerRegistrationPromise
      .then(async (registration) => {
        if (!registration) {
          return;
        }
        const { active } = await navigator.serviceWorker.ready;
        const urls = [
          ...getAppAssets(definition, blockManifests, appUpdated, bulmaVersion),
          ...[
            ...document.querySelectorAll<HTMLLinkElement>(
              'link[rel="stylesheet"], link[rel="icon"], link[rel="apple-touch-icon"], link[rel="manifest"]',
            ),
          ].map(({ href }) => href),
          // The app shell requests its icons and logo by id.
          ...[...(staticAssets ?? []), ...Object.values(assetIds)].map(
            (asset) => `${apiUrl}/api/apps/${appId}/assets/${encodeURIComponent(asset)}`,
          ),
          `${apiUrl}/api/apps/${appId}/variables`,
          `${apiUrl}/api/apps/${appId}/messages/${lang}`,
        ];

        const message = {
          type: 'appsemble.precache',
          documentUrl: new URL(`/${lang}`, window.location.origin).href,
          urls: urls.map((url) => new URL(url, window.location.origin).href),
        };
        // eslint-disable-next-line unicorn/require-post-message-target-origin
        active!.postMessage(message);
      })
      .catch(handleServiceWorkerError);
  }, [
    blockManifests,
    definition,
    handleServiceWorkerError,
    lang,
    serviceWorkerRegistrationPromise,
  ]);

  useEffect(() => {
    // Only reload when an updated worker takes over a page a previous worker
    // already controlled. On the first visit the page starts uncontrolled and
    // the initial clients.claim() fires controllerchange with nothing new to
    // load, so reloading there is pointless and discards input typed while the
    // worker was activating.
    const startedUncontrolled = !navigator.serviceWorker?.controller;
    let sawInitialClaim = false;

    const onControllerChange = (): void => {
      if (startedUncontrolled && !sawInitialClaim) {
        sawInitialClaim = true;
        return;
      }
      if (hasReloadedForControllerChange.current) {
        return;
      }
      hasReloadedForControllerChange.current = true;
      pageReloader.reload();
    };

    navigator.serviceWorker?.addEventListener('controllerchange', onControllerChange);
    return () =>
      navigator.serviceWorker?.removeEventListener('controllerchange', onControllerChange);
  }, []);

  useEffect(() => {
    const onMessage = (event: MessageEvent<ServiceWorkerNotificationMessage>): void => {
      if (event.data?.type !== 'appsemble.notification') {
        return;
      }

      const link = event.data.notification?.link;
      if (!link || !isNotificationTargetingCurrentPage(link)) {
        return;
      }

      pageReloader.reload();
    };

    navigator.serviceWorker?.addEventListener('message', onMessage);
    return () => navigator.serviceWorker?.removeEventListener('message', onMessage);
  }, []);

  useEffect(() => {
    serviceWorkerRegistrationPromise
      .then((reg) => reg?.pushManager?.getSubscription())
      .then(setSubscription)
      .catch(handleServiceWorkerError);
  }, [handleServiceWorkerError, serviceWorkerRegistrationPromise]);

  const checkForUpdates = useCallback(async () => {
    try {
      const registration = await serviceWorkerRegistrationPromise;
      if (
        !registration ||
        !(registration.installing || registration.waiting || registration.active)
      ) {
        return;
      }

      await registration.update();
    } catch (error) {
      handleServiceWorkerError(error);
    }
  }, [handleServiceWorkerError, serviceWorkerRegistrationPromise]);

  const update = useCallback(async () => {
    try {
      const registration = await serviceWorkerRegistrationPromise;
      if (
        !registration ||
        !(registration.installing || registration.waiting || registration.active)
      ) {
        return;
      }

      if (registration.waiting) {
        // eslint-disable-next-line unicorn/require-post-message-target-origin
        registration.waiting.postMessage({ type: 'SKIP_WAITING' });
        return;
      }

      await registration.update();
    } catch (error) {
      handleServiceWorkerError(error);
    }
  }, [handleServiceWorkerError, serviceWorkerRegistrationPromise]);

  const clearServiceWorkerCaches = useCallback(async () => {
    if (!('caches' in window)) {
      return;
    }

    const cacheKeys = await caches.keys();
    await Promise.all(
      cacheKeys.filter((key) => !isMemberSessionCache(key)).map((key) => caches.delete(key)),
    );
  }, []);

  const checkLatestAppsembleVersion = useCallback(
    ({
      force = false,
      persist = false,
    }: { readonly force?: boolean; readonly persist?: boolean } = {}) => {
      const now = Date.now();

      if (!force) {
        if (versionCheckPromiseRef.current) {
          return versionCheckPromiseRef.current;
        }

        if (now - lastVersionCheckAtRef.current < VERSION_CHECK_COOLDOWN_MS) {
          return null;
        }
      }

      lastVersionCheckAtRef.current = now;
      const request = axios
        .head(apiVersionUrl)
        .then((res) => {
          const version = res.headers['x-appsemble-version'] as string | undefined;

          if (persist && version) {
            localStorage.setItem('appsembleVersion', version);
          }

          return version ?? null;
        })
        .catch((error: unknown) => {
          addBreadcrumb({
            category: 'appsemble.version-check',
            data: {
              error: error instanceof Error ? error.message : String(error),
            },
            level: 'warning',
          });

          return null;
        })
        .finally(() => {
          versionCheckPromiseRef.current = null;
        });

      versionCheckPromiseRef.current = request;

      return request;
    },
    [],
  );

  useEffect(() => {
    checkLatestAppsembleVersion({ force: true, persist: true });
  }, [checkLatestAppsembleVersion]);

  useEffect(() => {
    const interceptor = axios.interceptors.request.use(async (config) => {
      try {
        const url = new URL(axios.getUri(config));

        if (url.origin === apiUrl && url.href !== apiVersionUrl) {
          const appsembleVersion = localStorage.getItem('appsembleVersion');
          const newAppsembleVersion = await checkLatestAppsembleVersion();

          if (newAppsembleVersion) {
            localStorage.setItem('appsembleVersion', newAppsembleVersion);
          }

          if (appsembleVersion && newAppsembleVersion && appsembleVersion !== newAppsembleVersion) {
            await clearServiceWorkerCaches();
            await update();
          }
        }
      } catch (error) {
        // eslint-disable-next-line no-console
        console.error('Version check failed', error);
      }
      return config;
    });
    return () => axios.interceptors.request.eject(interceptor);
  }, [checkLatestAppsembleVersion, clearServiceWorkerCaches, update]);

  useEffect(() => {
    serviceWorkerRegistrationPromise
      .then((registration) => {
        if (!registration) {
          return;
        }

        // Listen for new SW installation
        // eslint-disable-next-line no-param-reassign
        registration.onupdatefound = () => {
          const newWorker = registration.installing;
          if (newWorker) {
            newWorker.onstatechange = () => {
              if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
                // eslint-disable-next-line unicorn/require-post-message-target-origin
                newWorker.postMessage({ type: 'SKIP_WAITING' });
              }
            };
          }
        };

        return checkForUpdates();
      })
      .catch(handleServiceWorkerError);
  }, [checkForUpdates, handleServiceWorkerError, serviceWorkerRegistrationPromise]);

  // Poll for updates every hour
  useEffect(() => {
    const interval = setInterval(checkForUpdates, 60 * 60_000);
    return () => clearInterval(interval);
  }, [checkForUpdates]);

  const requestPermission = useCallback(async () => {
    if (window.Notification?.permission === 'default') {
      setPermission('pending');
    }

    const newPermission = await window.Notification?.requestPermission();
    setPermission(newPermission);

    return newPermission;
  }, []);

  const subscribe = useCallback(
    async (
      resourceActionsToSubscribeTo: {
        resourceType: string;
        action: ResourceSubscribableAction;
      }[] = [],
    ) => {
      const registration = await serviceWorkerRegistrationPromise;
      if (!registration) {
        return null;
      }

      if (window.Notification?.permission !== 'granted') {
        const newPermission = await requestPermission();
        if (newPermission !== 'granted') {
          return null;
        }
      }

      let sub = await registration.pushManager.getSubscription();

      if (!sub) {
        const options: PushSubscriptionOptionsInit = {
          applicationServerKey: urlB64ToUint8Array(vapidPublicKey) as BufferSource,
          userVisibleOnly: true,
        };

        sub = await registration.pushManager.subscribe(options);
        const { endpoint, keys } = sub.toJSON();
        await axios.post(`${apiUrl}/api/apps/${appId}/subscriptions`, { endpoint, keys });

        for (const { action, resourceType } of resourceActionsToSubscribeTo) {
          await axios.patch(`${apiUrl}/api/apps/${appId}/subscriptions`, {
            endpoint,
            resource: resourceType,
            action,
            value: true,
          });
        }
      }

      setSubscription(sub);

      return sub;
    },
    [requestPermission, serviceWorkerRegistrationPromise],
  );

  const unsubscribe = useCallback(async () => {
    if (!subscription) {
      return false;
    }
    const result = await subscription.unsubscribe();
    setSubscription(null);
    return result;
  }, [subscription]);

  const value = useMemo(
    () => ({
      subscribe,
      subscription,
      requestPermission,
      permission,
      unsubscribe,
      update,
    }),
    [permission, requestPermission, subscribe, subscription, unsubscribe, update],
  );

  useEffect(() => {
    if (serviceWorkerError) {
      captureMessage('Unexpected service worker error.');
      captureException(serviceWorkerError);
    }
  }, [serviceWorkerError]);

  const clearServiceWorkerError = useCallback(
    () => setServiceWorkerError(null),
    [setServiceWorkerError],
  );

  return (
    // @ts-expect-error 2322 null is not assignable to type (strictNullChecks)
    <Context.Provider value={value}>
      {serviceWorkerError && !e2e ? (
        <ModalCard
          isActive={Boolean(serviceWorkerError)}
          onClose={clearServiceWorkerError}
          title={<FormattedMessage {...messages.serviceWorkerError} />}
        >
          <FormattedMessage {...messages.error} />
        </ModalCard>
      ) : null}
      {children}
    </Context.Provider>
  );
}
