import { createHash, X509Certificate } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import { expect, authenticatedTest as test } from '../../../index.js';
import pkg from '../../../package.json' with { type: 'json' };

const { NODE_EXTRA_CA_CERTS } = process.env;

const alice = 'alice@example.com';
const bob = 'bob@example.com';
const password = 'password';
let appId: number;
let organizationId: string;

test.use({
  // Chromium only registers a service worker if it trusts the certificate, also when Playwright
  // ignores HTTPS errors. The server in CI uses a self-signed one, so trust only that certificate.
  async launchOptions({ browserName, launchOptions }, use) {
    if (browserName !== 'chromium' || !NODE_EXTRA_CA_CERTS) {
      await use(launchOptions);
      return;
    }
    const { publicKey } = new X509Certificate(await readFile(NODE_EXTRA_CA_CERTS));
    const hash = createHash('sha256')
      .update(publicKey.export({ format: 'der', type: 'spki' }))
      .digest('base64');
    await use({ ...launchOptions, args: [`--ignore-certificate-errors-spki-list=${hash}`] });
  },
});

// Playwright only intercepts the requests of a service worker in Chromium.
test.skip(({ browserName }) => browserName !== 'chromium');

test.describe('App member cache', () => {
  test.beforeAll(async ({ createApp, createOrganization, patchApp, randomTestId, request }) => {
    organizationId = (await createOrganization({ id: randomTestId() })).id;
    appId = (
      await createApp(
        organizationId,
        `
          name: Member Cache App
          defaultPage: Start
          security:
            default:
              role: User
              policy: everyone
            roles:
              User:
                permissions:
                  - $resource:note:create
                  - $resource:note:own:query
          resources:
            note:
              schema:
                type: object
                additionalProperties: false
                properties:
                  title:
                    type: string
          pages:
            - name: Start
              blocks:
                - type: button-list
                  version: ${pkg.version}
                  parameters:
                    buttons:
                      - label: Add note
                        onClick: addNote
                      - label: Sign out
                        onClick: signOut
                  actions:
                    addNote:
                      type: resource.create
                      resource: note
                      body:
                        object.from:
                          title:
                            string.format:
                              template: Note of {email}
                              values:
                                email: { app.member: email }
                      onSuccess:
                        type: link
                        to: Notes
                    signOut:
                      type: app.member.logout
            - name: Notes
              blocks:
                - type: data-loader
                  version: ${pkg.version}
                  actions:
                    onLoad:
                      type: resource.query
                      resource: note
                      own: true
                  events:
                    emit:
                      data: notes
                - type: list
                  version: ${pkg.version}
                  parameters:
                    item:
                      header:
                        title: { prop: title }
                  events:
                    listen:
                      data: notes
        `,
      )
    ).id!;
    await patchApp(appId, { showAppsembleLogin: true });

    for (const email of [alice, bob]) {
      const response = await request.post(`/api/apps/${appId}/auth/email/register`, {
        multipart: { email, password, timezone: 'Europe/Amsterdam' },
      });
      expect(response.status()).toBe(201);
    }
  });

  test.afterAll(async ({ deleteApp, deleteOrganization }) => {
    await deleteApp(appId);
    await deleteOrganization(organizationId);
  });

  for (const [condition, status] of [
    ['offline', undefined],
    ['on a server error', 500],
  ] as const) {
    // eslint-disable-next-line @typescript-eslint/no-loop-func
    test(`should keep the notes of an app member private ${condition}`, async ({
      loginAppAppsembleLogin,
      page,
      visitApp,
    }) => {
      const failNotes = (): Promise<unknown> =>
        page
          .context()
          .route('**/resources/note**', (route) =>
            status ? route.fulfill({ status, json: {} }) : route.abort('internetdisconnected'),
          );
      const note = page.getByText(`Note of ${alice}`).first();

      await visitApp(appId);
      await loginAppAppsembleLogin(alice, password);
      await page.waitForFunction(() => navigator.serviceWorker.controller != null);
      await page.getByRole('button', { name: 'Add note' }).click();
      await expect(note).toBeVisible();
      await page.getByRole('link', { name: 'Start' }).click();

      await failNotes();
      await page.getByRole('link', { name: 'Notes' }).click();
      await expect(note).toBeVisible();
      await page.getByRole('link', { name: 'Start' }).click();
      await page.context().unrouteAll();

      await page.getByRole('button', { name: 'Sign out' }).click();
      await loginAppAppsembleLogin(bob, password);
      await failNotes();
      await page.getByRole('link', { name: 'Notes' }).click();

      await expect(page.getByText('Failed to load data')).toBeVisible();
      await expect(note).toBeHidden();
    });
  }

  test('should not keep a copy of the assets of an app member who signed out', async ({
    loginAppAppsembleLogin,
    page,
    request,
    visitApp,
  }) => {
    const buffer = await readFile('../../config/assets/logo.svg');
    const upload = await request.post(`/api/apps/${appId}/assets`, {
      multipart: { file: { name: 'photo.svg', mimeType: 'image/svg+xml', buffer } },
    });
    const { id } = await upload.json();
    const photoUrl = new URL(`/api/apps/${appId}/assets/${id}`, upload.url()).href;
    const loadPhoto = (target: typeof page = page): Promise<boolean> =>
      target.evaluate(
        (url) =>
          fetch(url).then(
            ({ ok }) => ok,
            () => false,
          ),
        photoUrl,
      );

    await visitApp(appId);
    await loginAppAppsembleLogin(alice, password);
    await page.waitForFunction(() => navigator.serviceWorker.controller != null);
    await page.getByRole('button', { name: 'Sign out' }).waitFor();
    await expect
      .poll(async () => {
        await loadPhoto();
        return page.evaluate(async (url) => Boolean(await caches.match(url)), photoUrl);
      })
      .toBe(true);
    // From here on only a copy stored by the browser can be loaded.
    await expect(await request.delete(`/api/apps/${appId}/assets/${id}`)).toBeOK();
    expect(await loadPhoto()).toBe(true);

    // A controlled document without the app JavaScript has no registered member session.
    const unregistered = await page.context().newPage();
    await unregistered.goto(new URL('/manifest.json', page.url()).href);
    await unregistered.waitForFunction(() => navigator.serviceWorker.controller != null);
    expect(await loadPhoto(unregistered)).toBe(false);
    await unregistered.close();

    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.getByTestId('login').waitFor();

    expect(await loadPhoto()).toBe(false);
  });

  test('should show the app to the same app member in all tabs', async ({
    loginAppAppsembleLogin,
    page,
    visitApp,
  }) => {
    const url = await visitApp(appId);
    const otherPage = await page.context().newPage();
    await otherPage.goto(url);
    await expect(otherPage.getByTestId('login')).toBeVisible();

    await loginAppAppsembleLogin(alice, password);
    await expect(otherPage.getByRole('button', { name: 'Sign out' })).toBeVisible();

    await otherPage.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByTestId('login')).toBeVisible();

    await page.reload();
    await expect(page.getByTestId('login')).toBeVisible();
  });

  test('should let the app member continue and sign out offline', async ({
    loginAppAppsembleLogin,
    page,
    visitApp,
  }) => {
    const context = page.context();
    const note = page.getByText(`Note of ${alice}`).first();
    const url = await visitApp(appId);
    await loginAppAppsembleLogin(alice, password);
    await page.waitForFunction(() => navigator.serviceWorker.controller != null);
    await page.getByRole('button', { name: 'Add note' }).click();
    await expect(note).toBeVisible();
    // The service worker stores the responses of requests it handles.
    await page.reload();
    await expect(note).toBeVisible();

    await context.setOffline(true);
    await page.reload();
    await expect(note).toBeVisible();

    await page.getByRole('link', { name: 'Start' }).click();
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByTestId('login')).toBeVisible();
    await page.reload();
    await expect(page.getByTestId('login')).toBeVisible();

    // The session is revoked as soon as the server can be reached.
    const revoked = page.waitForResponse(
      (response) =>
        response.request().postData()?.includes('grant_type=revoke_token') === true &&
        response.ok(),
    );
    await context.setOffline(false);
    await revoked;
    await page.goto(url);
    await expect(page.getByTestId('login')).toBeVisible();
  });
});
