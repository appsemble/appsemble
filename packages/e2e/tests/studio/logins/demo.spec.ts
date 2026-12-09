import { expect, authenticatedTest as test } from '../../../index.js';
import pkg from '../../../package.json' with { type: 'json' };

let appId: number;
let organizationId: string;

test.describe('Demo login', () => {
  test.beforeAll(async ({ createApp, createOrganization, randomTestId }) => {
    organizationId = (await createOrganization({ id: randomTestId() })).id;
    appId = (
      await createApp(
        organizationId,
        `
          name: Demo Login App
          defaultPage: Test Page
          security:
            default:
              role: Reader
              policy: everyone
            roles:
              Reader: {}
              Editor: {}
          pages:
            - name: Test Page
              blocks:
                - type: data-loader
                  version: ${pkg.version}
        `,
        { demoMode: true },
      )
    ).id!;
  });

  test.afterAll(async ({ deleteApp, deleteOrganization }) => {
    await deleteApp(appId);
    await deleteOrganization(organizationId);
  });

  test('should log in as a new demo member', async ({
    createAndLoginDemoAppMember,
    page,
    visitApp,
  }) => {
    await visitApp(appId);

    await createAndLoginDemoAppMember('Editor');

    await expect(page).toHaveURL(/\/en\/test-page$/);
  });
});
