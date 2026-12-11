import {
  getAppAssetLocation,
  getS3File,
  getS3FileStats,
  initS3Client,
  logger,
  uploadS3File,
} from '@appsemble/node-utils';
import { literal, Op } from 'sequelize';
import { type Argv } from 'yargs';

import { databaseBuilder } from './builder/database.js';
import {
  App,
  getAppDB,
  initDB,
  OrganizationSsoSession,
  type Resource as ResourceInstance,
} from '../models/index.js';
import { argv } from '../utils/argv.js';
import { deleteEphemeralAssets, deleteResourceAssetObjects } from '../utils/assets.js';
import { getReferenceTriggers, reseedResourcesRecursively } from '../utils/resource.js';
import { handleDBError } from '../utils/sqlUtils.js';
import { deleteExpiredUploads } from '../utils/uploads.js';

export const command = 'cleanup-resources-and-assets';
export const description =
  'Deletes all expired or ephemeral resources and assets, expired organization SSO sessions, and expired uploads.';

export function builder(yargs: Argv): Argv {
  return databaseBuilder(yargs);
}

export async function cleanupResourcesAndAssets(): Promise<void> {
  const date = new Date();

  const demoApps = await App.findAll({
    attributes: ['id', 'definition', 's3Bucket'],
    where: { demoMode: true },
  });
  for (const demoApp of demoApps) {
    let appDB: Awaited<ReturnType<typeof getAppDB>>;

    try {
      appDB = await getAppDB(demoApp.id);
    } catch (error) {
      logger.warn(`Failed to connect to database for app ${demoApp.id}, skipping cleanup.`);
      logger.error(error);
      continue;
    }

    const { Asset, Resource, sequelize } = appDB;
    try {
      logger.info(`Cleaning up ephemeral assets from demo app ${demoApp.id}.`);

      const demoAssetsDeletionResult = await deleteEphemeralAssets(demoApp, appDB);

      logger.info(`Removed ${demoAssetsDeletionResult} ephemeral assets.`);

      const demoAssetsToReseed = await Asset.findAll({
        attributes: ['id', 'mime', 'filename', 'name', 'sha256', 'ResourceId', 'ResourceType'],
        where: { seed: true },
      });

      logger.info(`Reseeding ephemeral assets into demo app ${demoApp.id}.`);

      for (const asset of demoAssetsToReseed) {
        const { id, ...values } = asset.dataValues;
        const created = await Asset.create({
          ...values,
          ephemeral: true,
          seed: false,
        });
        const source = getAppAssetLocation(demoApp, id);
        const target = getAppAssetLocation(demoApp, created.id);
        const stats = await getS3FileStats(source.bucket, source.key);
        const stream = await getS3File(source.bucket, source.key);
        await uploadS3File(target.bucket, target.key, stream, stats.size);
      }

      logger.info(
        `Reseeded ${demoAssetsToReseed.length} ephemeral assets into demo app ${demoApp.id}.`,
      );

      const demoResourcesToDestroy = await Resource.findAll({
        attributes: ['id'],
        where: {
          [Op.or]: [{ seed: false, expires: { [Op.lt]: date } }, { ephemeral: true }],
        },
      });

      logger.info(
        `Cleaning up ephemeral resources and resources with an expiry date earlier than ${date.toISOString()} from demo app ${demoApp.id}.`,
      );

      const demoResourcesDeletionResult = await Resource.destroy({
        where: {
          id: { [Op.in]: demoResourcesToDestroy.map((resource) => resource.id) },
        },
      });

      logger.info(`Removed ${demoResourcesDeletionResult} ephemeral resources.`);

      const demoResourcesToReseed = await Resource.findAll({
        attributes: ['type', 'data', 'AuthorId'],
        where: { seed: true },
      });

      logger.info(`Reseeding ephemeral resources into demo app ${demoApp.id}.`);

      await reseedResourcesRecursively(demoApp.definition, Resource, demoResourcesToReseed);

      logger.info(
        `Reseeded ${demoResourcesToReseed.length} ephemeral resources into demo app ${demoApp.id}.`,
      );
    } catch (error) {
      logger.error(`Failed to cleanup resources and assets for demo app ${demoApp.id}.`);
      logger.error(error);
    } finally {
      await sequelize.close();
    }
  }

  const apps = await App.findAll({
    attributes: ['id', 'definition', 's3Bucket'],
    where: { demoMode: false },
  });
  for (const app of apps) {
    let appDB: Awaited<ReturnType<typeof getAppDB>>;

    try {
      appDB = await getAppDB(app.id);
    } catch (error) {
      logger.warn(`Failed to connect to database for app ${app.id}, skipping cleanup.`);
      logger.error(error);
      continue;
    }

    const { Resource, sequelize } = appDB;
    try {
      logger.info(`Cleaning up ephemeral assets from regular app ${app.id}.`);

      const assetsDeletionResult = await deleteEphemeralAssets(app, appDB);

      logger.info(`Removed ${assetsDeletionResult} assets.`);

      // Deleted resources are included, so a resource deleted earlier is not kept past its expiry.
      const resourcesToDestroy = await Resource.findAll({
        attributes: ['id', 'type'],
        where: {
          [Op.or]: [{ expires: { [Op.lt]: date } }, { ephemeral: true }],
        },
        paranoid: false,
      });

      logger.info(
        `Cleaning up ephemeral resources and resources with an expiry date earlier than ${date.toISOString()} from regular app ${app.id}.`,
      );

      // The delete triggers of references apply as they do to any other delete. Resources deleted
      // earlier with their parent are included, so they are not kept past its expiry either.
      const references = await Promise.all(
        [...new Set(resourcesToDestroy.map(({ type }) => type))].flatMap((type) =>
          getReferenceTriggers(app.definition, type, 'delete').map(
            async ({ childName, referencedProperty, triggers }) => ({
              referencedProperty,
              triggers,
              children: await Resource.findAll({
                attributes: ['id', 'type', 'data', 'deleted'],
                where: {
                  type: childName,
                  [`data.${referencedProperty}`]: {
                    [Op.in]: resourcesToDestroy
                      .filter((resource) => resource.type === type)
                      .map(({ id }) => id),
                  },
                },
                paranoid: false,
              }),
            }),
          ),
        ),
      );
      const keptIds = new Set(
        references
          .filter(({ triggers }) => triggers.some((trigger) => !trigger.cascade))
          .flatMap(({ children, referencedProperty }) =>
            children
              .filter((child) => !child.deleted)
              .map((child) => Number(child.data[referencedProperty])),
          ),
      );
      for (const id of keptIds) {
        logger.warn(
          `Keeping expired resource ${id} of app ${app.id}: resources that reference it prevent its deletion.`,
        );
      }

      const resourcesToDelete = resourcesToDestroy.filter(({ id }) => !keptIds.has(id));
      // A resource can reference several expired resources, so its references are cleared at once.
      const childrenToUpdate = new Map<number, ResourceInstance>();
      for (const { children, referencedProperty, triggers } of references) {
        for (const child of children) {
          if (keptIds.has(Number(child.data[referencedProperty]))) {
            continue;
          }
          if (triggers.some((trigger) => trigger.cascade === 'delete')) {
            resourcesToDelete.push(child);
          } else if (!child.deleted && triggers.some((trigger) => trigger.cascade === 'update')) {
            const updated = childrenToUpdate.get(child.id) ?? child;
            updated.data = { ...updated.data, [referencedProperty]: null };
            childrenToUpdate.set(child.id, updated);
          }
        }
      }

      // The database cascades the delete to the history and assets of these resources, and to the
      // image copies of their assets. Their stored files go first, so a failure leaves the
      // resources for the next run to retry.
      await deleteResourceAssetObjects(app.id, sequelize, resourcesToDelete);

      for (const child of childrenToUpdate.values()) {
        await child.save();
      }

      const resourcesDeletionResult = await Resource.destroy({
        where: {
          id: { [Op.in]: resourcesToDelete.map((resource) => resource.id) },
        },
        force: true,
      });

      logger.info(`Removed ${resourcesDeletionResult} resources.`);
    } catch (error) {
      logger.error(`Failed to cleanup resources and assets for app ${app.id}.`);
      logger.error(error);
    } finally {
      try {
        await sequelize.close();
      } catch (error) {
        logger.error(`Failed to close database connection for app ${app.id}.`);
        logger.error(error);
      }
    }
  }

  // Personal credentials created from a session keep using it after its interactive expiry.
  const sessionsDeletionResult = await OrganizationSsoSession.destroy({
    where: {
      expires: { [Op.lt]: date },
      [Op.and]: literal(
        'NOT EXISTS (SELECT 1 FROM "OAuth2ClientCredentials" credentials WHERE credentials."OrganizationSsoSessionId" = "OrganizationSsoSession".id AND (credentials.expires IS NULL OR credentials.expires > NOW()))',
      ),
    },
  });
  logger.info(`Removed ${sessionsDeletionResult} expired organization SSO sessions.`);

  await deleteExpiredUploads();
  logger.info('Removed expired uploads.');
}

export async function handler(): Promise<void> {
  let db;

  try {
    db = initDB({
      host: argv.databaseHost,
      port: argv.databasePort,
      username: argv.databaseUser,
      password: argv.databasePassword,
      database: argv.databaseName,
      ssl: argv.databaseSsl,
      uri: argv.databaseUrl,
    });
  } catch (error: unknown) {
    handleDBError(error as Error);
  }

  try {
    initS3Client({
      endPoint: argv.s3Host,
      port: argv.s3Port,
      useSSL: argv.s3Secure,
      accessKey: argv.s3AccessKey,
      secretKey: argv.s3SecretKey,
      region: argv.s3Region,
      pathStyle: argv.s3PathStyle,
      bucket: argv.s3Bucket,
    });
  } catch (error: unknown) {
    logger.warn(`S3Error: ${error}`);
    logger.warn('Features related to file uploads will not work correctly!');
  }

  await cleanupResourcesAndAssets();

  await db.close();
  process.exit();
}
