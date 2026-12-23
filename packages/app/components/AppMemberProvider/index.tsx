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
import axios, { AxiosError, type InternalAxiosRequestConfig } from 'axios';
import equal from 'fast-deep-equal';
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
import { readStoredSession, storeSession } from '../../utils/storedSession.js';
import { getGrantTotpChallenge } from '../../utils/totp.js';
import { type SessionOwner } from '../../types.js';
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

/**
 * How long to wait before trying to reach the server again, in milliseconds.
 *
 * If only the response to a token refresh is lost, the server accepts the same refresh token again
 * for 30 seconds.
 */
const retryInterval = 15_000;

/**
 * The state of the session and the app member it concerns.
 */
export type Session =
  | { status: 'active'; memberId: string }
  // The server can't be reached to continue the session. The app member keeps using the app as the
  // device last knew them.
  | { status: 'unreachable'; memberId: string }
  // The server ended the session. The app member signs in again, or chooses to continue as a guest.
  | { status: 'refused'; memberId: string }
  // The app is used by a guest. The app member is the one who signed out, if any.
  | { status: 'signed-out'; memberId: string | null };

const guestSession: Session = { status: 'signed-out', memberId: null };

type SessionChange =
  | { action: 'login'; memberId: string; explicit: boolean }
  | { action: 'logout'; memberId: string | null; refused?: boolean };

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
  settle: (owner: SessionOwner | null) => void;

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
  session: Session;

  /**
   * Who the app is shown to. Another app member or guest is another owner.
   */
  owner: SessionOwner;
  passwordLogin: (params: PasswordLoginParams) => Promise<SessionOwner>;
  authorizationCodeLogin: (params: AuthorizationCodeLoginParams) => Promise<void>;
  demoLogin: (props: DemoLoginParams) => Promise<void>;
  totpLogin: (token: string, setup?: boolean) => Promise<void>;
  cancelTotpLogin: () => void;
  logout: () => Promise<SessionOwner | null>;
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
    // A lost response leaves time to try again while the server accepts the same refresh token.
    { signal, timeout: grantType === 'refresh_token' ? 10_000 : undefined },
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

/**
 * Check whether the server still has to be told that an app member signed out.
 *
 * @returns Whether the device remembers a sign-out.
 */
function hasStoredSignOut(): boolean {
  return readStoredSession()?.status === 'signed-out';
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
 * A sign-out the device remembers is forgotten once the server has ended the session.
 *
 * @param refreshToken The refresh token of the session. By default the cookie determines it.
 * @param memberId The app member the session belongs to, if other tabs may have refreshed it.
 * @returns The member of another session if its cookie was left intact.
 */
async function revokeSession(
  refreshToken?: string,
  memberId?: string | null,
): Promise<string | undefined> {
  let latestRefreshToken = refreshToken;
  let withCredentials = true;
  let isRevoked = true;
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
        isRevoked = false;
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
  } catch (error: unknown) {
    isRevoked &&= isSessionRefused(error);
  }
  if (isRevoked && hasStoredSignOut()) {
    storeSession(null);
  }
  return otherMember;
}

/**
 * Revoke the session of an app member who signed out while the server could not be reached.
 *
 * Signing in replaces what the device remembers, so this never revokes a newer session. The caller
 * holds the session lock.
 *
 * @param refreshToken The refresh token of the session, for browsers that reject the cookie.
 */
async function finishSignOut(refreshToken?: string): Promise<void> {
  const stored = readStoredSession();
  if (stored?.status === 'signed-out') {
    await revokeSession(refreshToken, stored.memberId);
  }
}

/**
 * Create the authorization header for an app member without an access token.
 *
 * It tells the service worker whose stored responses to use. The server only trusts tokens it
 * signed, so this one gives no access.
 *
 * @param memberId The id of the app member.
 * @returns The authorization header.
 */
function createUnsignedAuthorization(memberId: string): string {
  return `Bearer .${btoa(JSON.stringify({ sub: memberId }))}.`;
}

export function AppMemberProvider({ children }: AppMemberProviderProps): VNode {
  const { definition } = useAppDefinition();
  // If there is no security definition, don’t even bother going into the loading state.
  const [isLoading, setIsLoading] = useState(Boolean(definition.security));
  const [state, setState] = useState(initialState);
  const [session, setSessionState] = useState(guestSession);
  const [owner, setOwner] = useState<SessionOwner>({ id: 0, isActive: true });
  // Whether the session of an app member who signed out still has to be revoked.
  const [isSignOutPending, setIsSignOutPending] = useState(false);
  const hasOfflineResources = Object.values(definition.resources ?? {}).some(
    ({ offline }) => offline,
  );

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
  const authorizationExpiresRef = useRef(0);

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
  const refreshingRef = useRef<Promise<void> | null>(null);
  const endedRefreshTokenRef = useRef<string | undefined>(undefined);
  const sessionRef = useRef(session);
  const ownerRef = useRef(owner);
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

  const setSession = useCallback((newSession: Session) => {
    sessionRef.current = newSession;
    setSessionState(newSession);
  }, []);

  /**
   * Show the app to an app member or a guest.
   *
   * @param member The app member, or null for a guest.
   * @param keepOwner Whether the current owner continues as this app member.
   * @returns The owner.
   */
  const changeOwner = useCallback((member: AppMemberInfo | null, keepOwner = false) => {
    // Someone else may not be a member of the selected group.
    if (!member || (appMemberInfoRef.current && member.sub !== appMemberInfoRef.current.sub)) {
      // @ts-expect-error 2345 argument of type is not assignable to parameter of type
      // (strictNullChecks)
      setAppMemberSelectedGroup(null);
      sessionStorage.removeItem(`appsemble-group-${appId}-appMemberSelectedGroup`);
    }
    if (!keepOwner && member?.sub !== appMemberInfoRef.current?.sub) {
      ownerRef.current.isActive = false;
      ownerRef.current = { id: ownerRef.current.id + 1, isActive: true };
      setOwner(ownerRef.current);
    }
    setSentryUser(member && { id: member.sub });
    // Action chains may read this before the app is rendered again.
    // @ts-expect-error 2322 null is not assignable to type (strictNullChecks)
    appMemberInfoRef.current = member;
    // @ts-expect-error 2345 argument of type is not assignable to parameter of type
    // (strictNullChecks)
    setAppMemberInfo(member);
    return ownerRef.current;
  }, []);

  /**
   * Reset everything to its initial state for a logged out user.
   *
   * @param newSession The state of the session. By default a refused session stays refused.
   * @param preserveLogin Whether to keep the tokens and challenge of a pending explicit login.
   * @returns The owner.
   */
  const resetSessionState = useCallback(
    (newSession?: Session, preserveLogin = false) => {
      if (!preserveLogin || !loginPendingRef.current?.hasTokens) {
        setExp(null);
        authorizationRef.current = null;
        authorizationExpiresRef.current = 0;
        refreshTokenRef.current = undefined;
        tokenMemberIdRef.current = undefined;
      }
      setSession(
        newSession ?? (sessionRef.current.status === 'refused' ? sessionRef.current : guestSession),
      );
      setState((prev) =>
        preserveLogin ? { ...initialState, totpPending: prev.totpPending } : initialState,
      );
      return changeOwner(null);
    },
    [changeOwner, setSession],
  );

  /**
   * End the current app member session in both client state and on the server.
   *
   * @param newSession The state of the session from now on.
   * @param notify Whether to tell the other tabs.
   * @returns The owner who replaces the app member, or null if a newer login does.
   */
  const endSession = useCallback(
    async (newSession: Session, notify = true) => {
      const refreshToken = refreshTokenRef.current;
      const shownMemberId = appMemberInfoRef.current?.sub;
      const memberId = tokenMemberIdRef.current ?? sessionRef.current.memberId;
      const signal = replaceAuthRequest();
      endedRefreshTokenRef.current = refreshToken;
      if (notify) {
        endedMemberRef.current = { memberId };
        // The device already remembers the change, so the other tabs don't wait for the server.
        announceSession({
          action: 'logout',
          memberId,
          ...(newSession.status === 'refused' && { refused: true }),
        });
      }
      // This is queued first, so it can't revoke the session of a login that starts later.
      const revoked = withSessionLock(async () => {
        const otherMember = await revokeSession(refreshToken, memberId);
        setIsSignOutPending(hasStoredSignOut());
        if (otherMember) {
          announceSession({
            action: 'login',
            memberId: otherMember,
            explicit: false,
          });
        }
      });
      // The responses of the app member are gone before the app is shown to a guest. This doesn't wait
      // for changes to the session, as those depend on the network.
      await updateMemberCache(() =>
        deleteMemberCache(...[memberId, shownMemberId].filter((id): id is string => id != null)),
      );
      const newOwner = signal.aborted ? null : resetSessionState(newSession);
      await revoked;
      return newOwner;
    },
    [replaceAuthRequest, resetSessionState],
  );

  /**
   * Sign out the current app member, or continue as a guest after the server refused the session.
   */
  const logout = useCallback(() => {
    const memberId = tokenMemberIdRef.current ?? sessionRef.current.memberId;
    const stored = readStoredSession();
    // The device keeps remembering another app member who signed in in another tab.
    if (stored?.status !== 'active' || !memberId || stored.member.sub === memberId) {
      storeSession({ status: 'signed-out', memberId });
    }
    return endSession({ status: 'signed-out', memberId });
  }, [endSession]);

  /**
   * End the session of a login that is not completed.
   *
   * An app member who has to sign in again is still asked to.
   */
  const abandonLogin = useCallback(() => {
    if (sessionRef.current.status === 'refused') {
      return endSession(sessionRef.current);
    }
    // The session of the login replaced the one the device remembers.
    storeSession(null);
    return logout();
  }, [endSession, logout]);

  /**
   * End a session the server refused.
   *
   * The data of offline resources stays on the device, so in an app that has them, the app member is
   * asked to sign in again.
   */
  const refuseSession = useCallback(() => {
    const memberId = tokenMemberIdRef.current ?? sessionRef.current.memberId;
    const stored = readStoredSession();
    if (stored?.status === 'refused') {
      // Another tab was refused first.
      return endSession(stored, false);
    }
    let newSession: Session = { status: 'signed-out', memberId };
    if (stored?.status === 'active' && (!memberId || stored.member.sub === memberId)) {
      const refused = { status: 'refused', memberId: stored.member.sub } as const;
      newSession = hasOfflineResources ? refused : newSession;
      storeSession(hasOfflineResources ? refused : null);
    }
    // A tab that never had the session doesn't know whether the other tabs do.
    return endSession(newSession, memberId != null);
  }, [endSession, hasOfflineResources]);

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
      // The clocks of the server and the client may differ, unlike the lifetime.
      authorizationExpiresRef.current = Date.now() + (payload.exp - payload.iat) * 1000;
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

  /**
   * Show the app to an app member, and remember them for when the server can't be reached.
   *
   * @param signal The auth request which results in this session.
   * @param member The app member.
   * @param groups The groups of the app member.
   * @param status The state of the session.
   * @param explicit Whether the app member signs in, as opposed to continuing their session.
   * @returns The owner, or null if the session has been replaced or ended.
   */
  const showMember = useCallback(
    async (
      signal: AbortSignal,
      member: AppMemberInfo,
      groups: AppMemberGroup[],
      status: 'active' | 'unreachable',
      explicit: boolean,
    ) => {
      // The responses of a previous app member are gone before the app shows this session.
      await cacheReadyRef.current;
      await updateMemberCache(() => startMemberCache(member.sub));

      // Another tab may have changed the session in the meantime. Without the server, an app member
      // only continues while the device remembers them.
      const stored = readStoredSession();
      const isEnded =
        status === 'unreachable'
          ? stored?.status !== 'active' || stored.member.sub !== member.sub
          : !explicit && stored?.status === 'signed-out';
      if (signal.aborted || isEnded) {
        await updateMemberCache(async () => {
          await deleteMemberCache(member.sub);
          await holdCache(guestCacheName);
        });
        if (!signal.aborted) {
          resetSessionState(stored && stored.status !== 'active' ? stored : guestSession);
        }
        return null;
      }

      storeSession({ status: 'active', member, groups });
      setSession({ status, memberId: member.sub });
      setState((prev) => ({
        isLoggedIn: true,
        appMemberRoles: member.roles ?? [],
        // Other groups make the page load its data again, which reconnecting alone doesn't.
        appMemberGroups:
          prev.isLoggedIn && equal(prev.appMemberGroups, groups) ? prev.appMemberGroups : groups,
        totpPending: null,
      }));
      // Existing apps let a guest sign in halfway a flow, which continues after that. An app with
      // offline resources keeps those of the guest and the app member apart, so its page restarts.
      return changeOwner(
        member,
        explicit && !hasOfflineResources && appMemberInfoRef.current == null,
      );
    },
    [changeOwner, hasOfflineResources, resetSessionState, setSession],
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
        const stored = readStoredSession();
        if (stored?.status === 'active' && stored.member.sub === appMember.sub) {
          appMemberGroups = stored.groups;
        }
      }

      const newOwner = await showMember(signal, appMember, appMemberGroups, 'active', explicit);
      if (!newOwner) {
        return null;
      }
      if (explicit) {
        endedMemberRef.current = undefined;
      }
      announceSession({
        action: 'login',
        memberId: appMember.sub,
        explicit,
      });
      // The state update is queued first, so whatever waits for this login sees the session.
      settle?.(newOwner);
      clearAccountLinkingState();

      if (redirect) {
        navigate(redirect);
      }
      return newOwner;
    },
    [navigate, showMember],
  );

  /**
   * Conveniently fetch an access token.
   *
   * @param grantType The grant type to authenticate with
   * @param params Additional parameters, which depend on the grant type.
   * @param signal The signal of the auth request.
   * @returns The authorization header, null for an ended session, or a promise for the TOTP step.
   */
  const fetchToken = useCallback(
    async (grantType: string, params: Record<string, string>, signal: AbortSignal) => {
      try {
        const tokens = await requestToken(grantType, params, signal);
        if (signal.aborted) {
          return null;
        }
        if (grantType === 'refresh_token' && isEndedMember(getTokenMemberId(tokens))) {
          resetSessionState();
          return null;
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
        const completed = new Promise<SessionOwner | null>((settle) => {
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
   * If the server can't be reached to resume a session, the last known app member continues.
   *
   * @param grantType The grant type to authenticate with
   * @param params Additional parameters, which depend on the grant type.
   * @returns The owner, or null if this login resulted in no session.
   */
  const login = useCallback(
    // eslint-disable-next-line @typescript-eslint/no-empty-object-type
    async <P extends {}>(grantType: string, params: P) => {
      const signal = replaceAuthRequest();
      const explicit = grantType !== 'refresh_token';
      loginPendingRef.current = { signal, explicit, hasTokens: false };
      let issuedTokens = false;
      let newOwner: SessionOwner | null = null;

      try {
        const result = await withSessionLock(async () => {
          if (explicit) {
            // The new session replaces the cookie, which is the last trace of the previous one.
            await finishSignOut(endedRefreshTokenRef.current);
          }
          const auth = await fetchToken(grantType, params as Record<string, string>, signal);
          if (typeof auth === 'string') {
            issuedTokens = true;
            return hydrateAuthenticatedState(signal, auth, params, explicit);
          }
          return auth;
        });
        // Other tabs don't wait for the app member to complete the TOTP step.
        newOwner = result && 'completed' in result ? await result.completed : result;
        return newOwner;
      } catch (error: unknown) {
        if (signal.aborted) {
          return null;
        }
        // Invalid credentials do not refuse a session which another tab has already created.
        if (explicit && !issuedTokens) {
          setState((prev) => ({ ...prev, totpPending: null }));
          throw error;
        }
        if (explicit) {
          await abandonLogin();
          throw error;
        }
        if (isSessionRefused(error)) {
          await refuseSession();
          throw error;
        }
        const stored = readStoredSession();
        const memberId = tokenMemberIdRef.current;
        if (stored?.status !== 'active' || (memberId && memberId !== stored.member.sub)) {
          resetSessionState();
          throw error;
        }
        authorizationRef.current ??= createUnsignedAuthorization(stored.member.sub);
        newOwner = await showMember(signal, stored.member, stored.groups, 'unreachable', false);
        return newOwner;
      } finally {
        if (loginPendingRef.current?.signal === signal) {
          loginPendingRef.current = null;
          if (!newOwner) {
            if (pendingSessionChangeRef.current === 'logout') {
              resetSessionState(sessionRef.current);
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
    [
      abandonLogin,
      fetchToken,
      hydrateAuthenticatedState,
      refuseSession,
      replaceAuthRequest,
      resetSessionState,
      showMember,
    ],
  );

  /**
   * Login using the discouraged password grant type.
   *
   * This resolves only once there is a session. A login which ends without one and without an error,
   * such as a cancelled TOTP step, stops the action chain it was started from.
   *
   * @param credentials The username and password.
   * @returns The owner who continues the action chain.
   */
  const passwordLogin = useCallback(
    async (credentials: PasswordLoginParams) => {
      const newOwner = await login('password', credentials);
      if (!newOwner) {
        throw new ActionOwnerAbortError();
      }
      return newOwner;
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
      abandonLogin();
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
    abandonLogin,
    getAppMessage,
    lang,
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
  useEffect(() => () => state.totpPending?.settle(null), [state.totpPending]);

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

  const updateAppMemberInfo = useCallback((member: AppMemberInfo) => {
    setAppMemberInfo(member);
    const stored = readStoredSession();
    if (stored?.status === 'active' && stored.member.sub === member.sub) {
      storeSession({ ...stored, member });
    }
  }, []);

  const addAppMemberGroup = useCallback((group: AppMemberGroup) => {
    const addGroup = (groups: AppMemberGroup[]): AppMemberGroup[] =>
      groups.some(({ id }) => id === group.id) ? groups : [...groups, group];
    setState((prev) => ({ ...prev, appMemberGroups: addGroup(prev.appMemberGroups) }));
    const stored = readStoredSession();
    if (stored?.status === 'active' && stored.member.sub === appMemberInfoRef.current?.sub) {
      storeSession({ ...stored, groups: addGroup(stored.groups) });
    }
  }, []);

  const retrySignOut = useCallback(async () => {
    // The next attempt waits for the result of this one.
    setIsSignOutPending(false);
    await withSessionLock(() => finishSignOut(endedRefreshTokenRef.current));
    setIsSignOutPending(hasStoredSignOut());
  }, []);

  // Initialize the login session.
  useEffect(() => {
    // If the app doesn’t have a security definition, don’t even bother initializing anything.
    if (!definition.security || !isLoading) {
      return;
    }

    // An app member who signed out, or whose session was refused, only continues by signing in.
    const stored = readStoredSession();
    if (stored && stored.status !== 'active') {
      resetSessionState(stored);
    }
    if (stored?.status === 'signed-out') {
      retrySignOut();
    }
    if (isOAuth2Callback || (stored && stored.status !== 'active')) {
      setIsLoading(false);
      return;
    }

    // Try to resume the session from the refresh token cookie.
    login('refresh_token', {})
      .catch(() => {
        // Do nothing. `login` already resets the local session state on failure.
      })
      .finally(() => setIsLoading(false));
  }, [definition, isLoading, isOAuth2Callback, login, resetSessionState, retrySignOut]);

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
      await withSessionLock(async () => {
        const tokens = hasStoredSignOut()
          ? null
          : await refreshSession(refreshTokenRef.current, signal);
        if (signal.aborted) {
          return;
        }
        const memberId = tokens && getTokenMemberId(tokens);
        if (!memberId || isEndedMember(memberId)) {
          resetSessionState();
          setIsSignOutPending(hasStoredSignOut());
          return;
        }
        if (memberId !== appMemberInfoRef.current?.sub) {
          // Another app member signed in in another tab. Load their session as if the app is opened.
          resetSessionState();
          setIsLoading(true);
          return;
        }
        const auth = acceptTokens(tokens, signal);
        if (sessionRef.current.status === 'unreachable') {
          await hydrateAuthenticatedState(signal, auth, {}, false);
        }
      });
    } catch (error: unknown) {
      if (signal.aborted || !appMemberInfoRef.current) {
        return;
      }
      if (isSessionRefused(error)) {
        await refuseSession();
      } else if (sessionRef.current.status === 'active') {
        setSession({ status: 'unreachable', memberId: appMemberInfoRef.current.sub });
      }
    }
  }, [
    acceptTokens,
    hydrateAuthenticatedState,
    isEndedMember,
    refuseSession,
    replaceAuthRequest,
    resetSessionState,
    setSession,
  ]);

  /**
   * Refresh the session, unless that is already under way.
   *
   * The server may have replaced the refresh token for a request without a response yet, so another
   * request could fail.
   */
  const refreshOnce = useCallback(() => {
    refreshingRef.current ??= refresh().finally(() => {
      refreshingRef.current = null;
    });
    return refreshingRef.current;
  }, [refresh]);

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

    const timeoutId = setTimeout(refreshOnce, timeout);
    return () => {
      // If a new timeout is registered, clear the old one.
      clearTimeout(timeoutId);
    };
  }, [exp, refreshOnce, refreshRetry]);

  // Continue or revoke the session once the server can be reached again.
  useEffect(() => {
    if (session.status !== 'unreachable' && !isSignOutPending) {
      return;
    }
    const retry = isSignOutPending ? retrySignOut : refreshOnce;
    const intervalId = setInterval(retry, retryInterval);
    window.addEventListener('online', retry);
    return () => {
      clearInterval(intervalId);
      window.removeEventListener('online', retry);
    };
  }, [isSignOutPending, refreshOnce, retrySignOut, session.status]);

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
        if (data.refused && !currentMember) {
          return;
        }
        endedMemberRef.current = { memberId: data.memberId };
        const newSession = {
          status: data.refused ? 'refused' : 'signed-out',
          memberId: data.memberId,
        } as Session;
        if (loginPending && loginPendingRef.current?.explicit) {
          pendingSessionChangeRef.current = 'logout';
          resetSessionState(newSession, true);
        } else {
          replaceAuthRequest();
          resetSessionState(newSession);
        }
        // This message may arrive before the stored sign-out does.
        setIsSignOutPending(true);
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
    const authorize = (config: InternalAxiosRequestConfig): InternalAxiosRequestConfig => {
      const authorization = authorizationRef.current;
      if (authorization) {
        Object.assign(config.headers, { authorization });
      }
      return config;
    };
    const interceptor = axios.interceptors.request.use((config) => {
      // Only assign the authorization header to requests made to the Appsemble API.
      if (!isApiRequest(config) || config.headers.has('authorization')) {
        return config;
      }
      const memberId = appMemberInfoRef.current?.sub;
      if (
        !memberId ||
        Date.now() < authorizationExpiresRef.current ||
        // The device answers these requests itself.
        typeof config.adapter === 'function' ||
        // Refreshing the session may wait for other requests, such as the check for a new version.
        !/\/api\/apps\/\d+\/(?!auth\/)/.test(config.url!)
      ) {
        return authorize(config);
      }
      // The server needs a valid access token to recognize the app member. The service worker may still
      // have a response stored for them.
      return refreshOnce().then(() => {
        if (
          appMemberInfoRef.current?.sub !== memberId ||
          (Date.now() >= authorizationExpiresRef.current && !/^(get|head)$/i.test(config.method!))
        ) {
          throw new AxiosError('The session cannot be continued', AxiosError.ERR_NETWORK, config);
        }
        return authorize(config);
      });
    });
    return () => axios.interceptors.request.eject(interceptor);
  }, [refreshOnce]);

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
      setAppMemberInfo: updateAppMemberInfo,
      appMemberInfo,
      appMemberInfoRef,
      appMemberSelectedGroup,
      setAppMemberSelectedGroup,
      session,
      owner,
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
      updateAppMemberInfo,
      appMemberInfo,
      session,
      owner,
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
