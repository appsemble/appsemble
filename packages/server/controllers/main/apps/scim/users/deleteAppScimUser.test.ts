import { request, setTestApp } from 'axios-test-instance';
import { beforeAll, describe, expect, it } from 'vitest';

import { setArgv } from '../../../../../index.js';
import { App, getAppDB, Organization } from '../../../../../models/index.js';
import { argv } from '../../../../../utils/argv.js';
import { createServer } from '../../../../../utils/createServer.js';
import { encrypt } from '../../../../../utils/crypto.js';
import { authorizeAppMember, authorizeScim } from '../../../../../utils/test/authorization.js';

describe('deleteAppScimUser', () => {
  beforeAll(async () => {
    setArgv({ host: 'http://localhost', secret: 'test', aesSecret: 'test' });
    const server = await createServer();
    await setTestApp(server);
  });

  it('should keep the resources the app member edited', async () => {
    const organization = await Organization.create({ id: 'testorganization' });
    const app = await App.create({
      definition: {
        name: 'Test App',
        defaultPage: 'Test Page',
        security: {
          default: { role: 'User', policy: 'everyone' },
          roles: {
            User: {
              permissions: ['$resource:note:create', '$resource:note:get', '$resource:note:update'],
            },
          },
        },
        resources: {
          note: { schema: { type: 'object', properties: { title: { type: 'string' } } } },
        },
      },
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
      scimEnabled: true,
      scimToken: encrypt('test', argv.aesSecret),
    });
    const { AppMember } = await getAppDB(app.id);
    const author = await AppMember.create({ email: 'author@example.com', role: 'User' });
    const editor = await AppMember.create({ email: 'editor@example.com', role: 'User' });
    authorizeAppMember(app, author);
    const {
      data: { id },
    } = await request.post(`/api/apps/${app.id}/resources/note`, { title: 'Created' });
    authorizeAppMember(app, editor);
    await request.put(`/api/apps/${app.id}/resources/note/${id}`, { title: 'Edited' });

    authorizeScim('test');
    const response = await request.delete(`/api/apps/${app.id}/scim/Users/${editor.id}`);

    expect(response.status).toBe(204);
    authorizeAppMember(app, author);
    const resource = await request.get(`/api/apps/${app.id}/resources/note/${id}`);
    expect(resource).toMatchObject({
      status: 200,
      data: { id, title: 'Edited', $author: { id: author.id } },
    });
    expect(resource.data).not.toHaveProperty('$editor');
  });
});
