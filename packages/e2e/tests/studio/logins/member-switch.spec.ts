import { expect, authenticatedTest as test } from '../../../index.js';
import pkg from '../../../package.json' with { type: 'json' };

const alice = 'alice@example.com';
const password = 'password';
let appId: number;
let organizationId: string;

// Firefox may hang in Playwright when two tabs share a service worker, which this doesn't need.
test.use({ serviceWorkers: 'block' });

test.describe('App member switch', () => {
  test.beforeAll(async ({ createApp, createOrganization, patchApp, randomTestId, request }) => {
    organizationId = (await createOrganization({ id: randomTestId() })).id;
    appId = (
      await createApp(
        organizationId,
        `
          name: Member Switch App
          defaultPage: New note
          security:
            guest: {}
            default:
              role: User
              policy: everyone
            roles:
              User: {}
          pages:
            - name: New note
              blocks:
                - type: form
                  version: ${pkg.version}
                  parameters:
                    fields:
                      - type: string
                        name: title
                        label: Title
                  actions:
                    onSubmit:
                      type: noop
                - type: button-list
                  version: ${pkg.version}
                  parameters:
                    buttons:
                      - label: Sign out
                        onClick: signOut
                  actions:
                    signOut:
                      type: app.member.logout
        `,
      )
    ).id!;
    await patchApp(appId, { showAppsembleLogin: true });
    const response = await request.post(`/api/apps/${appId}/auth/email/register`, {
      multipart: { email: alice, password, timezone: 'Europe/Amsterdam' },
    });
    expect(response.status()).toBe(201);
  });

  test.afterAll(async ({ deleteApp, deleteOrganization }) => {
    await deleteApp(appId);
    await deleteOrganization(organizationId);
  });

  test('should start the open form again when the app member signs out in another tab', async ({
    loginAppAppsembleLogin,
    page,
    visitApp,
  }) => {
    const url = await visitApp(appId);
    await page.goto(new URL('/en/Login', url).href);
    await loginAppAppsembleLogin(alice, password);
    const title = page.getByRole('textbox', { name: 'Title' });
    await title.fill('Unfinished note of Alice');
    const otherPage = await page.context().newPage();
    await otherPage.goto(url);
    await otherPage.getByRole('button', { name: 'Sign out' }).click();

    await expect(title).toHaveValue('');
  });
});
