// CSpell:ignore cooldown
import { act, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { addBreadcrumb, captureException, captureMessage } from '@sentry/browser';
import { type VNode } from 'preact';
import { Link, Route, Switch } from 'wouter-preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import * as ServiceWorkerRegistrationProviderModule from './index.js';
import { AppMessagesProvider } from '../AppMessagesProvider/index.js';
import { IntlProvider } from '../IntlProvider/index.js';

const { ServiceWorkerRegistrationProvider, useServiceWorkerRegistration } =
  ServiceWorkerRegistrationProviderModule;

const { axiosGet, axiosHead, requestUse, requestEject, getUri } = vi.hoisted(() => ({
  axiosGet: vi.fn(),
  axiosHead: vi.fn(),
  requestUse: vi.fn(),
  requestEject: vi.fn(),
  getUri: vi.fn((config: { url: string }) => config.url),
}));

vi.mock('axios', () => ({
  default: {
    get: axiosGet,
    head: axiosHead,
    post: vi.fn(),
    patch: vi.fn(),
    getUri,
    interceptors: {
      request: {
        use: requestUse,
        eject: requestEject,
      },
    },
  },
}));

vi.mock('@sentry/browser', () => ({
  addBreadcrumb: vi.fn(),
  captureException: vi.fn(),
  captureMessage: vi.fn(),
}));

vi.mock('../../utils/settings.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../utils/settings.js')>();
  return { ...actual, assetIds: { logo: '0e1b2c3d' } };
});

vi.mock('../AppDefinitionProvider/index.js', () => {
  const app = {
    definition: { name: 'Offline app', defaultPage: 'Home', pages: [] },
    blockManifests: [],
  };
  return { useAppDefinition: () => app };
});

let latestContext: ReturnType<typeof useServiceWorkerRegistration> | undefined;
let requestInterceptor: ((config: { url: string }) => Promise<{ url: string }>) | undefined;
let serviceWorkerListeners: Record<string, (event: any) => void> = {};

function Consumer(): VNode | null {
  latestContext = useServiceWorkerRegistration();
  return null;
}

function renderProvider(serviceWorkerRegistration: ServiceWorkerRegistration | null): void {
  render(
    <IntlProvider locale="en" messages={{}}>
      <ServiceWorkerRegistrationProvider
        serviceWorkerRegistrationPromise={Promise.resolve(serviceWorkerRegistration)}
      >
        <Consumer />
      </ServiceWorkerRegistrationProvider>
    </IntlProvider>,
  );
}

function createRegistration({
  active = {} as ServiceWorker,
  installing = null,
  waiting,
}: {
  active?: ServiceWorker | null;
  installing?: ServiceWorker | null;
  waiting?: ServiceWorker | null;
} = {}): ServiceWorkerRegistration {
  return {
    active,
    waiting: waiting ?? null,
    installing,
    onupdatefound: null,
    pushManager: {
      getSubscription: vi.fn().mockResolvedValue(null),
      subscribe: vi.fn(),
    },
    update: vi.fn(() => Promise.resolve()),
  } as unknown as ServiceWorkerRegistration;
}

function setServiceWorkerController(controller: ServiceWorker | null): void {
  Object.defineProperty(navigator.serviceWorker, 'controller', {
    configurable: true,
    value: controller,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  latestContext = undefined;
  requestInterceptor = undefined;
  serviceWorkerListeners = {};
  localStorage.clear();

  axiosHead.mockReset();
  axiosHead.mockResolvedValue({ headers: { 'x-appsemble-version': 'v1' } });
  requestUse.mockImplementation((callback) => {
    requestInterceptor = callback;
    return 1;
  });

  Object.defineProperty(globalThis, 'caches', {
    configurable: true,
    value: {
      delete: vi.fn().mockResolvedValue(true),
      keys: vi.fn().mockResolvedValue(['appsemble', 'appsemble-member', 'appsemble-member-1']),
    },
  });

  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: {
      controller: {},
      ready: Promise.resolve({ active: { postMessage: vi.fn() } }),
      addEventListener: vi.fn((type, listener) => {
        serviceWorkerListeners[type] = listener;
      }),
      removeEventListener: vi.fn((type, listener) => {
        if (serviceWorkerListeners[type] === listener) {
          delete serviceWorkerListeners[type];
        }
      }),
    },
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('ServiceWorkerRegistrationProvider', () => {
  it('should check for updates on startup without clearing caches', async () => {
    const registration = createRegistration();

    renderProvider(registration);

    await waitFor(() => expect(registration.update).toHaveBeenCalledTimes(1));
    expect(caches.keys).not.toHaveBeenCalled();
    expect(caches.delete).not.toHaveBeenCalled();
  });

  it('should keep the app usable when its registration has no worker at startup', async () => {
    const registration = createRegistration({ active: null });
    vi.mocked(registration.update).mockRejectedValue(
      new DOMException('newestWorker is null', 'InvalidStateError'),
    );

    await act(() => {
      renderProvider(registration);
    });

    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('should keep the app usable when an explicit update finds no remaining worker', async () => {
    const registration = createRegistration();

    await act(() => {
      renderProvider(registration);
    });

    Object.defineProperty(registration, 'active', { value: null });
    vi.mocked(registration.update).mockRejectedValue(
      new DOMException('newestWorker is null', 'InvalidStateError'),
    );

    await act(async () => {
      await latestContext?.update();
    });

    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it.each(['installing', 'waiting'] as const)(
    'should report startup update failures when an %s worker exists',
    async (state) => {
      const registration = createRegistration({ active: null, [state]: {} as ServiceWorker });
      vi.mocked(registration.update).mockRejectedValue(new Error('Unexpected update failure'));

      await act(() => {
        renderProvider(registration);
      });

      expect(
        await screen.findByRole('dialog', { name: 'Some features may be unavailable' }),
      ).toBeDefined();
    },
  );

  it('should throttle repeated version checks during the cooldown window', async () => {
    const registration = createRegistration();

    renderProvider(registration);

    await waitFor(() => expect(requestInterceptor).toBeTruthy());
    axiosHead.mockClear();

    await act(async () => {
      await requestInterceptor?.({ url: 'https://appsemble.app/api/apps/42/resources/tasks' });
      await requestInterceptor?.({ url: 'https://appsemble.app/api/apps/42/resources/updates' });
    });

    expect(axiosHead).not.toHaveBeenCalled();
    expect(registration.update).toHaveBeenCalledTimes(1);
  });

  it('should use SKIP_WAITING for an explicit update when a waiting worker exists', async () => {
    const waiting = { postMessage: vi.fn() } as unknown as ServiceWorker;
    const registration = createRegistration({ waiting });

    renderProvider(registration);
    await waitFor(() => expect(latestContext).toBeTruthy());
    vi.mocked(registration.update).mockClear();

    await act(async () => {
      await latestContext?.update();
    });

    expect(waiting.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
    expect(registration.update).not.toHaveBeenCalled();
    expect(caches.keys).not.toHaveBeenCalled();
  });

  it('should fall back to registration.update for an explicit update when no waiting worker exists', async () => {
    const registration = createRegistration();

    renderProvider(registration);
    await waitFor(() => expect(latestContext).toBeTruthy());
    vi.mocked(registration.update).mockClear();

    await act(async () => {
      await latestContext?.update();
    });

    expect(registration.update).toHaveBeenCalledTimes(1);
    expect(caches.keys).not.toHaveBeenCalled();
  });

  it('should trigger cache clearing and update flow on version mismatch', async () => {
    const nowSpy = vi.spyOn(Date, 'now');
    nowSpy.mockReturnValue(0);

    const waiting = { postMessage: vi.fn() } as unknown as ServiceWorker;
    const registration = createRegistration({ waiting });

    renderProvider(registration);
    await waitFor(() => expect(requestInterceptor).toBeTruthy());
    expect(localStorage.getItem('appsembleVersion')).toBe('v1');

    vi.mocked(waiting.postMessage).mockClear();
    axiosHead.mockClear();
    axiosHead.mockResolvedValueOnce({ headers: { 'x-appsemble-version': 'v2' } });
    nowSpy.mockReturnValue(60_001);

    await act(async () => {
      await requestInterceptor?.({ url: 'https://appsemble.app/api/apps/42/resources/tasks' });
    });

    expect(axiosHead).toHaveBeenCalledTimes(1);
    expect(caches.keys).toHaveBeenCalledTimes(1);
    // The cache of the signed in app member lasts as long as their session.
    expect(caches.delete).toHaveBeenCalledExactlyOnceWith('appsemble');
    expect(waiting.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
  });

  it('should not clear caches or trigger update when the version did not change', async () => {
    const nowSpy = vi.spyOn(Date, 'now');
    nowSpy.mockReturnValue(0);

    const waiting = { postMessage: vi.fn() } as unknown as ServiceWorker;
    const registration = createRegistration({ waiting });

    renderProvider(registration);
    await waitFor(() => expect(requestInterceptor).toBeTruthy());

    vi.mocked(waiting.postMessage).mockClear();
    axiosHead.mockClear();
    axiosHead.mockResolvedValueOnce({ headers: { 'x-appsemble-version': 'v1' } });
    nowSpy.mockReturnValue(60_001);

    await act(async () => {
      await requestInterceptor?.({ url: 'https://appsemble.app/api/apps/42/resources/tasks' });
    });

    expect(axiosHead).toHaveBeenCalledTimes(1);
    expect(caches.keys).not.toHaveBeenCalled();
    expect(caches.delete).not.toHaveBeenCalled();
    expect(waiting.postMessage).not.toHaveBeenCalled();
    expect(registration.update).toHaveBeenCalledTimes(1);
  });

  it('should not clear caches or trigger update when version lookup fails', async () => {
    const nowSpy = vi.spyOn(Date, 'now');
    nowSpy.mockReturnValue(0);

    const waiting = { postMessage: vi.fn() } as unknown as ServiceWorker;
    const registration = createRegistration({ waiting });

    renderProvider(registration);
    await waitFor(() => expect(requestInterceptor).toBeTruthy());

    vi.mocked(waiting.postMessage).mockClear();
    axiosHead.mockClear();
    axiosHead.mockRejectedValueOnce(new Error('network error'));
    nowSpy.mockReturnValue(60_001);

    await act(async () => {
      await requestInterceptor?.({ url: 'https://appsemble.app/api/apps/42/resources/tasks' });
    });

    expect(axiosHead).toHaveBeenCalledTimes(1);
    expect(caches.keys).not.toHaveBeenCalled();
    expect(caches.delete).not.toHaveBeenCalled();
    expect(waiting.postMessage).not.toHaveBeenCalled();
    expect(registration.update).toHaveBeenCalledTimes(1);
  });

  it('should not report service worker script load failures to Sentry', async () => {
    const error = new DOMException(
      'Script https://samson.jouwhoreca.app/service-worker.js load failed',
      'SecurityError',
    );
    const registration = createRegistration();
    vi.mocked(registration.update).mockRejectedValue(error);

    renderProvider(registration);

    await waitFor(() => expect(registration.update).toHaveBeenCalledTimes(1));
    await act(async () => {
      await Promise.resolve();
    });

    expect(captureMessage).not.toHaveBeenCalled();
    expect(captureException).not.toHaveBeenCalled();
    expect(addBreadcrumb).toHaveBeenCalledWith(
      expect.objectContaining({
        category: 'appsemble.service-worker',
        level: 'warning',
      }),
    );
  });

  it('should report unexpected service worker update failures to Sentry', async () => {
    const error = new Error('Unexpected update failure');
    const registration = createRegistration();
    vi.mocked(registration.update).mockRejectedValue(error);

    renderProvider(registration);

    await waitFor(() => expect(captureException).toHaveBeenCalledWith(error));
    expect(captureMessage).toHaveBeenCalledWith('Unexpected service worker error.');
  });

  it('should reload when a push notification targets the current page', async () => {
    const registration = createRegistration();
    const reloadSpy = vi
      .spyOn(ServiceWorkerRegistrationProviderModule.pageReloader, 'reload')
      .mockImplementation(vi.fn());

    window.history.pushState({}, '', '/nl/feedback');
    renderProvider(registration);

    await waitFor(() => expect(serviceWorkerListeners.message).toBeTruthy());

    await act(() => {
      serviceWorkerListeners.message?.({
        data: {
          type: 'appsemble.notification',
          notification: { link: 'feedback' },
        },
      });
    });

    expect(reloadSpy).toHaveBeenCalledTimes(1);
  });

  it('should ignore push notifications for another page', async () => {
    const registration = createRegistration();
    const reloadSpy = vi
      .spyOn(ServiceWorkerRegistrationProviderModule.pageReloader, 'reload')
      .mockImplementation(vi.fn());

    window.history.pushState({}, '', '/nl/updates');
    renderProvider(registration);

    await waitFor(() => expect(serviceWorkerListeners.message).toBeTruthy());

    await act(() => {
      serviceWorkerListeners.message?.({
        data: {
          type: 'appsemble.notification',
          notification: { link: 'feedback' },
        },
      });
    });

    expect(reloadSpy).not.toHaveBeenCalled();
  });

  it('should register a controllerchange listener on the service worker container', async () => {
    const registration = createRegistration();

    renderProvider(registration);

    await waitFor(() =>
      expect(navigator.serviceWorker.addEventListener).toHaveBeenCalledWith(
        'controllerchange',
        expect.any(Function),
      ),
    );
  });

  it('should not reload on the first visit when the worker initially claims an uncontrolled page', async () => {
    // A first visit starts without a controller: the worker installs and claims
    // the open page, which fires controllerchange even though no updated assets
    // exist to reload for.
    setServiceWorkerController(null);
    const registration = createRegistration();
    const reloadSpy = vi
      .spyOn(ServiceWorkerRegistrationProviderModule.pageReloader, 'reload')
      .mockImplementation(vi.fn());

    renderProvider(registration);
    await waitFor(() => expect(serviceWorkerListeners.controllerchange).toBeTruthy());

    await act(() => {
      serviceWorkerListeners.controllerchange?.(new Event('controllerchange'));
    });

    expect(reloadSpy).not.toHaveBeenCalled();
  });

  it('should reload on a later controllerchange after the initial first-visit claim', async () => {
    setServiceWorkerController(null);
    const registration = createRegistration();
    const reloadSpy = vi
      .spyOn(ServiceWorkerRegistrationProviderModule.pageReloader, 'reload')
      .mockImplementation(vi.fn());

    renderProvider(registration);
    await waitFor(() => expect(serviceWorkerListeners.controllerchange).toBeTruthy());

    await act(() => {
      serviceWorkerListeners.controllerchange?.(new Event('controllerchange'));
      serviceWorkerListeners.controllerchange?.(new Event('controllerchange'));
    });

    expect(reloadSpy).toHaveBeenCalledTimes(1);
  });

  it('should precache the icons and logo of the app by the id it requests them with', async () => {
    const { active } = await navigator.serviceWorker.ready;
    window.history.replaceState(null, '', '/en/home');

    render(
      <Route path="/:lang/*?">
        <IntlProvider locale="en" messages={{}}>
          <ServiceWorkerRegistrationProvider
            serviceWorkerRegistrationPromise={Promise.resolve(createRegistration())}
          >
            <Consumer />
          </ServiceWorkerRegistrationProvider>
        </IntlProvider>
      </Route>,
    );

    await waitFor(() =>
      expect(active!.postMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          urls: expect.arrayContaining(['https://appsemble.app/api/apps/42/assets/0e1b2c3d']),
        }),
      ),
    );
  });

  it('should precache only the messages of a language when the app opens its root', async () => {
    axiosGet.mockResolvedValue({ data: { messages: { core: {}, app: {}, blocks: {} } } });
    const { active } = await navigator.serviceWorker.ready;
    const cachedMessages = (): string[] =>
      vi
        .mocked(active!.postMessage)
        .mock.calls.flatMap(([{ urls }]) =>
          (urls as string[]).filter((url) => url.includes('/messages/')),
        );
    const content = (
      <AppMessagesProvider>
        <ServiceWorkerRegistrationProvider
          serviceWorkerRegistrationPromise={Promise.resolve(createRegistration())}
        >
          <Consumer />
        </ServiceWorkerRegistrationProvider>
      </AppMessagesProvider>
    );

    window.history.replaceState(null, '', '/nl/home');
    render(
      <>
        <Link to="/">Home</Link>
        <Switch>
          <Route path="/:lang/*?">{content}</Route>
          <Route>{content}</Route>
        </Switch>
      </>,
    );
    await waitFor(() =>
      expect(cachedMessages()).toStrictEqual(['https://appsemble.app/api/apps/42/messages/nl']),
    );

    fireEvent.click(screen.getByText('Home'));

    await waitFor(() =>
      expect(cachedMessages()).toStrictEqual([
        'https://appsemble.app/api/apps/42/messages/nl',
        'https://appsemble.app/api/apps/42/messages/en',
      ]),
    );
  });

  it('should reload once when an updated worker takes over an already controlled page', async () => {
    // A returning visit is already controlled: a controllerchange now means an
    // updated worker took over, so the page reloads to pick up its new assets.
    setServiceWorkerController({} as ServiceWorker);
    const registration = createRegistration();
    const reloadSpy = vi
      .spyOn(ServiceWorkerRegistrationProviderModule.pageReloader, 'reload')
      .mockImplementation(vi.fn());

    renderProvider(registration);
    await waitFor(() => expect(serviceWorkerListeners.controllerchange).toBeTruthy());

    await act(() => {
      serviceWorkerListeners.controllerchange?.(new Event('controllerchange'));
      serviceWorkerListeners.controllerchange?.(new Event('controllerchange'));
    });

    expect(reloadSpy).toHaveBeenCalledTimes(1);
  });
});
