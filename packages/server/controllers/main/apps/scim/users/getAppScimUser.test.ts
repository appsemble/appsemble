import { request, setTestApp } from 'axios-test-instance';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { setArgv } from '../../../../../index.js';
import { App, getAppDB, Organization } from '../../../../../models/index.js';
import { argv } from '../../../../../utils/argv.js';
import { createServer } from '../../../../../utils/createServer.js';
import { encrypt } from '../../../../../utils/crypto.js';
import { authorizeScim } from '../../../../../utils/test/authorization.js';

let app: App;

describe('getAppScimUser', () => {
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

  it('should return a SCIM user', async () => {
    const { AppMember } = await getAppDB(app.id);
    const member = await AppMember.create({
      email: 'user@example.com',
      role: 'User',
      timezone: 'Europe/Amsterdam',
    });

    const response = await request.get(`/api/apps/${app.id}/scim/Users/${member.id}`);

    expect(response).toMatchInlineSnapshot(
      { data: { id: expect.any(String), meta: { location: expect.any(String) } } },
      `
      HTTP/1.1 200 OK
      Content-Type: application/scim+json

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
      }
    `,
    );
    expect(response.data.id).toBe(member.id);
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

    const response = await request.get(`/api/apps/${app.id}/scim/Users/${member.id}`);

    expect(response).toMatchInlineSnapshot(
      { data: { id: expect.any(String), meta: { location: expect.any(String) } } },
      `
      HTTP/1.1 200 OK
      Content-Type: application/scim+json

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
      }
    `,
    );
    expect(response.data.id).toBe(member.id);
  });

  it('should not report a manager as their own manager', async () => {
    const { AppMember, Group, GroupMember } = await getAppDB(app.id);
    const manager = await AppMember.create({ email: 'krabs@krustykrab.example', role: 'User' });
    const group = await Group.create({ name: manager.id });
    await GroupMember.create({ GroupId: group.id, AppMemberId: manager.id, role: 'manager' });

    const response = await request.get(`/api/apps/${app.id}/scim/Users/${manager.id}`);

    expect(response.status).toBe(200);
    expect(
      response.data['urn:ietf:params:scim:schemas:extension:enterprise:2.0:User'],
    ).toBeUndefined();
  });
});
