import { createHash, randomBytes } from 'node:crypto';

import { getAppBlocks, type IdentifiableBlock } from '@appsemble/lang-sdk';
import { type App } from '@appsemble/types';
import { createThemeURL, defaultLocale, detectLocale, mergeThemes } from '@appsemble/utils';
import { type Context, type Middleware } from 'koa';

import { organizationBlocklist } from '../../../organizationBlocklist.js';
import { makeCSP, render } from '../../../render.js';
import { bulmaVersion, faVersion } from '../../../versions.js';
import { type AppServingCache, type AppServingCacheStatus, type Options } from '../../types.js';

export const bulmaURL = `/bulma/${bulmaVersion}/bulma.min.css`;
export const faURL = `/fa/${faVersion}/css/all.min.css`;

interface CachedSettings {
  settingsHash: string;
  settings: string;
  sentryDsn?: string;
}

function hash(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('base64url');
}

function getAppUpdated(app: App): string {
  return app.$updated ?? '';
}

function getAppSnapshotId(app: App): number | string {
  return app.version ?? 'none';
}

function getSettingsCacheKey({
  app,
  host,
  hostname,
  identifiableBlocks,
  languages,
}: {
  app: App;
  host: string;
  hostname: string;
  identifiableBlocks: IdentifiableBlock[];
  languages: string[];
}): string {
  const blocks = identifiableBlocks
    .map(({ type, version }) => ({ type, version }))
    .sort((a, b) => a.type.localeCompare(b.type) || a.version.localeCompare(b.version));

  return [
    'app-settings',
    app.id,
    getAppUpdated(app),
    getAppSnapshotId(app),
    bulmaVersion,
    hash({ host, hostname }),
    hash(languages),
    hash(blocks),
  ].join(':');
}

function getMessagesCacheKey({ app }: { app: App }): string {
  return ['app-messages', app.id, getAppUpdated(app)].join(':');
}

async function getCachedValue<T>(
  cache: AppServingCache | undefined,
  key: string,
  fallback: () => Promise<T>,
): Promise<[value: T, status: AppServingCacheStatus]> {
  if (!cache) {
    return [await fallback(), 'disabled'];
  }

  const cached = await cache.get<T>(key);
  if (cached.status === 'hit') {
    return [cached.value as T, 'hit'];
  }

  const value = await fallback();
  if (cached.status === 'miss') {
    const setStatus = await cache.set(key, value);
    return [value, setStatus === 'error' ? 'error' : 'miss'];
  }

  return [value, cached.status];
}

export function createIndexHandler(options: Options): Middleware {
  return async (ctx: Context) => {
    const {
      appServingCache,
      createSettings,
      getApp,
      getAppDetails,
      getAppMessages,
      getAppUrl,
      getCsp,
      getHost,
    } = options;
    const { hostname, path } = ctx;
    const host = getHost({ context: ctx });
    // Prevent mime-type sniffing,
    // Visit https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/X-Content-Type-Options to know more.
    ctx.set('x-content-type-options', 'nosniff');
    // Less strict due to the OAuth mechanism
    // Visit https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Referrer-Policy to know more.
    ctx.set('Referrer-Policy', 'strict-origin-when-cross-origin');

    // Most of the fields here are used either directly or indirectly that's why no attributes query
    const app = await getApp({ context: ctx });

    if (!app) {
      const { appPath, organizationId } = await getAppDetails({ context: ctx });

      if (organizationId && !appPath) {
        return ctx.redirect(
          organizationBlocklist.includes(organizationId)
            ? host
            : String(new URL(`/organizations/${organizationId}`, host)),
        );
      }
      ctx.status = 404;
      return render(ctx, 'app/error.html', {
        bulmaURL,
        faURL,
        message: 'The app you are looking for could not be found.',
      });
    }

    const appUrl = await getAppUrl({ app, context: ctx });

    if (appUrl.hostname !== hostname) {
      const redirectUrl = new URL(path, appUrl);
      redirectUrl.search = ctx.search;
      ctx.redirect(String(redirectUrl));
      return;
    }

    const defaultLanguage = app.definition.defaultLanguage || defaultLocale;
    const [appMessages, messagesCacheStatus] = await getCachedValue(
      appServingCache,
      getMessagesCacheKey({ app }),
      () => getAppMessages({ app, context: ctx }),
    );
    ctx.set('X-Appsemble-Messages-Cache', messagesCacheStatus);

    const languages = [
      ...new Set([...appMessages.map(({ language }) => language), defaultLanguage]),
    ].sort();

    const identifiableBlocks = getAppBlocks(app.definition);

    const nonce = randomBytes(16).toString('base64');

    const [cachedSettings, settingsCacheStatus] = await getCachedValue<CachedSettings>(
      // The settings of a password protected app hold the password token of the visitor.
      app.passwordProtected ? undefined : appServingCache,
      getSettingsCacheKey({ app, host, hostname, identifiableBlocks, languages }),
      async () => {
        const [digest, script, dsn] = await createSettings({
          context: ctx,
          app,
          host,
          hostname,
          identifiableBlocks,
          languages,
          nonce,
        });
        return { settingsHash: digest, settings: script, sentryDsn: dsn };
      },
    );
    ctx.set('X-Appsemble-Settings-Cache', settingsCacheStatus);
    const { sentryDsn, settings, settingsHash } = cachedSettings;

    const csp = getCsp({ app, settingsHash, hostname, host, nonce, sentryDsn });
    ctx.set('Content-Security-Policy', makeCSP(csp));

    const updated = app.$updated ? new Date(app.$updated) : new Date();

    const mergedTheme = mergeThemes(app.definition.theme ?? {});
    let fontURL;
    if (mergedTheme.font.source === 'google') {
      fontURL = new URL('https://fonts.googleapis.com/css');
      fontURL.searchParams.set('display', 'swap');
      fontURL.searchParams.set('family', mergedTheme.font.family);
    }

    // The app fetches its messages only after its script has loaded, so start that request from the
    // HTML. The language follows the order in which the app picks it, except for a preference the
    // app member saved in local storage, which the server cannot see.
    const [, pathLanguage] = path.split('/');
    const messagesLanguage = languages.includes(pathLanguage)
      ? pathLanguage
      : detectLocale(languages, ctx.acceptsLanguages()) || defaultLanguage;

    return render(ctx, 'app/index.html', {
      app,
      noIndex: app.visibility !== 'public',
      appUrl: String(appUrl),
      host,
      locale: defaultLanguage,
      locales: languages.filter((lang) => lang !== defaultLanguage),
      bulmaURL: createThemeURL(mergedTheme, bulmaVersion),
      fontURL,
      faURL,
      // A preload cannot send the password token, and the browser would hand its refusal to the app.
      messagesURL: app.passwordProtected
        ? undefined
        : `${host}/api/apps/${app.id}/messages/${messagesLanguage}`,
      nonce,
      settings,
      themeColor: app.definition.theme?.themeColor || '#ffffff',
      appUpdated: updated.toISOString(),
    });
  };
}
