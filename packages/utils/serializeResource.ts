import { type JsonObject, type JsonValue } from 'type-fest';

interface ResourceSchema {
  format?: string;
  items?: unknown;
  properties?: Record<string, unknown>;
}

// FormData wraps a blob that is not a file in a new file. Wrapping each blob once makes every
// serialization of a resource send the same files, so a request sent again can reuse their uploads.
const files = new WeakMap<Blob, File>();

/**
 * Works on a resource on the client, for example passed from the form block
 *
 * @param data The resource to be serialized, optionally containing asset blobs
 * @param onAsset Called with the index and resource path of each serialized asset
 * @returns A FormData instance containing the resource and an array of the assets
 *   referenced from the resource
 */
export function serializeResource(
  data: any,
  onAsset?: (index: number, path: (number | string)[]) => void,
): FormData | JsonValue {
  const assets: Blob[] = [];
  const extractAssets = (
    value: Blob | Date | JsonValue,
    path: (number | string)[] = [],
  ): JsonValue => {
    if (Array.isArray(value)) {
      return value.map((item, index) => extractAssets(item, [...path, index]));
    }
    if (value instanceof Blob) {
      const index = assets.push(value) - 1;
      onAsset?.(index, path);
      return String(index);
    }
    if (value instanceof Date) {
      return value.toJSON();
    }
    if (value && typeof value === 'object') {
      return Object.fromEntries(
        Object.entries(value as JsonObject).map(([key, item]) => [
          key,
          extractAssets(item, [...path, key]),
        ]),
      );
    }
    return value;
  };
  const resource = extractAssets(data);
  if (!assets.length) {
    return resource;
  }
  const form = new FormData();
  form.set('resource', JSON.stringify(resource));
  for (const asset of assets) {
    let file = asset instanceof File ? asset : files.get(asset);
    if (!file) {
      file = new File([asset], 'blob', { type: asset.type });
      files.set(asset, file);
    }
    form.append('assets', file);
  }
  return form;
}

function asResourceSchema(schema: unknown): ResourceSchema | undefined {
  return schema && typeof schema === 'object' ? (schema as ResourceSchema) : undefined;
}

export function deserializeResource(data: any, schema?: unknown): any {
  const resource =
    typeof data.resource === 'string' ? (JSON.parse(data.resource) as JsonValue) : data.resource;
  const assets = Array.isArray(data.assets) ? data.assets : [data.assets];

  const replaceAssets = (value: JsonValue, valueSchema?: unknown): any => {
    const currentSchema = asResourceSchema(valueSchema);

    if (Array.isArray(value)) {
      const itemSchema = Array.isArray(currentSchema?.items) ? undefined : currentSchema?.items;
      return value.map((item) => replaceAssets(item, itemSchema));
    }
    if (
      typeof value === 'string' &&
      /^\d+$/.test(value) &&
      (!schema || currentSchema?.format === 'binary')
    ) {
      return assets[Number(value)];
    }
    if (value && typeof value === 'object') {
      const result: Record<string, any> = {};
      for (const [key, item] of Object.entries(value)) {
        result[key] = replaceAssets(item, currentSchema?.properties?.[key]);
      }
      return result;
    }
    return value;
  };

  return replaceAssets(resource, schema);
}
