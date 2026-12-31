import { type EventEmitter } from 'events';

import {
  ActionError,
  type BlockDefinition,
  bottomNavigationGridArea,
  breadcrumbsGridArea,
  getRouteSegment,
  hasGridArea,
  type PageDefinition,
  type PageLayoutDefinition,
  type Remapper,
  resendBannerGridArea,
} from '@appsemble/lang-sdk';
import { type ProjectImplementations } from '@appsemble/types';
import { Fragment, type VNode } from 'preact';
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { useLocation } from 'wouter-preact';
import { useHistoryState } from 'wouter-preact/use-browser-location';
import { Loader } from '../Loader/index.js';
import { useMessages } from '../MessagesProvider/index.js';
import { useLocationString } from '../../utils/useLocationString.js';
import { useRouteParams } from '../../utils/useRouteParams.js';

import { type ShowDialogAction, type ShowShareDialog } from '../../types.js';
import { type ActionCreators } from '../../utils/actions/index.js';
import { checkBlockPermissions } from '../../utils/authorization.js';
import { callController } from '../../utils/bootstrapper.js';
import { createEvents } from '../../utils/events.js';
import { makeActions } from '../../utils/makeActions.js';
import { appControllerCode, appControllerImplementations, appId } from '../../utils/settings.js';
import { type AppStorage } from '../../utils/storage.js';
import { useAppDefinition } from '../AppDefinitionProvider/index.js';
import { useAppMember } from '../AppMemberProvider/index.js';
import { useAppMessages } from '../AppMessagesProvider/index.js';
import { Block } from '../Block/index.js';
import { BottomNavigation } from '../BottomNavigation/index.js';
import { Breadcrumbs } from '../Breadcrumbs/index.js';
import { useDemoAppMembers } from '../DemoAppMembersProvider/index.js';
import { Redirect } from '../Redirect/index.js';
import { useServiceWorkerRegistration } from '../ServiceWorkerRegistrationProvider/index.js';
import usePageGridCss, { useGridBreakpoints } from '../PageGridProvider/index.js';
import { VerifyBanner } from '../VerifyBanner/index.js';

interface BlockListProps {
  readonly blocks: BlockDefinition[];
  readonly data?: any;
  readonly dataReady?: boolean;
  readonly ee: EventEmitter;
  readonly extraCreators?: ActionCreators;
  readonly flowActions?: object;
  readonly pageDefinition: PageDefinition;
  readonly prefix: string;
  readonly prefixIndex: string;
  readonly appStorage: AppStorage;
  readonly remap: (remapper: Remapper, data: any, context: Record<string, any>) => any;
  readonly showDialog: ShowDialogAction;
  readonly showShareDialog: ShowShareDialog;
  readonly pageLayout?: PageLayoutDefinition;

  /**
   * The signal that stops the action chains of the blocks, instead of their own unmount.
   */
  readonly signal?: AbortSignal;

  /**
   * The name of the addressable sub page these blocks belong to, used as the last breadcrumb.
   */
  readonly subPageName?: string;
}

export function BlockList({
  appStorage,
  blocks,
  data,
  dataReady = true,
  ee,
  extraCreators,
  flowActions,
  pageDefinition,
  pageLayout,
  prefix,
  prefixIndex,
  remap,
  showDialog,
  showShareDialog,
  signal,
  subPageName,
}: BlockListProps): VNode {
  const params = useRouteParams();
  const historyState = useHistoryState();
  const [, navigate] = useLocation();
  const push = useMessages();
  const { definition: appDefinition, revision } = useAppDefinition();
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
  const { getAppMessage } = useAppMessages();
  const { refetchDemoAppMembers } = useDemoAppMembers();
  const redirect = useLocationString();

  const cleanups = useRef<(() => void)[]>([]);
  const pushNotifications = useServiceWorkerRegistration();

  const [pageReady, setPageReady] = useState<Promise<void>>();

  const [controllerInitialized, setControllerInitialized] = useState(false);

  const blockList = useMemo(
    () =>
      blocks.map<[BlockDefinition, number, boolean]>((block, index) => [
        block,
        index,
        checkBlockPermissions(block, appDefinition, appMemberRoles, appMemberSelectedGroup),
      ]),
    [blocks, appDefinition, appMemberRoles, appMemberSelectedGroup],
  );

  const visibleBlocks = useMemo(() => blockList.filter(([, , visible]) => visible), [blockList]);

  const blockStatus = useRef(visibleBlocks.map(() => false));

  const [isLoading, setIsLoading] = useState(true);
  const resolvePageReady = useRef<Function>(null);

  const ready = useCallback(
    (block: BlockDefinition) => {
      blockStatus.current[visibleBlocks.findIndex(([b]) => b === block)] = true;
      if (blockStatus.current.every(Boolean)) {
        setIsLoading(false);
        resolvePageReady.current?.();
      }
    },
    [visibleBlocks],
  );

  useEffect(() => {
    setPageReady(
      new Promise((resolve) => {
        resolvePageReady.current = resolve;
      }),
    );
  }, [visibleBlocks]);

  useEffect(() => {
    if (!appControllerCode || !appControllerImplementations) {
      return;
    }

    if (controllerInitialized) {
      return;
    }
    setControllerInitialized(true);

    const controllerImplementations: ProjectImplementations = JSON.parse(
      appControllerImplementations as string,
    );

    if (!controllerImplementations) {
      return;
    }

    (async () => {
      await callController({
        actions: makeActions({
          appStorage,
          // @ts-expect-error 2322 null is not assignable to type (strictNullChecks)
          actions: controllerImplementations.actions,
          appDefinition,
          // @ts-expect-error 2322 null is not assignable to type (strictNullChecks)
          context: appDefinition.controller,
          getAppMessage,
          pushNotifications,
          // @ts-expect-error 2322 null is not assignable to type (strictNullChecks)
          pageReady,
          params,
          prefix: 'controller',
          prefixIndex: 'controller',
          ee,
          // @ts-expect-error 2322 null is not assignable to type (strictNullChecks)
          remap,
          showMessage: push,
          appMemberGroups,
          // @ts-expect-error 2322 null is not assignable to type (strictNullChecks)
          addAppMemberGroup,
          getAppMemberInfo: () => appMemberInfoRef.current,
          owner,
          passwordLogin,
          passwordLogout: logout,
          setAppMemberInfo,
          refetchDemoAppMembers,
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
        }),
        events: createEvents(
          ee,
          // @ts-expect-error 2322 null is not assignable to type (strictNullChecks)
          pageReady,
          controllerImplementations.events,
          // @ts-expect-error 18048 variable is possibly undefined (strictNullChecks)
          appDefinition.controller.events,
        ),
        data: historyState,
        utils: {
          // @ts-expect-error 2322 null is not assignable to type (strictNullChecks)
          remap,
          addCleanup(cleanupFn) {
            cleanups.current.push(cleanupFn);
          },
          isActionError(input): input is ActionError {
            return input instanceof ActionError;
          },
        },
      });
    })();
  }, [
    appStorage,
    controllerInitialized,
    appDefinition,
    ee,
    getAppMessage,
    historyState,
    logout,
    pageReady,
    params,
    owner,
    passwordLogin,
    navigate,
    prefix,
    push,
    pushNotifications,
    refetchDemoAppMembers,
    remap,
    appMemberGroups,
    addAppMemberGroup,
    setAppMemberSelectedGroup,
    setAppMemberInfo,
    appMemberInfoRef,
    appMemberSelectedGroup,
  ]);
  const BREAKPOINTS = useGridBreakpoints(appDefinition.layout?.breakpoints);
  const gridClassName = usePageGridCss({ pageLayout, BREAKPOINTS });

  // The empty context is what the two-argument call in the default breadcrumbs position resolves to,
  // so the trail reads the same page context wherever it is placed.
  const remapCrumb = useCallback(
    (remapper: Remapper, input: unknown) => remap(remapper, input, {}),
    [remap],
  );

  if (!dataReady) {
    return <Loader />;
  }

  if (!blockList.length) {
    if (!isLoggedIn) {
      return (
        <Redirect
          to={`/${params.lang}/${getRouteSegment('Login', getAppMessage)}?${new URLSearchParams({ redirect })}`}
        />
      );
    }

    return <Redirect to="/" />;
  }
  const Wrapper = gridClassName ? 'div' : Fragment;
  const wrapperProps = gridClassName ? { className: gridClassName } : {};

  return (
    <Wrapper {...wrapperProps}>
      {gridClassName && hasGridArea(pageLayout, resendBannerGridArea) ? (
        <VerifyBanner inGrid />
      ) : null}
      {gridClassName && hasGridArea(pageLayout, breadcrumbsGridArea) ? (
        <Breadcrumbs
          data={data}
          inGrid
          pageDefinition={pageDefinition}
          remap={remapCrumb}
          subPageName={subPageName}
        />
      ) : null}
      {isLoading ? <Loader /> : null}
      {blockList.map(([block, index, visible]) =>
        visible ? (
          <Block
            // As long as blocks are in a static list, using the index as a key should be fine.
            appStorage={appStorage}
            block={block}
            data={data}
            ee={ee}
            extraCreators={extraCreators}
            flowActions={flowActions}
            key={`${prefix}.${index}-${revision}`}
            pageDefinition={pageDefinition}
            // @ts-expect-error 2322 null is not assignable to type (strictNullChecks)
            pageReady={pageReady}
            prefix={`${prefix}.${index}`}
            prefixIndex={`${prefixIndex}.${index}`}
            ready={ready}
            // @ts-expect-error 2322 null is not assignable to type (strictNullChecks)
            remap={remap}
            showDialog={showDialog}
            showShareDialog={showShareDialog}
            signal={signal}
          />
        ) : null,
      )}
      {gridClassName && hasGridArea(pageLayout, bottomNavigationGridArea) ? (
        <BottomNavigation inGrid />
      ) : null}
    </Wrapper>
  );
}
