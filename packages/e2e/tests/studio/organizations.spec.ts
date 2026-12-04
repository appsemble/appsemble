import { expect, authenticatedTest as test } from '../../index.js';

let organizationId: string;

test.describe('Organizations', () => {
  test.beforeAll(async ({ createOrganization, randomTestId }) => {
    organizationId = randomTestId();
    await createOrganization({ id: organizationId });
  });

  test.afterAll(async ({ deleteOrganization }) => {
    await deleteOrganization(organizationId);
  });

  test.beforeEach(async ({ page }) => {
    await page.goto(`/en/organizations/${organizationId}`);
  });

  test('should cancel the deletion of invite', async ({ page, randomTestId }) => {
    const email = `${randomTestId()}@appsemble.com`;

    await page.getByRole('link', { name: 'Members', exact: true }).click();
    await page.getByRole('button', { name: 'Add members' }).click();
    await page.getByRole('textbox', { name: 'Email' }).fill(email);
    await page.locator('form').getByRole('button', { name: 'Add members' }).click();
    // The page can be used while the dialog transitions out, so wait until it's gone.
    await expect(page.getByRole('dialog')).toBeHidden();
    const memberRow = page.getByRole('row', { name: email });
    await expect(memberRow).toBeVisible();

    await memberRow.getByRole('button', { name: 'Delete invite' }).click();
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(memberRow).toBeVisible();
  });

  test('should delete invite', async ({ page, randomTestId }) => {
    const email = `${randomTestId()}@appsemble.com`;

    await page.getByRole('link', { name: 'Members', exact: true }).click();
    await page.getByRole('button', { name: 'Add members' }).click();
    await page.getByRole('textbox', { name: 'Email' }).fill(email);
    await page.locator('form').getByRole('button', { name: 'Add members' }).click();
    // The page can be used while the dialog transitions out, so wait until it's gone.
    await expect(page.getByRole('dialog')).toBeHidden();
    const memberRow = page.getByRole('row', { name: email });
    await expect(memberRow).toBeVisible();

    await memberRow.getByRole('button', { name: 'Delete invite' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete invite' }).click();
    await expect(page.getByText('The invite has been deleted')).toBeVisible();
    await expect(memberRow).toBeHidden();
  });
});
