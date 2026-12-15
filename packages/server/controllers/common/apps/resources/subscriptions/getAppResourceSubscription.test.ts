import { request, setTestApp } from 'axios-test-instance';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  type App,
  getAppDB,
  Organization,
  OrganizationMember,
  type User,
} from '../../../../../models/index.js';
import { setArgv } from '../../../../../utils/argv.js';
import { createServer } from '../../../../../utils/createServer.js';
import {
  authorizeAppMember,
  createTestAppMember,
  createTestUser,
} from '../../../../../utils/test/authorization.js';
import { exampleApp } from '../../../../../utils/test/exampleApp.js';

let organization: Organization;
let user: User;
let app: App;

describe('getAppResourceSubscription', () => {
  beforeAll(async () => {
    vi.useFakeTimers();
    setArgv({ host: 'http://localhost', secret: 'test' });
    const server = await createServer();
    await setTestApp(server);
  });

  beforeEach(async () => {
    // https://github.com/vitest-dev/vitest/issues/1154#issuecomment-1138717832
    vi.clearAllTimers();
    vi.setSystemTime(0);
    user = await createTestUser();
    organization = await Organization.create({
      id: 'testorganization',
      name: 'Test Organization',
    });
    await OrganizationMember.create({
      UserId: user.id,
      OrganizationId: organization.id,
      role: 'Maintainer',
    });
    app = await exampleApp(organization.id);
  });

  afterAll(() => {
    vi.useRealTimers();
  });

  it('should fetch resource subscriptions', async () => {
    const appMember = await createTestAppMember(app.id);
    const { AppSubscription, Resource } = await getAppDB(1);
    await AppSubscription.create({
      endpoint: 'https://example.com',
      p256dh: 'abc',
      auth: 'def',
    });
    const resource = await Resource.create({
      type: 'testResource',
      data: { foo: 'I am Foo.' },
    });
    authorizeAppMember(app, appMember);
    await request.patch(`/api/apps/${app.id}/subscriptions`, {
      endpoint: 'https://example.com',
      resource: 'testResource',
      resourceId: resource.id,
      action: 'update',
      value: true,
    });

    const response = await request.get(
      `/api/apps/${app.id}/resources/testResource/${resource.id}/subscriptions`,
      { params: { endpoint: 'https://example.com' } },
    );

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      {
        "delete": false,
        "id": 1,
        "update": true,
      }
    `);
  });

  it('should return normally if user is not subscribed to the specific resource', async () => {
    const appMember = await createTestAppMember(app.id);
    const { AppSubscription, Resource } = await getAppDB(1);
    await AppSubscription.create({
      endpoint: 'https://example.com',
      p256dh: 'abc',
      auth: 'def',
    });
    const resource = await Resource.create({
      type: 'testResource',
      data: { foo: 'I am Foo.' },
    });

    authorizeAppMember(app, appMember);
    const response = await request.get(
      `/api/apps/${app.id}/resources/testResource/${resource.id}/subscriptions`,
      { params: { endpoint: 'https://example.com' } },
    );

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      {
        "delete": false,
        "id": 1,
        "update": false,
      }
    `);
  });

  it('should 404 if resource is not found', async () => {
    const appMember = await createTestAppMember(app.id);

    const { AppSubscription } = await getAppDB(1);
    await AppSubscription.create({
      endpoint: 'https://example.com',
      p256dh: 'abc',
      auth: 'def',
    });

    authorizeAppMember(app, appMember);
    const response = await request.get(
      `/api/apps/${app.id}/resources/testResource/0/subscriptions`,
      { params: { endpoint: 'https://example.com' } },
    );

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 404 Not Found
      Content-Type: application/json; charset=utf-8

      {
        "error": "Not Found",
        "message": "Resource not found.",
        "statusCode": 404,
      }
    `);
  });

  it('should 404 if the resource is of another type', async () => {
    const appMember = await createTestAppMember(app.id);
    const { Resource } = await getAppDB(app.id);
    const resource = await Resource.create({ type: 'testResourceB', data: { foo: 'bar' } });

    authorizeAppMember(app, appMember);
    const response = await request.get(
      `/api/apps/${app.id}/resources/testResource/${resource.id}/subscriptions`,
      { params: { endpoint: 'https://example.com' } },
    );

    expect(response).toMatchObject({ status: 404, data: { message: 'Resource not found.' } });
  });

  it('should 404 if the resource has expired', async () => {
    const appMember = await createTestAppMember(app.id);
    const { Resource } = await getAppDB(app.id);
    const resource = await Resource.create({
      type: 'testResource',
      data: { foo: 'bar' },
      expires: new Date(Date.now() - 1000),
    });

    authorizeAppMember(app, appMember);
    const response = await request.get(
      `/api/apps/${app.id}/resources/testResource/${resource.id}/subscriptions`,
      { params: { endpoint: 'https://example.com' } },
    );

    expect(response).toMatchObject({ status: 404, data: { message: 'Resource not found.' } });
  });

  it('should only find ephemeral resources in demo apps', async () => {
    await app.update({ demoMode: true });
    const appMember = await createTestAppMember(app.id);
    const { Resource } = await getAppDB(app.id);
    const seedResource = await Resource.create({
      type: 'testResource',
      data: { foo: 'bar' },
      seed: true,
    });
    const ephemeralResource = await Resource.create({
      type: 'testResource',
      data: { foo: 'bar' },
      ephemeral: true,
    });

    authorizeAppMember(app, appMember);
    const seedResponse = await request.get(
      `/api/apps/${app.id}/resources/testResource/${seedResource.id}/subscriptions`,
      { params: { endpoint: 'https://example.com' } },
    );
    const ephemeralResponse = await request.get(
      `/api/apps/${app.id}/resources/testResource/${ephemeralResource.id}/subscriptions`,
      { params: { endpoint: 'https://example.com' } },
    );

    expect(seedResponse).toMatchObject({ status: 404, data: { message: 'Resource not found.' } });
    expect(ephemeralResponse).toMatchObject({ status: 200, data: { id: ephemeralResource.id } });
  });

  it('should return 200 if user is not subscribed', async () => {
    const appMember = await createTestAppMember(app.id);

    const { Resource } = await getAppDB(1);
    const resource = await Resource.create({
      type: 'testResource',
      data: { foo: 'I am Foo.' },
    });
    authorizeAppMember(app, appMember);
    const response = await request.get(
      `/api/apps/${app.id}/resources/testResource/${resource.id}/subscriptions`,
      { params: { endpoint: 'https://example.com' } },
    );

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      {
        "delete": false,
        "id": 1,
        "update": false,
      }
    `);
  });
});
