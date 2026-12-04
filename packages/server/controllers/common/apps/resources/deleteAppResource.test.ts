import { PredefinedAppRole } from '@appsemble/lang-sdk';
import { getAppAssetLocation, getS3FileBuffer, uploadS3File } from '@appsemble/node-utils';
import { PredefinedOrganizationRole } from '@appsemble/types';
import { request, setTestApp } from 'axios-test-instance';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import webpush from 'web-push';

import {
  type App,
  getAppDB,
  Organization,
  OrganizationMember,
  User,
} from '../../../../models/index.js';
import { setArgv } from '../../../../utils/argv.js';
import { createServer } from '../../../../utils/createServer.js';
import {
  authorizeAppMember,
  authorizeClientCredentials,
  authorizeStudio,
  createTestUser,
} from '../../../../utils/test/authorization.js';
import { exampleApp } from '../../../../utils/test/exampleApp.js';

let organization: Organization;
let user: User;
let app: App;
let originalSendNotification: typeof webpush.sendNotification;
let orgMember: OrganizationMember;

describe('deleteAppResource', () => {
  beforeAll(async () => {
    vi.useFakeTimers();
    setArgv({ host: 'http://localhost', secret: 'test' });
    const server = await createServer();
    await setTestApp(server);
    originalSendNotification = webpush.sendNotification;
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
    orgMember = await OrganizationMember.create({
      UserId: user.id,
      OrganizationId: organization.id,
      role: PredefinedOrganizationRole.Maintainer,
    });
    app = await exampleApp(organization.id);
  });

  afterAll(() => {
    webpush.sendNotification = originalSendNotification;
    vi.useRealTimers();
  });

  it('should be able to delete an existing resource', async () => {
    const { Resource } = await getAppDB(app.id);
    const resource = await Resource.create({
      type: 'testResource',
      data: { foo: 'I am Foo.' },
    });

    authorizeStudio();
    const responseGetA = await request.get(
      `/api/apps/${app.id}/resources/testResource/${resource.id}`,
    );

    expect(responseGetA).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8
      Etag: "UHjE7U6NKBMk2tfRqSaKp27oCs8vZgrzfmWnWFf_Gm8"

      {
        "$created": "1970-01-01T00:00:00.000Z",
        "$updated": "1970-01-01T00:00:00.000Z",
        "foo": "I am Foo.",
        "id": 1,
      }
    `);

    const response = await request.delete(
      `/api/apps/${app.id}/resources/testResource/${resource.id}`,
    );

    expect(response).toMatchInlineSnapshot('HTTP/1.1 204 No Content');

    const responseGetB = await request.get(
      `/api/apps/${app.id}/resources/testResource/${resource.id}`,
    );

    expect(responseGetB).toMatchInlineSnapshot(`
      HTTP/1.1 404 Not Found
      Content-Type: application/json; charset=utf-8

      {
        "error": "Not Found",
        "message": "Resource not found",
        "statusCode": 404,
      }
    `);
  });

  it('preserves cascading references when another reference blocks deletion', async () => {
    authorizeStudio();
    const definition = structuredClone(app.definition);
    definition.resources!.testResourceB.references!.testResourceId.delete = {
      triggers: [{ type: 'delete', cascade: 'update' }],
    };
    definition.resources!.testResourceC.references!.testResourceId.delete = {
      triggers: [{ type: 'delete' }],
    };
    await app.update({ definition });
    const { Resource } = await getAppDB(app.id);
    const parent = await Resource.create({ type: 'testResource', data: { foo: 'Product' } });
    const cascading = await Resource.create({
      type: 'testResourceB',
      data: { bar: 'Saved choice', testResourceId: parent.id },
    });
    const blocker = await Resource.create({
      type: 'testResourceC',
      data: { bar: 'User progress', testResourceId: parent.id },
    });

    const response = await request.delete(
      `/api/apps/${app.id}/resources/testResource/${parent.id}`,
    );

    expect(response.status).toBe(400);
    expect((await parent.reload()).data.foo).toBe('Product');
    expect((await cascading.reload()).data.testResourceId).toBe(parent.id);
    expect((await blocker.reload()).data.testResourceId).toBe(parent.id);
  });

  it('should delete a resource scoped to a single selectedGroupId (backwards compatible number)', async () => {
    const { Group, Resource } = await getAppDB(app.id);
    const groupA = await Group.create({ name: 'Group A' });
    const groupB = await Group.create({ name: 'Group B' });
    const inGroupA = await Resource.create({
      type: 'testResourceGroup',
      data: { foo: 'a' },
      GroupId: groupA.id,
    });
    const inGroupB = await Resource.create({
      type: 'testResourceGroup',
      data: { foo: 'b' },
      GroupId: groupB.id,
    });

    authorizeStudio();
    // A single numeric selectedGroupId still scopes the delete to that group.
    const deleted = await request.delete(
      `/api/apps/${app.id}/resources/testResourceGroup/${inGroupA.id}?selectedGroupId=${groupA.id}`,
    );
    expect(deleted.status).toBe(204);
    expect(await Resource.findByPk(inGroupA.id)).toBeNull();

    // The resource in another group is out of scope and is not found.
    const notFound = await request.delete(
      `/api/apps/${app.id}/resources/testResourceGroup/${inGroupB.id}?selectedGroupId=${groupA.id}`,
    );
    expect(notFound.status).toBe(404);
    expect(await Resource.findByPk(inGroupB.id)).not.toBeNull();
  });

  it('should reject stale deletes with If-Match', async () => {
    const { Resource } = await getAppDB(app.id);
    const resource = await Resource.create({
      type: 'testResource',
      data: { foo: 'I am Foo.' },
    });

    authorizeStudio();
    const initial = await request.get(`/api/apps/${app.id}/resources/testResource/${resource.id}`);
    const staleEtag = initial.headers.etag;

    await request.put(`/api/apps/${app.id}/resources/testResource/${resource.id}`, {
      foo: 'I am not Foo.',
    });

    const staleResponse = await request.delete(
      `/api/apps/${app.id}/resources/testResource/${resource.id}`,
      { headers: { 'If-Match': staleEtag } },
    );

    expect(staleResponse).toMatchInlineSnapshot(`
      HTTP/1.1 412 Precondition Failed
      Content-Type: application/json; charset=utf-8

      {
        "data": {
          "code": "RESOURCE_PRECONDITION_FAILED",
          "resourceId": 1,
          "resourceType": "testResource",
        },
        "error": "Precondition Failed",
        "message": "This resource has changed since it was loaded. Fetch the latest version and try again.",
        "statusCode": 412,
      }
    `);

    const stillThere = await request.get(
      `/api/apps/${app.id}/resources/testResource/${resource.id}`,
    );
    expect(stillThere.data.foo).toBe('I am not Foo.');
  });

  it('should accept a matching If-Match on delete', async () => {
    const { Resource } = await getAppDB(app.id);
    const resource = await Resource.create({
      type: 'testResource',
      data: { foo: 'I am Foo.' },
    });

    authorizeStudio();
    const fetched = await request.get(`/api/apps/${app.id}/resources/testResource/${resource.id}`);
    const currentEtag = fetched.headers.etag;

    const response = await request.delete(
      `/api/apps/${app.id}/resources/testResource/${resource.id}`,
      { headers: { 'If-Match': currentEtag } },
    );
    expect(response.status).toBe(204);

    const gone = await request.get(`/api/apps/${app.id}/resources/testResource/${resource.id}`);
    expect(gone.status).toBe(404);
  });

  it('should soft-delete a resource', async () => {
    const { Resource } = await getAppDB(app.id);
    const { id } = await Resource.create({
      type: 'testResource',
      data: { foo: 'I am Foo.' },
    });

    authorizeStudio();

    const response = await request.delete(`/api/apps/${app.id}/resources/testResource/${id}`);

    expect(response).toMatchInlineSnapshot('HTTP/1.1 204 No Content');
    const deletedResource = await Resource.findByPk(id, { paranoid: false });
    expect(deletedResource).toMatchObject({
      type: 'testResource',
      data: { foo: 'I am Foo.' },
      deleted: expect.any(Date),
    });
  });

  it('should soft-delete the assets of a resource and their derived copies, keeping their files', async () => {
    vi.useRealTimers();
    const { Asset, Resource } = await getAppDB(app.id);
    const resource = await Resource.create({ type: 'testResource', data: { foo: 'I am Foo.' } });
    const asset = await Asset.create({
      mime: 'image/png',
      ResourceId: resource.id,
      ResourceType: resource.type,
    });
    const copy = await Asset.create({ mime: 'image/jpeg', SourceAssetId: asset.id });
    const { bucket, key } = getAppAssetLocation(app, asset.id);
    await uploadS3File(bucket, key, Buffer.from('asset'));

    authorizeStudio();
    const response = await request.delete(
      `/api/apps/${app.id}/resources/testResource/${resource.id}`,
    );

    expect(response).toMatchInlineSnapshot('HTTP/1.1 204 No Content');
    expect(await Asset.count()).toBe(0);
    expect(await Asset.count({ where: { id: [asset.id, copy.id] }, paranoid: false })).toBe(2);
    expect(await getS3FileBuffer(bucket, key)).toStrictEqual(Buffer.from('asset'));
  });

  it('should delete the asset files of deleted ephemeral resources in demo apps', async () => {
    vi.useRealTimers();
    await app.update({ demoMode: true });
    const { Asset, Resource } = await getAppDB(app.id);
    const resource = await Resource.create({
      type: 'testResource',
      data: { foo: 'I am Foo.' },
      ephemeral: true,
    });
    const asset = await Asset.create({
      mime: 'image/png',
      ephemeral: true,
      ResourceId: resource.id,
      ResourceType: resource.type,
    });
    const copy = await Asset.create({
      mime: 'image/jpeg',
      ephemeral: true,
      SourceAssetId: asset.id,
    });
    const locations = [asset, copy].map(({ id }) => getAppAssetLocation(app, id));
    for (const { bucket, key } of locations) {
      await uploadS3File(bucket, key, Buffer.from('asset'));
    }

    authorizeStudio();
    const response = await request.delete(
      `/api/apps/${app.id}/resources/testResource/${resource.id}`,
    );

    expect(response).toMatchInlineSnapshot('HTTP/1.1 204 No Content');
    expect(await Asset.count({ paranoid: false })).toBe(0);
    for (const { bucket, key } of locations) {
      await expect(getS3FileBuffer(bucket, key)).rejects.toMatchObject({ name: 'NoSuchKey' });
    }
  });

  it('should delete another group member’s resource', async () => {
    const { AppMember, Group, GroupMember, Resource } = await getAppDB(app.id);
    const group = await Group.create({ name: 'Test Group' });
    const userB = await User.create({ timezone: 'Europe/Amsterdam' });

    const memberA = await AppMember.create({
      email: user.primaryEmail,
      userId: user.id,
      role: PredefinedAppRole.Member,
      timezone: 'Europe/Amsterdam',
    });
    const memberB = await AppMember.create({
      email: 'userB@example.com',
      userId: userB.id,
      role: PredefinedAppRole.Member,
      timezone: 'Europe/Amsterdam',
    });

    await GroupMember.create({
      GroupId: group.id,
      AppMemberId: memberA.id,
      role: 'Member',
    });
    await GroupMember.create({
      GroupId: group.id,
      AppMemberId: memberB.id,
      role: 'Member',
    });

    const resource = await Resource.create({
      type: 'testResourceGroup',
      data: { foo: 'I am Foo.' },
      AuthorId: memberB.id,
    });

    authorizeStudio();
    const response = await request.delete(
      `/api/apps/${app.id}/resources/testResourceGroup/${resource.id}`,
    );

    expect(response).toMatchInlineSnapshot('HTTP/1.1 204 No Content');
  });

  it('should not delete resources if not part of the same group', async () => {
    const { AppMember, Group, GroupMember, Resource } = await getAppDB(app.id);
    const group = await Group.create({ name: 'Test Group' });
    const userB = await User.create({ timezone: 'Europe/Amsterdam' });

    const memberB = await AppMember.create({
      email: 'userB@example.com',
      userId: userB.id,
      role: PredefinedAppRole.Member,
      timezone: 'Europe/Amsterdam',
    });

    await GroupMember.create({
      GroupId: group.id,
      AppMemberId: memberB.id,
      role: 'Member',
    });
    const member = await AppMember.create({
      email: user.primaryEmail,
      userId: user.id,
      role: PredefinedAppRole.Member,
      timezone: 'Europe/Amsterdam',
    });

    const resource = await Resource.create({
      type: 'testResourceGroup',
      data: { foo: 'I am Foo.' },
      AuthorId: memberB.id,
    });

    authorizeAppMember(app, member);
    const response = await request.delete(
      `/api/apps/${app.id}/resources/testResourceGroup/${resource.id}?groupId=${group.id}`,
    );

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 403 Forbidden
      Content-Type: application/json; charset=utf-8

      {
        "error": "Forbidden",
        "message": "App member does not have sufficient app permissions.",
        "statusCode": 403,
      }
    `);
  });

  it('should not be able to delete a non-existent resource', async () => {
    authorizeStudio();
    const response = await request.delete(`/api/apps/${app.id}/resources/testResource/0`);

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 404 Not Found
      Content-Type: application/json; charset=utf-8

      {
        "error": "Not Found",
        "message": "Resource not found",
        "statusCode": 404,
      }
    `);
  });

  it('should return 404 if the app does not exist', async () => {
    authorizeStudio();
    const response = await request.delete('/api/apps/404/resources/testResource/1');

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 404 Not Found
      Content-Type: application/json; charset=utf-8

      {
        "error": "Not Found",
        "message": "App not found",
        "statusCode": 404,
      }
    `);
  });

  it('should not be possible to delete an existing resource through another resource', async () => {
    const { Resource } = await getAppDB(app.id);
    const resource = await Resource.create({
      type: 'testResource',
      data: { foo: 'I am Foo.' },
    });

    authorizeStudio();
    const response = await request.delete(
      `/api/apps/${app.id}/resources/testResourceB/${resource.id}`,
    );

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 404 Not Found
      Content-Type: application/json; charset=utf-8

      {
        "error": "Not Found",
        "message": "Resource not found",
        "statusCode": 404,
      }
    `);

    const responseGet = await request.get(
      `/api/apps/${app.id}/resources/testResource/${resource.id}`,
    );

    expect(responseGet).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8
      Etag: "UHjE7U6NKBMk2tfRqSaKp27oCs8vZgrzfmWnWFf_Gm8"

      {
        "$created": "1970-01-01T00:00:00.000Z",
        "$updated": "1970-01-01T00:00:00.000Z",
        "foo": "I am Foo.",
        "id": 1,
      }
    `);
  });

  it('should not be possible to delete an existing resource through another app', async () => {
    const { Resource } = await getAppDB(app.id);
    const resource = await Resource.create({
      type: 'testResource',
      data: { foo: 'I am Foo.' },
    });

    const appB = await exampleApp(organization.id, 'app-b');
    authorizeStudio();
    const response = await request.delete(
      `/api/apps/${appB.id}/resources/testResource/${resource.id}`,
    );

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 404 Not Found
      Content-Type: application/json; charset=utf-8

      {
        "error": "Not Found",
        "message": "Resource not found",
        "statusCode": 404,
      }
    `);

    const responseGet = await request.get(
      `/api/apps/${app.id}/resources/testResource/${resource.id}`,
    );

    expect(responseGet).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8
      Etag: "UHjE7U6NKBMk2tfRqSaKp27oCs8vZgrzfmWnWFf_Gm8"

      {
        "$created": "1970-01-01T00:00:00.000Z",
        "$updated": "1970-01-01T00:00:00.000Z",
        "foo": "I am Foo.",
        "id": 1,
      }
    `);
  });

  it('should allow organization app editors to delete resources using Studio', async () => {
    const { Resource } = await getAppDB(app.id);
    const resource = await Resource.create({
      type: 'testResourceAuthorOnly',
      data: { foo: 'bar' },
    });
    authorizeStudio();
    const response = await request.delete(
      `/api/apps/${app.id}/resources/testResourceAuthorOnly/${resource.id}`,
    );
    expect(response).toMatchInlineSnapshot('HTTP/1.1 204 No Content');
  });

  it('should not allow organization members to delete resources using Studio', async () => {
    await orgMember.update({
      role: PredefinedOrganizationRole.Member,
    });

    const { Resource } = await getAppDB(app.id);
    const resource = await Resource.create({
      type: 'testResourceAuthorOnly',
      data: { foo: 'bar' },
    });
    authorizeStudio();
    const response = await request.delete(
      `/api/apps/${app.id}/resources/testResourceAuthorOnly/${resource.id}`,
    );
    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 403 Forbidden
      Content-Type: application/json; charset=utf-8

      {
        "error": "Forbidden",
        "message": "User does not have sufficient app permissions.",
        "statusCode": 403,
      }
    `);
  });

  it('should allow organization app editors to delete resources using client credentials', async () => {
    const { Resource } = await getAppDB(app.id);
    const resource = await Resource.create({
      type: 'testResourceAuthorOnly',
      data: { foo: 'bar' },
    });
    await authorizeClientCredentials('resources:write');
    const response = await request.delete(
      `/api/apps/${app.id}/resources/testResourceAuthorOnly/${resource.id}`,
    );
    expect(response).toMatchInlineSnapshot('HTTP/1.1 204 No Content');
  });

  it('should not allow organization members to delete resources using client credentials', async () => {
    await orgMember.update({
      role: PredefinedOrganizationRole.Member,
    });

    const { Resource } = await getAppDB(app.id);
    const resource = await Resource.create({
      type: 'testResourceAuthorOnly',
      data: { foo: 'bar' },
    });
    await authorizeClientCredentials('resources:write');
    const response = await request.delete(
      `/api/apps/${app.id}/resources/testResourceAuthorOnly/${resource.id}`,
    );
    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 403 Forbidden
      Content-Type: application/json; charset=utf-8

      {
        "error": "Forbidden",
        "message": "User does not have sufficient app permissions.",
        "statusCode": 403,
      }
    `);
  });

  it('should not be able to delete a resource if it is referenced by another resource without cascading strategy', async () => {
    const { Resource } = await getAppDB(app.id);
    const testResource = await Resource.create({
      type: 'testResource',
      data: { foo: 'I am Foo.' },
    });

    const testResourceB = await Resource.create({
      type: 'testResourceB',
      data: { foo: 'I reference Foo.', testResourceId: testResource.id },
    });

    authorizeStudio();
    const responseGetTestResource = await request.get(
      `/api/apps/${app.id}/resources/testResource/${testResource.id}`,
    );

    expect(responseGetTestResource).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8
      Etag: "UHjE7U6NKBMk2tfRqSaKp27oCs8vZgrzfmWnWFf_Gm8"

      {
        "$created": "1970-01-01T00:00:00.000Z",
        "$updated": "1970-01-01T00:00:00.000Z",
        "foo": "I am Foo.",
        "id": 1,
      }
    `);

    const responseGetTestResourceB = await request.get(
      `/api/apps/${app.id}/resources/testResourceB/${testResourceB.id}`,
    );

    expect(responseGetTestResourceB).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8
      Etag: "Mx_UrKvgJ__y4xG3R-hk3pNt-raDYiBy0gUbl9vkwyo"

      {
        "$created": "1970-01-01T00:00:00.000Z",
        "$updated": "1970-01-01T00:00:00.000Z",
        "foo": "I reference Foo.",
        "id": 2,
        "testResourceId": 1,
      }
    `);

    const responseDeleteTestResource = await request.delete(
      `/api/apps/${app.id}/resources/testResource/${testResource.id}`,
    );

    expect(responseDeleteTestResource).toMatchInlineSnapshot(`
      HTTP/1.1 400 Bad Request
      Content-Type: application/json; charset=utf-8

      {
        "error": "Bad Request",
        "message": "Cannot delete resource 1. There is a resource of type testResourceB that references it.",
        "statusCode": 400,
      }
    `);
  });

  it('should be able to delete a resource if it is referenced by another resource without cascading strategy if the referencing resource is deleted first', async () => {
    const { Resource } = await getAppDB(app.id);
    const testResource = await Resource.create({
      type: 'testResource',
      data: { foo: 'I am Foo.' },
    });

    const testResourceB = await Resource.create({
      type: 'testResourceB',
      data: { foo: 'I reference Foo.', testResourceId: testResource.id },
    });

    authorizeStudio();
    const responseGetTestResource = await request.get(
      `/api/apps/${app.id}/resources/testResource/${testResource.id}`,
    );

    expect(responseGetTestResource).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8
      Etag: "UHjE7U6NKBMk2tfRqSaKp27oCs8vZgrzfmWnWFf_Gm8"

      {
        "$created": "1970-01-01T00:00:00.000Z",
        "$updated": "1970-01-01T00:00:00.000Z",
        "foo": "I am Foo.",
        "id": 1,
      }
    `);

    const responseGetTestResourceB = await request.get(
      `/api/apps/${app.id}/resources/testResourceB/${testResourceB.id}`,
    );

    expect(responseGetTestResourceB).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8
      Etag: "Mx_UrKvgJ__y4xG3R-hk3pNt-raDYiBy0gUbl9vkwyo"

      {
        "$created": "1970-01-01T00:00:00.000Z",
        "$updated": "1970-01-01T00:00:00.000Z",
        "foo": "I reference Foo.",
        "id": 2,
        "testResourceId": 1,
      }
    `);

    authorizeStudio();
    const responseDeleteTestResourceB = await request.delete(
      `/api/apps/${app.id}/resources/testResourceB/${testResourceB.id}`,
    );

    expect(responseDeleteTestResourceB).toMatchInlineSnapshot('HTTP/1.1 204 No Content');

    const responseDeleteTestResource = await request.delete(
      `/api/apps/${app.id}/resources/testResource/${testResource.id}`,
    );

    expect(responseDeleteTestResource).toMatchInlineSnapshot('HTTP/1.1 204 No Content');
  });

  it('should be able to delete a resource if it is referenced by another resource with cascading update strategy', async () => {
    const { Resource } = await getAppDB(app.id);
    const testResource = await Resource.create({
      type: 'testResource',
      data: { foo: 'I am Foo.' },
    });

    const testResourceC = await Resource.create({
      type: 'testResourceC',
      data: { foo: 'I reference Foo.', testResourceId: testResource.id },
    });

    authorizeStudio();
    const responseGetTestResource = await request.get(
      `/api/apps/${app.id}/resources/testResource/${testResource.id}`,
    );

    expect(responseGetTestResource).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8
      Etag: "UHjE7U6NKBMk2tfRqSaKp27oCs8vZgrzfmWnWFf_Gm8"

      {
        "$created": "1970-01-01T00:00:00.000Z",
        "$updated": "1970-01-01T00:00:00.000Z",
        "foo": "I am Foo.",
        "id": 1,
      }
    `);

    const responseGetTestResourceC = await request.get(
      `/api/apps/${app.id}/resources/testResourceC/${testResourceC.id}`,
    );

    expect(responseGetTestResourceC).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8
      Etag: "Mx_UrKvgJ__y4xG3R-hk3pNt-raDYiBy0gUbl9vkwyo"

      {
        "$created": "1970-01-01T00:00:00.000Z",
        "$updated": "1970-01-01T00:00:00.000Z",
        "foo": "I reference Foo.",
        "id": 2,
        "testResourceId": 1,
      }
    `);

    const responseDeleteTestResource = await request.delete(
      `/api/apps/${app.id}/resources/testResource/${testResource.id}`,
    );

    expect(responseDeleteTestResource).toMatchInlineSnapshot('HTTP/1.1 204 No Content');

    const responseGetTestResourceCAfterDeletingTestResource = await request.get(
      `/api/apps/${app.id}/resources/testResourceC/${testResourceC.id}`,
    );

    expect(responseGetTestResourceCAfterDeletingTestResource).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8
      Etag: "Jew5Sxb8OF5pcXLBNoxtWoBeGporxfUOjYONJf7EDM0"

      {
        "$created": "1970-01-01T00:00:00.000Z",
        "$updated": "1970-01-01T00:00:00.000Z",
        "foo": "I reference Foo.",
        "id": 2,
        "testResourceId": null,
      }
    `);
  });

  it('should be able to delete a resource if it is referenced by another resource with cascading delete strategy', async () => {
    const { Resource } = await getAppDB(app.id);
    const testResource = await Resource.create({
      type: 'testResource',
      data: { foo: 'I am Foo.' },
    });

    const testResourceD = await Resource.create({
      type: 'testResourceD',
      data: { foo: 'I reference Foo.', testResourceId: testResource.id },
    });

    authorizeStudio();
    const responseGetTestResource = await request.get(
      `/api/apps/${app.id}/resources/testResource/${testResource.id}`,
    );

    expect(responseGetTestResource).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8
      Etag: "UHjE7U6NKBMk2tfRqSaKp27oCs8vZgrzfmWnWFf_Gm8"

      {
        "$created": "1970-01-01T00:00:00.000Z",
        "$updated": "1970-01-01T00:00:00.000Z",
        "foo": "I am Foo.",
        "id": 1,
      }
    `);

    const responseGetTestResourceD = await request.get(
      `/api/apps/${app.id}/resources/testResourceD/${testResourceD.id}`,
    );

    expect(responseGetTestResourceD).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8
      Etag: "Mx_UrKvgJ__y4xG3R-hk3pNt-raDYiBy0gUbl9vkwyo"

      {
        "$created": "1970-01-01T00:00:00.000Z",
        "$updated": "1970-01-01T00:00:00.000Z",
        "foo": "I reference Foo.",
        "id": 2,
        "testResourceId": 1,
      }
    `);

    const responseDeleteTestResource = await request.delete(
      `/api/apps/${app.id}/resources/testResource/${testResource.id}`,
    );

    expect(responseDeleteTestResource).toMatchInlineSnapshot('HTTP/1.1 204 No Content');

    const responseGetTestResourceDAfterDeletingTestResource = await request.get(
      `/api/apps/${app.id}/resources/testResourceD/${testResourceD.id}`,
    );

    expect(responseGetTestResourceDAfterDeletingTestResource).toMatchInlineSnapshot(`
      HTTP/1.1 404 Not Found
      Content-Type: application/json; charset=utf-8

      {
        "error": "Not Found",
        "message": "Resource not found",
        "statusCode": 404,
      }
    `);
  });
});
