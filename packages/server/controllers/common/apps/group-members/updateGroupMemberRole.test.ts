import { PredefinedAppRole } from '@appsemble/lang-sdk';
import { request, setTestApp } from 'axios-test-instance';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { App, getAppDB, Organization } from '../../../../models/index.js';
import { setArgv } from '../../../../utils/argv.js';
import { createServer } from '../../../../utils/createServer.js';
import { authorizeAppMember } from '../../../../utils/test/authorization.js';

let app: App;

describe('updateGroupMemberRole', () => {
  beforeAll(async () => {
    setArgv({ host: 'http://localhost', secret: 'test' });
    const server = await createServer();
    await setTestApp(server);
  });

  beforeEach(async () => {
    const organization = await Organization.create({
      id: 'testorganization',
      name: 'Test Organization',
    });
    app = await App.create({
      definition: {
        name: 'Test App',
        defaultPage: 'Test Page',
        security: {
          default: { role: 'Reader', policy: 'everyone' },
          roles: { Reader: {}, Editor: {} },
        },
      },
      path: 'test-app',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
    });
  });

  it('should allow a manager of a group to change the role of a member of that group', async () => {
    const { AppMember, Group, GroupMember } = await getAppDB(app.id);
    const group = await Group.create({ name: 'A' });
    const groupManager = await AppMember.create({ email: 'manager@example.com', role: 'Reader' });
    await GroupMember.create({
      AppMemberId: groupManager.id,
      GroupId: group.id,
      role: PredefinedAppRole.GroupMembersManager,
    });
    const appMember = await AppMember.create({ email: 'member@example.com', role: 'Reader' });
    const groupMember = await GroupMember.create({
      AppMemberId: appMember.id,
      GroupId: group.id,
      role: 'Reader',
    });
    authorizeAppMember(app, groupManager);

    const response = await request.put(
      `/api/apps/${app.id}/group-members/${groupMember.id}/role?selectedGroupId=${group.id}`,
      { role: 'Editor' },
    );

    expect(response.status).toBe(200);
    await groupMember.reload();
    expect(groupMember.role).toBe('Editor');
  });

  it('should not allow a manager of one group to change the role of a member of another group', async () => {
    const { AppMember, Group, GroupMember } = await getAppDB(app.id);
    const groupA = await Group.create({ name: 'A' });
    const groupB = await Group.create({ name: 'B' });
    const groupManager = await AppMember.create({ email: 'manager@example.com', role: 'Reader' });
    await GroupMember.create({
      AppMemberId: groupManager.id,
      GroupId: groupA.id,
      role: PredefinedAppRole.GroupMembersManager,
    });
    const appMember = await AppMember.create({ email: 'member@example.com', role: 'Reader' });
    const groupMember = await GroupMember.create({
      AppMemberId: appMember.id,
      GroupId: groupB.id,
      role: 'Reader',
    });
    authorizeAppMember(app, groupManager);

    const response = await request.put(
      `/api/apps/${app.id}/group-members/${groupMember.id}/role?selectedGroupId=${groupA.id}`,
      { role: 'Editor' },
    );

    expect(response.status).toBe(403);
    await groupMember.reload();
    expect(groupMember.role).toBe('Reader');
  });
});
