import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { App, getDB, Organization } from '../models/index.js';
import {
  type AppSettingWithSecrets,
  type InheritedAppSettingWithSecrets,
  resolveAppSetting,
  resolveInheritedAppSetting,
} from '../utils/appSettings.js';
import { setArgv } from '../utils/argv.js';

const aesSecret = 'app-settings-test-key';
let directory: string;
let configurationPath: string;
let passwordFile: string;

/**
 * Run `configure-app-settings` with a configuration.
 *
 * @param configuration The app settings of the server and the organizations.
 * @param smtpHost The SMTP server of the installation.
 */
async function configure(configuration: Record<string, unknown>, smtpHost?: string): Promise<void> {
  await writeFile(configurationPath, JSON.stringify(configuration));
  try {
    await promisify(execFile)(
      process.execPath,
      [
        '--import',
        'tsx',
        'packages/server/bin.ts',
        'configure-app-settings',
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
          // eslint-disable-next-line @typescript-eslint/naming-convention
          SMTP_HOST: smtpHost ?? '',
        },
      },
    );
  } catch (error) {
    const { message, stdout } = error as Error & { stdout: string };
    throw new Error(`${message}\n${stdout}`, { cause: error });
  }
}

function database(host: string): Record<string, unknown> {
  return { host, port: 5432, user: 'apps', passwordFile, ssl: true };
}

/**
 * Create an app and read the database server it got.
 *
 * @param path The path of the app in the organization `amsterdam`.
 * @returns The recorded host, user and source of the app's database server.
 */
async function createDatabase(path: string): Promise<Partial<App>> {
  const { dbHost, dbSource, dbUser } = await App.create({
    OrganizationId: 'amsterdam',
    path,
    definition: { name: path, defaultPage: 'Home' },
    vapidPublicKey: 'a',
    vapidPrivateKey: 'b',
  });
  return { dbHost, dbSource, dbUser };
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

function login(): Record<string, unknown> {
  return {
    issuer: 'https://login.amsterdam.example/realms/apps',
    clientId: 'amsterdam-apps',
    clientSecretFile: passwordFile,
    name: 'Amsterdam account',
  };
}

/**
 * Resolve the SMTP connection of an app without one of its own.
 *
 * @param OrganizationId The organization of the app.
 * @returns The SMTP connection the app uses.
 */
async function resolveEmail(
  OrganizationId: string,
): Promise<AppSettingWithSecrets<'email'> | null> {
  const app = await App.create({
    OrganizationId,
    definition: { name: 'Parking permits', defaultPage: 'Home' },
    vapidPublicKey: 'a',
    vapidPrivateKey: 'b',
  });
  try {
    return await resolveAppSetting('email', app.id);
  } finally {
    await app.destroy({ force: true });
  }
}

/**
 * Resolve the login provider which an app of an organization inherits.
 *
 * @param OrganizationId The organization of the app.
 * @returns The login provider the app inherits.
 */
async function resolveLogin(
  OrganizationId: string,
): Promise<InheritedAppSettingWithSecrets<'login'> | null> {
  const app = await App.create({
    OrganizationId,
    definition: { name: 'Parking permits', defaultPage: 'Home' },
    vapidPublicKey: 'a',
    vapidPrivateKey: 'b',
  });
  try {
    return await resolveInheritedAppSetting('login', app.id);
  } finally {
    await app.destroy({ force: true });
  }
}

describe('configure-app-settings', () => {
  beforeEach(async () => {
    setArgv({ aesSecret, smtpHost: 'smtp.appsemble.example' });
    directory = await mkdtemp(join(tmpdir(), 'appsemble-app-settings-'));
    configurationPath = join(directory, 'configuration.yaml');
    passwordFile = join(directory, 'password');
    await writeFile(passwordFile, 'smtp-password\n');
    await Organization.create({ id: 'amsterdam', name: 'Amsterdam' });
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it('gives the apps of an organization its SMTP connection', async () => {
    await configure({ organizations: { amsterdam: { email: { value: email() } } } });

    expect(await resolveEmail('amsterdam')).toStrictEqual({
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
    await configure({ organizations: { amsterdam: { email: { value: email(), locked: true } } } });

    expect((await resolveEmail('amsterdam'))?.locked).toBe(true);
  });

  it('gives the apps of an organization a relay without authentication', async () => {
    const { host, port, secure } = email();
    await configure({
      organizations: {
        amsterdam: { email: { value: { host, port, secure, from: 'parkeren@amsterdam.example' } } },
      },
    });

    expect(await resolveEmail('amsterdam')).toMatchObject({
      value: { host, port, secure, from: 'parkeren@amsterdam.example' },
      secrets: {},
    });
  });

  it('gives apps the Sentry DSN of their organization, else of the server', async () => {
    await Organization.create({ id: 'appsemble', name: 'Appsemble' });
    const server = { dsn: 'https://apps@sentry.example.com/2', environment: 'production' };
    const organization = { dsn: 'https://apps@sentry.amsterdam.example/3' };
    await configure({
      server: { sentry: { value: server } },
      organizations: { amsterdam: { sentry: { value: organization } } },
    });
    const [amsterdam, appsemble] = await App.bulkCreate(
      ['amsterdam', 'appsemble'].map((OrganizationId) => ({
        OrganizationId,
        definition: { name: 'Parking permits', defaultPage: 'Home' },
        vapidPublicKey: 'a',
        vapidPrivateKey: 'b',
      })),
    );

    expect({
      amsterdam: await resolveAppSetting('sentry', amsterdam.id),
      appsemble: await resolveAppSetting('sentry', appsemble.id),
    }).toStrictEqual({
      amsterdam: { source: 'organization', locked: false, value: organization, secrets: {} },
      appsemble: { source: 'server', locked: false, value: server, secrets: {} },
    });
  });

  it('locks the SMTP connection of the installation for all apps', async () => {
    await configure(
      {
        server: { email: { locked: true } },
        organizations: { amsterdam: { email: { value: email() } } },
      },
      'smtp.appsemble.example',
    );

    expect(await resolveEmail('amsterdam')).toMatchObject({
      source: 'server',
      locked: true,
      value: { host: 'smtp.appsemble.example' },
    });
  });

  it('gives all apps the login provider of the server with its defaults', async () => {
    await configure({
      server: {
        login: {
          value: {
            issuer: 'https://login.appsemble.example/realms/apps',
            clientId: 'appsemble-apps',
            clientSecretFile: passwordFile,
            name: 'Appsemble account',
          },
        },
      },
    });

    expect(await resolveLogin('amsterdam')).toStrictEqual({
      source: 'server',
      locked: false,
      value: {
        issuer: 'https://login.appsemble.example/realms/apps',
        clientId: 'appsemble-apps',
        name: 'Appsemble account',
        icon: 'user',
        scope: 'openid email profile',
        groupClaim: 'groups',
        trustEmail: false,
      },
      secrets: { clientSecret: 'smtp-password' },
    });
  });

  it('locks a login provider which trusts verified email addresses', async () => {
    await configure({
      organizations: {
        amsterdam: { login: { value: { ...login(), trustEmail: true }, locked: true } },
      },
    });

    expect(await resolveLogin('amsterdam')).toMatchObject({
      source: 'organization',
      locked: true,
      value: { trustEmail: true },
    });
  });

  it('gives the apps of an organization its login provider', async () => {
    await configure({
      organizations: {
        amsterdam: {
          login: {
            value: {
              issuer: 'https://login.amsterdam.example/realms/apps',
              clientId: 'amsterdam-apps',
              clientSecretFile: passwordFile,
              name: 'Amsterdam account',
              icon: 'building',
              scope: 'openid email',
              groupClaim: 'roles',
              trustEmail: true,
            },
          },
        },
      },
    });

    expect(await resolveLogin('amsterdam')).toMatchObject({
      source: 'organization',
      value: { icon: 'building', scope: 'openid email', groupClaim: 'roles', trustEmail: true },
    });
  });

  it('updates a connection and removes connections no longer declared', async () => {
    await Organization.create({ id: 'appsemble', name: 'Appsemble' });
    await configure({
      organizations: {
        amsterdam: { email: { value: email() } },
        appsemble: { email: { value: email() } },
      },
    });
    await configure({ organizations: { amsterdam: { email: { value: email(465) } } } });

    expect({
      amsterdam: (await resolveEmail('amsterdam'))?.value.port,
      appsemble: (await resolveEmail('appsemble'))?.source,
    }).toStrictEqual({ amsterdam: 465, appsemble: 'server' });
  });

  it('removes all settings with an empty configuration', async () => {
    await configure(
      {
        server: { email: { locked: true } },
        organizations: { amsterdam: { email: { value: email(), locked: true } } },
      },
      'smtp.appsemble.example',
    );
    await configure({});

    expect(await resolveEmail('amsterdam')).toMatchObject({ source: 'server', locked: false });
  });

  it('gives the app with a path a database server of its own when it is created', async () => {
    await configure({
      organizations: { amsterdam: { database: { value: database('db.amsterdam.example') } } },
      apps: { 'amsterdam/payroll': { database: { value: database('payroll.amsterdam.example') } } },
    });

    expect([await createDatabase('payroll'), await createDatabase('permits')]).toStrictEqual([
      { dbHost: 'payroll.amsterdam.example', dbUser: 'apps', dbSource: 'app' },
      { dbHost: 'db.amsterdam.example', dbUser: 'apps', dbSource: 'organization' },
    ]);
  });

  it('removes the database server of an app no longer declared', async () => {
    await configure({
      apps: { 'amsterdam/payroll': { database: { value: database('payroll.amsterdam.example') } } },
    });
    await configure({});

    expect(await createDatabase('payroll')).toMatchObject({ dbSource: 'server' });
  });

  it.each([
    [
      'an unknown organization',
      () => ({ organizations: { unknown: { email: { value: email() } } } }),
      'Organization not found: unknown',
    ],
    [
      'an unknown setting group',
      () => ({ organizations: { amsterdam: { storage: { value: email() } } } }),
      'Unknown app setting group storage for organization amsterdam.',
    ],
    [
      'an incomplete setting',
      () => ({
        organizations: { amsterdam: { email: { value: { ...email(), host: undefined } } } },
      }),
      'Invalid email app setting for organization amsterdam',
    ],
    [
      'an organization setting without a value',
      () => ({ organizations: { amsterdam: { email: { locked: true } } } }),
      'The email app setting for amsterdam has no value.',
    ],
    [
      'a user without a password',
      () => ({
        organizations: {
          amsterdam: { email: { value: { ...email(), passwordFile: undefined } } },
        },
      }),
      'Invalid email app setting for organization amsterdam',
    ],
    [
      'a Sentry DSN without a key',
      () => ({
        organizations: {
          amsterdam: { sentry: { value: { dsn: 'https://sentry.example.com/2' } } },
        },
      }),
      'Invalid sentry app setting for organization amsterdam',
    ],
    [
      'a locked login provider of the server without trustEmail',
      () => ({ server: { login: { value: login(), locked: true } } }),
      'The login app setting of the server is locked, so it needs trustEmail: true.',
    ],
    [
      'a locked login provider of an organization without trustEmail',
      () => ({ organizations: { amsterdam: { login: { value: login(), locked: true } } } }),
      'The login app setting of organization amsterdam is locked, so it needs trustEmail: true.',
    ],
    [
      'a server value of email',
      () => ({ server: { email: { value: email() } } }),
      'The server value of the email app setting comes from the server configuration, so it can only be locked.',
    ],
    [
      'an app of an unknown organization',
      () => ({ apps: { 'unknown/payroll': { database: { value: database('db.example') } } } }),
      'Organization not found: unknown',
    ],
    [
      'an app key without a path',
      () => ({ apps: { amsterdam: { database: { value: database('db.example') } } } }),
      'The app key amsterdam must be `<organization ID>/<app path>`.',
    ],
    [
      'an app key with a path which no app can have',
      () => ({ apps: { 'amsterdam/Payroll': { database: { value: database('db.example') } } } }),
      'The app key amsterdam/Payroll must be `<organization ID>/<app path>`.',
    ],
    [
      'an app key with more than one path',
      () => ({ apps: { 'amsterdam/a/b': { database: { value: database('db.example') } } } }),
      'The app key amsterdam/a/b must be `<organization ID>/<app path>`.',
    ],
    [
      'an app setting other than the database',
      () => ({ apps: { 'amsterdam/payroll': { email: { value: email() } } } }),
      'The app amsterdam/payroll takes only a database setting, not email.',
    ],
    [
      'a locked app setting',
      () => ({
        apps: {
          'amsterdam/payroll': { database: { value: database('db.example'), locked: true } },
        },
      }),
      'The database app setting for amsterdam/payroll needs a value and no lock.',
    ],
    [
      'a server lock of email without an SMTP server',
      () => ({ server: { email: { locked: true } } }),
      'The email app setting is locked, but the server has no value for it.',
    ],
  ])('rejects %s without changing the settings', async (name, configuration, message) => {
    await configure({ organizations: { amsterdam: { email: { value: email() } } } });

    await expect(configure(configuration())).rejects.toThrow(message);
    expect((await resolveEmail('amsterdam'))?.source).toBe('organization');
  });
});
