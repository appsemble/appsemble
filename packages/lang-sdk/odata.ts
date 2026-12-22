import { defaultParser, type Token } from '@odata/parser';

export enum Edm {
  null = 'null',
  Boolean = 'Edm.Boolean',
  Byte = 'Edm.Byte',
  Date = 'Edm.Date',
  DateTimeOffset = 'Edm.DateTimeOffset',
  Decimal = 'Edm.Decimal',
  Double = 'Edm.Double',
  Guid = 'Edm.Guid',
  Int16 = 'Edm.Int16',
  Int32 = 'Edm.Int32',
  Int64 = 'Edm.Int64',
  SByte = 'Edm.SByte',
  Single = 'Edm.Single',
  String = 'Edm.String',
}

export function processLiteral(token: Token): Date | boolean | number | string | null {
  switch (token.value) {
    case Edm.Boolean:
      return token.raw === 'true';
    case Edm.String:
      return JSON.parse(`"${token.raw.slice(1, -1).replaceAll('"', '\\"').replaceAll("''", "'")}"`);
    case Edm.Byte:
    case Edm.Decimal:
    case Edm.Double:
    case Edm.Int16:
    case Edm.Int32:
    case Edm.Int64:
    case Edm.SByte:
    case Edm.Single: {
      const value = Number(token.raw);
      if (!Number.isFinite(value)) {
        throw new TypeError(`${token.position}: Invalid numeric literal: ${token.raw}`);
      }
      return value;
    }
    case Edm.Date:
    case Edm.DateTimeOffset: {
      const value = new Date(token.raw);
      const calendar = token.raw.slice(0, 10);
      const date = new Date(calendar);
      if (
        Number.isNaN(value.getTime()) ||
        Number.isNaN(date.getTime()) ||
        date.toISOString().slice(0, 10) !== calendar
      ) {
        throw new TypeError(`${token.position}: Invalid date literal: ${token.raw}`);
      }
      return value;
    }
    case Edm.Guid:
      return token.raw;
    case Edm.null:
      return null;
    default:
      throw new TypeError(`${token.position}: Unhandled OData literal type: ${token.value}`);
  }
}

/**
 * Text in a filter, which may hold anything, or the name of resource metadata.
 */
const metadataPattern =
  /'(?:[^']|'')*'|\B\$(?:(created|updated|clonable|seed|ephemeral)|(author|group)\/id)\b/g;

/**
 * Parse the `$filter` of a resource query.
 *
 * The parser does not support names that start with `$`, so the filter names the metadata of a
 * resource, such as `$created`, as `__created__`.
 *
 * @param filter The filter to parse.
 * @returns The syntax tree of the filter.
 */
export function parseResourceFilter(filter: string): Token {
  return defaultParser.filter(
    filter.replaceAll(metadataPattern, (match, property?: string, relation?: string) =>
      property || relation ? `__${property ?? relation}__` : match,
    ),
  );
}

/**
 * A property name or a slash-separated path of property names.
 */
const orderbyNamePattern = /^[\p{L}\p{N}_-]+(?:\/[\p{L}\p{N}_-]+)*$/u;

/**
 * Parse the `$orderby` of a query.
 *
 * @param orderby The names to sort by, separated by commas, each optionally followed by a
 *   direction. Resource metadata, such as `$created`, is returned as `__created__`.
 * @returns The names to sort by with their direction, in order of precedence.
 */
export function parseOrderby(
  orderby: string | null | undefined,
): { direction: 'ASC' | 'DESC'; name: string }[] {
  return (orderby ?? '')
    .replaceAll(/(^|\B)\$(created|updated)(\b|$)/g, '__$2__')
    .split(',')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [name, direction] = line.split(' ');
      if (!orderbyNamePattern.test(name)) {
        throw new Error(`Invalid $orderby property: ${name}`);
      }
      return { name, direction: direction?.toUpperCase() === 'DESC' ? 'DESC' : 'ASC' };
    });
}
