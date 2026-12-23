import { type AppRole, getRouteSegment } from '@appsemble/lang-sdk';
import {
  deleteMemberCache,
  guestCacheName,
  holdCache,
  identifyCacheClient,
  startMemberCache,
} from '@appsemble/service-worker/memberCache.js';
import { type AppMemberGroup, type AppMemberInfo } from '@appsemble/types';
import { noop } from '@appsemble/utils';
import { setUser as setSentryUser } from '@sentry/browser';
import axios, { type InternalAxiosRequestConfig } from 'axios';
import { jwtDecode } from 'jwt-decode';
import { type ComponentChildren, createContext, type VNode } from 'preact';
import { type MutableRefObject } from 'preact/compat';
import {
  type Dispatch,
  type StateUpdater,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'preact/hooks';
import { useLocation, useParams } from 'wouter-preact';

import { messages } from './messages.js';
import { useIntl } from '../IntlProvider/index.js';
import { Loader } from '../Loader/index.js';
import { useMessages } from '../MessagesProvider/index.js';
import { clearAccountLinkingState, loadAccountLinkingState } from '../../utils/accountLinking.js';
import { oauth2Scope } from '../../utils/constants.js';
import { ActionOwnerAbortError } from '../../utils/makeActions.js';
import { apiUrl, appId } from '../../utils/settings.js';
import { getGrantTotpChallenge } from '../../utils/totp.js';
import { useAppDefinition } from '../AppDefinitionProvider/index.js';
import { useAppMessages } from '../AppMessagesProvider/index.js';

interface JwtPayload {
  exp: number;
  iat: number;
  scopes: string;
  sub: string;
  iss: string;
}

const initialState: LoginState = {
  isLoggedIn: false,
  appMemberRoles: [],
  appMemberGroups: [],
  totpPending: null,
};
const apiOrigin = new URL(apiUrl).origin;

type SessionChange =
  | { action: 'login'; memberId: string; explicit: boolean }
  | { action: 'logout'; memberId: string | null };

const sessionChannel = new BroadcastChannel('appsemble-session');

function announceSession(change: SessionChange): void {
  // eslint-disable-next-line unicorn/require-post-message-target-origin
  sessionChannel.postMessage(change);
}

/**
 * Update the cache of the app member. A failure doesn't affect the session.
 *
 * @param update The update to run.
 */
async function updateMemberCache(update: () => Promise<void>): Promise<void> {
  if (!('caches' in window) || !navigator.locks) {
    return;
  }
  try {
    await update();
  } catch {
    // Browsers that refuse access to the cache storage don't cache any responses either.
  }
}

function isApiRequest(config: InternalAxiosRequestConfig): boolean {
  try {
    return new URL(axios.getUri(config)).origin === apiOrigin;
  } catch {
    return false;
  }
}

// The session cookies belong to the Appsemble API. Other origins may reject credentialed requests,
// for example when they allow any origin.
axios.interceptors.request.use((config) =>
  isApiRequest(config) ? { ...config, withCredentials: config.withCredentials ?? true } : config,
);

interface PasswordLoginParams {
  username: string;
  password: string;
  redirect?: string;
}

interface AuthorizationCodeLoginParams {
  code: string;
  redirect_uri: string;

  /**
   * The app page the OAuth2 login was started from, if any.
   */
  redirect?: string;
}

interface DemoLoginParams {
  appMemberId?: string;
  appRole?: string;
}

interface TotpPendingState {
  /**
   * When the pending TOTP token expires, in milliseconds since the epoch.
   */
  expires: number;
  redirect?: string;

  /**
   * Settle the login waiting for this TOTP step. Only the first call has an effect.
   */
  settle: (completed: boolean) => void;

  /**
   * The signal of the auth request this TOTP step belongs to. Once a newer request replaces it, such
   * as a logout or another login, the step may no longer result in a session.
   */
  signal: AbortSignal;
  totpEnabled: boolean;

  /**
   * The pending TOTP token proving the first authentication factor has been verified.
   */
  totpToken: string;
}

interface LoginState {
  isLoggedIn: boolean;
  appMemberRoles: AppRole[];
  appMemberGroups: AppMemberGroup[];
  totpPending: TotpPendingState | null;
}

interface AppMemberContext extends LoginState {
  passwordLogin: (params: PasswordLoginParams) => Promise<void>;
  authorizationCodeLogin: (params: AuthorizationCodeLoginParams) => Promise<void>;
  demoLogin: (props: DemoLoginParams) => Promise<void>;
  totpLogin: (token: string, setup?: boolean) => Promise<void>;
  cancelTotpLogin: () => void;
  logout: () => Promise<void>;
  appMemberInfo: AppMemberInfo;
  appMemberInfoRef: MutableRefObject<AppMemberInfo>;
  setAppMemberInfo: Dispatch<AppMemberInfo>;
  addAppMemberGroup: (group: AppMemberGroup) => void;
  appMemberSelectedGroup: AppMemberGroup;
  setAppMemberSelectedGroup: Dispatch<StateUpdater<AppMemberGroup>>;
}

interface AppMemberProviderProps {
  readonly children: ComponentChildren;
}

/**
 * A successful OAuth2 token response.
 */
interface TokenResponse {
  /**
   * A bearer access token.
   */
  access_token: string;

  /**
   * A refresh token for renewing the current app member session.
   */
  refresh_token?: string;
}

/**
 * Request tokens for the session of the app member.
 *
 * @param grantType The grant type to authenticate with
 * @param params Additional parameters, which depend on the grant type.
 * @param signal The signal to abort the request with.
 * @returns The tokens.
 */
async function requestToken(
  grantType: string,
  params: Record<string, string>,
  signal?: AbortSignal,
): Promise<TokenResponse> {
  const { data } = await axios.post<TokenResponse>(
    `${apiUrl}/apps/${appId}/auth/oauth2/token`,
    new URLSearchParams({
      client_id: `app:${appId}`,
      grant_type: grantType,
      scope: oauth2Scope,
      ...params,
    }),
    { signal },
  );
  return data;
}

// @ts-expect-error 2322 null is not assignable to type (strictNullChecks)
const Context = createContext<AppMemberContext>(null);

/**
 * Check whether the server refused a session, as opposed to being temporarily unavailable.
 *
 * @param error The error of a session request.
 * @returns Whether the session was refused.
 */
function isSessionRefused(error: unknown): boolean {
  const status = axios.isAxiosError(error) ? error.response?.status : undefined;
  return status != null && [400, 401, 403, 404].includes(status);
}

function getTokenMemberId({ access_token: accessToken }: TokenResponse): string {
  return jwtDecode<JwtPayload>(accessToken).sub;
}

/**
 * Make a change to the session all tabs share, one at a time.
 *
 * Every change replaces the cookie of the session, and most spend the refresh token it holds.
 * Authentication on app origins without Web Locks uses the session cookie or in-memory token.
 *
 * @param change The change to make. It may not wait for another change.
 * @returns The result of the change.
 */
function withSessionLock<T>(change: () => Promise<T>): Promise<T> {
  return navigator.locks
    ? (navigator.locks.request('appsemble-session', change) as Promise<T>)
    : change();
}

/**
 * Refresh the session all tabs share.
 *
 * Every refresh replaces the refresh token, so the one this tab holds is outdated once another tab
 * refreshed the session. The cookie always holds the latest one.
 *
 * @param refreshToken The refresh token this tab holds, for browsers that reject the cookie.
 * @param signal The signal to abort the requests with.
 * @returns The new tokens. They belong to someone else if another app member signed in meanwhile.
 */
async function refreshSession(
  refreshToken: string | undefined,
  signal: AbortSignal,
): Promise<TokenResponse> {
  try {
    return await requestToken('refresh_token', {}, signal);
  } catch (error: unknown) {
    if (!refreshToken || !isSessionRefused(error)) {
      throw error;
    }
    return requestToken('refresh_token', { refresh_token: refreshToken }, signal);
  }
}

/**
 * Revoke a session on the server and clear its cookies while holding the session lock.
 *
 * @param refreshToken The refresh token of the session. By default the cookie determines it.
 * @param memberId The app member the session belongs to, if other tabs may have refreshed it.
 * @returns The member of another session if its cookie was left intact.
 */
async function revokeSession(
  refreshToken?: string,
  memberId?: string,
): Promise<string | undefined> {
  let latestRefreshToken = refreshToken;
  let withCredentials = true;
  let otherMember: string | undefined;
  if (memberId) {
    try {
      const tokens = await requestToken('refresh_token', {});
      if (getTokenMemberId(tokens) === memberId) {
        latestRefreshToken = tokens.refresh_token;
      } else {
        // Another app member signed in in another tab. They keep their cookie.
        otherMember = getTokenMemberId(tokens);
        withCredentials = false;
      }
    } catch (error: unknown) {
      // A temporary failure does not establish who the cookie belongs to.
      if (!isSessionRefused(error)) {
        withCredentials = false;
      }
    }
  }
  try {
    await axios.post(
      `${apiUrl}/apps/${appId}/auth/oauth2/token`,
      new URLSearchParams({
        client_id: `app:${appId}`,
        grant_type: 'revoke_token',
        ...(latestRefreshToken ? { refresh_token: latestRefreshToken } : {}),
      }),
      { withCredentials },
    );
  } catch {
    // Do nothing
  }
  return otherMember;
}

export function AppMemberProvider({ children }: AppMemberProviderProps): VNode {
  const { definition } = useAppDefinition();
  // If there is no security definition, don’t even bother going into the loading state.
  const [isLoading, setIsLoading] = useState(Boolean(definition.security));
  const [state, setState] = useState(initialState);

  const [pathname, navigate] = useLocation();
  const isOAuth2Callback = /(^|\/)Callback$/.test(pathname);
  const { lang } = useParams<{ lang: string }>();
  const { getAppMessage } = useAppMessages();
  const { formatMessage } = useIntl();
  const push = useMessages();

  // @ts-expect-error 2345 argument of type is not assignable to parameter of type
  // (strictNullChecks)
  const [appMemberInfo, setAppMemberInfo] = useState<AppMemberInfo>(null);
  const [appMemberSelectedGroup, setAppMemberSelectedGroup] = useState<AppMemberGroup>(
    // @ts-expect-error 2345 argument of type is not assignable to parameter of type
    // (strictNullChecks)
    JSON.parse(sessionStorage.getItem(`appsemble-group-${appId}-appMemberSelectedGroup`)),
  );

  const [exp, setExp] = useState(null);
  const [refreshRetry, setRefreshRetry] = useState(0);
  const authorizationRef = useRef<string | null>(null);

  const appMemberInfoRef = useRef(appMemberInfo);
  const authControllerRef = useRef(new AbortController());
  const refreshTokenRef = useRef<string | undefined>(undefined);
  const tokenMemberIdRef = useRef<string | undefined>(undefined);
  const loginPendingRef = useRef<{
    signal: AbortSignal;
    explicit: boolean;
    hasTokens: boolean;
  } | null>(null);
  const pendingSessionChangeRef = useRef<'login' | 'logout' | undefined>(undefined);
  const endedMemberRef = useRef<{ memberId: string | null } | undefined>(undefined);
  const refreshDeferredRef = useRef(false);
  const cacheReadyRef = useRef(Promise.resolve());
  appMemberInfoRef.current = appMemberInfo;

  const isEndedMember = useCallback((memberId: string) => {
    const ended = endedMemberRef.current;
    return ended != null && (ended.memberId == null || ended.memberId === memberId);
  }, []);

  /**
   * Abort the current auth request, so a new one can replace it.
   *
   * @returns The signal of the new auth request.
   */
  const replaceAuthRequest = useCallback(() => {
    authControllerRef.current.abort();
    authControllerRef.current = new AbortController();
    return authControllerRef.current.signal;
  }, []);

  /**
   * Reset everything to its initial state for a logged out user.
   *
   * @param preserveLogin Whether to keep the tokens and challenge of a pending explicit login.
   */
  const resetSessionState = useCallback((preserveLogin = false) => {
    setSentryUser(null);
    if (!preserveLogin || !loginPendingRef.current?.hasTokens) {
      setExp(null);
      authorizationRef.current = null;
      refreshTokenRef.current = undefined;
      tokenMemberIdRef.current = undefined;
    }
    setState((prev) =>
      preserveLogin ? { ...initialState, totpPending: prev.totpPending } : initialState,
    );
    // @ts-expect-error 2345 argument of type is not assignable to parameter of type
    // (strictNullChecks)
    setAppMemberInfo(null);
    // @ts-expect-error 2345 argument of type is not assignable to parameter of type
    // (strictNullChecks)
    setAppMemberSelectedGroup(null);
  }, []);

  /**
   * Clear the current app member session from both client state and server cookies.
   */
  const logout = useCallback(
    async (notifyUnknown = true) => {
      const refreshToken = refreshTokenRef.current;
      const shownMemberId = appMemberInfoRef.current?.sub;
      const memberId = tokenMemberIdRef.current ?? shownMemberId;
      const signal = replaceAuthRequest();
      if (memberId || notifyUnknown) {
        endedMemberRef.current = { memberId: memberId ?? null };
      }
      // This is queued first, so it can't revoke the session of a login that starts later.
      const revoked = withSessionLock(async () => {
        const otherMember = await revokeSession(refreshToken, memberId);
        if (otherMember) {
          announceSession({
            action: 'login',
            memberId: otherMember,
            explicit: false,
          });
        } else if (memberId || notifyUnknown) {
          announceSession({
            action: 'logout',
            memberId: memberId ?? null,
          });
        }
      });
      // The responses of the app member are gone before the app is shown to a guest. This doesn't wait
      // for changes to the session, as those depend on the network.
      await updateMemberCache(() =>
        deleteMemberCache(...[memberId, shownMemberId].filter((id): id is string => id != null)),
      );
      if (!signal.aborted) {
        resetSessionState();
      }
      await revoked;
    },
    [replaceAuthRequest, resetSessionState],
  );

  /**
   * Use tokens for the requests of this tab.
   *
   * @param tokens The tokens to use.
   * @param signal The auth request that received the tokens.
   * @returns The authorization header.
   */
  const acceptTokens = useCallback(
    (
      { access_token: accessToken, refresh_token: refreshToken }: TokenResponse,
      signal: AbortSignal,
    ) => {
      if (loginPendingRef.current?.signal === signal) {
        loginPendingRef.current.hasTokens = true;
      }
      const auth = `Bearer ${accessToken}`;
      const payload = jwtDecode<JwtPayload>(accessToken);
      tokenMemberIdRef.current = payload.sub;
      authorizationRef.current = auth;
      if (refreshToken) {
        refreshTokenRef.current = refreshToken;
      }
      // @ts-expect-error 2345 argument of type is not assignable to parameter of type
      // (strictNullChecks)
      setExp(payload.exp);
      return auth;
    },
    [],
  );

  const hydrateAuthenticatedState = useCallback(
    async (
      signal: AbortSignal,
      auth: string,
      { redirect, settle }: Partial<Pick<TotpPendingState, 'redirect' | 'settle'>>,
      explicit: boolean,
    ) => {
      const config = { headers: { authorization: auth }, signal };
      const linking = loadAccountLinkingState();
      if (linking) {
        await axios.post(
          `${apiUrl}/api/apps/${appId}/members/current/link`,
          {
            externalId: linking.externalId,
            secret: linking.secret,
            email: linking.email,
          },
          config,
        );
      }

      const { data: appMember } = await axios.get<AppMemberInfo>(
        `${apiUrl}/api/apps/${appId}/members/current`,
        config,
      );

      let appMemberGroups: AppMemberGroup[] = [];
      try {
        const { data } = await axios.get<AppMemberGroup[]>(
          `${apiUrl}/api/apps/${appId}/members/current/groups`,
          config,
        );
        appMemberGroups = data;
      } catch {
        // Do nothing
      }

      // The responses of a previous app member are gone before the app shows this session.
      await cacheReadyRef.current;
      await updateMemberCache(() => startMemberCache(appMember.sub));

      if (signal.aborted) {
        await updateMemberCache(async () => {
          await deleteMemberCache(appMember.sub);
          await holdCache(guestCacheName);
        });
        return false;
      }

      setSentryUser({ id: appMember.sub });
      setAppMemberInfo(appMember);
      setState({
        isLoggedIn: true,
        appMemberRoles: appMember.roles ?? [],
        appMemberGroups,
        totpPending: null,
      });
      if (explicit) {
        endedMemberRef.current = undefined;
      }
      announceSession({
        action: 'login',
        memberId: appMember.sub,
        explicit,
      });
      // The state update is queued first, so whatever waits for this login sees the session.
      settle?.(true);
      clearAccountLinkingState();

      if (redirect) {
        navigate(redirect);
      }
      return true;
    },
    [navigate],
  );

  /**
   * Conveniently fetch an access token.
   *
   * @param grantType The grant type to authenticate with
   * @param params Additional parameters, which depend on the grant type.
   * @param signal The signal of the auth request.
   * @returns The authorization header, false for an ended session, or a promise for the TOTP step.
   */
  const fetchToken = useCallback(
    async (grantType: string, params: Record<string, string>, signal: AbortSignal) => {
      try {
        const tokens = await requestToken(grantType, params, signal);
        if (signal.aborted) {
          return false;
        }
        if (grantType === 'refresh_token' && isEndedMember(getTokenMemberId(tokens))) {
          resetSessionState();
          return false;
        }
        return acceptTokens(tokens, signal);
      } catch (error: unknown) {
        const challenge = getGrantTotpChallenge(error);
        if (!challenge) {
          throw error;
        }
        // The lifetime is added to the local time, because the clocks of the server and the client
        // may differ.
        const { exp: tokenExp, iat } = jwtDecode<JwtPayload>(challenge.totpToken);
        const expires = Date.now() + (tokenExp - iat) * 1000;
        const completed = new Promise<boolean>((settle) => {
          // The credentials check out, but no session exists yet. The pending token is what proves
          // that first step to the TOTP endpoints. The redirect is carried along, so completing the
          // second factor still lands on the page the login was started from.
          setState((prev) => ({
            ...prev,
            totpPending: {
              expires,
              redirect: params.redirect,
              settle,
              signal,
              totpEnabled: challenge.totpEnabled,
              totpToken: challenge.totpToken,
            },
          }));
        });
        return { completed };
      }
    },
    [acceptTokens, isEndedMember, resetSessionState],
  );

  /**
   * Fetch an access token and the app member info or log out if any step fails.
   *
   * @param grantType The grant type to authenticate with
   * @param params Additional parameters, which depend on the grant type.
   * @returns Whether this login resulted in a session.
   */
  const login = useCallback(
    // eslint-disable-next-line @typescript-eslint/no-empty-object-type
    async <P extends {}>(grantType: string, params: P) => {
      const signal = replaceAuthRequest();
      loginPendingRef.current = {
        signal,
        explicit: grantType !== 'refresh_token',
        hasTokens: false,
      };
      let issuedTokens = false;
      let completed = false;

      try {
        const result = await withSessionLock(async () => {
          const auth = await fetchToken(grantType, params as Record<string, string>, signal);
          if (typeof auth === 'string') {
            issuedTokens = true;
            return hydrateAuthenticatedState(signal, auth, params, grantType !== 'refresh_token');
          }
          return auth;
        });
        // Other tabs don't wait for the app member to complete the TOTP step.
        completed = typeof result === 'boolean' ? result : await result.completed;
        return completed;
      } catch (error: unknown) {
        if (signal.aborted) {
          return false;
        }
        // Invalid credentials do not refuse a session which another tab has already created.
        if (grantType !== 'refresh_token' && !issuedTokens) {
          setState((prev) => ({ ...prev, totpPending: null }));
          throw error;
        }
        if (isSessionRefused(error)) {
          await logout(false);
          throw error;
        }
        const refreshToken = refreshTokenRef.current;
        const memberId = tokenMemberIdRef.current;
        resetSessionState();
        // A session that can't be resumed at the moment is resumed later, but a login that fails
        // halfway isn't.
        if (refreshToken && grantType !== 'refresh_token') {
          await withSessionLock(() => revokeSession(refreshToken, memberId));
        }
        throw error;
      } finally {
        if (loginPendingRef.current?.signal === signal) {
          loginPendingRef.current = null;
          if (!completed) {
            if (pendingSessionChangeRef.current === 'logout') {
              resetSessionState();
            } else if (pendingSessionChangeRef.current === 'login') {
              setIsLoading(true);
            } else if (refreshDeferredRef.current) {
              setRefreshRetry((value) => value + 1);
            }
          }
          pendingSessionChangeRef.current = undefined;
          refreshDeferredRef.current = false;
        }
      }
    },
    [fetchToken, hydrateAuthenticatedState, logout, replaceAuthRequest, resetSessionState],
  );

  /**
   * Login using the discouraged password grant type.
   *
   * This resolves only once there is a session. A login which ends without one and without an error,
   * such as a cancelled TOTP step, stops the action chain it was started from.
   *
   * @param credentials The username and password.
   */
  const passwordLogin = useCallback(
    async (credentials: PasswordLoginParams) => {
      if (!(await login('password', credentials))) {
        throw new ActionOwnerAbortError();
      }
    },
    [login],
  );

  /**
   * Login using an OAuth2 authorization code.
   *
   * @param credentials The authorization code and redirect uri.
   */
  const authorizationCodeLogin = useCallback(
    async (credentials: AuthorizationCodeLoginParams) => {
      await login('authorization_code', credentials);
    },
    [login],
  );

  /**
   * Login using demo app functionality.
   *
   * @param appMemberId The app member to log in as.
   */
  const demoLogin = useCallback(
    async ({ appMemberId, appRole }: DemoLoginParams) => {
      await logout();
      await login('urn:ietf:params:oauth:grant-type:demo-login', {
        appMemberId,
        appRole,
      });
    },
    [login, logout],
  );

  /**
   * Cancel pending TOTP verification and return to the login page.
   */
  const cancelTotpLogin = useCallback(() => {
    if (appMemberInfoRef.current || refreshTokenRef.current) {
      logout();
    } else {
      replaceAuthRequest();
    }
    resetSessionState();
    const redirect =
      state.totpPending?.redirect ?? new URLSearchParams(window.location.search).get('redirect');
    navigate(
      `/${lang}/${getRouteSegment('Login', getAppMessage)}${
        redirect ? `?${new URLSearchParams({ redirect })}` : ''
      }`,
      { replace: true },
    );
  }, [
    getAppMessage,
    lang,
    logout,
    navigate,
    replaceAuthRequest,
    resetSessionState,
    state.totpPending,
  ]);

  const totpLogin = useCallback(
    async (token: string, setup = false) => {
      const { totpPending } = state;
      if (!totpPending) {
        throw new Error('No TOTP verification pending');
      }
      const { signal, totpToken } = totpPending;

      await withSessionLock(async () => {
        if (signal.aborted) {
          return;
        }
        // Verification creates the session and sets its cookie, so the request and loading the
        // session share the same lock.
        const { data } = await axios.post<TokenResponse>(
          `${apiUrl}/api/apps/${appId}/auth/totp/${setup ? 'verify-setup' : 'verify'}`,
          { token, totpToken },
        );
        if (signal.aborted) {
          await revokeSession(data.refresh_token);
          return;
        }
        const auth = acceptTokens(data, signal);
        try {
          await hydrateAuthenticatedState(signal, auth, totpPending, true);
        } catch (error: unknown) {
          if (signal.aborted) {
            return;
          }
          // The code and the pending token are spent, so the step can't be retried.
          cancelTotpLogin();
          throw error;
        }
      });
    },
    [acceptTokens, cancelTotpLogin, hydrateAuthenticatedState, state],
  );

  // However the TOTP step ends, the login waiting for it must not be left hanging.
  useEffect(() => () => state.totpPending?.settle(false), [state.totpPending]);

  useEffect(() => {
    if (!state.totpPending) {
      return;
    }
    const timeoutId = setTimeout(() => {
      cancelTotpLogin();
      // The app member may be away when the step expires, so the message stays until dismissed.
      push({ body: formatMessage(messages.totpExpired), color: 'warning', dismissable: true });
    }, state.totpPending.expires - Date.now());
    return () => clearTimeout(timeoutId);
  }, [cancelTotpLogin, formatMessage, push, state.totpPending]);

  const addAppMemberGroup: (group: AppMemberGroup) => void = useCallback((group) => {
    setState(({ appMemberGroups, ...oldState }) => {
      const newGroups = [...appMemberGroups];

      if (!newGroups.some((g) => g.id === group.id)) {
        newGroups.push(group);
      }

      return {
        ...oldState,
        appMemberGroups: newGroups,
      };
    });
  }, []);

  // Initialize the login session.
  useEffect(() => {
    // If the app doesn’t have a security definition, don’t even bother initializing anything.
    if (!definition.security || !isLoading) {
      return;
    }

    if (isOAuth2Callback) {
      setIsLoading(false);
      return;
    }

    // Try to resume the session from the refresh token cookie.
    login('refresh_token', {})
      .catch(() => {
        // Do nothing. `login` already resets the local session state on failure.
      })
      .finally(() => setIsLoading(false));
  }, [definition, isLoading, isOAuth2Callback, login]);

  /**
   * Refresh the session, or follow it if someone else signed in or out in another tab.
   */
  const refresh = useCallback(async () => {
    if (loginPendingRef.current && !loginPendingRef.current.signal.aborted) {
      refreshDeferredRef.current = true;
      return;
    }
    const signal = replaceAuthRequest();
    try {
      const tokens = await withSessionLock(() => refreshSession(refreshTokenRef.current, signal));
      if (signal.aborted) {
        return;
      }
      const memberId = getTokenMemberId(tokens);
      if (isEndedMember(memberId)) {
        resetSessionState();
        return;
      }
      if (memberId === appMemberInfoRef.current?.sub) {
        acceptTokens(tokens, signal);
        return;
      }
      // Another app member signed in in another tab. Load their session as if the app is opened.
      resetSessionState();
      setIsLoading(true);
    } catch (error: unknown) {
      if (signal.aborted || !appMemberInfoRef.current) {
        return;
      }
      // If refreshing the session fails for any reason, log out the user. The session itself only
      // ends if the server refused it.
      if (isSessionRefused(error)) {
        logout();
      } else {
        resetSessionState();
      }
    }
  }, [acceptTokens, isEndedMember, logout, replaceAuthRequest, resetSessionState]);

  // Handle refreshing access tokens
  useEffect(() => {
    // Don’t start the refresh token loop until an access token expiration is known.
    if (exp == null) {
      return;
    }

    // `exp` is in seconds
    // 300 seconds equals 5 minutes
    // (exp - 300) * 1000 equals the expiration minus 5 minutes in milliseconds
    // Date.now() returns the date in milliseconds
    // timeout is how many milliseconds until the refresh token is almost expired. At this point,
    // start a token refresh.
    const timeout = (exp - 300) * 1000 - Date.now();

    const timeoutId = setTimeout(refresh, timeout);
    return () => {
      // If a new timeout is registered, clear the old one.
      clearTimeout(timeoutId);
    };
  }, [exp, refresh, refreshRetry]);

  // All tabs show the app to whoever signed in last.
  useEffect(() => {
    // The OAuth2 callback starts a session of its own.
    if (!definition.security || isOAuth2Callback) {
      return;
    }
    const onMessage = ({ data }: MessageEvent<SessionChange>): void => {
      const currentMember = appMemberInfoRef.current?.sub ?? tokenMemberIdRef.current;
      const loginPending = loginPendingRef.current && !loginPendingRef.current.signal.aborted;
      if (data.action === 'logout') {
        if (data.memberId && currentMember && data.memberId !== currentMember) {
          return;
        }
        endedMemberRef.current = { memberId: data.memberId };
        if (loginPending && loginPendingRef.current?.explicit) {
          pendingSessionChangeRef.current = 'logout';
          resetSessionState(true);
        } else {
          replaceAuthRequest();
          resetSessionState();
        }
        return;
      }
      if (isEndedMember(data.memberId)) {
        if (!data.explicit) {
          return;
        }
        endedMemberRef.current = undefined;
      }
      if (data.memberId !== currentMember) {
        if (loginPending) {
          pendingSessionChangeRef.current = 'login';
        } else {
          refresh();
        }
      }
    };
    sessionChannel.addEventListener('message', onMessage);
    return () => sessionChannel.removeEventListener('message', onMessage);
  }, [definition, isEndedMember, isOAuth2Callback, refresh, replaceAuthRequest, resetSessionState]);

  // The worker supplies its client id so it can identify the tab's lock independently of the
  // browser's Web Locks client id.
  useEffect(() => {
    const workers = navigator.serviceWorker;
    if (!workers) {
      return;
    }
    let registrationPort: MessagePort | undefined;
    function identify(): void {
      registrationPort?.close();
      const { controller } = workers;
      if (!controller) {
        return;
      }
      const { port1, port2 } = new MessageChannel();
      registrationPort = port1;
      cacheReadyRef.current = new Promise<void>((resolve) => {
        // A worker that does not answer cannot delay logging in indefinitely.
        const timeout = setTimeout(resolve, 1000);
        port1.onmessage = ({ data: clientId }: MessageEvent<string>) => {
          clearTimeout(timeout);
          port1.close();
          updateMemberCache(() => identifyCacheClient(clientId)).then(resolve);
        };
        controller.postMessage({ type: 'appsemble.cache-client' }, [port2]);
      }).catch(noop);
    }
    workers.addEventListener('controllerchange', identify);
    identify();
    return () => {
      registrationPort?.close();
      workers.removeEventListener('controllerchange', identify);
    };
  }, []);

  // A signed in app member holds their own cache before the app shows their session. A guest only
  // holds theirs once the app shows nothing of an app member.
  useEffect(() => {
    if (!isLoading && !appMemberInfo) {
      updateMemberCache(() => holdCache(guestCacheName));
    }
  }, [appMemberInfo, isLoading]);

  useEffect(() => {
    const interceptor = axios.interceptors.request.use((config) => {
      const authorization = authorizationRef.current;
      // Only assign the authorization header to requests made to the Appsemble API.
      if (authorization && isApiRequest(config) && !config.headers.has('authorization')) {
        Object.assign(config.headers, { authorization });
      }
      return config;
    });
    return () => axios.interceptors.request.eject(interceptor);
  }, []);

  // The value is memoized to prevent unnecessary rerenders.
  const value = useMemo(
    () => ({
      authorizationCodeLogin,
      passwordLogin,
      demoLogin,
      totpLogin,
      cancelTotpLogin,
      logout,
      addAppMemberGroup,
      setAppMemberInfo,
      appMemberInfo,
      appMemberInfoRef,
      appMemberSelectedGroup,
      setAppMemberSelectedGroup,
      ...state,
    }),
    [
      authorizationCodeLogin,
      passwordLogin,
      demoLogin,
      totpLogin,
      cancelTotpLogin,
      logout,
      addAppMemberGroup,
      appMemberInfo,
      state,
      appMemberSelectedGroup,
      setAppMemberSelectedGroup,
    ],
  );

  // If security hasn’t been initialized yet, show a loader instead of the children. This prevents
  // children from crashing when the context is still undefined.
  if (isLoading) {
    return <Loader />;
  }

  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useAppMember(): AppMemberContext {
  return useContext(Context);
}
