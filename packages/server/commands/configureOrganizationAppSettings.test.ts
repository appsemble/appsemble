import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { getDB, Organization } from '../models/index.js';
import { getInheritedAppSetting } from '../utils/appSettings.js';
import { setArgv } from '../utils/argv.js';

const aesSecret = 'organization-app-settings-test-key';
let directory: string;
let configurationPath: string;
let passwordFile: string;

async function configure(configuration: Record<string, unknown>): Promise<void> {
  await writeFile(configurationPath, JSON.stringify(configuration));
  await promisify(execFile)(
    process.execPath,
    [
      '--import',
      'tsx',
      'packages/server/bin.ts',
      'configure-organization-app-settings',
      '--config',
      configurationPath,
    ],
    {
      env: {
        ...process.env,
        // eslint-disable-next-line @typescript-eslint/naming-convention
        NODE_ENV: 'test',
        // eslint-disable-next-line @typescript-eslint/naming-convention
        AES_SECRET: aesSecret,
        // eslint-disable-next-line @typescript-eslint/naming-convention
        DATABASE_HOST: process.env.DATABASE_HOST || 'localhost',
        // eslint-disable-next-line @typescript-eslint/naming-convention
        DATABASE_PORT: process.env.DATABASE_PORT || '54321',
        // eslint-disable-next-line @typescript-eslint/naming-convention
        DATABASE_USER: process.env.DATABASE_USER || 'admin',
        // eslint-disable-next-line @typescript-eslint/naming-convention
        DATABASE_PASSWORD: process.env.DATABASE_PASSWORD || 'password',
        // eslint-disable-next-line @typescript-eslint/naming-convention
        DATABASE_NAME: getDB().getDatabaseName(),
      },
    },
  );
}

function email(port = 587): Record<string, unknown> {
  return {
    host: 'smtp.amsterdam.example',
    port,
    secure: false,
    user: 'apps@amsterdam.example',
    passwordFile,
    name: 'City of Amsterdam',
  };
}

describe('deployment-managed organization app settings', () => {
  beforeEach(async () => {
    setArgv({ aesSecret });
    directory = await mkdtemp(join(tmpdir(), 'appsemble-organization-app-settings-'));
    configurationPath = join(directory, 'configuration.yaml');
    passwordFile = join(directory, 'password');
    await writeFile(passwordFile, 'smtp-password\n');
    await Organization.create({ id: 'amsterdam', name: 'Amsterdam' });
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it('gives the apps of an organization its SMTP connection', async () => {
    await configure({ amsterdam: { email: email() } });

    expect(await getInheritedAppSetting('email', 'amsterdam')).toStrictEqual({
      source: 'organization',
      locked: false,
      value: {
        host: 'smtp.amsterdam.example',
        port: 587,
        secure: false,
        user: 'apps@amsterdam.example',
        name: 'City of Amsterdam',
      },
      secrets: { password: 'smtp-password' },
    });
  });

  it('gives the apps of an organization its login provider with default claims', async () => {
    await configure({
      amsterdam: {
        login: {
          issuer: 'https://login.amsterdam.example/realms/apps',
          clientId: 'amsterdam-apps',
          clientSecretFile: passwordFile,
          name: 'Amsterdam account',
        },
      },
    });

    expect(await getInheritedAppSetting('login', 'amsterdam')).toStrictEqual({
      source: 'organization',
      locked: false,
      value: {
        issuer: 'https://login.amsterdam.example/realms/apps',
        clientId: 'amsterdam-apps',
        name: 'Amsterdam account',
        icon: 'user',
        scope: 'openid email profile',
        groupClaim: 'groups',
      },
      secrets: { clientSecret: 'smtp-password' },
    });
  });

  it('locks a connection for the apps of an organization', async () => {
    await configure({ amsterdam: { email: { ...email(), locked: true } } });

    expect((await getInheritedAppSetting('email', 'amsterdam'))?.locked).toBe(true);
  });

  it('updates a connection and removes connections no longer declared', async () => {
    await Organization.create({ id: 'appsemble', name: 'Appsemble' });
    await configure({ amsterdam: { email: email() }, appsemble: { email: email() } });
    await configure({ amsterdam: { email: email(465) } });

    expect({
      amsterdam: (await getInheritedAppSetting('email', 'amsterdam'))?.value.port,
      appsemble: await getInheritedAppSetting('email', 'appsemble'),
    }).toStrictEqual({ amsterdam: 465, appsemble: null });
  });

  it.each([
    ['an unknown organization', { unknown: { email: email() } }],
    ['an unknown setting group', { amsterdam: { storage: email() } }],
    ['an incomplete setting', { amsterdam: { email: { ...email(), host: undefined } } }],
  ])('rejects %s without changing the settings', async (name, configuration) => {
    await configure({ amsterdam: { email: email() } });

    await expect(configure(configuration)).rejects.toThrow(/Command failed/);
    expect((await getInheritedAppSetting('email', 'amsterdam'))?.source).toBe('organization');
  });
});
