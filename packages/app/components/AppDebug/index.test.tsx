import { fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { type ComponentChildren } from 'preact';
import { expect, it, vi } from 'vitest';

import { AppDebug } from './index.js';
import { IconTestWrapper } from '../../utils/test-utils.js';
import { IntlProvider } from '../IntlProvider/index.js';

const { logout } = vi.hoisted(() => ({ logout: vi.fn() }));

vi.mock('../AppMemberProvider/index.js', () => ({ useAppMember: () => ({ logout }) }));

vi.mock('../AppDefinitionProvider/index.js', () => ({
  useAppDefinition: () => ({ definition: { name: 'Test App', pages: [] } }),
}));

vi.mock('../BuiltinPage/index.js', () => ({
  // eslint-disable-next-line @typescript-eslint/naming-convention
  BuiltinPage: ({ children }: { children: ComponentChildren }) => children,
}));

vi.mock('../AppMessagesProvider/index.js', () => ({
  useAppMessages: () => ({
    getAppMessage: ({ defaultMessage }: { defaultMessage: string }) => ({
      format: () => defaultMessage,
    }),
  }),
}));

it('should finish signing out before leaving the page', async () => {
  let finishLogout: () => void;
  logout.mockReturnValue(
    new Promise<void>((resolve) => {
      finishLogout = resolve;
    }),
  );
  window.history.replaceState(null, '', '/en/debug');
  render(
    <IntlProvider locale="en">
      <AppDebug />
    </IntlProvider>,
    { wrapper: IconTestWrapper },
  );
  fireEvent.click(screen.getByRole('button', { name: 'Clean state' }));
  await new Promise((resolve) => {
    setTimeout(resolve);
  });
  expect(window.location.pathname).toBe('/en/debug');

  finishLogout!();

  await waitFor(() => expect(window.location.pathname).toBe('/Login'));
});
