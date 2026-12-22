import { readFile } from 'node:fs/promises';

import { type BrowserContext, type Page } from '@playwright/test';

import { expect, authenticatedTest as test } from '../../index.js';
import { trustCertificate } from '../../utils/trust-certificate.js';

let appId: number;
let organizationId: string;

/**
 * Load the app, and wait until its service worker stored everything the app asks it to.
 *
 * @param page The page that shows the app.
 */
async function install(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const { postMessage } = ServiceWorker.prototype;
    ServiceWorker.prototype.postMessage = function send(message) {
      sessionStorage.setItem('precache', JSON.stringify([message.documentUrl, ...message.urls]));
      postMessage.call(this, message);
    };
  });
  await page.reload();
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const urls: string[] = JSON.parse(sessionStorage.getItem('precache') ?? '["nothing yet"]');
        const stored = await Promise.all(
          urls.map((url) => caches.match(url, { ignoreVary: true })),
        );
        return urls.filter((url, index) => !stored[index]);
      }),
    )
    .toStrictEqual([]);
}

async function addItem(page: Page, name: string, amount = ''): Promise<void> {
  await page.getByRole('link', { name: 'Add item' }).last().click();
  await page.getByLabel('Name').fill(name);
  await page.getByLabel('Amount').fill(amount);
  await page.getByRole('button', { name: 'Submit' }).click();
  await expect(page.getByText(name, { exact: true })).toBeVisible();
}

async function openTab(context: BrowserContext, url: string): Promise<Page> {
  const tab = await context.newPage();
  await tab.goto(url);
  await expect(tab.getByLabel('Name')).toHaveValue('Milk');
  return tab;
}

// The app only works offline with its service worker.
test.use({ launchOptions: trustCertificate });

test.describe('Shopping list', () => {
  test.beforeAll(async ({ createApp, createOrganization, randomTestId, uploadAppMessages }) => {
    const appDefinition = await readFile('../../apps/shopping-list/app-definition.yaml', 'utf8');
    const messages = await readFile('../../apps/shopping-list/i18n/en.json', 'utf8');
    organizationId = (await createOrganization({ id: randomTestId() })).id;
    appId = (await createApp(organizationId, appDefinition)).id!;
    await uploadAppMessages(appId, 'en', JSON.parse(messages));
  });

  test.afterAll(async ({ deleteApp, deleteOrganization }) => {
    await deleteApp(appId);
    await deleteOrganization(organizationId);
  });

  test.beforeEach(async ({ page, visitApp }) => {
    await visitApp(appId);
    await page.waitForURL('**/shopping-list');
  });

  test('should keep items without an account or a connection', async ({
    browserName,
    context,
    page,
  }) => {
    test.skip(browserName === 'webkit', 'The tests block service workers in WebKit.');

    const resourceRequests: string[] = [];
    context.on('request', (request) => {
      if (/\/api\/apps\/\d+\/resources\//.test(request.url())) {
        resourceRequests.push(request.url());
      }
    });
    await install(page);
    await context.setOffline(true);

    await addItem(page, 'Milk', '2 bottles');
    await addItem(page, 'Bread');
    await page.getByRole('button', { name: 'Mark as done' }).first().click();
    await expect(page.getByRole('button', { name: 'Put back' })).toHaveCount(1);
    await page.getByText('Bread', { exact: true }).click();
    await page.waitForURL('**/item/*');
    const itemUrl = page.url();

    // Start the app again, still offline, with a link to an item.
    await page.close();
    const restarted = await context.newPage();
    await restarted.goto(itemUrl);
    await expect(restarted.getByLabel('Name')).toHaveValue('Bread');
    await restarted.getByRole('button', { name: 'Remove' }).click();
    await restarted.waitForURL('**/shopping-list');
    await expect(restarted.getByText('Milk', { exact: true })).toBeVisible();
    await expect(restarted.getByText('2 bottles')).toBeVisible();
    await expect(restarted.getByText('Bread', { exact: true })).toBeHidden();
    await expect(restarted.getByRole('button', { name: 'Put back' })).toHaveCount(1);

    expect(resourceRequests).toStrictEqual([]);
  });

  test('should keep the edits of two tabs', async ({ context, page }) => {
    await addItem(page, 'Milk', '1');
    await page.getByText('Milk', { exact: true }).click();
    await expect(page.getByLabel('Name')).toHaveValue('Milk');
    const otherTab = await openTab(context, page.url());

    // A form that saves every edit keeps what the user types, and the other tab follows.
    await page.getByLabel('Name').press('End');
    await page.getByLabel('Name').pressSequentially(' and cream', { delay: 20 });
    await expect(page.getByLabel('Name')).toHaveValue('Milk and cream');
    await expect(otherTab.getByLabel('Name')).toHaveValue('Milk and cream');
    await otherTab.getByLabel('Amount').fill('3');
    await expect(page.getByLabel('Amount')).toHaveValue('3');

    await page.reload();
    await expect(page.getByLabel('Name')).toHaveValue('Milk and cream');
    await expect(page.getByLabel('Amount')).toHaveValue('3');
  });

  test('should store both fields when two tabs edit an item at the same time', async ({
    context,
    page,
  }) => {
    await addItem(page, 'Milk', '1');
    const list = await context.newPage();
    await list.goto(page.url());
    await page.getByText('Milk', { exact: true }).click();
    await expect(page.getByLabel('Name')).toHaveValue('Milk');
    const otherTab = await openTab(context, page.url());

    await Promise.all([
      page.getByLabel('Name').fill('Oat milk'),
      otherTab.getByLabel('Amount').fill('5 liters'),
    ]);

    await expect(list.getByText('Oat milk', { exact: true })).toBeVisible();
    await expect(list.getByText('5 liters', { exact: true })).toBeVisible();
  });
});
