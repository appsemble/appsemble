import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';

import { type ProjectBuildConfig } from '@appsemble/types';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import webpack from 'webpack';

import createWebpackConfig from './index.js';

let dir: string;

/**
 * Build the block in `dir` for production and run it.
 *
 * @returns The globals the block has set.
 */
async function runProductionBuild<T extends object>(): Promise<Partial<T>> {
  const config = createWebpackConfig({ dir, name: '@org/block' } as ProjectBuildConfig, {
    mode: 'production',
  });

  await new Promise<void>((resolve, reject) => {
    webpack({ ...config, output: { ...config.output, path: dir } }, (error, stats) => {
      if (error || stats!.hasErrors()) {
        reject(error ?? new Error(stats!.toString()));
      } else {
        resolve();
      }
    });
  });

  const globals: Partial<T> = {};
  runInNewContext(await readFile(join(dir, 'block.js'), 'utf8'), globals);
  return globals;
}

describe('createWebpackConfig', () => {
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'appsemble-block-'));
  });

  afterEach(async () => {
    await rm(dir, { force: true, recursive: true });
  });

  it('should let a block look up class names as written in the CSS on the default import', async () => {
    await mkdir(join(dir, 'src'));
    await writeFile(join(dir, 'src', 'index.module.css'), '.my-button { color: red; }');
    await writeFile(
      join(dir, 'src', 'index.js'),
      "import styles from './index.module.css';\nglobalThis.className = styles['my-button'];\n",
    );

    const block = await runProductionBuild<{ className?: string }>();
    expect(await readFile(join(dir, 'block.css'), 'utf8')).toContain(
      `.${block.className}{color:red}`,
    );
  });

  it('should run a block that reads a value it assigns in the same expression', async () => {
    await mkdir(join(dir, 'src'));
    // The code esbuild emits for `typeof get().a?.b`, which many npm packages contain.
    await writeFile(
      join(dir, 'src', 'index.js'),
      `const read = (get) => {
        var value = get();
        var _a;
        var type = typeof ((_a = value.a) == null ? void 0 : _a.b);
        return () => type;
      };
      globalThis.type = read(() => ({ a: { b() {} } }))();
      `,
    );

    const block = await runProductionBuild<{ type?: string }>();

    expect(block.type).toBe('function');
  });
});
