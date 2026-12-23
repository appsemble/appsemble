import { act, render, screen, waitFor } from '@testing-library/preact';
import {
  AxiosError,
  AxiosHeaders,
  type AxiosResponse,
  CanceledError,
  type InternalAxiosRequestConfig,
} from 'axios';
import {
  getHeldCacheName,
  guestCacheName,
  identifyCacheClient,
} from '@appsemble/service-worker/memberCache.js';
import { noop } from '@appsemble/utils';
import { type VNode } from 'preact';
import makeServiceWorkerEnv from 'service-worker-mock';
import { Route } from 'wouter-preact';
import { afterEach, beforeEach, describe, expect, it, type Mock, onTestFinished, vi } from 'vitest';

import { AppMemberProvider, useAppMember } from './index.js';
import { startAccountLinking } from '../../utils/accountLinking.js';
import { ActionOwnerAbortError, createTestAction } from '../../utils/makeActions.js';
import { IconTestWrapper } from '../../utils/test-utils.js';
import * as appMessagesProvider from '../AppMessagesProvider/index.js';
import { IntlProvider } from '../IntlProvider/index.js';
import { MessagesProvider } from '../MessagesProvider/index.js';

const { axiosGet, axiosPost, definitionSecurity, getUri, requestEject, requestUse, setSentryUser } =
  vi.hoisted(() => ({
    axiosGet: vi.fn(),
    axiosPost: vi.fn(),
    definitionSecurity: { value: undefined as Record<string, unknown> | undefined },
    getUri: vi.fn((config: { url?: string }) => config.url ?? ''),
    requestEject: vi.fn(),
    requestUse: vi.fn(),
    setSentryUser: vi.fn(),
  }));

vi.mock('axios', async (importOriginal) => {
  const actual = await importOriginal<typeof import('axios')>();

  return {
    ...actual,
    default: {
      defaults: {},
      get: axiosGet,
      post: axiosPost,
      getUri,
      isAxiosError: actual.default.isAxiosError,
      interceptors: {
        request: {
          use: requestUse,
          eject: requestEject,
        },
      },
    },
  };
});

vi.mock('@sentry/browser', () => ({
  addBreadcrumb: vi.fn(),
  setUser: setSentryUser,
}));

vi.mock('../AppDefinitionProvider/index.js', () => {
  const definition = {
    name: 'Test App',
    defaultPage: 'Test Page',
    pages: [],
    get security() {
      return definitionSecurity.value;
    },
  };
  return { useAppDefinition: () => ({ definition }) };
});

const [[addCredentials]] = requestUse.mock.calls;

let appMember: ReturnType<typeof useAppMember> | undefined;
let requestInterceptor:
  | ((
      config: InternalAxiosRequestConfig,
    ) => InternalAxiosRequestConfig | Promise<InternalAxiosRequestConfig>)
  | undefined;

let accessToken: string;

function Consumer(): VNode | null {
  appMember = useAppMember();
  return null;
}

function renderProvider(initialEntry = '/en/Home'): void {
  window.history.replaceState(null, '', initialEntry);
  render(
    <Route path="/:lang/*?">
      <IntlProvider locale="en">
        <MessagesProvider>
          <AppMemberProvider>
            <Consumer />
          </AppMemberProvider>
        </MessagesProvider>
      </IntlProvider>
    </Route>,
    { wrapper: IconTestWrapper },
  );
}

function currentCacheName(): Promise<string | undefined> {
  return getHeldCacheName('app-provider');
}

function createToken(payload: object): string {
  const encodedPayload = btoa(JSON.stringify(payload))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
  return `header.${encodedPayload}.signature`;
}

function createAccessToken(): string {
  return createToken({
    exp: Math.floor(Date.now() / 1000) + 3600,
    scopes: '',
    sub: 'member',
    iss: 'issuer',
  });
}

function createTotpChallenge(): AxiosError {
  const config = { headers: new AxiosHeaders() };
  // The clock of the server is an hour behind.
  const iat = Math.floor(Date.now() / 1000) - 3600;
  const response = {
    config,
    data: {
      error: 'totp_required',
      // eslint-disable-next-line @typescript-eslint/naming-convention
      totp_enabled: true,
      // eslint-disable-next-line @typescript-eslint/naming-convention
      totp_token: createToken({ iat, exp: iat + 300 }),
    },
    headers: {},
    status: 400,
    statusText: '',
  } as AxiosResponse;
  return new AxiosError('Request failed', '400', config as never, null, response);
}

/**
 * Log in from a custom login page using `app.member.login` on an app which requires TOTP.
 *
 * @returns A mock which is called with the result or the error of the action once it ends, and
 *   whether there was a session at that time.
 */
async function startActionLogin(): Promise<Mock> {
  axiosPost.mockImplementation((url: string, data: URLSearchParams) =>
    data.get('grant_type') === 'password'
      ? Promise.reject(createTotpChallenge())
      : Promise.resolve({ data: {} }),
  );
  renderProvider('/en/login');
  await waitFor(() => expect(appMember).toBeTruthy());

  const ended = vi.fn();
  const action = createTestAction({
    definition: {
      type: 'app.member.login',
      email: 'test@example.com',
      password: 'password',
      onSuccess: { type: 'static', value: 'success' },
      onError: { type: 'static', value: 'error' },
    },
    getAppMemberInfo: () => appMember!.appMemberInfo,
    passwordLogin: appMember!.passwordLogin,
    refetchDemoAppMembers: () => Promise.resolve(),
  });
  const end = (result: unknown): void => ended(result, appMember!.isLoggedIn);
  action().then(end, end);
  await waitFor(() => expect(appMember?.totpPending).toBeTruthy());
  return ended;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(appMessagesProvider, 'useAppMessages').mockReturnValue({
    getAppMessage: ({ defaultMessage }: { defaultMessage: string }) => ({
      format: () => defaultMessage,
    }),
    getMessage: () => ({ format: () => '' }),
  } as never);
  appMember = undefined;
  requestInterceptor = undefined;
  definitionSecurity.value = undefined;
  accessToken = createAccessToken();
  requestUse.mockImplementation((interceptor) => {
    requestInterceptor = interceptor;
    return 1;
  });
  axiosPost.mockImplementation(() => Promise.resolve({ data: { access_token: accessToken } }));
  axiosGet.mockImplementation((url: string) =>
    Promise.resolve(
      url.endsWith('/groups')
        ? { data: [] }
        : {
            data: {
              sub: 'member',
              roles: ['Staff'],
            },
          },
    ),
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('AppMemberProvider', () => {
  it('should complete an OAuth2 callback with all member roles when Web Locks are unavailable', async () => {
    vi.stubGlobal('navigator', { ...navigator, locks: undefined });
    try {
      definitionSecurity.value = {};
      axiosGet.mockImplementation((url: string) =>
        Promise.resolve({
          data: url.endsWith('/groups') ? [] : { sub: 'member', roles: ['Manager', 'Editor'] },
        }),
      );
      renderProvider('/en/Callback');
      await waitFor(() => expect(appMember).toBeTruthy());
      await act(() =>
        appMember!.authorizationCodeLogin({
          code: 'code',
          redirect_uri: 'http://app.test/Callback',
        }),
      );
      expect(appMember?.isLoggedIn).toBe(true);
      expect(appMember?.appMemberRoles).toStrictEqual(['Manager', 'Editor']);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('should remain logged out while the server revokes the session', async () => {
    definitionSecurity.value = {};
    let resolveLogout: () => void;
    const logoutResponse = new Promise<{ data: object }>((resolve) => {
      resolveLogout = () => resolve({ data: {} });
    });
    axiosPost.mockImplementation((...args: [string, URLSearchParams]) => {
      const data = args[1];
      const grantType = data.get('grant_type');
      if (grantType === 'revoke_token') {
        return logoutResponse;
      }
      return Promise.resolve({ data: { access_token: accessToken } });
    });

    renderProvider();
    await waitFor(() => expect(appMember?.isLoggedIn).toBe(true));

    let logoutPromise: Promise<void> | undefined;
    await act(async () => {
      logoutPromise = appMember?.logout();
      await Promise.resolve();
    });

    expect(appMember?.isLoggedIn).toBe(false);
    resolveLogout!();
    await logoutPromise;
    expect(appMember?.isLoggedIn).toBe(false);
  });

  it('should run onSuccess of a login action once its TOTP step is completed', async () => {
    const ended = await startActionLogin();
    expect(window.location.pathname).toBe('/en/login');
    expect(ended).not.toHaveBeenCalled();

    axiosPost.mockResolvedValueOnce({ data: { access_token: accessToken } });
    await act(() => appMember!.totpLogin('123456'));

    await waitFor(() => expect(ended).toHaveBeenCalledWith('success', true));
  });

  it.each([
    ['cancelled', () => appMember!.cancelTotpLogin()],
    ['ended by logging out', () => appMember!.logout()],
    [
      'replaced by a newer login',
      () => {
        appMember!.passwordLogin({ username: 'other', password: 'password' }).catch(vi.fn());
      },
    ],
  ])('should run no handlers of a login action if its TOTP step is %s', async (name, end) => {
    const ended = await startActionLogin();

    await act(() => end());

    await waitFor(() =>
      expect(ended).toHaveBeenCalledWith(expect.any(ActionOwnerAbortError), false),
    );
  });

  it('should return to the login page with a message and run no handlers if the TOTP step expires', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const ended = await startActionLogin();

    await act(() => {
      vi.advanceTimersByTime(300_000);
    });

    await waitFor(() =>
      expect(ended).toHaveBeenCalledWith(expect.any(ActionOwnerAbortError), false),
    );
    expect(window.location.pathname).toBe('/en/Login');
    // The message is still there for an app member who comes back later.
    await act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(screen.getByText('Logging in took too long. Please log in again.')).toBeTruthy();
  });

  it.each([
    ['token', axiosPost, '/oauth2/token'],
    ['account link', axiosPost, '/link'],
    ['app member', axiosGet, '/current'],
    ['groups', axiosGet, '/groups'],
  ])('should abort a login replaced while it requests its %s', async (name, request, path) => {
    startAccountLinking({
      externalId: 'external',
      secret: 'secret',
      email: 'test@example.com',
      logins: '',
      showAppsembleLogin: true,
      showAppsembleOAuth2Login: false,
    });
    renderProvider('/en/login');
    await waitFor(() => expect(appMember).toBeTruthy());
    const getResponse = request.getMockImplementation()!;
    const respond: (() => void)[] = [];
    request.mockImplementation((url: string, ...args: { signal?: AbortSignal }[]) =>
      url.endsWith(path) && !respond.length
        ? new Promise((resolve, reject) => {
            respond.push(() => resolve(getResponse(url)));
            args.at(-1)!.signal!.addEventListener('abort', () => reject(new CanceledError()));
          })
        : getResponse(url),
    );
    const replaced = appMember!
      .passwordLogin({ username: 'first', password: 'password' })
      .catch((error: unknown) => error);
    await waitFor(() => expect(respond).toHaveLength(1));

    await act(() => appMember!.passwordLogin({ username: 'second', password: 'password' }));
    respond[0]();

    expect(await replaced).toBeInstanceOf(ActionOwnerAbortError);
  });

  it('should continue to the redirect of a login once its TOTP step is completed', async () => {
    axiosPost.mockRejectedValue(createTotpChallenge());
    renderProvider('/en/Login');
    await waitFor(() => expect(appMember).toBeTruthy());
    const login = appMember!.passwordLogin({
      username: 'test',
      password: 'password',
      redirect: '/en/Secret',
    });
    await waitFor(() => expect(appMember?.totpPending).toBeTruthy());

    axiosPost.mockResolvedValueOnce({ data: { access_token: accessToken } });
    await act(() => appMember!.totpLogin('123456'));
    await login;

    expect(window.location.pathname).toBe('/en/Secret');
  });

  it.each([
    [
      'a login action',
      '/en/login?redirect=%2Fen%2FSecret',
      () => appMember!.passwordLogin({ username: 'test', password: 'password' }),
    ],
    [
      'an OAuth2 login',
      '/en/Callback?code=code',
      () =>
        appMember!.authorizationCodeLogin({
          code: 'code',
          redirect_uri: 'http://localhost/Callback',
          redirect: '/en/Secret',
        }),
    ],
  ])('should keep the redirect of %s whose TOTP step is cancelled', async (name, path, login) => {
    axiosPost.mockRejectedValue(createTotpChallenge());
    renderProvider(path);
    await waitFor(() => expect(appMember).toBeTruthy());
    login().catch(vi.fn());
    await waitFor(() => expect(appMember?.totpPending).toBeTruthy());

    await act(() => appMember!.cancelTotpLogin());

    expect(window.location).toMatchObject({
      pathname: '/en/Login',
      search: '?redirect=%2Fen%2FSecret',
    });
    expect(appMember).toMatchObject({ isLoggedIn: false, totpPending: null });
  });

  it('should revoke the session of a TOTP login which is cancelled while its code is verified', async () => {
    const ended = await startActionLogin();
    let respond: (response: object) => void;
    axiosPost.mockReturnValueOnce(
      new Promise((resolve) => {
        respond = resolve;
      }),
    );

    await act(async () => {
      const completed = appMember!.totpLogin('123456');
      await vi.waitFor(() =>
        expect(axiosPost).toHaveBeenLastCalledWith(
          expect.stringContaining('/auth/totp/verify'),
          expect.anything(),
        ),
      );
      appMember!.cancelTotpLogin();
      respond!({ data: { access_token: accessToken, refresh_token: 'cancelled' } });
      await completed;
    });

    await waitFor(() =>
      expect(ended).toHaveBeenCalledWith(expect.any(ActionOwnerAbortError), false),
    );
    expect(appMember?.isLoggedIn).toBe(false);
    expect(
      axiosPost.mock.calls.map(([, data]) => Object.fromEntries(new URLSearchParams(data))),
    ).toContainEqual(
      expect.objectContaining({ grant_type: 'revoke_token', refresh_token: 'cancelled' }),
    );
  });

  it('should discard a TOTP login which is cancelled while its session is loading', async () => {
    const ended = await startActionLogin();
    let respond: (response: object) => void;
    axiosGet.mockReturnValueOnce(
      new Promise((resolve) => {
        respond = resolve;
      }),
    );

    await act(async () => {
      axiosPost.mockResolvedValueOnce({ data: { access_token: accessToken } });
      const completed = appMember!.totpLogin('123456');
      await vi.waitFor(() => expect(axiosGet).toHaveBeenCalledTimes(1));
      appMember!.cancelTotpLogin();
      respond!({ data: { sub: 'member', roles: ['Staff'] } });
      await completed;
    });

    await waitFor(() =>
      expect(ended).toHaveBeenCalledWith(expect.any(ActionOwnerAbortError), false),
    );
    expect(appMember?.isLoggedIn).toBe(false);
  });

  it('should return to the login page without a session if loading it fails after the TOTP step', async () => {
    const ended = await startActionLogin();
    window.history.replaceState(null, '', '/en/protected');
    axiosPost.mockResolvedValueOnce({
      data: { access_token: accessToken, refresh_token: 'failed' },
    });
    axiosGet.mockRejectedValueOnce(new Error('Failed to load the app member'));

    await act(() =>
      expect(appMember!.totpLogin('123456')).rejects.toThrow('Failed to load the app member'),
    );

    await waitFor(() =>
      expect(ended).toHaveBeenCalledWith(expect.any(ActionOwnerAbortError), false),
    );
    expect(appMember).toMatchObject({ isLoggedIn: false, totpPending: null });
    expect(window.location.pathname).toBe('/en/Login');
    expect(
      axiosPost.mock.calls.map(([, data]) => Object.fromEntries(new URLSearchParams(data))),
    ).toContainEqual(
      expect.objectContaining({ grant_type: 'revoke_token', refresh_token: 'failed' }),
    );
  });

  it('should keep a newer login if an ended TOTP step is still loading its session', async () => {
    const ended = await startActionLogin();
    axiosGet.mockImplementationOnce(
      (url: string, { signal }: { signal: AbortSignal }) =>
        new Promise((resolve, reject) => {
          signal.addEventListener('abort', () => reject(new CanceledError()));
        }),
    );

    await act(async () => {
      axiosPost.mockResolvedValueOnce({ data: { access_token: accessToken } });
      const completed = appMember!.totpLogin('123456');
      await vi.waitFor(() => expect(axiosGet).toHaveBeenCalledTimes(1));
      appMember!.cancelTotpLogin();
      axiosPost.mockResolvedValue({ data: { access_token: accessToken } });
      await appMember!.authorizationCodeLogin({ code: 'code', redirect_uri: 'uri' });
      await completed;
    });

    await waitFor(() =>
      expect(ended).toHaveBeenCalledWith(expect.any(ActionOwnerAbortError), expect.any(Boolean)),
    );
    expect(appMember?.isLoggedIn).toBe(true);
  });

  describe('session shared by all tabs', () => {
    const memberCache = 'appsemble-member-member';
    let acceptsCookies: boolean;
    let cookie: string | null;
    let refreshTokens: Map<string, string>;
    let outage: { status?: number } | null;

    function createSession(sub: string): { access_token: string; refresh_token: string } {
      const refreshToken = `${sub}-${refreshTokens.size}-${Math.random()}`;
      refreshTokens.set(refreshToken, sub);
      cookie = acceptsCookies ? refreshToken : null;
      return {
        access_token: createToken({ exp: Math.floor(Date.now() / 1000) + 3600, sub }),
        refresh_token: refreshToken,
      };
    }

    /**
     * Handle a token request like the server, where every refresh token can be used once.
     *
     * @param params The parameters of the request.
     * @param credentials Whether the browser sends and stores the cookie.
     * @returns The response body.
     */
    function handleTokenRequest(params: URLSearchParams, credentials = true): object {
      if (params.get('grant_type') === 'password') {
        return createSession(params.get('username')!);
      }
      const token = params.get('refresh_token') ?? (credentials ? cookie : null);
      const sub = token && refreshTokens.get(token);
      if (outage || (params.get('grant_type') === 'refresh_token' && !sub)) {
        const status = outage ? outage.status : 400;
        throw new AxiosError(
          'Request failed',
          undefined,
          undefined,
          undefined,
          status ? ({ status, data: {} } as AxiosResponse) : undefined,
        );
      }
      refreshTokens.delete(token!);
      if (params.get('grant_type') === 'refresh_token') {
        return createSession(sub!);
      }
      if (credentials) {
        cookie = null;
      }
      return {};
    }

    function refreshInOtherTab(): void {
      handleTokenRequest(new URLSearchParams({ grant_type: 'refresh_token' }));
    }

    async function openApp(): Promise<void> {
      renderProvider();
      await waitFor(() => expect(appMember?.isLoggedIn).toBe(true));
    }

    async function waitForTokenRefresh(): Promise<void> {
      // Tokens are refreshed 5 minutes before they expire.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3300 * 1000);
      });
    }

    beforeEach(async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const env = makeServiceWorkerEnv() as unknown as typeof globalThis;
      vi.stubGlobal('Request', env.Request);
      vi.stubGlobal('Response', env.Response);
      vi.stubGlobal('caches', env.caches);
      await identifyCacheClient('app-provider');
      definitionSecurity.value = {};
      acceptsCookies = true;
      refreshTokens = new Map();
      outage = null;
      createSession('member');
      axiosPost.mockImplementation(
        async (url: string, params: URLSearchParams, config?: { withCredentials?: boolean }) => ({
          data: await Promise.resolve().then(() =>
            handleTokenRequest(params, addCredentials({ url, ...config }).withCredentials),
          ),
        }),
      );
      axiosGet.mockImplementation(
        (url: string, { headers }: { headers: { authorization: string } }) =>
          Promise.resolve({
            data: url.endsWith('/groups')
              ? []
              : { sub: JSON.parse(atob(headers.authorization.split('.')[1])).sub, roles: [] },
          }),
      );
    });

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it('should delete the responses of the app member before showing the app to a guest on logout', async () => {
      await openApp();
      expect(await caches.has(memberCache)).toBe(true);
      const deleteCache = caches.delete.bind(caches);
      let shownUntilDeleted = false;
      vi.spyOn(caches, 'delete').mockImplementation(async (name) => {
        // Give the app the time to show another state.
        await vi.advanceTimersByTimeAsync(100);
        if (name === memberCache) {
          shownUntilDeleted = appMember!.isLoggedIn;
        }
        return deleteCache(name);
      });

      await appMember!.logout();

      await waitFor(() => expect(appMember?.isLoggedIn).toBe(false));
      expect(await caches.has(memberCache)).toBe(false);
      expect(shownUntilDeleted).toBe(true);
      await waitFor(async () => expect(await currentCacheName()).toBe(guestCacheName));
    });

    it('should delete the responses of the previous app member before showing the next session', async () => {
      await caches.open('appsemble-member-previous');

      await openApp();

      expect(await caches.has('appsemble-member-previous')).toBe(false);
      expect(await currentCacheName()).toBe(memberCache);
    });

    it.each([
      ['delete', 'refuses', 400, false],
      ['keep', 'cannot process', 503, true],
      ['keep', 'cannot be reached to resume', undefined, true],
    ])(
      'should %s the stored responses if the server %s the session on startup',
      async (verb, reason, status, kept) => {
        await caches.open(memberCache);
        outage = { status };
        renderProvider();

        await waitFor(() => expect(appMember?.isLoggedIn).toBe(false));

        expect(await caches.has(memberCache)).toBe(kept);
      },
    );

    it.each([
      ['delete', 'refuses', 400, false],
      ['keep', 'fails to handle', 500, true],
      ['keep', 'cannot be reached for', undefined, true],
    ])(
      'should %s the stored responses if the server %s a token refresh',
      async (verb, reason, status, kept) => {
        await openApp();
        outage = { status };

        await waitForTokenRefresh();

        expect(appMember?.isLoggedIn).toBe(false);
        expect(await caches.has(memberCache)).toBe(kept);
      },
    );

    it('should continue the session after another tab refreshed it', async () => {
      await openApp();
      refreshInOtherTab();

      await waitForTokenRefresh();

      expect(appMember?.isLoggedIn).toBe(true);
      expect(await caches.has(memberCache)).toBe(true);
    });

    it('should continue the session if the browser rejects the cookie', async () => {
      await openApp();
      acceptsCookies = false;
      cookie = null;

      await waitForTokenRefresh();
      await waitForTokenRefresh();

      expect(appMember?.isLoggedIn).toBe(true);
    });

    it('should keep an app member signed in on a page without HTTPS', async () => {
      const locks = Object.getOwnPropertyDescriptor(navigator, 'locks')!;
      Reflect.deleteProperty(navigator, 'locks');
      onTestFinished(() => {
        Object.defineProperty(navigator, 'locks', locks);
      });
      acceptsCookies = false;
      cookie = null;
      refreshTokens.clear();
      renderProvider();
      await waitFor(() => expect(appMember?.isLoggedIn).toBe(false));

      await act(() => appMember!.passwordLogin({ username: 'member', password: 'password' }));
      await waitForTokenRefresh();

      expect(appMember?.isLoggedIn).toBe(true);
    });

    it('should show the session of another app member who signed in in another tab', async () => {
      await openApp();
      createSession('other');

      await waitForTokenRefresh();

      await waitFor(() => expect(appMember?.appMemberInfo?.sub).toBe('other'));
      expect(await caches.has(memberCache)).toBe(false);
    });

    it.each([
      ['a token refresh', axiosPost, openApp, waitForTokenRefresh],
      ['opening the session', axiosPost, () => Promise.resolve(), () => renderProvider()],
      ['loading the app member', axiosGet, () => Promise.resolve(), () => renderProvider()],
    ])(
      'should keep the session on the server if %s fails temporarily',
      async (name, request, open, start) => {
        await open();
        request.mockRejectedValueOnce(new AxiosError('Network Error'));

        await start();

        await waitFor(() => expect(appMember?.isLoggedIn).toBe(false));
        await act(async () => {
          await vi.advanceTimersByTimeAsync(100);
        });
        expect(refreshTokens.get(cookie!)).toBe('member');
      },
    );

    it('should not keep the session on the server of a login that fails halfway', async () => {
      refreshTokens.clear();
      renderProvider();
      await waitFor(() => expect(appMember?.isLoggedIn).toBe(false));
      axiosGet.mockRejectedValue(new AxiosError('Network Error'));

      await act(() =>
        expect(
          appMember!.passwordLogin({ username: 'member', password: 'password' }),
        ).rejects.toThrow('Network Error'),
      );

      expect([...refreshTokens.values()]).toStrictEqual([]);
    });

    it('should not let an earlier token refresh replace the session of a newer login', async () => {
      await openApp();
      let finishRefresh: () => void;
      axiosPost.mockImplementationOnce(
        (url: string, params: URLSearchParams, { signal }: { signal: AbortSignal }) =>
          new Promise((resolve, reject) => {
            // The browser ignores the response of an aborted request, including its cookie.
            signal.addEventListener('abort', () => {
              finishRefresh = vi.fn();
              reject(new CanceledError());
            });
            finishRefresh = () => resolve({ data: createSession('member') });
          }),
      );
      await waitForTokenRefresh();
      const getMember = axiosGet.getMockImplementation()!;
      const shownDuringLogin: (string | undefined)[] = [];
      axiosGet.mockImplementation((...args) => {
        shownDuringLogin.push(appMember!.appMemberInfo?.sub);
        return getMember(...args);
      });
      await appMember!.passwordLogin({ username: 'other', password: 'password' });

      await act(async () => {
        finishRefresh();
        await vi.advanceTimersByTimeAsync(100);
      });

      expect(new Set(shownDuringLogin)).toStrictEqual(new Set(['member']));
      expect(appMember?.appMemberInfo?.sub).toBe('other');
      expect(refreshTokens.get(cookie!)).toBe('other');
    });

    it('should keep a login which is completed while the previous app member is signed out', async () => {
      await openApp();
      const deleteCache = caches.delete.bind(caches);
      let continueLogout: () => void;
      vi.spyOn(caches, 'delete').mockImplementationOnce(async (name) => {
        await new Promise<void>((resolve) => {
          continueLogout = resolve;
        });
        return deleteCache(name);
      });

      await act(async () => {
        const logout = appMember!.logout();
        await vi.waitFor(() => expect(continueLogout).toBeDefined());
        const login = appMember!.passwordLogin({ username: 'other', password: 'password' });
        continueLogout();
        await Promise.all([logout, login]);
      });

      expect(appMember?.appMemberInfo?.sub).toBe('other');
      expect(refreshTokens.get(cookie!)).toBe('other');
    });

    it('should not revoke the session of a login that starts while a guest is signed out', async () => {
      refreshTokens.clear();
      renderProvider();
      await waitFor(() => expect(appMember?.isLoggedIn).toBe(false));
      const getKeys = caches.keys.bind(caches);
      let continueLogout: () => void;
      vi.spyOn(caches, 'keys').mockImplementationOnce(async () => {
        await new Promise<void>((resolve) => {
          continueLogout = resolve;
        });
        return getKeys();
      });

      await act(async () => {
        const logout = appMember!.logout();
        await vi.waitFor(() => expect(continueLogout).toBeDefined());
        const login = appMember!.passwordLogin({ username: 'other', password: 'password' });
        continueLogout();
        await Promise.all([logout, login]);
      });

      expect(refreshTokens.get(cookie!)).toBe('other');
    });

    it('should discard a login which is ended while the cache of the app member is created', async () => {
      refreshTokens.clear();
      renderProvider();
      await waitFor(() => expect(appMember?.isLoggedIn).toBe(false));
      let continueLogin: () => void;
      const open = caches.open.bind(caches);
      vi.spyOn(caches, 'open').mockImplementationOnce(async (name) => {
        await new Promise<void>((resolve) => {
          continueLogin = resolve;
        });
        return open(name);
      });
      const login = appMember!
        .passwordLogin({ username: 'member', password: 'password' })
        .catch((error: unknown) => error);
      await waitFor(() => expect(continueLogin).toBeDefined());

      await act(async () => {
        const logout = appMember!.logout();
        continueLogin();
        await Promise.all([login, logout]);
      });

      expect(appMember?.isLoggedIn).toBe(false);
      expect(await caches.keys()).toStrictEqual([]);
      expect(await currentCacheName()).toBe(guestCacheName);
    });

    describe('with another tab', () => {
      let otherTab: BroadcastChannel;
      let notify: Mock;
      let finishChange: () => void;

      beforeEach(() => {
        finishChange = vi.fn();
        otherTab = new BroadcastChannel('appsemble-session');
        notify = vi.fn();
        otherTab.addEventListener('message', ({ data }) => notify(data));
      });

      afterEach(() => {
        finishChange();
        otherTab.close();
      });

      function startChangeInOtherTab(): Promise<void> {
        return new Promise((onStart) => {
          navigator.locks.request('appsemble-session', () => {
            onStart();
            return new Promise<void>((finish) => {
              finishChange = finish;
            });
          });
        });
      }

      function sendFromOtherTab(memberId: string | null, explicit = true): void {
        const message =
          memberId == null
            ? { action: 'logout', memberId }
            : { action: 'login', memberId, explicit };
        // eslint-disable-next-line unicorn/require-post-message-target-origin
        otherTab.postMessage(message);
      }

      function signOutFromOtherTab(memberId: string): void {
        // eslint-disable-next-line unicorn/require-post-message-target-origin
        otherTab.postMessage({ action: 'logout', memberId });
      }

      it('should end the session when the app member signs out in the other tab', async () => {
        await openApp();
        refreshTokens.clear();
        sendFromOtherTab(null);

        await waitFor(() => expect(appMember?.isLoggedIn).toBe(false));
      });

      it('should end the peer session immediately even when the server does not respond', async () => {
        await openApp();
        const handle = axiosPost.getMockImplementation()!;
        axiosPost.mockImplementation(() => new Promise(noop));
        try {
          signOutFromOtherTab('member');
          await waitFor(() => expect(appMember?.isLoggedIn).toBe(false));
        } finally {
          axiosPost.mockImplementation(handle);
        }
      });

      it('should end the peer session even when the shared cookie remains valid and require a new explicit sign-in', async () => {
        await openApp();
        signOutFromOtherTab('member');
        await waitFor(() => expect(appMember?.isLoggedIn).toBe(false));
        expect(refreshTokens.get(cookie!)).toBe('member');

        const endedCookie = cookie;
        const observer = new BroadcastChannel('appsemble-session');
        const announcement = new Promise<void>((resolve) => {
          observer.addEventListener('message', () => resolve(), { once: true });
        });
        sendFromOtherTab('member', false);
        await act(async () => {
          await announcement;
          await vi.advanceTimersByTimeAsync(100);
        });
        observer.close();
        expect(cookie).toBe(endedCookie);
        expect(appMember?.isLoggedIn).toBe(false);

        createSession('member');
        sendFromOtherTab('member');
        await waitFor(() => expect(appMember?.isLoggedIn).toBe(true));
      });

      it.each(['token', 'member'] as const)(
        'should clear the prior member on peer signout while the replacement %s request waits',
        async (phase) => {
          await openApp();
          let finish: () => void;
          let started: () => void;
          const waiting = new Promise<void>((resolve) => {
            started = resolve;
          });
          if (phase === 'token') {
            axiosPost.mockImplementationOnce(
              () =>
                new Promise((resolve) => {
                  finish = () => resolve({ data: createSession('other') });
                  started();
                }),
            );
          } else {
            const handle = axiosGet.getMockImplementation()!;
            axiosGet.mockImplementationOnce(
              (...args) =>
                new Promise((resolve) => {
                  finish = () => resolve(handle(...args));
                  started();
                }),
            );
          }
          const login = appMember!.passwordLogin({ username: 'other', password: 'password' });
          await waiting;
          signOutFromOtherTab('member');
          await waitFor(() => expect(appMember?.isLoggedIn).toBe(false));
          expect(appMember?.appMemberInfo).toBeNull();
          const config = await requestInterceptor!({
            headers: new AxiosHeaders(),
            url: 'https://appsemble.app/api/apps/42/resources/note',
          } as InternalAxiosRequestConfig);
          const authorization = config.headers.get('authorization');
          const authorizedMember =
            typeof authorization === 'string'
              ? JSON.parse(atob(authorization.split('.')[1])).sub
              : undefined;
          expect(authorizedMember).toBe(phase === 'member' ? 'other' : undefined);

          await act(async () => {
            finish!();
            await login;
          });
          await waitFor(() => expect(appMember?.appMemberInfo?.sub).toBe('other'));
          const initialCookie = cookie;
          await waitForTokenRefresh();
          await waitFor(() => expect(cookie).not.toBe(initialCookie));
          expect(refreshTokens.get(cookie!)).toBe('other');
        },
      );

      it('should preserve a newer member session when a stale member signs out', async () => {
        await openApp();
        createSession('other');
        sendFromOtherTab('other');
        await waitFor(() => expect(appMember?.appMemberInfo?.sub).toBe('other'));
        signOutFromOtherTab('member');
        await act(async () => {
          await vi.advanceTimersByTimeAsync(100);
        });
        expect(appMember?.appMemberInfo?.sub).toBe('other');
      });

      it('should notify stale tabs of the newer member when a stale logout preserves its cookie', async () => {
        await openApp();
        createSession('other');
        await act(() => appMember!.logout());
        await waitFor(() =>
          expect(notify).toHaveBeenLastCalledWith({
            action: 'login',
            memberId: 'other',
            explicit: false,
          }),
        );
        expect(refreshTokens.get(cookie!)).toBe('other');
      });

      it('should not revive an earlier session after another tab signs out', async () => {
        await openApp();
        createSession('other');
        refreshTokens.delete(cookie!);
        cookie = null;
        sendFromOtherTab(null);

        await waitFor(() => expect(appMember?.isLoggedIn).toBe(false));
      });

      it.each([
        ['another app member', openApp],
        [
          'a guest',
          async () => {
            refreshTokens.clear();
            renderProvider();
            await waitFor(() => expect(appMember?.isLoggedIn).toBe(false));
          },
        ],
      ])('should show the app member who signs in in the other tab to %s', async (name, open) => {
        await open();
        createSession('other');
        sendFromOtherTab('other');

        await waitFor(() => expect(appMember?.appMemberInfo?.sub).toBe('other'));
      });

      it('should leave the responses for the other tab if its session is not shared', async () => {
        refreshTokens.clear();
        cookie = null;
        renderProvider();
        await waitFor(() => expect(appMember?.isLoggedIn).toBe(false));
        await caches.open('appsemble-member-other');
        axiosPost.mockClear();
        sendFromOtherTab('other');

        await waitFor(() => expect(axiosPost).toHaveBeenCalledTimes(1));
        await act(async () => {
          await vi.advanceTimersByTimeAsync(100);
        });

        expect(await caches.has('appsemble-member-other')).toBe(true);
      });

      it('should leave the session as is when the same app member opens the other tab', async () => {
        await openApp();
        axiosPost.mockClear();
        sendFromOtherTab('member');
        await act(async () => {
          await vi.advanceTimersByTimeAsync(100);
        });

        expect(axiosPost).not.toHaveBeenCalled();
      });

      it('should notify the other tab once the session is revoked', async () => {
        await openApp();
        await waitFor(() =>
          expect(notify).toHaveBeenCalledWith({
            action: 'login',
            memberId: 'member',
            explicit: false,
          }),
        );
        const revoked: boolean[] = [];
        notify.mockImplementation(() => revoked.push(!refreshTokens.size));

        await act(() => appMember!.logout());

        await waitFor(() =>
          expect(notify).toHaveBeenLastCalledWith({ action: 'logout', memberId: 'member' }),
        );
        expect(revoked).toStrictEqual([true]);
      });

      it('should notify other tabs when signing out after a temporary refresh failure', async () => {
        await openApp();
        outage = { status: 503 };
        await waitForTokenRefresh();
        await waitFor(() => expect(appMember?.isLoggedIn).toBe(false));
        outage = null;
        notify.mockClear();

        await act(() => appMember!.logout());

        await waitFor(() =>
          expect(notify).toHaveBeenLastCalledWith({ action: 'logout', memberId: null }),
        );
        expect(cookie).toBeNull();
      });

      it('should not refresh the session while the other tab revokes it', async () => {
        await openApp();
        const handle = axiosPost.getMockImplementation()!;
        axiosPost.mockImplementation(async (url: string, params: URLSearchParams, config) => {
          if (params.get('grant_type') === 'revoke_token') {
            // The other tab refreshes the session as soon as it can.
            await navigator.locks.request('appsemble-session', { ifAvailable: true }, (lock) => {
              if (lock) {
                refreshInOtherTab();
              }
            });
          }
          return handle(url, params, config);
        });

        await act(() => appMember!.logout());

        expect([...refreshTokens.values()]).toStrictEqual([]);
      });

      it('should wait with opening the session until the other tab has changed it', async () => {
        await startChangeInOtherTab();
        renderProvider();
        await act(async () => {
          await vi.advanceTimersByTimeAsync(100);
        });
        expect(axiosPost).not.toHaveBeenCalled();

        finishChange();

        await waitFor(() => expect(appMember?.isLoggedIn).toBe(true));
      });

      it('should wait with a login until the other tab has changed the session', async () => {
        refreshTokens.clear();
        renderProvider();
        await waitFor(() => expect(appMember?.isLoggedIn).toBe(false));
        axiosPost.mockClear();
        await startChangeInOtherTab();
        const login = appMember!.passwordLogin({ username: 'member', password: 'password' });
        await act(async () => {
          await vi.advanceTimersByTimeAsync(100);
        });
        expect(axiosPost).not.toHaveBeenCalled();

        finishChange();
        await login;

        await waitFor(() => expect(appMember?.isLoggedIn).toBe(true));
      });

      it.each([false, true])(
        'should serialize TOTP verification (setup: %s) with another tab',
        async (setup) => {
          refreshTokens.clear();
          renderProvider();
          await waitFor(() => expect(appMember?.isLoggedIn).toBe(false));
          axiosPost.mockRejectedValueOnce(createTotpChallenge());
          const login = appMember!.passwordLogin({ username: 'member', password: 'password' });
          await waitFor(() => expect(appMember?.totpPending).toBeTruthy());
          await startChangeInOtherTab();
          const previousCookie = cookie;
          axiosPost.mockImplementationOnce(() =>
            Promise.resolve({ data: createSession('member') }),
          );
          const completed = appMember!.totpLogin('123456', setup);
          await act(async () => {
            await vi.advanceTimersByTimeAsync(100);
          });
          expect(cookie).toBe(previousCookie);
          expect(appMember?.isLoggedIn).toBe(false);

          finishChange();
          await Promise.all([login, completed]);

          await waitFor(() => expect(appMember?.isLoggedIn).toBe(true));
          expect(refreshTokens.get(cookie!)).toBe('member');
        },
      );

      it('should not replace a queued login with the announcement of an earlier login', async () => {
        refreshTokens.clear();
        renderProvider();
        await waitFor(() => expect(appMember?.isLoggedIn).toBe(false));
        await startChangeInOtherTab();
        const login = appMember!.passwordLogin({ username: 'other', password: 'password' });
        createSession('member');
        sendFromOtherTab('member');
        await act(async () => {
          await vi.advanceTimersByTimeAsync(100);
        });

        finishChange();
        await login;

        await waitFor(() => expect(appMember?.appMemberInfo?.sub).toBe('other'));
        expect(refreshTokens.get(cookie!)).toBe('other');
      });

      it('should preserve and follow an earlier login when the queued credentials are refused', async () => {
        refreshTokens.clear();
        renderProvider();
        await waitFor(() => expect(appMember?.isLoggedIn).toBe(false));
        await startChangeInOtherTab();
        const refused = new AxiosError('Invalid credentials', undefined, undefined, undefined, {
          status: 400,
        } as AxiosResponse);
        axiosPost.mockRejectedValueOnce(refused);
        const login = appMember!
          .passwordLogin({ username: 'other', password: 'wrong' })
          .catch((error: unknown) => error);
        createSession('member');
        sendFromOtherTab('member');
        await act(async () => {
          await vi.advanceTimersByTimeAsync(100);
        });

        finishChange();
        expect(await login).toBe(refused);

        await waitFor(() => expect(appMember?.appMemberInfo?.sub).toBe('member'));
        expect(refreshTokens.get(cookie!)).toBe('member');
      });

      it('should resume refreshing the existing session after a queued login is refused', async () => {
        await openApp();
        const previousCookie = cookie;
        await startChangeInOtherTab();
        const refused = new AxiosError('Invalid credentials', undefined, undefined, undefined, {
          status: 400,
        } as AxiosResponse);
        axiosPost.mockRejectedValueOnce(refused);
        const login = appMember!
          .passwordLogin({ username: 'other', password: 'wrong' })
          .catch((error: unknown) => error);
        await waitForTokenRefresh();

        finishChange();
        expect(await login).toBe(refused);

        await waitFor(() => expect(cookie).not.toBe(previousCookie));
        expect(appMember?.appMemberInfo?.sub).toBe('member');
        expect(refreshTokens.get(cookie!)).toBe('member');
      });

      it('should wait with a token refresh until the other tab has changed the session', async () => {
        await openApp();
        axiosPost.mockClear();
        await startChangeInOtherTab();
        await waitForTokenRefresh();
        expect(axiosPost).not.toHaveBeenCalled();

        finishChange();

        await waitFor(() => expect(axiosPost).toHaveBeenCalledTimes(1));
        expect(appMember?.isLoggedIn).toBe(true);
      });
    });

    it('should revoke the session on logout after another tab refreshed it', async () => {
      await openApp();
      refreshInOtherTab();

      await act(() => appMember!.logout());

      expect([...refreshTokens.values()]).toStrictEqual([]);
    });

    it('should revoke the session on logout if the browser rejects the cookie', async () => {
      await openApp();
      acceptsCookies = false;
      cookie = null;

      await act(() => appMember!.logout());

      expect([...refreshTokens.values()]).toStrictEqual([]);
    });

    it('should keep another member cookie if checking its owner fails during logout', async () => {
      await openApp();
      createSession('other');
      axiosPost.mockRejectedValueOnce(new AxiosError('Network Error'));

      await act(() => appMember!.logout());

      expect(refreshTokens.get(cookie!)).toBe('other');
    });

    it('should leave the session of another app member who signed in in another tab on logout', async () => {
      await openApp();
      createSession('other');

      await act(() => appMember!.logout());

      expect([...refreshTokens.values()]).toStrictEqual(['other']);
      expect(refreshTokens.get(cookie!)).toBe('other');
    });
  });

  it('should ignore malformed request URLs in the authorization interceptor', async () => {
    renderProvider();

    await waitFor(() => expect(appMember).toBeTruthy());

    await act(async () => {
      await appMember?.passwordLogin({ username: 'test@example.com', password: 'password' });
    });

    await waitFor(() => expect(requestInterceptor).toBeTruthy());

    const emptyUrlConfig = { headers: {}, url: '' } as InternalAxiosRequestConfig;
    expect(requestInterceptor?.(emptyUrlConfig)).toBe(emptyUrlConfig);
    expect(emptyUrlConfig.headers).toStrictEqual({});

    const apiConfig = {
      headers: new AxiosHeaders(),
      url: 'https://appsemble.app/api/apps/42/resources/course/3772',
    } as InternalAxiosRequestConfig;
    expect(requestInterceptor?.(apiConfig)).toBe(apiConfig);
    expect(apiConfig.headers.get('authorization')).toBe(`Bearer ${accessToken}`);

    const explicitConfig = {
      headers: new AxiosHeaders({ Authorization: 'Bearer another-token' }),
      url: 'https://appsemble.app/api/apps/42/members/current',
    } as InternalAxiosRequestConfig;
    expect(requestInterceptor?.(explicitConfig)).toBe(explicitConfig);
    expect(explicitConfig.headers.get('authorization')).toBe('Bearer another-token');
  });
});
