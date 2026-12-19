import { expect, authenticatedTest as test } from '../../index.js';

test('should allow to switch languages', async ({ page }) => {
  await page.goto('/en/apps');
  await page.locator('button', { hasText: /EN/ }).click();
  await page.locator('button:has-text("Dutch (Nederlands)")').click();

  await expect(page).toHaveURL(/\/nl\/apps$/);
  // Translated wording is maintained externally, so assert the English source copy is gone.
  await expect(page.getByRole('heading', { name: 'All Apps', exact: true })).toBeHidden();
});

test('should open the app list from the language root', async ({ page }) => {
  await page.goto('/en');

  await expect(page).toHaveURL('/en/apps');
});
