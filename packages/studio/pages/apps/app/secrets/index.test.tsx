import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
 * @returns The bodies of the app updates the page sends.
 */
function renderSecrets(emailSettings: Record<string, unknown>): FormData[] {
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
  fireEvent.click(within(form).getByRole('button', { name: 'Submit' }));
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
  expect(screen.getByRole('textbox', { name: /Email host/ }).matches(':disabled')).toBe(true);
  fireEvent.change(screen.getByRole('textbox', { name: /Email name/ }), {
    target: { value: 'Parking permits' },
  });
  await submitEmailSettings();

  await waitFor(() => expect(updates).toHaveLength(1));
  expect([...updates[0].entries()]).toStrictEqual([['emailName', 'Parking permits']]);
});
