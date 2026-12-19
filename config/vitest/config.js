import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Generate a proper Vitest configuration based on a project context.
 *
 * @param {ImportMeta} meta The import module meta object.
 * @param {object} [options] Additional options.
 * @param {boolean} [options.css] Process the CSS files under `src/`, so tests can assert computed
 *   styles. By default CSS imports resolve to empty strings.
 * @returns {import('vitest/config').UserProjectConfigExport} A vitest configuration for the project.
 */
export function createVitestConfig({ url }, { css = false } = {}) {
  const { compilerOptions: { lib = [] } = {} } = JSON.parse(
    readFileSync(new URL('tsconfig.json', url)),
  );

  const setupFilesAfterEnv = [fileURLToPath(new URL('jsdom.setup.ts', import.meta.url))];
  const isGitLabCi = process.env.GITLAB_CI === 'true';
  const maxWorkers = process.env.VITEST_MAX_WORKERS ?? (isGitLabCi ? '90%' : '50%');

  // Load vitest.setup.ts if it exists, otherwise skip it.
  const setup = new URL('vitest.setup.ts', url);
  if (existsSync(setup)) {
    setupFilesAfterEnv.push(fileURLToPath(setup));
  }

  return {
    test: {
      globals: true,
      clearMocks: true,
      restoreMocks: true,
      mockReset: true,
      hookTimeout: 60_000,
      testTimeout: 60_000,
      maxWorkers,
      environment: lib.includes('dom') || lib.includes('webworker') ? 'jsdom' : 'node',
      // Node.js 25 and later define their own `localStorage` and `sessionStorage`, which the jsdom
      // environment of Vitest 4 does not replace with those of jsdom.
      execArgv: ['--no-experimental-webstorage'],
      setupFiles: setupFilesAfterEnv,
      environmentOptions: {
        jsdom: {
          url: 'http://localhost:80',
        },
      },
      css: {
        include: css ? [new RegExp(`^${RegExp.escape(fileURLToPath(new URL('src/', url)))}.*\\.css$`)] : [],
        modules: {
          classNameStrategy: 'non-scoped',
        },
      },
    },
  };
}
