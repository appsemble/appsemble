import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { AppPathSetting, getDB, Organization } from '../models/index.js';
import { getInheritedAppSetting } from '../utils/appSettings.js';
import { setArgv } from '../utils/argv.js';
import { decrypt } from '../utils/crypto.js';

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

function database(host: string): Record<string, unknown> {
  return { host, port: 5432, user: 'apps', passwordFile, ssl: true };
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

  it('gives an organization and a single app their own database servers', async () => {
    await configure({
      amsterdam: { database: database('db.amsterdam.example') },
      'amsterdam/payroll': { database: database('payroll-db.amsterdam.example') },
    });

    expect(await getInheritedAppSetting('database', 'amsterdam')).toStrictEqual({
      source: 'organization',
      locked: false,
      value: { host: 'db.amsterdam.example', port: 5432, user: 'apps', ssl: true },
      secrets: { password: 'smtp-password' },
    });
    const [app] = await AppPathSetting.findAll({ raw: true });
    expect({
      ...app,
      secrets: JSON.parse(decrypt(app.secrets!, aesSecret)),
    }).toStrictEqual({
      OrganizationId: 'amsterdam',
      path: 'payroll',
      group: 'database',
      value: { host: 'payroll-db.amsterdam.example', port: 5432, user: 'apps', ssl: true },
      secrets: { password: 'smtp-password' },
      created: expect.any(Date),
      updated: expect.any(Date),
    });
  });

  it('removes the database server of an app no longer declared', async () => {
    await configure({ 'amsterdam/payroll': { database: database('db.amsterdam.example') } });
    await configure({ amsterdam: { email: email() } });

    expect(await AppPathSetting.count()).toBe(0);
  });

  // The settings are built in the test, after `beforeEach` has created the password file.
  it.each([
    ['an unknown organization', () => ({ unknown: { email: email() } })],
    ['an unknown setting group', () => ({ amsterdam: { storage: email() } })],
    ['an incomplete setting', () => ({ amsterdam: { email: { ...email(), host: undefined } } })],
    ['an app setting other than the database', () => ({ 'amsterdam/payroll': { email: email() } })],
    [
      'a locked app setting',
      () => ({
        'amsterdam/payroll': { database: { ...database('db.amsterdam.example'), locked: true } },
      }),
    ],
  ])('rejects %s without changing the settings', async (name, configuration) => {
    await configure({ amsterdam: { email: email() } });

    await expect(configure(configuration())).rejects.toThrow(/Command failed/);
    expect((await getInheritedAppSetting('email', 'amsterdam'))?.source).toBe('organization');
  });
});
