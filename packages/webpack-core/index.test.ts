import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import UnusedWebpackPlugin from 'unused-webpack-plugin';
import { describe, expect, it } from 'vitest';
import webpack, { type Stats } from 'webpack';

import { createStudioConfig } from './index.js';

describe('createStudioConfig', () => {
  it('should precache the Studio bundle without its source map and license file', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'appsemble-studio-build-'));
    try {
      const entry = join(dir, 'index.js');
      // Terser moves this comment into a license file next to the bundle.
      await writeFile(entry, '/*! @license MIT */\ndocument.title = "Appsemble";\n');
      const config = createStudioConfig({ mode: 'production' });
      const stats = await new Promise<Stats>((resolve, reject) => {
        webpack(
          {
            ...config,
            entry: { studio: entry },
            output: { ...config.output, path: dir },
            // The fixture leaves the Studio sources unused.
            plugins: config.plugins!.filter((plugin) => !(plugin instanceof UnusedWebpackPlugin)),
          },
          (error, result) => (error ? reject(error) : resolve(result!)),
        );
      });
      const [{ name: bundle }] = stats.toJson({ entrypoints: true }).entrypoints!.studio.assets!;
      const serviceWorker = await readFile(join(dir, 'service-worker.js'), 'utf8');

      expect(
        Object.fromEntries(
          (await readdir(dir))
            .filter((name) => name.startsWith(bundle))
            .map((name) => [name, serviceWorker.includes(`"/${name}"`)]),
        ),
      ).toStrictEqual({
        [bundle]: true,
        [`${bundle}.LICENSE.txt`]: false,
        [`${bundle}.map`]: false,
      });
    } finally {
      await rm(dir, { force: true, recursive: true });
    }
  });
});
