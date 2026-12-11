import { type AppDefinition, type IconReference } from '@appsemble/lang-sdk';
import {
  bulmaVersion,
  type CreateSettingsParams,
  createSettings as createUtilsSettings,
  logger,
} from '@appsemble/node-utils';
import { defaultLocale } from '@appsemble/utils';
import { Op } from 'sequelize';
import { parse } from 'yaml';

import { App, AppBuildSnapshot, AppSnapshot, getAppDB, transactional } from '../models/index.js';
import { getAppPasswordToken } from '../utils/app.js';
import { resolveAppSetting } from '../utils/appSettings.js';
import { argv } from '../utils/argv.js';
import {
  createAppBuildManifest,
  getMissingBlockManifestIdentifiers,
  pruneAppBuildSnapshots,
  resolveBlockManifests,
} from '../utils/appBuildManifest.js';
import { getSettingsBlockFileUrls } from '../utils/blockAssets.js';
import { createGtagCode, createMetaPixelCode, createMSClarityCode } from '../utils/render.js';
import { getAppSentryClientSettings } from '../utils/sentry.js';

function sanitizeAppDefinitionForPublicSettings(
  definition: AppDefinition,
  showAppDefinition: boolean,
): AppDefinition {
  const security =
    showAppDefinition || !definition.security
      ? definition.security
      : {
          ...definition.security,
          ...(definition.security.guest
            ? {
                guest: {
                  ...definition.security.guest,
                  permissions: undefined,
                },
              }
            : {}),
          ...(definition.security.cron
            ? {
                cron: {
                  ...definition.security.cron,
                  permissions: undefined,
                },
              }
            : {}),
          ...(definition.security.roles
            ? {
                roles: Object.fromEntries(
                  Object.entries(definition.security.roles).map(([name, role]) => [
                    name,
                    {
                      ...role,
                      permissions: undefined,
                    },
                  ]),
                ),
              }
            : {}),
        };

  return {
    controller: definition.controller,
    defaultLanguage: definition.defaultLanguage,
    defaultPage: definition.defaultPage,
    icons: definition.icons,
    layout: definition.layout
      ? {
          breadcrumbs: definition.layout.breadcrumbs,
          breakpoints: definition.layout.breakpoints,
          builtinPages: definition.layout.builtinPages,
          debug: definition.layout.debug,
          enabledSettings: definition.layout.enabledSettings,
          feedback: definition.layout.feedback,
          headerTag: definition.layout.headerTag,
          hideTitleBar: definition.layout.hideTitleBar,
          install: definition.layout.install,
          login: definition.layout.login,
          logo: definition.layout.logo,
          navigation: definition.layout.navigation,
          navbar: definition.layout.navbar,
          settings: definition.layout.settings,
          stackedHeader: definition.layout.stackedHeader,
          titleBarText: definition.layout.titleBarText,
          hideGroupDropdown: definition.layout.hideGroupDropdown,
        }
      : undefined,
    members: definition.members
      ? {
          phoneNumber: definition.members.phoneNumber,
        }
      : undefined,
    name: definition.name,
    notFoundPage: definition.notFoundPage,
    notifications: definition.notifications,
    pages: definition.pages,
    resources: definition.resources,
    security,
    theme: definition.theme,
  };
}

export async function createSettings({
  app,
  context,
  host,
  hostname,
  identifiableBlocks,
  languages,
  nonce,
}: CreateSettingsParams): Promise<[digest: string, script: string, sentryDsn?: string]> {
  const { AppSamlSecret, Asset } = await getAppDB(app.id!);

  const persistedApp = (await App.findOne({
    attributes: [
      'definition',
      'id',
      'icon',
      'updated',
      'OrganizationId',
      'vapidPublicKey',
      'showAppsembleLogin',
      'showAppsembleOAuth2Login',
      'enableSelfRegistration',
      'demoMode',
      'googleAnalyticsID',
      'metaPixelID',
      'msClarityID',
      'controllerCode',
      'controllerImplementations',
      'displayAppMemberName',
      'displayInstallationPrompt',
      'supportedLanguages',
      'totp',
      'password',
    ],
    where: { id: app.id },
    include: [
      {
        attributes: ['id', 'yaml'],
        order: [['created', 'DESC']],
        limit: 1,
        model: AppSnapshot,
        include: [{ attributes: ['buildManifestJson'], model: AppBuildSnapshot, required: false }],
      },
    ],
  }))!;

  const latestSnapshot = persistedApp.AppSnapshots?.[0];
  let blockManifests = latestSnapshot?.AppBuildSnapshot?.buildManifestJson?.blockManifests;
  let shouldResolveBlockManifests: boolean = !blockManifests && !latestSnapshot;

  if (!blockManifests && latestSnapshot) {
    let buildManifestJson;

    try {
      const definition = parse(latestSnapshot.yaml, { maxAliasCount: 10_000 }) as AppDefinition;
      buildManifestJson = await createAppBuildManifest(definition);
      const missingBlockIdentifiers = getMissingBlockManifestIdentifiers(
        definition,
        buildManifestJson.blockManifests,
      );

      shouldResolveBlockManifests = Boolean(missingBlockIdentifiers.length);
    } catch (error) {
      logger.warn(`Failed to derive a build manifest from app snapshot ${latestSnapshot.id}.`);
      logger.error(error);
      shouldResolveBlockManifests = true;
    }

    if (buildManifestJson && !shouldResolveBlockManifests) {
      blockManifests = buildManifestJson.blockManifests;

      try {
        await transactional(async (transaction) => {
          const [, created] = await AppBuildSnapshot.findOrCreate({
            defaults: {
              AppSnapshotId: latestSnapshot.id,
              buildManifestJson,
            },
            transaction,
            where: { AppSnapshotId: latestSnapshot.id },
          });

          if (created) {
            await pruneAppBuildSnapshots({
              AppSnapshotId: latestSnapshot.id,
              appId: persistedApp.id,
              transaction,
            });
          }
        });
      } catch (error) {
        logger.warn(`Failed to persist a build manifest for app snapshot ${latestSnapshot.id}.`);
        logger.error(error);
      }
    }
  }

  if (shouldResolveBlockManifests) {
    blockManifests = await resolveBlockManifests({ identifiableBlocks });
  }

  // Public URLs embed deployment configuration, so derive them from stable storage keys per request.
  const blockFileUrls = await getSettingsBlockFileUrls(blockManifests ?? []);

  const login = await resolveAppSetting('login', app.id!);
  const appOAuth2Secrets =
    login?.source === 'app'
      ? login.value
      : login
        ? [{ icon: login.value.icon as IconReference, id: 'inherited', name: login.value.name }]
        : [];
  const appSamlSecrets = login?.locked
    ? []
    : await AppSamlSecret.findAll({ attributes: ['icon', 'id', 'name'] });

  // The assets the app shell addresses by name are also offered by id, which addresses fixed bytes
  // the browser may cache for good. Names resolve to the asset the asset endpoint serves for them,
  // limited to app-level assets because the icon registry and the logo apply to the whole app.
  const namedAssets = Object.values(persistedApp.definition.icons ?? {}).map(({ asset }) => asset);
  if (persistedApp.definition.layout?.logo?.position === 'navbar') {
    namedAssets.push(persistedApp.definition.layout.logo.asset || 'logo');
  }
  const assets = namedAssets.length
    ? await Asset.findAll({
        attributes: ['id', 'name'],
        where: {
          name: namedAssets,
          GroupId: null,
          ...(persistedApp.demoMode ? { seed: false, ephemeral: true } : {}),
        },
      })
    : [];

  const { sentryDsn, sentryEnvironment } = await getAppSentryClientSettings(
    persistedApp.id,
    hostname,
  );

  const staticAssets = await Asset.findAll({
    attributes: ['name'],
    where: {
      name: { [Op.not]: null },
      seed: true,
      ResourceId: null,
      AppMemberId: null,
      GroupId: null,
    },
  });

  const [digest, script] = createUtilsSettings(
    {
      apiUrl: host,
      staticAssets: staticAssets.map(({ name }) => name),
      appControllerCode: persistedApp.controllerCode,
      appControllerImplementations: persistedApp.controllerImplementations,
      assetIds: Object.fromEntries(assets.map(({ id, name }) => [name, id])),
      blockManifests: (blockManifests ?? []).map((blockManifest) => {
        const fileUrls = blockFileUrls[`${blockManifest.name}@${blockManifest.version}`];
        return fileUrls ? { ...blockManifest, fileUrls } : blockManifest;
      }),
      bulmaVersion,
      id: persistedApp.id,
      languages,
      logins: [
        ...appOAuth2Secrets.map(({ icon, id, name }) => ({
          icon,
          id,
          name,
          type: 'oauth2',
        })),
        ...appSamlSecrets.map(({ icon, id, name }) => ({
          icon,
          id,
          name,
          type: 'saml',
        })),
      ],
      vapidPublicKey: persistedApp.vapidPublicKey,
      definition: sanitizeAppDefinitionForPublicSettings(
        persistedApp.definition,
        app.showAppDefinition,
      ),
      snapshotId: latestSnapshot?.id,
      demoMode: persistedApp.demoMode,
      showAppsembleLogin: !login?.locked && (persistedApp.showAppsembleLogin ?? false),
      displayAppMemberName: persistedApp.displayAppMemberName ?? false,
      displayInstallationPrompt: persistedApp.displayInstallationPrompt ?? false,
      showAppsembleOAuth2Login: !login?.locked && (persistedApp.showAppsembleOAuth2Login ?? true),
      enableSelfRegistration: persistedApp.enableSelfRegistration ?? true,
      showDemoLogin: persistedApp.demoMode ?? false,
      totp: persistedApp.totp ?? 'disabled',
      passwordToken: getAppPasswordToken(context, persistedApp),
      sentryDsn,
      sentryEnvironment,
      appUpdated: persistedApp.updated.toISOString(),
      e2e: process.env.E2E,
      uploadChunkSize: argv.uploadChunkSize,
      supportedLanguages: persistedApp.supportedLanguages ?? [
        app.definition.defaultLanguage ?? defaultLocale,
      ],
    },
    Boolean(app.metaPixelID) || Boolean(app.msClarityID) ? nonce : undefined,
    [
      ...(app.googleAnalyticsID ? createGtagCode(app.googleAnalyticsID) : []),
      ...(app.metaPixelID ? createMetaPixelCode(app.metaPixelID) : []),
      ...(app.msClarityID ? createMSClarityCode(app.msClarityID) : []),
    ],
  );
  return [digest, script, sentryDsn];
}
