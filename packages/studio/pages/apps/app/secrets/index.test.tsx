import { render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import axios, { type InternalAxiosRequestConfig } from 'axios';
import { IntlProvider } from 'react-intl';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';

import { SecretsPage } from './index.js';

const app = {
  id: 1,
  OrganizationId: 'test',
  definition: { name: 'Test app' },
  path: 'test-app',
  locked: 'unlocked',
  enableSelfRegistration: true,
  showAppsembleLogin: true,
  showAppsembleOAuth2Login: true,
};
const transport = axios.defaults.adapter;

vi.mock('../index.js', () => ({ useApp: () => ({ app, setApp: vi.fn() }) }));

afterEach(() => {
  axios.defaults.adapter = transport;
});

/**
 * Render the secrets page of an app with the given email settings.
 *
 * @param emailSettings The response of the email settings API.
 * @param loginProvider The response of the login provider API.
 * @returns The bodies of the app updates the page sends.
 */
function renderSecrets(
  emailSettings: Record<string, unknown>,
  loginProvider: unknown = [],
): FormData[] {
  const updates: FormData[] = [];
  axios.defaults.adapter = (config: InternalAxiosRequestConfig) => {
    if (config.method === 'patch') {
      updates.push(config.data);
    }
    return Promise.resolve({
      data:
        config.url === '/api/apps/1/email'
          ? emailSettings
          : config.url === '/api/apps/1/payment'
            ? {}
            : config.url === '/api/apps/1/login-provider'
              ? loginProvider
              : [],
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
    });
  };
  render(
    <IntlProvider locale="en" messages={{}}>
      <MemoryRouter>
        <SecretsPage />
      </MemoryRouter>
    </IntlProvider>,
  );
  return updates;
}

const ownSettings: Record<string, unknown> = {
  emailName: null,
  emailHost: 'smtp.example.com',
  emailUser: 'app@example.com',
  emailPassword: true,
  emailPort: 587,
  emailSecure: true,
};

async function submitEmailSettings(): Promise<void> {
  const form = (await screen.findByRole('textbox', { name: /Email name/ })).closest('form')!;
  await userEvent.click(within(form).getByRole('button', { name: 'Submit' }));
}

it('should keep an empty email name empty', async () => {
  const updates = renderSecrets({
    ...ownSettings,
    setting: { source: 'app', value: { host: 'smtp.example.com' }, locked: false },
  });

  await submitEmailSettings();

  await waitFor(() => expect(updates).toHaveLength(1));
  expect(updates[0].get('emailName')).toBe('');
});

it('should only let a lock fix the SMTP connection, not the email name', async () => {
  const updates = renderSecrets({
    ...ownSettings,
    setting: {
      source: 'organization',
      value: { host: 'smtp.amsterdam.example', port: 587, secure: false, user: 'apps@example.com' },
      locked: true,
    },
  });

  expect(
    await screen.findByText(
      'The system administrator requires this app to send email through the SMTP server of its organization.',
    ),
  ).toBeDefined();
  expect(screen.getByText('smtp.amsterdam.example')).toBeDefined();
  const smtpFields = [/Email host/, /Email port/, /Secure/, /Email username/, /Email password/].map(
    (label) => screen.getByLabelText<HTMLInputElement>(label),
  );
  for (const field of smtpFields) {
    await userEvent.type(field, '1');
  }
  await userEvent.type(screen.getByLabelText(/Email name/), 'Parking permits');
  await submitEmailSettings();

  await waitFor(() => expect(updates).toHaveLength(1));
  expect(
    smtpFields.map((field) => (field.type === 'checkbox' ? field.checked : field.value)),
  ).toStrictEqual(['smtp.example.com', '587', true, 'app@example.com', '']);
  expect([...updates[0].entries()]).toStrictEqual([['emailName', 'Parking permits']]);
});

const provider = {
  source: 'organization',
  value: {
    issuer: 'https://login.amsterdam.example/realms/apps',
    clientId: 'amsterdam-apps',
    name: 'Amsterdam account',
    icon: 'building',
    scope: 'openid email profile',
    groupClaim: 'groups',
  },
};

const loginMethods = [
  'Display Appsemble OAuth2 login method',
  'Display Appsemble login method',
  'Enable self registration',
];

function getLoginMethods(): [checked: boolean, disabled: boolean][] {
  return loginMethods.map((name) => {
    const checkbox = screen.getByRole<HTMLInputElement>('checkbox', { name });
    return [checkbox.checked, checkbox.disabled];
  });
}

it('should show the login methods of a locked login provider as off and fixed', async () => {
  const locked = { ...provider, locked: true };
  renderSecrets({}, { setting: locked, inherited: locked, roleMappings: [] });

  expect(
    await screen.findByText(
      'The system administrator fixed the login provider of this app, which turns these login methods off.',
    ),
  ).toBeDefined();
  expect(getLoginMethods()).toStrictEqual(loginMethods.map(() => [false, true]));
  expect(
    screen.getByText(
      'The system administrator fixed the login provider of this app, so the app does not use SAML secrets.',
    ),
  ).toBeDefined();
});

it('should let the app choose its login methods under a login provider which is not locked', async () => {
  const inherited = { ...provider, locked: false };
  renderSecrets({}, { setting: inherited, inherited, roleMappings: [] });

  expect(await screen.findAllByText('Amsterdam account')).not.toHaveLength(0);
  expect(getLoginMethods()).toStrictEqual(loginMethods.map(() => [true, false]));
});
