import { logger } from '@appsemble/node-utils';
import { type Sequelize, type Transaction } from 'sequelize';

export const key = '0.42.7';

const appMemberForeignKeys = [
  ['Resource', 'AuthorId'],
  ['Resource', 'EditorId'],
  ['ResourceVersion', 'AppMemberId'],
  ['Asset', 'AppMemberId'],
] as const;

async function setAppMemberOnDelete(
  db: Sequelize,
  transaction: Transaction,
  onDelete: 'CASCADE' | 'SET NULL',
): Promise<void> {
  const queryInterface = db.getQueryInterface();
  for (const [table, field] of appMemberForeignKeys) {
    const name = `${table}_${field}_fkey`;
    logger.info(`Setting \`${name}\` to ON DELETE ${onDelete}`);
    await queryInterface.removeConstraint(table, name, { transaction });
    await queryInterface.addConstraint(table, {
      fields: [field],
      name,
      onDelete,
      onUpdate: 'CASCADE',
      references: { field: 'id', table: 'AppMember' },
      transaction,
      type: 'foreign key',
    });
  }
}

/**
 * Summary:
 * - Keep resources, resource versions and assets when deleting the app member who created, edited
 * or uploaded them: `Resource.AuthorId`, `Resource.EditorId`, `ResourceVersion.AppMemberId` and
 * `Asset.AppMemberId` become `ON DELETE SET NULL`.
 * - Move the assets of resources to the group of their resource, so deleting the group a resource
 * was moved out of keeps its assets.
 *
 * @param transaction Sequelize transaction
 * @param db The Sequelize Database.
 */
export async function up(transaction: Transaction, db: Sequelize): Promise<void> {
  await setAppMemberOnDelete(db, transaction, 'SET NULL');

  logger.info('Moving the assets of resources to the group of their resource');
  await db.query(
    `UPDATE "Asset" SET "GroupId" = "Resource"."GroupId"
      FROM "Resource"
      WHERE "Asset"."ResourceId" = "Resource".id
        AND "Asset"."ResourceType" = "Resource".type
        AND "Asset"."GroupId" IS DISTINCT FROM "Resource"."GroupId"`,
    { transaction },
  );
}

/**
 * Summary:
 * - Delete resources, resource versions and assets with the app member who created, edited or
 * uploaded them: `Resource.AuthorId`, `Resource.EditorId`, `ResourceVersion.AppMemberId` and
 * `Asset.AppMemberId` become `ON DELETE CASCADE`.
 *
 * @param transaction Sequelize transaction
 * @param db The Sequelize Database.
 */
export async function down(transaction: Transaction, db: Sequelize): Promise<void> {
  await setAppMemberOnDelete(db, transaction, 'CASCADE');
}
