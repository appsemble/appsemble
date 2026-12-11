import { act, fireEvent, render, screen } from '@testing-library/preact';
import { Route } from 'wouter-preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MainLogin } from './index.js';
import * as appDefinitionProvider from '../AppDefinitionProvider/index.js';
import { AppIconProvider } from '../AppIconProvider/index.js';
import * as appMemberProvider from '../AppMemberProvider/index.js';
import * as appMessagesProvider from '../AppMessagesProvider/index.js';
import { IntlProvider } from '../IntlProvider/index.js';
import { type LoginFormValues } from '../LoginForm/index.js';

const passwordLogin = vi.fn();

vi.mock('../../utils/settings.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../utils/settings.js')>();

  return {
    ...actual,
    apiUrl: 'http://localhost',
    enableSelfRegistration: true,
    logins: [
      { icon: 'user', id: 1, name: 'Example account', type: 'oauth2' },
      { icon: 'user', id: 2, name: 'Example SAML', type: 'saml' },
    ],
    showAppsembleLogin: true,
    showAppsembleOAuth2Login: true,
  };
});

vi.mock('../LoginForm/index.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../LoginForm/index.js')>();

  return {
    ...actual,
    // eslint-disable-next-line @typescript-eslint/naming-convention
    LoginForm: ({
      onPasswordLogin,
    }: {
      readonly onPasswordLogin: (credentials: LoginFormValues) => Promise<void>;
    }) => (
      <button
        onClick={async () => {
          await onPasswordLogin({
            email: 'test@example.com',
            password: 'password',
          });
        }}
        type="button"
      >
        Login
      </button>
    ),
  };
});

vi.mock('../MessagesProvider/index.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../MessagesProvider/index.js')>()),
  useMessages: () => vi.fn(),
}));

beforeEach(() => {
  vi.clearAllMocks();

  vi.spyOn(appDefinitionProvider, 'useAppDefinition').mockReturnValue({
    definition: {
      defaultPage: 'Home',
      name: 'Test App',
      pages: [{ name: 'Home', blocks: [] }],
      security: {
        default: {
          policy: 'everyone',
          role: 'User',
        },
        roles: {
          User: {},
        },
      },
    },
  } as never);
  vi.spyOn(appMemberProvider, 'useAppMember').mockReturnValue({
    cancelTotpLogin: vi.fn(),
    logout: vi.fn(),
    passwordLogin,
    totpLogin: vi.fn(),
    totpPending: null,
  } as never);
  vi.spyOn(appMessagesProvider, 'useAppMessages').mockReturnValue({
    getAppMessage: ({ defaultMessage }: { defaultMessage: string }) => ({
      format: () => defaultMessage,
    }),
    getMessage: () => ({ format: () => '' }),
  } as never);
});

function renderMainLogin(): void {
  render(
    <IntlProvider locale="en" messages={{}}>
      <AppIconProvider>
        <Route path="/:lang/Login">
          <MainLogin />
        </Route>
      </AppIconProvider>
    </IntlProvider>,
  );
}

describe('MainLogin', () => {
  it('should redirect after successful password login', async () => {
    window.history.replaceState(null, '', '/en/Login?redirect=%2Fen%2Ftraining-details%2F168');
    renderMainLogin();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Login' }));
      await Promise.resolve();
    });

    expect(passwordLogin).toHaveBeenCalledWith({
      username: 'test@example.com',
      password: 'password',
      redirect: '/en/training-details/168',
    });
  });

  describe('on an invite-only app', () => {
    beforeEach(() => {
      vi.spyOn(appDefinitionProvider, 'useAppDefinition').mockReturnValue({
        definition: {
          defaultPage: 'Home',
          name: 'Test App',
          pages: [{ name: 'Home', blocks: [] }],
          security: { default: { policy: 'invite', role: 'User' }, roles: { User: {} } },
        },
      } as never);
      window.history.replaceState(null, '', '/en/Login');
    });

    afterEach(() => {
      sessionStorage.clear();
    });

    it('should offer every login method which the app turns on', () => {
      renderMainLogin();

      expect(
        [
          'Login',
          'Login with Appsemble',
          'Login with Example account',
          'Login with Example SAML',
        ].map((name) => screen.queryByRole('button', { name }) != null),
      ).toStrictEqual([true, true, true, true]);
    });

    it('should ask an invited member to link a new login', () => {
      sessionStorage.setItem(
        'linking',
        JSON.stringify({
          externalId: 'jane',
          secret: 'oauth2:1',
          email: 'jane@example.com',
          logins: 'saml:2',
          showAppsembleOAuth2Login: false,
          showAppsembleLogin: true,
        }),
      );
      renderMainLogin();

      expect(
        screen.getByText(
          'The email address jane@example.com is already associated with an account. If you wish to connect the existing account with the new login method, please log in using one of the already associated methods.',
        ),
      ).toBeDefined();
      expect(screen.getByRole('button', { name: 'Login with Example SAML' })).toBeDefined();
    });
  });
});
