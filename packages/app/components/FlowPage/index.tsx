import { type EventEmitter } from 'events';

import {
  type AppDefinition,
  type FlowPageDefinition,
  type LoopPageDefinition,
  type Remapper,
  type RemapperContext,
} from '@appsemble/lang-sdk';
import { applyRefs } from '@appsemble/preact-components';
import { type BootstrapParams } from '@appsemble/sdk';
import { type VNode } from 'preact';
import { type MutableRefObject } from 'preact/compat';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { useLocation } from 'wouter-preact';
import { Loader } from '../Loader/index.js';
import { useMessages } from '../MessagesProvider/index.js';
import { useMeta } from '../Meta/index.js';

import { type PageRemap, type ShowDialogAction, type ShowShareDialog } from '../../types.js';
import {
  isActionOwnerAbortError,
  makeActions,
  type MakeActionsParams,
} from '../../utils/makeActions.js';
import { appId } from '../../utils/settings.js';
import { type AppStorage } from '../../utils/storage.js';
import { usePageListeners } from '../../utils/usePageListeners.js';
import { useRouteParams } from '../../utils/useRouteParams.js';
import { useAppMember } from '../AppMemberProvider/index.js';
import { useAppMessages } from '../AppMessagesProvider/index.js';
import { useAppVariables } from '../AppVariablesProvider/index.js';
import { BlockList } from '../BlockList/index.js';
import { useDemoAppMembers } from '../DemoAppMembersProvider/index.js';
import { DotProgressBar } from '../DotProgressBar/index.js';
import { useServiceWorkerRegistration } from '../ServiceWorkerRegistrationProvider/index.js';
import { appendLoopResult, createLoopSteps, getLoopStepPrefix } from './createLoopSteps.js';

interface FlowPageProps {
  readonly data: unknown;
  readonly dataReady: boolean;
  readonly appDefinition: AppDefinition;
  readonly ee: EventEmitter;
  readonly pageDefinition: FlowPageDefinition | LoopPageDefinition;
  readonly appStorage: AppStorage;
  readonly prefix: string;
  readonly prefixIndex: string;
  readonly remap: PageRemap;
  readonly setData: (data: unknown) => void;
  readonly showDialog: ShowDialogAction;
  readonly showShareDialog: ShowShareDialog;
  readonly stepRef: MutableRefObject<unknown>;
}

export function FlowPage({
  appDefinition,
  appStorage,
  data,
  dataReady,
  ee,
  pageDefinition,
  prefix,
  prefixIndex,
  remap,
  setData,
  showDialog,
  showShareDialog,
  stepRef,
}: FlowPageProps): VNode {
  const [, navigate] = useLocation();
  const params = useRouteParams();
  const [currentStep, setCurrentStep] = useState(0);
  const abortController = useRef<AbortController>(null);
  if (!abortController.current) {
    abortController.current = new AbortController();
  }
  const pushNotifications = useServiceWorkerRegistration();
  const showMessage = useMessages();
  const {
    addAppMemberGroup,
    appMemberGroups,
    appMemberInfo,
    appMemberInfoRef,
    appMemberSelectedGroup,
    logout,
    owner,
    passwordLogin,
    setAppMemberSelectedGroup,
    setAppMemberInfo,
  } = useAppMember();
  const { refetchDemoAppMembers } = useDemoAppMembers();
  const { getAppMessage, getMessage } = useAppMessages();
  const { getVariable } = useAppVariables();
  const [steps, setSteps] = useState(
    pageDefinition.type === 'flow' ? pageDefinition.steps : undefined,
  );
  const [error, setError] = useState(false);
  const [loopData, setLoopData] = useState<(object | undefined)[]>();
  const [stepsData, setStepsData] = useState<Object[]>();
  const remapperContext: RemapperContext = {
    appId,
    appUrl: window.location.origin,
    url: window.location.href,
    group: appMemberSelectedGroup,
    getMessage,
    getVariable,
    appMemberInfo,
    context: { name: pageDefinition.name },
    // @ts-expect-error 2322 null is not assignable to type (strictNullChecks)
    locale: params.lang,
  };

  const generateLoopPrefix = (loopPrefix: string): string => {
    const suffix =
      pageDefinition.type === 'loop'
        ? getLoopStepPrefix(pageDefinition, currentStep, steps?.length)
        : 'steps';
    return `${loopPrefix}.${suffix}`;
  };

  const id =
    pageDefinition.type === 'loop' ? generateLoopPrefix(prefix) : `${prefix}.steps.${currentStep}`;

  let boundaryName: Remapper | string | undefined;
  if (pageDefinition.type === 'loop') {
    if (currentStep === 0 && pageDefinition.start) {
      boundaryName = pageDefinition.start.name;
    } else if (steps?.length === currentStep + 1 && pageDefinition.end) {
      boundaryName = pageDefinition.end.name;
    }
  }

  let name: string;
  if (pageDefinition.type === 'loop' && boundaryName != null) {
    name =
      typeof boundaryName === 'string'
        ? (getAppMessage({ id, defaultMessage: boundaryName }).format() as string)
        : remap(boundaryName, stepsData, remapperContext);
  } else {
    const stepName = steps?.[currentStep]?.name;
    let defaultMessage: string;
    if (pageDefinition.type === 'loop') {
      defaultMessage = generateLoopPrefix(prefix);
    } else if (typeof stepName === 'string') {
      defaultMessage = stepName;
    } else {
      defaultMessage = remap(stepName ?? null, stepsData, remapperContext);
    }
    name = getAppMessage({ id, defaultMessage }).format() as string;
  }
  // @ts-expect-error 2345 argument of type is not assignable to parameter of type
  // (strictNullChecks)
  useMeta(name === `{${id}}` ? null : name);

  // Abort in-flight action chains when the flow page is unmounted.
  useLayoutEffect(() => () => abortController.current?.abort(), []);

  // A new step replaces the blocks, and with them the control that had focus. Move focus to the
  // page, so keyboard and screen reader users continue from its start. Focus outside the replaced
  // blocks, such as in a dialog, stays where it is.
  const focusedStep = useRef(currentStep);
  useEffect(() => {
    if (currentStep !== focusedStep.current) {
      if (document.activeElement === document.body) {
        document.querySelector('main')?.focus({ preventScroll: true });
      }
      focusedStep.current = currentStep;
    }
  }, [currentStep]);

  useEffect(() => {
    if (pageDefinition.retainFlowData === false) {
      return () => {
        setData({});
        appStorage.clear();
      };
    }
  }, [pageDefinition.retainFlowData, appStorage, setData]);

  // XXX Something weird is going on here.
  let actions: BootstrapParams['actions'];

  const finish = useCallback(
    async (d: any): Promise<any> => {
      if (pageDefinition.type === 'loop') {
        applyRefs(null, stepRef);
        const stepData = appendLoopResult(stepsData ?? [], loopData?.[currentStep], d);
        await actions.onFlowFinish(stepData);
        return stepData;
      }
      await actions.onFlowFinish(d);
      setData(d);
      return d;
    },
    // @ts-expect-error 2454 Variable 'actions' is used before being assigned (strictNullChecks)
    [actions, currentStep, loopData, pageDefinition.type, setData, stepRef, stepsData],
  );

  const next = useCallback(
    // eslint-disable-next-line require-await
    async (d: any): Promise<any> => {
      if (currentStep + 1 === steps?.length) {
        return finish(d);
      }

      if (pageDefinition.type === 'loop') {
        applyRefs(loopData?.[currentStep + 1], stepRef);
        setStepsData((previous: Object[] | undefined) =>
          appendLoopResult(previous ?? [], loopData?.[currentStep], d),
        );
        setCurrentStep(currentStep + 1);
      }

      setData(d);
      setCurrentStep(currentStep + 1);
      return d;
    },
    [currentStep, steps, pageDefinition, loopData, finish, stepRef, setData],
  );

  const back = useCallback(
    // eslint-disable-next-line require-await
    async (d: any): Promise<any> => {
      if (currentStep <= 0) {
        // Don't do anything if a previous pageDefinition does not exist
        return d;
      }

      if (pageDefinition.type === 'loop') {
        setStepsData((previous) => previous?.slice(0, -1));
        applyRefs(loopData?.[currentStep - 1], stepRef);
      } else {
        setData(d);
      }
      setCurrentStep(currentStep - 1);
      return d;
    },
    [currentStep, pageDefinition, loopData, stepRef, setData],
  );

  const cancel = useCallback(
    async (d: any): Promise<void> => {
      await actions.onFlowCancel(d);
      setData(d);
    },
    // @ts-expect-error 2454 Variable 'actions' is used before being assigned (strictNullChecks)
    [actions, setData],
  );

  useEffect(() => {
    if (actions.onLoad.type !== 'noop') {
      actions
        .onLoad()
        .then((results) => {
          setData(results);
        })
        .catch((caughtError: unknown) => {
          if (!isActionOwnerAbortError(caughtError)) {
            throw caughtError;
          }
        });
    }
    // @ts-expect-error 2454 Variable 'actions' is used before being assigned (strictNullChecks)
  }, [setData, actions]);

  const to = useCallback(
    (d: any, stepName: string) => {
      if (typeof stepName !== 'string') {
        throw new TypeError(`Expected pagе to be a string, got: ${JSON.stringify(stepName)}`);
      }
      const found = steps?.findIndex((p) => p.name === stepName) ?? -1;
      if (found === -1) {
        throw new Error(`No matching page was found for ${stepName}`);
      }

      setCurrentStep(found);
      applyRefs(
        pageDefinition.type === 'loop' ? loopData?.[found] : (data as Record<string, any>)[found],
        stepRef,
      );
      setData(d);

      return d;
    },
    [steps, setData, data, stepRef, pageDefinition.type, loopData],
  );

  const flowActions = useMemo(
    () => ({
      next,
      finish,
      back,
      cancel,
      to,
    }),
    [back, cancel, finish, next, to],
  );

  const createActions = useCallback(
    (overrides?: Partial<MakeActionsParams>) =>
      makeActions({
        appStorage,
        getAppMessage,
        getAppVariable: getVariable,
        actions: { onFlowFinish: {}, onFlowCancel: {}, onLoad: {} },
        appDefinition,
        context: pageDefinition,
        navigate,
        showDialog,
        showShareDialog,
        extraCreators: {},
        flowActions,
        prefix,
        prefixIndex,
        pushNotifications,
        ee,
        getSignal: () => abortController.current?.signal,
        // @ts-expect-error 2322 null is not assignable to type (strictNullChecks)
        pageReady: null,
        remap,
        params,
        showMessage,
        appMemberGroups,
        // @ts-expect-error TODO: this shouldn't be an error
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
        ...overrides,
      }),
    [
      appStorage,
      getAppMessage,
      getVariable,
      appDefinition,
      pageDefinition,
      navigate,
      showDialog,
      showShareDialog,
      flowActions,
      prefix,
      prefixIndex,
      pushNotifications,
      ee,
      remap,
      params,
      showMessage,
      appMemberGroups,
      addAppMemberGroup,
      setAppMemberSelectedGroup,
      owner,
      passwordLogin,
      logout,
      setAppMemberInfo,
      refetchDemoAppMembers,
      appMemberInfoRef,
      appMemberSelectedGroup,
    ],
  );

  actions = useMemo(() => createActions(), [createActions]);

  usePageListeners({
    createActions,
    ee,
    pageDefinition,
    params,
    remap,
    step: currentStep,
    stepRef,
  });

  // Generate loop steps and data
  useEffect(() => {
    if (pageDefinition.type === 'loop' && !steps) {
      actions
        .onLoad()
        .then((results: any) => {
          const { loopData: generatedLoopData, steps: generatedSteps } = createLoopSteps(
            pageDefinition,
            results,
          );
          setSteps(generatedSteps);
          applyRefs(generatedLoopData[0], stepRef);
          setLoopData(generatedLoopData);
          setStepsData([]);
        })
        .catch((caughtError: unknown) => {
          if (!isActionOwnerAbortError(caughtError)) {
            setError(true);
          }
        });
    }
  }, [actions, pageDefinition, setData, stepRef, steps]);

  if (error) {
    return <p>Error loading steps</p>;
  }

  if (!steps) {
    return <Loader />;
  }

  const { progress = 'corner-dots' } = pageDefinition;

  return (
    <>
      {progress === 'corner-dots' && <DotProgressBar active={currentStep} amount={steps.length} />}
      <BlockList
        appStorage={appStorage}
        blocks={steps[currentStep].blocks}
        data={data}
        dataReady={dataReady}
        ee={ee}
        flowActions={flowActions}
        key={currentStep}
        pageDefinition={pageDefinition}
        pageLayout={steps[currentStep].layout}
        prefix={
          pageDefinition.type === 'loop'
            ? `${generateLoopPrefix(prefix)}.blocks`
            : `${prefix}.steps.${currentStep}.blocks`
        }
        prefixIndex={
          pageDefinition.type === 'loop'
            ? `${generateLoopPrefix(prefixIndex)}.blocks`
            : `${prefixIndex}.steps.${currentStep}.blocks`
        }
        remap={remap}
        showDialog={showDialog}
        showShareDialog={showShareDialog}
      />
    </>
  );
}
