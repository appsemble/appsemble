import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';

import {
  baseTheme,
  hexColor,
  normalized,
  themeVariableValue,
  type Theme as ThemeType,
} from '@appsemble/lang-sdk';
import { bulmaVersion, logger, type Options } from '@appsemble/node-utils';
import { type Context, type Middleware } from 'koa';
import { compileString } from 'sass';
import stripBom from 'strip-bom';

import { createVariablesCss, processStyle } from '../../../themeStyle.js';

const require = createRequire(import.meta.url);

// The theme stylesheet imports Bulma from here.
const bulmaLoadPath = dirname(dirname(require.resolve('bulma/bulma.sass')));
const themeURL = pathToFileURL(require.resolve('@appsemble/utils/theme.scss'));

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

    const colors = [
      theme.primaryColor,
      theme.linkColor,
      theme.successColor,
      theme.infoColor,
      theme.warningColor,
      theme.dangerColor,
      theme.themeColor,
      theme.splashColor,
    ];
    if (!colors.every((color) => hexColor.test(color!))) {
      ctx.throw(400, 'Invalid theme colors');
      return;
    }
    if (
      !['google', 'custom'].includes(theme.fontSource) ||
      !['google', 'custom', ''].includes(theme.displayFontSource)
    ) {
      ctx.throw(400, 'Invalid font source');
      return;
    }

    const result = await getTheme({ theme });

    let css = result?.css;

    if (!css) {
      css = stripBom(
        compileString(`${processStyle(theme)}@import "${themeURL}";`, {
          loadPaths: [bulmaLoadPath],
          style: 'compressed',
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
      );
      css += createVariablesCss(JSON.parse(variables));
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
