import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { loadServerAppSettings, resolveAppSetting } from './appSettings.js';
import { setArgv } from './argv.js';
import { encrypt } from './crypto.js';
import { App, Organization, OrganizationAppSetting } from '../models/index.js';

const aesSecret = 'app-settings-test-key';
let app: App;
let directory: string;

async function writeServerAppSettings(settings: string): Promise<string> {
  const path = join(directory, 'app-settings.yaml');
  await writeFile(path, settings);
  return path;
}

function setOrganizationConnection(locked = false): Promise<OrganizationAppSetting> {
  return OrganizationAppSetting.create({
    OrganizationId: 'amsterdam',
    group: 'email',
    value: {
      host: 'smtp.amsterdam.example',
      port: 587,
      secure: false,
      user: 'apps@amsterdam.example',
    },
    secrets: encrypt(JSON.stringify({ password: 'organization-password' }), aesSecret),
    locked,
  });
}

function setAppConnection(): Promise<App> {
  return app.update({
    emailHost: 'smtp.permits.example',
    emailPort: 465,
    emailSecure: true,
    emailUser: 'permits@example.com',
    emailPassword: encrypt('app-password', aesSecret),
  });
}

describe('resolveAppSetting', () => {
  beforeEach(async () => {
    setArgv({
      aesSecret,
      smtpHost: 'smtp.appsemble.example',
      smtpUser: 'appsemble',
      smtpPass: 'server-password',
      smtpFrom: 'Appsemble <noreply@appsemble.example>',
    });
    directory = await mkdtemp(join(tmpdir(), 'appsemble-app-settings-'));
    await Organization.create({ id: 'amsterdam', name: 'Amsterdam' });
    app = await App.create({
      OrganizationId: 'amsterdam',
      definition: { name: 'Parking permits', defaultPage: 'Home' },
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
    });
  });

  afterEach(async () => {
    await loadServerAppSettings();
    await rm(directory, { recursive: true, force: true });
  });

  it('should use the server value for an app without a value of its own or its organization', async () => {
    expect(await resolveAppSetting('email', app)).toStrictEqual({
      source: 'server',
      value: {
        host: 'smtp.appsemble.example',
        port: 587,
        secure: false,
        user: 'appsemble',
        from: 'noreply@appsemble.example',
      },
      secrets: { password: 'server-password' },
      locked: false,
    });
  });

  it('should use the organization value over the server value', async () => {
    await setOrganizationConnection();

    expect(await resolveAppSetting('email', app)).toStrictEqual({
      source: 'organization',
      value: {
        host: 'smtp.amsterdam.example',
        port: 587,
        secure: false,
        user: 'apps@amsterdam.example',
      },
      secrets: { password: 'organization-password' },
      locked: false,
    });
  });

  it('should use the app’s own value over an unlocked organization value', async () => {
    await setOrganizationConnection();
    await setAppConnection();

    expect(await resolveAppSetting('email', app)).toStrictEqual({
      source: 'app',
      value: { host: 'smtp.permits.example', port: 465, secure: true, user: 'permits@example.com' },
      secrets: { password: 'app-password' },
      locked: false,
    });
  });

  it('should use a locked organization value over the app’s own value', async () => {
    await setOrganizationConnection(true);
    await setAppConnection();

    expect(await resolveAppSetting('email', app)).toMatchObject({
      source: 'organization',
      locked: true,
    });
  });

  it('should use a locked server value over the organization’s and the app’s', async () => {
    await loadServerAppSettings(await writeServerAppSettings('email:\n  locked: true\n'));
    await setOrganizationConnection(true);
    await setAppConnection();

    expect(await resolveAppSetting('email', app)).toMatchObject({ source: 'server', locked: true });
  });

  it('should use the login provider of the server app settings file with its defaults', async () => {
    const clientSecretFile = join(directory, 'client-secret');
    await writeFile(clientSecretFile, 'server-client-secret\n');
    await loadServerAppSettings(
      await writeServerAppSettings(`login:
  value:
    issuer: https://login.appsemble.example
    clientId: appsemble-apps
    clientSecretFile: ${clientSecretFile}
    name: Appsemble account
  locked: true
`),
    );

    expect(await resolveAppSetting('login', app)).toStrictEqual({
      source: 'server',
      value: {
        issuer: 'https://login.appsemble.example',
        clientId: 'appsemble-apps',
        name: 'Appsemble account',
        icon: 'user',
        scope: 'openid email profile',
        groupClaim: 'groups',
      },
      secrets: { clientSecret: 'server-client-secret' },
      locked: true,
    });
  });

  it('should use the app’s own value again once its organization unlocks', async () => {
    const organization = await setOrganizationConnection(true);
    await setAppConnection();
    const locked = await resolveAppSetting('email', app);

    await organization.update({ locked: false });

    expect({
      locked: locked?.source,
      unlocked: (await resolveAppSetting('email', app))?.source,
    }).toStrictEqual({ locked: 'organization', unlocked: 'app' });
  });

  it('should have no value without any level', async () => {
    setArgv({ aesSecret });

    expect(await resolveAppSetting('email', app)).toBeNull();
  });
});

describe('server app settings', () => {
  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'appsemble-app-settings-'));
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  /**
   * Start the server with an app settings file.
   *
   * @param settings The contents of the app settings file.
   * @returns The output of the server, once it exits.
   */
  async function start(settings: string): Promise<string> {
    const path = await writeServerAppSettings(settings);
    try {
      await promisify(execFile)(
        process.execPath,
        [
          '--import',
          'tsx',
          'packages/server/bin.ts',
          'start',
          '--host',
          'http://localhost',
          '--secret',
          'test',
          '--app-settings',
          path,
        ],
        // eslint-disable-next-line @typescript-eslint/naming-convention
        { env: { ...process.env, NODE_ENV: 'test' }, timeout: 60_000 },
      );
    } catch (error) {
      return (error as { stdout: string; stderr: string }).stdout + (error as Error).message;
    }
    return 'The server started.';
  }

  it('should refuse to start with an invalid value', async () => {
    expect(await start('email:\n  locked: maybe\n')).toContain('Invalid email app setting');
  });

  it('should refuse to start with an unknown setting group', async () => {
    expect(await start('storage:\n  locked: true\n')).toContain('Unknown app setting group');
  });

  it('should refuse to start with a locked email setting without an SMTP server', async () => {
    expect(await start('email:\n  locked: true\n')).toContain(
      'The email app setting is locked, but the server has no value for it.',
    );
  });
});
