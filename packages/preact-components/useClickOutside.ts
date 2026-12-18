import { type RefObject } from 'preact';
import { useCallback } from 'preact/hooks';

import { useEventListener } from './index.js';

/**
 * Run a function when the user clicks outside of an element.
 *
 * @param ref A ref for the HTML element.
 * @param handler The function to run.
 * @param exceptionRef A ref which is exempt from triggering the handler.
 */
export function useClickOutside(
  ref: RefObject<Element | null>,
  handler: (event: Event) => void,
  exceptionRef?: RefObject<Element | null>,
): void {
  const listener = useCallback(
    (event: Event): void => {
      if (!ref.current) {
        return;
      }

      const composedPath = event.composedPath();

      // Do nothing if clicking ref's element or descendent elements
      if (composedPath.includes(ref.current)) {
        return;
      }
      if (exceptionRef?.current && composedPath.includes(exceptionRef.current)) {
        return;
      }

      handler(event);
    },
    [exceptionRef, handler, ref],
  );

  useEventListener(document, 'mousedown', listener);
  useEventListener(document, 'touchstart', listener);
}
