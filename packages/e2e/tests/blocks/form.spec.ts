import { type Resource } from '@appsemble/types';

import { expect, authenticatedTest as test } from '../../index.js';
import pkg from '../../package.json' with { type: 'json' };

let appId: number;
let organizationId: string;

test.describe('Form', () => {
  test.beforeAll(async ({ createApp, createOrganization, randomTestId }) => {
    organizationId = (await createOrganization({ id: randomTestId() })).id;

    const app = await createApp(
      organizationId,
      `
        name: Lamp App
        defaultPage: Lamps
        security:
          guest:
            permissions:
              - $resource:lamp:query
              - $resource:lamp:get
              - $resource:lamp:patch
        resources:
          lamp:
            schema:
              type: object
              additionalProperties: false
              properties:
                name:
                  type: string
        pages:
          - name: Lamps
            blocks:
              - type: data-loader
                version: ${pkg.version}
                actions:
                  onLoad:
                    type: resource.query
                    resource: lamp
                events:
                  emit:
                    data: lamps
              - type: list
                version: ${pkg.version}
                parameters:
                  item:
                    header:
                      title: { prop: name }
                actions:
                  onClick:
                    type: link
                    to: Edit lamp
                events:
                  listen:
                    data: lamps
          - name: Edit lamp
            parameters:
              - id
            events:
              listen:
                onLampChanged: lampChanged
            actions:
              onLampChanged:
                type: condition
                if: { prop: lastChanged }
                then:
                  type: resource.patch
                  resource: lamp
                  id: { prop: [values, id] }
                  body:
                    object.from:
                      name: { prop: [values, name] }
            blocks:
              - type: form
                version: ${pkg.version}
                parameters:
                  hideSubmitButton: true
                  fields:
                    - name: id
                      type: hidden
                    - name: name
                      type: string
                      label: Name
                actions:
                  onLoad:
                    type: resource.get
                    resource: lamp
                  onSubmit:
                    type: noop
                events:
                  emit:
                    change: lampChanged
      `,
    );
    appId = app.id!;
  });

  test.afterAll(async ({ deleteApp, deleteOrganization }) => {
    await deleteApp(appId);
    await deleteOrganization(organizationId);
  });

  test('should save every edit when the page listens to the form', async ({
    createTestResource,
    page,
    request,
    visitApp,
  }) => {
    const { id } = await createTestResource(appId, 'lamp', { name: 'Bedroom' });
    await visitApp(appId);
    await page.getByText('Bedroom').click();
    const name = page.getByLabel('Name');
    await expect(name).toHaveValue('Bedroom');

    await name.press('End');
    await name.pressSequentially(' upstairs');
    await page.goBack();
    await expect(name).toBeHidden();

    await expect
      .poll(async () => {
        const response = await request.get(`/api/apps/${appId}/resources/lamp/${id}`);
        return ((await response.json()) as Resource).name;
      })
      .toBe('Bedroom upstairs');
  });
});
