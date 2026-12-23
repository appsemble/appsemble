import { EventEmitter } from 'events';

import {
  bottomNavigationGridArea,
  breadcrumbsGridArea,
  findPageById,
  findPageByName,
  getPageDisplayName,
  getPagePathSegment,
  getRouteSegment,
  normalize,
  pageHasGridArea,
  remap,
  type PageDefinition,
} from '@appsemble/lang-sdk';
import { Button, Content, Message } from '@appsemble/preact-components';
import { createThemeURL, mergeThemes } from '@appsemble/utils';
import classNames from 'classnames';
import { type VNode } from 'preact';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { parse } from 'regexparam';
import { Link, Route, useLocation, useParams } from 'wouter-preact';
import { useLocationProperty } from 'wouter-preact/use-browser-location';
import { useMessages } from '../MessagesProvider/index.js';
import { MetaSwitch } from '../Meta/index.js';
import { useLocationString } from '../../utils/useLocationString.js';
import { usePageListeners } from '../../utils/usePageListeners.js';
import { useRouteParams } from '../../utils/useRouteParams.js';

import styles from './index.module.css';
import { messages } from './messages.js';
import { ShareDialog, type ShareDialogState } from './ShareDialog/index.js';
import { FormattedMessage } from '../IntlProvider/index.js';
import { type PageRemap, type ShowDialogParams, type ShowShareDialog } from '../../types.js';
import { checkPagePermissions } from '../../utils/authorization.js';
import { getDefaultPageName } from '../../utils/getDefaultPageName.js';
import {
  isActionOwnerAbortError,
  makeActions,
  type MakeActionsParams,
} from '../../utils/makeActions.js';
import { listenToOtherTabs } from '../../utils/resourceChanges.js';
import { apiUrl, appId, bulmaVersion } from '../../utils/settings.js';
import { AppStorage } from '../../utils/storage.js';
import { useAppDefinition } from '../AppDefinitionProvider/index.js';
import { useAppMember } from '../AppMemberProvider/index.js';
import { useAppMessages } from '../AppMessagesProvider/index.js';
import { useAppVariables } from '../AppVariablesProvider/index.js';
import { BlockList } from '../BlockList/index.js';
import { Breadcrumbs } from '../Breadcrumbs/index.js';
import { BuiltinPage } from '../BuiltinPage/index.js';
import { useDemoAppMembers } from '../DemoAppMembersProvider/index.js';
import { FlowPage } from '../FlowPage/index.js';
import { usePage } from '../MenuProvider/index.js';
import { PageDialog } from '../PageDialog/index.js';
import { Redirect } from '../Redirect/index.js';
import { useServiceWorkerRegistration } from '../ServiceWorkerRegistrationProvider/index.js';
import { TabsPage } from '../TabsPage/index.js';
import { AppBar } from '../TitleBar/index.js';

interface PageVisit {
  pageDefinition: PageDefinition | null | undefined;
  paramsKey: string;
}

export function Page(): VNode {
  const redirect = useLocationString();
  const { definition: appDefinition } = useAppDefinition();
  const {
    addAppMemberGroup,
    appMemberGroups,
    appMemberInfoRef,
    appMemberRoles,
    appMemberSelectedGroup,
    isLoggedIn,
    logout,
    owner,
    passwordLogin,
    setAppMemberSelectedGroup,
    setAppMemberInfo,
  } = useAppMember();
  const { lang, pageId } = useParams<{ lang: string; pageId: string }>();

  const [, navigate] = useLocation();
  const pathname = useLocationProperty(() => window.location.pathname);
  const routeParams = useRouteParams();
  const { getAppMessage, getMessage } = useAppMessages();
  const { getVariable } = useAppVariables();
  const { hasBottomNavigation, setPage } = usePage();
  const pushNotifications = useServiceWorkerRegistration();
  const { refetchDemoAppMembers } = useDemoAppMembers();
  const showMessage = useMessages();

  const [pageData, setPageData] = useState<{ visit: PageVisit; value: unknown }>();
  const [loadedVisit, setLoadedVisit] = useState<PageVisit>();

  const [dialog, setDialog] = useState<ShowDialogParams | undefined>();
  const stepRef = useRef<unknown>(null);
  const url = `/${lang}`;

  const permissionError = useCallback(
    (): VNode => (
      <Message color="danger">
        <p>
          <FormattedMessage
            {...messages.permissionError}
            values={{
              link: (text) => (
                <a href={`${apiUrl}/apps/${appId}`} rel="noopener noreferrer" target="_blank">
                  {text}
                </a>
              ),
            }}
          />
        </p>
        <Button className="mt-4" color="danger">
          <FormattedMessage {...messages.logout} />
        </Button>
      </Message>
    ),
    [],
  );

  const [shareDialogParams, setShareDialogParams] = useState<ShareDialogState>();
  const showShareDialog: ShowShareDialog = useCallback(
    (showShareDialogParams) =>
      new Promise<void>((resolve, reject) => {
        setShareDialogParams({
          params: showShareDialogParams,
          resolve,
          reject,
        });
      }),
    [],
  );

  const appStorage = useRef<AppStorage>(null);
  if (!appStorage.current) {
    appStorage.current = new AppStorage();
  }

  const ee = useRef<EventEmitter>(null);
  if (!ee.current) {
    // eslint-disable-next-line unicorn/prefer-event-target
    ee.current = new EventEmitter();
  }

  const normalizedPageId = normalize(pageId);
  const foundPage = findPageById(appDefinition.pages, normalizedPageId, getAppMessage);
  const { '*': wildcard = '', ...pageRouteParams } = routeParams;
  const { notFoundPage } = appDefinition;
  // An app that defines a not found page renders it at a URL that matches no page, including path
  // segments that match none of the parameters of a page. Tabs pages resolve their own sub paths.
  const isNotFound =
    notFoundPage != null &&
    (!foundPage ||
      (foundPage.type !== 'tabs' &&
        !parse(
          `/${(foundPage.parameters ?? []).map((param) => `:${param}`).join('/')}`,
        ).pattern.test(`/${wildcard}`)));
  const pageDefinition = isNotFound
    ? typeof notFoundPage === 'string'
      ? findPageByName(appDefinition.pages, notFoundPage)
      : undefined
    : foundPage;

  // The path is rebuilt from its segments (`/:lang/:pageId/...rest`), because replacing the text
  // of the page segment could also replace part of the language segment.
  const replacePageSegment = (segment: string): string => {
    const [langSegment, , ...rest] = pathname.split('/').filter(Boolean);
    return `/${[langSegment, segment, ...rest].join('/')}`;
  };
  const index = pageDefinition ? appDefinition.pages.indexOf(pageDefinition) : -1;
  const internalPageName = pageDefinition ? normalize(pageDefinition.name) : null;
  const prefix = internalPageName ? `pages.${internalPageName}` : null;
  const prefixIndex = index === -1 ? null : `pages.${index}`;

  // Switching tabs only changes the tab segment of the wildcard. Page actions never read that
  // segment, so it is left out of the identity of `params`; a new object per tab would rebuild
  // the actions, re-run onLoad, and re-emit the tab list while a tab is still loading.
  const paramsKey = JSON.stringify(
    pageDefinition?.type === 'tabs'
      ? { ...pageRouteParams, '*': wildcard.split('/').slice(1).join('/') }
      : routeParams,
  );
  const params = useMemo(
    () => JSON.parse(paramsKey) as Readonly<Record<string, string | undefined>>,
    [paramsKey],
  );

  const visit = useMemo(() => ({ pageDefinition, paramsKey }), [pageDefinition, paramsKey]);
  const currentVisit = useRef(visit);
  currentVisit.current = visit;
  const data = useMemo(() => (pageData?.visit === visit ? pageData.value : {}), [pageData, visit]);
  const setData = useCallback(
    (value: unknown) => {
      if (currentVisit.current === visit) {
        setPageData({ visit, value });
      }
    },
    [visit],
  );

  // Aborted when the user navigates to another page, so in-flight action chains of the previous
  // page stop instead of causing side effects on the newly shown page.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const abortController = useMemo(() => new AbortController(), [pageDefinition, paramsKey]);
  useLayoutEffect(() => () => abortController.abort(), [abortController]);

  const remapWithContext = useCallback<PageRemap>(
    (mappers, input, { history = [], tabName, ...context } = {}, received = {}) =>
      remap(mappers, input, {
        appId,
        url: window.location.href,
        appUrl: window.location.origin,
        getMessage,
        getVariable,
        pageData: data,
        pageName: getAppMessage({
          id: prefix ?? undefined,
          defaultMessage: pageDefinition?.name,
        }).format() as string,
        appMemberInfo: appMemberInfoRef.current,
        context,
        history,
        group: appMemberSelectedGroup,
        root: input,
        locale: lang,
        stepRef,
        tabName,
        ...received,
      }),
    [
      getAppMessage,
      getMessage,
      getVariable,
      data,
      appMemberInfoRef,
      lang,
      pageDefinition?.name,
      prefix,
      appMemberSelectedGroup,
    ],
  );
  const showDialog = useCallback((d: ShowDialogParams) => {
    setDialog(d);
    return () => {
      setDialog(undefined);
    };
  }, []);

  const createActions = useCallback(
    (overrides?: Partial<MakeActionsParams>) =>
      makeActions({
        // @ts-expect-error 2322 null is not assignable to type (strictNullChecks)
        addAppMemberGroup,
        // @ts-expect-error 2322 null is not assignable to type (strictNullChecks)
        appStorage: appStorage.current,
        appMemberGroups,
        getAppMessage,
        getAppVariable: getVariable,
        actions: { onLoad: {} },
        appDefinition,
        // @ts-expect-error 2322 null is not assignable to type (strictNullChecks)
        context: pageDefinition,
        navigate,
        extraCreators: {},
        // @ts-expect-error 2322 null is not assignable to type (strictNullChecks)
        prefix,
        // @ts-expect-error 2322 null is not assignable to type (strictNullChecks)
        prefixIndex,
        pushNotifications,
        showDialog,
        showShareDialog,
        // @ts-expect-error 2322 null is not assignable to type (strictNullChecks)
        ee: ee.current,
        getSignal: () => abortController.signal,
        // @ts-expect-error 2322 null is not assignable to type (strictNullChecks)
        pageReady: null,
        // @ts-expect-error 2322 null is not assignable to type (strictNullChecks)
        remap,
        params,
        showMessage,
        setAppMemberSelectedGroup(groupId) {
          const selectedGroup =
            groupId == null
              ? null
              : (appMemberGroups.find((group) => group.id === groupId) ?? null);
          // @ts-expect-error 2345 argument of type is not assignable to parameter of type (strictNullChecks)
          setAppMemberSelectedGroup(selectedGroup);
          sessionStorage.setItem(
            `appsemble-group-${appId}-appMemberSelectedGroup`,
            JSON.stringify(selectedGroup),
          );
          return selectedGroup;
        },
        getAppMemberSelectedGroup: () => appMemberSelectedGroup,
        getAppMemberInfo: () => appMemberInfoRef.current,
        owner,
        passwordLogin,
        passwordLogout: logout,
        setAppMemberInfo,
        refetchDemoAppMembers,
        ...overrides,
      }),
    [
      abortController,
      appStorage,
      getAppMessage,
      getVariable,
      appDefinition,
      pageDefinition,
      navigate,
      showDialog,
      showShareDialog,
      prefix,
      prefixIndex,
      pushNotifications,
      ee,
      params,
      showMessage,
      owner,
      passwordLogin,
      logout,
      setAppMemberInfo,
      refetchDemoAppMembers,
      appMemberInfoRef,
      appMemberSelectedGroup,
      appMemberGroups,
      addAppMemberGroup,
      setAppMemberSelectedGroup,
    ],
  );

  const actions = useMemo(() => createActions(), [createActions]);

  // Blocks read the page data once, when they are initialized, so they wait until the onLoad
  // action of the page has settled. Later runs of the action leave them mounted.
  const dataReady = actions.onLoad.type === 'noop' || loadedVisit === visit;

  useEffect(() => {
    if (!pageDefinition) {
      return;
    }
    const bulmaElement = document.getElementById('bulma-style-app') as HTMLLinkElement;
    bulmaElement.href = createThemeURL(
      // @ts-expect-error 2345 argument of type is not assignable to parameter of type
      // (strictNullChecks)
      mergeThemes(appDefinition.theme, pageDefinition.theme),
      bulmaVersion,
    );
  }, [appDefinition, pageDefinition]);

  useEffect(() => listenToOtherTabs(ee.current!), []);

  // Remove the listeners from any previous pages
  useEffect(
    () => () => {
      ee.current?.removeAllListeners();
    },
    [pageDefinition],
  );

  usePageListeners({
    createActions,
    ee: ee.current,
    // A flow page adds its own listeners, because their actions can control the flow.
    pageDefinition:
      pageDefinition?.type === 'flow' || pageDefinition?.type === 'loop' ? null : pageDefinition,
    params,
    remap: remapWithContext,
    stepRef,
  });

  useEffect(() => {
    let active = true;
    if (actions.onLoad.type !== 'noop') {
      actions
        .onLoad()
        .then((results) => {
          if (active) {
            setData(results);
          }
        })
        .finally(() => {
          if (active) {
            setLoadedVisit(visit);
          }
        })
        .catch((error: unknown) => {
          if (!isActionOwnerAbortError(error)) {
            throw error;
          }
        });
    }
    return () => {
      active = false;
    };
  }, [setData, actions, visit]);

  const checkPagePermissionsCallback = useCallback(
    (pd: PageDefinition): boolean =>
      checkPagePermissions(pd, appDefinition, appMemberRoles, appMemberSelectedGroup),
    [appDefinition, appMemberRoles, appMemberSelectedGroup],
  );

  // The menu page drives the navigation of the app, so it only applies while this page is rendered.
  // The cleanup and the next set land in the same commit, so switching pages never renders a frame
  // without one.
  useLayoutEffect(() => {
    if (pageDefinition && (isNotFound || checkPagePermissionsCallback(pageDefinition))) {
      setPage(pageDefinition);
      return () => setPage(undefined);
    }
  }, [checkPagePermissionsCallback, isNotFound, pageDefinition, setPage]);

  useEffect(() => {
    if (navigator.credentials) {
      const originalGet = navigator.credentials.get;
      const originalCreate = navigator.credentials.create;

      const noop = (): Promise<never> =>
        Promise.reject(new Error('WebAuthn blocked to allow bfcache'));

      if ('get' in navigator.credentials) {
        navigator.credentials.get = noop;
      }

      if ('create' in navigator.credentials) {
        navigator.credentials.create = noop;
      }

      return () => {
        if (originalGet) {
          navigator.credentials.get = originalGet;
        }

        if (originalCreate) {
          navigator.credentials.create = originalCreate;
        }
      };
    }
  }, []);

  if (isNotFound && !pageDefinition) {
    return (
      <BuiltinPage
        narrow
        page="page-error"
        showTitle
        state="not-found"
        title={messages.notFoundTitle}
      >
        <p>
          <FormattedMessage {...messages.notFound} />
        </p>
        <Link to={url}>
          <FormattedMessage {...messages.notFoundLink} />
        </Link>
      </BuiltinPage>
    );
  }

  // The not found page is shown to everyone, other pages only to members allowed to view them.
  if (pageDefinition && (isNotFound || checkPagePermissionsCallback(pageDefinition))) {
    const pageName = getPageDisplayName(pageDefinition, getAppMessage);
    const translatedPageId = getPagePathSegment(pageDefinition, getAppMessage);

    if (pageId && pageId !== translatedPageId && !isNotFound) {
      // The canonical slug and other aliases redirect to the slug of the current language, while
      // preserving query params and the fragment. A redirect navigates only when it mounts, so the
      // key mounts a new one when another redirect of this page, such as the login redirect to a
      // custom login page, leads here.
      return (
        <Redirect
          key={translatedPageId}
          replace
          to={`${replacePageSegment(translatedPageId)}${window.location.search}${window.location.hash}`}
        />
      );
    }

    return (
      <main
        aria-label={pageName}
        className={classNames(styles.root, {
          // A grid that places the bottom navigation flows around it, so it needs no clearance.
          [styles.hasBottomNavigation]:
            hasBottomNavigation && !pageHasGridArea(pageDefinition, bottomNavigationGridArea),
        })}
        data-path={prefix}
        data-path-index={prefixIndex}
        tabIndex={-1}
      >
        <AppBar hideName={pageDefinition.hideName}>{pageName}</AppBar>
        {/* A grid layout that names a breadcrumbs area renders the trail there, and a tabs page
            renders its own trail so it can name the active tab as the last crumb. */}
        {pageDefinition.type === 'tabs' ||
        pageHasGridArea(pageDefinition, breadcrumbsGridArea) ? null : (
          <Breadcrumbs data={data} pageDefinition={pageDefinition} remap={remapWithContext} />
        )}
        {pageDefinition.type === 'tabs' ? (
          <TabsPage
            appStorage={appStorage.current}
            data={data}
            dataReady={dataReady}
            ee={ee.current}
            key={`${prefix}.${paramsKey}`}
            pageDefinition={pageDefinition}
            // @ts-expect-error 2322 null is not assignable to type (strictNullChecks)
            prefix={prefix}
            // @ts-expect-error 2322 null is not assignable to type (strictNullChecks)
            prefixIndex={prefixIndex}
            remap={remapWithContext}
            showDialog={showDialog}
            showShareDialog={showShareDialog}
          />
        ) : (
          // The switch is used to enforce an exact path.
          <MetaSwitch title={pageName}>
            <Route
              path={
                isNotFound
                  ? '/:lang/:pageId/*?'
                  : `/:lang/:pageId${(pageDefinition.parameters || []).map((param) => `/:${param}`).join('')}`
              }
            >
              {pageDefinition.type === 'flow' || pageDefinition.type === 'loop' ? (
                <FlowPage
                  appDefinition={appDefinition}
                  appStorage={appStorage.current}
                  data={data}
                  dataReady={dataReady}
                  ee={ee.current}
                  key={`${prefix}.${paramsKey}`}
                  pageDefinition={pageDefinition}
                  // @ts-expect-error 2322 null is not assignable to type (strictNullChecks)
                  prefix={prefix}
                  // @ts-expect-error 2322 null is not assignable to type (strictNullChecks)
                  prefixIndex={prefixIndex}
                  remap={remapWithContext}
                  setData={setData}
                  showDialog={showDialog}
                  showShareDialog={showShareDialog}
                  stepRef={stepRef}
                />
              ) : pageDefinition.type === 'container' ? (
                pageDefinition.pages.some(checkPagePermissionsCallback) && pageId ? (
                  <Redirect
                    to={`${replacePageSegment(
                      getPagePathSegment(
                        pageDefinition.pages.find(checkPagePermissionsCallback)!,
                        getAppMessage,
                      ),
                    )}${window.location.search}`}
                  />
                ) : (
                  <Content padding>{permissionError()}</Content>
                )
              ) : (
                <BlockList
                  appStorage={appStorage.current}
                  blocks={pageDefinition.blocks}
                  data={data}
                  dataReady={dataReady}
                  ee={ee.current}
                  key={`${prefix}.${paramsKey}`}
                  pageDefinition={pageDefinition}
                  pageLayout={pageDefinition.layout}
                  prefix={`${prefix}.blocks`}
                  prefixIndex={`${prefixIndex}.blocks`}
                  remap={remapWithContext}
                  showDialog={showDialog}
                  showShareDialog={showShareDialog}
                />
              )}
            </Route>
          </MetaSwitch>
        )}
        <PageDialog
          appStorage={appStorage.current}
          dialog={dialog}
          ee={ee.current}
          pageDefinition={pageDefinition}
          remap={remapWithContext}
          showDialog={showDialog}
          showShareDialog={showShareDialog}
        />
        <ShareDialog
          // @ts-expect-error 2322 null is not assignable to type (strictNullChecks)
          setShareDialogParams={setShareDialogParams}
          // @ts-expect-error 2322 null is not assignable to type (strictNullChecks)
          shareDialogParams={shareDialogParams}
        />
      </main>
    );
  }

  // If the user isn’t allowed to view the page, because they aren’t logged in, redirect to the
  // login page.
  if (pageDefinition && !isLoggedIn) {
    const loginSegment = getRouteSegment('Login', getAppMessage);
    return <Redirect to={`${url}/${loginSegment}?${new URLSearchParams({ redirect })}`} />;
  }

  // If the user is logged in, but isn’t allowed to view the current page, redirect to the default
  // page.
  const defaultPageName = getDefaultPageName(isLoggedIn, appMemberRoles, appDefinition);
  const defaultPage = appDefinition.pages.find((p) => p.name === defaultPageName);

  if (defaultPage && checkPagePermissionsCallback(defaultPage)) {
    return <Redirect replace to={`${url}/${getPagePathSegment(defaultPage, getAppMessage)}`} />;
  }

  // If the user isn’t allowed to view the default page either, find a page to redirect the user to.
  const redirectPage = appDefinition.pages.find(
    (pd) =>
      pd.name !== appDefinition.notFoundPage && checkPagePermissionsCallback(pd) && !pd.parameters,
  );
  if (redirectPage) {
    return <Redirect replace to={`${url}/${getPagePathSegment(redirectPage, getAppMessage)}`} />;
  }

  // If the user isn’t allowed to view any pages, show an error message.
  return (
    <BuiltinPage narrow page="page-error" state="permission" title={messages.permissionErrorTitle}>
      {permissionError()}
    </BuiltinPage>
  );
}
