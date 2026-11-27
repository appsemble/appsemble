import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createFormData } from '@appsemble/node-utils';
import { type App as AppType, PredefinedOrganizationRole } from '@appsemble/types';
import { request, setTestApp } from 'axios-test-instance';
import { QueryTypes, type Sequelize } from 'sequelize';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  App,
  AppPathSetting,
  BlockAsset,
  BlockVersion,
  Organization,
  OrganizationAppSetting,
  OrganizationMember,
  type User,
} from '../../../models/index.js';
import { loadServerAppSettings } from '../../../utils/appSettings.js';
import { setArgv } from '../../../utils/argv.js';
import { createServer } from '../../../utils/createServer.js';
import { encrypt } from '../../../utils/crypto.js';
import { authorizeStudio, createTestUser } from '../../../utils/test/authorization.js';
import { createTestDBWithUser, getRootDB } from '../../../utils/test/testSchema.js';

const argv = { host: 'http://localhost', secret: 'test', aesSecret: 'testSecret' };
const host = process.env.DATABASE_HOST || 'localhost';
const port = Number(process.env.DATABASE_PORT) || 54_321;
const serverUser = process.env.DATABASE_USER || 'admin';
// Host names are case-insensitive, so this name reaches the test database server, while the server
// treats it as a database server other than its own.
const otherHost = host.toUpperCase();

// Users of the test database server with only the rights the docs ask for. They stand in for the
// users of the database servers of an organization and of a single app.
const organizationUser = 'test_organization_database';
const appUser = 'test_app_database';
const password = 'database-password';

const databaseOwnersQuery =
  "SELECT datname, pg_get_userbyid(datdba) AS owner FROM pg_database WHERE datname ~ '^app-[0-9]+$'";
const leftoverDatabasesQuery = `SELECT datname FROM pg_database WHERE datname ~ '^app-[0-9]+$' OR pg_get_userbyid(datdba) IN ('${organizationUser}', '${appUser}')`;

let rootDB: Sequelize;
let user: User;

function databaseServer(databaseUser: string): Record<string, unknown> {
  return {
    group: 'database',
    value: { host: otherHost, port, user: databaseUser, ssl: false },
    secrets: encrypt(JSON.stringify({ password }), argv.aesSecret),
  };
}

function appForm(OrganizationId: string, name: string): ReturnType<typeof createFormData> {
  return createFormData({
    OrganizationId,
    yaml: `name: ${name}\ndefaultPage: Page\npages:\n  - name: Page\n    blocks:\n      - type: test\n        version: 0.0.0\n`,
  });
}

async function createApp(OrganizationId: string, name: string): Promise<AppType> {
  const { data } = await request.post<AppType>('/api/apps', appForm(OrganizationId, name));
  return data;
}

/**
 * @returns The users which own the app databases on the test database server.
 */
async function databaseOwners(): Promise<Record<string, string>> {
  const rows = await rootDB.query<{ datname: string; owner: string }>(databaseOwnersQuery, {
    type: QueryTypes.SELECT,
  });
  return Object.fromEntries(rows.map(({ datname, owner }) => [datname, owner]));
}

async function dropAppDatabases(): Promise<void> {
  const rows = await rootDB.query<{ datname: string }>(leftoverDatabasesQuery, {
    type: QueryTypes.SELECT,
  });
  for (const { datname } of rows) {
    await rootDB.query(`DROP DATABASE "${datname}" WITH (FORCE)`);
  }
}

describe('inherited database server', () => {
  beforeAll(async () => {
    setArgv(argv);
    await setTestApp(await createServer());
    rootDB = getRootDB();
    await dropAppDatabases();
    for (const databaseUser of [organizationUser, appUser]) {
      await rootDB.query(`DROP ROLE IF EXISTS ${databaseUser}`);
      await rootDB.query(`CREATE ROLE ${databaseUser} LOGIN CREATEDB PASSWORD '${password}'`);
    }
  });

  beforeEach(async () => {
    setArgv(argv);
    // App IDs start at 1 in every test, so the right user creates each app database.
    await dropAppDatabases();
    user = await createTestUser();
    for (const id of ['testorganization', 'other']) {
      await Organization.create({ id, name: id });
      await OrganizationMember.create({
        OrganizationId: id,
        UserId: user.id,
        role: PredefinedOrganizationRole.Owner,
      });
    }
    await Organization.create({ id: 'appsemble', name: 'Appsemble' });
    const blockVersion = await BlockVersion.create({
      name: 'test',
      OrganizationId: 'appsemble',
      version: '0.0.0',
    });
    await BlockAsset.bulkCreate(
      ['test.css', 'test.js'].map((filename) => ({
        BlockVersionId: blockVersion.id,
        OrganizationId: 'appsemble',
        filename,
        content: Buffer.from(''),
      })),
    );
    authorizeStudio(user);
  });

  afterEach(async () => {
    await loadServerAppSettings();
  });

  afterAll(async () => {
    await dropAppDatabases();
    for (const databaseUser of [organizationUser, appUser]) {
      await rootDB.query(`DROP ROLE IF EXISTS ${databaseUser}`);
    }
    await rootDB.close();
  });

  it('should create the database of a new app on the database server of its organization', async () => {
    await OrganizationAppSetting.create({
      OrganizationId: 'testorganization',
      ...databaseServer(organizationUser),
    });

    const app = await createApp('testorganization', 'Test App');
    const other = await createApp('other', 'Other App');
    const responses = await Promise.all(
      [app, other].map(({ id }) => request.get(`/api/apps/${id}/database`)),
    );

    expect(responses.map(({ data }) => data)).toStrictEqual([
      { source: 'organization', host: otherHost, port, name: `app-${app.id}`, locked: false },
      { source: 'server', host, port, name: `app-${other.id}`, locked: false },
    ]);
    expect(await databaseOwners()).toStrictEqual({
      [`app-${app.id}`]: organizationUser,
      [`app-${other.id}`]: serverUser,
    });
  });

  it('should create the database of an app on the database server the deployment gives it', async () => {
    await OrganizationAppSetting.create({
      OrganizationId: 'testorganization',
      ...databaseServer(organizationUser),
    });
    await AppPathSetting.create({
      OrganizationId: 'testorganization',
      path: 'payroll',
      ...databaseServer(appUser),
    });

    const app = await createApp('testorganization', 'Payroll');
    const other = await createApp('testorganization', 'Other App');
    const { data } = await request.get(`/api/apps/${app.id}/database`);

    expect(data).toStrictEqual({
      source: 'app',
      host: otherHost,
      port,
      name: `app-${app.id}`,
      locked: false,
    });
    expect(await databaseOwners()).toStrictEqual({
      [`app-${app.id}`]: appUser,
      [`app-${other.id}`]: organizationUser,
    });
  });

  it('should keep the database of an app where it is when its organization gets a database server', async () => {
    const app = await createApp('testorganization', 'Test App');
    await OrganizationAppSetting.create({
      OrganizationId: 'testorganization',
      ...databaseServer(organizationUser),
    });

    const { data } = await request.get(`/api/apps/${app.id}/database`);

    expect(data).toMatchObject({ source: 'server' });
    expect(await databaseOwners()).toStrictEqual({ [`app-${app.id}`]: serverUser });
  });

  it('should tell apps which name their own database server apart from those on the server', async () => {
    setArgv({ ...argv, databaseHost: host, databasePort: port });
    const apps = await Promise.all(
      [host, 'db.example.com'].map((dbHost, index) =>
        App.create({
          OrganizationId: 'testorganization',
          path: `app-${index}`,
          definition: { name: 'Test App' },
          vapidPublicKey: 'a',
          vapidPrivateKey: 'b',
          dbHost,
          dbPort: port,
        }),
      ),
    );

    const responses = await Promise.all(
      apps.map(({ id }) => request.get(`/api/apps/${id}/database`)),
    );

    expect(responses.map(({ data }) => data.source)).toStrictEqual(['server', 'app']);
  });

  it('should show a database server which an app names through the API as its own', async () => {
    await OrganizationAppSetting.create({
      OrganizationId: 'testorganization',
      ...databaseServer(organizationUser),
    });
    const app = await createApp('testorganization', 'Test App');
    const external = await createTestDBWithUser({
      dbName: 'external',
      dbUser: 'external',
      dbPassword: password,
    });

    await request.patch(`/api/apps/${app.id}`, createFormData({ dbHost: otherHost, dbPort: port }));
    const { data: unchanged } = await request.get(`/api/apps/${app.id}/database`);
    await request.patch(
      `/api/apps/${app.id}`,
      createFormData({ ...external, dbPassword: password }),
    );
    const { data } = await request.get(`/api/apps/${app.id}/database`);

    expect(unchanged).toMatchObject({ source: 'organization', host: otherHost });
    expect(data).toStrictEqual({
      source: 'app',
      host,
      port,
      name: external!.dbName,
      locked: false,
    });
  });

  it('should refuse database values of apps when the organization fixed its database server', async () => {
    await OrganizationAppSetting.create({
      OrganizationId: 'testorganization',
      locked: true,
      ...databaseServer(organizationUser),
    });
    await AppPathSetting.create({
      OrganizationId: 'testorganization',
      path: 'payroll',
      ...databaseServer(appUser),
    });

    const app = await createApp('testorganization', 'Payroll');
    const { data } = await request.get(`/api/apps/${app.id}/database`);
    const refusals = await Promise.all([
      request.post(
        '/api/apps',
        createFormData({ OrganizationId: 'testorganization', yaml: '', dbHost: 'db.example.com' }),
      ),
      request.patch(`/api/apps/${app.id}`, createFormData({ dbName: 'payroll' })),
    ]);

    expect(data).toStrictEqual({
      source: 'organization',
      host: otherHost,
      port,
      name: `app-${app.id}`,
      locked: true,
    });
    expect(await databaseOwners()).toStrictEqual({ [`app-${app.id}`]: organizationUser });
    expect(refusals.map(({ data: body, status }) => [status, body.message])).toStrictEqual([
      [403, 'The database server of this app is fixed by the system administrator'],
      [403, 'The database server of this app is fixed by the system administrator'],
    ]);
  });

  it('should create the databases of new apps on its own server when the server fixed it', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'appsemble-app-settings-'));
    try {
      await writeFile(join(directory, 'app-settings.yaml'), 'database:\n  locked: true\n');
      await loadServerAppSettings(join(directory, 'app-settings.yaml'));
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
    await OrganizationAppSetting.create({
      OrganizationId: 'testorganization',
      ...databaseServer(organizationUser),
    });

    const app = await createApp('testorganization', 'Test App');
    const { data } = await request.get(`/api/apps/${app.id}/database`);

    expect(data).toStrictEqual({
      source: 'server',
      host,
      port,
      name: `app-${app.id}`,
      locked: true,
    });
    expect(await databaseOwners()).toStrictEqual({ [`app-${app.id}`]: serverUser });
  });

  it('should validate many new apps at once', async () => {
    const responses = await Promise.all(
      Array.from({ length: 16 }, (unused, index) =>
        request.post('/api/apps', appForm('testorganization', `App ${index}`), {
          params: { dryRun: true },
        }),
      ),
    );

    expect(responses.map(({ status }) => status)).toStrictEqual(
      Array.from({ length: 16 }, () => 204),
    );
  });

  it('should drop the database on the database server of its organization with the app', async () => {
    await OrganizationAppSetting.create({
      OrganizationId: 'testorganization',
      ...databaseServer(organizationUser),
    });
    const app = await createApp('testorganization', 'Test App');

    await App.destroy({ where: { id: app.id }, force: true, individualHooks: true });

    expect(await databaseOwners()).toStrictEqual({});
  });
});
