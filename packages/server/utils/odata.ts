import { type ResourceDefinition } from '@appsemble/lang-sdk';
import { Edm, processLiteral } from '@appsemble/node-utils';
import { has, uuidPattern } from '@appsemble/utils';
import { defaultParser, type Token, TokenType } from '@odata/parser';
import { OpenAPIV3 } from 'openapi-types';
import {
  cast,
  col,
  fn,
  json,
  literal,
  Op,
  type Order,
  where,
  type WhereOptions,
  type WhereValue,
} from 'sequelize';
import {
  type Cast,
  type Col,
  type Fn,
  type Json,
  type Literal,
  type Where,
} from 'sequelize/types/utils';

import { getDB } from '../models/index.js';

import SchemaObject = OpenAPIV3.SchemaObject;

export type FieldType = 'boolean' | 'date' | 'integer' | 'number' | 'string';

/**
 * A function which accepts the name in the filter, and returns a name to replace it with.
 *
 * @param name The original name. This uses `/` as a separator.
 * @returns The new name to use instead.
 */
type Rename = (name: string) => string;

/**
 * A function which accepts the name in the filter, and returns a name to replace it with.
 *
 * @param name The original name. This uses `/` as a separator.
 * @param type The type of the field in the resource data.
 * @returns The new name to use instead.
 */
type RenameWithCasting = (name: string, type?: FieldType) => Literal | string;

const defaultRename: Rename = (name) => name;

const defaultRenameWithCasting: RenameWithCasting = (name) => name;

const comparisonOperators = new Map([
  [TokenType.EqualsExpression, '='],
  [TokenType.LesserOrEqualsExpression, '<='],
  [TokenType.LesserThanExpression, '<'],
  [TokenType.GreaterOrEqualsExpression, '>='],
  [TokenType.GreaterThanExpression, '>'],
  [TokenType.NotEqualsExpression, '!='],
]);

const operators = new Map([
  ...comparisonOperators,
  [TokenType.AddExpression, '+'],
  [TokenType.SubExpression, '-'],
  [TokenType.DivExpression, '/'],
  [TokenType.MulExpression, '*'],
  [TokenType.ModExpression, '%'],
]);

/**
 * OData literal types which may be used as the scalar value of a JSONB containment expression.
 *
 * `Edm.null` is excluded because containment cannot express a null/missing check. Dates are
 * excluded because one point in time has several text representations. GUIDs are excluded to keep
 * their text-based comparison semantics.
 */
const containmentLiteralTypes = new Set<unknown>([
  Edm.Boolean,
  Edm.Byte,
  Edm.Decimal,
  Edm.Double,
  Edm.Int16,
  Edm.Int32,
  Edm.Int64,
  Edm.SByte,
  Edm.Single,
  Edm.String,
]);

type MethodConverter = [Edm[], (...args: any[]) => Fn | Where];

function whereFunction(op: symbol): (haystack: any, needle: any) => Where {
  return (haystack, needle) => where(haystack, { [op]: needle });
}

function likeFunction(op: symbol): (haystack: any, needle: any) => Where {
  return (haystack, needle) =>
    where(haystack, {
      // Sequelize inserts the text into a `LIKE` pattern, in which these characters are special.
      [op]: typeof needle === 'string' ? needle.replaceAll(/[%\\_]/g, String.raw`\$&`) : needle,
    });
}

function fnFunction(name: string): (...args: any[]) => Fn {
  return (...args) => fn(name, ...args);
}

const functions: Record<string, MethodConverter> = {
  // https://docs.oasis-open.org/odata/odata/v4.01/odata-v4.01-part2-url-conventions.html#sec_concat
  contains: [[Edm.String, Edm.String], likeFunction(Op.substring)],

  // https://docs.oasis-open.org/odata/odata/v4.01/odata-v4.01-part2-url-conventions.html#sec_contains
  concat: [[Edm.String, Edm.String], fnFunction('concat')],

  // https://docs.oasis-open.org/odata/odata/v4.01/odata-v4.01-part2-url-conventions.html#sec_endswith
  endswith: [[Edm.String, Edm.String], likeFunction(Op.endsWith)],

  indexof: [[Edm.String, Edm.String], fnFunction('strpos')],

  // https://docs.oasis-open.org/odata/odata/v4.01/odata-v4.01-part2-url-conventions.html#sec_length
  length: [[Edm.String], fnFunction('length')],

  // https://docs.oasis-open.org/odata/odata/v4.01/odata-v4.01-part2-url-conventions.html#sec_startswith
  startswith: [[Edm.String, Edm.String], likeFunction(Op.startsWith)],

  // https://docs.oasis-open.org/odata/odata/v4.01/odata-v4.01-part2-url-conventions.html#sec_substring
  substring: [[Edm.String, Edm.SByte, Edm.SByte], fnFunction('substring')],

  // https://docs.oasis-open.org/odata/odata/v4.01/odata-v4.01-part2-url-conventions.html#sec_matchesPattern
  // This is currently not supported by the parser
  // https://github.com/Soontao/odata-v4-parser/issues/36
  matchesPattern: [[Edm.String, Edm.String], whereFunction(Op.iRegexp)],

  // https://docs.oasis-open.org/odata/odata/v4.01/odata-v4.01-part2-url-conventions.html#sec_tolower
  tolower: [[Edm.String], fnFunction('lower')],

  // https://docs.oasis-open.org/odata/odata/v4.01/odata-v4.01-part2-url-conventions.html#sec_toupper
  toupper: [[Edm.String], fnFunction('upper')],

  // https://docs.oasis-open.org/odata/odata/v4.01/odata-v4.01-part2-url-conventions.html#sec_trim
  trim: [[Edm.String], fnFunction('trim')],
};

function processName(
  token: Token,
  tableName: string,
  rename: Rename,
  uuidColumn?: string,
): Col | Fn | Json {
  // OData uses `/` as a path separator, but Sequelize uses `.`.
  // https://sequelize.org/master/manual/other-data-types.html#jsonb--postgresql-only-
  const name = rename(token.raw).replaceAll('/', '.');
  if (uuidColumn && name === 'id') {
    // Functions and properties hold text, so an ID is compared to them as the text of the public ID.
    return fn(
      'COALESCE',
      cast(col(`${tableName}.${uuidColumn}`), 'text'),
      cast(col(`${tableName}.id`), 'text'),
    );
  }
  return name.includes('.') ? json(name) : col(`${tableName}.${name}`);
}

function processMethod(
  token: Token,
  tableName: string,
  rename: Rename,
  uuidColumn?: string,
): Fn | Where {
  const { method, parameters } = token.value as { method: string; parameters: Token[] };

  if (!has(functions, method)) {
    throw new TypeError(`${token.position}: Filter function not implemented: ${method}`);
  }
  const [parameterTypes, implementation] = functions[token.value.method];

  if (parameterTypes.length !== parameters.length) {
    throw new TypeError(
      `${token.position}: Expected ${parameterTypes.length} parameters, but got ${parameters.length}`,
    );
  }
  const parsedParameters = parameters.map((parameter, index) => {
    if (parameter.type === TokenType.FirstMemberExpression) {
      return processName(parameter, tableName, rename, uuidColumn);
    }
    if (parameter.type === TokenType.Literal) {
      if (parameter.value !== parameterTypes[index]) {
        throw new TypeError(
          `${parameter.position}: Expected parameter of type ${parameterTypes[index]}, but got ${parameter.value}`,
        );
      }
      return processLiteral(parameter);
    }
    if (parameter.type === 'MethodCallExpression') {
      return processMethod(parameter, tableName, rename, uuidColumn);
    }
    throw new TypeError(`${parameter.position}: Unhandled parameter type: ${parameter.type}`);
  });

  return implementation(...parsedParameters);
}

interface JsonbComparison {
  /**
   * The name of the JSONB column.
   */
  column: string;

  /**
   * The literal the property is compared with.
   */
  literalToken: Token;

  /**
   * The path of the property in the JSONB column.
   */
  path: string[];

  /**
   * The token of the property.
   */
  propertyToken: Token;
}

function unwrapOperand(operand: Token): Token {
  return operand.type === TokenType.ParenExpression ? unwrapOperand(operand.value) : operand;
}

/**
 * Get the operands of a comparison between a path into a JSONB column and a literal.
 *
 * @param token The expression token.
 * @param rename A rename function.
 * @param jsonbColumns The names of the JSONB columns.
 * @returns The operands, or undefined if the token is another expression.
 */
function getJsonbComparison(
  token: Token,
  rename: Rename,
  jsonbColumns: string[],
): JsonbComparison | undefined {
  if (!comparisonOperators.has(token.type)) {
    return;
  }
  const left = unwrapOperand(token.value.left);
  const right = unwrapOperand(token.value.right);
  const [propertyToken, literalToken] =
    left.type === TokenType.Literal ? [right, left] : [left, right];
  if (
    propertyToken.type !== TokenType.FirstMemberExpression ||
    literalToken.type !== TokenType.Literal
  ) {
    return;
  }
  const [column, ...path] = rename(propertyToken.raw).replaceAll('/', '.').split('.');
  if (!path.length || !jsonbColumns.includes(column)) {
    return;
  }
  return { column, literalToken, path, propertyToken };
}

function jsonPath(expression: string): Literal {
  // Sequelize doubles every `$` in a string argument of a function.
  return literal(getDB().escape(`strict ${expression}`));
}

/**
 * Translate a comparison between a path into a JSONB column and a number, boolean or date literal.
 *
 * PostgreSQL extracts a JSONB property as text, which it does not compare with a number or boolean,
 * and which orders dates by their notation. The property is compared as the type of the literal
 * instead. If it has no value of that type, the result is unknown, so neither the comparison nor
 * its negation matches the resource.
 *
 * @param token The comparison expression token to process.
 * @param tableName The name of the table to do a query for.
 * @param comparison The operands of the comparison.
 * @returns The comparison, or undefined if the literal has another type.
 */
function processTypedComparison(
  token: Token,
  tableName: string,
  { column, literalToken, path, propertyToken }: JsonbComparison,
): Fn | Where | undefined {
  const value = processLiteral(literalToken);
  const isDate = value instanceof Date;
  if (!isDate && typeof value !== 'number' && typeof value !== 'boolean') {
    return;
  }

  const operator = comparisonOperators.get(token.type)!;
  const inOrder = <T>(left: T, right: T): [T, T] =>
    unwrapOperand(token.value.left) === propertyToken ? [left, right] : [right, left];
  const jsonb = col(`${tableName}.${column}`);
  const propertyPath = `$${path.map((name) => `.${JSON.stringify(name)}`).join('')}`;

  if (isDate) {
    const [left, right] = inOrder(`${propertyPath}.datetime()`, '$value.datetime()');
    return fn(
      'jsonb_path_match_tz',
      jsonb,
      jsonPath(`${left} ${operator === '=' ? '==' : operator} ${right}`),
      // PostgreSQL versions before 17 do not support `Z` as the offset.
      JSON.stringify({ value: value.toISOString().replace('Z', '+00:00') }),
      true,
    );
  }

  const [left, right] = inOrder<Cast | Fn>(
    fn(
      'jsonb_path_query_first',
      jsonb,
      jsonPath(`${propertyPath} ? (@.type() == "${typeof value}")`),
      '{}',
      true,
    ),
    cast(JSON.stringify(value), 'jsonb'),
  );
  return where(left as Fn, operator, right);
}

/**
 * Translate an equality comparison between a path into a JSONB column and a scalar literal into a
 * query the GIN index on the column can answer.
 *
 * The plain text extraction comparison `("data"#>>'{foo}') = 'bar'` cannot use a GIN index, so
 * PostgreSQL extracts and compares text for every row of the bitmap scan. A containment
 * expression such as `"Resource"."data" @> '{"foo":"bar"}'` is answered through the index.
 *
 * A string literal keeps the text extraction comparison for exact semantics: it also matches
 * rows where the stored value is a number or boolean whose text rendering equals the literal
 * (e.g. `'123'` matches the stored number `123`). That comparison is AND-ed with a containment
 * disjunction covering every JSON value the literal can render from, so the index prunes the
 * candidate rows without ever changing the result.
 *
 * @param tableName The name of the table to do a query for.
 * @param rename A rename function.
 * @param comparison The operands of the equality comparison.
 * @returns The index enabled equality expression, or undefined if the literal is not a scalar.
 */
function processContainment(
  tableName: string,
  rename: Rename,
  { column, literalToken, path, propertyToken }: JsonbComparison,
): Where | WhereOptions | undefined {
  if (!containmentLiteralTypes.has(literalToken.value)) {
    return;
  }

  const value = processLiteral(literalToken);
  const contain = (scalar: unknown): Where => {
    let nested = scalar;
    for (let index = path.length - 1; index >= 0; index -= 1) {
      nested = { [path[index]]: nested };
    }
    return where(col(`${tableName}.${column}`), { [Op.contains]: JSON.stringify(nested) });
  };

  if (literalToken.value !== Edm.String) {
    return contain(value);
  }

  const textComparison = where(
    processName(propertyToken, tableName, rename) as WhereValue,
    '=',
    value,
  );
  const variants = [contain(value)];
  try {
    const parsed = JSON.parse(value as string);
    if (typeof parsed === 'number' && JSON.stringify(parsed) !== value) {
      return textComparison;
    }
    if (typeof parsed !== 'string') {
      variants.push(contain(parsed));
    }
  } catch {
    // The literal is not the text rendering of any non-string JSON value, so the string
    // containment variant covers everything the text extraction comparison can match.
  }
  return {
    [Op.and]: [textComparison, variants.length > 1 ? { [Op.or]: variants } : variants[0]],
  };
}

/**
 * Translate a comparison between `id` and a literal for a table whose records may have a UUID that
 * replaces the number in the `id` column as their public ID.
 *
 * A literal is compared to records with the same kind of ID. The other records match only `ne`. The
 * explicit check for a UUID makes the result true or false for every record, never null, so the
 * comparison can be negated.
 *
 * @param token The comparison token to process.
 * @param tableName The name of the table to do a query for.
 * @param rename A rename function.
 * @param uuidColumn The name of the column that holds the UUID.
 * @returns The comparison, or undefined if the token does not compare `id` to a literal.
 */
function processIdComparison(
  token: Token,
  tableName: string,
  rename: Rename,
  uuidColumn: string,
): WhereOptions | undefined {
  if (!comparisonOperators.has(token.type)) {
    return;
  }
  const left = unwrapOperand(token.value.left);
  const right = unwrapOperand(token.value.right);
  const reversed = left.type === TokenType.Literal;
  const [property, operand] = reversed ? [right, left] : [left, right];
  if (
    property.type !== TokenType.FirstMemberExpression ||
    operand.type !== TokenType.Literal ||
    rename(property.raw) !== 'id'
  ) {
    return;
  }

  const value = processLiteral(operand);
  const isUuid = typeof value === 'string' && uuidPattern.test(value);
  if (
    !isUuid &&
    typeof value !== 'number' &&
    !(typeof value === 'string' && /^[+-]?\d+$/.test(value.trim()))
  ) {
    return literal(token.type === TokenType.NotEqualsExpression ? 'TRUE' : 'FALSE');
  }
  const operator = comparisonOperators.get(token.type)!;
  const reverseOperators: Record<string, string> = { '<': '>', '<=': '>=', '>': '<', '>=': '<=' };
  const uuid = col(`${tableName}.${uuidColumn}`);
  const comparison = where(
    isUuid ? uuid : col(`${tableName}.id`),
    reversed ? (reverseOperators[operator] ?? operator) : operator,
    isUuid ? value : Number(value),
  );
  return token.type === TokenType.NotEqualsExpression
    ? { [Op.or]: [comparison, where(uuid, isUuid ? null : { [Op.not]: null })] }
    : { [Op.and]: [comparison, where(uuid, isUuid ? { [Op.not]: null } : null)] };
}

function processToken(
  token: Token,
  tableName: string,
  rename: Rename,
  jsonbColumns: string[],
  negated: boolean,
  uuidColumn?: string,
): WhereOptions | WhereValue {
  if (token.type === 'FirstMemberExpression') {
    return processName(token, tableName, rename, uuidColumn) as WhereValue;
  }
  if (token.type === TokenType.MethodCallExpression) {
    return processMethod(token, tableName, rename, uuidColumn);
  }
  if (token.type === TokenType.ParenExpression) {
    return processToken(token.value, tableName, rename, jsonbColumns, negated, uuidColumn);
  }
  if (operators.has(token.type)) {
    const idComparison = uuidColumn && processIdComparison(token, tableName, rename, uuidColumn);
    if (idComparison) {
      return idComparison;
    }
    const comparison = getJsonbComparison(token, rename, jsonbColumns);
    if (comparison) {
      // A negated containment expression also matches rows where the path is absent, whereas a
      // negated typed or text extraction comparison evaluates to null for those rows and matches
      // nothing, so containment only applies outside negations.
      const containment =
        token.type === TokenType.EqualsExpression && !negated
          ? processContainment(tableName, rename, comparison)
          : undefined;
      const processed = containment ?? processTypedComparison(token, tableName, comparison);
      if (processed) {
        return processed;
      }
    }
    const processOperand = (operand: Token): WhereOptions | WhereValue => {
      const property = unwrapOperand(operand);
      if (
        uuidColumn &&
        !comparisonOperators.has(token.type) &&
        property.type === TokenType.FirstMemberExpression &&
        rename(property.raw) === 'id'
      ) {
        // Only numeric public IDs participate in arithmetic.
        const query = getDB().getQueryInterface();
        const table = query.quoteIdentifier(tableName);
        return literal(
          `CASE WHEN ${table}.${query.quoteIdentifier(uuidColumn)} IS NULL THEN ${table}.${query.quoteIdentifier('id')} END`,
        );
      }
      return processToken(operand, tableName, rename, jsonbColumns, negated, uuidColumn);
    };
    return where(
      processOperand(token.value.left),
      operators.get(token.type)!,
      processOperand(token.value.right),
    );
  }

  if (token.type === TokenType.Literal) {
    return processLiteral(token);
  }
  throw new TypeError(`${token.position}: Unhandled OData type: ${token.type}`);
}

/**
 * Process OData logical expressions:
 *
 * - `and`
 * - `or`
 * - `not`
 *
 * @param token The token to process.
 * @param tableName The name of the table to do a query for.
 * @param rename A rename function.
 * @param jsonbColumns Names of JSONB columns for which containment may be used.
 * @param negated Whether the token is nested in an odd number of `not` expressions.
 * @param uuidColumn The name of the column that holds the UUID of a record, if the table has one.
 * @returns The Sequelize query that matches the given token.
 */
function processLogicalExpression(
  token: Token,
  tableName: string,
  rename: Rename,
  jsonbColumns: string[],
  negated: boolean,
  uuidColumn?: string,
): WhereOptions {
  if (token.type === TokenType.BoolParenExpression || token.type === TokenType.CommonExpression) {
    return processLogicalExpression(
      token.value,
      tableName,
      rename,
      jsonbColumns,
      negated,
      uuidColumn,
    );
  }

  if (token.type === TokenType.NotExpression) {
    // Sequelize v6 silently drops an `Op.not` that directly wraps a `where()` instance: the
    // generated SQL contains the inner condition without the `NOT`. Wrapping the inner
    // expression in an `Op.and` group forces Sequelize to render `NOT (...)`, so the negation
    // applies to every negatable expression, including single comparisons and method calls.
    return {
      [Op.not]: {
        [Op.and]: [
          processLogicalExpression(
            token.value,
            tableName,
            rename,
            jsonbColumns,
            !negated,
            uuidColumn,
          ),
        ],
      },
    };
  }

  const op =
    token.type === TokenType.AndExpression
      ? Op.and
      : token.type === TokenType.OrExpression
        ? Op.or
        : undefined;
  if (!op) {
    return processToken(
      token,
      tableName,
      rename,
      jsonbColumns,
      negated,
      uuidColumn,
    ) as WhereOptions;
  }
  const flatten = (expr: any): WhereOptions => (op in expr ? expr[op] : expr);
  const left = flatten(
    processLogicalExpression(
      token.value.left,
      tableName,
      rename,
      jsonbColumns,
      negated,
      uuidColumn,
    ),
  );
  const right = flatten(
    processLogicalExpression(
      token.value.right,
      tableName,
      rename,
      jsonbColumns,
      negated,
      uuidColumn,
    ),
  );
  return { [op]: ([] as WhereOptions[]).concat(left).concat(right) };
}

/**
 * https://docs.oasis-open.org/odata/odata/v4.01/odata-v4.01-part2-url-conventions.html
 *
 * @param query The OData query to convert to a Sequelize query.
 * @param tableName The name of the table to parse the query for.
 * @param rename A function for renaming incoming property names.
 * @param jsonbColumns Names of JSONB columns. A path into one of these columns is compared as the
 *   type of the literal, and equality with a scalar literal is translated to an expression a GIN
 *   index on the column can answer.
 * @param uuidColumn Name of the column that holds the public ID of records that have a UUID instead
 *   of the number in the `id` column.
 * @returns The OData filter converted to a Sequelize query.
 */
export function odataFilterToSequelize(
  query: Token | string,
  tableName: string,
  rename: Rename = defaultRename,
  jsonbColumns: string[] = [],
  uuidColumn?: string,
): WhereOptions {
  if (!query) {
    return {};
  }
  const ast = typeof query === 'string' ? defaultParser.filter(query) : query;
  return processLogicalExpression(ast, tableName, rename, jsonbColumns, false, uuidColumn);
}

/**
 * A property name or a slash-separated path of property names.
 */
const orderbyNamePattern = /^[\p{L}\p{N}_-]+(?:\/[\p{L}\p{N}_-]+)*$/u;

export function odataOrderbyToSequelize(
  value: string,
  rename: RenameWithCasting = defaultRenameWithCasting,
  resourceDefinition?: ResourceDefinition,
): Order {
  if (!value) {
    return [];
  }
  const lines = value
    .split(/,/g)
    .map((line) => line.trim())
    .filter(Boolean);
  return lines.map((line) => {
    const [name, direction] = line.split(' ');
    if (!orderbyNamePattern.test(name)) {
      throw new Error(`Invalid $orderby property: ${name}`);
    }

    const resourceDefinitionProperty = resourceDefinition?.schema?.properties?.[
      name
    ] as SchemaObject;

    const definitionType = resourceDefinitionProperty?.type;
    const definitionFormat = resourceDefinitionProperty?.format;
    const definitionEnum = resourceDefinitionProperty?.enum;

    let type;
    if (definitionType && !['array', 'object'].includes(definitionType)) {
      type = definitionType;

      if (definitionFormat === 'date') {
        type = 'date';
      }
    }

    if (definitionEnum) {
      type = 'string';
    }

    return [rename(name, type as FieldType), direction?.toUpperCase() === 'DESC' ? 'DESC' : 'ASC'];
  });
}
