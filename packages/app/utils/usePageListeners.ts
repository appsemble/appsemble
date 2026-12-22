import { type EventEmitter } from 'events';

import { type Action, type ActionDefinition, type PageDefinition } from '@appsemble/lang-sdk';
import { noop } from '@appsemble/utils';
import { type RefObject } from 'preact';
import { useEffect, useLayoutEffect, useMemo, useRef } from 'preact/hooks';

import { ActionOwnerAbortError, type MakeActionsParams } from './makeActions.js';
import { useAppMember } from '../components/AppMemberProvider/index.js';
import { type PageRemap } from '../types.js';

interface PageListenersParams {
  /**
   * Create actions of the page.
   */
  createActions: (overrides: Partial<MakeActionsParams>) => Record<string, Action>;

  /**
   * The event emitter of the page.
   */
  ee: EventEmitter;

  /**
   * The page whose events to listen to, if any.
   */
  pageDefinition: PageDefinition | null | undefined;

  /**
   * The route parameters of the page.
   */
  params: MakeActionsParams['params'];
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

type ActionTypes = Set<ActionDefinition['type']>;

// These actions only move the view, so a chain continues without them if the user went elsewhere.
const navigationActions: ActionTypes = new Set(['link', 'link.back', 'link.next', 'scroll']);

// These actions wait for the user or for the flow, so a chain can't continue without them.
const interactiveActions: ActionTypes = new Set([
  'dialog',
  'flow.back',
  'flow.cancel',
  'flow.finish',
  'flow.next',
  'flow.to',
  'share',
]);

const sessionActions: ActionTypes = new Set([
  'app.member.login',
  'app.member.logout',
  'app.member.register',
]);

// A chain that takes the user elsewhere itself goes on from there.
const movingActions: ActionTypes = new Set([
  ...sessionActions,
  'flow.back',
  'flow.next',
  'flow.to',
  'group.selected.update',
  'link',
  'link.back',
  'link.next',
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
 * @param params The page and how to create its actions.
 */
export function usePageListeners({
  createActions,
  ee,
  pageDefinition,
  params,
  remap,
  step,
  stepRef,
}: PageListenersParams): void {
  const { appMemberInfoRef } = useAppMember();

  // Aborted when the user leaves the page or opens it for other parameters.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const controller = useMemo(() => new AbortController(), [pageDefinition, params]);
  useLayoutEffect(() => () => controller.abort(), [controller]);

  // Identifies one visit to the page and step, so coming back to a step is a new visit.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const visit = useMemo(() => Symbol('visit'), [controller, step]);

  const latest = useRef<{
    createActions: PageListenersParams['createActions'];
    remap: PageRemap;
    signal: AbortSignal;
    visit?: symbol;
  }>(null);
  latest.current = { createActions, remap, signal: controller.signal, visit };
  useLayoutEffect(
    () => () => {
      delete latest.current!.visit;
    },
    [],
  );

  useEffect(() => {
    if (!pageDefinition || pageDefinition.type === 'container' || !pageDefinition.events) {
      return;
    }

    const cleanups = Object.entries(pageDefinition.events.listen).map(([name, eventName]) => {
      const listener = (data: unknown, error: unknown): void => {
        if (error) {
          return;
        }

        const received = latest.current!;
        const receivedContext = {
          stepRef: { current: stepRef.current },
          url: window.location.href,
        };
        let memberId = appMemberInfoRef.current?.sub;
        let expectedVisit = received.visit;
        let previous: ActionDefinition['type'] | undefined;

        const { [name]: action } = received.createActions({
          actions: { [name]: {} },
          remap: (remapper, input, context) =>
            received.remap(remapper, input, context, receivedContext),
          shouldDispatch(type) {
            const { visit: currentVisit } = latest.current!;
            const currentMemberId = appMemberInfoRef.current?.sub;
            if (previous && sessionActions.has(previous)) {
              memberId = currentMemberId;
            }
            if (previous && movingActions.has(previous)) {
              expectedVisit = currentVisit;
            }

            const isStale = currentVisit !== expectedVisit;
            if (currentMemberId !== memberId || (isStale && interactiveActions.has(type))) {
              throw new ActionOwnerAbortError();
            }
            if (isStale && navigationActions.has(type)) {
              return false;
            }
            previous = type;
            return true;
          },
          signal: received.signal,
        });

        const queue = queues.get(ee) ?? new Map<string, Promise<unknown>>();
        queues.set(ee, queue);
        const id = `${pageDefinition.name}.${name}`;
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
  }, [appMemberInfoRef, ee, pageDefinition, stepRef]);
}
