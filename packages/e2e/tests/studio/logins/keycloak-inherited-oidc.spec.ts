import { type App } from '@appsemble/types';

import { expect, authenticatedTest as test } from '../../../index.js';
import pkg from '../../../package.json' with { type: 'json' };
import {
  createGroup,
  createRealm,
  createUpstreamOidcClient,
  createUser,
  getAdminToken,
  joinGroup,
} from '../../../utils/keycloak-admin.js';

const { KEYCLOAK_BASE_URL, KEYCLOAK_REALM = 'appsemble-e2e' } = process.env;

// The login app setting of the server in the `e2e inherited oidc` CI job names this client.
const clientId = 'appsemble-inherited';
const clientSecret = 'inherited-e2e-secret';
const providerName = 'Keycloak account';
const userEmail = 'inherited-user@appsemble.com';
const userPassword = 'password';

let app: App;
let organizationId: string;

test.describe('App login through the inherited Keycloak OIDC provider', () => {
  test.skip(!KEYCLOAK_BASE_URL, 'Inherited OIDC login requires KEYCLOAK_BASE_URL');

  // The login depends on the role mappings which the Studio test saves.
  test.describe.configure({ mode: 'serial' });

  test.beforeAll(async ({ baseURL, createApp, createOrganization, randomTestId }) => {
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

    organizationId = (await createOrganization({ id: randomTestId() })).id;
    app = await createApp(
      organizationId,
      `
        name: Inherited Login App
        defaultPage: Manager Page
        security:
          default:
            role: Viewer
            policy: everyone
          roles:
            Viewer: {}
            Manager: {}
        pages:
          - name: Manager Page
            roles:
              - Manager
            blocks:
              - type: html
                version: ${pkg.version}
                parameters:
                  content: <h1>Manager content</h1>
      `,
    );
  });

  test.afterAll(async ({ deleteApp, deleteOrganization }) => {
    if (app?.id != null) {
      await deleteApp(app.id);
    }

    if (organizationId) {
      await deleteOrganization(organizationId);
    }
  });

  test('should show the inherited provider and save its role mappings', async ({ page }) => {
    await page.goto(`/en/apps/${app.id}/${app.path}/secrets`);

    await expect(
      page.getByText(
        'This app logs users in through the login provider of this Appsemble installation.',
      ),
    ).toBeVisible();
    await expect(
      page.getByRole('row', { name: `Name ${providerName}`, exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole('row', {
        name: `Issuer ${KEYCLOAK_BASE_URL}/realms/${KEYCLOAK_REALM}`,
        exact: true,
      }),
    ).toBeVisible();

    await page
      .getByRole('textbox', { name: /^Role mappings/ })
      .fill(JSON.stringify([{ group: '/Appsemble/Managers', role: 'Manager' }]));
    await page.getByRole('button', { name: 'Save role mappings' }).click();
    await expect(page.getByText('The role mappings were saved')).toBeVisible();
  });

  test('should log in with the app role of the mapped group', async ({ page, visitApp }) => {
    const appUrl = await visitApp(app.id!);

    await page.goto(`${appUrl}/Login`);
    await page.getByRole('button', { name: `Login with ${providerName}` }).click();

    await page.getByRole('textbox', { name: /username or email/i }).fill(userEmail);
    await page.getByRole('textbox', { exact: true, name: 'Password' }).fill(userPassword);
    await page.getByRole('button', { name: /sign in/i }).click();

    await expect(page.getByRole('heading', { name: 'Manager content' })).toBeVisible();
  });
});
