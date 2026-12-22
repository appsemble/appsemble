import { PredefinedAppRole } from '@appsemble/lang-sdk';
import { PredefinedOrganizationRole, type Resource as ResourceType } from '@appsemble/types';
import { request, setTestApp } from 'axios-test-instance';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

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
let orgMember: OrganizationMember;
let user: User;
let app: App;

describe('queryAppResources', () => {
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
    orgMember = await OrganizationMember.create({
      UserId: user.id,
      OrganizationId: organization.id,
      role: PredefinedOrganizationRole.Maintainer,
    });
    app = await exampleApp(organization.id);
  });

  afterAll(() => {
    vi.useRealTimers();
  });

  it('should be able to fetch all resources of a type', async () => {
    const { Resource } = await getAppDB(app.id);
    await Resource.create({
      type: 'testResource',
      data: { foo: 'bar' },
    });
    await Resource.create({
      type: 'testResource',
      data: { foo: 'baz' },
    });
    await Resource.create({ type: 'testResourceB', data: { bar: 'baz' } });

    authorizeStudio();
    const response = await request.get(`/api/apps/${app.id}/resources/testResource`);

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      [
        {
          "$created": "1970-01-01T00:00:00.000Z",
          "$updated": "1970-01-01T00:00:00.000Z",
          "foo": "bar",
          "id": 1,
        },
        {
          "$created": "1970-01-01T00:00:00.000Z",
          "$updated": "1970-01-01T00:00:00.000Z",
          "foo": "baz",
          "id": 2,
        },
      ]
    `);
  });

  it('should be possible to filter properties using $select', async () => {
    const { Resource } = await getAppDB(app.id);
    await Resource.create({
      type: 'testResource',
      data: { foo: 'bar', bar: 'foo', fooz: 'baz', baz: 'fooz' },
    });
    await Resource.create({
      type: 'testResource',
      data: { foo: 'baz', bar: 'fooz', fooz: 'bar', baz: 'foo' },
    });

    authorizeStudio();
    const response = await request.get(`/api/apps/${app.id}/resources/testResource`, {
      params: { $select: 'id,foo,bar' },
    });

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      [
        {
          "bar": "foo",
          "foo": "bar",
          "id": 1,
        },
        {
          "bar": "fooz",
          "foo": "baz",
          "id": 2,
        },
      ]
    `);
  });

  describe('verifyAppRole', () => {
    // The same logic gets applies to query, get, create, update, and delete.
    it('should return normally on secured actions if user is authenticated and has sufficient roles', async () => {
      const { AppMember, Resource } = await getAppDB(app.id);
      const member = await AppMember.create({
        email: user.primaryEmail,
        userId: user.id,
        role: PredefinedAppRole.ResourcesManager,
        timezone: 'Europe/Amsterdam',
      });
      await Resource.create({
        type: 'testResourceB',
        data: { foo: 'bar' },
      });
      await Resource.create({
        type: 'testResourceB',
        data: { foo: 'baz' },
      });
      await Resource.create({ type: 'testResource', data: { bar: 'baz' } });

      authorizeAppMember(app, member);
      const response = await request.get(`/api/apps/${app.id}/resources/testResourceB`);

      expect(response).toMatchInlineSnapshot(`
        HTTP/1.1 200 OK
        Content-Type: application/json; charset=utf-8

        [
          {
            "$created": "1970-01-01T00:00:00.000Z",
            "$updated": "1970-01-01T00:00:00.000Z",
            "foo": "bar",
            "id": 1,
          },
          {
            "$created": "1970-01-01T00:00:00.000Z",
            "$updated": "1970-01-01T00:00:00.000Z",
            "foo": "baz",
            "id": 2,
          },
        ]
      `);
    });

    it('should return normally on secured actions if user is the resource author', async () => {
      const { AppMember, Resource } = await getAppDB(app.id);
      const member = await AppMember.create({
        email: user.primaryEmail,
        timezone: 'Europe/Amsterdam',
        userId: user.id,
        name: user.name,
        role: 'Reader',
      });
      await Resource.create({
        type: 'testResourceAuthorOnly',
        data: { foo: 'bar' },
        AuthorId: member.id,
      });

      authorizeAppMember(app, member);
      const response = await request.get(
        `/api/apps/${app.id}/resources/testResourceAuthorOnly?$own=true`,
      );

      expect(response).toMatchInlineSnapshot(
        { data: [{ $author: { id: expect.any(String) } }] },
        `
        HTTP/1.1 200 OK
        Content-Type: application/json; charset=utf-8

        [
          {
            "$author": {
              "id": Any<String>,
              "name": "Test User",
            },
            "$created": "1970-01-01T00:00:00.000Z",
            "$updated": "1970-01-01T00:00:00.000Z",
            "foo": "bar",
            "id": 1,
          },
        ]
      `,
      );
    });

    it('should return a 401 on unauthorized requests if roles are present', async () => {
      const response = await request.get(`/api/apps/${app.id}/resources/secured`);

      expect(response).toMatchInlineSnapshot(`
        HTTP/1.1 403 Forbidden
        Content-Type: application/json; charset=utf-8

        {
          "error": "Forbidden",
          "message": "Guest does not have sufficient app permissions.",
          "statusCode": 403,
        }
      `);
    });

    it('should throw a 403 on secured actions if user is authenticated and has insufficient roles', async () => {
      const { AppMember } = await getAppDB(app.id);
      const member = await AppMember.create({
        email: user.primaryEmail,
        userId: user.id,
        role: PredefinedAppRole.Member,
        timezone: 'Europe/Amsterdam',
      });

      authorizeAppMember(app, member);
      const response = await request.post(`/api/apps/${app.id}/resources/secured`, {});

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
  });

  it('should trim spaces in $select properties', async () => {
    const { Resource } = await getAppDB(app.id);
    await Resource.create({
      type: 'testResource',
      data: { foo: 'bar', bar: 'foo', fooz: 'baz', baz: 'fooz' },
    });
    await Resource.create({
      type: 'testResource',
      data: { foo: 'baz', bar: 'fooz', fooz: 'bar', baz: 'foo' },
    });

    authorizeStudio();
    const response = await request.get(`/api/apps/${app.id}/resources/testResource`, {
      params: { $select: '  fooz ,    baz     ' },
    });

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      [
        {
          "baz": "fooz",
          "fooz": "baz",
        },
        {
          "baz": "foo",
          "fooz": "bar",
        },
      ]
    `);
  });

  it('should ignore unknown properties in $select', async () => {
    const { Resource } = await getAppDB(app.id);
    await Resource.create({
      type: 'testResource',
      data: { foo: 'bar', bar: 'foo', fooz: 'baz', baz: 'fooz' },
    });
    await Resource.create({
      type: 'testResource',
      data: { foo: 'baz', bar: 'fooz', fooz: 'bar', baz: 'foo' },
    });

    authorizeStudio();
    const response = await request.get(`/api/apps/${app.id}/resources/testResource`, {
      params: { $select: 'unknown' },
    });

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      [
        {},
        {},
      ]
    `);
  });

  it('should be possible to query resources without credentials with the guest role', async () => {
    const { Resource } = await getAppDB(app.id);
    await Resource.create({
      type: 'testResourceNone',
      data: { bar: 'bar' },
    });

    const response = await request.get(`/api/apps/${app.id}/resources/testResourceNone`);
    expect(response.headers['cache-control']).toBe('private,no-store');
    expect(response).toMatchInlineSnapshot(
      `
        HTTP/1.1 200 OK
        Content-Type: application/json; charset=utf-8

        [
          {
            "$created": "1970-01-01T00:00:00.000Z",
            "$updated": "1970-01-01T00:00:00.000Z",
            "bar": "bar",
            "id": 1,
          },
        ]
      `,
    );
  });

  it('should be possible to query resources as author', async () => {
    const { AppMember, Resource } = await getAppDB(app.id);
    const memberA = await AppMember.create({
      email: user.primaryEmail,
      timezone: 'Europe/Amsterdam',
      userId: user.id,
      name: user.name,
      role: 'Reader',
    });
    const userB = await User.create({ timezone: 'Europe/Amsterdam' });
    const memberB = await AppMember.create({
      email: 'userB@example.com',
      userId: userB.id,
      role: PredefinedAppRole.ResourcesManager,
      timezone: 'Europe/Amsterdam',
    });

    await Resource.create({
      AuthorId: memberA.id,
      type: 'testResourceAuthorOnly',
      data: { foo: 'bar' },
    });
    await Resource.create({
      AuthorId: memberB.id,
      type: 'testResourceAuthorOnly',
      data: { foo: 'baz' },
    });
    await Resource.create({ type: 'testResourceB', data: { bar: 'baz' } });

    authorizeAppMember(app, memberA);
    const response = await request.get(
      `/api/apps/${app.id}/resources/testResourceAuthorOnly?$own=true`,
    );

    expect(response.headers['cache-control']).toBe('private,no-store');
    expect(response).toMatchInlineSnapshot(
      { data: [{ $author: { id: expect.any(String) } }] },
      `
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      [
        {
          "$author": {
            "id": Any<String>,
            "name": "Test User",
          },
          "$created": "1970-01-01T00:00:00.000Z",
          "$updated": "1970-01-01T00:00:00.000Z",
          "foo": "bar",
          "id": 1,
        },
      ]
    `,
    );
  });

  it('should only fetch resources from group members', async () => {
    const { AppMember, Group, GroupMember, Resource } = await getAppDB(app.id);
    const group = await Group.create({ name: 'Test Group', AppId: app.id });
    const userB = await User.create({ timezone: 'Europe/Amsterdam' });
    const userC = await User.create({ timezone: 'Europe/Amsterdam' });
    const memberA = await AppMember.create({
      email: user.primaryEmail,
      timezone: 'Europe/Amsterdam',
      userId: user.id,
      name: user.name,
      role: PredefinedAppRole.Owner,
    });
    const memberB = await AppMember.create({
      email: 'userB@example.com',
      timezone: 'Europe/Amsterdam',
      userId: userB.id,
      name: userB.name,
      role: PredefinedAppRole.Member,
    });
    const memberC = await AppMember.create({
      email: 'userC@example.com',
      timezone: 'Europe/Amsterdam',
      userId: userC.id,
      name: userC.name,
      role: PredefinedAppRole.Member,
    });
    await GroupMember.create({
      GroupId: group.id,
      AppMemberId: memberA.id,
      role: 'ResourcesManager',
    });
    await GroupMember.create({
      GroupId: group.id,
      AppMemberId: memberB.id,
      role: 'Member',
    });

    await Resource.create({
      type: 'testResourceGroup',
      data: { foo: 'bar' },
      AuthorId: memberA.id,
      GroupId: group.id,
    });
    await Resource.create({
      type: 'testResourceGroup',
      data: { foo: 'baz' },
      AuthorId: memberB.id,
      GroupId: group.id,
    });
    await Resource.create({
      type: 'testResourceGroup',
      data: { foo: 'foo' },
      AuthorId: memberC.id,
    });

    authorizeAppMember(app, memberA);
    const response = await request.get(
      `/api/apps/${app.id}/resources/testResourceGroup?selectedGroupId=${group.id}`,
    );
    expect(response).toMatchInlineSnapshot(
      { data: [{ $author: { id: expect.any(String) } }, { $author: { id: expect.any(String) } }] },
      `
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      [
        {
          "$author": {
            "id": Any<String>,
            "name": "Test User",
          },
          "$created": "1970-01-01T00:00:00.000Z",
          "$group": {
            "id": 1,
            "name": "Test Group",
          },
          "$updated": "1970-01-01T00:00:00.000Z",
          "foo": "bar",
          "id": 1,
        },
        {
          "$author": {
            "id": Any<String>,
            "name": null,
          },
          "$created": "1970-01-01T00:00:00.000Z",
          "$group": {
            "id": 1,
            "name": "Test Group",
          },
          "$updated": "1970-01-01T00:00:00.000Z",
          "foo": "baz",
          "id": 2,
        },
      ]
    `,
    );
  });

  it('should fetch resources from every selected group', async () => {
    const { AppMember, Group, GroupMember, Resource } = await getAppDB(app.id);
    const groupA = await Group.create({ name: 'Group A', AppId: app.id });
    const groupB = await Group.create({ name: 'Group B', AppId: app.id });
    const member = await AppMember.create({
      email: user.primaryEmail,
      timezone: 'Europe/Amsterdam',
      userId: user.id,
      name: user.name,
      role: PredefinedAppRole.Member,
    });
    // The member manages resources in both selected groups.
    await GroupMember.create({
      GroupId: groupA.id,
      AppMemberId: member.id,
      role: PredefinedAppRole.ResourcesManager,
    });
    await GroupMember.create({
      GroupId: groupB.id,
      AppMemberId: member.id,
      role: PredefinedAppRole.ResourcesManager,
    });

    await Resource.create({
      type: 'testResourceGroup',
      data: { foo: 'a' },
      AuthorId: member.id,
      GroupId: groupA.id,
    });
    await Resource.create({
      type: 'testResourceGroup',
      data: { foo: 'b' },
      AuthorId: member.id,
      GroupId: groupB.id,
    });
    // A resource in a group that was not selected must be excluded.
    const groupC = await Group.create({ name: 'Group C', AppId: app.id });
    await Resource.create({
      type: 'testResourceGroup',
      data: { foo: 'c' },
      AuthorId: member.id,
      GroupId: groupC.id,
    });

    authorizeAppMember(app, member);
    const response = await request.get(
      `/api/apps/${app.id}/resources/testResourceGroup?selectedGroupId=${groupA.id}&selectedGroupId=${groupB.id}`,
    );

    expect(response.status).toBe(200);
    expect((response.data as ResourceType[]).map((resource) => resource.foo).sort()).toStrictEqual([
      'a',
      'b',
    ]);
  });

  it('should filter querying to the groups the member has permission in', async () => {
    const { AppMember, Group, GroupMember, Resource } = await getAppDB(app.id);
    const groupA = await Group.create({ name: 'Group A', AppId: app.id });
    const groupB = await Group.create({ name: 'Group B', AppId: app.id });
    const member = await AppMember.create({
      email: user.primaryEmail,
      timezone: 'Europe/Amsterdam',
      userId: user.id,
      name: user.name,
      role: PredefinedAppRole.Member,
    });
    // Manager in group A, but a plain member without query permission in group B.
    await GroupMember.create({
      GroupId: groupA.id,
      AppMemberId: member.id,
      role: PredefinedAppRole.ResourcesManager,
    });
    await GroupMember.create({
      GroupId: groupB.id,
      AppMemberId: member.id,
      role: PredefinedAppRole.Member,
    });

    await Resource.create({
      type: 'testResourceGroup',
      data: { foo: 'a' },
      AuthorId: member.id,
      GroupId: groupA.id,
    });
    await Resource.create({
      type: 'testResourceGroup',
      data: { foo: 'b' },
      AuthorId: member.id,
      GroupId: groupB.id,
    });

    authorizeAppMember(app, member);

    // Both groups are selected, but the permission filters the result to the
    // group the member may query; group B's resource is excluded.
    const response = await request.get(
      `/api/apps/${app.id}/resources/testResourceGroup?selectedGroupId=${groupA.id}&selectedGroupId=${groupB.id}`,
    );
    expect(response.status).toBe(200);
    expect((response.data as ResourceType[]).map((resource) => resource.foo)).toStrictEqual(['a']);
  });

  it('should parse a bracket-serialized selectedGroupId array (axios/browser default)', async () => {
    const { AppMember, Group, GroupMember, Resource } = await getAppDB(app.id);
    const group1 = await Group.create({ name: 'Group 1', AppId: app.id });
    const member = await AppMember.create({
      email: user.primaryEmail,
      timezone: 'Europe/Amsterdam',
      userId: user.id,
      name: user.name,
      role: PredefinedAppRole.ResourcesManager,
    });
    await GroupMember.create({
      GroupId: group1.id,
      AppMemberId: member.id,
      role: PredefinedAppRole.ResourcesManager,
    });
    await Resource.create({
      type: 'testResourceGroup',
      data: { foo: 'grouped' },
      AuthorId: member.id,
      GroupId: group1.id,
    });
    await Resource.create({
      type: 'testResourceGroup',
      data: { foo: 'ungrouped' },
      AuthorId: member.id,
    });

    authorizeAppMember(app, member);
    // Axios serializes an array param as `selectedGroupId[]=-1&selectedGroupId[]=1`.
    const response = await request.get(`/api/apps/${app.id}/resources/testResourceGroup`, {
      params: { selectedGroupId: [-1, group1.id] },
    });

    expect(response.status).toBe(200);
    expect((response.data as ResourceType[]).map((resource) => resource.foo).sort()).toStrictEqual([
      'grouped',
      'ungrouped',
    ]);
  });

  it('should be able to limit the amount of resources', async () => {
    const { Resource } = await getAppDB(app.id);
    await Resource.create({
      type: 'testResource',
      data: { foo: 'bar' },
    });
    await Resource.create({ type: 'testResource', data: { foo: 'baz' } });
    authorizeStudio();

    const response = await request.get(`/api/apps/${app.id}/resources/testResource?$top=1`);

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      [
        {
          "$created": "1970-01-01T00:00:00.000Z",
          "$updated": "1970-01-01T00:00:00.000Z",
          "foo": "bar",
          "id": 1,
        },
      ]
    `);
  });

  it('should be able to sort fetched resources', async () => {
    const { Resource } = await getAppDB(app.id);
    vi.useRealTimers();
    vi.useFakeTimers();
    vi.setSystemTime(0);
    await Resource.create({
      type: 'testResource',
      data: { foo: 'bar' },
    });
    vi.advanceTimersByTime(20e3);
    await Resource.create({
      type: 'testResource',
      data: { foo: 'baz' },
    });
    authorizeStudio();

    const responseA = await request.get(
      `/api/apps/${app.id}/resources/testResource?$orderby=foo asc`,
    );
    expect(responseA).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      [
        {
          "$created": "1970-01-01T00:00:00.000Z",
          "$updated": "1970-01-01T00:00:00.000Z",
          "foo": "bar",
          "id": 1,
        },
        {
          "$created": "1970-01-01T00:00:20.000Z",
          "$updated": "1970-01-01T00:00:20.000Z",
          "foo": "baz",
          "id": 2,
        },
      ]
    `);

    const responseB = await request.get(
      `/api/apps/${app.id}/resources/testResource?$orderby=foo desc`,
    );
    expect(responseB).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      [
        {
          "$created": "1970-01-01T00:00:20.000Z",
          "$updated": "1970-01-01T00:00:20.000Z",
          "foo": "baz",
          "id": 2,
        },
        {
          "$created": "1970-01-01T00:00:00.000Z",
          "$updated": "1970-01-01T00:00:00.000Z",
          "foo": "bar",
          "id": 1,
        },
      ]
    `);

    const responseC = await request.get(
      `/api/apps/${app.id}/resources/testResource?$orderby=$created asc`,
    );
    expect(responseC).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      [
        {
          "$created": "1970-01-01T00:00:00.000Z",
          "$updated": "1970-01-01T00:00:00.000Z",
          "foo": "bar",
          "id": 1,
        },
        {
          "$created": "1970-01-01T00:00:20.000Z",
          "$updated": "1970-01-01T00:00:20.000Z",
          "foo": "baz",
          "id": 2,
        },
      ]
    `);

    const responseD = await request.get(
      `/api/apps/${app.id}/resources/testResource?$orderby=$created desc`,
    );
    expect(responseD).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      [
        {
          "$created": "1970-01-01T00:00:20.000Z",
          "$updated": "1970-01-01T00:00:20.000Z",
          "foo": "baz",
          "id": 2,
        },
        {
          "$created": "1970-01-01T00:00:00.000Z",
          "$updated": "1970-01-01T00:00:00.000Z",
          "foo": "bar",
          "id": 1,
        },
      ]
    `);
  });

  it('should be able to sort fetched resources by a number field', async () => {
    vi.useRealTimers();
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const { Resource } = await getAppDB(app.id);
    await Resource.create({
      type: 'testResource',
      data: { number: 9 },
    });
    vi.advanceTimersByTime(20e3);
    await Resource.create({
      type: 'testResource',
      data: { number: 9.1 },
    });
    vi.advanceTimersByTime(20e3);
    await Resource.create({
      type: 'testResource',
      data: { number: 9.2 },
    });

    authorizeStudio();
    const responseA = await request.get(
      `/api/apps/${app.id}/resources/testResource?$orderby=number asc`,
    );
    expect(responseA).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      [
        {
          "$created": "1970-01-01T00:00:00.000Z",
          "$updated": "1970-01-01T00:00:00.000Z",
          "id": 1,
          "number": 9,
        },
        {
          "$created": "1970-01-01T00:00:20.000Z",
          "$updated": "1970-01-01T00:00:20.000Z",
          "id": 2,
          "number": 9.1,
        },
        {
          "$created": "1970-01-01T00:00:40.000Z",
          "$updated": "1970-01-01T00:00:40.000Z",
          "id": 3,
          "number": 9.2,
        },
      ]
    `);

    const responseB = await request.get(
      `/api/apps/${app.id}/resources/testResource?$orderby=number desc`,
    );
    expect(responseB).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      [
        {
          "$created": "1970-01-01T00:00:40.000Z",
          "$updated": "1970-01-01T00:00:40.000Z",
          "id": 3,
          "number": 9.2,
        },
        {
          "$created": "1970-01-01T00:00:20.000Z",
          "$updated": "1970-01-01T00:00:20.000Z",
          "id": 2,
          "number": 9.1,
        },
        {
          "$created": "1970-01-01T00:00:00.000Z",
          "$updated": "1970-01-01T00:00:00.000Z",
          "id": 1,
          "number": 9,
        },
      ]
    `);
  });

  it('should be able to sort fetched resources by an integer field', async () => {
    const { Resource } = await getAppDB(app.id);
    await Resource.create({
      type: 'testResource',
      data: { integer: 9 },
    });
    vi.useRealTimers();
    vi.useFakeTimers();
    vi.setSystemTime(0);
    vi.advanceTimersByTime(20e3);
    await Resource.create({
      type: 'testResource',
      data: { integer: 10 },
    });

    authorizeStudio();
    const responseA = await request.get(
      `/api/apps/${app.id}/resources/testResource?$orderby=integer asc`,
    );
    expect(responseA).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      [
        {
          "$created": "1970-01-01T00:00:00.000Z",
          "$updated": "1970-01-01T00:00:00.000Z",
          "id": 1,
          "integer": 9,
        },
        {
          "$created": "1970-01-01T00:00:20.000Z",
          "$updated": "1970-01-01T00:00:20.000Z",
          "id": 2,
          "integer": 10,
        },
      ]
    `);

    const responseB = await request.get(
      `/api/apps/${app.id}/resources/testResource?$orderby=integer desc`,
    );
    expect(responseB).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      [
        {
          "$created": "1970-01-01T00:00:20.000Z",
          "$updated": "1970-01-01T00:00:20.000Z",
          "id": 2,
          "integer": 10,
        },
        {
          "$created": "1970-01-01T00:00:00.000Z",
          "$updated": "1970-01-01T00:00:00.000Z",
          "id": 1,
          "integer": 9,
        },
      ]
    `);
  });

  it('should be able to sort fetched resources by a boolean field', async () => {
    const { Resource } = await getAppDB(app.id);
    await Resource.create({
      type: 'testResource',
      data: { boolean: false },
    });
    vi.useRealTimers();
    vi.useFakeTimers();
    vi.setSystemTime(0);
    vi.advanceTimersByTime(20e3);
    await Resource.create({
      type: 'testResource',
      data: { boolean: true },
    });

    authorizeStudio();
    const responseA = await request.get(
      `/api/apps/${app.id}/resources/testResource?$orderby=boolean asc`,
    );
    expect(responseA).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      [
        {
          "$created": "1970-01-01T00:00:00.000Z",
          "$updated": "1970-01-01T00:00:00.000Z",
          "boolean": false,
          "id": 1,
        },
        {
          "$created": "1970-01-01T00:00:20.000Z",
          "$updated": "1970-01-01T00:00:20.000Z",
          "boolean": true,
          "id": 2,
        },
      ]
    `);

    const responseB = await request.get(
      `/api/apps/${app.id}/resources/testResource?$orderby=boolean desc`,
    );
    expect(responseB).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      [
        {
          "$created": "1970-01-01T00:00:20.000Z",
          "$updated": "1970-01-01T00:00:20.000Z",
          "boolean": true,
          "id": 2,
        },
        {
          "$created": "1970-01-01T00:00:00.000Z",
          "$updated": "1970-01-01T00:00:00.000Z",
          "boolean": false,
          "id": 1,
        },
      ]
    `);
  });

  it('should be able to sort fetched resources by an enum field', async () => {
    const { Resource } = await getAppDB(app.id);
    await Resource.create({
      type: 'testResource',
      data: { enum: 'A' },
    });
    vi.useRealTimers();
    vi.useFakeTimers();
    vi.setSystemTime(0);
    vi.advanceTimersByTime(20e3);
    await Resource.create({
      type: 'testResource',
      data: { enum: 'B' },
    });

    authorizeStudio();
    const responseA = await request.get(
      `/api/apps/${app.id}/resources/testResource?$orderby=enum asc`,
    );
    expect(responseA).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      [
        {
          "$created": "1970-01-01T00:00:00.000Z",
          "$updated": "1970-01-01T00:00:00.000Z",
          "enum": "A",
          "id": 1,
        },
        {
          "$created": "1970-01-01T00:00:20.000Z",
          "$updated": "1970-01-01T00:00:20.000Z",
          "enum": "B",
          "id": 2,
        },
      ]
    `);

    const responseB = await request.get(
      `/api/apps/${app.id}/resources/testResource?$orderby=enum desc`,
    );
    expect(responseB).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      [
        {
          "$created": "1970-01-01T00:00:20.000Z",
          "$updated": "1970-01-01T00:00:20.000Z",
          "enum": "B",
          "id": 2,
        },
        {
          "$created": "1970-01-01T00:00:00.000Z",
          "$updated": "1970-01-01T00:00:00.000Z",
          "enum": "A",
          "id": 1,
        },
      ]
    `);
  });

  it('should be able to sort fetched resources by a date field', async () => {
    vi.useRealTimers();
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const { Resource } = await getAppDB(app.id);
    await Resource.create({
      type: 'testResource',
      data: { date: '2023-05-14' },
    });
    vi.advanceTimersByTime(20e3);
    await Resource.create({
      type: 'testResource',
      data: { date: '2024-04-14' },
    });
    vi.advanceTimersByTime(20e3);
    await Resource.create({
      type: 'testResource',
      data: { date: '2024-04-15' },
    });
    vi.advanceTimersByTime(20e3);
    await Resource.create({
      type: 'testResource',
      data: { date: '2024-05-14' },
    });

    authorizeStudio();
    const responseA = await request.get(
      `/api/apps/${app.id}/resources/testResource?$orderby=date asc`,
    );
    expect(responseA).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      [
        {
          "$created": "1970-01-01T00:00:00.000Z",
          "$updated": "1970-01-01T00:00:00.000Z",
          "date": "2023-05-14",
          "id": 1,
        },
        {
          "$created": "1970-01-01T00:00:20.000Z",
          "$updated": "1970-01-01T00:00:20.000Z",
          "date": "2024-04-14",
          "id": 2,
        },
        {
          "$created": "1970-01-01T00:00:40.000Z",
          "$updated": "1970-01-01T00:00:40.000Z",
          "date": "2024-04-15",
          "id": 3,
        },
        {
          "$created": "1970-01-01T00:01:00.000Z",
          "$updated": "1970-01-01T00:01:00.000Z",
          "date": "2024-05-14",
          "id": 4,
        },
      ]
    `);

    const responseB = await request.get(
      `/api/apps/${app.id}/resources/testResource?$orderby=date desc`,
    );
    expect(responseB).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      [
        {
          "$created": "1970-01-01T00:01:00.000Z",
          "$updated": "1970-01-01T00:01:00.000Z",
          "date": "2024-05-14",
          "id": 4,
        },
        {
          "$created": "1970-01-01T00:00:40.000Z",
          "$updated": "1970-01-01T00:00:40.000Z",
          "date": "2024-04-15",
          "id": 3,
        },
        {
          "$created": "1970-01-01T00:00:20.000Z",
          "$updated": "1970-01-01T00:00:20.000Z",
          "date": "2024-04-14",
          "id": 2,
        },
        {
          "$created": "1970-01-01T00:00:00.000Z",
          "$updated": "1970-01-01T00:00:00.000Z",
          "date": "2023-05-14",
          "id": 1,
        },
      ]
    `);
  });

  it('should reject sorting by a property name containing a quote', async () => {
    authorizeStudio();

    const response = await request.get(`/api/apps/${app.id}/resources/testResource`, {
      params: { $orderby: "foo'bar" },
    });

    expect(response).toMatchObject({
      status: 400,
      data: { message: 'Unable to process this query' },
    });
  });

  it('should be able to filter fields when fetching resources', async () => {
    const { Resource } = await getAppDB(app.id);
    await Resource.create({
      type: 'testResource',
      data: { foo: 'foo' },
    });
    await Resource.create({ type: 'testResource', data: { foo: 'bar' } });
    authorizeStudio();

    const response = await request.get(
      `/api/apps/${app.id}/resources/testResource?$filter=foo eq 'foo'`,
    );

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      [
        {
          "$created": "1970-01-01T00:00:00.000Z",
          "$updated": "1970-01-01T00:00:00.000Z",
          "foo": "foo",
          "id": 1,
        },
      ]
    `);
  });

  it('should be able to filter fields by an empty string when fetching resources', async () => {
    const { Resource } = await getAppDB(app.id);
    await Resource.create({
      type: 'testResource',
      data: { foo: '' },
    });
    await Resource.create({ type: 'testResource', data: { foo: 'bar' } });
    authorizeStudio();

    const response = await request.get(
      `/api/apps/${app.id}/resources/testResource?$filter=foo eq ''`,
    );

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      [
        {
          "$created": "1970-01-01T00:00:00.000Z",
          "$updated": "1970-01-01T00:00:00.000Z",
          "foo": "",
          "id": 1,
        },
      ]
    `);
  });

  it('should be able to filter fields with special characters when fetching resources', async () => {
    const { Resource } = await getAppDB(app.id);
    await Resource.create({
      type: 'testResource',
      data: { foo: 'foo\'s " \\%&+?^/' },
    });
    await Resource.create({ type: 'testResource', data: { foo: 'bar' } });
    authorizeStudio();

    const response = await request.get(
      `/api/apps/${app.id}/resources/testResource?$filter=foo eq 'foo''s%20%22%20%5C%5C%25%26%2B%3F%5E%2F'`,
    );

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      [
        {
          "$created": "1970-01-01T00:00:00.000Z",
          "$updated": "1970-01-01T00:00:00.000Z",
          "foo": "foo's " \\%&+?^/",
          "id": 1,
        },
      ]
    `);
  });

  it('should be able to filter multiple fields when fetching resources', async () => {
    const { Resource } = await getAppDB(app.id);
    const resource = await Resource.create({
      type: 'testResource',
      data: { foo: 'foo', bar: 1 },
    });
    await Resource.create({ type: 'testResource', data: { foo: 'bar', bar: 2 } });
    authorizeStudio();

    const response = await request.get(`/api/apps/${app.id}/resources/testResource`, {
      params: { $filter: `contains(foo, 'oo') and id le ${resource.id}` },
    });

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      [
        {
          "$created": "1970-01-01T00:00:00.000Z",
          "$updated": "1970-01-01T00:00:00.000Z",
          "bar": 1,
          "foo": "foo",
          "id": 1,
        },
      ]
    `);
  });

  it('should be able to filter fields by number values', async () => {
    const { Resource } = await getAppDB(app.id);
    const match = await Resource.create({
      type: 'testResource',
      data: { foo: 'a', number: 42 },
    });
    await Resource.create({ type: 'testResource', data: { foo: 'b', number: 7 } });
    await Resource.create({ type: 'testResource', data: { foo: 'c' } });
    authorizeStudio();

    const response = await request.get(`/api/apps/${app.id}/resources/testResource`, {
      params: { $filter: 'number eq 42' },
    });

    expect(response.status).toBe(200);
    expect(response.data.map((resource: ResourceType) => resource.id)).toStrictEqual([match.id]);
  });

  it('should be able to filter fields by boolean values', async () => {
    const { Resource } = await getAppDB(app.id);
    const match = await Resource.create({
      type: 'testResource',
      data: { foo: 'a', boolean: true },
    });
    await Resource.create({ type: 'testResource', data: { foo: 'b', boolean: false } });
    await Resource.create({ type: 'testResource', data: { foo: 'c' } });
    authorizeStudio();

    const response = await request.get(`/api/apps/${app.id}/resources/testResource`, {
      params: { $filter: 'boolean eq true' },
    });

    expect(response.status).toBe(200);
    expect(response.data.map((resource: ResourceType) => resource.id)).toStrictEqual([match.id]);
  });

  it('should match number values when filtering with a string literal', async () => {
    const { Resource } = await getAppDB(app.id);
    const storedNumber = await Resource.create({
      type: 'testResource',
      data: { foo: 'a', number: 123 },
    });
    const storedString = await Resource.create({
      type: 'testResource',
      data: { foo: 'b', number: '123' },
    });
    await Resource.create({ type: 'testResource', data: { foo: 'c', number: 124 } });
    authorizeStudio();

    const response = await request.get(`/api/apps/${app.id}/resources/testResource`, {
      params: { $filter: "number eq '123'" },
    });

    expect(response.status).toBe(200);
    expect(response.data.map((resource: ResourceType) => resource.id)).toStrictEqual([
      storedNumber.id,
      storedString.id,
    ]);
  });

  it('should match boolean values when filtering with a string literal', async () => {
    const { Resource } = await getAppDB(app.id);
    const storedBoolean = await Resource.create({
      type: 'testResource',
      data: { foo: 'a', boolean: true },
    });
    const storedString = await Resource.create({
      type: 'testResource',
      data: { foo: 'b', boolean: 'true' },
    });
    await Resource.create({ type: 'testResource', data: { foo: 'c', boolean: false } });
    authorizeStudio();

    const response = await request.get(`/api/apps/${app.id}/resources/testResource`, {
      params: { $filter: "boolean eq 'true'" },
    });

    expect(response.status).toBe(200);
    expect(response.data.map((resource: ResourceType) => resource.id)).toStrictEqual([
      storedBoolean.id,
      storedString.id,
    ]);
  });

  it('should match a string literal by exact text and not coerce it to a number', async () => {
    const { Resource } = await getAppDB(app.id);
    const storedString = await Resource.create({
      type: 'testResource',
      data: { foo: 'a', amount: '1.0' },
    });
    await Resource.create({ type: 'testResource', data: { foo: 'b', amount: 1 } });
    await Resource.create({ type: 'testResource', data: { foo: 'c', amount: 1.5 } });
    authorizeStudio();

    const response = await request.get(`/api/apps/${app.id}/resources/testResource`, {
      params: { $filter: "amount eq '1.0'" },
    });

    // The literal '1.0' renders differently from the number 1, so only the string is matched.
    expect(response.status).toBe(200);
    expect(response.data.map((resource: ResourceType) => resource.id)).toStrictEqual([
      storedString.id,
    ]);
  });

  it('should apply equality filters regardless of operand order', async () => {
    const { Resource } = await getAppDB(app.id);
    const match = await Resource.create({ type: 'testResource', data: { foo: 'bar' } });
    await Resource.create({ type: 'testResource', data: { foo: 'baz' } });
    authorizeStudio();

    const response = await request.get(`/api/apps/${app.id}/resources/testResource`, {
      params: { $filter: "'bar' eq foo" },
    });

    expect(response.status).toBe(200);
    expect(response.data.map((resource: ResourceType) => resource.id)).toStrictEqual([match.id]);
  });

  it('should be able to filter by nested object properties', async () => {
    const { Resource } = await getAppDB(app.id);
    const match = await Resource.create({
      type: 'testResource',
      data: { foo: 'a', object: { kind: 'first' } },
    });
    await Resource.create({ type: 'testResource', data: { foo: 'b', object: { kind: 'second' } } });
    await Resource.create({ type: 'testResource', data: { foo: 'c' } });
    authorizeStudio();

    const response = await request.get(`/api/apps/${app.id}/resources/testResource`, {
      params: { $filter: "object/kind eq 'first'" },
    });

    expect(response.status).toBe(200);
    expect(response.data.map((resource: ResourceType) => resource.id)).toStrictEqual([match.id]);
  });

  it('should match null and missing values when filtering by null', async () => {
    const { Resource } = await getAppDB(app.id);
    const missing = await Resource.create({ type: 'testResource', data: { foo: 'a' } });
    const explicitNull = await Resource.create({
      type: 'testResource',
      data: { foo: 'b', bar: null },
    });
    await Resource.create({ type: 'testResource', data: { foo: 'c', bar: 'set' } });
    authorizeStudio();

    const response = await request.get(`/api/apps/${app.id}/resources/testResource`, {
      params: { $filter: 'bar eq null' },
    });

    expect(response.status).toBe(200);
    expect(response.data.map((resource: ResourceType) => resource.id)).toStrictEqual([
      missing.id,
      explicitNull.id,
    ]);
  });

  it('should not match null and missing values when filtering by ne', async () => {
    const { Resource } = await getAppDB(app.id);
    await Resource.create({ type: 'testResource', data: { foo: 'a' } });
    await Resource.create({ type: 'testResource', data: { foo: 'b', bar: null } });
    const match = await Resource.create({ type: 'testResource', data: { foo: 'c', bar: 'other' } });
    await Resource.create({ type: 'testResource', data: { foo: 'd', bar: 'set' } });
    authorizeStudio();

    const response = await request.get(`/api/apps/${app.id}/resources/testResource`, {
      params: { $filter: "bar ne 'set'" },
    });

    expect(response.status).toBe(200);
    expect(response.data.map((resource: ResourceType) => resource.id)).toStrictEqual([match.id]);
  });

  it.each([
    ['number ne 9', ['ten']],
    ['number gt 9', ['ten']],
    ['(number) gt 9', ['ten']],
    ['number gt (9)', ['ten']],
    ['(10) gt (number)', ['nine']],
    ['number ge 9', ['nine', 'ten']],
    ['number lt 10', ['nine']],
    ['number le 9.5', ['nine']],
    ['10 gt number', ['nine']],
    ['not (number eq 9)', ['ten']],
    ['not (number gt 9)', ['nine']],
    ['boolean ne true', ['ten']],
    ['not (boolean eq true)', ['ten']],
  ])(
    'should compare number and boolean fields by value when filtering by %s',
    async ($filter, expected) => {
      const { Resource } = await getAppDB(app.id);
      await Resource.bulkCreate([
        { type: 'testResource', data: { foo: 'nine', number: 9, boolean: true } },
        { type: 'testResource', data: { foo: 'ten', number: 10, boolean: false } },
        { type: 'testResource', data: { foo: 'null', number: null, boolean: null } },
        { type: 'testResource', data: { foo: 'missing' } },
        { type: 'testResource', data: { foo: 'text', number: '9', boolean: 'false' } },
      ]);
      authorizeStudio();

      const response = await request.get(`/api/apps/${app.id}/resources/testResource`, {
        params: { $filter, $orderby: 'id' },
      });

      expect(response.data.map(({ foo }: ResourceType) => foo)).toStrictEqual(expected);
    },
  );

  it.each([
    ['date eq 2020-01-02', ['date', 'midnight']],
    ['date ne 2020-01-02', ['noon', 'offset']],
    ['date gt 2020-01-02', ['noon']],
    ['date lt 2020-01-02', ['offset']],
    ['date le 2020-01-02', ['date', 'midnight', 'offset']],
    ['2020-01-02T12:00:00Z le date', ['noon']],
    ['date eq 2020-01-02T14:00:00.000+02:00', ['noon']],
    ['not (date gt 2020-01-02)', ['date', 'midnight', 'offset']],
  ])(
    'should compare date fields as points in time when filtering by %s',
    async ($filter, expected) => {
      const { Resource } = await getAppDB(app.id);
      await Resource.bulkCreate([
        { type: 'testResource', data: { foo: 'date', date: '2020-01-02' } },
        { type: 'testResource', data: { foo: 'midnight', date: '2020-01-02T00:00:00.000Z' } },
        { type: 'testResource', data: { foo: 'noon', date: '2020-01-02T12:00:00.000Z' } },
        { type: 'testResource', data: { foo: 'offset', date: '2020-01-02T01:00:00+02:00' } },
        { type: 'testResource', data: { foo: 'null', date: null } },
        { type: 'testResource', data: { foo: 'missing' } },
        { type: 'testResource', data: { foo: 'invalid', date: '2020-02-31' } },
      ]);
      authorizeStudio();

      const response = await request.get(`/api/apps/${app.id}/resources/testResource`, {
        params: { $filter, $orderby: 'id' },
      });

      expect(response.data.map(({ foo }: ResourceType) => foo)).toStrictEqual(expected);
    },
  );

  it.each([
    ["contains(foo, '%')", ['50% off']],
    ["contains(foo, '0_')", ['10_000']],
    ["startswith(foo, '__')", []],
    ["endswith(foo, '%f')", []],
    ["contains(foo, 'a\\\\b')", ['a\\b']],
  ])('should search for the literal text when filtering by %s', async ($filter, expected) => {
    const { Resource } = await getAppDB(app.id);
    await Resource.bulkCreate(
      ['50% off', '10_000', 'a\\b', 'ab'].map((foo) => ({ type: 'testResource', data: { foo } })),
    );
    authorizeStudio();

    const response = await request.get(`/api/apps/${app.id}/resources/testResource`, {
      params: { $filter, $orderby: 'id' },
    });

    expect(response.data.map(({ foo }: ResourceType) => foo)).toStrictEqual(expected);
  });

  it('should compare nested properties by value', async () => {
    const { Resource } = await getAppDB(app.id);
    await Resource.bulkCreate([
      { type: 'testResource', data: { foo: 'low', object: { size: 9 } } },
      { type: 'testResource', data: { foo: 'high', object: { size: 10 } } },
    ]);
    authorizeStudio();

    const response = await request.get(`/api/apps/${app.id}/resources/testResource`, {
      params: { $filter: 'object/size gt 9' },
    });

    expect(response.data.map(({ foo }: ResourceType) => foo)).toStrictEqual(['high']);
  });

  it('should be able to combine equality filters with and and or', async () => {
    const { Resource } = await getAppDB(app.id);
    const first = await Resource.create({
      type: 'testResource',
      data: { foo: 'a', number: 1 },
    });
    const second = await Resource.create({ type: 'testResource', data: { foo: 'b', number: 2 } });
    await Resource.create({ type: 'testResource', data: { foo: 'b', number: 3 } });
    authorizeStudio();

    const response = await request.get(`/api/apps/${app.id}/resources/testResource`, {
      params: { $filter: "foo eq 'a' or (foo eq 'b' and number eq 2)" },
    });

    expect(response.status).toBe(200);
    expect(response.data.map((resource: ResourceType) => resource.id)).toStrictEqual([
      first.id,
      second.id,
    ]);
  });

  it('should negate a data-property equality comparison with not', async () => {
    const { Resource } = await getAppDB(app.id);
    await Resource.create({ type: 'testResource', data: { foo: 'match' } });
    const other = await Resource.create({ type: 'testResource', data: { foo: 'other' } });
    // Row without foo: the text extraction is null, so the negated comparison is null too.
    await Resource.create({ type: 'testResource', data: { number: 1 } });
    authorizeStudio();

    const response = await request.get(`/api/apps/${app.id}/resources/testResource`, {
      params: { $filter: "not (foo eq 'match')" },
    });

    // The filter not (foo eq 'match') follows SQL three-valued logic: only rows whose foo
    // has a concrete value other than 'match' are returned. The matching row and rows
    // without foo are excluded, matching the semantics of `foo ne 'match'`.
    expect(response.status).toBe(200);
    expect(response.data.map((resource: ResourceType) => resource.id)).toStrictEqual([other.id]);
  });

  it('should turn a negated inequality into an equality with not', async () => {
    const { Resource } = await getAppDB(app.id);
    const match = await Resource.create({ type: 'testResource', data: { foo: 'match' } });
    await Resource.create({ type: 'testResource', data: { foo: 'other' } });
    await Resource.create({ type: 'testResource', data: { number: 1 } });
    authorizeStudio();

    const response = await request.get(`/api/apps/${app.id}/resources/testResource`, {
      params: { $filter: "not (foo ne 'match')" },
    });

    expect(response.status).toBe(200);
    expect(response.data.map((resource: ResourceType) => resource.id)).toStrictEqual([match.id]);
  });

  it('should negate a greater-than comparison on a regular column with not', async () => {
    const { Resource } = await getAppDB(app.id);
    const first = await Resource.create({ type: 'testResource', data: { foo: 'a' } });
    const second = await Resource.create({ type: 'testResource', data: { foo: 'b' } });
    await Resource.create({ type: 'testResource', data: { foo: 'c' } });
    await Resource.create({ type: 'testResource', data: { foo: 'd' } });
    authorizeStudio();

    const response = await request.get(`/api/apps/${app.id}/resources/testResource`, {
      params: { $filter: `not (id gt ${second.id})` },
    });

    // The filter not (id gt 2) keeps the rows with id 1 and 2.
    expect(response.status).toBe(200);
    expect(response.data.map((resource: ResourceType) => resource.id)).toStrictEqual([
      first.id,
      second.id,
    ]);
  });

  it('should negate a contains function with not', async () => {
    const { Resource } = await getAppDB(app.id);
    await Resource.create({ type: 'testResource', data: { foo: 'foo' } });
    const bar = await Resource.create({ type: 'testResource', data: { foo: 'bar' } });
    await Resource.create({ type: 'testResource', data: { number: 1 } });
    authorizeStudio();

    const response = await request.get(`/api/apps/${app.id}/resources/testResource`, {
      params: { $filter: "not (contains(foo, 'oo'))" },
    });

    expect(response.status).toBe(200);
    expect(response.data.map((resource: ResourceType) => resource.id)).toStrictEqual([bar.id]);
  });

  it('should negate a startswith function with not', async () => {
    const { Resource } = await getAppDB(app.id);
    await Resource.create({ type: 'testResource', data: { foo: 'abc' } });
    const other = await Resource.create({ type: 'testResource', data: { foo: 'xyz' } });
    // Row without foo: the LIKE argument is null, so the negated match is null too.
    await Resource.create({ type: 'testResource', data: { number: 1 } });
    authorizeStudio();

    const response = await request.get(`/api/apps/${app.id}/resources/testResource`, {
      params: { $filter: "not (startswith(foo, 'ab'))" },
    });

    // The startswith function uses a different operator (LIKE 'ab%') than contains, so its
    // negation is covered separately: only the row whose foo has a concrete value not starting
    // with 'ab' is returned; the matching and foo-less rows are excluded.
    expect(response.status).toBe(200);
    expect(response.data.map((resource: ResourceType) => resource.id)).toStrictEqual([other.id]);
  });

  it('should distribute not over and (De Morgan)', async () => {
    const { Resource } = await getAppDB(app.id);
    await Resource.create({ type: 'testResource', data: { foo: 'a', bar: 'b' } });
    const second = await Resource.create({ type: 'testResource', data: { foo: 'a', bar: 'c' } });
    const third = await Resource.create({ type: 'testResource', data: { foo: 'x', bar: 'b' } });
    authorizeStudio();

    const response = await request.get(`/api/apps/${app.id}/resources/testResource`, {
      params: { $filter: "not (foo eq 'a' and bar eq 'b')" },
    });

    // The filter not (foo eq 'a' and bar eq 'b') excludes only the row matching both.
    expect(response.status).toBe(200);
    expect(response.data.map((resource: ResourceType) => resource.id)).toStrictEqual([
      second.id,
      third.id,
    ]);
  });

  it('should distribute not over or (De Morgan)', async () => {
    const { Resource } = await getAppDB(app.id);
    await Resource.create({ type: 'testResource', data: { foo: 'a' } });
    await Resource.create({ type: 'testResource', data: { foo: 'b' } });
    const third = await Resource.create({ type: 'testResource', data: { foo: 'c' } });
    authorizeStudio();

    const response = await request.get(`/api/apps/${app.id}/resources/testResource`, {
      params: { $filter: "not (foo eq 'a' or foo eq 'b')" },
    });

    // The filter not (foo eq 'a' or foo eq 'b') excludes both disjuncts.
    expect(response.status).toBe(200);
    expect(response.data.map((resource: ResourceType) => resource.id)).toStrictEqual([third.id]);
  });

  it('should cancel a double negation', async () => {
    const { Resource } = await getAppDB(app.id);
    const match = await Resource.create({ type: 'testResource', data: { foo: 'a' } });
    await Resource.create({ type: 'testResource', data: { foo: 'b' } });
    authorizeStudio();

    const response = await request.get(`/api/apps/${app.id}/resources/testResource`, {
      params: { $filter: "not (not (foo eq 'a'))" },
    });

    // The filter not (not (foo eq 'a')) is equivalent to foo eq 'a'.
    expect(response.status).toBe(200);
    expect(response.data.map((resource: ResourceType) => resource.id)).toStrictEqual([match.id]);
  });

  it('should negate a null check into a not-null check with not', async () => {
    const { Resource } = await getAppDB(app.id);
    const set = await Resource.create({ type: 'testResource', data: { foo: 'a', bar: 'set' } });
    await Resource.create({ type: 'testResource', data: { foo: 'b', bar: null } });
    await Resource.create({ type: 'testResource', data: { foo: 'c' } });
    authorizeStudio();

    const response = await request.get(`/api/apps/${app.id}/resources/testResource`, {
      params: { $filter: 'not (bar eq null)' },
    });

    // The filter not (bar eq null) is the complement of the null/missing check: only rows
    // whose bar has a concrete value are returned.
    expect(response.status).toBe(200);
    expect(response.data.map((resource: ResourceType) => resource.id)).toStrictEqual([set.id]);
  });

  it('should be able to filter by author', async () => {
    const userB = await User.create({ timezone: 'Europe/Amsterdam' });
    const { AppMember, Resource } = await getAppDB(app.id);
    const memberA = await AppMember.create({
      email: user.primaryEmail,
      timezone: 'Europe/Amsterdam',
      userId: user.id,
      name: user.name,
      role: PredefinedAppRole.Member,
    });
    const memberB = await AppMember.create({
      email: 'userB@example.com',
      timezone: 'Europe/Amsterdam',
      userId: userB.id,
      name: userB.name,
      role: PredefinedAppRole.Member,
    });
    await Resource.create({
      type: 'testResource',
      data: { foo: 'foo', bar: 1 },
      AuthorId: memberA.id,
    });
    await Resource.create({
      type: 'testResource',
      data: { foo: 'bar', bar: 2 },
      AuthorId: memberB.id,
    });
    authorizeStudio();

    const response = await request.get(`/api/apps/${app.id}/resources/testResource`, {
      params: { $filter: `$author/id eq ${memberB.id}` },
    });

    expect(response).toMatchInlineSnapshot(
      { data: [{ $author: { id: expect.any(String) } }] },
      `
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      [
        {
          "$author": {
            "id": Any<String>,
            "name": null,
          },
          "$created": "1970-01-01T00:00:00.000Z",
          "$updated": "1970-01-01T00:00:00.000Z",
          "bar": 2,
          "foo": "bar",
          "id": 2,
        },
      ]
    `,
    );
  });

  it('should be able to combine multiple functions when fetching resources', async () => {
    const { Resource } = await getAppDB(app.id);
    await Resource.create({
      type: 'testResource',
      data: { foo: 'foo', bar: 1 },
    });
    vi.useRealTimers();
    vi.useFakeTimers();
    vi.setSystemTime(0);
    vi.advanceTimersByTime(20e3);
    await Resource.create({
      type: 'testResource',
      data: { foo: 'bar', bar: 2 },
    });
    authorizeStudio();

    const response = await request.get(`/api/apps/${app.id}/resources/testResource`, {
      params: { $filter: "contains(foo, 'oo') or foo eq 'bar'", $orderby: '$updated desc' },
    });

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      [
        {
          "$created": "1970-01-01T00:00:20.000Z",
          "$updated": "1970-01-01T00:00:20.000Z",
          "bar": 2,
          "foo": "bar",
          "id": 2,
        },
        {
          "$created": "1970-01-01T00:00:00.000Z",
          "$updated": "1970-01-01T00:00:00.000Z",
          "bar": 1,
          "foo": "foo",
          "id": 1,
        },
      ]
    `);
  });

  it('should return the resource authors if it has them', async () => {
    const { AppMember, Resource } = await getAppDB(app.id);
    const member = await AppMember.create({
      email: user.primaryEmail,
      timezone: 'Europe/Amsterdam',
      userId: user.id,
      name: user.name,
      role: PredefinedAppRole.Member,
    });
    await Resource.create({
      type: 'testResource',
      data: { foo: 'foo', bar: 1 },
      AuthorId: member.id,
      EditorId: member.id,
    });

    authorizeStudio();
    const response = await request.get(`/api/apps/${app.id}/resources/testResource`);

    expect(response).toMatchInlineSnapshot(
      { data: [{ $author: { id: expect.any(String) }, $editor: { id: expect.any(String) } }] },
      `
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      [
        {
          "$author": {
            "id": Any<String>,
            "name": "Test User",
          },
          "$created": "1970-01-01T00:00:00.000Z",
          "$editor": {
            "id": Any<String>,
            "name": "Test User",
          },
          "$updated": "1970-01-01T00:00:00.000Z",
          "bar": 1,
          "foo": "foo",
          "id": 1,
        },
      ]
    `,
    );
  });

  it('should not fetch expired resources', async () => {
    authorizeStudio();
    await request.post<ResourceType>(`/api/apps/${app.id}/resources/testExpirableResource`, {
      foo: 'test',
      $expires: '1970-01-01T00:05:00.000Z',
    });
    await request.post<ResourceType>(`/api/apps/${app.id}/resources/testExpirableResource`, {
      foo: 'bar',
    });

    const responseA = await request.get(`/api/apps/${app.id}/resources/testExpirableResource`);

    // The resource A expires after 5 minutes.
    vi.useRealTimers();
    vi.useFakeTimers();
    vi.setSystemTime(0);
    vi.advanceTimersByTime(301e3);

    const responseB = await request.get(`/api/apps/${app.id}/resources/testExpirableResource`);

    expect(responseA).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      [
        {
          "$created": "1970-01-01T00:00:00.000Z",
          "$expires": "1970-01-01T00:05:00.000Z",
          "$updated": "1970-01-01T00:00:00.000Z",
          "foo": "test",
          "id": 1,
        },
        {
          "$created": "1970-01-01T00:00:00.000Z",
          "$expires": "1970-01-01T00:10:00.000Z",
          "$updated": "1970-01-01T00:00:00.000Z",
          "foo": "bar",
          "id": 2,
        },
      ]
    `);
    expect(responseB).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      [
        {
          "$created": "1970-01-01T00:00:00.000Z",
          "$expires": "1970-01-01T00:10:00.000Z",
          "$updated": "1970-01-01T00:00:00.000Z",
          "foo": "bar",
          "id": 2,
        },
      ]
    `);
  });

  it('should allow organization app editors to query resources using Studio', async () => {
    const { Resource } = await getAppDB(app.id);
    await Resource.create({
      type: 'testResourceAuthorOnly',
      data: { foo: 'bar' },
    });
    authorizeStudio();
    const response = await request.get(`/api/apps/${app.id}/resources/testResourceAuthorOnly`);

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      [
        {
          "$created": "1970-01-01T00:00:00.000Z",
          "$updated": "1970-01-01T00:00:00.000Z",
          "foo": "bar",
          "id": 1,
        },
      ]
    `);
  });

  it('should not allow organization members to query resources using Studio', async () => {
    await orgMember.update({
      role: PredefinedOrganizationRole.Member,
    });

    const { Resource } = await getAppDB(app.id);
    await Resource.create({
      type: 'testResourceAuthorOnly',
      data: { foo: 'bar' },
    });
    authorizeStudio();
    const response = await request.get(`/api/apps/${app.id}/resources/testResourceAuthorOnly`);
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

  it('should allow organization app editors to query resources using client credentials', async () => {
    const { Resource } = await getAppDB(app.id);
    await Resource.create({
      type: 'testResourceAuthorOnly',
      data: { foo: 'bar' },
    });
    await authorizeClientCredentials('resources:read');
    const response = await request.get(`/api/apps/${app.id}/resources/testResourceAuthorOnly`);
    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      [
        {
          "$created": "1970-01-01T00:00:00.000Z",
          "$updated": "1970-01-01T00:00:00.000Z",
          "foo": "bar",
          "id": 1,
        },
      ]
    `);
  });

  it('should not allow organization members to query resources using client credentials', async () => {
    await orgMember.update({
      role: PredefinedOrganizationRole.Member,
    });

    const { Resource } = await getAppDB(app.id);
    await Resource.create({
      type: 'testResourceAuthorOnly',
      data: { foo: 'bar' },
    });
    await authorizeClientCredentials('resources:read');
    const response = await request.get(`/api/apps/${app.id}/resources/testResourceAuthorOnly`);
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

  it('should make actions private by default', async () => {
    const { Resource } = await getAppDB(app.id);
    await Resource.create({
      type: 'testPrivateResource',
      data: { foo: 'bar' },
    });
    const response = await request.get(`/api/apps/${app.id}/resources/testPrivateResource`);
    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 403 Forbidden
      Content-Type: application/json; charset=utf-8

      {
        "error": "Forbidden",
        "message": "Guest does not have sufficient app permissions.",
        "statusCode": 403,
      }
    `);
  });

  it('should be able to fetch a resource view', async () => {
    const { AppMember, Resource } = await getAppDB(app.id);
    await Resource.create({
      type: 'testResource',
      data: { foo: 'bar' },
    });
    await Resource.create({
      type: 'testResource',
      data: { foo: 'baz' },
    });
    await Resource.create({ type: 'testResource', data: { bar: 'baz' } });

    const member = await AppMember.create({
      email: user.primaryEmail,
      userId: user.id,
      role: PredefinedAppRole.Owner,
      timezone: 'Europe/Amsterdam',
    });
    authorizeAppMember(app, member);
    const response = await request.get(`/api/apps/${app.id}/resources/testResource`, {
      params: { view: 'testView' },
    });

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      [
        {
          "name": "1-bar",
          "randomValue": "Some random value",
        },
        {
          "name": "2-baz",
          "randomValue": "Some random value",
        },
        {
          "name": "3-",
          "randomValue": "Some random value",
        },
      ]
    `);
  });

  it('should query through a view within its filter, on the properties it returns', async () => {
    const { definition } = app;
    await app.update({
      definition: {
        ...definition,
        security: {
          ...definition.security,
          guest: {
            permissions: [
              '$resource:testResourceB:query:public',
              '$resource:testResourceB:query:whole',
              '$resource:testResourceB:query:renamed',
            ],
          },
        },
        resources: {
          ...definition.resources,
          testResourceB: {
            ...definition.resources!.testResourceB,
            views: {
              public: {
                filter: "bar ne 'c'",
                remap: {
                  'object.from': {
                    id: { prop: 'id' },
                    bar: { prop: 'bar' },
                    $created: { prop: '$created' },
                  },
                },
              },
              whole: { filter: "bar ne 'c'", remap: { root: null } },
              renamed: { remap: { 'object.from': { bar: { prop: 'testResourceId' } } } },
            },
          },
        },
      },
    });
    const { Resource } = await getAppDB(app.id);
    await Resource.create({ type: 'testResourceB', data: { bar: 'a', testResourceId: 1 } });
    await Resource.create({ type: 'testResourceB', data: { bar: 'b', testResourceId: 2 } });
    await Resource.create({ type: 'testResourceB', data: { bar: 'c', testResourceId: 2 } });
    const query = (params: Record<string, string>): Promise<{ status: number; data: unknown }> =>
      request.get(`/api/apps/${app.id}/resources/testResourceB`, {
        params: { view: 'public', ...params },
      });

    expect(await query({})).toMatchObject({ status: 200, data: [{ id: 1 }, { id: 2 }] });
    expect(await query({ $filter: "bar eq 'a'" })).toMatchObject({
      status: 200,
      data: [{ id: 1, bar: 'a' }],
    });
    expect(await query({ $filter: "$created lt '2100-01-01T00:00:00Z'" })).toMatchObject({
      status: 200,
      data: [{ id: 1 }, { id: 2 }],
    });
    expect(await query({ $orderby: 'bar desc' })).toMatchObject({
      status: 200,
      data: [
        { id: 2, bar: 'b' },
        { id: 1, bar: 'a' },
      ],
    });
    expect(await query({ view: 'whole', $filter: 'testResourceId eq 2' })).toMatchObject({
      status: 200,
      data: [{ id: 2, bar: 'b', testResourceId: 2 }],
    });
    // A view that returns another property under the name of a hidden one does not return it.
    expect(await query({ view: 'renamed' })).toMatchObject({ status: 200 });
    expect(await query({ view: 'renamed', $filter: "bar eq 'a'" })).toMatchObject({
      status: 400,
    });
    for (const params of [
      { $filter: 'testResourceId eq 1' },
      { $filter: "startswith(bar,'a') and testResourceId lt 2" },
      { $filter: "$updated lt '2100-01-01T00:00:00Z'" },
      { $orderby: 'testResourceId desc' },
    ] as Record<string, string>[]) {
      expect(await query(params)).toMatchObject({ status: 400 });
    }
  });

  it('should not tell resources outside the filter of a view apart by an error', async () => {
    const { definition } = app;
    await app.update({
      definition: {
        ...definition,
        security: {
          ...definition.security,
          guest: { permissions: ['$resource:testResourceB:query:whole'] },
        },
        resources: {
          ...definition.resources,
          testResourceB: {
            ...definition.resources!.testResourceB,
            views: { whole: { filter: "bar eq 'a' or bar eq 'b'", remap: { root: null } } },
          },
        },
      },
    });
    const { Resource } = await getAppDB(app.id);
    await Resource.create({ type: 'testResourceB', data: { bar: 'a', testResourceId: 1 } });
    await Resource.create({ type: 'testResourceB', data: { bar: 'c', testResourceId: 2 } });

    // A substring of negative length raises an error for every resource it is evaluated on.
    const response = await request.get(`/api/apps/${app.id}/resources/testResourceB`, {
      params: { view: 'whole', $filter: "startswith(bar,'c') and substring(bar,1,-1) eq 'x'" },
    });

    expect(response).toMatchObject({ status: 200, data: [] });
  });

  it('should not let $select change what a view returns', async () => {
    const { definition } = app;
    await app.update({
      definition: {
        ...definition,
        security: {
          ...definition.security,
          guest: { permissions: ['$resource:testResourceB:query:public'] },
        },
        resources: {
          ...definition.resources,
          testResourceB: {
            ...definition.resources!.testResourceB,
            views: {
              public: {
                remap: {
                  'object.from': {
                    bar: {
                      if: {
                        condition: { prop: 'testResourceId' },
                        then: null,
                        else: { prop: 'bar' },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });
    const { Resource } = await getAppDB(app.id);
    await Resource.create({ type: 'testResourceB', data: { bar: 'secret', testResourceId: 1 } });

    const response = await request.get(`/api/apps/${app.id}/resources/testResourceB`, {
      params: { view: 'public', $select: 'bar' },
    });

    expect(response).toMatchObject({ status: 200, data: [{ bar: null }] });
  });

  it('should be able to fetch a public resource', async () => {
    const { Resource } = await getAppDB(app.id);
    await Resource.create({
      type: 'testResource',
      data: { foo: 'bar' },
    });
    await Resource.create({
      type: 'testResource',
      data: { foo: 'baz' },
    });
    await Resource.create({ type: 'testResource', data: { bar: 'baz' } });

    const response = await request.get(`/api/apps/${app.id}/resources/testResource`);

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      [
        {
          "$created": "1970-01-01T00:00:00.000Z",
          "$updated": "1970-01-01T00:00:00.000Z",
          "foo": "bar",
          "id": 1,
        },
        {
          "$created": "1970-01-01T00:00:00.000Z",
          "$updated": "1970-01-01T00:00:00.000Z",
          "foo": "baz",
          "id": 2,
        },
        {
          "$created": "1970-01-01T00:00:00.000Z",
          "$updated": "1970-01-01T00:00:00.000Z",
          "bar": "baz",
          "id": 3,
        },
      ]
    `);
  });

  it('should return 404 if the app does not exist', async () => {
    authorizeStudio();
    const response = await request.get('/api/apps/404/resources/testResource');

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

  it('should return 404 for non-existing resource views', async () => {
    const { AppMember } = await getAppDB(app.id);
    const member = await AppMember.create({
      email: user.primaryEmail,
      userId: user.id,
      role: PredefinedAppRole.ResourcesManager,
      timezone: 'Europe/Amsterdam',
    });
    authorizeAppMember(app, member);
    const response = await request.get(`/api/apps/${app.id}/resources/testResource`, {
      params: { view: 'missingView' },
    });

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 404 Not Found
      Content-Type: application/json; charset=utf-8

      {
        "error": "Not Found",
        "message": "View missingView does not exist for resource type testResource",
        "statusCode": 404,
      }
    `);
  });

  it('should check for authentication when using resource views', async () => {
    const response = await request.get(`/api/apps/${app.id}/resources/testResourceB`, {
      params: { view: 'testView' },
    });

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 403 Forbidden
      Content-Type: application/json; charset=utf-8

      {
        "error": "Forbidden",
        "message": "Guest does not have sufficient app permissions.",
        "statusCode": 403,
      }
    `);
  });

  it('should check for the correct role when using resource views', async () => {
    const { AppMember } = await getAppDB(app.id);
    const member = await AppMember.create({
      email: user.primaryEmail,
      userId: user.id,
      role: PredefinedOrganizationRole.Member,
      timezone: 'Europe/Amsterdam',
    });
    authorizeAppMember(app, member);
    const response = await request.get(`/api/apps/${app.id}/resources/testResource`, {
      params: { view: 'testView' },
    });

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

  it('should return clonable field if app is a template app', async () => {
    app.update({ template: true });
    const { Resource } = await getAppDB(app.id);
    const resource = await Resource.create({
      type: 'testResource',
      data: { foo: 'bar' },
    });

    authorizeStudio();
    const response1 = await request.get(`/api/apps/${app.id}/resources/testResource`);
    expect(response1).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      [
        {
          "$clonable": false,
          "$created": "1970-01-01T00:00:00.000Z",
          "$updated": "1970-01-01T00:00:00.000Z",
          "foo": "bar",
          "id": 1,
        },
      ]
    `);

    resource.clonable = true;
    await resource.save();

    const response2 = await request.get(`/api/apps/${app.id}/resources/testResource`);
    expect(response2).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      [
        {
          "$clonable": true,
          "$created": "1970-01-01T00:00:00.000Z",
          "$updated": "1970-01-01T00:00:00.000Z",
          "foo": "bar",
          "id": 1,
        },
      ]
    `);
  });
});
