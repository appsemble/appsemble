import { Confirmation, MessagesProvider } from '@appsemble/react-components';
import { type InheritedAppSetting } from '@appsemble/types';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import axios, { type InternalAxiosRequestConfig } from 'axios';
import { IntlProvider } from 'react-intl';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { type AppLoginProviderSettings, InheritedLoginProvider } from './index.js';

vi.mock('../../../index.js', () => ({
  useApp: () => ({ app: { id: 42, locked: 'unlocked', definition: {} } }),
}));

const transport = axios.defaults.adapter;
let requests: InternalAxiosRequestConfig[];

const inherited: InheritedAppSetting<'login'> = {
  source: 'organization',
  locked: false,
  value: {
    issuer: 'https://login.example.com/realms/apps',
    clientId: 'example-apps',
    name: 'Example account',
    icon: 'building',
    scope: 'openid email profile',
    groupClaim: 'groups',
    trustEmail: false,
  },
};

beforeEach(() => {
  requests = [];
  axios.defaults.adapter = (config) => {
    requests.push(config);
    return Promise.resolve({ config, data: null, headers: {}, status: 204, statusText: '' });
  };
});

afterEach(() => {
  axios.defaults.adapter = transport;
});

function renderProvider(
  settings: AppLoginProviderSettings & { inherited: InheritedAppSetting<'login'> },
  onReverted = vi.fn(),
): void {
  render(
    <IntlProvider locale="en" messages={{}}>
      <MemoryRouter>
        <MessagesProvider>
          <Confirmation>
            <InheritedLoginProvider hasOwnSecrets onReverted={onReverted} settings={settings} />
          </Confirmation>
        </MessagesProvider>
      </MemoryRouter>
    </IntlProvider>,
  );
}

it('should save the app’s role mappings for a provider the administrator fixed', async () => {
  const locked = { ...inherited, locked: true };
  renderProvider({ setting: locked, inherited: locked, roleMappings: [] });

  expect(
    screen.getByText(
      'The system administrator requires this app to log users in through the login provider of its organization.',
    ),
  ).toBeDefined();
  expect(screen.getByText('The app does not use its own OAuth2 secrets below.')).toBeDefined();
  fireEvent.change(screen.getByLabelText(/Role mappings/), {
    target: { value: '[{"group":"officers","role":"Officer"}]' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save role mappings' }));

  await waitFor(() => expect(requests).toHaveLength(1));
  expect([requests[0].method, requests[0].url, JSON.parse(requests[0].data)]).toStrictEqual([
    'patch',
    '/api/apps/42/login-provider',
    { roleMappings: [{ group: 'officers', role: 'Officer' }] },
  ]);
});

it('should return from the app’s own secrets to the inherited provider', async () => {
  const onReverted = vi.fn();
  renderProvider(
    {
      setting: { source: 'app', locked: false, value: [{ icon: 'key', id: 7, name: 'Own login' }] },
      inherited,
      roleMappings: [],
    },
    onReverted,
  );

  fireEvent.click(
    screen.getByRole('button', { name: 'Use the login provider of the organization' }),
  );
  fireEvent.click(
    within(await screen.findByRole('dialog')).getByRole('button', {
      name: 'Use the login provider of the organization',
    }),
  );

  await waitFor(() => expect(onReverted).toHaveBeenCalledWith());
  expect([requests[0].method, requests[0].url]).toStrictEqual([
    'delete',
    '/api/apps/42/secrets/oauth2',
  ]);
});

it('should show the inherited provider in use while an own secret of the app is incomplete', () => {
  renderProvider({ setting: inherited, inherited, roleMappings: [] });

  expect(
    screen.getByText('This app logs users in through the login provider of its organization.'),
  ).toBeDefined();
  expect(screen.getByText('The app does not use its own OAuth2 secrets below.')).toBeDefined();
});
