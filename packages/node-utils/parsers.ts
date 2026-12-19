import { randomUUID } from 'node:crypto';
import { createWriteStream, type WriteStream } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'node:querystring';
import { finished } from 'node:stream/promises';

import { noop } from '@appsemble/utils';
import busboy from 'busboy';
import { parse as parseCSV } from 'csv-parse';
import { type Context } from 'koa';
import { type Parser } from 'koas-body-parser';
import { SchemaValidationError } from 'koas-core';
import { type OpenAPIV3 } from 'openapi-types';
import raw from 'raw-body';
import { TypeIs } from 'type-is';

import { logger } from './logger.js';
import { TempFile } from './server/types.js';

const tempFilePaths = new WeakMap<Context, string[]>();

/**
 * Remove the temporary files the multipart parser wrote for a request.
 *
 * @param ctx The Koa context of the request.
 */
export async function removeTempFiles(ctx: Context): Promise<void> {
  await Promise.all((tempFilePaths.get(ctx) ?? []).map((path) => rm(path, { force: true })));
}

/**
 * The largest request body the server reads into memory. Uploaded files stream to disk instead.
 */
export const maxBodySize = '10mb';

export const bufferParser: Parser<Buffer> = (body, mediaTypeObject, options, ctx) =>
  raw(body, { length: ctx.request.length, limit: maxBodySize });

export const textParser: Parser<string> = (body, mediaTypeObject, options, ctx) =>
  raw(body, {
    encoding: ctx.request.charset || 'utf8',
    length: ctx.request.length,
    limit: maxBodySize,
  });

export const jsonParser: Parser<unknown> = async (body, mediaTypeObject, options, ctx) =>
  JSON.parse(await textParser(body, mediaTypeObject, options, ctx));

export const xWwwFormUrlencodedParser: Parser<unknown> = async (
  body,
  mediaTypeObject,
  options,
  ctx,
) => {
  const buffer = await bufferParser(body, mediaTypeObject, options, ctx);
  return parse(String(buffer));
};

export const csvParser: Parser<unknown[]> = async (body, mediaTypeObject, options, ctx) => {
  const content = await textParser(body, mediaTypeObject, options, ctx);
  return new Promise((resolve, reject) => {
    parseCSV(
      content,
      {
        bom: true,
        columns: true,
        delimiter: ctx.queryParams?.delimiter?.replaceAll('\\t', '\t') ?? ',',
      },
      (error, records) => {
        if (error) {
          reject(error);
        } else {
          resolve(records);
        }
      },
    );
  });
};

/**
 * Parse a raw string value based on a JSON schema.
 *
 * @param schema The JSON schema whose type to use for parsing the value.
 * @param content The value to parse.
 * @returns The parsed value.
 */
function fromString(schema: OpenAPIV3.SchemaObject, content: string): any {
  switch (schema?.type) {
    case 'integer':
    case 'number':
      return Number(content);
    case 'boolean':
      if (content === 'true') {
        return true;
      }
      if (content === 'false') {
        return false;
      }
      return content;
    case 'object':
      try {
        return JSON.parse(content);
      } catch {
        return content;
      }
    default:
      return content;
  }
}

/**
 * Turn the ID of a finished resumable upload into a temporary file holding its content.
 *
 * @param ctx The request that refers to the upload.
 * @param value The text sent in place of a file.
 * @returns The temporary file, or `undefined` if the text is not the ID of an upload.
 */
export type UploadResolver = (ctx: Context, value: string) => Promise<TempFile> | undefined;

// Taken from https://gitlab.com/remcohaszing/koas/-/blob/main/packages/koas-body-parser/src/parsers/formdata.ts
// Files are passed as streams rather than buffers
const parseMultipart = async (
  resolveUpload: UploadResolver | undefined,
  ...[, mediaTypeObject, { resolveRef }, ctx]: Parameters<Parser<Record<string, unknown>>>
): Promise<Record<string, unknown>> => {
  const bb = busboy({ headers: ctx.req.headers });
  const { encoding = {}, schema } = mediaTypeObject || {};
  const { properties = {} } = resolveRef(schema) || {};

  const response: Record<string, any> = {};
  const tempFiles: Record<string, TempFile | TempFile[]> = {};
  const fileWrites: Promise<void>[] = [];
  const fileWriteStreams: WriteStream[] = [];
  const paths: string[] = [];
  tempFilePaths.set(ctx, paths);

  function takesFile(fieldName: string): boolean {
    const propertySchema = resolveRef(properties[fieldName]);
    return (
      resolveRef(propertySchema?.type === 'array' ? propertySchema.items : propertySchema)
        ?.format === 'binary'
    );
  }

  function addTempFile(fieldName: string, tempFile: Promise<TempFile>): void {
    const propertySchema = resolveRef(properties[fieldName]);
    let write: Promise<void>;
    if (propertySchema && propertySchema.type === 'array') {
      if (!Object.hasOwnProperty.call(response, fieldName)) {
        response[fieldName] = [];
      }
      if (!Object.hasOwnProperty.call(tempFiles, fieldName)) {
        tempFiles[fieldName] = [];
      }
      (response[fieldName] as string[]).push('');
      const files = tempFiles[fieldName] as TempFile[];
      // Keep the place of the part, because resource bodies refer to files by index.
      const index = files.push(undefined as unknown as TempFile) - 1;
      write = tempFile.then((file) => {
        files[index] = file;
      });
    } else {
      response[fieldName] = '';
      write = tempFile.then((file) => {
        tempFiles[fieldName] = file;
      });
    }
    // The failure surfaces once the whole body is read. Until then it is not unhandled, which
    // would stop the process.
    write.catch(noop);
    fileWrites.push(write);
  }

  await new Promise<void>((resolve, reject) => {
    function onError(error: Error): void {
      bb.removeAllListeners('file').removeAllListeners('close');
      logger.error(error);
      // Closing the files first lets the caller remove all of them.
      for (const fileWriteStream of fileWriteStreams) {
        fileWriteStream.destroy();
      }
      Promise.allSettled(fileWrites).then(() => reject(error));
    }

    function onFormError(error: Error): void {
      // Busboy only fails on a malformed form, which the client can fix.
      onError(Object.assign(error, { status: 400 }));
    }

    bb.on('file', (fieldName, stream, { filename, mimeType: mime }) => {
      const path = join(tmpdir(), `${Date.now()}-${randomUUID()}`);
      paths.push(path);

      try {
        const fileWriteStream = createWriteStream(path);
        fileWriteStreams.push(fileWriteStream);
        addTempFile(
          fieldName,
          finished(fileWriteStream).then(() => new TempFile({ path, mime, filename })),
        );
        stream.pipe(fileWriteStream);

        stream.on('error', onFormError);
        fileWriteStream.on('error', onError);
      } catch (error) {
        onError(error as Error);
      }
    })
      .on('field', (fieldName, content) => {
        const propertySchema = resolveRef(properties[fieldName]);
        const upload = takesFile(fieldName) ? resolveUpload?.(ctx, content) : undefined;
        if (upload) {
          addTempFile(fieldName, upload);
        } else if (propertySchema && propertySchema.type === 'array') {
          if (!Object.hasOwnProperty.call(response, fieldName)) {
            response[fieldName] = [];
          }
          (response[fieldName] as string[]).push(
            fromString(resolveRef(propertySchema.items), content),
          );
        } else {
          response[fieldName] = fromString(propertySchema, content);
        }
      })
      .on('close', () => {
        bb.removeAllListeners();
        Promise.all(fileWrites).then(() => resolve(), onError);
      })
      .on('error', onFormError)
      .on('partsLimit', onError)
      .on('filesLimit', onError)
      .on('fieldsLimit', onError);

    // A request that is aborted never ends the form, so busboy would wait for it forever.
    finished(ctx.req).catch(onError);
    ctx.req.pipe(bb);
  });

  // @ts-expect-error 2345 argument of type is not assignable to parameter of type
  // (strictNullChecks) (schema may be undefined for some reason)
  const result = ctx.openApi!.validate(response, schema, { throw: false });
  for (const [key, values] of Object.entries(tempFiles)) {
    if (key in properties && !takesFile(key)) {
      const error = result.addError({
        name: 'format',
        argument: 'text',
        message: 'must be sent as text, not as a file',
      });
      error.schema = {};
      error.path = [key];
      error.property = `instance.${key}`;
      continue;
    }
    const vals = Array.isArray(values) ? values : [values];
    for (const [index, value] of vals.entries()) {
      if (!encoding?.[key]?.contentType) {
        continue;
      }
      if (
        !new TypeIs(
          encoding[key].contentType.split(',').map((contentType) => contentType.trim()),
        ).is(value.mime)
      ) {
        const error = result.addError({
          name: 'contentType',
          argument: encoding[key].contentType,
          message: 'has an invalid content type',
        });
        error.schema = {};
        error.path = values === value ? [key] : [key, index];
        error.property = values === value ? `instance.${key}` : `instance.${key}[${index}]`;
      }
    }
  }

  if (!result.valid) {
    throw new SchemaValidationError('Invalid content types found', { result });
  }

  return Object.assign(response, tempFiles);
};

/**
 * @param resolveUpload Resolves a text part sent in place of a file part, which holds the ID of a
 *   finished upload.
 * @returns A parser for multipart bodies.
 */
export function createStreamParser(
  resolveUpload?: UploadResolver,
): Parser<Record<string, unknown>> {
  const parser: Parser<Record<string, unknown>> = (...args) =>
    parseMultipart(resolveUpload, ...args);
  parser.skipValidation = true;
  return parser;
}
