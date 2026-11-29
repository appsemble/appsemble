import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { type App } from '@appsemble/types';

import { expect, authenticatedTest as test } from '../../index.js';
import pkg from '../../package.json' with { type: 'json' };

const { DATABASE_HOST } = process.env;

const smtp = { host: 'mailpit', port: 1025, secure: false, from: 'apps@example.com' };

/**
 * Apply app settings to the database of the server under test with `configure-app-settings`.
 *
 * @param configuration The app settings of the server and the organizations.
 */
async function configureAppSettings(configuration: Record<string, unknown>): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), 'appsemble-app-settings-'));
  try {
    const config = join(directory, 'app-settings.yaml');
    await writeFile(config, JSON.stringify(configuration));
    // The TypeScript configuration of the repository root enables the decorators of the models.
    await promisify(execFile)(
      process.execPath,
      ['--import', 'tsx', 'packages/server/bin.ts', 'configure-app-settings', '--config', config],
      { cwd: fileURLToPath(new URL('../../../..', import.meta.url)) },
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

const apps: Record<'inheriting' | 'locked', App> = {} as Record<'inheriting' | 'locked', App>;

test.describe('App email settings', () => {
  // The command replaces the app settings of all organizations, so one worker applies them.
  test.describe.configure({ mode: 'serial' });

  test.skip(
    ({ browserName }) => browserName !== 'chromium' || !DATABASE_HOST,
    'Applying app settings requires the database of the server under test',
  );

  test.beforeAll(async ({ createApp, createOrganization, randomTestId }) => {
    for (const name of ['inheriting', 'locked'] as const) {
      const organization = await createOrganization({ id: randomTestId() });
      apps[name] = await createApp(
        organization.id,
        `
            name: Email App
            defaultPage: Test Page
            pages:
              - name: Test Page
                blocks:
                  - type: html
                    version: ${pkg.version}
                    parameters:
                      content: <h1>Test</h1>
          `,
      );
    }
    await configureAppSettings({
      organizations: {
        [apps.inheriting.OrganizationId!]: { email: { value: smtp } },
        [apps.locked.OrganizationId!]: { email: { value: smtp, locked: true } },
      },
    });
  });

  test.afterAll(async ({ deleteApp, deleteOrganization }) => {
    for (const app of Object.values(apps)) {
      await deleteApp(app.id!);
      await deleteOrganization(app.OrganizationId!);
    }
    if (Object.keys(apps).length) {
      await configureAppSettings({});
    }
  });

  test('should send through the SMTP server of the organization until the app has its own', async ({
    page,
  }) => {
    const app = apps.inheriting;
    await page.goto(`/en/apps/${app.id}/${app.path}/secrets`);

    await expect(
      page.getByText('This app sends email through the SMTP server of its organization.'),
    ).toBeVisible();
    await expect(page.getByRole('row', { name: 'Email host mailpit', exact: true })).toBeVisible();

    await page.getByLabel(/Email host/).fill('smtp.example.com');
    await page.getByLabel(/Email username/).fill('app@example.com');
    await page.getByLabel(/Email password/).fill('password');
    await page
      .locator('form', { has: page.getByLabel(/Email name/) })
      .getByRole('button', { name: 'Submit' })
      .click();
    await expect(page.getByText('This app sends email through its own SMTP server.')).toBeVisible();

    await page.getByRole('button', { name: 'Remove the SMTP server of this app' }).click();
    await expect(
      page.getByText('This app sends email through the SMTP server of its organization.'),
    ).toBeVisible();
  });

  test('should keep the SMTP server of a locked organization and let the app name its emails', async ({
    page,
    request,
  }) => {
    const app = apps.locked;
    await page.goto(`/en/apps/${app.id}/${app.path}/secrets`);

    await expect(
      page.getByText(
        'The system administrator requires this app to send email through the SMTP server of its organization.',
      ),
    ).toBeVisible();
    for (const label of [
      /Email host/,
      /Email port/,
      /Secure/,
      /Email username/,
      /Email password/,
    ]) {
      await expect(page.getByLabel(label)).toBeDisabled();
    }

    await page.getByLabel(/Email name/).fill('Parking permits');
    await page
      .locator('form', { has: page.getByLabel(/Email name/) })
      .getByRole('button', { name: 'Submit' })
      .click();
    await expect(page.getByText('Successfully updated email settings')).toBeVisible();

    const settings = await (await request.get(`/api/apps/${app.id}/email`)).json();
    expect(settings).toMatchObject({
      emailName: 'Parking permits',
      setting: { source: 'organization', locked: true, value: smtp },
    });
  });
});
