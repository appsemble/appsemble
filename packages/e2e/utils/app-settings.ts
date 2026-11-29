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
    // The server directory gives tsx the TypeScript configuration of the server.
    await promisify(execFile)(
      process.execPath,
      ['--import', 'tsx', 'bin.ts', 'configure-app-settings', '--config', config],
      { cwd: fileURLToPath(new URL('../../server', import.meta.url)) },
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
