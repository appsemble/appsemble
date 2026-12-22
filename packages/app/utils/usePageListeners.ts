import { type EventEmitter } from 'events';

import { type ActionDefinition, type PageDefinition } from '@appsemble/lang-sdk';
import { noop } from '@appsemble/utils';
import { type RefObject } from 'preact';
import { useEffect, useLayoutEffect, useMemo, useRef } from 'preact/hooks';

import { ActionOwnerAbortError, makeActions, type MakeActionsParams } from './makeActions.js';
import { type PageRemap } from '../types.js';

interface PageListenersParams extends Omit<
  MakeActionsParams,
  'actions' | 'context' | 'pageReady' | 'remap' | 'shouldDispatch' | 'signal'
> {
  remap: PageRemap;

  /**
   * The index of the active step of a flow or loop page.
   */
  step?: number;

  /**
   * The data of the active step of a loop page.
   */
  stepRef: RefObject<unknown>;
}

// These actions only move the view, so a chain continues without them once its page is left.
const navigationActions = new Set<ActionDefinition['type']>([
  'link',
  'link.back',
  'link.next',
  'scroll',
]);

// These actions wait for the user or for the flow, so a chain can't continue without them.
const interactiveActions = new Set<ActionDefinition['type']>([
  'dialog',
  'flow.back',
  'flow.cancel',
  'flow.finish',
  'flow.next',
  'flow.to',
  'share',
]);

const sessionActions = new Set<ActionDefinition['type']>([
  'app.member.login',
  'app.member.logout',
  'app.member.register',
]);

// The last run of each page listener. An event emitter lives as long as the page component, so
// runs that started before navigating away still precede those after coming back.
const queues = new WeakMap<EventEmitter, Map<string, Promise<unknown>>>();

/**
 * Run the actions of a page for the events it listens to.
 *
 * The runs of one listener follow each other in the order of the events. Each run uses the page as
 * it was when the event was received.
 *
 * @param ee The event emitter of the page.
 * @param pageDefinition The page whose events to listen to, if any.
 * @param params The parameters to create the actions with.
 */
export function usePageListeners(
  ee: EventEmitter,
  pageDefinition: PageDefinition | null | undefined,
  { step, stepRef, ...params }: PageListenersParams,
): void {
  // Aborted when the user leaves the page or opens it for other parameters.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const controller = useMemo(() => new AbortController(), [pageDefinition, params.params]);
  useLayoutEffect(() => () => controller.abort(), [controller]);

  const latest = useRef({ params, signal: controller.signal, step });
  latest.current = { params, signal: controller.signal, step };

  useEffect(() => {
    if (!pageDefinition || pageDefinition.type === 'container' || !pageDefinition.events) {
      return;
    }

    const cleanups = Object.entries(pageDefinition.events.listen).map(([name, eventName]) => {
      const listener = (data: unknown, error: unknown): void => {
        if (error) {
          return;
        }

        const { params: actionParams, signal, step: receivedStep } = latest.current;
        const { getAppMemberInfo, prefix, remap } = actionParams;
        const received = { stepRef: { current: stepRef.current }, url: window.location.href };
        let memberId = getAppMemberInfo()?.sub;
        let changedMember = false;

        const { [name]: action } = makeActions({
          ...actionParams,
          actions: { [name]: {} },
          context: pageDefinition,
          pageReady: Promise.resolve(),
          remap: (remapper, input, context) => remap(remapper, input, context, received),
          shouldDispatch(type) {
            const currentMemberId = getAppMemberInfo()?.sub;
            if (changedMember) {
              memberId = currentMemberId;
            }
            changedMember = sessionActions.has(type);
            const isStale = signal.aborted || latest.current.step !== receivedStep;
            if (currentMemberId !== memberId || (isStale && interactiveActions.has(type))) {
              throw new ActionOwnerAbortError();
            }
            return !(signal.aborted && navigationActions.has(type));
          },
          signal,
        });

        const queue = queues.get(ee) ?? new Map<string, Promise<unknown>>();
        queues.set(ee, queue);
        const id = `${prefix}.actions.${name}`;
        // The action reports its own errors, so the next run only has to wait for it.
        queue.set(
          id,
          Promise.resolve(queue.get(id))
            .then(() => action(data))
            .catch(noop),
        );
      };

      ee.on(eventName, listener);
      return () => ee.off(eventName, listener);
    });

    return () => {
      for (const cleanup of cleanups) {
        cleanup();
      }
    };
  }, [ee, pageDefinition, stepRef]);
}
