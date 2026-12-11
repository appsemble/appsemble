import { randomUUID } from 'node:crypto';

import { QueryTypes, type Sequelize } from 'sequelize';
import { describe, expect, it } from 'vitest';

import { down, up } from './0.42.8.js';
import { App, type AppDB, getAppDB, Organization } from '../../models/index.js';

async function getMigratedAppDB(): Promise<AppDB> {
  await Organization.create({ id: 'testorganization', name: 'Test Organization' });
  const app = await App.create({
    OrganizationId: 'testorganization',
    definition: { name: 'Test App', defaultPage: 'Test' },
    path: 'test-app',
    vapidPublicKey: 'a',
    vapidPrivateKey: 'b',
  });
  return getAppDB(app.id);
}

async function insertAsset(
  sequelize: Sequelize,
  name: string,
  {
    filename = null,
    resourceId = null,
  }: { filename?: string | null; resourceId?: number | null } = {},
): Promise<string> {
  const id = randomUUID();
  await sequelize.query(
    `INSERT INTO "Asset" (id, name, filename, "ResourceId", "ResourceType", created, updated)
      VALUES (:id, :name, :filename, :resourceId, :resourceType, now(), now())`,
    {
      replacements: {
        id,
        name,
        filename,
        resourceId,
        resourceType: resourceId == null ? null : 'note',
      },
    },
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
  it('links existing derived copies to their source asset, leaving uploads with such names alone', async () => {
    const { sequelize } = await getMigratedAppDB();
    await sequelize.transaction((transaction) => down(transaction, sequelize));

    const source = await insertAsset(sequelize, 'photo');
    const full = await insertAsset(sequelize, `${source}-full`);
    const sized = await insertAsset(sequelize, `${source}120x80`);
    const copyOfCopy = await insertAsset(sequelize, `${full}64x64`);
    const orphan = await insertAsset(sequelize, `${randomUUID()}-full`);
    const [[{ id: resourceId }]] = (await sequelize.query(
      `INSERT INTO "Resource" (type, data, created, updated)
        VALUES ('note', '{}', now(), now()) RETURNING id`,
    )) as [[{ id: number }], unknown];
    const other = await insertAsset(sequelize, 'other');
    const upload = await insertAsset(sequelize, `${other}-full`, { filename: 'photo.jpg' });
    const resourceAsset = await insertAsset(sequelize, `${other}64x64`, { resourceId });

    await sequelize.transaction((transaction) => up(transaction, sequelize));

    expect(await getSourceAssetIds(sequelize)).toStrictEqual({
      [source]: null,
      [full]: source,
      [sized]: source,
      [copyOfCopy]: full,
      [orphan]: null,
      [other]: null,
      [upload]: null,
      [resourceAsset]: null,
    });

    await sequelize.query('DELETE FROM "Asset" WHERE id = :source', {
      replacements: { source },
    });

    expect(await getSourceAssetIds(sequelize)).toStrictEqual({
      [orphan]: null,
      [other]: null,
      [upload]: null,
      [resourceAsset]: null,
    });
  });

  it('soft-deletes the derived copies of deleted or missing source assets', async () => {
    const { sequelize } = await getMigratedAppDB();
    await sequelize.transaction((transaction) => down(transaction, sequelize));

    const live = await insertAsset(sequelize, 'live');
    const liveCopy = await insertAsset(sequelize, `${live}-full`);
    const deleted = await insertAsset(sequelize, 'deleted');
    await sequelize.query(
      `UPDATE "Asset" SET deleted = '2026-01-02T03:04:05Z' WHERE id = :deleted`,
      { replacements: { deleted } },
    );
    const deletedCopy = await insertAsset(sequelize, `${deleted}-full`);
    const deletedCopyOfCopy = await insertAsset(sequelize, `${deletedCopy}64x64`);
    const orphan = await insertAsset(sequelize, `${randomUUID()}120x80`);
    const orphanCopy = await insertAsset(sequelize, `${orphan}64x64`);
    const upload = await insertAsset(sequelize, `${randomUUID()}-full`, { filename: 'a.jpg' });
    const [[{ id: resourceId }]] = (await sequelize.query(
      `INSERT INTO "Resource" (type, data, created, updated)
        VALUES ('note', '{}', now(), now()) RETURNING id`,
    )) as [[{ id: number }], unknown];
    const resourceAsset = await insertAsset(sequelize, `${randomUUID()}-full`, { resourceId });

    await sequelize.transaction((transaction) => up(transaction, sequelize));

    const rows = await sequelize.query<{ id: string; deleted: Date | null }>(
      'SELECT id, deleted FROM "Asset"',
      { type: QueryTypes.SELECT },
    );
    expect(
      Object.fromEntries(rows.map(({ deleted: at, id }) => [id, at?.toISOString() ?? null])),
    ).toStrictEqual({
      [live]: null,
      [liveCopy]: null,
      [deleted]: '2026-01-02T03:04:05.000Z',
      [deletedCopy]: '2026-01-02T03:04:05.000Z',
      [deletedCopyOfCopy]: '2026-01-02T03:04:05.000Z',
      [orphan]: expect.any(String),
      [orphanCopy]: expect.any(String),
      [upload]: null,
      [resourceAsset]: null,
    });
  });

  it('moves the assets of resources to the group of their resource', async () => {
    const { Asset, Group, Resource, sequelize } = await getMigratedAppDB();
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
    await sequelize.transaction((transaction) => down(transaction, sequelize));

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
