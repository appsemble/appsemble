import { describe, expect, it } from 'vitest';

import { down, up } from './0.42.7.js';
import { App, getAppDB, Organization } from '../../models/index.js';

describe('migration 0.42.7', () => {
  it('should keep the resources, versions and assets of deleted app members', async () => {
    await Organization.create({ id: 'testorganization', name: 'Test Organization' });
    const app = await App.create({
      OrganizationId: 'testorganization',
      definition: { name: 'Test App', defaultPage: 'Test' },
      path: 'test-app',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
    });
    const { AppMember, Asset, Resource, ResourceVersion, sequelize } = await getAppDB(app.id);

    async function deleteWriters(name: string): Promise<Record<string, unknown[]>> {
      const author = await AppMember.create({ email: `${name}-author@example.com`, role: 'User' });
      const editor = await AppMember.create({ email: `${name}-editor@example.com`, role: 'User' });
      const { id } = await Resource.create({
        type: 'note',
        data: {},
        AuthorId: author.id,
        EditorId: editor.id,
      });
      await ResourceVersion.create({
        ResourceId: id,
        ResourceType: 'note',
        AppMemberId: editor.id,
      });
      await Asset.create({ ResourceId: id, ResourceType: 'note', AppMemberId: editor.id });
      await editor.destroy();
      await author.destroy();
      return {
        resources: await Resource.findAll({ attributes: ['AuthorId', 'EditorId'], raw: true }),
        versions: await ResourceVersion.findAll({ attributes: ['AppMemberId'], raw: true }),
        assets: await Asset.findAll({ attributes: ['AppMemberId'], raw: true }),
      };
    }

    await sequelize.transaction((transaction) => down(transaction, sequelize));

    expect(await deleteWriters('deleted')).toStrictEqual({
      resources: [],
      versions: [],
      assets: [],
    });

    await sequelize.transaction((transaction) => up(transaction, sequelize));

    expect(await deleteWriters('kept')).toStrictEqual({
      resources: [{ AuthorId: null, EditorId: null }],
      versions: [{ AppMemberId: null }],
      assets: [{ AppMemberId: null }],
    });
  });
});
