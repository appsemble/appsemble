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

  it('should move the assets of resources to the group of their resource', async () => {
    await Organization.create({ id: 'testorganization', name: 'Test Organization' });
    const app = await App.create({
      OrganizationId: 'testorganization',
      definition: { name: 'Test App', defaultPage: 'Test' },
      path: 'test-app',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
    });
    const { Asset, Group, Resource, sequelize } = await getAppDB(app.id);
    const oldGroup = await Group.create({ name: 'Old' });
    const newGroup = await Group.create({ name: 'New' });

    async function createResourceAsset(from: number | null, to: number | null): Promise<string> {
      const resource = await Resource.create({ type: 'note', data: {}, GroupId: to });
      const asset = await Asset.create({
        ResourceId: resource.id,
        ResourceType: 'note',
        GroupId: from,
      });
      return asset.id;
    }

    const movedBetweenGroups = await createResourceAsset(oldGroup.id, newGroup.id);
    const movedOutOfGroup = await createResourceAsset(oldGroup.id, null);
    const movedIntoGroup = await createResourceAsset(null, newGroup.id);
    const notMoved = await createResourceAsset(oldGroup.id, oldGroup.id);
    const groupAsset = await Asset.create({ GroupId: oldGroup.id });

    await sequelize.transaction((transaction) => up(transaction, sequelize));

    const assets = await Asset.findAll({ attributes: ['id', 'GroupId'], raw: true });
    expect(Object.fromEntries(assets.map(({ GroupId, id }) => [id, GroupId]))).toStrictEqual({
      [movedBetweenGroups]: newGroup.id,
      [movedOutOfGroup]: null,
      [movedIntoGroup]: newGroup.id,
      [notMoved]: oldGroup.id,
      [groupAsset.id]: oldGroup.id,
    });
  });
});
