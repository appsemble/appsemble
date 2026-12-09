import { test as base, type Page } from '@playwright/test';

export interface StudioFixtures {
  /**
   * Log into Appsemble studio as a user
   *
   * @param email Email address of the account to log in with
   * @param password Password of the account
   * @param saveInStorageState Whether or not to save the authenticated state as reusable storage
   *   state (see: https://playwright.dev/docs/auth#basic-shared-account-in-all-tests)
   * @returns The user's access token
   */
  loginUser: (email: string, password: string, saveInStorageState?: boolean) => Promise<string>;

  /**
   * Log into Appsemble studio as a user using the given page
   *
   * @param email Email address of the account to log in with
   * @param password Password of the account
   * @param page Page to login with
   * @param saveInStorageState Whether or not to save the authenticated state as reusable storage
   *   state (see: https://playwright.dev/docs/auth#basic-shared-account-in-all-tests)
   * @returns The user's access token
   */
  loginUserOnPage: (
    email: string,
    password: string,
    page: Page,
    saveInStorageState?: boolean,
  ) => Promise<string>;

  /**
   * Log the worker out of their current user account
   */
  logoutUser: () => Promise<void>;

  /**
   * Clicks on one of the items in the app side menu in the studio
   *
   * @param itemName Name of the menu item to click
   */
  clickAppSideMenuItem: (itemName: string) => Promise<void>;

  /**
   * Clicks on one of the items in the app side menu in the studio
   *
   * @param itemName Name of the menu item to click
   * @param page Page to use
   */
  clickAppSideMenuItemOnPage: (itemName: string, page: Page) => Promise<void>;
}

/**
 * Clicks on one of the items in the app side menu in the studio using the given page
 *
 * @param page Page on which to click
 * @param itemName Name of the menu item to click
 */
export async function clickAppSideMenuItem(page: Page, itemName: string): Promise<void> {
  await page.getByTestId('studio-app-side-menu').getByRole('link', { name: itemName }).click();
}

export const test = base.extend<StudioFixtures>({
  async loginUser({ loginUserOnPage, page }, use) {
    await use(async (email, password, saveInStorageState = false) => {
      const accessToken = await loginUserOnPage(email, password, page, saveInStorageState);
      return accessToken;
    });
  },

  async loginUserOnPage({}, use) {
    await use(async (email, password, page, saveInStorageState = false) => {
      await page.goto('/en/login?personal=1');

      await page.getByRole('textbox', { name: 'Email', exact: true }).fill(email);
      await page.getByLabel('Password', { exact: true }).fill(password);
      const [response] = await Promise.all([
        page.waitForResponse('**/api/auth/email/login'),
        page.getByRole('button', { name: 'Login', exact: true }).click(),
      ]);

      if (!response.ok()) {
        throw new Error(
          `Login as ${email} failed with ${response.status()}: ${await response.text()}`,
        );
      }
      // The studio leaves the login page once it has stored the session.
      await page.waitForURL((url) => !url.pathname.endsWith('/login'));

      if (saveInStorageState) {
        await page.context().storageState({ path: '.auth/user.json' });
      }

      return (await response.json()).access_token as string;
    });
  },

  async logoutUser({ page }, use) {
    await use(async () => {
      await page.getByRole('button').nth(1).click();
      await page.getByRole('button', { name: 'Logout' }).click();
    });
  },

  async clickAppSideMenuItem({ clickAppSideMenuItemOnPage, page }, use) {
    await use(async (itemName) => {
      await clickAppSideMenuItemOnPage(itemName, page);
    });
  },

  async clickAppSideMenuItemOnPage({}, use) {
    await use(async (itemName, page) => {
      await page.getByTestId('studio-app-side-menu').getByRole('link', { name: itemName }).click();
    });
  },
});
