import { openAsBlob } from 'node:fs';

import { expect, authenticatedTest as test } from '../../index.js';
import pkg from '../../package.json' with { type: 'json' };

let appId: number;
let organizationId: string;

test.describe('Image buttons', () => {
  test.beforeAll(async ({ createApp, createOrganization, randomTestId, request }) => {
    organizationId = (await createOrganization({ id: randomTestId() })).id;

    const app = await createApp(
      organizationId,
      `
        name: Image buttons
        defaultPage: List
        pages:
          - name: List
            blocks:
              - type: data-loader
                version: ${pkg.version}
                actions: { onLoad: { type: static, value: [{ name: Tux, image: tux }] } }
                events: { emit: { data: items } }
              - type: list
                version: ${pkg.version}
                parameters:
                  item:
                    header:
                      title: { prop: name }
                      image: { file: { prop: image }, alt: { prop: name } }
                events:
                  listen:
                    data: items
          - name: Gallery
            blocks:
              - type: data-loader
                version: ${pkg.version}
                actions: { onLoad: { type: static, value: [{ name: Tux, image: tux }] } }
                events: { emit: { data: items } }
              - type: list
                version: ${pkg.version}
                parameters:
                  item:
                    content:
                      image: { file: { prop: image }, alt: { prop: name }, openPreview: false }
                actions:
                  onClick: { type: link, to: Table }
                events:
                  listen:
                    data: items
          - name: Table
            blocks:
              - type: data-loader
                version: ${pkg.version}
                actions: { onLoad: { type: static, value: [{ name: Tux, image: tux }] } }
                events: { emit: { data: items } }
              - type: table
                version: ${pkg.version}
                parameters:
                  fields:
                    - image: { file: { prop: image }, alt: { prop: name } }
                events:
                  listen:
                    data: items
          - name: Feed
            blocks:
              - type: data-loader
                version: ${pkg.version}
                actions: { onLoad: { type: static, value: [{ name: Tux, image: tux }] } }
                events: { emit: { data: items } }
              - type: feed
                version: ${pkg.version}
                parameters:
                  title: { prop: name }
                  picture: { prop: image }
                events:
                  listen:
                    data: items
          - name: Detail
            blocks:
              - type: detail-viewer
                version: ${pkg.version}
                parameters:
                  fields:
                    - type: file
                      label: Tux
                      value: tux
          - name: Form
            blocks:
              - type: form
                version: ${pkg.version}
                parameters:
                  fields:
                    - type: file
                      name: image
                      label: Tux
                      defaultValue: tux
                actions:
                  onSubmit:
                    type: noop
          - name: File
            blocks:
              - type: form
                version: ${pkg.version}
                parameters:
                  fields:
                    - type: file
                      name: notes
                      label: Notes
                      defaultValue: notes
                actions:
                  onSubmit:
                    type: noop
      `,
    );
    appId = app.id!;

    const asset = new FormData();
    asset.append('file', await openAsBlob('mock-data/tux.png', { type: 'image/png' }));
    asset.append('name', 'tux');
    await expect(await request.post(`/api/apps/${appId}/assets`, { multipart: asset })).toBeOK();

    const notes = new FormData();
    notes.append('file', new Blob(['%PDF-1.4'], { type: 'application/pdf' }));
    notes.append('name', 'notes');
    await expect(await request.post(`/api/apps/${appId}/assets`, { multipart: notes })).toBeOK();
  });

  test.afterAll(async ({ deleteApp, deleteOrganization }) => {
    await deleteApp(appId);
    await deleteOrganization(organizationId);
  });

  test('should enlarge a list image from a button named after it', async ({
    getLiveAppURL,
    page,
  }) => {
    await page.goto(`${await getLiveAppURL(appId)}/en/list`);

    await page.getByRole('button', { name: 'Tux', exact: true }).click();

    await expect(page.getByRole('dialog').getByRole('img', { name: 'Tux' })).toBeVisible();
  });

  test('should open a list item that only shows an image without a preview from the keyboard', async ({
    getLiveAppURL,
    page,
  }) => {
    await page.goto(`${await getLiveAppURL(appId)}/en/gallery`);

    await page.getByRole('link', { name: 'Tux', exact: true }).press('Enter');

    await expect(page).toHaveURL(/\/en\/table$/);
  });

  test('should enlarge a table image from a button named after it', async ({
    getLiveAppURL,
    page,
  }) => {
    await page.goto(`${await getLiveAppURL(appId)}/en/table`);

    await page.getByRole('button', { name: 'Enlarge image: Tux', exact: true }).click();

    await expect(page.getByRole('dialog').getByRole('img', { name: 'Tux' })).toBeVisible();
  });

  test('should enlarge a feed picture from a button named after it', async ({
    getLiveAppURL,
    page,
  }) => {
    await page.goto(`${await getLiveAppURL(appId)}/en/feed`);

    await page.getByRole('button', { name: 'Tux', exact: true }).click();

    await expect(page.getByRole('dialog').getByRole('img', { name: 'Tux' })).toBeVisible();
  });

  test('should enlarge a detail viewer image from a button named after it', async ({
    getLiveAppURL,
    page,
  }) => {
    await page.goto(`${await getLiveAppURL(appId)}/en/detail`);

    await page.getByRole('button', { name: 'Tux', exact: true }).click();

    await expect(page.getByRole('dialog').getByRole('img', { name: 'Tux' })).toBeVisible();
  });

  test('should enlarge a form file from a button named after it', async ({
    getLiveAppURL,
    page,
  }) => {
    await page.goto(`${await getLiveAppURL(appId)}/en/form`);

    await page.getByRole('button', { name: 'Tux', exact: true }).click();

    await expect(page.getByRole('dialog').getByRole('img', { name: 'Tux' })).toBeVisible();
  });

  test('should name the feed avatar button after its status', async ({ getLiveAppURL, page }) => {
    await page.goto(`${await getLiveAppURL(appId)}/en/feed`);

    await expect(page.getByRole('button', { name: 'Avatar', exact: true })).toBeVisible();
  });

  test('should name the type of a selected file for screen readers', async ({
    getLiveAppURL,
    page,
  }) => {
    await page.goto(`${await getLiveAppURL(appId)}/en/file`);

    await expect(page.getByText('PDF file', { exact: true })).toBeVisible();
  });

  test('should show no pointer over the icon of a selected file', async ({
    getLiveAppURL,
    page,
  }) => {
    await page.goto(`${await getLiveAppURL(appId)}/en/file`);

    // The remove button sits on the file type icon, in the box of the selected file.
    const file = page.getByRole('button', { name: 'Remove file' }).locator('..');

    await expect(file).toHaveCSS('cursor', 'auto');
  });
});
