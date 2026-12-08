import { baseTheme, type Theme } from '@appsemble/lang-sdk';

export interface QueryParamTheme extends Omit<
  Partial<Theme>,
  'displayFont' | 'font' | 'variables'
> {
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

/**
 * Quote a value as a Sass string that keeps it as literal text.
 *
 * Double quotes, backslashes, control characters and `#` (which starts interpolation) are written as
 * CSS escapes.
 *
 * @param value The text to quote.
 * @returns The Sass string literal.
 */
function createSassString(value: string): string {
  return `"${value.replaceAll(/["#\\\p{Cc}]/gu, (char) => `\\${char.codePointAt(0)!.toString(16)} `)}"`;
}

/**
 * Create the Sass that sets the values of a theme for `@appsemble/utils/theme.scss`.
 *
 * @param theme The theme whose values to set.
 * @returns The Sass to compile before importing the theme stylesheet.
 */
export function processStyle(theme: QueryParamTheme): string {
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
    $font-family: ${createSassString(fontFamily)};
    $display-font-family: ${createSassString(displayFontFamily)};
    $primary: ${theme.primaryColor || baseTheme.primaryColor};
    $link: ${theme.linkColor || baseTheme.linkColor};
    $info: ${theme.infoColor || baseTheme.infoColor};
    $success: ${theme.successColor || baseTheme.successColor};
    $warning: ${theme.warningColor || baseTheme.warningColor};
    $danger: ${theme.dangerColor || baseTheme.dangerColor};
    $themeColor: ${theme.themeColor || baseTheme.themeColor};
    $splashColor: ${theme.splashColor || baseTheme.splashColor};
`;
}

/**
 * Create the rule that declares the custom variables of a theme.
 *
 * It is appended to the compiled stylesheet, so values are never parsed as Sass.
 *
 * @param variables The variable values by name, without the leading `--`.
 * @returns The CSS rule, or an empty string when there are no variables.
 */
export function createVariablesCss(variables: Record<string, string>): string {
  const entries = Object.entries(variables);
  return entries.length
    ? `:root,:host{${entries.map(([name, value]) => `--${name}:${value}`).join(';')}}`
    : '';
}
