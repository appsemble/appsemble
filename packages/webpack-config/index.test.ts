import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';

import { type ProjectBuildConfig } from '@appsemble/types';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import webpack from 'webpack';

import createWebpackConfig from './index.js';

let dir: string;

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

    const block: { className?: string } = {};
    runInNewContext(await readFile(join(dir, 'block.js'), 'utf8'), block);
    expect(await readFile(join(dir, 'block.css'), 'utf8')).toContain(
      `.${block.className}{color:red}`,
    );
  });
});
