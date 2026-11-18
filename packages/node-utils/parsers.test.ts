import { Readable } from 'node:stream';
import { setTimeout } from 'node:timers/promises';

import FormData from 'form-data';
import { describe, expect, it, vi } from 'vitest';

import { createStreamParser, type UploadResolver } from './parsers.js';
import { TempFile } from './server/types.js';

/**
 * Run the multipart parser against real multipart content.
 *
 * @param form The multipart form data to parse.
 * @param resolveUpload Resolves the ID of an upload sent in place of a file.
 * @param body The stream of the request body.
 * @returns The parsed body, containing a `TempFile` for every file field.
 */
function parseMultipart(
  form: FormData,
  resolveUpload?: UploadResolver,
  body: Readable = Readable.from(form.getBuffer()),
): Promise<Record<string, any>> {
  const req = Object.assign(body, { headers: form.getHeaders() }) as any;

  return createStreamParser(resolveUpload)(
    req,
    { schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } } },
    { resolveRef: (schema: any) => schema } as any,
    { req, openApi: { validate: () => ({ valid: true }) } } as any,
  ) as Promise<Record<string, any>>;
}

describe('createStreamParser', () => {
  it('should use the filename of a part that supplies one', async () => {
    const form = new FormData();
    form.append('file', Buffer.from('test'), { filename: 'test.bin' });

    const body = await parseMultipart(form);

    expect(body.file).toBeInstanceOf(TempFile);
    expect(body.file.filename).toBe('test.bin');
  });

  it('should leave the filename undefined for a part that supplies none', async () => {
    const form = new FormData();
    form.append('file', Buffer.from('test'));

    const body = await parseMultipart(form);

    expect(body.file).toBeInstanceOf(TempFile);
    expect(body.file.filename).toBeUndefined();
  });

  it('should keep text in place of a file that is not an upload ID', async () => {
    const form = new FormData();
    form.append('file', '');

    const body = await parseMultipart(form, vi.fn());

    expect(body.file).toBe('');
  });

  it('should fail with the error of an upload it cannot resolve once the body is read', async () => {
    const form = new FormData();
    form.append('file', 'abc');
    form.append('name', 'video');
    const body = form.getBuffer();
    const delimiter = Buffer.from(`--${form.getBoundary()}\r\n`);
    const fileEnd = body.indexOf(delimiter, delimiter.length) + delimiter.length;
    // The upload fails while the rest of the body is still on its way.
    const req = Readable.from(
      (async function* read() {
        yield body.subarray(0, fileEnd);
        await setTimeout(50);
        yield body.subarray(fileEnd);
      })(),
    );
    const error = new Error('Upload not found');
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);

    const parsed = parseMultipart(form, () => Promise.reject(error), req);

    await expect(parsed).rejects.toBe(error);
    process.off('unhandledRejection', unhandled);
    expect(unhandled).not.toHaveBeenCalled();
  });
});
