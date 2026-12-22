import { expect, authenticatedTest as test } from '../../index.js';
import pkg from '../../package.json' with { type: 'json' };

let appId: number;
let organizationId: string;

test.describe('Data loader', () => {
  test.beforeAll(async ({ createApp, createOrganization, randomTestId }) => {
    organizationId = (await createOrganization({ id: randomTestId() })).id;
    const app = await createApp(
      organizationId,
      `
        name: Guest book
        defaultPage: Guests
        security:
          guest:
            permissions:
              - $resource:guest:create
              - $resource:guest:delete
              - $resource:guest:patch
              - $resource:guest:query
        resources:
          guest:
            schema:
              type: object
              additionalProperties: false
              properties:
                name: { type: string }
        pages:
          - name: Guests
            blocks:
              - type: data-loader
                version: ${pkg.version}
                actions:
                  onLoad:
                    type: resource.query
                    resource: guest
                events:
                  listen: { refresh: resource:guest:changed }
                  emit: { data: guests }
              - type: table
                version: ${pkg.version}
                parameters:
                  fields:
                    - value: { prop: name }
                    - button: { label: Rename }
                      onClick: onRename
                    - button: { label: Remove }
                      onClick: onRemove
                events:
                  listen: { data: guests }
                actions:
                  onRename:
                    type: resource.patch
                    resource: guest
                    body: { object.from: { name: Bob } }
                  onRemove:
                    type: resource.delete
                    resource: guest
              - type: button-list
                version: ${pkg.version}
                parameters:
                  buttons:
                    - label: Add
                      onClick: onAdd
                actions:
                  onAdd:
                    type: resource.create
                    resource: guest
                    body: { object.from: { name: Alice } }
      `,
    );
    appId = app.id!;
  });

  test.afterAll(async ({ deleteApp, deleteOrganization }) => {
    await deleteApp(appId);
    await deleteOrganization(organizationId);
  });

  test('should refresh when an action on the page changes a resource', async ({
    page,
    visitApp,
  }) => {
    await visitApp(appId);

    await page.getByRole('button', { name: 'Add' }).click();
    await expect(page.getByRole('cell', { name: 'Alice' })).toBeVisible();

    await page.getByRole('button', { name: 'Rename' }).click();
    await expect(page.getByRole('cell', { name: 'Bob' })).toBeVisible();

    await page.getByRole('button', { name: 'Remove' }).click();
    await expect(page.getByRole('cell', { name: 'Bob' })).toBeHidden();
  });
});
