import { createFormData } from '@appsemble/node-utils';
import { type App as AppType, PredefinedOrganizationRole } from '@appsemble/types';
import { request, setTestApp } from 'axios-test-instance';
import { QueryTypes, type Sequelize } from 'sequelize';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  App,
  BlockAsset,
  BlockVersion,
  DeploymentAppSetting,
  Organization,
  OrganizationMember,
  type User,
} from '../../../models/index.js';
import { setArgv } from '../../../utils/argv.js';
import { createServer } from '../../../utils/createServer.js';
import { encrypt } from '../../../utils/crypto.js';
import { authorizeStudio, createTestUser } from '../../../utils/test/authorization.js';
import { getRootDB } from '../../../utils/test/testSchema.js';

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

function appForm(
  OrganizationId: string,
  name: string,
  fields: Record<string, unknown> = {},
): ReturnType<typeof createFormData> {
  return createFormData({
    ...fields,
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

  afterAll(async () => {
    await dropAppDatabases();
    for (const databaseUser of [organizationUser, appUser]) {
      await rootDB.query(`DROP ROLE IF EXISTS ${databaseUser}`);
    }
    await rootDB.close();
  });

  it('should create the database of a new app on the database server of its organization', async () => {
    await DeploymentAppSetting.create({
      OrganizationId: 'testorganization',
      ...databaseServer(organizationUser),
    });

    const app = await createApp('testorganization', 'Test App');
    const other = await createApp('other', 'Other App');
    const responses = await Promise.all(
      [app, other].map(({ id }) => request.get(`/api/apps/${id}/database`)),
    );

    expect(responses.map(({ data }) => data)).toStrictEqual([
      { source: 'organization', host: otherHost, port, name: `app-${app.id}` },
      { source: 'server', host, port, name: `app-${other.id}` },
    ]);
    expect(await databaseOwners()).toStrictEqual({
      [`app-${app.id}`]: organizationUser,
      [`app-${other.id}`]: serverUser,
    });
  });

  it('should create the database of an app on the database server the deployment gives it', async () => {
    await DeploymentAppSetting.create({
      OrganizationId: 'testorganization',
      ...databaseServer(organizationUser),
    });
    await DeploymentAppSetting.create({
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
    });
    expect(await databaseOwners()).toStrictEqual({
      [`app-${app.id}`]: appUser,
      [`app-${other.id}`]: organizationUser,
    });
  });

  it('should give the database server of an app key only to the app with that path in that organization', async () => {
    await DeploymentAppSetting.create({
      OrganizationId: 'other',
      path: 'payroll',
      ...databaseServer(appUser),
    });

    const app = await createApp('testorganization', 'Payroll');
    const other = await createApp('other', 'Other App');

    expect(await databaseOwners()).toStrictEqual({
      [`app-${app.id}`]: serverUser,
      [`app-${other.id}`]: serverUser,
    });
  });

  it('should keep the database of an app where it is when its organization gets a database server', async () => {
    const app = await createApp('testorganization', 'Test App');
    await DeploymentAppSetting.create({
      OrganizationId: 'testorganization',
      ...databaseServer(organizationUser),
    });

    const { data } = await request.get(`/api/apps/${app.id}/database`);

    expect(data).toMatchObject({ source: 'server' });
    expect(await databaseOwners()).toStrictEqual({ [`app-${app.id}`]: serverUser });
  });

  it('should tell apps from before the levels on the server apart from those elsewhere', async () => {
    setArgv({ ...argv, databaseHost: host, databasePort: port });
    const apps = await Promise.all(
      [
        { dbHost: host, dbPort: port },
        { dbHost: 'db.example.com', dbPort: port, dbName: 'external' },
        { dbHost: host, dbPort: port + 1 },
      ].map(async (database, index) => {
        const app = await App.create({
          OrganizationId: 'testorganization',
          path: `app-${index}`,
          definition: { name: 'Test App' },
          vapidPublicKey: 'a',
          vapidPrivateKey: 'b',
        });
        return app.update({ ...database, dbSource: null });
      }),
    );

    const responses = await Promise.all(
      apps.map(({ id }) => request.get(`/api/apps/${id}/database`)),
    );

    expect(responses.map(({ data }) => [data.source, data.name])).toStrictEqual([
      ['server', `app-${apps[0].id}`],
      ['app', 'external'],
      ['app', `app-${apps[2].id}`],
    ]);
  });

  it('should not show the database server of an app to members who may not read its settings', async () => {
    const app = await createApp('testorganization', 'Test App');
    await OrganizationMember.update(
      { role: PredefinedOrganizationRole.AppTranslator },
      { where: { OrganizationId: 'testorganization', UserId: user.id } },
    );

    const { status } = await request.get(`/api/apps/${app.id}/database`);

    expect(status).toBe(403);
  });

  it('should ignore database values which an app sends', async () => {
    const values = {
      dbHost: 'db.example.com',
      dbPort: 6543,
      dbUser: 'external',
      dbPassword: password,
      dbName: 'external',
    };

    const { data: app } = await request.post<AppType>(
      '/api/apps',
      appForm('testorganization', 'Test App', values),
    );
    const { data: created } = await request.get(`/api/apps/${app.id}/database`);
    const { status } = await request.patch(`/api/apps/${app.id}`, createFormData(values));
    const { data: patched } = await request.get(`/api/apps/${app.id}/database`);

    const database = { source: 'server', host, port, name: `app-${app.id}` };
    expect([created, status, patched]).toStrictEqual([database, 200, database]);
    expect(await databaseOwners()).toStrictEqual({ [`app-${app.id}`]: serverUser });
  });

  it('should create the database of a new app on the locked database server of its organization', async () => {
    await DeploymentAppSetting.create({
      OrganizationId: 'testorganization',
      locked: true,
      ...databaseServer(organizationUser),
    });
    await DeploymentAppSetting.create({
      OrganizationId: 'testorganization',
      path: 'payroll',
      ...databaseServer(appUser),
    });

    const app = await createApp('testorganization', 'Payroll');
    const { data } = await request.get(`/api/apps/${app.id}/database`);

    expect(data).toStrictEqual({
      source: 'organization',
      host: otherHost,
      port,
      name: `app-${app.id}`,
    });
    expect(await databaseOwners()).toStrictEqual({ [`app-${app.id}`]: organizationUser });
  });

  it('should create the databases of new apps on its own server when the server fixed it', async () => {
    await DeploymentAppSetting.create({
      OrganizationId: null,
      group: 'database',
      value: null,
      locked: true,
    });
    await DeploymentAppSetting.create({
      OrganizationId: 'testorganization',
      ...databaseServer(organizationUser),
    });
    await DeploymentAppSetting.create({
      OrganizationId: 'testorganization',
      path: 'payroll',
      ...databaseServer(appUser),
    });

    const app = await createApp('testorganization', 'Payroll');
    const { data } = await request.get(`/api/apps/${app.id}/database`);

    expect(data).toStrictEqual({
      source: 'server',
      host,
      port,
      name: `app-${app.id}`,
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
    await DeploymentAppSetting.create({
      OrganizationId: 'testorganization',
      ...databaseServer(organizationUser),
    });
    const app = await createApp('testorganization', 'Test App');

    await App.destroy({ where: { id: app.id }, force: true, individualHooks: true });

    expect(await databaseOwners()).toStrictEqual({});
  });
});
