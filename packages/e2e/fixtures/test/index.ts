import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import { expect, mergeTests, request } from '@playwright/test';

import { test as accessibilityFixtures } from './accessibility/index.js';
import { test as appFixtures } from './app/index.js';
import { test as appCollectionFixtures } from './app-collection/index.js';
import { test as demoAppFixtures } from './demo-app/index.js';
import { test as groupFixtures } from './group/index.js';
import { test as liveAppFixtures } from './live-app/index.js';
import { test as mailFixtures } from './mail/index.js';
import { test as organizationFixtures } from './organization/index.js';
import { test as resourceFixtures } from './resource/index.js';
import { test as studioFixtures } from './studio/index.js';
import { test as testUtilsFixtures } from './test-utils/index.js';
import { test as trainingFixtures } from './training/index.js';

/**
 * Base test object with all utility fixtures
 */
export const baseTest = mergeTests(
  accessibilityFixtures,
  appFixtures,
  appCollectionFixtures,
  demoAppFixtures,
  groupFixtures,
  liveAppFixtures,
  mailFixtures,
  organizationFixtures,
  resourceFixtures,
  studioFixtures,
  testUtilsFixtures,
  trainingFixtures,
);

/**
 * Test object with the worker's storage state saved
 *
 * Used for tests that require a logged in user
 */
export const authenticatedTest = baseTest.extend<
  object,
  { workerStorageState: string; }
>({
  // Use the same storage state for all tests in this worker.
  storageState: ({ workerStorageState }, use) => use(workerStorageState),

  workerStorageState: [
    async ({ browser }, use, testInfo) => {
      const id = `worker-${testInfo.parallelIndex}`;
      const email = `${id}@appsemble.com`;
      const password = id;
      const fileName = resolve(testInfo.project.outputDir, `.auth/${id}.json`);

      if (existsSync(fileName)) {
        await use(fileName);
        return;
      }

      const page = await browser.newPage({ ignoreHTTPSErrors: true, storageState: undefined });
      await page.goto(`${testInfo.project.use.baseURL}/en/login?personal=1`);

      await page.getByRole('textbox', { name: 'Email', exact: true }).fill(email);
      await page.getByLabel('Password', { exact: true }).fill(password);
      await page.getByRole('button', { name: 'Login', exact: true }).click();

      // Wait until auth state is saved in browser storage
      await expect(page.getByText('My apps')).toBeVisible();

      await page.context().storageState({ path: fileName });
      await page.close();
      await use(fileName);
    },
    { scope: 'worker' },
  ],

  async request({ baseURL, storageState }, use) {
    const accessToken = JSON.parse(
      await readFile(String(storageState), 'utf8'),
    ).origins[0].localStorage.find(({ name }: { name: string }) => name === 'access_token')!.value;
    const newRequest = await request.newContext({
      baseURL,
      extraHTTPHeaders: {
        Authorization: `Bearer ${accessToken}`,
      },
      ignoreHTTPSErrors: true,
    });
    await use(newRequest);
    await newRequest.dispose();
  },
});
