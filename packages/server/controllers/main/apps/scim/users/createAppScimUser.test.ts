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

describe('createAppScimUser', () => {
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

  it('should create a user and app member', async () => {
    const response = await request.post(`/api/apps/${app.id}/scim/Users`, {
      ScHeMaS: [
        'urn:ietf:params:scim:schemas:core:2.0:User',
        'urn:ietf:params:scim:schemas:extension:enterprise:2.0:User',
      ],
      ExTeRnAlId: 'spgb',
      UsErNaMe: 'spongebob@krustykrab.example',
      active: true,
      MeTa: {
        ReSoUrCeTyPe: 'User',
      },
      NaMe: {
        FoRmAtTeD: 'Spongebob Squarepants',
      },
      TiMeZoNe: 'Etc/UTC',
      locale: 'nl_NL',
    });

    expect(response).toMatchInlineSnapshot(
      {
        headers: { location: expect.any(String) },
        data: { id: expect.any(String), meta: { location: expect.any(String) } },
      },
      `
      HTTP/1.1 201 Created
      Content-Type: application/scim+json
      Location: Any<String>

      {
        "active": true,
        "externalId": "spgb",
        "id": Any<String>,
        "locale": "nl_NL",
        "meta": {
          "created": "2000-01-01T00:00:00.000Z",
          "lastModified": "2000-01-01T00:00:00.000Z",
          "location": Any<String>,
          "resourceType": "User",
        },
        "name": {
          "formatted": "Spongebob Squarepants",
        },
        "schemas": [
          "urn:ietf:params:scim:schemas:core:2.0:User",
          "urn:ietf:params:scim:schemas:extension:enterprise:2.0:User",
        ],
        "timezone": "Etc/UTC",
        "userName": "spongebob@krustykrab.example",
      }
    `,
    );
    const location = `http://localhost/api/apps/${app.id}/scim/Users/${response.data.id}`;
    expect(response.headers.location).toBe(location);
    expect(response.data.meta.location).toBe(location);

    const { AppMember } = await getAppDB(app.id);
    const member = await AppMember.findByPk(response.data.id);
    expect(member).toMatchObject({
      email: 'spongebob@krustykrab.example',
      locale: 'nl_NL',
      name: 'Spongebob Squarepants',
      roles: ['User'],
      scimActive: true,
      scimExternalId: 'spgb',
      timezone: 'Etc/UTC',
    });
  });

  it('should throw an error when app has no roles', async () => {
    await app.update({ definition: {} });

    const response = await request.post(`/api/apps/${app.id}/scim/Users`, {
      schemas: ['urn:ietf:params:scim:schemas:core:2.0:User'],
      externalId: 'spgb',
      userName: 'spongebob@krustykrab.example',
      active: true,
    });

    expect(response.status).toBe(503);
    expect(response.data).toStrictEqual({
      detail:
        'App does not have a security definition in place to handle SCIM users. See SCIM documentation for more info.',
      schemas: ['urn:ietf:params:scim:api:messages:2.0:Error'],
      status: '503',
    });
  });

  it('should accept partial data', async () => {
    const response = await request.post(`/api/apps/${app.id}/scim/Users`, {
      sChEmAs: ['urn:ietf:params:scim:schemas:core:2.0:User'],
      uSeRnAmE: 'spongebob@krustykrab.example',
      eXtErNaLiD: 'spgb',
      active: true,
    });

    expect(response.status).toBe(201);
    const { AppMember } = await getAppDB(app.id);
    const member = await AppMember.findByPk(response.data.id);
    expect(member).toMatchObject({
      email: 'spongebob@krustykrab.example',
      roles: ['User'],
      scimActive: true,
      scimExternalId: 'spgb',
    });
  });

  it('should create a group matching the manager id', async () => {
    const managerId = randomUUID();

    const response = await request.post(`/api/apps/${app.id}/scim/Users`, {
      sChEmAs: [
        'urn:ietf:params:scim:schemas:core:2.0:User',
        'urn:ietf:params:scim:schemas:extension:enterprise:2.0:User',
      ],
      uSeRnAmE: 'spongebob@krustykrab.example',
      eXtErNaLiD: 'spgb',
      active: true,
      'urn:ietf:params:scim:schemas:extension:enterprise:2.0:User': {
        mAnAgEr: managerId,
      },
    });

    expect(response.status).toBe(201);
    expect(
      response.data['urn:ietf:params:scim:schemas:extension:enterprise:2.0:User'],
    ).toStrictEqual({ manager: { value: managerId } });
    const { Group, GroupMember } = await getAppDB(app.id);
    const groupMembers = await GroupMember.findAll({ include: [Group] });
    expect(groupMembers).toMatchObject([
      { AppMemberId: response.data.id, Group: { name: managerId }, role: 'member' },
    ]);
  });

  it('should create a group for a manager id that is not an app member id', async () => {
    const response = await request.post(`/api/apps/${app.id}/scim/Users`, {
      schemas: [
        'urn:ietf:params:scim:schemas:core:2.0:User',
        'urn:ietf:params:scim:schemas:extension:enterprise:2.0:User',
      ],
      userName: 'spongebob@krustykrab.example',
      externalId: 'spgb',
      active: true,
      'urn:ietf:params:scim:schemas:extension:enterprise:2.0:User': { manager: 'ptrk' },
    });

    expect(response.status).toBe(201);
    const { Group, GroupMember } = await getAppDB(app.id);
    const groupMembers = await GroupMember.findAll({ include: [Group] });
    expect(groupMembers).toMatchObject([
      { AppMemberId: response.data.id, Group: { name: 'ptrk' }, role: 'member' },
    ]);
  });

  it('should add members to an existing group matching the manager id', async () => {
    const { AppMember, Group, GroupMember } = await getAppDB(app.id);
    const manager = await AppMember.create({ email: 'krabs@krustykrab.example', role: 'User' });
    const group = await Group.create({ name: manager.id });
    await GroupMember.create({ GroupId: group.id, AppMemberId: manager.id, role: 'manager' });

    const response = await request.post(`/api/apps/${app.id}/scim/Users`, {
      sChEmAs: [
        'urn:ietf:params:scim:schemas:core:2.0:User',
        'urn:ietf:params:scim:schemas:extension:enterprise:2.0:User',
      ],
      uSeRnAmE: 'spongebob@krustykrab.example',
      eXtErNaLiD: 'spgb',
      active: true,
      'urn:ietf:params:scim:schemas:extension:enterprise:2.0:User': {
        mAnAgEr: manager.id,
      },
    });

    expect(response.status).toBe(201);
    const groupMembers = await GroupMember.findAll({
      attributes: ['AppMemberId', 'GroupId', 'role'],
      order: [['role', 'ASC']],
      raw: true,
    });
    expect(groupMembers).toStrictEqual([
      { AppMemberId: manager.id, GroupId: group.id, role: 'manager' },
      { AppMemberId: response.data.id, GroupId: group.id, role: 'member' },
    ]);
  });

  // The manager value is the id of the manager's SCIM user (RFC 7643 section 4.3).
  it('should make an existing manager the manager of a new group', async () => {
    const { AppMember, Group, GroupMember } = await getAppDB(app.id);
    const manager = await AppMember.create({ email: 'krabs@krustykrab.example', role: 'User' });

    const response = await request.post(`/api/apps/${app.id}/scim/Users`, {
      sChEmAs: [
        'urn:ietf:params:scim:schemas:core:2.0:User',
        'urn:ietf:params:scim:schemas:extension:enterprise:2.0:User',
      ],
      uSeRnAmE: 'spongebob@krustykrab.example',
      eXtErNaLiD: 'spgb',
      active: true,
      'urn:ietf:params:scim:schemas:extension:enterprise:2.0:User': {
        mAnAgEr: manager.id,
      },
    });

    expect(response.status).toBe(201);
    const groupMembers = await GroupMember.findAll({ include: [Group], order: [['role', 'ASC']] });
    expect(groupMembers).toMatchObject([
      { AppMemberId: manager.id, Group: { name: manager.id }, role: 'manager' },
      { AppMemberId: response.data.id, Group: { name: manager.id }, role: 'member' },
    ]);
  });
});
