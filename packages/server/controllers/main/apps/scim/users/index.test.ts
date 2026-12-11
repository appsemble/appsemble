import { randomUUID } from 'node:crypto';

import { request, setTestApp } from 'axios-test-instance';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { setArgv } from '../../../../../index.js';
import { App, getAppDB, Organization } from '../../../../../models/index.js';
import { type ScimUser } from '../../../../../types/index.js';
import { argv } from '../../../../../utils/argv.js';
import { createServer } from '../../../../../utils/createServer.js';
import { encrypt } from '../../../../../utils/crypto.js';
import { authorizeScim } from '../../../../../utils/test/authorization.js';

let app: App;

describe('scim users', () => {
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

  async function setManager(appMemberId: string, managerId: string): Promise<ScimUser> {
    const response = await request.patch<ScimUser>(
      `/api/apps/${app.id}/scim/Users/${appMemberId}`,
      {
        schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'],
        Operations: [
          {
            op: 'add',
            path: 'urn:ietf:params:scim:schemas:extension:enterprise:2.0:User:manager',
            value: managerId,
          },
        ],
      },
    );
    expect(response.status).toBe(200);
    return response.data;
  }

  it("should create a group if the user contains a manager ID of a group that doesn't exist yet", async () => {
    const { AppMember, Group, GroupMember } = await getAppDB(app.id);
    const member = await AppMember.create({ email: 'user@example.com', role: 'User' });
    const managerId = randomUUID();

    await setManager(member.id, managerId);

    const groupMembers = await GroupMember.findAll({ include: [Group] });
    expect(groupMembers).toMatchObject([
      { AppMemberId: member.id, Group: { name: managerId }, role: 'member' },
    ]);
  });

  it('should create a group for a manager ID that is not an app member ID', async () => {
    const { AppMember, Group, GroupMember } = await getAppDB(app.id);
    const member = await AppMember.create({ email: 'user@example.com', role: 'User' });

    await setManager(member.id, 'ptrk');

    const groupMembers = await GroupMember.findAll({ include: [Group] });
    expect(groupMembers).toMatchObject([
      { AppMemberId: member.id, Group: { name: 'ptrk' }, role: 'member' },
    ]);
  });

  it('should add member to an existing group if the user contains a manager ID of a group that already exists', async () => {
    const { AppMember, Group, GroupMember } = await getAppDB(app.id);
    const manager = await AppMember.create({ email: 'user1@example.com', role: 'User' });
    const member = await AppMember.create({ email: 'user2@example.com', role: 'User' });
    const group = await Group.create({ name: manager.id });
    await GroupMember.create({ GroupId: group.id, AppMemberId: manager.id, role: 'manager' });

    await setManager(member.id, manager.id);

    const groupMembers = await GroupMember.findAll({
      attributes: ['AppMemberId', 'GroupId', 'role'],
      order: [['role', 'ASC']],
      raw: true,
    });
    expect(groupMembers).toStrictEqual([
      { AppMemberId: manager.id, GroupId: group.id, role: 'manager' },
      { AppMemberId: member.id, GroupId: group.id, role: 'member' },
    ]);
  });

  it('should assign existing manager to new group as manager', async () => {
    const { AppMember, Group, GroupMember } = await getAppDB(app.id);
    const member = await AppMember.create({ email: 'user1@example.com', role: 'User' });
    const manager = await AppMember.create({ email: 'user2@example.com', role: 'User' });

    await setManager(member.id, manager.id);

    const groupMembers = await GroupMember.findAll({ include: [Group], order: [['role', 'ASC']] });
    expect(groupMembers).toMatchObject([
      { AppMemberId: manager.id, Group: { name: manager.id }, role: 'manager' },
      { AppMemberId: member.id, Group: { name: manager.id }, role: 'member' },
    ]);
  });

  it('should move a user to the group of their new manager', async () => {
    const { AppMember, Group, GroupMember } = await getAppDB(app.id);
    const member = await AppMember.create({ email: 'user1@example.com', role: 'User' });
    const oldManager = await AppMember.create({ email: 'user2@example.com', role: 'User' });
    const newManager = await AppMember.create({ email: 'user3@example.com', role: 'User' });
    await setManager(member.id, oldManager.id);

    const user = await setManager(member.id, newManager.id);

    expect(user['urn:ietf:params:scim:schemas:extension:enterprise:2.0:User']).toStrictEqual({
      manager: { value: newManager.id },
    });
    const groupMembers = await GroupMember.findAll({
      where: { AppMemberId: member.id },
      include: [Group],
    });
    expect(groupMembers).toMatchObject([{ Group: { name: newManager.id }, role: 'member' }]);
  });

  it('should keep a user in the group of their manager when the manager is set again', async () => {
    const { AppMember, Group, GroupMember } = await getAppDB(app.id);
    const member = await AppMember.create({ email: 'user1@example.com', role: 'User' });
    const manager = await AppMember.create({ email: 'user2@example.com', role: 'User' });
    await setManager(member.id, manager.id);

    await setManager(member.id, manager.id);

    const groupMembers = await GroupMember.findAll({
      where: { AppMemberId: member.id },
      include: [Group],
    });
    expect(groupMembers).toMatchObject([{ Group: { name: manager.id }, role: 'member' }]);
  });

  it('should keep the team of a manager whose manager changes', async () => {
    const { AppMember, Group, GroupMember } = await getAppDB(app.id);
    const member = await AppMember.create({ email: 'user1@example.com', role: 'User' });
    const report = await AppMember.create({ email: 'user2@example.com', role: 'User' });
    const manager = await AppMember.create({ email: 'user3@example.com', role: 'User' });
    await setManager(report.id, member.id);

    await setManager(member.id, manager.id);

    const groupMembers = await GroupMember.findAll({
      where: { AppMemberId: member.id },
      include: [Group],
      order: [['role', 'ASC']],
    });
    expect(groupMembers).toMatchObject([
      { Group: { name: member.id }, role: 'manager' },
      { Group: { name: manager.id }, role: 'member' },
    ]);
  });
});
