import { randomUUID } from 'node:crypto';

import { request, setTestApp } from 'axios-test-instance';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { setArgv } from '../../../../../index.js';
import { App, getAppDB, Organization } from '../../../../../models/index.js';
import { argv } from '../../../../../utils/argv.js';
import { createServer } from '../../../../../utils/createServer.js';
import { encrypt } from '../../../../../utils/crypto.js';
import { authorizeScim } from '../../../../../utils/test/authorization.js';

let app: App;

describe('patchAppScimUser', () => {
  beforeAll(async () => {
    setArgv({ host: 'http://localhost', secret: 'test', aesSecret: 'test' });
    const server = await createServer();
    request.defaults.headers['content-type'] = 'application/scim+json';
    await setTestApp(server);
  });

  beforeEach(async () => {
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

  it('should replace a bulk value', async () => {
    const { AppMember } = await getAppDB(app.id);
    const member = await AppMember.create({ email: 'user@example.com', role: 'User' });

    const response = await request.patch(`/api/apps/${app.id}/scim/Users/${member.id}`, {
      schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'],
      Operations: [
        {
          op: 'replace',
          value: {
            ExTeRnAlId: 'ptrk',
            UsErNaMe: 'patrick@krustykrab.example',
            'NaMe.FoRmAtTeD': 'Patrick Star',
            TiMeZoNe: 'Etc/UTC',
            locale: 'nl_NL',
            active: true,
          },
        },
      ],
    });

    expect(response.status).toBe(200);
    expect(response.data).toMatchObject({
      active: true,
      externalId: 'ptrk',
      id: member.id,
      locale: 'nl_NL',
      name: { formatted: 'Patrick Star' },
      timezone: 'Etc/UTC',
      userName: 'patrick@krustykrab.example',
    });
    await member.reload();
    expect(member).toMatchObject({
      email: 'patrick@krustykrab.example',
      locale: 'nl_NL',
      name: 'Patrick Star',
      scimActive: true,
      scimExternalId: 'ptrk',
      timezone: 'Etc/UTC',
    });
  });

  it('should replace separate operations', async () => {
    const { AppMember } = await getAppDB(app.id);
    const member = await AppMember.create({
      email: 'user@example.com',
      role: 'User',
      scimActive: true,
    });

    const response = await request.patch(`/api/apps/${app.id}/scim/Users/${member.id}`, {
      schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'],
      Operations: [
        { op: 'replace', path: 'ExTeRnAlId', value: 'ptrk' },
        { op: 'replace', path: 'UsErNaMe', value: 'patrick@krustykrab.example' },
        { op: 'replace', path: 'NaMe.FoRmAtTeD', value: 'Patrick Star' },
        { op: 'replace', path: 'TiMeZoNe', value: 'Etc/UTC' },
        { op: 'replace', path: 'locale', value: 'nl_NL' },
        { op: 'replace', path: 'active', value: false },
      ],
    });

    expect(response.status).toBe(200);
    expect(response.data).toMatchObject({
      active: false,
      externalId: 'ptrk',
      id: member.id,
      locale: 'nl_NL',
      name: { formatted: 'Patrick Star' },
      timezone: 'Etc/UTC',
      userName: 'patrick@krustykrab.example',
    });
    await member.reload();
    expect(member).toMatchObject({
      email: 'patrick@krustykrab.example',
      locale: 'nl_NL',
      name: 'Patrick Star',
      scimActive: false,
      scimExternalId: 'ptrk',
      timezone: 'Etc/UTC',
    });
  });

  // Microsoft Entra ID sends `active` as a string unless the SCIM compliant flag is enabled.
  it.each([
    { value: 'False', scimActive: false },
    { value: 'True', scimActive: true },
  ])('should set active to the string $value', async ({ scimActive, value }) => {
    const { AppMember } = await getAppDB(app.id);
    const member = await AppMember.create({
      email: 'user@example.com',
      role: 'User',
      scimActive: !scimActive,
    });

    const response = await request.patch(`/api/apps/${app.id}/scim/Users/${member.id}`, {
      schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'],
      Operations: [{ op: 'Replace', path: 'active', value }],
    });

    expect(response.status).toBe(200);
    await member.reload();
    expect(member.scimActive).toBe(scimActive);
  });

  it('should reject a boolean value for a string attribute', async () => {
    const { AppMember } = await getAppDB(app.id);
    const member = await AppMember.create({ email: 'user@example.com', role: 'User' });

    const response = await request.patch(`/api/apps/${app.id}/scim/Users/${member.id}`, {
      schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'],
      Operations: [{ op: 'replace', path: 'userName', value: false }],
    });

    expect(response.status).toBe(400);
    await member.reload();
    expect(member.email).toBe('user@example.com');
  });

  // RFC 7643 section 4.3 defines the manager as a complex attribute.
  it('should set the manager from a complex value', async () => {
    const { AppMember, Group, GroupMember } = await getAppDB(app.id);
    const member = await AppMember.create({ email: 'user@example.com', role: 'User' });
    const manager = await AppMember.create({ email: 'krabs@krustykrab.example', role: 'User' });

    const response = await request.patch(`/api/apps/${app.id}/scim/Users/${member.id}`, {
      schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'],
      Operations: [
        {
          op: 'replace',
          path: 'urn:ietf:params:scim:schemas:extension:enterprise:2.0:User:manager',
          value: { value: manager.id },
        },
      ],
    });

    expect(response.status).toBe(200);
    const groupMembers = await GroupMember.findAll({ include: [Group], order: [['role', 'ASC']] });
    expect(groupMembers).toMatchObject([
      { AppMemberId: manager.id, Group: { name: manager.id }, role: 'manager' },
      { AppMemberId: member.id, Group: { name: manager.id }, role: 'member' },
    ]);
  });

  it('should remove attributes', async () => {
    const { AppMember, Group, GroupMember } = await getAppDB(app.id);
    const member = await AppMember.create({
      email: 'patrick@krustykrab.example',
      role: 'User',
      name: 'Patrick Star',
      locale: 'nl_NL',
      timezone: 'Etc/UTC',
    });
    const group = await Group.create({ name: randomUUID() });
    await GroupMember.create({ GroupId: group.id, AppMemberId: member.id, role: 'member' });

    const response = await request.patch(`/api/apps/${app.id}/scim/Users/${member.id}`, {
      schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'],
      Operations: [
        { op: 'Remove', path: 'name.formatted' },
        { op: 'Remove', path: 'locale' },
        { op: 'Remove', path: 'timezone' },
        {
          op: 'Remove',
          path: 'urn:ietf:params:scim:schemas:extension:enterprise:2.0:User:manager',
        },
      ],
    });

    expect(response.status).toBe(200);
    await member.reload();
    expect(member).toMatchObject({ name: null, locale: null, timezone: null });
    expect(await GroupMember.count({ where: { AppMemberId: member.id } })).toBe(0);
  });

  it.each([
    { description: 'a required attribute', operation: { op: 'remove', path: 'userName' } },
    { description: 'without a path', operation: { op: 'remove' } },
  ])('should reject removing $description', async ({ operation }) => {
    const { AppMember } = await getAppDB(app.id);
    const member = await AppMember.create({ email: 'user@example.com', role: 'User' });

    const response = await request.patch(`/api/apps/${app.id}/scim/Users/${member.id}`, {
      schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'],
      Operations: [operation],
    });

    expect(response.status).toBe(400);
    await member.reload();
    expect(member.email).toBe('user@example.com');
  });

  it('should answer an unknown path with a SCIM error', async () => {
    const { AppMember } = await getAppDB(app.id);
    const member = await AppMember.create({ email: 'user@example.com', role: 'User' });

    const response = await request.patch(`/api/apps/${app.id}/scim/Users/${member.id}`, {
      schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'],
      Operations: [{ op: 'replace', path: 'nickName', value: 'Pat' }],
    });

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 400 Bad Request
      Content-Type: application/scim+json

      {
        "detail": "Unknown path: nickName",
        "schemas": [
          "urn:ietf:params:scim:api:messages:2.0:Error",
        ],
        "status": "400",
      }
    `);
  });
});
