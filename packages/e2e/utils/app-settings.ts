import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

/**
 * Apply app settings to the database of the server under test with `configure-app-settings`.
 *
 * @param configuration The app settings of the server and the organizations.
 */
export async function configureAppSettings(configuration: Record<string, unknown>): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), 'appsemble-app-settings-'));
  try {
    const config = join(directory, 'app-settings.yaml');
    await writeFile(config, JSON.stringify(configuration));
    // The TypeScript configuration of the repository root enables the decorators of the models.
    await promisify(execFile)(
      process.execPath,
      ['--import', 'tsx', 'packages/server/bin.ts', 'configure-app-settings', '--config', config],
      { cwd: fileURLToPath(new URL('../../..', import.meta.url)) },
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
