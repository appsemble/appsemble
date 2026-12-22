import {
  Edm,
  parseOrderby,
  parseResourceFilter,
  processLiteral,
  uuidPattern,
} from '@appsemble/lang-sdk';
import { type Token, TokenType } from '@odata/parser';

import { type OfflineResource } from './store.js';

/**
 * Whether a resource matches a filter, or null if that is unknown.
 *
 * As in SQL, comparing a missing value or a value of another type is unknown, and so is its
 * negation. A resource only matches a filter if the result is true.
 */
type Condition = (resource: OfflineResource) => boolean | null;

type Text = (resource: OfflineResource) => string | null;

const comparisons = new Map<TokenType, (order: number) => boolean>([
  [TokenType.EqualsExpression, (order) => order === 0],
  [TokenType.NotEqualsExpression, (order) => order !== 0],
  [TokenType.LesserThanExpression, (order) => order < 0],
  [TokenType.LesserOrEqualsExpression, (order) => order <= 0],
  [TokenType.GreaterThanExpression, (order) => order > 0],
  [TokenType.GreaterOrEqualsExpression, (order) => order >= 0],
]);

const textFunctions = new Map<string, (text: string) => string>([
  ['tolower', (text) => text.toLowerCase()],
  ['toupper', (text) => text.toUpperCase()],
]);

const textConditions = new Map<string, (text: string, search: string) => boolean>([
  ['contains', (text, search) => text.includes(search)],
  ['endswith', (text, search) => text.endsWith(search)],
  ['startswith', (text, search) => text.startsWith(search)],
]);

const isoDatePattern = /^(\d{4}-\d{2}-\d{2})(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(Z|[+-]\d{2}:\d{2})?)?$/;

function unsupported(expression: string): never {
  throw new Error(`${expression} is not supported for offline resources`);
}

/**
 * Get a function that reads a property of a resource by its name in a query.
 *
 * @param name The name of the property. Resource metadata is named as `__created__`.
 * @returns A function to read the property.
 */
function getProperty(name: string): (resource: OfflineResource) => unknown {
  switch (name) {
    case 'id':
      return ({ id }) => id;
    case '__created__':
      return ({ created }) => created;
    case '__updated__':
      return ({ updated }) => updated;
    default:
      if (name.includes('/') || /^__\w+__$/.test(name)) {
        unsupported(name.replace(/^__(\w+)__$/, '$$$1'));
      }
      return ({ data }) => (Object.hasOwn(data, name) ? data[name] : undefined);
  }
}

function toText(value: unknown): string | null {
  if (value == null) {
    return null;
  }
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

/**
 * Get the point in time of an ISO 8601 date.
 *
 * @param value The value to convert.
 * @returns The time in milliseconds, or null if the value is not an existing date.
 */
function toTime(value: unknown): number | null {
  if (typeof value !== 'string') {
    return null;
  }
  const [, day, offset] = isoDatePattern.exec(value) ?? [];
  const start = new Date(day);
  // The Date constructor accepts days past the end of a month.
  if (Number.isNaN(start.getTime()) || !start.toISOString().startsWith(day)) {
    return null;
  }
  const time = Date.parse(value === day || offset ? value : `${value}Z`);
  return Number.isNaN(time) ? null : time;
}

function compileText(token: Token): Text {
  if (token.type === TokenType.FirstMemberExpression) {
    const read = getProperty(token.raw);
    return (resource) => toText(read(resource));
  }
  if (token.type === TokenType.MethodCallExpression) {
    const { method, parameters } = token.value as { method: string; parameters: Token[] };
    const convert = textFunctions.get(method);
    if (convert && parameters.length === 1) {
      const read = compileText(parameters[0]);
      return (resource) => {
        const text = read(resource);
        return text == null ? null : convert(text);
      };
    }
  }
  return unsupported(token.raw);
}

function unwrapParentheses(token: Token): Token {
  let operand = token;
  while (operand.type === TokenType.ParenExpression) {
    operand = operand.value;
  }
  return operand;
}

function compileComparison(token: Token, collator: Intl.Collator): Condition {
  const matches = comparisons.get(token.type)!;
  const left = unwrapParentheses(token.value.left);
  const right = unwrapParentheses(token.value.right);
  const swapped = left.type === TokenType.Literal;
  const [operand, literalToken] = swapped ? [right, left] : [left, right];
  if (literalToken.type !== TokenType.Literal) {
    unsupported(token.raw);
  }

  /**
   * @param read A function to read the value from a resource, null if it has no comparable value.
   * @param compare A function to order the value relative to the literal.
   */
  const compile =
    <T>(read: (resource: OfflineResource) => T | null, compare: (value: T) => number): Condition =>
    (resource) => {
      const value = read(resource);
      return value == null ? null : matches(swapped ? -compare(value) : compare(value));
    };

  const literal = processLiteral(literalToken);
  if (operand.type === TokenType.FirstMemberExpression && operand.raw === 'id') {
    if (typeof literal === 'string' && uuidPattern.test(literal)) {
      const uuid = literal.toLowerCase();
      // UUIDs compare by their byte values on the server.
      return compile(
        ({ id }) => id,
        (id) => (id === uuid ? 0 : id < uuid ? -1 : 1),
      );
    }
    return () => token.type === TokenType.NotEqualsExpression;
  }
  if (typeof literal === 'string' && !/^__\w+__$/.test(operand.raw)) {
    return compile(compileText(operand), (text) =>
      text === literal ? 0 : collator.compare(text, literal) || 1,
    );
  }

  if (operand.type !== TokenType.FirstMemberExpression) {
    unsupported(token.raw);
  }
  const read = getProperty(operand.raw);
  if (literal == null) {
    if (token.type === TokenType.EqualsExpression) {
      return (resource) => read(resource) == null;
    }
    if (token.type === TokenType.NotEqualsExpression) {
      return (resource) => read(resource) != null;
    }
    return () => null;
  }
  if (typeof literal === 'number' || typeof literal === 'boolean') {
    return compile(
      (resource) => {
        const value = read(resource);
        return typeof value === typeof literal ? Number(value) : null;
      },
      (value) => value - Number(literal),
    );
  }
  const time = toTime(literal instanceof Date ? literal.toISOString() : literal);
  if (time == null) {
    unsupported(token.raw);
  }
  return compile(
    (resource) => toTime(read(resource)),
    (value) => value - time!,
  );
}

function compileFilter(token: Token, collator: Intl.Collator): Condition {
  switch (token.type) {
    case TokenType.BoolParenExpression:
    case TokenType.CommonExpression:
    case TokenType.ParenExpression:
      return compileFilter(token.value, collator);

    case TokenType.NotExpression: {
      const condition = compileFilter(token.value, collator);
      return (resource) => {
        const result = condition(resource);
        return result == null ? null : !result;
      };
    }

    case TokenType.AndExpression:
    case TokenType.OrExpression: {
      const left = compileFilter(token.value.left, collator);
      const right = compileFilter(token.value.right, collator);
      // The result that decides the expression, whatever the other operand is.
      const decisive = token.type === TokenType.OrExpression;
      return (resource) => {
        const results = new Set([left(resource), right(resource)]);
        if (results.has(decisive)) {
          return decisive;
        }
        return results.has(null) ? null : !decisive;
      };
    }

    case TokenType.MethodCallExpression: {
      const { method, parameters } = token.value as { method: string; parameters: Token[] };
      const condition = textConditions.get(method);
      if (!condition || parameters.length !== 2 || parameters[1].value !== Edm.String) {
        return unsupported(token.raw);
      }
      const read = compileText(parameters[0]);
      const search = processLiteral(parameters[1]) as string;
      return (resource) => {
        const text = read(resource);
        return text == null ? null : condition(text, search);
      };
    }

    default:
      return comparisons.has(token.type)
        ? compileComparison(token, collator)
        : unsupported(token.raw);
  }
}

/**
 * Get the place of a type of value in the order PostgreSQL uses, from `null` to a missing value.
 *
 * @param value The value to get the place of.
 * @returns The place of the type.
 */
function getRank(value: unknown): number {
  if (typeof value === 'object' && !value) {
    return -1;
  }
  return ['string', 'number', 'boolean', 'object', 'undefined'].indexOf(typeof value);
}

function compareValues(a: unknown, b: unknown, collator: Intl.Collator): number {
  const rank = getRank(a);
  if (rank !== getRank(b)) {
    return rank - getRank(b);
  }
  return typeof a === 'number' || typeof a === 'boolean'
    ? Number(a) - Number(b)
    : collator.compare(toText(a) ?? '', toText(b) ?? '');
}

function compileOrder(
  orderby: string | null,
  collator: Intl.Collator,
): (a: OfflineResource, b: OfflineResource) => number {
  const orders = parseOrderby(orderby).map(({ direction, name }) => ({
    // The server numbers resources in the order they are created.
    read: getProperty(name === 'id' ? '__created__' : name),
    sign: direction === 'DESC' ? -1 : 1,
  }));
  return (a, b) => {
    for (const { read, sign } of orders) {
      const order = compareValues(read(a), read(b), collator);
      if (order) {
        return order * sign;
      }
    }
    return Date.parse(a.created) - Date.parse(b.created) || (a.id < b.id ? -1 : 1);
  };
}

function parseCount(value: string | null, name: string): number | undefined {
  if (value == null) {
    return;
  }
  if (!/^\d+$/.test(value)) {
    throw new Error(`${name} must be a positive integer`);
  }
  return Number(value);
}

/**
 * Get the resources that match the `$filter` of a query.
 *
 * @param resources The resources to filter.
 * @param params The query parameters.
 * @param language The language that determines the order of text.
 * @returns The matching resources.
 */
export function filterResources(
  resources: OfflineResource[],
  params: URLSearchParams,
  language: string,
): OfflineResource[] {
  const filter = params.get('$filter');
  if (!filter) {
    return resources;
  }
  const condition = compileFilter(parseResourceFilter(filter), new Intl.Collator(language));
  return resources.filter((resource) => condition(resource));
}

/**
 * Get the resources that match a query.
 *
 * @param resources The resources to query.
 * @param params The query parameters. `$filter`, `$orderby`, `$skip` and `$top` are used.
 * @param language The language that determines the order of text.
 * @returns The matching resources in the requested order.
 */
export function queryResources(
  resources: OfflineResource[],
  params: URLSearchParams,
  language: string,
): OfflineResource[] {
  const skip = parseCount(params.get('$skip'), '$skip') ?? 0;
  const top = parseCount(params.get('$top'), '$top') ?? Number.POSITIVE_INFINITY;
  const order = compileOrder(params.get('$orderby'), new Intl.Collator(language));
  return [...filterResources(resources, params, language)].sort(order).slice(skip, skip + top);
}
