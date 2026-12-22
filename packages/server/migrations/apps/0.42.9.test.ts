import { UniqueConstraintError } from 'sequelize';
import { describe, expect, it } from 'vitest';

import { down, up } from './0.42.9.js';
import { App, getAppDB, Organization } from '../../models/index.js';

describe('migration 0.42.9', () => {
  it('should keep existing IDs and enforce UUID uniqueness across deleted resources', async () => {
    await Organization.create({ id: 'testorganization', name: 'Test Organization' });
    const app = await App.create({
      OrganizationId: 'testorganization',
      definition: { name: 'Test App', defaultPage: 'Test' },
      path: 'test-app',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
    });
    const { Resource, sequelize } = await getAppDB(app.id);
    const created = await Resource.bulkCreate([
      { type: 'note', data: { title: 'Milk' } },
      { type: 'note', data: { title: 'Eggs' } },
    ]);
    const expected = created.map(({ data, id }) => ({ data, id }));

    await sequelize.transaction((transaction) => down(transaction, sequelize));
    expect(
      await Resource.findAll({ attributes: ['data', 'id'], order: ['id'], raw: true }),
    ).toStrictEqual(expected);

    await sequelize.transaction((transaction) => up(transaction, sequelize));
    const migrated = await Resource.findAll({ order: ['id'] });
    expect(migrated.map((resource) => resource.toJSON())).toMatchObject(
      expected.map(({ data, id }) => ({ ...data, id })),
    );

    const uuid = '0f8fad5b-d9cb-469f-a165-70867728950e';
    const resource = await Resource.create({ type: 'note', uuid, data: {} });
    await Resource.create({ type: 'list', uuid, data: {} });
    await expect(Resource.create({ type: 'note', uuid, data: {} })).rejects.toThrow(
      UniqueConstraintError,
    );
    await resource.destroy();
    await expect(Resource.create({ type: 'note', uuid, data: {} })).rejects.toThrow(
      UniqueConstraintError,
    );
  });
});
