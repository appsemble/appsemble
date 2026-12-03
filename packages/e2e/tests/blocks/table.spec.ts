import { expect, authenticatedTest as test } from '../../index.js';
import pkg from '../../package.json' with { type: 'json' };

let appId: number;
let organizationId: string;

test.describe('Table', () => {
  test.beforeAll(async ({ createApp, createOrganization, randomTestId }) => {
    organizationId = (await createOrganization({ id: randomTestId() })).id;

    const app = await createApp(
      organizationId,
      `
        name: Table App
        defaultPage: Cities
        pages:
          - name: Cities
            blocks:
              - type: data-loader
                version: ${pkg.version}
                actions:
                  onLoad:
                    type: static
                    value: [{ name: Amsterdam }]
                events:
                  emit:
                    data: cities
              - type: table
                version: ${pkg.version}
                parameters:
                  fields:
                    - value: { prop: name }
                    - button:
                        icon: pen
                        title: Edit
                events:
                  listen:
                    data: cities
      `,
    );
    appId = app.id!;
  });

  test.afterAll(async ({ deleteApp, deleteOrganization }) => {
    await deleteApp(appId);
    await deleteOrganization(organizationId);
  });

  test('should name an icon-only button after its title', async ({ page, visitApp }) => {
    await visitApp(appId);

    await expect(page.getByRole('button', { name: 'Edit', exact: true })).toBeVisible();
  });
});
