import {
  type AppDefinition,
  AppValidator,
  defaultLocale,
  normalize,
  validateAppDefinition,
} from '@appsemble/lang-sdk';
import {
  AppsembleError,
  assertKoaCondition,
  handleValidatorResult,
  replaceAssetFunctions,
  updateCompanionContainers,
  uploadToBuffer,
} from '@appsemble/node-utils';
import { APP_VALIDATION_FAILED, OrganizationPermission } from '@appsemble/types';
import { validateStyle } from '@appsemble/utils';
import { type Context } from 'koa';
import { literal } from 'sequelize';
import webpush from 'web-push';
import { parse } from 'yaml';

import {
  App,
  AppBuildSnapshot,
  AppSnapshot,
  getAppDB,
  Organization,
  transactional,
} from '../../../models/index.js';
import {
  assertAppS3Bucket,
  createAppReadmes,
  createAppScreenshots,
  handleAppValidationError,
  hashAppPassword,
  setAppPath,
} from '../../../utils/app.js';
import { argv } from '../../../utils/argv.js';
import { resolveAppSetting } from '../../../utils/appSettings.js';
import { checkUserOrganizationPermissions } from '../../../utils/authorization.js';
import { getBlockVersions } from '../../../utils/block.js';
import { checkAppLimit } from '../../../utils/checkAppLimit.js';
import { encrypt } from '../../../utils/crypto.js';
import { syncAppDefinitionIndexes } from '../../../utils/appDefinitionIndexes.js';
import { isValidSentryDsn } from '../../../utils/sentry.js';
import { createAppBuildManifest } from '../../../utils/appBuildManifest.js';

export async function createApp(ctx: Context): Promise<void> {
  const {
    request: {
      body: {
        OrganizationId,
        controllerCode,
        controllerImplementations,
        coreStyle,
        dbHost,
        dbName,
        dbPassword,
        dbPort,
        dbUser,
        demoMode,
        domain,
        googleAnalyticsID,
        icon,
        iconBackground,
        maskableIcon,
        metaPixelID,
        msClarityID,
        password,
        readmes,
        s3Bucket,
        screenshots,
        sentryDsn,
        sentryEnvironment,
        sharedStyle,
        showAppDefinition = true,
        supportedLanguages,
        template = false,
        totp,
        visibility,
        yaml,
      },
      query: { dryRun },
    },
  } = ctx;

  const supportedLanguagesArray = JSON.parse(supportedLanguages ?? '[]');

  const organization = await Organization.findByPk(OrganizationId, {
    attributes: {
      include: ['id', 'name', 'updated', [literal('"Organization".icon IS NOT NULL'), 'hasIcon']],
    },
  });
  assertKoaCondition(organization != null, ctx, 404, 'Organization not found.');

  let result: Partial<App>;

  await checkUserOrganizationPermissions({
    context: ctx,
    organizationId: OrganizationId,
    requiredPermissions: [OrganizationPermission.CreateApps],
  });

  if (s3Bucket) {
    await assertAppS3Bucket(ctx, s3Bucket);
  }

  try {
    const definition = parse(yaml, { maxAliasCount: 10_000 }) as AppDefinition;

    const appValidator = new AppValidator();

    handleValidatorResult(
      ctx,
      appValidator.validateApp(definition),
      'App validation failed',
      APP_VALIDATION_FAILED,
    );

    handleValidatorResult(
      ctx,
      await validateAppDefinition(
        definition,
        getBlockVersions,
        controllerImplementations ? JSON.parse(controllerImplementations) : undefined,
      ),
      'App validation failed',
      APP_VALIDATION_FAILED,
    );

    // TOTP cannot be enabled in demo mode apps
    assertKoaCondition(
      !demoMode || !totp || totp === 'disabled',
      ctx,
      400,
      'TOTP cannot be enabled for demo mode apps',
    );

    if (sentryDsn) {
      assertKoaCondition(isValidSentryDsn(sentryDsn), ctx, 400, 'Invalid Sentry DSN');
    }

    const path = normalize(definition.name);
    const keys = webpush.generateVAPIDKeys();

    result = {
      definition,
      OrganizationId,
      coreStyle: validateStyle(coreStyle),
      googleAnalyticsID,
      metaPixelID,
      msClarityID,
      iconBackground: iconBackground || '#ffffff',
      sharedStyle: validateStyle(sharedStyle),
      domain: domain || null,
      showAppDefinition,
      visibility,
      template: Boolean(template),
      sentryDsn,
      sentryEnvironment,
      showAppsembleLogin: false,
      showAppsembleOAuth2Login: true,
      enableSelfRegistration: true,
      vapidPublicKey: keys.publicKey,
      vapidPrivateKey: keys.privateKey,
      demoMode: Boolean(demoMode),
      totp: totp || 'disabled',
      controllerCode,
      controllerImplementations,
      displayAppMemberName: false,
      displayInstallationPrompt: false,
      dbName,
      dbHost,
      dbPort,
      dbUser,
      s3Bucket,
      supportedLanguages: supportedLanguagesArray.length
        ? supportedLanguagesArray
        : [definition.defaultLanguage ?? defaultLocale],
    };

    if (dbPassword) {
      if (!argv.aesSecret && process.env.NODE_ENV === 'production') {
        throw new AppsembleError(
          'Missing aes secret env variable. This is insecure and should be allowed only in development!',
        );
      }
      result.dbPassword = encrypt(
        dbPassword,
        argv.aesSecret || 'Local Appsemble development AES secret',
      );
    }

    if (password) {
      result.password = await hashAppPassword(ctx, password);
    }

    result.containers = definition.containers;
    result.registry = definition.registry;
    if (icon) {
      result.icon = await uploadToBuffer(icon.path);
    }

    if (maskableIcon) {
      result.maskableIcon = await uploadToBuffer(maskableIcon.path);
    }

    await setAppPath(ctx, result, path);

    let createdApp: App;
    try {
      createdApp = await transactional(async (transaction) => {
        const app = await App.create(result, { transaction });

        const styleUpdates: Partial<App> = {};

        if (app.coreStyle != null) {
          const replacedCoreStyle = replaceAssetFunctions(app.coreStyle, app.id, argv.host);
          if (replacedCoreStyle !== app.coreStyle) {
            styleUpdates.coreStyle = replacedCoreStyle;
          }
        }

        if (app.sharedStyle != null) {
          const replacedSharedStyle = replaceAssetFunctions(app.sharedStyle, app.id, argv.host);
          if (replacedSharedStyle !== app.sharedStyle) {
            styleUpdates.sharedStyle = replacedSharedStyle;
          }
        }

        if (Object.keys(styleUpdates).length) {
          await app.update(styleUpdates, { transaction });
        }

        await checkAppLimit(ctx, app);

        const buildManifestJson = await createAppBuildManifest(definition, transaction);
        const snapshot = await AppSnapshot.create({ AppId: app.id, yaml }, { transaction });
        await AppBuildSnapshot.create(
          { AppSnapshotId: snapshot.id, buildManifestJson },
          { transaction },
        );
        app.AppSnapshots = [snapshot];

        app.AppScreenshots = screenshots?.length
          ? await createAppScreenshots(app.id, screenshots, transaction, ctx)
          : [];

        app.AppReadmes = readmes?.length
          ? await createAppReadmes(app.id, readmes, transaction)
          : [];

        if (dryRun === 'true') {
          // Manually calling `await transaction.rollback()` causes an error
          // when the transaction goes out of scope.
          throw new AppsembleError('Dry run');
        }

        return app;
      });
    } catch (error: unknown) {
      if (error instanceof AppsembleError && error.message === 'Dry run') {
        ctx.status = 204;
        return;
      }

      throw error;
    }

    const { AppMember, sequelize: appDB } = await getAppDB(createdApp.id);
    try {
      // The resolver reads the app from the database, so the app exists before the lock is checked.
      // A refusal removes it like any other failure below.
      if (sentryDsn || sentryEnvironment) {
        assertKoaCondition(
          !(await resolveAppSetting('sentry', createdApp.id))?.locked,
          ctx,
          403,
          'The Sentry DSN of this app is fixed by the system administrator',
        );
      }

      await appDB.transaction(async (appTransaction) => {
        await syncAppDefinitionIndexes({
          resources: createdApp.definition.resources,
          sequelize: appDB,
          transaction: appTransaction,
        });

        if (createdApp.definition.cron && createdApp.definition.security?.cron) {
          const identifier = Math.random().toString(36).slice(2);
          const cronEmail = `cron-${identifier}@example.com`;
          await AppMember.create(
            { roles: ['cron'], email: cronEmail },
            { transaction: appTransaction },
          );
        }

        if (dryRun === 'true') {
          throw new AppsembleError('Dry run');
        }
      });
    } catch (error) {
      await App.destroy({ where: { id: createdApp.id }, force: true, individualHooks: true });

      if (error instanceof AppsembleError && error.message === 'Dry run') {
        ctx.status = 204;
        return;
      }

      throw error;
    }

    const containerDefinitions = createdApp.containers;

    if (containerDefinitions && containerDefinitions.length > 0) {
      await updateCompanionContainers(
        containerDefinitions,
        createdApp.path,
        String(createdApp.id),
        createdApp.registry,
      );
    }

    createdApp.Organization = organization;
    ctx.body = createdApp.toJSON();
    ctx.status = 201;
  } catch (error: unknown) {
    // @ts-expect-error Messed up
    handleAppValidationError(ctx, error as Error, result);
  }
}
