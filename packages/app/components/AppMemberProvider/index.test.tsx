import { act, render, screen, waitFor } from '@testing-library/preact';
import {
  AxiosError,
  AxiosHeaders,
  type AxiosResponse,
  type InternalAxiosRequestConfig,
} from 'axios';
import { type VNode } from 'preact';
import makeServiceWorkerEnv from 'service-worker-mock';
import { Route } from 'wouter-preact';
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest';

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

    await act(() => appMember!.completeTotpLogin({ access_token: accessToken } as never));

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
    request.mockImplementation((url: string) =>
      url.endsWith(path) && !respond.length
        ? new Promise((resolve) => {
            respond.push(() => resolve(getResponse(url)));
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

    await act(() => appMember!.completeTotpLogin({ access_token: accessToken } as never));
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
      const completed = appMember!.completeTotpLogin({
        access_token: accessToken,
      } as never);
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

  it('should keep a newer login if loading the session of an ended TOTP step fails', async () => {
    const ended = await startActionLogin();
    let fail: (error: Error) => void;
    axiosGet.mockReturnValueOnce(
      new Promise((resolve, reject) => {
        fail = reject;
      }),
    );

    await act(async () => {
      const completed = appMember!.completeTotpLogin({ access_token: accessToken });
      appMember!.cancelTotpLogin();
      axiosPost.mockResolvedValue({ data: { access_token: accessToken } });
      await appMember!.authorizationCodeLogin({ code: 'code', redirect_uri: 'uri' });
      fail!(new Error('Failed to load the app member'));
      await expect(completed).rejects.toThrow('Failed to load the app member');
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

    beforeEach(() => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const env = makeServiceWorkerEnv() as unknown as typeof globalThis;
      vi.stubGlobal('Request', env.Request);
      vi.stubGlobal('Response', env.Response);
      vi.stubGlobal('caches', env.caches);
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
    });

    it('should delete the responses of the previous app member before showing the next session', async () => {
      await caches.open('appsemble-member-previous');

      await openApp();

      expect(await caches.has('appsemble-member-previous')).toBe(false);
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

    it('should show the session of another app member who signed in in another tab', async () => {
      await openApp();
      createSession('other');

      await waitForTokenRefresh();

      await waitFor(() => expect(appMember?.appMemberInfo?.sub).toBe('other'));
      expect(await caches.has(memberCache)).toBe(false);
    });

    it('should keep a newer login if a token refresh fails afterwards', async () => {
      await openApp();
      let failRefresh: () => void;
      axiosPost.mockReturnValueOnce(
        new Promise((resolve, reject) => {
          failRefresh = () => reject(new AxiosError('Network Error'));
        }),
      );
      await waitForTokenRefresh();
      await act(() => appMember!.passwordLogin({ username: 'other', password: 'password' }));

      await act(async () => {
        failRefresh();
        await vi.advanceTimersByTimeAsync(100);
      });

      expect(appMember?.isLoggedIn).toBe(true);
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

      await act(() => appMember!.logout());
      await act(async () => {
        continueLogin();
        await login;
      });

      expect(appMember?.isLoggedIn).toBe(false);
      expect(await caches.keys()).toStrictEqual([]);
    });

    describe('with another tab', () => {
      let otherTab: BroadcastChannel;
      let notify: Mock;

      beforeEach(async () => {
        await openApp();
        otherTab = new BroadcastChannel('appsemble-session');
        notify = vi.fn();
        otherTab.addEventListener('message', notify);
      });

      afterEach(() => otherTab.close());

      it('should end the session when the app member signs out in the other tab', async () => {
        refreshTokens.clear();
        // eslint-disable-next-line unicorn/require-post-message-target-origin
        otherTab.postMessage(null);

        await waitFor(() => expect(appMember?.isLoggedIn).toBe(false));
      });

      it('should show the app member who signs in in the other tab', async () => {
        createSession('other');
        // eslint-disable-next-line unicorn/require-post-message-target-origin
        otherTab.postMessage(null);

        await waitFor(() => expect(appMember?.appMemberInfo?.sub).toBe('other'));
      });

      it('should notify the other tab once the session is revoked', async () => {
        let revoked = false;
        notify.mockImplementation(() => {
          revoked = !refreshTokens.size;
        });

        await act(() => appMember!.logout());

        await waitFor(() => expect(notify).toHaveBeenCalledTimes(1));
        expect(revoked).toBe(true);
      });

      it('should notify the other tab of a new app member', async () => {
        await act(() => appMember!.passwordLogin({ username: 'other', password: 'password' }));

        await waitFor(() => expect(notify).toHaveBeenCalledTimes(1));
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
      headers: {},
      url: 'https://appsemble.app/api/apps/42/resources/course/3772',
    } as InternalAxiosRequestConfig;
    expect(requestInterceptor?.(apiConfig)).toBe(apiConfig);
    expect(apiConfig.headers).toStrictEqual({ authorization: `Bearer ${accessToken}` });
  });
});
