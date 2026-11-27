import { PredefinedOrganizationRole } from '@appsemble/types';
import { request, setTestApp } from 'axios-test-instance';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  App,
  Organization,
  OrganizationAppSetting,
  OrganizationMember,
  type User,
} from '../../../models/index.js';
import { setArgv } from '../../../utils/argv.js';
import { createServer } from '../../../utils/createServer.js';
import { encrypt } from '../../../utils/crypto.js';
import { authorizeStudio, createTestUser } from '../../../utils/test/authorization.js';

let app: App;
let user: User;

describe('deleteAppEmailSettings', () => {
  beforeAll(async () => {
    setArgv({ host: 'http://localhost', secret: 'test', aesSecret: 'testSecret' });
    await setTestApp(await createServer());
  });

  beforeEach(async () => {
    user = await createTestUser();
    const organization = await Organization.create({ id: 'testorganization' });
    await OrganizationMember.create({
      OrganizationId: organization.id,
      UserId: user.id,
      role: PredefinedOrganizationRole.Maintainer,
    });
    app = await App.create({
      definition: { name: 'Test App', defaultPage: 'Test Page' },
      path: 'test-app',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
      emailName: 'Test App',
      emailHost: 'smtp.example.com',
      emailUser: 'app@example.com',
      emailPassword: encrypt('password', 'testSecret'),
      emailPort: 465,
      emailSecure: true,
    });
  });

  it('should remove the app’s own SMTP connection', async () => {
    authorizeStudio(user);
    const response = await request.delete(`/api/apps/${app.id}/email`);
    const { data } = await request.get(`/api/apps/${app.id}/email`);

    expect(response.status).toBe(204);
    expect(data).toMatchObject({
      emailName: 'Test App',
      emailHost: null,
      emailUser: null,
      emailPassword: false,
      emailPort: 587,
      emailSecure: true,
    });
  });

  it('should keep the app’s own SMTP connection while its organization locks its own', async () => {
    await OrganizationAppSetting.create({
      OrganizationId: 'testorganization',
      group: 'email',
      value: { host: 'smtp.amsterdam.example', port: 587, secure: false, from: 'apps@example.com' },
      locked: true,
    });

    authorizeStudio(user);
    const response = await request.delete(`/api/apps/${app.id}/email`);
    await app.reload();

    expect(response.status).toBe(403);
    expect(app.emailHost).toBe('smtp.example.com');
  });

  it('should require permission to update the app settings', async () => {
    await OrganizationMember.update(
      { role: PredefinedOrganizationRole.AppTranslator },
      { where: { UserId: user.id } },
    );

    authorizeStudio(user);
    const response = await request.delete(`/api/apps/${app.id}/email`);
    await app.reload();

    expect(response.status).toBe(403);
    expect(app.emailHost).toBe('smtp.example.com');
  });
});
