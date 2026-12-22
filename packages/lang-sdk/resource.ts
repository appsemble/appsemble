import {
  type Options,
  type RewriteFunction,
  type Schema,
  Validator,
  type ValidatorResult,
} from 'jsonschema';

import { resourceIdPattern } from './constants/patterns.js';
import { type ResourceDefinition } from './types/index.js';

/**
 * Remove the metadata of a resource that a client can not write.
 *
 * @param resource The resource to strip.
 * @returns The properties of the resource a client can write.
 */
export function stripResource({
  $author,
  $created,
  $editor,
  $ephemeral,
  $etag,
  $group,
  $seed,
  $updated,
  ...data
}: Record<string, unknown>): Record<string, unknown> {
  return data;
}

interface ValidateResourceOptions extends Pick<Options, 'preValidateProperty'> {
  /**
   * Whether the resource contains only the properties to change.
   *
   * @default false
   */
  isPatch?: boolean;

  /**
   * Rewrite a value before the default of its property applies.
   */
  rewrite?: RewriteFunction;

  /**
   * The validator to use.
   */
  validator?: Validator;
}

/**
 * Validate the body of a resource write against the schema of the resource, and normalize it.
 *
 * Properties that are missing get the default of their schema. In a patch they are left out, and
 * `null` clears an optional property whose schema does not allow `null`.
 *
 * @param resource The resource or resources to validate. Normalization changes this value.
 * @param definition The definition of the resource type.
 * @param options Options to apply to the validation.
 * @returns The validation result.
 */
export function validateResource(
  resource: Record<string, unknown> | Record<string, unknown>[],
  { references, schema }: ResourceDefinition,
  {
    isPatch = false,
    preValidateProperty,
    rewrite = (value) => value,
    validator = new Validator(),
  }: ValidateResourceOptions = {},
): ValidatorResult {
  const patchedSchema = {
    ...schema,
    required: isPatch ? [] : schema.required,
    properties: {
      ...schema.properties,
      // A CSV file holds a numeric ID as text.
      id: { anyOf: [{ type: 'integer' }, { type: 'string', pattern: resourceIdPattern.source }] },
      $expires: {
        anyOf: [
          { type: 'string', format: 'date-time' },
          {
            type: 'string',
            pattern:
              // TODO: This pattern is duplicated at least 5 times across the codebase
              /^(\d+(y|yr|years))?\s*(\d+months)?\s*(\d+(w|wk|weeks))?\s*(\d+(d|days))?\s*(\d+(h|hr|hours))?\s*(\d+(m|min|minutes))?\s*(\d+(s|sec|seconds))?$/
                .source,
          },
        ],
      },
      $clonable: { type: 'boolean' },
      $thumbnails: {
        type: 'array',
        items: { type: 'string', format: 'binary' },
      },
      ...Object.fromEntries(
        Object.values(references ?? {}).map((reference) => [
          `$${reference.resource}`,
          { type: 'integer' },
        ]),
      ),
    },
  } as Schema;

  if (isPatch) {
    // A patch with null clears an optional property. If its schema does not allow null, the value
    // becomes undefined, which validation treats as absent and storing the merged data drops.
    for (const item of [resource].flat()) {
      for (const [name, propertySchema] of Object.entries(schema.properties ?? {})) {
        if (
          Object.hasOwn(item, name) &&
          item[name] == null &&
          !schema.required?.includes(name) &&
          !validator.validate(null, propertySchema as Schema).valid
        ) {
          item[name] = undefined;
        }
      }
    }
  }

  return validator.validate(
    resource,
    Array.isArray(resource) ? { type: 'array', items: patchedSchema } : patchedSchema,
    {
      base: '#',
      preValidateProperty,
      nestedErrors: true,
      rewrite(value, propertySchema, options, context) {
        const rewritten = rewrite(value, propertySchema, options, context);
        if (rewritten !== undefined) {
          return rewritten;
        }
        // Materialize schema property defaults for missing values. Patch requests skip this,
        // because a missing property there means the stored value is kept.
        const defaultValue = (propertySchema as { default?: unknown }).default;
        return isPatch ? undefined : structuredClone(defaultValue);
      },
    },
  );
}
