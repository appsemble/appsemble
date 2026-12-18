import { type ReactNode, useEffect } from 'react';
import { type Blocker, useBlocker } from 'react-router';

function usePrompt(message: string, blocker: Blocker): void {
  useEffect(() => {
    if (blocker.state === 'blocked') {
      // eslint-disable-next-line no-alert
      const confirm = window.confirm(message);
      if (confirm) {
        // A blocked back or forward navigation restores the history position first
        setTimeout(() => blocker.proceed());
      } else {
        blocker.reset();
      }
    }
  }, [blocker, message]);
}

interface PromptProps {
  readonly message: string;
  readonly when?: boolean;
}

export function Prompt({ message, when = true }: PromptProps): ReactNode {
  const blocker = useBlocker(when);
  usePrompt(message, blocker);
  return null;
}
