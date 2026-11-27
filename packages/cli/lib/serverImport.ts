import { AppsembleError } from '@appsemble/node-utils';
import { has } from '@appsemble/utils';

import { fileURLToPath } from 'url';

const PROMPT = process.platform === 'win32' ? '>' : '$';
const COMMAND = /yarn/.test(process.env.npm_execpath ?? '')
  ? 'yarn add --dev --ignore-workspace-root-check'
  : 'npm install --save-dev';
const INSTALL_MESSAGE = `This command requires the Appsemble server to be installed. It can be installed by running the following command:

${PROMPT} ${COMMAND} @appsemble/server
`;

/**
 * Import an exported member of @appsemble/server.
 *
 * @param members The names of the exported member to import.
 * @returns The exported member.
 */
export async function serverImport<
  T extends
    | 'backupProductionData'
    | 'chargeOrganizationSubscriptions'
    | 'checkDownMigrations'
    | 'checkMigrations'
    | 'cleanupDemoAppMembers'
    | 'cleanupExpiredDomains'
    | 'cleanupResourcesAndAssets'
    | 'cleanupSoftDeletedRecords'
    | 'fuzzMigrations'
    | 'loadServerAppSettings'
    | 'migrate'
    | 'migrateAppDefinitions'
    | 'reencryptSecrets'
    | 'restoreDataFromBackup'
    | 'runCronJobs'
    | 'scaleContainers'
    | 'setArgv'
    | 'start',
>(...members: T[]): Promise<Record<T, any>> {
  try {
    // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    // @ts-ignore Because the the server isn’t built and published, an error is expected here at
    // build time, but while type checking.
    const mod = await import('@appsemble/server');
    for (const member of members) {
      if (!has(mod, member)) {
        throw new Error(`@appsemble/server does not export ${member}`);
      }
    }
    return mod;
  } catch (error: unknown) {
    if (
      (error as any).code !== 'MODULE_NOT_FOUND' ||
      (error as any).requireStack?.[0] !== fileURLToPath(import.meta.url)
    ) {
      throw error;
    }
    throw new AppsembleError(INSTALL_MESSAGE);
  }
}
