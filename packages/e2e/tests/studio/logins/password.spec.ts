import { expect, authenticatedTest as test } from '../../../index.js';
import pkg from '../../../package.json' with { type: 'json' };

const email = 'member@example.com';
const password = 'password';
let appId: number;
let organizationId: string;

test.describe('App password login', () => {
  test.beforeAll(async ({ createApp, createOrganization, patchApp, randomTestId, request }) => {
    organizationId = (await createOrganization({ id: randomTestId() })).id;
    appId = (
      await createApp(
        organizationId,
        `
          name: Password Login App
          defaultPage: Test Page
          security:
            default:
              role: User
              policy: everyone
            roles:
              User: {}
          pages:
            - name: Test Page
              blocks:
                - type: data-loader
                  version: ${pkg.version}
        `,
      )
    ).id!;
    await patchApp(appId, { showAppsembleLogin: true });

    const registration = new FormData();
    registration.append('email', email);
    registration.append('password', password);
    registration.append('timezone', 'Europe/Amsterdam');
    const response = await request.post(`/api/apps/${appId}/auth/email/register`, {
      multipart: registration,
    });
    expect(response.status()).toBe(201);
  });

  test.afterAll(async ({ deleteApp, deleteOrganization }) => {
    await deleteApp(appId);
    await deleteOrganization(organizationId);
  });

  test('should log in', async ({ loginAppAppsembleLogin, page, visitApp }) => {
    await visitApp(appId);

    await loginAppAppsembleLogin(email, password);

    await expect(page).toHaveURL(/\/en\/test-page$/);
  });

  test('should fail the login fixture on a wrong password', async ({
    loginAppAppsembleLogin,
    visitApp,
  }) => {
    await visitApp(appId);

    await expect(loginAppAppsembleLogin(email, 'wrong password')).rejects.toThrow(
      `Login as ${email} failed`,
    );
  });

  test.fixme('should handle app member email conflict', async ({ page }) => {
    await page.getByRole('link', { name: 'Login' }).click();
    await page.getByRole('button', { name: 'Login with Appsemble' }).click();

    await expect(page.getByRole('heading', { name: 'Example Page A' })).toBeVisible();
  });
});
