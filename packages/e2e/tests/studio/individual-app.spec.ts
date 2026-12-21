import { createHash, randomBytes } from 'node:crypto';
import { openAsBlob } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, authenticatedTest as test } from '../../index.js';
import pkg from '../../package.json' with { type: 'json' };

let appId: number;
let appPath: string;

function sha256(data: Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

test.describe('Individual app', () => {
  test.beforeAll(async ({ createApp, createOrganization, randomTestId }) => {
    const organizationId = (await createOrganization({ id: randomTestId() })).id;

    const app = await createApp(
      organizationId,
      `
        name: test app
        description: test app description
        defaultPage: Page 1
        pages:
          - name: Page 1
            blocks:
              - type: data-loader
                version: ${pkg.version}
        resources:
          document:
            schema:
              type: object
              additionalProperties: false
              properties:
                file:
                  type: string
                  format: binary
      `,
    );
    appId = app.id!;
    appPath = app.path;
  });

  test.afterAll(async ({ deleteApp }) => {
    await deleteApp(appId);
  });

  test.beforeEach(async ({ page }) => {
    await page.goto(`/en/apps/${appId}`);
  });

  test('should prompt when user has unsaved changes', async ({ clickAppSideMenuItem, page }) => {
    await clickAppSideMenuItem('Editor');
    page.on('dialog', (alert) => {
      expect(alert.type()).toBe('confirm');
      expect(alert.message()).toBe('You have unsaved changes. Do you wish to continue?');
      alert.dismiss();
    });

    await expect(page.getByRole('button', { name: 'Publish' })).toBeDisabled();
    const codeEditor = page.getByRole('code');
    await codeEditor.getByText('name: test app').click();
    await codeEditor.getByText('name: test app').press('End');
    await codeEditor.getByText('name: test app').press('Backspace');
    await codeEditor.getByText('name: test ap').press('p');
    await expect(page.getByRole('button', { name: 'Publish' })).toBeEnabled();

    await page.getByRole('link', { name: 'Details' }).click();

    await expect(page.getByText('Clone App')).toBeHidden();
  });

  test('should leave the editor after confirming the unsaved changes once', async ({
    clickAppSideMenuItem,
    page,
  }) => {
    await clickAppSideMenuItem('Editor');
    const prompts: string[] = [];
    page.on('dialog', (alert) => {
      prompts.push(alert.message());
      alert.accept();
    });

    const codeEditor = page.getByRole('code');
    await codeEditor.getByText('name: test app').click();
    await codeEditor.getByText('name: test app').press('End');
    await codeEditor.getByText('name: test app').press('Backspace');
    await codeEditor.getByText('name: test ap').press('p');
    await expect(page.getByRole('button', { name: 'Publish' })).toBeEnabled();

    await page.getByRole('link', { name: 'Details' }).click();

    await expect(page.getByText('Clone App')).toBeVisible();
    expect(prompts).toStrictEqual(['You have unsaved changes. Do you wish to continue?']);
  });

  test('should not prompt when user has saved their changes', async ({
    clickAppSideMenuItem,
    page,
  }) => {
    await clickAppSideMenuItem('Editor');
    page.on('dialog', (alert) => {
      expect(alert).toBeNull();
    });

    await expect(page.getByRole('button', { name: 'Publish' })).toBeDisabled();
    const codeEditor = page.getByRole('code');
    await codeEditor.getByText('name: test app').click();
    await codeEditor.getByText('name: test app').press('End');
    await codeEditor.getByText('name: test app').press('Backspace');
    await codeEditor.getByText('name: test ap').press('p');

    const responsePromise = page.waitForResponse(
      (response) =>
        response.url().includes('/api/apps/') &&
        response.request().method() === 'PATCH' &&
        response.status() === 200,
    );
    await page.getByRole('button', { name: 'Publish' }).click();
    await responsePromise;
    await expect(page.getByRole('button', { name: 'Publish' })).toBeDisabled();

    await page.getByRole('link', { name: 'Details' }).click();

    await expect(page.getByText('Clone App')).toBeVisible();
  });

  test('should show the app page for an unknown app page', async ({ page }) => {
    await page.goto(`/en/apps/${appId}/${appPath}/unknown`);

    await expect(page).toHaveURL(`/en/apps/${appId}/${appPath}`);
  });

  test('should switch between the tabs of the GUI editor', async ({ page }) => {
    await page.goto(`/en/apps/${appId}/${appPath}/edit/gui`);
    await expect(page).toHaveURL(`/en/apps/${appId}/${appPath}/edit/gui/pages`);

    await page.getByRole('link', { name: 'Theme', exact: true }).click();

    await expect(page).toHaveURL(`/en/apps/${appId}/${appPath}/edit/gui/theme`);
  });

  test('should display resource fields in the relationship diagram', async ({ page }) => {
    await page.goto(`/en/apps/${appId}/${appPath}/edit/gui/resources`);
    await page.getByRole('button', { name: 'Show relationship diagram' }).click();

    await expect(page.getByRole('heading', { name: 'document' })).toBeVisible();
    await expect(page.getByRole('row', { name: 'file string' })).toBeVisible();
  });

  test('should show which rating star has keyboard focus', async ({ page }) => {
    await page.getByRole('button', { name: 'Rate this app' }).click();
    await page.getByRole('textbox', { name: 'Review' }).click();
    await page.keyboard.press('Shift+Tab');

    // Browsers differ in which star of an unrated form takes the focus.
    const star = page.locator('label', {
      has: page.getByRole('radio').and(page.locator(':focus')),
    });
    await expect(star).toHaveCSS('outline-style', 'solid');
  });

  test('should rate an app with the arrow keys', async ({ page }) => {
    await page.getByRole('button', { name: 'Rate this app' }).click();
    await page.getByRole('button', { name: 'Close' }).focus();
    await page.keyboard.press('Tab');
    await page.keyboard.press('ArrowRight');

    const rating = page.getByRole('radiogroup', { name: 'Rating' });
    await expect(rating.getByRole('radio', { checked: true })).toHaveAccessibleName('Rate 2 stars');
    await expect(rating.getByRole('radio', { checked: true })).toBeFocused();
  });

  test('should open a screenshot from a button named after it', async ({ page, request }) => {
    const form = new FormData();
    form.append('screenshots', await openAsBlob('mock-data/retail.png', { type: 'image/png' }));
    await expect(
      await request.post(`/api/apps/${appId}/screenshots`, { multipart: form }),
    ).toBeOK();
    await page.reload();

    await page.getByRole('button', { name: 'Screenshot of test app' }).click();

    await expect(
      page.getByRole('dialog').getByRole('img', { name: 'Screenshot of test app' }),
    ).toBeVisible();
  });

  test('should upload an asset larger than the proxy lets through', async ({
    clickAppSideMenuItem,
    page,
    request,
  }) => {
    // The end-to-end server sits behind a proxy that refuses request bodies above 20 MB.
    const content = randomBytes(39 * 1024 * 1024);

    await clickAppSideMenuItem('Assets');
    await page.getByRole('button', { name: 'Upload new asset' }).click();
    await page.locator('input[type="file"]').setInputFiles({
      name: 'large.bin',
      mimeType: 'application/octet-stream',
      buffer: content,
    });
    await page.getByRole('button', { name: 'Upload', exact: true }).click();
    const success = page.getByText(/^Successfully uploaded asset /);
    await expect(success).toBeVisible({ timeout: 60_000 });

    const id = (await success.textContent())!.split(' ').at(-1);
    const asset = await request.get(`/api/apps/${appId}/assets/${id}`);
    expect(
      createHash('sha256')
        .update(await asset.body())
        .digest('hex'),
    ).toBe(createHash('sha256').update(content).digest('hex'));
  });

  test('should create and edit a resource with files larger than the proxy lets through', async ({
    clickAppSideMenuItem,
    page,
    request,
  }) => {
    // Three uploads and downloads of 39 MiB outlast the default test timeout on a 2 vCPU runner.
    test.slow();

    // The end-to-end server sits behind a proxy that refuses request bodies above 20 MB.
    const created = randomBytes(39 * 1024 * 1024);
    const editedInRow = randomBytes(39 * 1024 * 1024);
    const edited = randomBytes(39 * 1024 * 1024);
    // Playwright copies a file given as a buffer into the page through its protocol, which takes
    // longer than the uploads on a busy runner. Given a path, the browser reads the file from disk.
    const directory = await mkdtemp(join(tmpdir(), 'appsemble-e2e-'));
    try {
      await writeFile(join(directory, 'created.bin'), created);
      await writeFile(join(directory, 'edited-in-row.bin'), editedInRow);
      await writeFile(join(directory, 'edited.bin'), edited);
      const getFileHash = async (id: string): Promise<string> => {
        const resource = await request.get(`/api/apps/${appId}/resources/document/${id}`);
        const { file } = (await resource.json()) as { file: string };
        return sha256(await (await request.get(`/api/apps/${appId}/assets/${file}`)).body());
      };

      await clickAppSideMenuItem('Resources');
      await clickAppSideMenuItem('document');
      await page.getByRole('button', { name: 'Create' }).click();
      const dialog = page.getByRole('dialog', { name: 'Creating new document' });
      await dialog.locator('input[type="file"]').setInputFiles(join(directory, 'created.bin'));
      await dialog.getByRole('button', { name: 'Create', exact: true }).click();
      const success = page.getByText(/^Successfully created resource \d+\.$/);
      await expect(success).toBeVisible({ timeout: 60_000 });
      const id = (await success.textContent())!.match(/\d+/)![0];
      expect(await getFileHash(id)).toBe(sha256(created));

      const row = page.getByRole('row').filter({ has: page.locator('[aria-haspopup]') });
      await row.locator('[aria-haspopup]').click();
      await row.getByRole('button', { name: 'Edit' }).click();
      const editDialog = page.getByRole('dialog', { name: `Editing document ${id}` });
      await editDialog
        .locator('input[type="file"]')
        .setInputFiles(join(directory, 'edited-in-row.bin'));
      await editDialog.getByRole('button', { name: 'Update' }).click();
      await expect(page.getByText(`Successfully updated resource ${id}.`)).toBeVisible({
        timeout: 60_000,
      });
      expect(await getFileHash(id)).toBe(sha256(editedInRow));

      await page.goto(`${new URL(page.url()).pathname}/${id}#properties`);
      await page.locator('input[type="file"]').setInputFiles(join(directory, 'edited.bin'));
      await page.getByRole('button', { name: 'Save' }).first().click();
      await expect(page.getByText(`Successfully updated resource ${id}.`)).toBeVisible({
        timeout: 60_000,
      });
      expect(await getFileHash(id)).toBe(sha256(edited));
    } finally {
      await rm(directory, { recursive: true });
    }
  });
});
