import { baseTheme, iterApp, type Theme } from '@appsemble/lang-sdk';
import { type ContentSecurityPolicy, type GetCspParams } from '@appsemble/node-utils';

import { App } from '../models/index.js';
import { getBlockAssetPublicOrigin } from '../utils/blockAssets.js';
import { getAppSentryClientSettings } from '../utils/sentry.js';

function usesGoogleFont(theme: Partial<Theme> | undefined): boolean {
  return [theme?.font, theme?.displayFont].some(
    (font) => font != null && (font.source ?? baseTheme.font.source) === 'google',
  );
}

function getCustomDirectiveSources(app: GetCspParams['app'], directive: string): string[] {
  return app.definition.contentSecurityPolicy?.[directive] ?? [];
}

export async function getCsp({
  app,
  host,
  hostname,
  nonce,
  settingsHash,
}: GetCspParams): Promise<ContentSecurityPolicy> {
  const { reportUri, sentryOrigin } = await getAppSentryClientSettings(
    (await App.findByPk(app.id, {
      attributes: ['OrganizationId', 'sentryDsn', 'sentryEnvironment'],
    }))!,
    hostname,
  );

  const hasStrictContentSecurityPolicy = Boolean(app.definition.contentSecurityPolicy);
  // Page and block themes are merged over the app theme, so each of them can load a google font.
  const usesGoogleFonts =
    app.definition.theme?.font == null ||
    usesGoogleFont(app.definition.theme) ||
    iterApp(app.definition, {
      onPage: (page) => usesGoogleFont(page.theme),
      onBlock: (block) => usesGoogleFont(block.theme),
    });
  const objectSrc = getCustomDirectiveSources(app, 'object-src');
  const requiresDynamicScripts = Boolean(app.msClarityID) || Boolean(app.metaPixelID);
  const blockAssetsOrigin = getBlockAssetPublicOrigin() ?? false;

  const scriptSrc: (string | false)[] = requiresDynamicScripts
    ? [
        "'self'",
        "'unsafe-inline'",
        blockAssetsOrigin,
        app.googleAnalyticsID ? 'https://www.googletagmanager.com' : false,
        app.metaPixelID ? 'https://connect.facebook.net' : false,
        app.msClarityID ? 'https://www.clarity.ms' : false,
        app.msClarityID ? 'https://clarity.ms' : false,
        app.msClarityID ? 'https://scripts.clarity.ms' : false,
        ...getCustomDirectiveSources(app, 'script-src'),
        process.env.NODE_ENV !== 'production' && "'unsafe-eval'",
      ]
    : [
        "'self'",
        `'nonce-${nonce}'`,
        settingsHash,
        blockAssetsOrigin,
        app.googleAnalyticsID ? 'https://www.googletagmanager.com' : false,
        ...getCustomDirectiveSources(app, 'script-src'),
        process.env.NODE_ENV !== 'production' && "'unsafe-eval'",
      ];

  return {
    'report-uri': [reportUri ?? false],
    'connect-src': hasStrictContentSecurityPolicy
      ? [
          "'self'",
          'blob:',
          'data:',
          host,
          blockAssetsOrigin,
          sentryOrigin ?? false,
          app.metaPixelID ? 'https://graph.facebook.com' : false,
          app.msClarityID ? 'https://www.clarity.ms' : false,
          app.msClarityID ? 'https://clarity.ms' : false,
          ...getCustomDirectiveSources(app, 'connect-src'),
        ]
      : [
          '*',
          'blob:',
          'data:',
          sentryOrigin ?? false,
          app.metaPixelID ? 'https://graph.facebook.com' : false,
          app.msClarityID ? 'https://www.clarity.ms' : false,
          app.msClarityID ? 'https://clarity.ms' : false,
        ],
    'default-src': ["'self'"],
    'worker-src': ["'self'", 'blob:', blockAssetsOrigin],
    'script-src': scriptSrc,
    'img-src': hasStrictContentSecurityPolicy
      ? [
          "'self'",
          'blob:',
          'data:',
          host,
          blockAssetsOrigin,
          app.metaPixelID ? 'https://www.facebook.com' : false,
          app.msClarityID ? 'https://www.clarity.ms' : false,
          app.msClarityID ? 'https://clarity.ms' : false,
          ...getCustomDirectiveSources(app, 'img-src'),
        ]
      : [
          '*',
          'blob:',
          'data:',
          host,
          blockAssetsOrigin,
          app.metaPixelID ? 'https://www.facebook.com' : false,
          app.msClarityID ? 'https://www.clarity.ms' : false,
          app.msClarityID ? 'https://clarity.ms' : false,
        ],
    'media-src': hasStrictContentSecurityPolicy
      ? [
          "'self'",
          'blob:',
          'data:',
          host,
          blockAssetsOrigin,
          ...getCustomDirectiveSources(app, 'media-src'),
        ]
      : ['*', 'blob:', 'data:', host, blockAssetsOrigin],
    // Unsafe-inline used in the restaurants app.
    'style-src': [
      "'self'",
      "'unsafe-inline'",
      blockAssetsOrigin,
      usesGoogleFonts ? 'https://fonts.googleapis.com' : false,
      ...getCustomDirectiveSources(app, 'style-src'),
    ],
    'font-src': hasStrictContentSecurityPolicy
      ? [
          "'self'",
          'data:',
          blockAssetsOrigin,
          usesGoogleFonts ? 'https://fonts.gstatic.com' : false,
          ...getCustomDirectiveSources(app, 'font-src'),
        ]
      : ['*', 'data:', blockAssetsOrigin],
    // Frames videos from vimeo and youtube in the `@appsemble/video` block, weseedo in
    // `@eindhoven/weseedo` block.
    'frame-src': [
      "'self'",
      'blob:',
      '*.vimeo.com',
      '*.youtube.com',
      '*.weseedo.nl',
      host,
      ...getCustomDirectiveSources(app, 'frame-src'),
    ],
    'object-src': hasStrictContentSecurityPolicy
      ? objectSrc.length
        ? objectSrc
        : ["'none'"]
      : ['*', 'data:', 'blob:', host],
    // Framed in the appsemble studio for a preview, hence `host` in frame-ancestors
    'frame-ancestors': [host],
    'base-uri': ["'self'"],
  };
}
