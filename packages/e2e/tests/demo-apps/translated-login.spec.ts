import { readFile } from 'node:fs/promises';

import { type AppsembleMessages } from '@appsemble/types';

import { expect, authenticatedTest as test } from '../../index.js';

let appId: number;
let organizationId: string;

test.describe('Translated login page', () => {
  test.use({ locale: 'nl-NL' });

  test.beforeAll(
    async ({ createApp, createOrganization, giveAppConsent, randomTestId, uploadAppMessages }) => {
      const appDefinition = await readFile('../../apps/notes/app-definition.yaml', 'utf8');
      const dutch = JSON.parse(
        await readFile('../../apps/notes/i18n/nl.json', 'utf8'),
      ) as AppsembleMessages;
      organizationId = (await createOrganization({ id: randomTestId() })).id;

      appId = (await createApp(organizationId, appDefinition)).id!;
      await uploadAppMessages(appId, 'nl', {
        ...dutch,
        app: { ...dutch.app, 'routes.Login': 'Inloggen' },
      });
      await giveAppConsent(appId);
    },
  );

  test.afterAll(async ({ deleteApp, deleteOrganization }) => {
    await deleteApp(appId);
    await deleteOrganization(organizationId);
  });

  test('should log in with Appsemble from a page that needs a login', async ({
    loginAppAppsembleOAuth,
    page,
    visitApp,
  }) => {
    await visitApp(appId);
    await expect(page).toHaveURL(/\/nl\/Inloggen\?/);

    await loginAppAppsembleOAuth();

    await expect(page).toHaveURL(/\/nl\/opmerkingen$/);
  });

  test('should log in with Appsemble from the login page', async ({
    getLiveAppURL,
    loginAppAppsembleOAuth,
    page,
  }) => {
    await page.goto(`${await getLiveAppURL(appId)}/nl/Inloggen`);

    await loginAppAppsembleOAuth();

    await expect(page).toHaveURL(/\/nl\/opmerkingen$/);
  });
});
