import { randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { buffer, text } from 'node:stream/consumers';
import { pipeline } from 'node:stream/promises';

import { AppValidator, validateAppDefinition } from '@appsemble/lang-sdk';
import {
  assertKoaCondition,
  deleteAppAssetObjects,
  getAppAssetLocation,
  getSupportedLanguages,
  handleValidatorResult,
  hashFile,
  replaceAssetFunctions,
  type TempFile,
  throwKoaError,
  uploadS3File,
  validateImage,
  validateUploadedFile,
} from '@appsemble/node-utils';
import {
  APP_VALIDATION_FAILED,
  type AppsembleMessages,
  OrganizationPermission,
} from '@appsemble/types';
import { normalize, normalizeLocale, validateStyle } from '@appsemble/utils';
import JSZip from 'jszip';
import { type Context } from 'koa';
import { lookup } from 'mime-types';
import webpush from 'web-push';
import { parse } from 'yaml';

import {
  App,
  AppMessages,
  AppSnapshot,
  BlockVersion,
  getAppDB,
  transactional,
} from '../../../../models/index.js';
import { options } from '../../../../options/options.js';
import {
  createAppReadmes,
  createAppScreenshots,
  handleAppValidationError,
  setAppPath,
} from '../../../../utils/app.js';
import { assertMessageSlugs } from '../../../../utils/appMessageSlugs.js';
import { argv } from '../../../../utils/argv.js';
import { checkUserOrganizationPermissions } from '../../../../utils/authorization.js';
import { getBlockVersions } from '../../../../utils/block.js';
import { syncAppDefinitionIndexes } from '../../../../utils/appDefinitionIndexes.js';
import { processHooks, processReferenceHooks } from '../../../../utils/resource.js';
import { assertResourceUniqueConstraintSchemaValues } from '../../../../utils/resourceUniqueIndexes.js';

const maxUnpackedSize = 256 * 2 ** 20;
const maxAssetSize = 2 ** 30;

/**
 * Create a function that unpacks zip entries, refusing them with 413 once they unpack to more
 * bytes together than the limit allows.
 *
 * @param ctx The Koa context of the import request.
 * @param limit The number of bytes the entries may unpack to together.
 * @returns A function that unpacks a zip entry into chunks.
 */
function createUnpacker(
  ctx: Context,
  limit: number,
): (entry: JSZip.JSZipObject) => AsyncGenerator<Buffer> {
  let remaining = limit;
  return async function* unpack(entry) {
    for await (const chunk of new Readable().wrap(entry.nodeStream())) {
      remaining -= chunk.length;
      assertKoaCondition(
        remaining >= 0,
        ctx,
        413,
        `Unpacking the zip exceeds the limit of ${limit / 2 ** 20} MB`,
      );
      yield chunk;
    }
  };
}

export async function importApp(ctx: Context): Promise<void> {
  const {
    pathParams: { organizationId },
  } = ctx;

  await checkUserOrganizationPermissions({
    context: ctx,
    organizationId,
    requiredPermissions: [OrganizationPermission.CreateApps],
  });
  // The body parser skips this operation, so the zip is only buffered for permitted users.
  const importFile = await buffer(ctx.req);

  let result: Partial<App> = {};
  const unpack = createUnpacker(ctx, maxUnpackedSize);
  // TODO: assert that some file/folder structure is present in the zip file
  const zip = await JSZip.loadAsync(importFile).catch(() =>
    throwKoaError(ctx, 400, 'The imported file is not a valid zip file'),
  );
  try {
    const definitionFile = zip.file('app-definition.yaml');
    assertKoaCondition(
      definitionFile != null,
      ctx,
      400,
      'app-definition.yaml file not found in the zip file',
    );

    const yaml = await text(unpack(definitionFile));
    const theme = zip.folder('theme');
    const definition = parse(yaml, { maxAliasCount: 10_000 });

    const appValidator = new AppValidator();
    handleValidatorResult(
      ctx,
      appValidator.validateApp(definition),
      'App validation failed',
      APP_VALIDATION_FAILED,
    );
    handleValidatorResult(
      ctx,
      await validateAppDefinition(definition, getBlockVersions),
      'App validation failed',
      APP_VALIDATION_FAILED,
    );

    const i18nFolder = zip.folder('i18n')?.filter((filename) => filename.endsWith('json')) ?? [];
    const messagesByLanguage = new Map<string, AppsembleMessages>();
    for (const json of i18nFolder) {
      messagesByLanguage.set(
        normalizeLocale(basename(json.name, '.json')),
        JSON.parse(await text(unpack(json))),
      );
    }
    assertMessageSlugs(ctx, definition, messagesByLanguage, messagesByLanguage.keys());

    const path = normalize(definition.name);
    const iconFile = zip.file('icon.png');
    const icon = iconFile ? await buffer(unpack(iconFile)) : undefined;
    if (icon) {
      await validateImage(icon);
    }
    const keys = webpush.generateVAPIDKeys();
    result = {
      definition,
      path,
      OrganizationId: organizationId,
      vapidPublicKey: keys.publicKey,
      vapidPrivateKey: keys.privateKey,
      showAppsembleLogin: false,
      displayAppMemberName: false,
      displayInstallationPrompt: false,
      showAppsembleOAuth2Login: true,
      enableSelfRegistration: true,
      showAppDefinition: true,
      template: false,
      icon,
      iconBackground: '#ffffff',
    };
    await setAppPath(ctx, result, path);
    const coreStyleFile = theme?.file('core/index.css');
    if (coreStyleFile) {
      const coreStyle = await text(unpack(coreStyleFile));
      result.coreStyle = validateStyle(coreStyle);
    }
    const sharedStyleFile = theme?.file('shared/index.css');
    if (sharedStyleFile) {
      const sharedStyle = await text(unpack(sharedStyleFile));
      result.sharedStyle = validateStyle(sharedStyle);
    }

    let rec: App;
    let record: App | undefined;
    const uploadsPath = await mkdtemp(join(tmpdir(), 'app-import-'));
    const uploadedAssetIds: string[] = [];
    try {
      await transactional(async (transaction) => {
        record = await App.create(result);

        const appStyleUpdates: Partial<App> = {};

        if (record.coreStyle != null) {
          const replacedCoreStyle = replaceAssetFunctions(record.coreStyle, record.id, argv.host);
          if (replacedCoreStyle !== record.coreStyle) {
            appStyleUpdates.coreStyle = replacedCoreStyle;
          }
        }

        if (record.sharedStyle != null) {
          const replacedSharedStyle = replaceAssetFunctions(
            record.sharedStyle,
            record.id,
            argv.host,
          );
          if (replacedSharedStyle !== record.sharedStyle) {
            appStyleUpdates.sharedStyle = replacedSharedStyle;
          }
        }

        if (Object.keys(appStyleUpdates).length) {
          await record.update(appStyleUpdates, { transaction });
        }

        const { AppBlockStyle, Asset, Resource, sequelize: appDB } = await getAppDB(record.id);

        record.AppSnapshots = [
          await AppSnapshot.create({ AppId: record.id, yaml }, { transaction }),
        ];

        for (const [language, messages] of messagesByLanguage) {
          record.AppMessages = [
            await AppMessages.create({ AppId: record.id, language, messages }, { transaction }),
          ];
        }

        const appId = record.id;

        await appDB.transaction(async (appTransaction) => {
          const resourcesFolder =
            zip.folder('resources')?.filter((filename) => filename.endsWith('json')) ?? [];

          await syncAppDefinitionIndexes({
            resources: record!.definition.resources,
            sequelize: appDB,
            transaction: appTransaction,
          });

          for (const file of resourcesFolder) {
            const [, resourceJsonName] = file.name.split('/');
            const [resourceType] = resourceJsonName.split('.');
            const resourcesText = await text(unpack(file));
            const resources = JSON.parse(resourcesText);
            const resourceDefinition = record!.definition.resources?.[resourceType];

            if (resourceDefinition) {
              assertResourceUniqueConstraintSchemaValues(
                resourceType,
                resourceDefinition,
                resources,
              );
            }

            const createdResources = await Resource.bulkCreate(
              resources.map(
                ({
                  $clonable,
                  $ephemeral,
                  $seed,
                  ...data
                }: {
                  data: Record<string, any>;
                  $seed: boolean;
                  $ephemeral: boolean;
                  $clonable: boolean;
                }) => ({
                  type: resourceType,
                  seed: $seed,
                  ephemeral: $ephemeral,
                  clonable: $clonable,
                  data,
                }),
              ),
              { logging: false, transaction: appTransaction },
            );

            processReferenceHooks(record!, createdResources[0], 'create', options, ctx);
            processHooks(record!, createdResources[0], 'create', options, ctx);
          }

          for (const jsZipObject of zip
            .folder('assets')
            ?.filter((filename) => !['.DS_Store'].includes(filename)) ?? []) {
            if (!jsZipObject.dir) {
              const { name } = jsZipObject;

              const tempPath = join(tmpdir(), `${Date.now()}-${randomUUID()}`);
              try {
                const fileWriteStream = createWriteStream(tempPath);
                // Assets stream to disk, so each one has its own limit.
                await pipeline(createUnpacker(ctx, maxAssetSize)(jsZipObject), fileWriteStream);
                const stats = await stat(tempPath);

                const asset = await Asset.create(
                  {
                    filename: name,
                    mime: await validateUploadedFile({
                      mime: lookup(name) || 'application/octet-stream',
                      path: tempPath,
                    }),
                    sha256: await hashFile(tempPath),
                  },
                  { transaction: appTransaction },
                );

                const { bucket, key } = getAppAssetLocation({ id: appId }, asset.id);
                await uploadS3File(bucket, key, createReadStream(tempPath), stats.size);
                uploadedAssetIds.push(asset.id);
              } finally {
                await rm(tempPath, { force: true });
              }
            }
          }

          const organizations = theme?.filter((filename) => filename.startsWith('@')) ?? [];
          for (const organization of organizations) {
            const organizationFolder = theme?.folder(organization.name);
            const blocks =
              organizationFolder?.filter((filename) => !organizationFolder!.file(filename)!.dir) ??
              [];
            for (const block of blocks) {
              const [, blockName] = block.name.split('/');
              const orgName = organizationFolder!.name.slice(1);
              const blockVersion = await BlockVersion.findOne({
                where: { name: blockName, organizationId: orgName },
              });
              assertKoaCondition(blockVersion != null, ctx, 404, 'Block not found');
              const style = validateStyle(await text(unpack(block)));
              await AppBlockStyle.create(
                {
                  style: replaceAssetFunctions(style, appId, argv.host),
                  block: `${orgName}/${blockName}`,
                },
                { transaction: appTransaction },
              );
            }
          }
        });

        const supportedLanguages = await getSupportedLanguages();
        const screenshots: TempFile[] = [];
        for (const jsZipObject of zip
          .folder('screenshots')
          ?.filter((filename) => !['.DS_Store'].includes(filename)) ?? []) {
          if (!jsZipObject.dir) {
            const { name } = jsZipObject;
            const contents = await buffer(unpack(jsZipObject));

            const screenshotDirectoryPath = dirname(name);
            const screenshotDirectoryName = basename(screenshotDirectoryPath);

            const normalizedScreenshotDirectoryName = normalizeLocale(screenshotDirectoryName);
            const language = supportedLanguages.has(normalizedScreenshotDirectoryName)
              ? normalizedScreenshotDirectoryName
              : 'unspecified';

            const screenshotPath = join(uploadsPath, randomUUID());
            await writeFile(screenshotPath, contents);

            screenshots.push({
              filename: `${language}-${name}`,
              mime: lookup(name) || '',
              path: screenshotPath,
            });
          }
        }

        await createAppScreenshots(record.id, screenshots, transaction);

        const readmeFiles: TempFile[] = [];
        for (const jsZipObject of zip.filter(
          (filename) => filename.toLowerCase().startsWith('readme') && filename.endsWith('md'),
        )) {
          const { name } = jsZipObject;
          const contents = await buffer(unpack(jsZipObject));

          const readmePath = join(uploadsPath, randomUUID());
          await writeFile(readmePath, contents);

          readmeFiles.push({
            mime: 'text/markdown',
            filename: name,
            path: readmePath,
          });
        }
        await createAppReadmes(record.id, readmeFiles, transaction);
      });
      rec = record!;
    } catch (error: unknown) {
      if (record) {
        await App.destroy({ where: { id: record.id }, force: true, individualHooks: true });
        await deleteAppAssetObjects({ id: record.id }, uploadedAssetIds);
      }

      throw error;
    } finally {
      await rm(uploadsPath, { force: true, recursive: true });
    }
    ctx.body = rec.toJSON();
    ctx.status = 201;
  } catch (error) {
    handleAppValidationError(ctx, error as Error, result);
  }
}
