import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import { type AppsembleMessages, type Resource } from '@appsemble/types';

import { expect, authenticatedTest as test } from '../../index.js';

let appId: number;
let organizationId: string;

test.describe('Person', () => {
  test.use({
    trackBrowserResources: true,
    autoCleanupResources: true,
  });

  test.beforeAll(async ({ createApp, createOrganization, randomTestId, uploadAppMessages }) => {
    const appDefinition = await readFile('../../apps/person/app-definition.yaml', 'utf8');
    const englishTranslations = JSON.parse(
      await readFile('../../apps/person/i18n/en.json', 'utf8'),
    ) as AppsembleMessages;
    organizationId = (await createOrganization({ id: randomTestId() })).id;

    appId = (await createApp(organizationId, appDefinition)).id!;

    await uploadAppMessages(appId, 'en', englishTranslations);
  });

  test.afterAll(async ({ deleteApp, deleteOrganization }) => {
    await deleteApp(appId);
    await deleteOrganization(organizationId);
  });

  test.beforeEach(async ({ page, visitApp }) => {
    await visitApp(appId);
    await page.waitForURL('**/person-registration-form');
  });

  test('should show person in person list', async ({ page, createTestResource, randomTestId }) => {
    const firstName = randomTestId();
    const lastName = randomTestId();

    await createTestResource(appId, 'person', {
      firstName,
      lastName,
      email: 'test@appsemble.com',
    });

    await page.getByRole('link', { name: 'Person List' }).click();

    await expect(page.getByRole('row', { name: `${firstName} ${lastName}` })).toBeVisible();
  });

  test('should submit a new person and view it', async ({ page }) => {
    const date = Date.now();

    const firstName = `First name ${date}`;
    const lastName = `Last name ${date}`;
    const email = `Email${date}@example.com`;
    const description = `Description ${date}`;

    const submitButton = page.locator('button[type="submit"]');
    await expect(submitButton).toBeEnabled({ timeout: 15_000 });

    // The form block resets field values while it finishes initializing (the
    // file field briefly holds the form in a loading state), dropping values
    // typed too early. Re-fill until every field keeps its value.
    await expect(async () => {
      await page.getByPlaceholder('Last name').fill(lastName);
      await page.getByPlaceholder('Email').fill(email);
      await page.getByPlaceholder('Description').fill(description);
      await page.getByPlaceholder('First name').fill(firstName);

      await expect(page.getByPlaceholder('First name')).toHaveValue(firstName, {
        timeout: 1000,
      });
      await expect(page.getByPlaceholder('Last name')).toHaveValue(lastName, {
        timeout: 1000,
      });
      await expect(page.getByPlaceholder('Email')).toHaveValue(email, {
        timeout: 1000,
      });
      await expect(page.getByPlaceholder('Description')).toHaveValue(description, {
        timeout: 1000,
      });
    }).toPass({ timeout: 10_000 });

    await submitButton.click();

    await page.click(`td:has-text("${firstName}")`);

    await expect(page.getByText(firstName)).toBeVisible();
    await expect(page.getByText(lastName)).toBeVisible();
    await expect(page.getByText(email)).toBeVisible();
    await expect(page.getByText(description)).toBeVisible();
  });

  test('should submit a person with a picture larger than the proxy lets through', async ({
    page,
    request,
  }) => {
    // The end-to-end server sits behind a proxy that refuses request bodies above 20 MB.
    const picture = randomBytes(39 * 1024 * 1024);
    const firstName = `Large picture ${Date.now()}`;

    const submitButton = page.locator('button[type="submit"]');
    await expect(submitButton).toBeEnabled({ timeout: 15_000 });
    await expect(async () => {
      await page.getByPlaceholder('Last name').fill('Uploader');
      await page.getByPlaceholder('Email').fill('uploader@example.com');
      await page.getByPlaceholder('First name').fill(firstName);
      await expect(page.getByPlaceholder('First name')).toHaveValue(firstName, { timeout: 1000 });
      await expect(page.getByPlaceholder('Last name')).toHaveValue('Uploader', { timeout: 1000 });
    }).toPass({ timeout: 10_000 });
    await page.locator('input[type="file"]').setInputFiles({
      name: 'picture.bin',
      mimeType: 'application/octet-stream',
      buffer: picture,
    });
    await submitButton.click();
    await expect(page.getByText(firstName)).toBeVisible({ timeout: 60_000 });

    const resources = (await (
      await request.get(`/api/apps/${appId}/resources/person`, {
        params: { $filter: `firstName eq '${firstName}'` },
      })
    ).json()) as Resource[];
    const asset = await request.get(`/api/apps/${appId}/assets/${resources[0].picture}`);
    expect(
      createHash('sha256')
        .update(await asset.body())
        .digest('hex'),
    ).toBe(createHash('sha256').update(picture).digest('hex'));
  });
});
