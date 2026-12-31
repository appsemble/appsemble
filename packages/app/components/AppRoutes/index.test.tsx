import { type AppDefinition } from '@appsemble/lang-sdk';
import { render, screen, waitFor } from '@testing-library/preact';
import { userEvent } from '@testing-library/user-event';
import { type VNode } from 'preact';
import { Route, Router } from 'wouter-preact';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AppRoutes } from './index.js';
import * as appDefinitionProvider from '../AppDefinitionProvider/index.js';
import * as appMemberProvider from '../AppMemberProvider/index.js';
import * as appMessagesProvider from '../AppMessagesProvider/index.js';
import { IntlProvider } from '../IntlProvider/index.js';
import { useLocationString } from '../../utils/useLocationString.js';
import { useRawLocation } from '../../utils/useRawLocation.js';

vi.mock('../AppDebug/index.js', () => ({
  // eslint-disable-next-line @typescript-eslint/naming-convention
  AppDebug: () => <p>Debug route</p>,
}));
vi.mock('../AppInvite/index.js', () => ({
  // eslint-disable-next-line @typescript-eslint/naming-convention
  AppInvite: () => <p>App invite route</p>,
}));
vi.mock('../AppSettings/index.js', () => ({
  // eslint-disable-next-line @typescript-eslint/naming-convention
  AppSettings: () => <p>Settings route</p>,
}));
vi.mock('../EditPassword/index.js', () => ({
  // eslint-disable-next-line @typescript-eslint/naming-convention
  EditPassword: () => <p>Edit password route</p>,
}));
vi.mock('../GroupInvite/index.js', () => ({
  // eslint-disable-next-line @typescript-eslint/naming-convention
  GroupInvite: () => <p>Group invite route</p>,
}));
vi.mock('../Login/index.js', () => ({
  // eslint-disable-next-line @typescript-eslint/naming-convention
  Login: () => <p>Login route</p>,
}));
vi.mock('../OpenIDCallback/index.js', () => ({
  // eslint-disable-next-line @typescript-eslint/naming-convention
  OpenIDCallback: () => <p>Callback route</p>,
}));
vi.mock('../Page/index.js', async () => {
  const { Link, Route: MockRoute, useLocation: useMockLocation } = await import('wouter-preact');
  const { Redirect } = await import('../Redirect/index.js');
  return {
    // eslint-disable-next-line @typescript-eslint/naming-convention
    Page: () => (
      <main tabIndex={-1}>
        <p>Page route</p>
        <input aria-label="Note" />
        <Link to="/en/about">About</Link>
        <Link to="/en/home/details">Details tab</Link>
        <MockRoute path="/:lang/:pageId/details">
          <p>Details tab content</p>
        </MockRoute>
        {/* A container page redirects to its first sub page after it renders. */}
        {useMockLocation()[0] === '/en/container' ? <Redirect to="/en/child" /> : null}
      </main>
    ),
  };
});
vi.mock('../Register/index.js', () => ({
  // eslint-disable-next-line @typescript-eslint/naming-convention
  Register: () => <p>Register route</p>,
}));
vi.mock('../ResetPassword/index.js', () => ({
  // eslint-disable-next-line @typescript-eslint/naming-convention
  ResetPassword: () => <p>Reset password route</p>,
}));
vi.mock('../SentryFeedback/index.js', () => ({
  // eslint-disable-next-line @typescript-eslint/naming-convention
  SentryFeedback: () => <p>Feedback route</p>,
}));
vi.mock('../TitleBar/index.js', () => ({
  // eslint-disable-next-line @typescript-eslint/naming-convention
  AppBar: () => null,
}));
vi.mock('../Verify/index.js', () => ({
  // eslint-disable-next-line @typescript-eslint/naming-convention
  Verify: () => <p>Verify route</p>,
}));

function LocationProbe(): VNode {
  return <p>{useLocationString()}</p>;
}

function mockAppMember(values: object): void {
  vi.spyOn(appMemberProvider, 'useAppMember').mockReturnValue({
    appMemberRoles: [],
    isLoggedIn: false,
    owner: { id: 0, isActive: true },
    session: { status: 'signed-out', memberId: null },
    ...values,
  } as never);
}

interface RenderOptions {
  appMessages?: Record<string, string>;
  messagesReady?: boolean;
}

function renderRoutes(
  path: string,
  { appMessages = {}, messagesReady = true }: RenderOptions = {},
): () => void {
  vi.spyOn(appMessagesProvider, 'useAppMessages').mockReturnValue({
    getAppMessage: ({ defaultMessage, id }: { defaultMessage?: string; id: string }) => ({
      format: () => appMessages[id] ?? defaultMessage ?? '',
    }),
    getMessage: () => ({ format: () => '' }),
    messagesReady,
  } as never);

  window.history.replaceState(null, '', path);
  const app = (): VNode => (
    <IntlProvider locale="en" messages={{}}>
      <Router hook={useRawLocation}>
        <Route path="/:lang/*?">
          <LocationProbe />
          <AppRoutes />
        </Route>
      </Router>
    </IntlProvider>
  );
  const { rerender } = render(app());
  return () => rerender(app());
}

function mockPages(...names: string[]): void {
  vi.spyOn(appDefinitionProvider, 'useAppDefinition').mockReturnValue({
    definition: {
      name: 'Test App',
      defaultPage: 'Home',
      pages: names.map((name) => ({ name, blocks: [] })),
      security: { default: { policy: 'everyone', role: 'User' }, roles: { User: {} } },
    } as unknown as AppDefinition,
    demoMode: false,
    revision: 1,
    blockManifests: [],
  });
}

beforeEach(() => {
  mockPages('Home', 'About');
  mockAppMember({});
});

describe('AppRoutes', () => {
  it('should render a built-in route at its English path when it is not translated', async () => {
    renderRoutes('/en/Settings?tab=profile');
    await waitFor(() => expect(screen.getByText('Settings route')).not.toBeNull());
    expect(screen.getByText('/en/Settings?tab=profile')).not.toBeNull();
  });

  it('should redirect an English built-in path to the translated route', async () => {
    renderRoutes('/nl/Settings?tab=profile#password', {
      appMessages: { 'routes.Settings': 'Preferences' },
    });
    await waitFor(() =>
      expect(screen.getByText('/nl/Preferences?tab=profile#password')).not.toBeNull(),
    );
    expect(screen.getByText('Settings route')).not.toBeNull();
  });

  it('should render a translated built-in route at its translated path', async () => {
    renderRoutes('/nl/InLoggen', { appMessages: { 'routes.Login': 'InLoggen' } });
    await waitFor(() => expect(screen.getByText('Login route')).not.toBeNull());
    expect(screen.getByText('/nl/InLoggen')).not.toBeNull();
  });

  it('should render a translated built-in route whose segment has special characters', async () => {
    renderRoutes('/fr/Caf%C3%A9%20(menu)', {
      appMessages: { 'routes.Settings': 'Café (menu)' },
    });
    await waitFor(() => expect(screen.getByText('Settings route')).not.toBeNull());
  });

  it('should render a page whose path is a built-in route in lowercase', async () => {
    renderRoutes('/en/login');
    await waitFor(() => expect(screen.getByText('Page route')).not.toBeNull());
    expect(screen.queryByText('Login route')).toBeNull();
  });

  it('should match the sub routes of a page regardless of case', async () => {
    renderRoutes('/en/home/Details');
    await waitFor(() => expect(screen.getByText('Details tab content')).not.toBeNull());
  });

  it('should redirect an unknown path to the translated default page', async () => {
    renderRoutes('/nl', { appMessages: { 'pages.home': 'Start' } });
    await waitFor(() => expect(screen.getByText('/nl/start')).not.toBeNull());
    expect(screen.getByText('Page route')).not.toBeNull();
  });

  it.each(['Login', 'Register'])(
    'should send a logged in member from the %s route to the default page',
    async (route) => {
      mockAppMember({ isLoggedIn: true });
      renderRoutes(`/nl/${route}`, { appMessages: { 'pages.home': 'Start' } });
      await waitFor(() => expect(screen.getByText('/nl/start')).not.toBeNull());
      expect(screen.getByText('Page route')).not.toBeNull();
    },
  );

  describe('with a custom login page and a pending TOTP step', () => {
    beforeEach(() => {
      vi.spyOn(appDefinitionProvider, 'useAppDefinition').mockReturnValue({
        definition: {
          name: 'Test App',
          defaultPage: 'Home',
          pages: [
            { name: 'Home', blocks: [], roles: ['User'] },
            { name: 'Login', blocks: [] },
          ],
          security: { default: { policy: 'everyone', role: 'User' }, roles: { User: {} } },
        },
      } as never);
      mockAppMember({ totpPending: {} });
    });

    it.each(['/en/login', '/en/Login', '/en/home', '/en/Register'])(
      'should render the built-in login at %s',
      (path) => {
        renderRoutes(path);
        expect(screen.getByText('Login route')).not.toBeNull();
        expect(screen.getByText(path)).not.toBeNull();
      },
    );

    it('should let the callback route finish its own login', () => {
      renderRoutes('/en/Callback');
      expect(screen.getByText('Callback route')).not.toBeNull();
    });
  });

  it('should start the open page again for another app member or guest', async () => {
    const member = { isLoggedIn: true, owner: { id: 1, isActive: true } };
    mockAppMember(member);
    const rerender = renderRoutes('/en/home');
    await userEvent.type(screen.getByLabelText('Note'), 'Mine');

    mockAppMember({ ...member, session: { status: 'unreachable', memberId: 'member' } });
    rerender();
    expect(screen.getByLabelText<HTMLInputElement>('Note').value).toBe('Mine');

    mockAppMember({ owner: { id: 2, isActive: true } });
    rerender();
    expect(screen.getByLabelText<HTMLInputElement>('Note').value).toBe('');
  });

  describe('after the server refused the session', () => {
    const logout = vi.fn();

    beforeEach(() => {
      mockAppMember({ logout, session: { status: 'refused', memberId: 'member' } });
    });

    it('should ask to log in again in place of the page', async () => {
      renderRoutes('/en/about?tab=1');
      expect(screen.queryByText('Page route')).toBeNull();
      expect(logout).not.toHaveBeenCalled();

      await userEvent.click(screen.getByRole('link', { name: 'Log in again' }));

      expect(screen.getByText('Login route')).not.toBeNull();
      expect(
        screen.getByText(`/en/Login?${new URLSearchParams({ redirect: '/en/about?tab=1' })}`),
      ).not.toBeNull();
    });

    it('should let the user continue as a guest', async () => {
      renderRoutes('/en/about');

      await userEvent.click(screen.getByRole('button', { name: 'Continue as a guest' }));

      expect(logout).toHaveBeenCalledTimes(1);
    });

    it.each(['Login', 'Register'])('should show the custom %s page of the app', (name) => {
      mockPages('Home', name);

      renderRoutes(`/en/${name}`);

      expect(screen.getByText('Page route')).not.toBeNull();
    });
  });

  it('should leave focus alone on the first page the app redirects to', async () => {
    renderRoutes('/en');
    await waitFor(() => expect(screen.getByText('/en/home')).not.toBeNull());
    expect(document.activeElement).toBe(document.body);
  });

  it('should leave focus alone on a page the first page redirects to', async () => {
    renderRoutes('/en/container');
    await waitFor(() => expect(screen.getByText('/en/child')).not.toBeNull());
    expect(document.activeElement).toBe(document.body);
  });

  it('should move focus to the page after navigating to another page', async () => {
    vi.spyOn(navigator.userActivation, 'hasBeenActive', 'get').mockReturnValue(true);
    renderRoutes('/en/home');
    await userEvent.click(screen.getByRole('link', { name: 'About' }));
    await waitFor(() => expect(screen.getByText('/en/about')).not.toBeNull());
    expect(document.activeElement).toBe(screen.getByRole('main'));
  });

  it('should keep focus on the link after navigating within the page', async () => {
    renderRoutes('/en/home');
    const link = screen.getByRole('link', { name: 'Details tab' });
    await userEvent.click(link);
    await waitFor(() => expect(screen.getByText('/en/home/details')).not.toBeNull());
    expect(document.activeElement).toBe(link);
  });

  it('should render the loader until the messages of the current language are loaded', () => {
    renderRoutes('/nl/Settings', {
      appMessages: { 'routes.Settings': 'Preferences' },
      messagesReady: false,
    });
    expect(document.querySelector('.appsemble-loader')).not.toBeNull();
    expect(screen.queryByText('Settings route')).toBeNull();
    expect(screen.getByText('/nl/Settings')).not.toBeNull();
  });
});
