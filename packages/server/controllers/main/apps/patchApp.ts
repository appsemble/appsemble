import { isDeepStrictEqual } from 'node:util';

import {
  type AppDefinition,
  AppValidator,
  type ResourceDefinition,
  validateAppDefinition,
} from '@appsemble/lang-sdk';
import {
  AppsembleError,
  assertKoaCondition,
  handleValidatorResult,
  logger,
  replaceAssetFunctions,
  throwKoaError,
  updateCompanionContainers,
  uploadToBuffer,
} from '@appsemble/node-utils';
import { APP_VALIDATION_FAILED, OrganizationPermission } from '@appsemble/types';
import { validateStyle } from '@appsemble/utils';
import { type Context } from 'koa';
import { literal } from 'sequelize';
import { parse } from 'yaml';

import {
  App,
  AppBuildSnapshot,
  AppMessages,
  AppReadme,
  AppScreenshot,
  AppSnapshot,
  getAppDB,
  Organization,
  transactional,
} from '../../../models/index.js';
import {
  assertAppS3Bucket,
  createAppReadmes,
  createAppScreenshots,
  getAppPasswordToken,
  handleAppValidationError,
  hashAppPassword,
} from '../../../utils/app.js';
import { argv } from '../../../utils/argv.js';
import { resolveAppSetting } from '../../../utils/appSettings.js';
import { checkUserOrganizationPermissions } from '../../../utils/authorization.js';
import { findAppMemberByRole } from '../../../utils/appMember.js';
import { getBlockVersions } from '../../../utils/block.js';
import { checkAppLimit } from '../../../utils/checkAppLimit.js';
import { assertMessageSlugs } from '../../../utils/appMessageSlugs.js';
import { checkAppLock } from '../../../utils/checkAppLock.js';
import { encrypt } from '../../../utils/crypto.js';
import { validateStoredSsoIcons } from '../../../utils/icons.js';
import { syncAppDefinitionIndexes } from '../../../utils/appDefinitionIndexes.js';
import { assertResourceSchemaCompatibility } from '../../../utils/resourceSchemaCompatibility.js';
import { createAppBuildManifest, pruneAppBuildSnapshots } from '../../../utils/appBuildManifest.js';
import { isValidSentryDsn } from '../../../utils/sentry.js';

export async function patchApp(ctx: Context): Promise<void> {
  const {
    pathParams: { appId },
    request: {
      body: {
        controllerCode,
        controllerImplementations,
        coreStyle,
        dbHost,
        dbName,
        dbPassword,
        dbPort,
        dbUser,
        demoMode,
        displayAppMemberName,
        displayInstallationPrompt,
        domain,
        emailHost,
        emailName,
        emailPassword,
        emailPort,
        emailSecure,
        emailUser,
        enableSelfRegistration,
        enableUnsecuredServiceSecrets,
        googleAnalyticsID,
        icon,
        iconBackground,
        maskableIcon,
        metaPixelID,
        msClarityID,
        password,
        path,
        readmes,
        s3Bucket,
        screenshots,
        sentryDsn,
        sentryEnvironment,
        sharedStyle,
        showAppDefinition,
        showAppsembleLogin,
        showAppsembleOAuth2Login,
        skipGroupInvites,
        supportedLanguages,
        template,
        totp,
        visibility,
        yaml,
      },
    },
    user,
  } = ctx;
  const result: Partial<App> = {};

  const dbApp = await App.findOne({
    where: { id: appId },
    attributes: {
      exclude: ['icon', 'coreStyle', 'sharedStyle', 'yaml'],
      include: [
        [literal('"App".icon IS NOT NULL'), 'hasIcon'],
        [literal('"maskableIcon" IS NOT NULL'), 'hasMaskableIcon'],
      ],
    },
    include: [
      {
        model: Organization,
        attributes: {
          include: [
            'id',
            'name',
            'updated',
            [literal('"Organization".icon IS NOT NULL'), 'hasIcon'],
          ],
        },
      },
      { model: AppScreenshot, attributes: ['id'] },
      { model: AppReadme, attributes: ['id'] },
    ],
  });

  assertKoaCondition(dbApp != null, ctx, 404, 'App not found');

  checkAppLock(ctx, dbApp);

  await checkAppLimit(ctx, dbApp, visibility);

  // TOTP cannot be enabled in demo mode apps
  const effectiveDemoMode = demoMode === undefined ? dbApp.demoMode : demoMode;
  const effectiveTotp = totp === undefined ? dbApp.totp : totp;
  assertKoaCondition(
    !effectiveDemoMode || !effectiveTotp || effectiveTotp === 'disabled',
    ctx,
    400,
    'TOTP cannot be enabled for demo mode apps',
  );

  try {
    if (sentryDsn !== undefined) {
      assertKoaCondition(!sentryDsn || isValidSentryDsn(sentryDsn), ctx, 400, 'Invalid Sentry DSN');
    }

    const { AppMember, Resource: OldResource, sequelize: oldAppDB } = await getAppDB(appId);
    // eslint-disable-next-line @typescript-eslint/naming-convention
    let Resource = OldResource;
    let appDB = oldAppDB;
    const previousResourceDefinitions = dbApp.definition.resources as
      Record<string, ResourceDefinition> | undefined;

    const permissionsToCheck: OrganizationPermission[] = [];
    if (yaml) {
      permissionsToCheck.push(OrganizationPermission.UpdateApps);

      assertKoaCondition(typeof yaml === 'string', ctx, 400, 'The yaml field must be a string');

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
      const ssoIconErrors = await validateStoredSsoIcons(appId, dbApp.definition, definition);
      if (ssoIconErrors.length) {
        throwKoaError(ctx, 400, 'App validation failed', {
          code: APP_VALIDATION_FAILED,
          errors: ssoIconErrors,
        });
      }

      const storedMessages = await AppMessages.findAll({
        attributes: ['language', 'messages'],
        where: { AppId: appId },
      });
      assertMessageSlugs(
        ctx,
        definition,
        new Map(storedMessages.map((row) => [row.language, row.messages])),
        storedMessages.map((row) => row.language),
      );

      result.definition = definition;
      if (definition.cron && definition.security?.cron) {
        const appMember = await findAppMemberByRole(dbApp.id, 'cron');

        if (!appMember) {
          const identifier = Math.random().toString(36).slice(2);
          const cronEmail = `cron-${identifier}@example.com`;
          await AppMember.create({ email: cronEmail, roles: ['cron'] });
        }
      }
      // Make the actual update
      await updateCompanionContainers(
        definition.containers ?? [],
        dbApp.path,
        String(appId),
        definition.registry,
      );

      result.containers = definition.containers;
      result.registry = definition.registry;
    }

    if (path) {
      result.path = path;
    }

    if (visibility !== undefined) {
      result.visibility = visibility;
    }

    if (template !== undefined) {
      result.template = template;
    }

    if (demoMode !== undefined) {
      result.demoMode = demoMode;
    }

    if (domain !== undefined) {
      result.domain = domain;
    }

    if (emailName !== undefined) {
      result.emailName = emailName;
    }

    if (emailHost !== undefined) {
      result.emailHost = emailHost;
    }

    if (emailPassword !== undefined) {
      result.emailPassword = (emailPassword as string).length
        ? encrypt(emailPassword, argv.aesSecret)
        : undefined;
    }

    if (emailUser !== undefined) {
      result.emailUser = emailUser;
    }

    if (emailPort !== undefined) {
      const port = Number(emailPort);
      result.emailPort = Number.isFinite(port) ? port : 587;
    }

    if (emailSecure !== undefined) {
      result.emailSecure = emailSecure;
    }

    if (googleAnalyticsID !== undefined) {
      result.googleAnalyticsID = googleAnalyticsID;
    }

    if (metaPixelID !== undefined) {
      result.metaPixelID = metaPixelID;
    }

    if (msClarityID !== undefined) {
      result.msClarityID = msClarityID;
    }

    if (showAppDefinition !== undefined) {
      result.showAppDefinition = showAppDefinition;
    }

    if (password !== undefined) {
      result.password = await hashAppPassword(ctx, password);
    }

    if (sentryDsn !== undefined) {
      result.sentryDsn = sentryDsn;
    }

    if (sentryEnvironment !== undefined) {
      result.sentryEnvironment = sentryEnvironment;
    }

    if (showAppsembleLogin !== undefined) {
      result.showAppsembleLogin = showAppsembleLogin;
    }

    if (displayAppMemberName !== undefined) {
      result.displayAppMemberName = displayAppMemberName;
    }

    if (displayInstallationPrompt !== undefined) {
      result.displayInstallationPrompt = displayInstallationPrompt;
    }

    if (skipGroupInvites !== undefined) {
      result.skipGroupInvites = skipGroupInvites;
    }

    if (showAppsembleOAuth2Login !== undefined) {
      result.showAppsembleOAuth2Login = showAppsembleOAuth2Login;
    }

    if (enableSelfRegistration !== undefined) {
      result.enableSelfRegistration = enableSelfRegistration;
    }

    if (enableUnsecuredServiceSecrets !== undefined) {
      result.enableUnsecuredServiceSecrets = enableUnsecuredServiceSecrets;
    }

    if (totp !== undefined) {
      result.totp = totp;
    }

    if (coreStyle !== undefined) {
      const validatedCoreStyle = validateStyle(coreStyle);
      result.coreStyle =
        validatedCoreStyle == null
          ? validatedCoreStyle
          : replaceAssetFunctions(validatedCoreStyle, dbApp.id, argv.host);
    }

    if (sharedStyle !== undefined) {
      const validatedSharedStyle = validateStyle(sharedStyle);
      result.sharedStyle =
        validatedSharedStyle == null
          ? validatedSharedStyle
          : replaceAssetFunctions(validatedSharedStyle, dbApp.id, argv.host);
    }

    if (icon) {
      result.icon = await uploadToBuffer(icon.path);
    }

    if (maskableIcon) {
      result.maskableIcon = await uploadToBuffer(maskableIcon.path);
    }

    if (iconBackground) {
      result.iconBackground = iconBackground;
    }

    if (dbName) {
      result.dbName = dbName;
    }

    if (dbHost) {
      result.dbHost = dbHost;
    }

    if (dbPort) {
      result.dbPort = dbPort;
    }

    if (dbUser) {
      result.dbUser = dbUser;
    }

    if (s3Bucket) {
      result.s3Bucket = s3Bucket;
    }

    if (supportedLanguages?.length) {
      result.supportedLanguages = JSON.parse(supportedLanguages);
    }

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

    if (controllerCode !== undefined) {
      result.controllerCode = controllerCode === '' ? null : controllerCode;
    }

    if (controllerImplementations !== undefined) {
      result.controllerImplementations =
        controllerImplementations === '' ? null : controllerImplementations;
    }

    if (
      domain !== undefined ||
      path !== undefined ||
      visibility !== undefined ||
      password !== undefined ||
      template !== undefined ||
      icon !== undefined ||
      maskableIcon !== undefined ||
      iconBackground !== undefined ||
      s3Bucket !== undefined
    ) {
      permissionsToCheck.push(OrganizationPermission.UpdateAppSettings);
    }

    if (screenshots?.length) {
      permissionsToCheck.push(
        OrganizationPermission.DeleteAppScreenshots,
        OrganizationPermission.CreateAppScreenshots,
      );
    }

    if (readmes?.length) {
      permissionsToCheck.push(
        OrganizationPermission.DeleteAppReadmes,
        OrganizationPermission.CreateAppReadmes,
      );
    }

    await checkUserOrganizationPermissions({
      context: ctx,
      organizationId: dbApp.OrganizationId,
      requiredPermissions: permissionsToCheck,
    });

    if (
      [emailHost, emailUser, emailPassword, emailPort, emailSecure].some(
        (value) => value !== undefined,
      )
    ) {
      assertKoaCondition(
        !(await resolveAppSetting('email', dbApp.id))?.locked,
        ctx,
        403,
        'The SMTP server of this app is fixed by the system administrator',
      );
    }

    if (s3Bucket) {
      await assertAppS3Bucket(ctx, s3Bucket, dbApp.id);
    }

    await transactional(async (transaction) => {
      await dbApp.update(result, { where: { id: appId }, transaction });
      if (yaml) {
        const buildManifestJson = await createAppBuildManifest(
          result.definition as AppDefinition,
          transaction,
        );
        const snapshot = await AppSnapshot.create(
          { AppId: dbApp.id, UserId: user!.id, yaml },
          { transaction },
        );
        await AppBuildSnapshot.create(
          { AppSnapshotId: snapshot.id, buildManifestJson },
          { transaction },
        );
        await pruneAppBuildSnapshots({ AppSnapshotId: snapshot.id, appId: dbApp.id, transaction });
        dbApp.AppSnapshots = [snapshot];
      }

      const { Resource: NewAppResource, sequelize: newAppDB } = await getAppDB(
        appId,
        undefined,
        transaction,
        true,
      );

      Resource = NewAppResource;
      appDB = newAppDB;

      if (result.definition) {
        await appDB.transaction(async (appTransaction) => {
          const { resources: nextResources } = result.definition!;

          await syncAppDefinitionIndexes({
            previousResources: previousResourceDefinitions,
            resources: nextResources as Record<string, ResourceDefinition> | undefined,
            sequelize: appDB,
            transaction: appTransaction,
          });

          await assertResourceSchemaCompatibility(
            appId,
            previousResourceDefinitions,
            nextResources as Record<string, ResourceDefinition> | undefined,
            appTransaction,
          );

          if (!nextResources) {
            return;
          }
          const positionedTypes = Object.entries(
            nextResources as Record<string, ResourceDefinition>,
          ).filter(([, { positioning }]) => positioning);
          const unpositionedTypes = await Resource.findAll({
            attributes: ['type'],
            group: ['type'],
            where: { type: positionedTypes.map(([key]) => key), Position: null },
            transaction: appTransaction,
          });
          for (const [key, { enforceOrderingGroupByFields }] of positionedTypes) {
            const previousDefinition = previousResourceDefinitions?.[key];
            // Renumbering bumps the update time of every resource of the type, so only renumber
            // when its ordering changes or some of its resources, such as imported ones, have no
            // position yet.
            if (
              previousDefinition?.positioning &&
              isDeepStrictEqual(
                previousDefinition.enforceOrderingGroupByFields,
                enforceOrderingGroupByFields,
              ) &&
              !unpositionedTypes.some(({ type }) => type === key)
            ) {
              continue;
            }
            try {
              const orderingGroupFields: string[] = [];
              for (const field of enforceOrderingGroupByFields ?? []) {
                orderingGroupFields.push(`(data->>${appDB.escape(field)})`);
              }
              const partitionByOrderingGroup = orderingGroupFields.length
                ? `PARTITION BY ${orderingGroupFields.join(', ')}`
                : '';
              await appDB.query(
                `CREATE TEMPORARY TABLE "ResourcePositionReset" ON COMMIT DROP AS
SELECT
  id,
  ROW_NUMBER() OVER (
    ${partitionByOrderingGroup}
    ORDER BY "Position" ASC, updated DESC
  ) * 10 AS position
FROM "Resource"
WHERE type = :resourceType`,
                { replacements: { resourceType: key }, transaction: appTransaction },
              );

              await Resource.update(
                { Position: null },
                { where: { type: key }, transaction: appTransaction },
              );
              await appDB.query(
                `UPDATE "Resource" AS resource
SET "Position" = positions.position,
    updated = NOW()
FROM "ResourcePositionReset" AS positions
WHERE resource.id = positions.id`,
                { transaction: appTransaction },
              );
              await appDB.query('DROP TABLE "ResourcePositionReset"', {
                transaction: appTransaction,
              });
            } catch (error) {
              logger.error(error);
              await appTransaction.rollback();
              await transaction.rollback();
            }
          }
        });
      }

      if (screenshots?.length) {
        await AppScreenshot.destroy({ where: { AppId: appId }, transaction });
        dbApp.AppScreenshots = await createAppScreenshots(appId, screenshots, transaction, ctx);
      }

      if (readmes?.length) {
        await AppReadme.destroy({ where: { AppId: appId }, transaction });
        dbApp.AppReadmes = await createAppReadmes(appId, readmes, transaction);
      }
    });

    ctx.body = { ...dbApp.toJSON(), passwordToken: getAppPasswordToken(ctx, dbApp) };
  } catch (error: unknown) {
    handleAppValidationError(ctx, error as Error, result);
  }
}
