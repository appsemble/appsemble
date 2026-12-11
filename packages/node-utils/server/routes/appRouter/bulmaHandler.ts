import { createRequire } from 'node:module';

import {
  baseTheme,
  normalized,
  themeVariableValue,
  type Theme as ThemeType,
} from '@appsemble/lang-sdk';
import { bulmaVersion, logger, type Options } from '@appsemble/node-utils';
import { type Context, type Middleware } from 'koa';
import { renderSync } from 'sass';
import stripBom from 'strip-bom';

const require = createRequire(import.meta.url);

const bulmaPath = require.resolve('bulma/bulma.sass').replaceAll('\\', '/');
const functionPath = require.resolve('bulma/sass/utilities/functions.sass').replaceAll('\\', '/');
// Sass inlines a CSS file when it is imported without its extension.
const formControlsPath = require
  .resolve('@appsemble/utils/form-controls.css')
  .replaceAll('\\', '/')
  .replace(/\.css$/, '');

interface QueryParamTheme extends Omit<Partial<ThemeType>, 'displayFont' | 'font' | 'variables'> {
  fontFamily?: string;
  fontSource?: string;
  displayFontFamily?: string;
  displayFontSource?: string;
}

function createGoogleFontsImport(family: string): string {
  const url = new URL('https://fonts.googleapis.com/css');
  url.searchParams.set('display', 'swap');
  url.searchParams.set('family', family);
  return `@import url(${url});`;
}

function getQueryParameter<T>(value: T | T[]): T {
  return Array.isArray(value) ? value[0] : value;
}

/**
 * Parse and validate the `variables` query parameter into canonical JSON with sorted keys.
 *
 * The canonical form makes equal variable maps hit the same cached theme.
 *
 * @param raw The raw query parameter value.
 * @returns The canonical JSON string, or `null` when the parameter is invalid.
 */
function parseVariables(raw: string | undefined): string | null {
  if (!raw) {
    return '{}';
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed == null || Array.isArray(parsed)) {
    return null;
  }
  const entries = Object.entries(parsed);
  if (
    // App, page and block themes can each declare 32 variables.
    entries.length > 3 * 32 ||
    entries.some(
      ([name, value]) =>
        name.length > 40 ||
        !normalized.test(name) ||
        typeof value !== 'string' ||
        value.length > 128 ||
        !themeVariableValue.test(value),
    )
  ) {
    return null;
  }
  return JSON.stringify(parsed, Object.keys(parsed).sort());
}

/**
 * Process SASS styles based on given parameters.
 *
 * @param theme The theme object to turn into a SASS file.
 * @returns SASS string containing the base Appsemble style augmented by user parameters.
 */
function processStyle(theme: QueryParamTheme): string {
  const fontSource = theme.fontSource || baseTheme.font.source;
  const fontFamily = theme.fontFamily || baseTheme.font.family;
  const displayFontFamily = theme.displayFontFamily || fontFamily;
  const displayFontSource = theme.displayFontSource || baseTheme.font.source;
  const googleFontFamilies = new Set<string>();
  if (fontSource === 'google') {
    googleFontFamilies.add(fontFamily);
  }
  if (theme.displayFontFamily && displayFontSource === 'google') {
    googleFontFamilies.add(theme.displayFontFamily);
  }
  const googleFontsImports = [...googleFontFamilies].map(createGoogleFontsImport).join('\n    ');

  return `
    @charset "utf-8";
    ${googleFontsImports}
    $family-sans-serif: '${fontFamily}', sans-serif !default;
    $primary: ${theme.primaryColor || baseTheme.primaryColor};
    $link: ${theme.linkColor || baseTheme.linkColor};
    $info: ${theme.infoColor || baseTheme.infoColor};
    $success: ${theme.successColor || baseTheme.successColor};
    $warning: ${theme.warningColor || baseTheme.warningColor};
    $danger: ${theme.dangerColor || baseTheme.dangerColor};
    $themeColor: ${theme.themeColor || baseTheme.themeColor};
    $splashColor: ${theme.splashColor || baseTheme.splashColor};

    @import "${functionPath}";
    $themeColor-invert: findColorInvert($themeColor);
    $splashColor-invert: findColorInvert($splashColor);

    @import "${bulmaPath}";
    @import "${formControlsPath}";
    // Syntax: https://sass-lang.com/documentation/breaking-changes/css-vars
    :root,
    :host {
      --primary-color: #{$primary};
      --link-color: #{$link};
      --success-color: #{$success};
      --info-color: #{$info};
      --warning-color: #{$warning};
      --danger-color: #{$danger};
      --theme-color: #{$themeColor};
      --splash-color: #{$splashColor};
      --primary-color-invert: #{$primary-invert};
      --link-color-invert: #{$link-invert};
      --success-color-invert: #{$success-invert};
      --info-color-invert: #{$info-invert};
      --warning-color-invert: #{$warning-invert};
      --danger-color-invert: #{$danger-invert};
      --theme-color-invert: #{$themeColor-invert};
      --splash-color-invert: #{$splashColor-invert};
      --font-family: '${fontFamily}', sans-serif;
      --font-family-display: '${displayFontFamily}', sans-serif;
    }`;
}

export function createBulmaHandler({ createTheme, getTheme }: Options): Middleware {
  return async (ctx: Context) => {
    const { query } = ctx;

    const variables = parseVariables(getQueryParameter(query.variables) as string | undefined);
    if (variables == null) {
      ctx.throw(400, 'Invalid theme variables');
      return;
    }

    const theme: Omit<Partial<ThemeType>, 'displayFont' | 'font' | 'variables'> & {
      bulmaVersion: string;
      displayFontFamily: string;
      displayFontSource: string;
      fontFamily: string;
      fontSource: string;
      variables: string;
    } = {
      bulmaVersion,
      variables,
      primaryColor: (getQueryParameter(query.primaryColor) || baseTheme.primaryColor).toLowerCase(),
      linkColor: (getQueryParameter(query.linkColor) || baseTheme.linkColor).toLowerCase(),
      successColor: (getQueryParameter(query.successColor) || baseTheme.successColor).toLowerCase(),
      infoColor: (getQueryParameter(query.infoColor) || baseTheme.infoColor).toLowerCase(),
      warningColor: (getQueryParameter(query.warningColor) || baseTheme.warningColor).toLowerCase(),
      dangerColor: (getQueryParameter(query.dangerColor) || baseTheme.dangerColor).toLowerCase(),
      themeColor: (getQueryParameter(query.themeColor) || baseTheme.themeColor).toLowerCase(),
      splashColor: (getQueryParameter(query.splashColor) || baseTheme.splashColor).toLowerCase(),
      fontFamily: getQueryParameter(query.fontFamily) || baseTheme.font.family,
      // @ts-expect-error 2322 null is not assignable to type (strictNullChecks)
      fontSource: getQueryParameter(query.fontSource) || baseTheme.font.source,
      displayFontFamily: getQueryParameter(query.displayFontFamily) || '',
      // A display family without a source is a google font, the same default `mergeThemes` applies,
      // so both spellings of the same theme resolve to one cache entry.
      // @ts-expect-error 2322 null is not assignable to type (strictNullChecks)
      displayFontSource:
        getQueryParameter(query.displayFontSource) ||
        (getQueryParameter(query.displayFontFamily) ? baseTheme.font.source : ''),
    };

    const result = await getTheme({ theme });

    let css = result?.css;

    if (!css) {
      css = stripBom(
        String(
          renderSync({
            data: processStyle(theme),
            outputStyle: 'compressed',
            logger: {
              debug(message) {
                logger.silly(message);
              },
              warn(message, { deprecation }) {
                if (!deprecation) {
                  logger.verbose(message);
                }
              },
            },
          }).css,
        ),
      );
      const variableEntries = Object.entries(JSON.parse(variables) as Record<string, string>);
      if (variableEntries.length) {
        // Emitted after the SASS compile, so values are never parsed as SASS.
        css += `:root{${variableEntries.map(([name, value]) => `--${name}:${value}`).join(';')}}`;
      }
    }

    ctx.body = css;
    ctx.type = 'text/css';
    // A URL of other stylesheet sources, as requested during a rolling deploy, must not keep this CSS.
    ctx.set(
      'Cache-Control',
      ctx.path.startsWith(`/bulma/${bulmaVersion}/`) ? 'max-age=31536000,immutable' : 'no-store',
    );

    if (!result) {
      // This is not awaited on purpose.
      createTheme({ ...theme, css });
    }
  };
}
