import { type App } from '@appsemble/types';
import { type Page } from '@playwright/test';

import { expect, authenticatedTest as test } from '../../../index.js';
import pkg from '../../../package.json' with { type: 'json' };
import { configureAppSettings } from '../../../utils/app-settings.js';
import {
  createGroup,
  createRealm,
  createUpstreamOidcClient,
  createUser,
  getAdminToken,
  joinGroup,
} from '../../../utils/keycloak-admin.js';

const { KEYCLOAK_BASE_URL, KEYCLOAK_REALM = 'appsemble-e2e' } = process.env;

const issuer = `${KEYCLOAK_BASE_URL}/realms/${KEYCLOAK_REALM}`;
const clientId = 'appsemble-inherited';
const clientSecret = 'inherited-e2e-secret';
const serverProvider = 'Keycloak account';
const organizationProvider = 'Organization account';
const lockedProvider = 'Locked account';
const ownProvider = 'Own account';
const userEmail = 'inherited-user@appsemble.com';
const userPassword = 'password';

let serverApp: App;
let organizationApp: App;
let lockedApp: App;
let ownApp: App;
let ownSecretId: number;
const organizationIds: string[] = [];

/**
 * Define an app whose first page shows a heading.
 *
 * @param name The name of the app.
 * @param heading The heading on the page.
 * @param roles The roles which may see the page, or none to show it to everyone.
 * @returns The app definition.
 */
function appDefinition(name: string, heading: string, roles: string[] = []): string {
  return `
    name: ${name}
    defaultPage: Main Page
    security:
      default:
        role: Viewer
        policy: everyone
      roles:
        Viewer: {}
        Manager: {}
    pages:
      - name: Main Page
        ${roles.length ? `roles: ${JSON.stringify(roles)}` : ''}
        blocks:
          - type: html
            version: ${pkg.version}
            parameters:
              content: <h1>${heading}</h1>
  `;
}

function provider(name: string): Record<string, string> {
  return { issuer, clientId, clientSecret, name };
}

async function openSecrets(page: Page, app: App): Promise<void> {
  await page.goto(`/en/apps/${app.id}/${app.path}/secrets`);
}

/**
 * Log in to an app through a login button and the Keycloak login form.
 *
 * @param page The Playwright page.
 * @param appUrl The URL of the app.
 * @param name The name of the login button.
 */
async function logInToApp(page: Page, appUrl: string, name: string): Promise<void> {
  await page.goto(`${appUrl}/Login`);
  await page.getByRole('button', { name: `Login with ${name}` }).click();
  await page.getByRole('textbox', { name: /username or email/i }).fill(userEmail);
  await page.getByRole('textbox', { exact: true, name: 'Password' }).fill(userPassword);
  await page.getByRole('button', { name: /sign in/i }).click();
}

test.describe('App login through the inherited Keycloak OIDC provider', () => {
  test.skip(!KEYCLOAK_BASE_URL, 'Inherited OIDC login requires KEYCLOAK_BASE_URL');

  // The login depends on the role mappings which the Studio test saves.
  test.describe.configure({ mode: 'serial' });

  test.beforeAll(async ({ baseURL, createApp, createOrganization, randomTestId, request }) => {
    const token = await getAdminToken();
    await createRealm(token, KEYCLOAK_REALM);
    const parentGroupId = await createGroup(token, KEYCLOAK_REALM, 'Appsemble');
    const managersGroupId = await createGroup(token, KEYCLOAK_REALM, 'Managers', parentGroupId);
    await createUpstreamOidcClient(token, KEYCLOAK_REALM, {
      clientId,
      clientSecret,
      redirectUris: [new URL('/callback', baseURL).href],
      requirePkce: true,
    });
    const userId = await createUser(token, KEYCLOAK_REALM, {
      email: userEmail,
      firstName: 'Inherited',
      lastName: 'User',
      password: userPassword,
    });
    await joinGroup(token, KEYCLOAK_REALM, userId, managersGroupId);

    for (let index = 0; index < 3; index += 1) {
      organizationIds.push((await createOrganization({ id: randomTestId() })).id);
    }
    const [serverOrganizationId, organizationId, lockedOrganizationId] = organizationIds;
    serverApp = await createApp(
      serverOrganizationId,
      appDefinition('Inherited Login App', 'Manager content', ['Manager']),
    );
    ownApp = await createApp(serverOrganizationId, appDefinition('Own Login App', 'Own content'));
    organizationApp = await createApp(
      organizationId,
      appDefinition('Organization Login App', 'Organization content'),
    );
    lockedApp = await createApp(lockedOrganizationId, appDefinition('Locked Login App', 'Locked'));

    const ownSecret = {
      authorizationUrl: `${issuer}/protocol/openid-connect/auth`,
      tokenUrl: `${issuer}/protocol/openid-connect/token`,
      userInfoUrl: `${issuer}/protocol/openid-connect/userinfo`,
      clientId,
      clientSecret,
      icon: 'key',
      name: ownProvider,
      scope: 'email openid profile',
    };
    await request.post(`/api/apps/${ownApp.id}/secrets/oauth2`, { data: ownSecret });
    const response = await request.post(`/api/apps/${lockedApp.id}/secrets/oauth2`, {
      data: ownSecret,
    });
    ownSecretId = (await response.json()).id;

    await configureAppSettings({
      server: { login: { value: provider(serverProvider) } },
      organizations: {
        [organizationId]: { login: { value: provider(organizationProvider) } },
        [lockedOrganizationId]: {
          login: { value: { ...provider(lockedProvider), trustEmail: true }, locked: true },
        },
      },
    });
  });

  test.afterAll(async ({ deleteApp, deleteOrganization }) => {
    for (const app of [serverApp, organizationApp, lockedApp, ownApp]) {
      await deleteApp(app.id!);
    }
    for (const id of organizationIds) {
      await deleteOrganization(id);
    }
  });

  test('should show the inherited provider and save its role mappings', async ({ page }) => {
    await openSecrets(page, serverApp);

    await expect(
      page.getByText(
        'This app logs users in through the login provider of this Appsemble installation.',
      ),
    ).toBeVisible();
    await expect(
      page.getByRole('row', { name: `Name ${serverProvider}`, exact: true }),
    ).toBeVisible();
    await expect(page.getByRole('row', { name: `Issuer ${issuer}`, exact: true })).toBeVisible();

    await page
      .getByRole('textbox', { name: /^Role mappings/ })
      .fill(JSON.stringify([{ group: '/Appsemble/Managers', role: 'Manager' }]));
    await page.getByRole('button', { name: 'Save role mappings' }).click();
    await expect(page.getByText('The role mappings were saved')).toBeVisible();
  });

  test('should log in with the app role of the mapped group', async ({ page, visitApp }) => {
    await logInToApp(page, await visitApp(serverApp.id!), serverProvider);

    await expect(page.getByRole('heading', { name: 'Manager content' })).toBeVisible();
  });

  test('should log in through the provider of the organization', async ({ page, visitApp }) => {
    await openSecrets(page, organizationApp);
    await expect(
      page.getByText('This app logs users in through the login provider of its organization.'),
    ).toBeVisible();
    await expect(
      page.getByRole('row', { name: `Name ${organizationProvider}`, exact: true }),
    ).toBeVisible();

    await logInToApp(page, await visitApp(organizationApp.id!), organizationProvider);

    await expect(page.getByRole('heading', { name: 'Organization content' })).toBeVisible();
  });

  test('should use the locked provider of the organization instead of an own OAuth2 secret', async ({
    baseURL,
    page,
    request,
    visitApp,
  }) => {
    await openSecrets(page, lockedApp);
    await expect(
      page.getByText(
        'The system administrator requires this app to log users in through the login provider of its organization.',
      ),
    ).toBeVisible();
    await expect(
      page.getByText('The app does not use its own OAuth2 secrets below.'),
    ).toBeVisible();
    await expect(
      page
        .getByRole('banner')
        .filter({ hasText: 'OAuth2' })
        .getByRole('button', { name: 'Add new secret' }),
    ).toBeDisabled();

    await page.goto(`${await visitApp(lockedApp.id!)}/Login`);
    await expect(page.getByRole('button', { name: `Login with ${lockedProvider}` })).toBeVisible();
    await expect(page.getByRole('button', { name: `Login with ${ownProvider}` })).toBeHidden();

    const ownLogin = await request.post(
      `/api/apps/${lockedApp.id}/secrets/oauth2/${ownSecretId}/verify`,
      {
        data: { code: 'code', redirectUri: baseURL, scope: 'openid', timezone: 'Europe/Amsterdam' },
        headers: { origin: new URL(baseURL!).origin },
      },
    );
    expect(ownLogin.status()).toBe(403);
  });

  test('should return an app from its own OAuth2 secret to the inherited provider', async ({
    page,
    visitApp,
  }) => {
    await openSecrets(page, ownApp);
    await expect(
      page.getByText('This app logs users in through its own OAuth2 secrets below.'),
    ).toBeVisible();

    await page
      .getByRole('button', { name: 'Use the login provider of this Appsemble installation' })
      .click();
    await page
      .locator('.modal.is-active')
      .getByRole('button', { name: 'Use the login provider of this Appsemble installation' })
      .click();

    await expect(
      page.getByText(
        'This app logs users in through the login provider of this Appsemble installation.',
      ),
    ).toBeVisible();
    await logInToApp(page, await visitApp(ownApp.id!), serverProvider);
    await expect(page.getByRole('heading', { name: 'Own content' })).toBeVisible();
  });
});
