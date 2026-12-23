import { EventEmitter } from 'events';

import {
  type Action,
  type ActionDefinition,
  ActionError,
  type ActionType,
  remap,
} from '@appsemble/lang-sdk';
import { defaultLocale, has } from '@appsemble/utils';
import { addBreadcrumb, captureException } from '@sentry/browser';
import { AxiosError, isAxiosError } from 'axios';
import { IntlMessageFormat } from 'intl-messageformat';
import { type SetRequired } from 'type-fest';

import { actionCreators } from './actions/index.js';
import { appId } from './settings.js';
import { type MakeActionParameters, type SessionOwner } from '../types.js';

const maxContextProperties = 25;

export class ActionOwnerAbortError extends Error {
  constructor() {
    super('Action owner was aborted');
    this.name = 'ActionOwnerAbortError';
  }
}

/**
 * The key of the owner of an action chain in the context its actions share.
 */
const chainOwner = Symbol('chainOwner');

export type ActionContext = Record<string, any> & {
  [chainOwner]?: { current: SessionOwner };
};

/**
 * Let an action chain continue as the app member it signs in, or as a guest after it signs out.
 *
 * @param context The context of the action which signs in or out.
 * @param owner The new owner, or null if the session has been replaced meanwhile.
 */
export function continueAs(context: ActionContext, owner: SessionOwner | null): void {
  const chain = context[chainOwner];
  if (chain && owner) {
    chain.current = owner;
  }
}

/**
 * Get who the actions of a chain act for.
 *
 * @param context The context of an action of the chain.
 * @returns The owner of the chain, if the app has app members.
 */
export function getChainOwner(context: ActionContext): SessionOwner | undefined {
  return context[chainOwner]?.current;
}

export function isActionOwnerAbortError(error: unknown): error is ActionOwnerAbortError {
  return error instanceof ActionOwnerAbortError;
}

function isOwnerAbortReason(error: unknown, signal: AbortSignal | undefined): boolean {
  return Boolean(signal?.aborted && error === signal.reason);
}

/**
 * Parameters to pass to `makeActions`.
 *
 * @see makeActions
 */
export type MakeActionsParams = Omit<MakeActionParameters<ActionDefinition>, 'definition'> & {
  actions: Record<string, ActionType>;
  context: { actions?: Record<string, ActionDefinition> };
};

type CreateActionParams<T extends ActionDefinition['type']> = MakeActionParameters<
  Extract<ActionDefinition, { type: T }>
>;

function getActionSummary(
  definition: ActionDefinition | null | undefined,
  type: ActionDefinition['type'],
): Record<string, unknown> {
  return {
    type,
    resource: definition && 'resource' in definition ? definition.resource : undefined,
    hasRemapBefore: has(definition, 'remapBefore'),
    hasRemapAfter: has(definition, 'remapAfter'),
    hasOnSuccess: Boolean(definition?.onSuccess),
    hasOnError: Boolean(definition?.onError),
  };
}

function getErrorContext(error: unknown): Record<string, unknown> | undefined {
  if (typeof error !== 'object' || error == null) {
    return;
  }
  const axiosError = error as {
    config?: { method?: string; url?: string };
    response?: { data?: unknown; status?: number };
  };
  if (!axiosError.config && !axiosError.response) {
    return;
  }
  return {
    method: axiosError.config?.method,
    url: axiosError.config?.url,
    responseStatus: axiosError.response?.status,
    hasResponseBody: axiosError.response?.data != null,
  };
}

function getValueSummary(value: unknown): Record<string, unknown> {
  if (value == null) {
    return { type: String(value) };
  }
  if (Array.isArray(value)) {
    return { length: value.length, type: 'array' };
  }
  if (typeof value === 'object') {
    return {
      keys: Object.keys(value).slice(0, maxContextProperties),
      type:
        typeof Blob !== 'undefined' && value instanceof Blob ? value.constructor.name : 'object',
    };
  }
  return { type: typeof value };
}

function getActionBreadcrumbData(
  type: ActionDefinition['type'],
  prefix: string,
  prefixIndex: string,
): Record<string, string> {
  return { path: prefix, pathIndex: prefixIndex, type };
}

function shouldCaptureActionError(type: ActionDefinition['type'], error: unknown): boolean {
  return (
    error != null &&
    (!isAxiosError(error) ||
      (error.code !== AxiosError.ERR_NETWORK &&
        error.code !== AxiosError.ERR_CANCELED &&
        // The token endpoint answers a wrong email or password with 400, which is user input.
        !(type === 'app.member.login' && error.response?.status === 400)))
  );
}

/**
 * Create a callable action for an action definition and context.
 *
 * @param params The context to create an action for.
 * @returns An action as it is injected into a block by the SDK.
 */
export function createAction<T extends ActionDefinition['type']>({
  definition,
  extraCreators,
  pageReady,
  prefix,
  prefixIndex,
  remap: localRemap,
  ...params
}: CreateActionParams<T>): Extract<Action, { type: T }> {
  const { getAppMemberInfo, getAppMemberSelectedGroup } = params;
  const type = (definition?.type ?? 'noop') as T;
  const actionCreator = has(actionCreators, type)
    ? actionCreators[type]!
    : has(extraCreators, type)
      ? extraCreators![type]!
      : actionCreators.noop!;

  const [dispatch, properties] = actionCreator({
    ...params,
    // @ts-expect-error TS2345
    definition,
    extraCreators,
    remap: localRemap,
    prefix,
    prefixIndex,
  });
  // Name the function to enhance stack traces.
  Object.defineProperty(dispatch, 'name', { value: `${type}[implementation]` });

  const onSuccess =
    definition?.onSuccess &&
    createAction({
      ...params,
      definition: definition.onSuccess,
      extraCreators,
      pageReady,
      prefix: `${prefix}.onSuccess`,
      prefixIndex: `${prefixIndex}.onSuccess`,
      remap: localRemap,
    });
  const onError =
    definition?.onError &&
    createAction({
      ...params,
      definition: definition.onError,
      extraCreators,
      pageReady,
      prefix: `${prefix}.onError`,
      prefixIndex: `${prefixIndex}.onError`,
      remap: localRemap,
    });

  const action = (async (args?: any, context?: ActionContext) => {
    await pageReady;
    const chain = context?.[chainOwner] ?? (params.owner && { current: params.owner });
    const isOwnerReplaced = (): boolean => chain != null && !chain.current.isActive;
    let result;
    let updatedContext: ActionContext | undefined;
    let data: unknown;

    addBreadcrumb({
      category: 'appsemble.action',
      data: { ...getActionBreadcrumbData(type, prefix, prefixIndex), status: 'started' },
    });

    try {
      try {
        if (isOwnerReplaced()) {
          throw new ActionOwnerAbortError();
        }

        data = has(definition, 'remapBefore')
          ? localRemap(definition.remapBefore ?? null, args, context)
          : has(definition, 'remap')
            ? localRemap(definition.remap ?? null, args, context)
            : args;

        updatedContext = {
          ...context,
          ...(chain && { [chainOwner]: chain }),
          history: [...(context?.history ?? []), data],
        };

        result =
          params.shouldDispatch?.(type) === false ? data : await dispatch(data, updatedContext);
        if (isOwnerReplaced()) {
          throw new ActionOwnerAbortError();
        }

        if (has(definition, 'remapAfter')) {
          result = localRemap(definition.remapAfter ?? null, result, updatedContext);
        }
        addBreadcrumb({
          category: 'appsemble.action',
          data: { ...getActionBreadcrumbData(type, prefix, prefixIndex), success: type },
        });
      } catch (error: unknown) {
        // A chain that fails because its owner was unmounted, because someone else signed in or
        // out, or because its login ended without a session, stops without running success or error
        // handlers, because the work it was waiting for can no longer arrive.
        if (isOwnerAbortReason(error, params.getSignal?.()) || isActionOwnerAbortError(error)) {
          throw new ActionOwnerAbortError();
        }
        addBreadcrumb({
          category: 'appsemble.action',
          data: { ...getActionBreadcrumbData(type, prefix, prefixIndex), failed: type },
          level: 'warning',
        });
        if (onError) {
          return await onError(error, updatedContext ?? context);
        }
        throw error;
      }

      if (onSuccess) {
        return await onSuccess(result, updatedContext);
      }
      return result;
    } catch (error) {
      if (isActionOwnerAbortError(error)) {
        throw error;
      }
      if (!(error instanceof ActionError) && shouldCaptureActionError(type, error)) {
        const appMemberInfo = getAppMemberInfo?.();
        const selectedGroup = getAppMemberSelectedGroup?.();

        captureException(error, {
          contexts: {
            appsembleAction: {
              ...getActionSummary(definition, type),
              path: prefix,
              pathIndex: prefixIndex,
              input: getValueSummary(args),
              remappedInput: getValueSummary(data),
              contextHistoryLength: updatedContext?.history?.length,
              error: getErrorContext(error),
            },
            appsembleAppMember: {
              id: appMemberInfo?.sub,
              role: appMemberInfo?.role,
              selectedGroupId: selectedGroup?.id,
              selectedGroupRole: selectedGroup?.role,
            },
          },
          tags: {
            actionPath: prefix,
            actionType: type,
            appId: String(appId),
          },
        });
      }
      throw new ActionError({ cause: error, data: args, definition });
    }
  }) as Omit<Action, string> as Extract<Action, { type: T }>;
  // Name the function to enhance stack traces.
  Object.defineProperty(action, 'name', { value: `${type}[wrapper]` });
  action.type = type;
  // @ts-expect-error for backwards compatibility with blocks using @appsemble/sdk < 0.18.6
  action.dispatch = action;

  return Object.assign(action, properties);
}

/**
 * Create action implementations from a mapping of action definitions.
 *
 * Typically the return value is passed to a block built using `@appsemble/sdk`.
 *
 * @param params Parameters which define how to implement the actions.
 * @returns A mapping of action definitions.
 */
export function makeActions({
  actions,
  context,
  prefix,
  prefixIndex,
  ...params
}: MakeActionsParams): Record<string, Action> {
  const actionMap: Record<string, Action> = {};
  const keys = actions ? Object.keys(actions) : [];
  if (keys.includes('$any') && context?.actions) {
    keys.push(...Object.keys(context.actions));
  }

  for (const key of new Set(keys)) {
    if (key !== '$any') {
      actionMap[key] = createAction({
        ...params,
        // @ts-expect-error 2322 null is not assignable to type (strictNullChecks)
        definition: context?.actions?.[key],
        prefix: `${prefix}.actions.${key}`,
        prefixIndex: `${prefixIndex}.actions.${key}`,
      });
    }
  }

  return actionMap;
}

export function createTestAction<T extends ActionDefinition['type']>(
  params: SetRequired<Partial<CreateActionParams<T>>, 'definition'>,
): Extract<Action, { type: T }> {
  return createAction<T>({
    // @ts-expect-error 2322 null is not assignable to type (strictNullChecks)
    appDefinition: null,
    // @ts-expect-error 2322 null is not assignable to type (strictNullChecks)
    definition: null,
    // eslint-disable-next-line unicorn/prefer-event-target
    ee: new EventEmitter(),
    // @ts-expect-error 2322 null is not assignable to type (strictNullChecks)
    extraCreators: null,
    // @ts-expect-error 2322 null is not assignable to type (strictNullChecks)
    flowActions: null,
    getAppMessage: ({ defaultMessage }) => new IntlMessageFormat(defaultMessage ?? ''),
    // @ts-expect-error 2322 null is not assignable to type (strictNullChecks)
    navigate: null,
    pageReady: Promise.resolve(),
    // @ts-expect-error 2322 null is not assignable to type (strictNullChecks)
    appStorage: null,
    // @ts-expect-error 2322 null is not assignable to type (strictNullChecks)
    prefix: null,
    // @ts-expect-error 2322 null is not assignable to type (strictNullChecks)
    prefixIndex: null,
    // @ts-expect-error 2322 null is not assignable to type (strictNullChecks)
    pushNotifications: null,
    remap: (remapper, data, context) =>
      remap(remapper, data, {
        getMessage: ({ defaultMessage }) => new IntlMessageFormat(defaultMessage ?? ''),
        // @ts-expect-error 2322 null is not assignable to type (strictNullChecks)
        getVariable: params.getAppVariable,
        appId,
        url: 'https://example.com/en/example',
        appUrl: 'https://example.com',
        // @ts-expect-error 2322 null is not assignable to type (strictNullChecks)
        appMemberInfo: null,
        context: context ?? {},
        locale: defaultLocale,
      }),
    params: {
      lang: 'en',
    },
    // @ts-expect-error 2322 null is not assignable to type (strictNullChecks)
    showDialog: null,
    // @ts-expect-error 2322 null is not assignable to type (strictNullChecks)
    showShareDialog: null,
    // @ts-expect-error 2322 null is not assignable to type (strictNullChecks)
    showMessage: null,
    appMemberGroups: [],
    // @ts-expect-error 2322 null is not assignable to type (strictNullChecks)
    addAppMemberGroup: null,
    // @ts-expect-error 2322 null is not assignable to type (strictNullChecks)
    getAppMemberInfo: null,
    // @ts-expect-error 2322 null is not assignable to type (strictNullChecks)
    passwordLogin: null,
    // @ts-expect-error 2322 null is not assignable to type (strictNullChecks)
    passwordLogout: null,
    // @ts-expect-error 2322 null is not assignable to type (strictNullChecks)
    setAppMemberInfo: null,
    // @ts-expect-error 2322 null is not assignable to type (strictNullChecks)
    refetchDemoAppMembers: null,
    // @ts-expect-error 2322 null is not assignable to type (strictNullChecks)
    getAppMemberSelectedGroup: null,
    setAppMemberSelectedGroup: () => null,
    ...params,
  });
}
