import { MessagesProvider } from '@appsemble/react-components';
import { type InheritedAppSetting } from '@appsemble/types';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import axios, { type InternalAxiosRequestConfig } from 'axios';
import { IntlProvider } from 'react-intl';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { SettingsPage } from './index.js';

const defaultApp = {
  id: 1,
  OrganizationId: 'test',
  definition: { name: 'Test app' },
  path: 'test-app',
  locked: 'unlocked',
  supportedLanguages: ['en'],
};
let app: typeof defaultApp & { sentryDsn?: string };
let inheritedSentry: InheritedAppSetting<'sentry'> | null;
let requests: InternalAxiosRequestConfig[];
const transport = axios.defaults.adapter;

vi.mock('../index.js', () => ({ useApp: () => ({ app, setApp: vi.fn() }) }));
vi.mock('../../../../components/UserProvider/index.js', () => ({
  useUser: () => ({ organizations: [{ id: 'test' }] }),
}));

beforeEach(() => {
  app = defaultApp;
  inheritedSentry = null;
  requests = [];
  axios.defaults.adapter = (config) => {
    requests.push(config);
    return Promise.resolve({
      data:
        config.url === '/api/apps/1/messages'
          ? ['ang', 'en']
          : config.url === '/api/apps/1/sentry'
            ? { inherited: inheritedSentry }
            : config.method === 'patch'
              ? app
              : [],
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
    });
  };
});

afterEach(() => {
  axios.defaults.adapter = transport;
});

function renderPage(): void {
  render(
    <IntlProvider locale="en" messages={{}}>
      <MemoryRouter>
        <MessagesProvider>
          <SettingsPage />
        </MessagesProvider>
      </MemoryRouter>
    </IntlProvider>,
  );
}

it('should offer every translated language as a supported language', async () => {
  renderPage();

  const options = await within(
    screen.getByLabelText('Supported languages(Optional)'),
  ).findAllByRole('option');
  expect(options.map((option) => option.textContent)).toStrictEqual(['Old English', 'English']);
});

it('should show the Sentry DSN which the app inherits from its organization', async () => {
  inheritedSentry = {
    source: 'organization',
    locked: false,
    value: { dsn: 'https://example@sentry.example.com/2', environment: 'production' },
  };
  renderPage();

  expect(
    await screen.findByText('This app reports errors to the Sentry DSN of its organization.'),
  ).toBeDefined();
  expect(screen.getByText('https://example@sentry.example.com/2')).toBeDefined();
  expect(screen.getByText('production')).toBeDefined();
});

it('should return from the app’s own Sentry DSN to the inherited one', async () => {
  app = { ...defaultApp, sentryDsn: 'https://app@sentry.example.net/4' };
  inheritedSentry = {
    source: 'server',
    locked: false,
    value: { dsn: 'https://apps@sentry.example.com/2' },
  };
  renderPage();

  fireEvent.click(
    await screen.findByRole('button', {
      name: 'Use the Sentry DSN of this Appsemble installation',
    }),
  );

  await waitFor(() => expect(requests.some(({ method }) => method === 'patch')).toBe(true));
  const patch = requests.find(({ method }) => method === 'patch')!;
  expect([patch.url, Object.fromEntries(patch.data as FormData)]).toStrictEqual([
    '/api/apps/1',
    { sentryDsn: '', sentryEnvironment: '' },
  ]);
});

it('should save the settings without the Sentry DSN which the administrator fixed', async () => {
  app = { ...defaultApp, sentryDsn: 'https://app@sentry.example.net/4' };
  inheritedSentry = {
    source: 'organization',
    locked: true,
    value: { dsn: 'https://example@sentry.example.com/2' },
  };
  renderPage();

  expect(
    await screen.findByText(
      'The system administrator requires this app to report errors to the Sentry DSN of its organization.',
    ),
  ).toBeDefined();
  expect((screen.getByLabelText(/Sentry DSN/) as HTMLInputElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

  await waitFor(() => expect(requests.some(({ method }) => method === 'patch')).toBe(true));
  const patch = requests.find(({ method }) => method === 'patch')!;
  expect((patch.data as FormData).has('sentryDsn')).toBe(false);
  expect((patch.data as FormData).has('path')).toBe(true);
});
