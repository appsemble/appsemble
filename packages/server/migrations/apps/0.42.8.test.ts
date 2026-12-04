import { randomUUID } from 'node:crypto';

import { QueryTypes, type Sequelize } from 'sequelize';
import { describe, expect, it } from 'vitest';

import { down, up } from './0.42.8.js';
import { App, getAppDB, Organization } from '../../models/index.js';

async function getMigratedAppDB(): Promise<Sequelize> {
  await Organization.create({ id: 'testorganization', name: 'Test Organization' });
  const app = await App.create({
    OrganizationId: 'testorganization',
    definition: { name: 'Test App', defaultPage: 'Test' },
    path: 'test-app',
    vapidPublicKey: 'a',
    vapidPrivateKey: 'b',
  });
  const { sequelize } = await getAppDB(app.id);
  return sequelize;
}

async function insertAsset(sequelize: Sequelize, name: string): Promise<string> {
  const id = randomUUID();
  await sequelize.query(
    'INSERT INTO "Asset" (id, name, created, updated) VALUES (:id, :name, now(), now())',
    { replacements: { id, name } },
  );
  return id;
}

async function getSourceAssetIds(sequelize: Sequelize): Promise<Record<string, string | null>> {
  const rows = await sequelize.query<{ id: string; SourceAssetId: string | null }>(
    'SELECT id, "SourceAssetId" FROM "Asset"',
    { type: QueryTypes.SELECT },
  );
  return Object.fromEntries(rows.map((row) => [row.id, row.SourceAssetId]));
}

describe('migration 0.42.8', () => {
  it('links existing derived copies to their source asset and deletes them with it', async () => {
    const sequelize = await getMigratedAppDB();
    await sequelize.transaction((transaction) => down(transaction, sequelize));

    const source = await insertAsset(sequelize, 'photo');
    const full = await insertAsset(sequelize, `${source}-full`);
    const sized = await insertAsset(sequelize, `${source}120x80`);
    const copyOfCopy = await insertAsset(sequelize, `${full}64x64`);
    const orphan = await insertAsset(sequelize, `${randomUUID()}-full`);

    await sequelize.transaction((transaction) => up(transaction, sequelize));

    expect(await getSourceAssetIds(sequelize)).toStrictEqual({
      [source]: null,
      [full]: source,
      [sized]: source,
      [copyOfCopy]: full,
      [orphan]: null,
    });

    await sequelize.query('DELETE FROM "Asset" WHERE id = :source', {
      replacements: { source },
    });

    expect(await getSourceAssetIds(sequelize)).toStrictEqual({
      [orphan]: null,
    });
  });
});
