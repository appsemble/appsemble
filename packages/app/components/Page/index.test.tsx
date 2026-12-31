import { type AppDefinition, type PageDefinition } from '@appsemble/lang-sdk';
import { type BootstrapParams } from '@appsemble/sdk';
import { noop } from '@appsemble/utils';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import axios from 'axios';
import MockAdapter from 'axios-mock-adapter';
import { IntlMessageFormat } from 'intl-messageformat';
import { type ComponentChildren, type VNode } from 'preact';
import { Link, Route, Switch } from 'wouter-preact';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { Page } from './index.js';
import { IntlProvider } from '../IntlProvider/index.js';
import { MetaProvider } from '../Meta/index.js';
import * as bootstrapper from '../../utils/bootstrapper.js';
import * as appDefinitionProvider from '../AppDefinitionProvider/index.js';
import * as appMemberProvider from '../AppMemberProvider/index.js';
import * as appMessagesProvider from '../AppMessagesProvider/index.js';
import * as appVariablesProvider from '../AppVariablesProvider/index.js';
import * as demoAppMembersProvider from '../DemoAppMembersProvider/index.js';
import { MenuProvider } from '../MenuProvider/index.js';
import * as serviceWorkerRegistrationProvider from '../ServiceWorkerRegistrationProvider/index.js';
import { VerifyBanner } from '../VerifyBanner/index.js';
import { IconTestWrapper } from '../../utils/test-utils.js';
import { apiUrl, appId } from '../../utils/settings.js';
import { useLocationString } from '../../utils/useLocationString.js';
import { type SessionOwner } from '../../types.js';

vi.mock('../TitleBar/index.js', () => ({
  // eslint-disable-next-line @typescript-eslint/naming-convention -- This mocks a component export.
  AppBar: ({ children }: { readonly children?: ComponentChildren }) => (
    <div data-testid="app-bar">{children}</div>
  ),
}));

// A hidden block renders nothing, which keeps the page from redirecting as an empty one does.
const block = { type: 'test', version: '0.0.0' };

function LocationProbe(): VNode {
  return <p>{useLocationString()}</p>;
}

function BuiltinPage(): VNode {
  return <span>Settings</span>;
}

const blockManifests = [
  {
    name: '@appsemble/test',
    version: '0.0.0',
    layout: 'hidden',
    files: ['test.js'],
    languages: [],
    actions: { $any: {} },
    events: { emit: { $any: {} }, listen: { $any: {} } },
  },
];

function mockApp(definition: AppDefinition): void {
  vi.spyOn(appDefinitionProvider, 'useAppDefinition').mockReturnValue({
    definition,
    demoMode: false,
    revision: 1,
    blockManifests,
    pageManifests: { events: { listen: { data: {} } } },
  } as never);
}

function renderApp(path = '/en/home', renderPage = () => <Page />): () => void {
  window.history.replaceState(null, '', path);
  const app = (): VNode => (
    <IntlProvider locale="en" messages={{}}>
      <MenuProvider>
        <VerifyBanner />
        <Route path="/:lang/:pageId/*?">{renderPage()}</Route>
      </MenuProvider>
    </IntlProvider>
  );
  const { rerender } = render(app(), { wrapper: IconTestWrapper });
  return () => rerender(app());
}

beforeEach(() => {
  // The page writes its theme to the stylesheet link the app shell renders.
  const bulma = document.createElement('link');
  bulma.id = 'bulma-style-app';
  document.head.append(bulma);
  // The block watches the mobile breakpoint, which jsdom does not implement.
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: () => ({ addEventListener: vi.fn(), removeEventListener: vi.fn() }),
  });
  vi.spyOn(appDefinitionProvider, 'useAppDefinition').mockReturnValue({
    definition: {
      name: 'Test App',
      defaultPage: 'Home',
      layout: { navigation: 'left-menu' },
      pages: [
        { name: 'Home', navigation: 'bottom', blocks: [block] },
        { name: 'About', blocks: [block] },
      ],
    } as AppDefinition,
    demoMode: false,
    revision: 1,
    blockManifests,
  } as never);
  vi.spyOn(appMemberProvider, 'useAppMember').mockReturnValue({
    appMemberGroups: [],
    appMemberInfoRef: { current: undefined },
    appMemberRoles: [],
    appMemberSelectedGroup: undefined,
    appMemberInfo: undefined,
    isLoggedIn: false,
  } as never);
  vi.spyOn(appMessagesProvider, 'useAppMessages').mockReturnValue({
    getAppMessage: ({ defaultMessage }: { defaultMessage?: string }) => ({
      format: () => defaultMessage,
    }),
    getMessage: () => ({ format: () => '' }),
  } as never);
  vi.spyOn(appVariablesProvider, 'useAppVariables').mockReturnValue({
    getVariable: vi.fn(),
  } as never);
  vi.spyOn(demoAppMembersProvider, 'useDemoAppMembers').mockReturnValue({
    refetchDemoAppMembers: vi.fn(),
  } as never);
  vi.spyOn(serviceWorkerRegistrationProvider, 'useServiceWorkerRegistration').mockReturnValue(
    {} as never,
  );
});

afterEach(() => {
  document.getElementById('bulma-style-app')?.remove();
});

it('should redirect a canonical page path to the translated path', async () => {
  vi.spyOn(appMessagesProvider, 'useAppMessages').mockReturnValue({
    getAppMessage: ({ defaultMessage, id }: { defaultMessage?: string; id: string }) => ({
      format: () => (id === 'pages.home' ? 'Start' : defaultMessage),
    }),
    getMessage: () => ({ format: () => '' }),
  } as never);
  window.history.replaceState(null, '', '/en/home?foo=bar#section');
  render(
    <IntlProvider locale="en" messages={{}}>
      <MenuProvider>
        <LocationProbe />
        <Route path="/:lang/:pageId/*?">
          <Page />
        </Route>
      </MenuProvider>
    </IntlProvider>,
    { wrapper: IconTestWrapper },
  );

  await waitFor(() => expect(screen.getByText('/en/start?foo=bar#section')).not.toBeNull());
  await waitFor(() => expect(document.querySelector('main')).not.toBeNull());
});

it('should redirect a container page to the translated path of its first sub page', async () => {
  vi.spyOn(appDefinitionProvider, 'useAppDefinition').mockReturnValue({
    definition: {
      name: 'Test App',
      defaultPage: 'Home',
      pages: [
        { name: 'Home', blocks: [block] },
        { name: 'Reports', type: 'container', pages: [{ name: 'Daily', blocks: [block] }] },
      ],
    } as AppDefinition,
    demoMode: false,
    revision: 1,
    blockManifests,
  } as never);
  vi.spyOn(appMessagesProvider, 'useAppMessages').mockReturnValue({
    getAppMessage: ({ defaultMessage, id }: { defaultMessage?: string; id: string }) => ({
      format: () => (id === 'pages.daily' ? 'Everyday' : defaultMessage),
    }),
    getMessage: () => ({ format: () => '' }),
  } as never);
  window.history.replaceState(null, '', '/en/reports?foo=bar');
  render(
    <IntlProvider locale="en" messages={{}}>
      <MenuProvider>
        <LocationProbe />
        <Route path="/:lang/:pageId/*?">
          <Page />
        </Route>
      </MenuProvider>
    </IntlProvider>,
    { wrapper: IconTestWrapper },
  );

  await waitFor(() => expect(screen.getByText('/en/everyday?foo=bar')).not.toBeNull());
});

it('should leave its navigation behind when a built-in page replaces it', async () => {
  window.history.replaceState(null, '', '/en/home');
  render(
    <IntlProvider locale="en" messages={{}}>
      <MenuProvider>
        <Link to="/en/Settings">settings</Link>
        <Switch>
          <Route path="/:lang/Settings">
            <BuiltinPage />
          </Route>
          <Route path="/:lang/:pageId/*?">
            <Page />
          </Route>
        </Switch>
      </MenuProvider>
    </IntlProvider>,
    { wrapper: IconTestWrapper },
  );
  await waitFor(() => expect(document.querySelector('nav.bottom-nav')).not.toBeNull());

  fireEvent.click(screen.getByText('settings'));

  await waitFor(() => expect(screen.getByText('Settings')).not.toBeNull());
  expect(document.querySelector('nav.bottom-nav')).toBeNull();
});

it('should resolve tab.name to its own tab when the tab list arrives after the tab rendered', async () => {
  const topics = [{ name: 'Alpha' }, { name: 'Beta' }];
  vi.spyOn(appDefinitionProvider, 'useAppDefinition').mockReturnValue({
    definition: {
      name: 'Test App',
      defaultPage: 'Topics',
      pages: [
        {
          name: 'Topics',
          type: 'tabs',
          actions: { onLoad: { type: 'event', event: 'topics', remapBefore: { static: topics } } },
          definition: {
            events: { listen: { data: 'topics' } },
            foreach: {
              name: { prop: 'name' },
              blocks: [{ ...block, events: { emit: { data: 'topics' } } }],
            },
          },
        },
      ],
    } as AppDefinition,
    demoMode: false,
    revision: 1,
    blockManifests: [{ ...blockManifests[0], events: { emit: { data: {} } } }],
    pageManifests: { events: { listen: { data: {} } } },
  } as never);
  let tabBlock: BootstrapParams | undefined;
  vi.spyOn(bootstrapper, 'callBootstrap').mockImplementation((manifest, params) => {
    tabBlock = params;
    return Promise.resolve();
  });
  renderApp('/en/topics/beta');
  await waitFor(() => expect(tabBlock).toBeDefined());

  let tabName: unknown;
  await act(async () => {
    // The tab list loads again while the Beta tab is shown. The block reads its tab name right
    // after the list arrived, before the tabs page renders it.
    await tabBlock!.events.emit.data(topics);
    tabName = tabBlock!.utils.remap({ 'tab.name': null }, null);
  });

  expect(tabName).toBe('Beta');
});

it('should name the main landmark after the page when the title bar shows the app name', async () => {
  mockApp({
    name: 'Test App',
    defaultPage: 'Home',
    layout: { titleBarText: 'appName' },
    pages: [{ name: 'Home', blocks: [block] }],
  } as AppDefinition);
  renderApp();

  expect(await screen.findByRole('main', { name: 'Home' })).not.toBeNull();
});

describe('page not found', () => {
  const security = {
    default: { policy: 'everyone', role: 'User' },
    roles: { User: {}, Admin: {} },
  };

  function renderAt(path: string): void {
    window.history.replaceState(null, '', path);
    render(
      <IntlProvider locale="en" messages={{}}>
        <MetaProvider description="" title="Test App">
          <MenuProvider>
            <LocationProbe />
            <Route path="/:lang/:pageId/*?">
              <Page />
            </Route>
          </MenuProvider>
        </MetaProvider>
      </IntlProvider>,
      { wrapper: IconTestWrapper },
    );
  }

  function mockMember(isLoggedIn: boolean, appMemberRoles: string[] = []): void {
    vi.spyOn(appMemberProvider, 'useAppMember').mockReturnValue({
      appMemberGroups: [],
      appMemberInfoRef: { current: undefined },
      appMemberRoles,
      appMemberSelectedGroup: undefined,
      isLoggedIn,
    } as never);
  }

  it('should redirect to the default page at an unknown page path when the app defines no not found page', async () => {
    renderAt('/en/does-not-exist');

    expect(await screen.findByRole('main', { name: 'Home' })).not.toBeNull();
    expect(screen.getByText('/en/home')).not.toBeNull();
  });

  it('should show the built-in page not found page at an unknown page path', async () => {
    mockApp({
      name: 'Test App',
      defaultPage: 'Home',
      notFoundPage: true,
      pages: [{ name: 'Home', blocks: [block] }],
    } as AppDefinition);
    renderAt('/en/does-not-exist?foo=bar');

    expect(await screen.findByRole('heading', { name: 'Page not found' })).not.toBeNull();
    expect(screen.getByText('/en/does-not-exist?foo=bar')).not.toBeNull();
    expect(screen.getByRole('link', { name: 'Go to the home page' }).getAttribute('href')).toBe(
      '/en',
    );
    expect(document.title).toBe('Page not found · Test App');
  });

  it('should show the not found page of the app at an unknown page path, even to guests', async () => {
    mockApp({
      name: 'Test App',
      defaultPage: 'Home',
      notFoundPage: 'Lost',
      security,
      pages: [
        { name: 'Home', blocks: [block] },
        { name: 'Lost', roles: ['Admin'], blocks: [block] },
      ],
    } as AppDefinition);
    renderAt('/en/does-not-exist');

    expect(await screen.findByRole('main', { name: 'Lost' })).not.toBeNull();
    expect(screen.getByText('/en/does-not-exist')).not.toBeNull();
  });

  it('should show the not found page of the app for path segments that match no parameter', async () => {
    mockApp({
      name: 'Test App',
      defaultPage: 'Home',
      notFoundPage: 'Lost',
      pages: [
        { name: 'Home', blocks: [block] },
        { name: 'Item', parameters: ['id'], blocks: [block] },
        { name: 'Lost', blocks: [block] },
      ],
    } as AppDefinition);
    renderAt('/en/item/1/extra');

    expect(await screen.findByRole('main', { name: 'Lost' })).not.toBeNull();
    expect(screen.getByText('/en/item/1/extra')).not.toBeNull();
  });

  it('should keep showing a page for its parameters when the app defines a not found page', async () => {
    mockApp({
      name: 'Test App',
      defaultPage: 'Home',
      notFoundPage: 'Lost',
      pages: [
        { name: 'Home', blocks: [block] },
        { name: 'Item', parameters: ['id'], blocks: [block] },
        { name: 'Lost', blocks: [block] },
      ],
    } as AppDefinition);
    renderAt('/en/item/1');

    expect(await screen.findByRole('main', { name: 'Item' })).not.toBeNull();
  });

  it('should not pass the data of the previous page to the not found page', async () => {
    const mock = new MockAdapter(axios as ConstructorParameters<typeof MockAdapter>[0]);
    onTestFinished(() => mock.restore());
    mock.onGet('https://example.com/item').reply(200, { name: 'Ada' });
    const blocks: BootstrapParams[] = [];
    vi.spyOn(bootstrapper, 'callBootstrap').mockImplementation((manifest, params) => {
      blocks.push(params);
      return Promise.resolve();
    });
    mockApp({
      name: 'Test App',
      defaultPage: 'Home',
      notFoundPage: 'Lost',
      pages: [
        { name: 'Home', blocks: [block] },
        {
          name: 'Item',
          parameters: ['id'],
          actions: { onLoad: { type: 'request', url: 'https://example.com/item', proxy: false } },
          blocks: [block],
        },
        { name: 'Lost', blocks: [block] },
      ],
    } as AppDefinition);
    window.history.replaceState(null, '', '/en/item/1');
    render(
      <IntlProvider locale="en" messages={{}}>
        <MenuProvider>
          <Link to="/en/item/1/extra">extra</Link>
          <Route path="/:lang/:pageId/*?">
            <Page />
          </Route>
        </MenuProvider>
      </IntlProvider>,
      { wrapper: IconTestWrapper },
    );
    await waitFor(() => expect(blocks.map(({ data }) => data)).toStrictEqual([{ name: 'Ada' }]));

    fireEvent.click(screen.getByText('extra'));

    expect(await screen.findByRole('main', { name: 'Lost' })).not.toBeNull();
    await waitFor(() => expect(blocks.at(-1)?.data).toStrictEqual({}));
  });

  it('should not mark the page of the URL as current in the navigation when the not found page is shown', async () => {
    mockApp({
      name: 'Test App',
      defaultPage: 'Home',
      notFoundPage: 'Lost',
      layout: { navigation: 'bottom' },
      pages: [
        { name: 'Home', blocks: [block] },
        { name: 'About', blocks: [block] },
        { name: 'Lost', hideNavTitle: true, blocks: [block] },
      ],
    } as AppDefinition);
    renderAt('/en/about/extra');

    expect(await screen.findByRole('main', { name: 'Lost' })).not.toBeNull();
    expect(screen.getByRole('link', { name: 'About' }).getAttribute('aria-current')).toBe('false');
  });

  it('should leave the sub paths of a tabs page to its tabs when the app defines a not found page', async () => {
    mockApp({
      name: 'Test App',
      defaultPage: 'Home',
      notFoundPage: 'Lost',
      pages: [
        { name: 'Home', blocks: [block] },
        {
          name: 'Details',
          type: 'tabs',
          tabs: [
            { name: 'First', blocks: [block] },
            { name: 'Second', blocks: [block] },
          ],
        },
        { name: 'Lost', blocks: [block] },
      ],
    } as AppDefinition);
    renderAt('/en/details/second');

    expect(await screen.findByRole('main', { name: 'Details' })).not.toBeNull();
    expect(screen.getByText('/en/details/second')).not.toBeNull();
  });

  it('should show the not found page of the app for the sub paths of a container page', async () => {
    mockApp({
      name: 'Test App',
      defaultPage: 'Home',
      notFoundPage: 'Lost',
      pages: [
        { name: 'Home', blocks: [block] },
        { name: 'Reports', type: 'container', pages: [{ name: 'Daily', blocks: [block] }] },
        { name: 'Lost', blocks: [block] },
      ],
    } as AppDefinition);
    renderAt('/en/reports/extra');

    expect(await screen.findByRole('main', { name: 'Lost' })).not.toBeNull();
    expect(screen.getByText('/en/reports/extra')).not.toBeNull();
  });

  it('should redirect to the login page for an existing page that requires a login when the app defines a not found page', async () => {
    mockApp({
      name: 'Test App',
      defaultPage: 'Home',
      notFoundPage: 'Lost',
      security,
      pages: [
        { name: 'Home', blocks: [block] },
        { name: 'About', blocks: [block] },
        { name: 'Lost', blocks: [block] },
      ],
    } as AppDefinition);
    renderAt('/en/about');

    expect(
      await screen.findByText(`/en/Login?${new URLSearchParams({ redirect: '/en/about' })}`),
    ).not.toBeNull();
  });

  it('should redirect a guest to the path of the custom login page for a page that requires a login', async () => {
    mockApp({
      name: 'Test App',
      defaultPage: 'Home',
      layout: { navigation: 'top' },
      security,
      pages: [
        { name: 'Home', blocks: [block] },
        { name: 'About', blocks: [block] },
        { name: 'Login', roles: ['$guest'], blocks: [block] },
      ],
    } as AppDefinition);
    renderAt('/en/about');

    expect(
      await screen.findByText(`/en/login?${new URLSearchParams({ redirect: '/en/about' })}`),
    ).not.toBeNull();
  });

  it('should redirect a member to the default page for an existing page they may not view when the app defines a not found page', async () => {
    mockApp({
      name: 'Test App',
      defaultPage: 'Home',
      notFoundPage: 'Lost',
      security,
      pages: [
        { name: 'Home', blocks: [block] },
        { name: 'Admin', roles: ['Admin'], blocks: [block] },
        { name: 'Lost', blocks: [block] },
      ],
    } as AppDefinition);
    mockMember(true, ['User']);
    renderAt('/en/admin');

    expect(await screen.findByText('/en/home')).not.toBeNull();
  });

  it('should not redirect a member who may not view a page to the not found page', async () => {
    mockApp({
      name: 'Test App',
      defaultPage: 'Home',
      notFoundPage: 'Lost',
      security,
      pages: [
        { name: 'Home', roles: ['Admin'], blocks: [block] },
        { name: 'Lost', blocks: [block] },
        { name: 'Reports', roles: ['User'], blocks: [block] },
      ],
    } as AppDefinition);
    mockMember(true, ['User']);
    renderAt('/en/home');

    expect(await screen.findByText('/en/reports')).not.toBeNull();
  });
});

describe('reserved grid areas', () => {
  const layout = {
    mobile: { layout: { columns: 1, template: ['resend-banner', 'main', 'bottom-navigation'] } },
  };

  function mockUnverifiedMember(): void {
    vi.spyOn(appMemberProvider, 'useAppMember').mockReturnValue({
      appMemberGroups: [],
      appMemberInfoRef: { current: undefined },
      appMemberRoles: [],
      appMemberSelectedGroup: undefined,
      appMemberInfo: { email: 'test@example.com', email_verified: false },
      isLoggedIn: true,
    } as never);
  }

  it('should keep the bottom navigation outside a page grid that does not place it', async () => {
    mockApp({
      name: 'Test App',
      defaultPage: 'Home',
      layout: { navigation: 'bottom' },
      pages: [
        {
          name: 'Home',
          blocks: [block],
          layout: { mobile: { layout: { columns: 1, template: ['main'] } } },
        },
        { name: 'About', blocks: [block] },
      ],
    } as AppDefinition);
    renderApp();

    const nav = await waitFor(() => document.querySelector('nav.bottom-nav')!);
    expect(nav.closest('main')).toBeNull();
    expect(document.querySelectorAll('nav.bottom-nav')).toHaveLength(1);
  });

  it('should render the bottom navigation inside a page grid that places it', async () => {
    mockApp({
      name: 'Test App',
      defaultPage: 'Home',
      layout: { navigation: 'bottom' },
      pages: [
        { name: 'Home', blocks: [block], layout },
        { name: 'About', blocks: [block] },
      ],
    } as AppDefinition);
    renderApp();

    const nav = await waitFor(() => document.querySelector('nav.bottom-nav')!);
    expect(nav.closest('main')).not.toBeNull();
    expect(document.querySelectorAll('nav.bottom-nav')).toHaveLength(1);
  });

  it('should render no bottom navigation in a page grid when the app navigation is not bottom', async () => {
    mockApp({
      name: 'Test App',
      defaultPage: 'Home',
      layout: { navigation: 'left-menu' },
      pages: [
        { name: 'Home', blocks: [block], layout },
        { name: 'About', blocks: [block] },
      ],
    } as AppDefinition);
    renderApp();

    await waitFor(() => expect(document.querySelector('main')).not.toBeNull());
    expect(document.querySelector('nav.bottom-nav')).toBeNull();
  });

  it('should render the bottom navigation inside the built-in layout of the permission error', async () => {
    mockApp({
      name: 'Test App',
      defaultPage: 'Home',
      layout: {
        navigation: 'bottom',
        settings: 'navigation',
        builtinPages: {
          mobile: { layout: { columns: 1, template: ['content', 'bottom-navigation'] } },
        },
      },
      security: { default: { policy: 'invite', role: 'Admin' }, roles: { Admin: {} } },
      pages: [{ name: 'Home', blocks: [block], roles: ['Admin'] }],
    } as AppDefinition);
    vi.spyOn(appMemberProvider, 'useAppMember').mockReturnValue({
      appMemberGroups: [],
      appMemberInfoRef: { current: undefined },
      appMemberRoles: [],
      appMemberSelectedGroup: undefined,
      appMemberInfo: { email: 'test@example.com', email_verified: true },
      isLoggedIn: true,
    } as never);
    renderApp();

    const message = await screen.findByText(/misconfigured permissions/);
    const nav = message.closest('main')!.querySelector('nav.bottom-nav');
    expect(nav).not.toBeNull();
    expect(document.querySelectorAll('nav.bottom-nav')).toHaveLength(1);
  });

  it('should keep the banner above a page grid that does not place it', async () => {
    mockApp({
      name: 'Test App',
      defaultPage: 'Home',
      pages: [
        {
          name: 'Home',
          blocks: [block],
          layout: { mobile: { layout: { columns: 1, template: ['main'] } } },
        },
      ],
    } as AppDefinition);
    mockUnverifiedMember();
    renderApp();

    const banner = await screen.findByText(/verify your email address/);
    expect(banner.closest('main')).toBeNull();
    expect(screen.getAllByText(/verify your email address/)).toHaveLength(1);
  });

  it('should render the banner inside a page grid that places it', async () => {
    mockApp({
      name: 'Test App',
      defaultPage: 'Home',
      pages: [{ name: 'Home', blocks: [block], layout }],
    } as AppDefinition);
    mockUnverifiedMember();
    renderApp();

    const banner = await screen.findByText(/verify your email address/);
    expect(banner.closest('main')).not.toBeNull();
    expect(screen.getAllByText(/verify your email address/)).toHaveLength(1);
  });
});

describe('page initial data', () => {
  let mock: MockAdapter;
  let blocks: BootstrapParams[];

  function mockPages(home?: Partial<PageDefinition>): void {
    mockApp({
      name: 'Test App',
      defaultPage: 'Home',
      layout: { navigation: 'bottom' },
      pages: [
        {
          name: 'Home',
          actions: { onLoad: { type: 'request', url: 'https://example.com/home', proxy: false } },
          blocks: [block],
          ...home,
        },
        {
          name: 'Other',
          actions: { onLoad: { type: 'request', url: 'https://example.com/other', proxy: false } },
          blocks: [block],
        },
      ],
    } as AppDefinition);
  }

  beforeEach(() => {
    blocks = [];
    mock = new MockAdapter(axios as ConstructorParameters<typeof MockAdapter>[0]);
    vi.spyOn(bootstrapper, 'callBootstrap').mockImplementation((manifest, params) => {
      blocks.push(params);
      return Promise.resolve();
    });
  });

  afterEach(() => {
    mock.restore();
  });

  it('should initialize blocks with the completed asynchronous onLoad result', async () => {
    let respond!: () => void;
    mock.onGet('https://example.com/home').reply(
      () =>
        new Promise((resolve) => {
          respond = () => resolve([200, { name: 'Ada' }]);
        }),
    );
    mockPages();
    renderApp();
    await waitFor(() => expect(respond).toBeDefined());
    respond();
    await waitFor(() => expect(blocks.map(({ data }) => data)).toStrictEqual([{ name: 'Ada' }]));
  });

  it('should initialize a new record after its own load when page parameters change', async () => {
    let respondOldRecord!: () => void;
    let respondNewRecord!: () => void;
    mock.onGet('https://example.com/home').replyOnce(200, { name: 'First' });
    mock.onGet('https://example.com/home').replyOnce(
      () =>
        new Promise((resolve) => {
          respondOldRecord = () => resolve([200, { name: 'Second' }]);
        }),
    );
    mock.onGet('https://example.com/home').replyOnce(
      () =>
        new Promise((resolve) => {
          respondNewRecord = () => resolve([200, { name: 'Third' }]);
        }),
    );
    mockPages({
      parameters: ['id'],
      blocks: [{ ...block, actions: { onClick: { type: 'link', to: 'Home' } } }],
    });
    renderApp('/en/home/1');
    await waitFor(() => expect(blocks.map(({ data }) => data)).toStrictEqual([{ name: 'First' }]));

    blocks[0].actions.onClick({ id: 2 });
    await waitFor(() => expect(respondOldRecord).toBeDefined());
    expect(blocks).toHaveLength(1);
    act(() => window.history.pushState(null, '', '/en/home/3'));
    await waitFor(() => expect(respondNewRecord).toBeDefined());
    respondNewRecord();
    await waitFor(() => expect(blocks).toHaveLength(2));
    expect(blocks[1].pageParameters?.id).toBe('3');
    expect(blocks[1].data).toStrictEqual({ name: 'Third' });
    respondOldRecord();
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    expect(blocks.map(({ data }) => data)).toStrictEqual([{ name: 'First' }, { name: 'Third' }]);
  });

  it('should initialize a page without onLoad without passing data from the previous visit', async () => {
    mock.onGet('https://example.com/home').reply(200, { name: 'Ada' });
    mockApp({
      name: 'Test App',
      defaultPage: 'Home',
      pages: [
        {
          name: 'Home',
          actions: { onLoad: { type: 'request', url: 'https://example.com/home', proxy: false } },
          blocks: [{ ...block, actions: { onClick: { type: 'link', to: 'Other' } } }],
        },
        { name: 'Other', parameters: ['id'], blocks: [block] },
      ],
    } as AppDefinition);
    renderApp();
    await waitFor(() => expect(blocks.map(({ data }) => data)).toStrictEqual([{ name: 'Ada' }]));

    blocks[0].actions.onClick({ id: 2 });
    await waitFor(() => expect(blocks).toHaveLength(2));
    expect(blocks[1].pageParameters?.id).toBe('2');
    expect(blocks[1].data).toStrictEqual({});
  });

  it('should pass the page onLoad result to a static tab', async () => {
    mock.onGet('https://example.com/home').reply(200, { name: 'Grace' });
    mockPages({ type: 'tabs', tabs: [{ name: 'Details', blocks: [block] }] });
    renderApp();
    await waitFor(() => expect(blocks.map(({ data }) => data)).toStrictEqual([{ name: 'Grace' }]));
  });

  it('should initialize the next page with its own result when a previous request finishes late', async () => {
    let respondHome!: () => void;
    mock.onGet('https://example.com/home').reply(
      () =>
        new Promise((resolve) => {
          respondHome = () => resolve([200, { name: 'Ada' }]);
        }),
    );
    mock.onGet('https://example.com/other').reply(200, { name: 'Grace' });
    mockPages();
    renderApp();
    await waitFor(() => expect(respondHome).toBeDefined());
    fireEvent.click(screen.getByRole('link', { name: 'Other' }));
    await waitFor(() => expect(blocks.map(({ data }) => data)).toStrictEqual([{ name: 'Grace' }]));
    await act(async () => {
      respondHome();
      await Promise.resolve();
    });
    expect(blocks.map(({ data }) => data)).toStrictEqual([{ name: 'Grace' }]);
  });

  it('should initialize blocks of a revisited page with its new onLoad result', async () => {
    mock
      .onGet('https://example.com/home')
      .replyOnce(200, { name: 'Ada' })
      .onGet('https://example.com/home')
      .replyOnce(200, { name: 'Grace' });
    mock.onGet('https://example.com/other').reply(() => new Promise(noop));
    mockPages();
    renderApp();
    await waitFor(() => expect(blocks.map(({ data }) => data)).toStrictEqual([{ name: 'Ada' }]));
    fireEvent.click(screen.getByRole('link', { name: 'Other' }));
    fireEvent.click(screen.getByRole('link', { name: 'Home' }));
    await waitFor(() =>
      expect(blocks.map(({ data }) => data)).toStrictEqual([{ name: 'Ada' }, { name: 'Grace' }]),
    );
  });

  it('should initialize blocks on a page without an onLoad action', async () => {
    mockPages({ actions: undefined });
    renderApp();
    await waitFor(() => expect(blocks).toHaveLength(1));
  });

  it('should initialize blocks when the onLoad action fails', async () => {
    const errors: unknown[] = [];
    const onUnhandledRejection = (error: unknown): void => {
      errors.push(error);
    };
    // Vitest reports an unhandled rejection unless the test listens for it.
    process.on('unhandledRejection', onUnhandledRejection);
    onTestFinished(() => {
      process.off('unhandledRejection', onUnhandledRejection);
    });
    mock.onGet('https://example.com/home').reply(500);
    mockPages();
    renderApp();
    await waitFor(() => expect(blocks).toHaveLength(1));
    await waitFor(() => expect(errors).toHaveLength(1));
  });

  it('should keep blocks mounted when the page actions change', async () => {
    mock.onGet('https://example.com/home').reply(200, { name: 'Ada' });
    mockPages();
    const rerender = renderApp();
    await waitFor(() => expect(blocks).toHaveLength(1));
    let removed = false;
    blocks[0].utils.addCleanup(() => {
      removed = true;
    });

    // The page actions depend on the push notification state, so they are rebuilt and onLoad runs
    // again.
    vi.spyOn(serviceWorkerRegistrationProvider, 'useServiceWorkerRegistration').mockReturnValue({
      permission: 'granted',
    } as never);
    rerender();
    await waitFor(() => expect(mock.history.get).toHaveLength(2));

    expect(removed).toBe(false);
  });
});

// The app opens the page anew when the app member selects another group.
function PageOfGroup(): VNode {
  const { appMemberSelectedGroup } = appMemberProvider.useAppMember();
  return <Page key={appMemberSelectedGroup?.id ?? 'no-group'} />;
}

describe('page listeners', () => {
  const lampsUrl = `${apiUrl}/api/apps/${appId}/resources/lamp`;
  const emitChange = { ...block, events: { emit: { change: 'lampChanged' } } };
  const patchLamp = {
    type: 'resource.patch',
    resource: 'lamp',
    id: { prop: ['values', 'id'] },
    body: { 'object.from': { name: { prop: ['values', 'name'] } } },
  };
  const saveLamp = {
    events: { listen: { onLampChanged: 'lampChanged' } },
    actions: {
      onLampChanged: { type: 'condition', if: { prop: 'lastChanged' }, then: patchLamp },
    },
  };

  let mock: MockAdapter;
  let blocks: BootstrapParams[];
  let appMemberInfoRef: { current: { sub: string } | undefined };
  let member: Record<string, unknown>;
  let rerender: () => void;

  function mockMember(values: Record<string, unknown>): void {
    member = { ...member, ...values };
    vi.spyOn(appMemberProvider, 'useAppMember').mockReturnValue(member as never);
  }

  /**
   * Show the app to another member or guest.
   *
   * @param sub The id of the member, if any.
   * @returns The new owner of the app.
   */
  function changeOwner(sub?: string): SessionOwner {
    const previous = member.owner as SessionOwner;
    previous.isActive = false;
    const owner = { id: previous.id + 1, isActive: true };
    appMemberInfoRef.current = sub ? { sub } : undefined;
    mockMember({ owner });
    rerender();
    return owner;
  }

  async function renderHome(
    home: Record<string, unknown>,
    path?: string,
    other?: Record<string, unknown>,
  ): Promise<void> {
    mockApp({
      name: 'Test App',
      defaultPage: 'Home',
      layout: { navigation: 'bottom' },
      resources: { lamp: { schema: { type: 'object' } } },
      pages: [
        { name: 'Home', ...home },
        { name: 'Other', blocks: [block], ...other },
        { name: 'Third', blocks: [block] },
      ],
    } as unknown as AppDefinition);
    rerender = renderApp(path, () => <PageOfGroup />);
    await waitFor(() => expect(blocks).toHaveLength(1));
  }

  async function openOther(): Promise<void> {
    const count = blocks.length;
    fireEvent.click(screen.getByRole('link', { name: 'Other' }));
    await waitFor(() => expect(blocks).toHaveLength(count + 1));
  }

  function change(id: number, name: string): Record<string, unknown> {
    return { lastChanged: 'name', values: { id, name } };
  }

  function getSaved(): [string | undefined, unknown][] {
    return mock.history.patch.map(({ data, url }) => [url, JSON.parse(data)]);
  }

  /**
   * Let the server answer each write when the test says so.
   *
   * @param status The status of the answers.
   * @returns A function to answer the oldest write.
   */
  function holdWrites(status = 200): () => Promise<void> {
    const pending: (() => void)[] = [];
    mock.onPatch().reply(
      () =>
        new Promise((resolve) => {
          pending.push(() => resolve([status, {}]));
        }),
    );
    return async () => {
      await waitFor(() => expect(pending).not.toHaveLength(0));
      pending.shift()!();
    };
  }

  beforeEach(() => {
    blocks = [];
    appMemberInfoRef = { current: { sub: 'member-a' } };
    mock = new MockAdapter(axios as ConstructorParameters<typeof MockAdapter>[0]);
    vi.spyOn(bootstrapper, 'callBootstrap').mockImplementation((manifest, params) => {
      blocks.push(params);
      return Promise.resolve();
    });
    member = {
      appMemberGroups: [],
      appMemberInfoRef,
      appMemberRoles: [],
      owner: { id: 0, isActive: true },
      passwordLogin: () => Promise.resolve(changeOwner('member-b')),
    };
    mockMember({});
    const getMessage = ({ defaultMessage }: { defaultMessage?: string }): IntlMessageFormat =>
      new IntlMessageFormat(defaultMessage ?? '');
    vi.spyOn(appMessagesProvider, 'useAppMessages').mockReturnValue({
      getAppMessage: getMessage,
      getMessage,
    } as never);
  });

  afterEach(() => {
    mock.restore();
  });

  it.each([
    ['basic', { blocks: [emitChange] }],
    ['tabs', { type: 'tabs', tabs: [{ name: 'Details', blocks: [emitChange] }] }],
    ['flow', { type: 'flow', steps: [{ name: 'One', blocks: [emitChange] }] }],
    ['loop', { type: 'loop', foreach: { name: 'Lamp', blocks: [emitChange] } }],
  ])('should save what the user changes on a %s page', async (type, page) => {
    mock.onPatch().reply(200, {});
    await renderHome({
      ...page,
      ...saveLamp,
      actions: { ...saveLamp.actions, onLoad: { type: 'static', value: [{ id: 3 }] } },
    });

    await blocks[0].events.emit.change({ ...change(3, 'Loaded'), lastChanged: null });
    await blocks[0].events.emit.change(change(3, 'Bedroom'));

    await waitFor(() => expect(getSaved()).toStrictEqual([[`${lampsUrl}/3`, { name: 'Bedroom' }]]));
  });

  it('should end with the last value when earlier writes take longer', async () => {
    let stored: string | undefined;
    const delays = [30, 10, 0];
    mock.onPatch().reply(async ({ data }) => {
      await new Promise((resolve) => {
        setTimeout(resolve, delays.shift());
      });
      stored = JSON.parse(data).name;
      return [200, {}];
    });
    await renderHome({ blocks: [emitChange], ...saveLamp });

    for (const name of ['B', 'Be', 'Bed']) {
      blocks[0].events.emit.change(change(3, name));
    }

    await waitFor(() => expect(delays).toHaveLength(0));
    await waitFor(() => expect(stored).toBe('Bed'));
  });

  it('should return page action results to the emitter only after the actions complete', async () => {
    const answer = holdWrites();
    await renderHome({
      events: { listen: { onSave: 'lampChanged', onNotice: 'lampChanged' } },
      actions: {
        onSave: { ...patchLamp, remapAfter: true },
        onNotice: { type: 'static', value: 'notice' },
      },
      blocks: [emitChange],
    });
    const onActionsComplete = vi.fn();
    const completion = blocks[0].events.emit.change(change(3, 'Bed'), undefined, {
      onActionsComplete,
    });
    await waitFor(() => expect(getSaved()).toHaveLength(1));
    expect(onActionsComplete).not.toHaveBeenCalled();
    await answer();
    expect(await completion).toBe(true);
    expect(onActionsComplete).toHaveBeenCalledExactlyOnceWith([true, 'notice']);
  });

  it('should return no action results to an emitter after an app member changes', async () => {
    const answer = holdWrites();
    await renderHome({ blocks: [emitChange], ...saveLamp });
    const onActionsComplete = vi.fn();
    const completion = blocks[0].events.emit.change(change(3, 'Bed'), undefined, {
      onActionsComplete,
    });
    const rejected = completion.catch((error) => error);
    await waitFor(() => expect(getSaved()).toHaveLength(1));
    changeOwner('member-b');
    await answer();
    expect(await rejected).toMatchObject({ name: 'ActionOwnerAbortError' });
    expect(onActionsComplete).not.toHaveBeenCalled();
  });

  it('should save edits made before leaving the page with the context of that page', async () => {
    const answer = holdWrites();
    await renderHome({
      ...saveLamp,
      actions: {
        onLampChanged: {
          ...patchLamp,
          body: {
            'object.from': {
              name: { prop: ['values', 'name'] },
              page: { page: 'name' },
              path: [{ page: 'url' }, { 'string.replace': { 'https?://[^/]+': '' } }],
            },
          },
        },
      },
      blocks: [emitChange],
    });

    await blocks[0].events.emit.change(change(3, 'Be'));
    await blocks[0].events.emit.change(change(3, 'Bed'));
    await openOther();
    await answer();

    await waitFor(() =>
      expect(getSaved()).toStrictEqual([
        [`${lampsUrl}/3`, { name: 'Be', page: 'Home', path: '/en/home' }],
        [`${lampsUrl}/3`, { name: 'Bed', page: 'Home', path: '/en/home' }],
      ]),
    );
  });

  it('should not navigate or open a dialog once the user left the page', async () => {
    const answer = holdWrites();
    const saveNext = { type: 'resource.patch', resource: 'lamp', body: { 'object.from': {} } };
    await renderHome({
      events: { listen: { onLink: 'lampChanged', onDialog: 'lampChanged' } },
      actions: {
        onLink: {
          ...patchLamp,
          onSuccess: { type: 'link', to: 'Third', onSuccess: { ...saveNext, id: 4 } },
        },
        onDialog: {
          ...patchLamp,
          onSuccess: {
            type: 'dialog',
            title: 'Saved',
            blocks: [block],
            onSuccess: { ...saveNext, id: 5 },
          },
        },
      },
      blocks: [emitChange],
    });

    await blocks[0].events.emit.change(change(3, 'Bedroom'));
    await openOther();
    await answer();
    await answer();
    await answer();

    // The write after the skipped link still runs, unlike the one that waits for the dialog.
    expect(getSaved().map(([url]) => url)).toStrictEqual([
      `${lampsUrl}/3`,
      `${lampsUrl}/3`,
      `${lampsUrl}/4`,
    ]);
    expect(screen.queryByRole('main', { name: 'Other' })).not.toBeNull();
    expect(screen.queryByText('Saved')).toBeNull();
  });

  it('should not save the edits of one member as another', async () => {
    const answer = holdWrites();
    await renderHome({ blocks: [emitChange], ...saveLamp });

    await blocks[0].events.emit.change(change(3, 'Mine'));
    await blocks[0].events.emit.change(change(3, 'Mine too'));
    changeOwner('member-b');
    await answer();
    await blocks[0].events.emit.change(change(4, 'Theirs'));

    await waitFor(() =>
      expect(getSaved()).toStrictEqual([
        [`${lampsUrl}/3`, { name: 'Mine' }],
        [`${lampsUrl}/4`, { name: 'Theirs' }],
      ]),
    );
  });

  it.each([
    ['a block action succeeds', 200, 'onSave'],
    ['a block action fails', 500, 'onSave'],
    ['the action of a finished flow succeeds', 200, 'onFinish'],
  ])('should not continue as another member once %s', async (description, status, action) => {
    const answer = holdWrites(status);
    const next = { ...patchLamp, id: 4, body: { 'object.from': {} } };
    const save = {
      ...patchLamp,
      id: 3,
      body: { 'object.from': {} },
      onSuccess: next,
      onError: next,
    };
    await renderHome({
      type: 'flow',
      actions: { onFlowFinish: save },
      steps: [
        {
          name: 'One',
          blocks: [{ ...block, actions: { onSave: save, onFinish: { type: 'flow.finish' } } }],
        },
      ],
    });

    const result = blocks[0].actions[action]({}).catch(noop);
    await waitFor(() => expect(getSaved()).toHaveLength(1));
    changeOwner('member-b');
    await answer();
    await result;

    expect(getSaved()).toStrictEqual([[`${lampsUrl}/3`, {}]]);
  });

  it('should handle an error as the member it logs in', async () => {
    mock.onPatch().reply(200, {});
    appMemberInfoRef.current = undefined;
    await renderHome({
      ...saveLamp,
      actions: {
        onLampChanged: {
          type: 'app.member.login',
          email: 'ada@example.com',
          password: 'password',
          onSuccess: {
            type: 'noop',
            remapBefore: { 'no.such.remapper': null },
            onError: { ...patchLamp, id: 4, body: { 'object.from': {} } },
          },
        },
      },
      blocks: [emitChange],
    });

    await blocks[0].events.emit.change(change(3, 'Bedroom'));

    await waitFor(() => expect(getSaved()).toStrictEqual([[`${lampsUrl}/4`, {}]]));
  });

  it.each([
    ['logs in', 'app.member.login'],
    ['registers', 'app.member.register'],
  ])('should continue as the member it %s, until another is active', async (description, type) => {
    const answer = holdWrites();
    mock.onPost().reply(201);
    appMemberInfoRef.current = undefined;
    await renderHome({
      ...saveLamp,
      actions: {
        onLampChanged: {
          type,
          email: 'ada@example.com',
          password: 'password',
          onSuccess: {
            ...patchLamp,
            onSuccess: { ...patchLamp, id: 4, body: { 'object.from': {} } },
          },
        },
      },
      blocks: [emitChange],
    });

    await blocks[0].events.emit.change(change(3, 'Bedroom'));
    await waitFor(() => expect(getSaved()).toStrictEqual([[`${lampsUrl}/3`, { name: 'Bedroom' }]]));
    changeOwner('member-c');
    // This runs once the first run has ended.
    await blocks[0].events.emit.change(change(5, 'Kitchen'));
    await answer();

    await waitFor(() => expect(getSaved()).toHaveLength(2));
    expect(getSaved()[1]).toStrictEqual([`${lampsUrl}/5`, { name: 'Kitchen' }]);
  });

  it('should stop a listener if another member signs in while its login action finishes', async () => {
    mock.onPatch().reply(200, {});
    appMemberInfoRef.current = undefined;
    let finishRefetch: (() => void) | undefined;
    vi.spyOn(demoAppMembersProvider, 'useDemoAppMembers').mockReturnValue({
      refetchDemoAppMembers: () =>
        new Promise<void>((resolve) => {
          finishRefetch = resolve;
        }),
    } as never);
    await renderHome({
      ...saveLamp,
      actions: {
        onLampChanged: {
          type: 'app.member.login',
          email: 'ada@example.com',
          password: 'password',
          onSuccess: patchLamp,
        },
      },
      blocks: [emitChange],
    });

    await blocks[0].events.emit.change(change(3, 'Mine'));
    await waitFor(() => expect(finishRefetch).toBeDefined());
    changeOwner('member-c');
    finishRefetch!();
    await blocks[0].events.emit.change(change(4, 'Theirs'));

    await waitFor(() => expect(getSaved()).toContainEqual([`${lampsUrl}/4`, { name: 'Theirs' }]));
    expect(getSaved()).toStrictEqual([[`${lampsUrl}/4`, { name: 'Theirs' }]]);
  });

  it('should stop a listener if another member signs in while its logout action finishes', async () => {
    mock.onPatch().reply(200, {});
    let finishLogout: (() => void) | undefined;
    mockMember({
      logout() {
        const guest = changeOwner();
        return new Promise((resolve) => {
          finishLogout = () => resolve(guest);
        });
      },
    });
    await renderHome({
      ...saveLamp,
      actions: {
        onLampChanged: {
          type: 'condition',
          if: { prop: 'logout' },
          then: { type: 'app.member.logout', onSuccess: { ...patchLamp, id: 3 } },
          else: patchLamp,
        },
      },
      blocks: [emitChange],
    });

    await blocks[0].events.emit.change({ logout: true });
    await waitFor(() => expect(finishLogout).toBeDefined());
    changeOwner('member-c');
    finishLogout!();
    await blocks[0].events.emit.change(change(4, 'Theirs'));

    await waitFor(() => expect(getSaved()).toContainEqual([`${lampsUrl}/4`, { name: 'Theirs' }]));
    expect(getSaved()).toStrictEqual([[`${lampsUrl}/4`, { name: 'Theirs' }]]);
  });

  it('should run the other listeners and the error handler when an action fails', async () => {
    mock.onPatch().reply(200, {});
    await renderHome({
      events: { listen: { onFail: 'lampChanged', onSave: 'lampChanged' } },
      actions: {
        onFail: {
          type: 'throw',
          onError: { ...patchLamp, id: 9, body: { 'object.from': { failed: true } } },
        },
        onSave: patchLamp,
      },
      blocks: [emitChange],
    });

    await blocks[0].events.emit.change(change(3, 'Bedroom'));

    await waitFor(() =>
      expect(new Map(getSaved())).toStrictEqual(
        new Map([
          [`${lampsUrl}/3`, { name: 'Bedroom' }],
          [`${lampsUrl}/9`, { failed: true }],
        ]),
      ),
    );
  });

  it('should keep handling events after an action without an error handler fails', async () => {
    mock.onPatch(`${lampsUrl}/3`).reply(500);
    mock.onPatch(`${lampsUrl}/4`).reply(200, {});
    await renderHome({ blocks: [emitChange], ...saveLamp });

    await blocks[0].events.emit.change(change(3, 'Bedroom'));
    await blocks[0].events.emit.change(change(4, 'Kitchen'));

    await waitFor(() => expect(getSaved()).toHaveLength(2));
  });

  it('should not run for an event that carries an error', async () => {
    mock.onPatch().reply(200, {});
    await renderHome({ blocks: [emitChange], ...saveLamp });

    await blocks[0].events.emit.change(change(3, 'Broken'), 'Failed to load');
    await blocks[0].events.emit.change(change(3, 'Bedroom'));

    await waitFor(() => expect(getSaved()).toStrictEqual([[`${lampsUrl}/3`, { name: 'Bedroom' }]]));
  });

  it('should handle events of a dialog on the page', async () => {
    mock.onPatch().reply(200, {});
    await renderHome({
      ...saveLamp,
      blocks: [{ ...block, actions: { onClick: { type: 'dialog', blocks: [emitChange] } } }],
    });

    blocks[0].actions.onClick();
    await waitFor(() => expect(blocks).toHaveLength(2));
    await blocks[1].events.emit.change(change(3, 'Bedroom'));

    await waitFor(() => expect(getSaved()).toStrictEqual([[`${lampsUrl}/3`, { name: 'Bedroom' }]]));
  });

  it('should only navigate for events of the current page parameters', async () => {
    const answer = holdWrites();
    await renderHome(
      {
        ...saveLamp,
        actions: { onLampChanged: { ...patchLamp, onSuccess: { type: 'link', to: 'Other' } } },
        parameters: ['id'],
        blocks: [{ ...emitChange, actions: { onClick: { type: 'link', to: 'Home' } } }],
      },
      '/en/home/3',
    );

    const onActionsComplete = vi.fn();
    const completion = blocks[0].events.emit.change(change(3, 'Bedroom'), undefined, {
      onActionsComplete,
    });
    await waitFor(() => expect(getSaved()).toHaveLength(1));
    blocks[0].actions.onClick({ id: 4 });
    await waitFor(() => expect(window.location.pathname).toBe('/en/home/4'));
    await waitFor(() => expect(blocks).toHaveLength(2));
    expect(blocks[1].pageParameters?.id).toBe('4');
    expect(await blocks[0].events.emit.change(change(3, 'Old'))).toBe(false);
    await blocks[1].events.emit.change(change(4, 'Kitchen'));
    await answer();
    await completion;
    expect(onActionsComplete).not.toHaveBeenCalled();
    await waitFor(() => expect(getSaved()).toHaveLength(2));
    expect(window.location.pathname).toBe('/en/home/4');
    await answer();

    await waitFor(() => expect(window.location.pathname).toBe('/en/other'));
    expect(getSaved()).toStrictEqual([
      [`${lampsUrl}/3`, { name: 'Bedroom' }],
      [`${lampsUrl}/4`, { name: 'Kitchen' }],
    ]);
  });

  it.each([
    ['basic', { blocks: [emitChange] }],
    ['flow', { type: 'flow', steps: [{ name: 'One', blocks: [emitChange] }] }],
  ])('should handle an event once after coming back to a %s page', async (type, page) => {
    mock.onPatch().reply(200, {});
    await renderHome({ ...page, ...saveLamp });

    await openOther();
    fireEvent.click(screen.getByRole('link', { name: 'Home' }));
    await waitFor(() => expect(blocks).toHaveLength(3));
    await blocks[2].events.emit.change(change(3, 'Bedroom'));
    await blocks[2].events.emit.change(change(4, 'Kitchen'));

    await waitFor(() =>
      expect(getSaved()).toStrictEqual([
        [`${lampsUrl}/3`, { name: 'Bedroom' }],
        [`${lampsUrl}/4`, { name: 'Kitchen' }],
      ]),
    );
  });

  it('should use the step of a loop page in which the event was emitted', async () => {
    const answer = holdWrites();
    await renderHome({
      type: 'loop',
      foreach: {
        name: 'Lamp',
        blocks: [{ ...emitChange, actions: { onClick: { type: 'flow.next' } } }],
      },
      events: saveLamp.events,
      actions: {
        onLoad: { type: 'static', value: [{ lamp: 3 }, { lamp: 4 }] },
        onLampChanged: { ...patchLamp, id: { step: 'lamp' } },
      },
    });

    await blocks[0].events.emit.change(change(0, 'Be'));
    await blocks[0].events.emit.change(change(0, 'Bed'));
    await blocks[0].actions.onClick({});
    await waitFor(() => expect(blocks).toHaveLength(2));
    await blocks[1].events.emit.change(change(0, 'Kitchen'));
    await answer();
    await answer();

    await waitFor(() =>
      expect(getSaved()).toStrictEqual([
        [`${lampsUrl}/3`, { name: 'Be' }],
        [`${lampsUrl}/3`, { name: 'Bed' }],
        [`${lampsUrl}/4`, { name: 'Kitchen' }],
      ]),
    );
  });

  it('should control the flow of the page', async () => {
    await renderHome({
      type: 'flow',
      steps: [
        { name: 'One', blocks: [emitChange] },
        { name: 'Two', blocks: [block] },
      ],
      events: saveLamp.events,
      actions: { onLampChanged: { type: 'flow.next' } },
    });

    await blocks[0].events.emit.change({ name: 'Bedroom' });

    await waitFor(() => expect(blocks).toHaveLength(2));
    expect(blocks[1].data).toStrictEqual({ name: 'Bedroom' });
  });

  describe('flow steps', () => {
    const step = {
      ...emitChange,
      actions: { onNext: { type: 'flow.next' }, onBack: { type: 'flow.back' } },
    };
    const flow = {
      type: 'flow',
      steps: [
        { name: 'One', blocks: [step] },
        { name: 'Two', blocks: [step] },
        { name: 'Three', blocks: [step] },
      ],
    };

    it.each([
      ['to another step', 'onNext', 2],
      ['to another step and back', 'onBack', 0],
    ])('should not move the user after they went %s', async (description, action, current) => {
      const answer = holdWrites();
      await renderHome({
        ...flow,
        events: { listen: { onNext: 'lampChanged', onLink: 'lampChanged' } },
        actions: {
          onNext: { ...patchLamp, onSuccess: { type: 'flow.next' } },
          onLink: { ...patchLamp, onSuccess: { type: 'link', to: 'Other' } },
        },
      });

      await blocks[0].events.emit.change(change(3, 'Bedroom'));
      await blocks[0].actions.onNext({});
      await waitFor(() => expect(blocks).toHaveLength(2));
      await blocks[1].actions[action]({});
      await waitFor(() => expect(blocks).toHaveLength(3));
      // These run once the first runs have ended.
      await blocks[2].events.emit.change(change(4, 'Kitchen'));
      await answer();
      await answer();
      await waitFor(() => expect(getSaved()).toHaveLength(4));
      await act(() => Promise.resolve());

      expect(window.location.pathname).toBe('/en/home');
      expect(blocks.at(-1)?.path).toBe(`pages.home.steps.${current}.blocks.0`);
    });

    it('should not emit into a new step from a listener of a previous step', async () => {
      const answer = holdWrites();
      await renderHome({
        ...flow,
        events: { listen: { onSave: 'lampChanged', onSaved: 'saved' } },
        actions: {
          onSave: {
            ...patchLamp,
            onSuccess: {
              type: 'event',
              event: 'saved',
              onSuccess: { ...patchLamp, id: 4, body: { 'object.from': {} } },
            },
          },
          onSaved: { type: 'link', to: 'Other' },
        },
      });

      await blocks[0].events.emit.change(change(3, 'Bedroom'));
      await blocks[0].actions.onNext({});
      await waitFor(() => expect(blocks).toHaveLength(2));
      await answer();
      await answer();
      await act(() => Promise.resolve());

      expect(window.location.pathname).toBe('/en/home');
      expect(getSaved().map(([url]) => url)).toStrictEqual([`${lampsUrl}/3`, `${lampsUrl}/4`]);
    });

    it('should stop waiting for a response event after the user leaves the step', async () => {
      mock.onPatch().reply(200, {});
      await renderHome({
        ...flow,
        steps: [
          {
            name: 'One',
            blocks: [{ ...step, events: { ...step.events, listen: { request: 'requested' } } }],
          },
          { name: 'Two', blocks: [step] },
        ],
        ...saveLamp,
        actions: {
          onLampChanged: {
            type: 'condition',
            if: { prop: 'wait' },
            then: { type: 'event', event: 'requested', waitFor: 'response' },
            else: patchLamp,
          },
        },
      });

      let requested = false;
      blocks[0].events.on.request(() => {
        requested = true;
      });
      await blocks[0].events.emit.change({ wait: true });
      await waitFor(() => expect(requested).toBe(true));
      await blocks[0].actions.onNext({});
      await waitFor(() => expect(blocks).toHaveLength(2));
      await blocks[1].events.emit.change(change(4, 'Kitchen'));

      await waitFor(() =>
        expect(getSaved()).toStrictEqual([[`${lampsUrl}/4`, { name: 'Kitchen' }]]),
      );
    });

    it('should emit into a step the listener moves the user to itself', async () => {
      mock.onPatch().reply(200, {});
      await renderHome({
        ...flow,
        events: { listen: { onNext: 'lampChanged', onSaved: 'saved' } },
        actions: {
          onNext: { type: 'flow.next', onSuccess: { type: 'event', event: 'saved' } },
          onSaved: patchLamp,
        },
      });

      await blocks[0].events.emit.change(change(4, 'Kitchen'));

      await waitFor(() =>
        expect(getSaved()).toStrictEqual([[`${lampsUrl}/4`, { name: 'Kitchen' }]]),
      );
      expect(blocks).toHaveLength(2);
    });

    it.each(['login', 'logout'])(
      'should not navigate after the user leaves a step during its %s action',
      async (sessionAction) => {
        mock.onPatch().reply(200, {});
        appMemberInfoRef.current = sessionAction === 'login' ? undefined : { sub: 'member-a' };
        let finishAuth: (() => void) | undefined;
        mockMember({
          passwordLogin: () =>
            new Promise((resolve) => {
              finishAuth = () => resolve(changeOwner('member-b'));
            }),
          logout: () =>
            new Promise((resolve) => {
              finishAuth = () => resolve(changeOwner());
            }),
        });
        await renderHome({
          ...flow,
          events: saveLamp.events,
          actions: {
            onLampChanged: {
              ...(sessionAction === 'login'
                ? { type: 'app.member.login', email: 'ada@example.com', password: 'password' }
                : { type: 'app.member.logout' }),
              onSuccess: {
                ...patchLamp,
                id: 3,
                body: { 'object.from': {} },
                onSuccess: {
                  type: 'link',
                  to: 'Other',
                  onSuccess: { ...patchLamp, id: 4, body: { 'object.from': {} } },
                },
              },
            },
          },
        });

        await blocks[0].events.emit.change(change(3, 'Bedroom'));
        await waitFor(() => expect(finishAuth).toBeDefined());
        await blocks[0].actions.onNext({});
        await waitFor(() => expect(blocks).toHaveLength(2));
        finishAuth!();
        await waitFor(() =>
          expect(getSaved()).toStrictEqual([
            [`${lampsUrl}/3`, {}],
            [`${lampsUrl}/4`, {}],
          ]),
        );

        expect(window.location.pathname).toBe('/en/home');
      },
    );

    it('should not emit into another page after the listener leaves its flow page', async () => {
      const answer = holdWrites();
      await renderHome(
        {
          ...flow,
          events: saveLamp.events,
          actions: {
            onLampChanged: {
              type: 'link',
              to: 'Other',
              onSuccess: {
                ...patchLamp,
                id: 3,
                body: { 'object.from': {} },
                onSuccess: {
                  type: 'event',
                  event: 'saved',
                  onSuccess: { ...patchLamp, id: 4, body: { 'object.from': {} } },
                },
              },
            },
          },
        },
        undefined,
        { blocks: [{ ...block, events: { listen: { saved: 'saved' } } }] },
      );

      await blocks[0].events.emit.change(change(3, 'Bedroom'));
      await waitFor(() => expect(blocks).toHaveLength(2));
      const received: unknown[] = [];
      blocks[1].events.on.saved((data) => {
        received.push(data);
      });
      await answer();
      await answer();

      expect(window.location.pathname).toBe('/en/other');
      expect(received).toStrictEqual([]);
      expect(getSaved().map(([url]) => url)).toStrictEqual([`${lampsUrl}/3`, `${lampsUrl}/4`]);
    });

    it.each([false, true])(
      'should emit from the flow lifecycle only on its own page (left page: %s)',
      async (leavePage) => {
        const answer = holdWrites();
        const receivingBlock = { ...block, events: { listen: { saved: 'saved' } } };
        await renderHome(
          {
            type: 'flow',
            steps: [
              {
                name: 'One',
                blocks: [{ ...receivingBlock, actions: { onNext: { type: 'flow.next' } } }],
              },
            ],
            actions: {
              onFlowFinish: { ...patchLamp, onSuccess: { type: 'event', event: 'saved' } },
            },
          },
          undefined,
          { blocks: [receivingBlock] },
        );

        const finished = blocks[0].actions.onNext(change(3, 'Bedroom'));
        await waitFor(() => expect(getSaved()).toHaveLength(1));
        if (leavePage) {
          await openOther();
        }
        const received: unknown[] = [];
        blocks.at(-1)!.events.on.saved((data) => {
          received.push(data);
        });
        await answer();
        await finished;

        expect(received).toStrictEqual(leavePage ? [] : [{}]);
      },
    );

    it('should continue a chain that moves the user to another step itself', async () => {
      await renderHome({
        ...flow,
        events: saveLamp.events,
        actions: {
          onLampChanged: { type: 'flow.next', onSuccess: { type: 'link', to: 'Other' } },
        },
      });

      await blocks[0].events.emit.change({ name: 'Bedroom' });

      await waitFor(() => expect(window.location.pathname).toBe('/en/other'));
    });
  });

  it('should not navigate once the user left the pages of the app', async () => {
    const answer = holdWrites();
    await renderHome({
      ...saveLamp,
      actions: { onLampChanged: { ...patchLamp, onSuccess: { type: 'link', to: 'Other' } } },
      blocks: [emitChange],
    });

    await blocks[0].events.emit.change(change(3, 'Bedroom'));
    await blocks[0].events.emit.change(change(4, 'Kitchen'));
    window.history.pushState(null, '', '/settings');
    await waitFor(() => expect(screen.queryByRole('main')).toBeNull());
    await answer();
    // This runs once the first run has ended.
    await waitFor(() => expect(getSaved()).toHaveLength(2));

    expect(window.location.pathname).toBe('/settings');
  });

  it.each([
    ['basic', (blockList: unknown) => ({ blocks: blockList })],
    [
      'flow',
      (blockList: unknown) => ({ type: 'flow', steps: [{ name: 'One', blocks: blockList }] }),
    ],
  ])('should select a group and continue on a %s page', async (type, createPage) => {
    mock.onPatch().reply(200, {});
    onTestFinished(() => sessionStorage.clear());
    mockMember({
      appMemberGroups: [
        { id: 7, name: 'North' },
        { id: 8, name: 'South' },
      ],
      setAppMemberSelectedGroup(appMemberSelectedGroup: unknown) {
        mockMember({ appMemberSelectedGroup });
        rerender();
      },
    });
    await renderHome(
      {
        ...createPage([{ ...block, events: { emit: { select: 'groupSelected', save: 'saved' } } }]),
        events: { listen: { onGroupSelected: 'groupSelected', onSaved: 'saved' } },
        actions: {
          onGroupSelected: {
            type: 'group.selected.update',
            groupId: { prop: 'groupId' },
            onSuccess: { type: 'link', to: 'Home' },
          },
          onSaved: { ...patchLamp, id: 3, body: { 'object.from': { group: { group: 'name' } } } },
        },
        parameters: ['id'],
      },
      '/en/home/1',
    );

    await blocks[0].events.emit.select({ groupId: 8, id: 2 });
    await waitFor(() => expect(window.location.pathname).toBe('/en/home/8'));
    await waitFor(() => expect(blocks.at(-1)?.pageParameters?.id).toBe('8'));
    await blocks.at(-1)!.events.emit.save({});

    await waitFor(() => expect(getSaved()).toHaveLength(1));
    expect(getSaved()).toStrictEqual([[`${lampsUrl}/3`, { group: 'South' }]]);
    expect(mock.history.patch[0].params).toStrictEqual({ selectedGroupId: 8 });
    expect(
      JSON.parse(sessionStorage.getItem(`appsemble-group-${appId}-appMemberSelectedGroup`)!),
    ).toStrictEqual({ id: 8, name: 'South' });
  });
});
