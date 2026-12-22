import { createHash, X509Certificate } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import { type LaunchOptions } from '@playwright/test';

/**
 * Let Chromium trust the self-signed certificate of the server in CI.
 *
 * Chromium only registers a service worker if it trusts the certificate, also when Playwright
 * ignores HTTPS errors. Use this as the `launchOptions` of tests that need a service worker.
 *
 * @param fixtures The Playwright fixtures.
 * @param fixtures.browserName The name of the browser.
 * @param fixtures.launchOptions The launch options to extend.
 * @param use A function to provide the launch options.
 */
export async function trustCertificate(
  { browserName, launchOptions }: { browserName: string; launchOptions: LaunchOptions },
  use: (options: LaunchOptions) => Promise<void>,
): Promise<void> {
  const { NODE_EXTRA_CA_CERTS } = process.env;
  if (browserName !== 'chromium' || !NODE_EXTRA_CA_CERTS) {
    await use(launchOptions);
    return;
  }
  const { publicKey } = new X509Certificate(await readFile(NODE_EXTRA_CA_CERTS));
  const hash = createHash('sha256')
    .update(publicKey.export({ format: 'der', type: 'spki' }))
    .digest('base64');
  await use({ ...launchOptions, args: [`--ignore-certificate-errors-spki-list=${hash}`] });
}
