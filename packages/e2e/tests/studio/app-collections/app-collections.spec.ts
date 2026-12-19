import { type AppCollection } from '@appsemble/types';

import { expect, authenticatedTest as test } from '../../../index.js';
import pkg from '../../../package.json' with { type: 'json' };

let organizationId: string;
let appCollectionName: string;
let appCollectionId: number | undefined;

test.describe('App Collections', () => {
  test.beforeAll(async ({ createOrganization, randomTestId }) => {
    organizationId = (await createOrganization({ id: randomTestId() })).id;
  });

  test.beforeEach(({ randomTestId }) => {
    appCollectionName = randomTestId(1);
  });

  test.afterEach(async ({ deleteAppCollection }) => {
    if (appCollectionId !== undefined) {
      await deleteAppCollection(appCollectionId);
      appCollectionId = undefined;
    }
  });

  test.afterAll(async ({ deleteOrganization }) => {
    await deleteOrganization(organizationId);
  });

  test('should create an app collection', async ({ page }) => {
    await page.route('/test-assets/side.png', (route) => {
      route.fulfill({ path: 'mock-data/tux.png' });
    });

    page.on('response', async (response) => {
      if (
        response.request().method() === 'POST' &&
        /\/api\/organizations\/\d+\/app-collections$/.test(response.url())
      ) {
        appCollectionId = ((await response.json()) as AppCollection).id;
      }
    });

    await page.goto(`/en/organizations/${organizationId}/collections`);

    await page.getByRole('button', { name: 'Create new app collection' }).click();

    await test.step('Fill in app collection details', async () => {
      await page.getByLabel('Name', { exact: true }).fill(appCollectionName);
      await page.getByLabel('Header image').setInputFiles('mock-data/retail.png');
      await page.getByLabel('Expert name').fill('John Doe');
      await page
        .getByLabel('Expert description')
        .fill('Lorem ipsum\n\n**text in bold**\n\n![side image](/test-assets/side.png)');
      await page.getByLabel('Expert photo').setInputFiles('mock-data/tux.png');
      // Avatar editor
      await page.getByRole('button', { name: 'Save' }).click();
    });

    await page.getByRole('button', { name: 'Create app collection' }).click();

    await page.getByRole('link', { name: `${appCollectionName} John Doe` }).click();

    await expect(page.getByLabel('Breadcrumbs').locator('li:nth-child(2)')).toHaveText(
      appCollectionName,
    );
    await expect(
      page.locator('header.has-background-primary.is-flex.is-flex-wrap-wrap'),
    ).toHaveScreenshot('collection-header.png', {
      maxDiffPixelRatio: 0.02,
      mask: [page.getByText(appCollectionName)],
    });
    await expect(page.getByRole('heading', { name: appCollectionName })).toBeVisible();

    await page.getByRole('link', { name: 'Expert' }).click();

    await page.getByRole('img', { name: 'side image' }).waitFor({ state: 'visible' });

    await expect(page.locator('section:has(div)')).toHaveScreenshot('expert-page.png', {
      maxDiffPixelRatio: 0.02,
    });
  });

  test('should hide a private app collection if user is not in organization', async ({
    browser,
    createAppCollection,
    page,
  }) => {
    appCollectionId = (
      await createAppCollection(
        organizationId,
        appCollectionName,
        'private',
        'John Doe',
        'mock-data/retail.png',
        'mock-data/tux.png',
        'Lorem ipsum',
      )
    ).id;

    await page.goto(`/en/organizations/${organizationId}/collections`);
    await expect(page.getByRole('link', { name: appCollectionName })).toBeVisible();

    const loggedOutPage = await browser.newPage({ storageState: undefined });
    await loggedOutPage.goto(`/en/organizations/${organizationId}/collections`);
    await expect(loggedOutPage.getByRole('link', { name: appCollectionName })).toBeHidden();
  });

  test('should edit an app collection', async ({ createAppCollection, page }) => {
    appCollectionId = (
      await createAppCollection(
        organizationId,
        appCollectionName,
        'public',
        'John Doe',
        'mock-data/retail.png',
        'mock-data/tux.png',
        'Lorem ipsum',
      )
    ).id;

    await page.goto(`/en/organizations/${organizationId}/collections`);
    await page.getByRole('link', { name: appCollectionName }).click();
    await page.getByRole('link', { name: 'Settings' }).click();

    const oldName = appCollectionName;
    appCollectionName = appCollectionName.split('').reverse().join('');
    await page.getByLabel('Name', { exact: true }).fill(appCollectionName);
    await page.getByLabel('Expert name').fill('Jane Doe');
    await page.getByLabel('Expert description').fill('Hello world');
    await page.getByRole('button', { name: 'Save' }).click();

    const success = page.getByText('Successfully updated settings');
    await expect(success).toBeVisible();
    await page.getByRole('button', { name: 'Delete app collection' }).press('Enter');
    const dialog = page.getByRole('dialog', {
      name: 'Deleting app collection',
    });
    await expect(dialog.getByText('Successfully updated settings')).toBeVisible();
    await expect(success).toHaveCount(1);
    // The message must fade out in the dialog after its copy on the page unmounts.
    await expect
      .poll(
        () =>
          dialog.evaluate((element) =>
            element
              .getAnimations({ subtree: true })
              .some(
                (animation) =>
                  animation instanceof CSSTransition &&
                  animation.transitionProperty === 'opacity' &&
                  animation.effect instanceof KeyframeEffect &&
                  animation.effect.getKeyframes().at(-1)?.opacity === '0' &&
                  animation.effect.target?.textContent?.trim() === 'Successfully updated settings',
              ),
          ),
        { intervals: [25], timeout: 7000 },
      )
      .toBe(true);
    await expect(success).toBeHidden();
    await dialog.getByRole('button', { name: 'Cancel' }).click();

    await page.getByRole('link', { name: 'Apps', exact: true }).click();

    await expect(page.getByRole('heading', { name: oldName })).toBeHidden();

    await page.getByRole('link', { name: 'Expert Jane Doe' }).click();
    await expect(page.locator('h1').filter({ hasText: 'Jane Doe' })).toBeVisible();
  });

  test('should save a zoomed expert photo moved with the arrow keys', async ({
    createAppCollection,
    page,
    request,
  }) => {
    appCollectionId = (
      await createAppCollection(
        organizationId,
        appCollectionName,
        'public',
        'John Doe',
        'mock-data/retail.png',
        'mock-data/tux.png',
        'Lorem ipsum',
      )
    ).id;

    const dialog = page.getByRole('dialog', { name: 'Edit photo' });
    const canvas = dialog.getByRole('application', { name: /Image editor/ });

    async function openZoomedPhoto(): Promise<void> {
      await page.goto(`/en/collections/${appCollectionId}/settings`);
      await page.getByLabel('Expert photo').setInputFiles('mock-data/retail.png');
      await expect(dialog).toHaveCSS('opacity', '1');
      await expect
        .poll(() =>
          canvas.evaluate((element: HTMLCanvasElement) => {
            const pixel = element
              .getContext('2d')!
              .getImageData(element.width / 2, element.height / 2, 1, 1).data;
            return pixel[3];
          }),
        )
        .toBe(255);
      await dialog.getByRole('slider', { name: 'Scale' }).press('End');
      await expect(dialog.getByText('3x')).toBeVisible();
    }

    async function saveCrop(): Promise<Buffer> {
      await dialog.getByRole('button', { name: 'Save' }).click();
      await expect(dialog).toBeHidden();
      await page.getByRole('button', { name: 'Save' }).click();
      await expect(page.getByText('Successfully updated settings')).toBeVisible();
      const response = await request.get(
        `/api/app-collections/${appCollectionId}/expert/profile-image`,
      );
      await expect(response).toBeOK();
      return response.body();
    }

    await openZoomedPhoto();
    const centered = await saveCrop();
    await openZoomedPhoto();
    await canvas.focus();
    await expect(canvas).toBeFocused();
    await canvas.press('Shift+ArrowRight');
    const moved = await saveCrop();
    expect(moved.equals(centered)).toBe(false);
  });

  test('should delete an app collection', async ({ createAppCollection, page }) => {
    appCollectionId = (
      await createAppCollection(
        organizationId,
        appCollectionName,
        'public',
        'John Doe',
        'mock-data/retail.png',
        'mock-data/tux.png',
        'Lorem ipsum',
      )
    ).id;
    await page.goto(`/en/organizations/${organizationId}/collections`);
    await page.getByRole('link', { name: appCollectionName }).click();
    await page.getByRole('link', { name: 'Settings' }).click();

    await page.getByRole('button', { name: 'Delete app collection' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete app collection' }).click();

    await expect(page.getByText('Successfully deleted app')).toBeVisible();
    await expect(page.getByRole('link', { name: appCollectionName })).toBeHidden();

    // Make sure the afterEach hook doesn't try to delete the already deleted collection
    appCollectionId = undefined;
  });

  test('should delete an app collection from the collections page', async ({
    createAppCollection,
    page,
  }) => {
    appCollectionId = (
      await createAppCollection(
        organizationId,
        appCollectionName,
        'public',
        'John Doe',
        'mock-data/retail.png',
        'mock-data/tux.png',
        'Lorem ipsum',
      )
    ).id;
    await page.goto(`/en/organizations/${organizationId}/collections`);
    const card = page.getByRole('link', { name: appCollectionName });
    await card.getByRole('button', { name: 'Delete app collection' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete app collection' }).click();

    await expect(card).toBeHidden();
    appCollectionId = undefined;
    await expect(
      page.getByText(`Successfully deleted app collection ${appCollectionName}`, { exact: true }),
    ).toBeVisible();
  });

  test('should add an app to an app collection', async ({
    createApp,
    createAppCollection,
    deleteApp,
    page,
    randomTestId,
  }) => {
    appCollectionId = (
      await createAppCollection(
        organizationId,
        appCollectionName,
        'public',
        'John Doe',
        'mock-data/retail.png',
        'mock-data/tux.png',
        'Lorem ipsum',
      )
    ).id;

    const appName = `Test app ${randomTestId()}`;
    const { id } = await createApp(
      organizationId,
      `
      name: ${appName}
      defaultPage: Test Page
      pages:
        - name: Test Page
          blocks:
            - type: data-loader
              version: ${pkg.version}
      `,
    );

    await page.goto(`/en/apps/${id}`);
    await page.click('#app-options-menu');
    await page.getByRole('button', { name: 'Add to collection' }).click();
    await page.getByRole('combobox').selectOption({ label: appCollectionName });
    const addResponse = page.waitForResponse(`**/api/app-collections/${appCollectionId}/apps`);
    await page.locator('form').getByRole('button', { name: 'Add to collection' }).click();
    await addResponse;

    await page.goto(`/en/collections/${appCollectionId}`);
    await expect(page.getByRole('link', { name: appName })).toBeVisible();

    await deleteApp(id!);
  });

  test('should remove an app from an app collection', async ({
    addAppToAppCollection,
    createApp,
    createAppCollection,
    deleteApp,
    page,
    randomTestId,
  }) => {
    appCollectionId = (
      await createAppCollection(
        organizationId,
        appCollectionName,
        'public',
        'John Doe',
        'mock-data/retail.png',
        'mock-data/tux.png',
        'Lorem ipsum',
      )
    ).id;

    const appName = `Test app ${randomTestId()}`;
    const { id } = await createApp(
      organizationId,
      `
      name: ${appName}
      defaultPage: Test Page
      pages:
        - name: Test Page
          blocks:
            - type: data-loader
              version: ${pkg.version}
      `,
    );

    await addAppToAppCollection(appCollectionId!, id!);

    await page.goto(`/en/collections/${appCollectionId}`);
    await page.getByRole('button', { name: 'Edit' }).click();
    await page
      .locator('div', { has: page.getByRole('link', { name: appName }) })
      .getByTitle('Delete app from collection')
      .click();
    await page.getByRole('button', { name: 'Confirm' }).click();

    await expect(page.getByRole('link', { name: appName })).toBeHidden();

    await deleteApp(id!);
  });

  test('should pin an app to an app collection', async ({
    addAppToAppCollection,
    createApp,
    createAppCollection,
    deleteApp,
    page,
    randomTestId,
  }) => {
    appCollectionId = (
      await createAppCollection(
        organizationId,
        appCollectionName,
        'public',
        'John Doe',
        'mock-data/retail.png',
        'mock-data/tux.png',
        'Lorem ipsum',
      )
    ).id;

    const app1 = await createApp(
      organizationId,
      `
      name: Test app ${randomTestId()}
      defaultPage: Test Page
      pages:
        - name: Test Page
          blocks:
            - type: data-loader
              version: ${pkg.version}
      `,
    );
    const app2 = await createApp(
      organizationId,
      `
      name: Test app ${randomTestId()}
      defaultPage: Test Page
      pages:
        - name: Test Page
          blocks:
            - type: data-loader
              version: ${pkg.version}
      `,
    );

    await addAppToAppCollection(appCollectionId!, app1.id!);
    await addAppToAppCollection(appCollectionId!, app2.id!);

    await page.goto(`/en/collections/${appCollectionId}`);
    await page.getByRole('button', { name: 'Edit' }).click();
    await page
      .locator('div', {
        has: page.getByRole('link', { name: app1.definition.name }),
        hasNot: page.getByRole('link', { name: app2.definition.name }),
      })
      .getByTitle('Pin app to top of collection')
      .click();
    await page.getByRole('button', { name: 'Stop editing' }).click();

    await expect(page.getByRole('main')).toHaveScreenshot('collection-apps-with-pinned.png', {
      maxDiffPixelRatio: 0.02,
      mask: [
        page.getByRole('heading', { name: app1.definition.name }),
        page.getByRole('heading', { name: app2.definition.name }),
        page.getByRole('heading', { name: organizationId }),
      ],
    });

    await deleteApp(app1.id!);
    await deleteApp(app2.id!);
  });
});
