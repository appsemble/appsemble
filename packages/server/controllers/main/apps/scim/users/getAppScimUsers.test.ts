import { randomUUID } from 'node:crypto';

import { request, setTestApp } from 'axios-test-instance';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { setArgv } from '../../../../../index.js';
import { App, getAppDB, Organization } from '../../../../../models/index.js';
import { argv } from '../../../../../utils/argv.js';
import { createServer } from '../../../../../utils/createServer.js';
import { encrypt } from '../../../../../utils/crypto.js';
import { authorizeScim } from '../../../../../utils/test/authorization.js';

let app: App;

describe('getAppScimUsers', () => {
  beforeAll(async () => {
    setArgv({ host: 'http://localhost', secret: 'test', aesSecret: 'test' });
    const server = await createServer();
    request.defaults.headers['content-type'] = 'application/scim+json';
    await setTestApp(server);
  });

  beforeEach(async () => {
    vi.setSystemTime(new Date('2000-01-01'));
    const organization = await Organization.create({ id: 'testorganization' });
    const scimToken = 'test';
    app = await App.create({
      definition: {
        security: {
          default: {
            role: 'User',
            policy: 'everyone',
          },
          roles: {
            User: { description: 'Default SCIM User for testing.' },
          },
        },
      },
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
      scimEnabled: true,
      scimToken: encrypt(scimToken, argv.aesSecret),
    });
    authorizeScim(scimToken);
  });

  it.each([
    { description: 'unset', scimToken: null },
    { description: 'empty', scimToken: Buffer.alloc(0) },
  ])('should reject SCIM requests while the token is $description', async ({ scimToken }) => {
    await app.update({ scimToken });

    const response = await request.get(`/api/apps/${app.id}/scim/Users`);

    expect(response.status).toBe(401);
  });

  it('should return a SCIM user', async () => {
    const { AppMember } = await getAppDB(app.id);
    await AppMember.create({
      email: 'user@example.com',
      role: 'User',
      timezone: 'Europe/Amsterdam',
    });

    const response = await request.get(`/api/apps/${app.id}/scim/Users`);
    expect(response).toMatchInlineSnapshot(
      { data: { Resources: [{ id: expect.any(String), meta: { location: expect.any(String) } }] } },
      `
      HTTP/1.1 200 OK
      Content-Type: application/scim+json

      {
        "Resources": [
          {
            "active": false,
            "externalId": null,
            "id": Any<String>,
            "locale": null,
            "meta": {
              "created": "2000-01-01T00:00:00.000Z",
              "lastModified": "2000-01-01T00:00:00.000Z",
              "location": Any<String>,
              "resourceType": "User",
            },
            "schemas": [
              "urn:ietf:params:scim:schemas:core:2.0:User",
              "urn:ietf:params:scim:schemas:extension:enterprise:2.0:User",
            ],
            "timezone": "Europe/Amsterdam",
            "userName": "user@example.com",
          },
        ],
        "itemsPerPage": 1,
        "schemas": [
          "urn:ietf:params:scim:api:messages:2.0:ListResponse",
        ],
        "startIndex": 1,
        "totalResults": 1,
      }
    `,
    );
  });

  it('should return a SCIM user with manager', async () => {
    const { AppMember, Group, GroupMember } = await getAppDB(app.id);
    const group = await Group.create({ name: '0b9f6c1e-3a4d-4f2b-8c5e-7d6a9b0c1e2f' });
    const member = await AppMember.create({
      email: 'user@example.com',
      role: 'User',
      timezone: 'Europe/Amsterdam',
    });
    await GroupMember.create({ GroupId: group.id, AppMemberId: member.id, role: 'member' });

    const response = await request.get(`/api/apps/${app.id}/scim/Users`);

    expect(response).toMatchInlineSnapshot(
      { data: { Resources: [{ id: expect.any(String), meta: { location: expect.any(String) } }] } },
      `
      HTTP/1.1 200 OK
      Content-Type: application/scim+json

      {
        "Resources": [
          {
            "active": false,
            "externalId": null,
            "id": Any<String>,
            "locale": null,
            "meta": {
              "created": "2000-01-01T00:00:00.000Z",
              "lastModified": "2000-01-01T00:00:00.000Z",
              "location": Any<String>,
              "resourceType": "User",
            },
            "schemas": [
              "urn:ietf:params:scim:schemas:core:2.0:User",
              "urn:ietf:params:scim:schemas:extension:enterprise:2.0:User",
            ],
            "timezone": "Europe/Amsterdam",
            "urn:ietf:params:scim:schemas:extension:enterprise:2.0:User": {
              "manager": {
                "value": "0b9f6c1e-3a4d-4f2b-8c5e-7d6a9b0c1e2f",
              },
            },
            "userName": "user@example.com",
          },
        ],
        "itemsPerPage": 1,
        "schemas": [
          "urn:ietf:params:scim:api:messages:2.0:ListResponse",
        ],
        "startIndex": 1,
        "totalResults": 1,
      }
    `,
    );
  });

  it('should return a SCIM user based on querying their username', async () => {
    const { AppMember } = await getAppDB(app.id);
    const member = await AppMember.create({ email: 'example@hotmail.com', role: 'User' });
    await AppMember.create({ email: 'other@hotmail.com', role: 'User' });

    // Attribute names and operators are case insensitive, and so is the value of userName.
    const response = await request.get(`/api/apps/${app.id}/scim/Users`, {
      params: { filter: 'uSeRnAmE Eq "eXaMpLe@HoTmAIl.CoM"' },
    });

    expect(response.status).toBe(200);
    expect(response.data).toMatchObject({
      Resources: [{ id: member.id, userName: 'example@hotmail.com' }],
      itemsPerPage: 1,
      startIndex: 1,
      totalResults: 1,
    });
  });

  // RFC 7643 defines externalId as case exact.
  it('should return a SCIM user based on querying their externalId', async () => {
    const { AppMember } = await getAppDB(app.id);
    const member = await AppMember.create({
      email: 'spongebob@krustykrab.example',
      role: 'User',
      scimExternalId: 'Spgb',
    });
    await AppMember.create({ email: 'other@example.com', role: 'User', scimExternalId: 'spgb' });

    const response = await request.get(`/api/apps/${app.id}/scim/Users`, {
      params: { filter: 'externalId eq "Spgb"' },
    });

    expect(response.status).toBe(200);
    expect(response.data).toMatchObject({
      Resources: [{ id: member.id, externalId: 'Spgb' }],
      totalResults: 1,
    });
  });

  // Microsoft Entra ID checks the manager of a user this way before it updates the manager.
  it('should return a SCIM user based on querying their id and manager', async () => {
    const { AppMember, Group, GroupMember } = await getAppDB(app.id);
    const manager = await AppMember.create({ email: 'krabs@krustykrab.example', role: 'User' });
    const member = await AppMember.create({ email: 'spongebob@krustykrab.example', role: 'User' });
    const group = await Group.create({ name: manager.id });
    await GroupMember.create({ GroupId: group.id, AppMemberId: manager.id, role: 'manager' });
    await GroupMember.create({ GroupId: group.id, AppMemberId: member.id, role: 'member' });

    const response = await request.get(`/api/apps/${app.id}/scim/Users`, {
      params: { filter: `id eq "${member.id}" and manager eq "${manager.id}"` },
    });

    expect(response.status).toBe(200);
    expect(response.data).toMatchObject({ Resources: [{ id: member.id }], totalResults: 1 });
  });

  it('should return empty resources when the user has another manager', async () => {
    const { AppMember } = await getAppDB(app.id);
    const member = await AppMember.create({ email: 'spongebob@krustykrab.example', role: 'User' });

    const response = await request.get(`/api/apps/${app.id}/scim/Users`, {
      params: { filter: `id eq "${member.id}" and manager eq "${randomUUID()}"` },
    });

    expect(response.status).toBe(200);
    expect(response.data).toMatchObject({ Resources: [], totalResults: 0 });
  });

  it('should return the users of a manager without the manager', async () => {
    const { AppMember, Group, GroupMember } = await getAppDB(app.id);
    const manager = await AppMember.create({ email: 'krabs@krustykrab.example', role: 'User' });
    const member = await AppMember.create({ email: 'spongebob@krustykrab.example', role: 'User' });
    const group = await Group.create({ name: manager.id });
    await GroupMember.create({ GroupId: group.id, AppMemberId: manager.id, role: 'manager' });
    await GroupMember.create({ GroupId: group.id, AppMemberId: member.id, role: 'member' });

    const response = await request.get(`/api/apps/${app.id}/scim/Users`, {
      params: { filter: `manager eq "${manager.id}"` },
    });

    expect(response.status).toBe(200);
    expect(response.data).toMatchObject({ Resources: [{ id: member.id }], totalResults: 1 });
  });

  // App member IDs are UUIDs.
  it('should return empty resources for an id that is not a UUID', async () => {
    const response = await request.get(`/api/apps/${app.id}/scim/Users`, {
      params: { filter: 'id eq "spgb"' },
    });

    expect(response.status).toBe(200);
    expect(response.data).toMatchObject({ Resources: [], totalResults: 0 });
  });

  it('should count a user in several groups once', async () => {
    const { AppMember, Group, GroupMember } = await getAppDB(app.id);
    const manager = await AppMember.create({ email: 'krabs@krustykrab.example', role: 'User' });
    const member = await AppMember.create({ email: 'patrick@krustykrab.example', role: 'User' });
    const managerGroup = await Group.create({ name: manager.id });
    const memberGroup = await Group.create({ name: member.id });
    await GroupMember.create({ GroupId: managerGroup.id, AppMemberId: member.id, role: 'member' });
    await GroupMember.create({ GroupId: memberGroup.id, AppMemberId: member.id, role: 'manager' });

    const response = await request.get(`/api/apps/${app.id}/scim/Users`, {
      params: { filter: 'userName eq "patrick@krustykrab.example"' },
    });

    expect(response.status).toBe(200);
    expect(response.data).toMatchObject({ Resources: [{ id: member.id }], totalResults: 1 });
  });

  it('should read a startIndex below 1 as 1', async () => {
    const { AppMember } = await getAppDB(app.id);
    const member = await AppMember.create({ email: 'spongebob@krustykrab.example', role: 'User' });

    const response = await request.get(`/api/apps/${app.id}/scim/Users`, {
      params: { startIndex: 0 },
    });

    expect(response.status).toBe(200);
    expect(response.data).toMatchObject({
      Resources: [{ id: member.id }],
      startIndex: 1,
      totalResults: 1,
    });
  });

  it('should read a negative count as 0', async () => {
    const { AppMember } = await getAppDB(app.id);
    await AppMember.create({ email: 'spongebob@krustykrab.example', role: 'User' });

    const response = await request.get(`/api/apps/${app.id}/scim/Users`, {
      params: { count: -1 },
    });

    expect(response.status).toBe(200);
    expect(response.data).toMatchObject({ Resources: [], itemsPerPage: 0, totalResults: 1 });
  });

  it('should list each user once when a user changes between pages', async () => {
    const { AppMember } = await getAppDB(app.id);
    const members = await AppMember.bulkCreate(
      ['krabs', 'patrick', 'spongebob'].map((name) => ({
        email: `${name}@krustykrab.example`,
        role: 'User',
      })),
    );

    const firstPage = await request.get(`/api/apps/${app.id}/scim/Users`, {
      params: { count: 2 },
    });
    // Postgres returns unordered rows in storage order, which an update changes.
    await AppMember.update(
      { name: 'Eugene Krabs' },
      { where: { id: firstPage.data.Resources[0].id } },
    );
    const secondPage = await request.get(`/api/apps/${app.id}/scim/Users`, {
      params: { count: 2, startIndex: 3 },
    });

    const ids = [...firstPage.data.Resources, ...secondPage.data.Resources].map(({ id }) => id);
    expect(ids.toSorted()).toStrictEqual(members.map(({ id }) => id).toSorted());
  });

  it('should return empty resources when user is not found', async () => {
    const { AppMember } = await getAppDB(app.id);
    await AppMember.create({
      email: 'user@example.com',
      role: 'User',
      timezone: 'Europe/Amsterdam',
    });

    const response = await request.get(`/api/apps/${app.id}/scim/Users`, {
      params: { filter: 'userName eq "nobody@example.com"' },
    });

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/scim+json

      {
        "Resources": [],
        "itemsPerPage": 0,
        "schemas": [
          "urn:ietf:params:scim:api:messages:2.0:ListResponse",
        ],
        "startIndex": 1,
        "totalResults": 0,
      }
    `);
  });
});
