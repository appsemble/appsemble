import { createFixtureStream, createFormData } from '@appsemble/node-utils';
import { PredefinedOrganizationRole } from '@appsemble/types';
import { request, setTestApp } from 'axios-test-instance';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  AppCollection,
  Organization,
  OrganizationMember,
  type User,
} from '../../../../models/index.js';
import { type Argv, setArgv } from '../../../../utils/argv.js';
import { createServer } from '../../../../utils/createServer.js';
import { authorizeStudio, createTestUser } from '../../../../utils/test/authorization.js';

let organization: Organization;
let user: User;
const argv: Partial<Argv> = { host: 'http://localhost', secret: 'test', aesSecret: 'test' };

describe('createOrganizationAppCollection', () => {
  beforeAll(async () => {
    setArgv(argv);
    const server = await createServer({});
    await setTestApp(server);
  });

  beforeEach(async () => {
    vi.useRealTimers();
    user = await createTestUser();
    organization = await Organization.create({
      id: 'testorganization',
      name: 'Test Organization',
    });
    await OrganizationMember.create({
      OrganizationId: organization.id,
      UserId: user.id,
      role: PredefinedOrganizationRole.Owner,
    });
  });

  it('should create a new app collection', async () => {
    authorizeStudio(user);
    const response = await request.post(
      `/api/organizations/${organization.id}/app-collections`,
      createFormData({
        name: 'Test Collection',
        visibility: 'public',
        expertName: 'Expert van den Expert',
        expertDescription: 'I’m an expert, trust me.',
        expertProfileImage: createFixtureStream('tux.png'),
        headerImage: createFixtureStream('standing.png'),
      }),
    );
    expect(response.status).toBe(201);
    expect(response.data).toStrictEqual({
      id: expect.any(Number),
      name: 'Test Collection',
      $expert: {
        name: 'Expert van den Expert',
        description: 'I’m an expert, trust me.',
        profileImage: `/api/app-collections/${response.data.id}/expert/profile-image`,
      },
      headerImage: `/api/app-collections/${response.data.id}/header-image`,
      OrganizationId: organization.id,
      OrganizationName: organization.name,
      visibility: 'public',
      domain: null,
      $created: expect.any(String),
      $updated: expect.any(String),
    });

    const collection = await AppCollection.findByPk(response.data.id);
    expect(collection).not.toBeNull();
  });

  it('should not allow a user to create a collection without permission', async () => {
    const response = await request.post(
      `/api/organizations/${organization.id}/app-collections`,
      createFormData({
        name: 'Test Collection',
        visibility: 'public',
        expertName: 'Expert van den Expert',
        expertDescription: 'I’m an expert, trust me.',
        expertProfileImage: createFixtureStream('tux.png'),
        headerImage: createFixtureStream('standing.png'),
      }),
    );
    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 401 Unauthorized
      Content-Type: text/plain; charset=utf-8

      Unauthorized
    `);

    const unprivilegedUser = await createTestUser('nobody@example.com');
    authorizeStudio(unprivilegedUser);

    const response2 = await request.post(
      `/api/organizations/${organization.id}/app-collections`,
      createFormData({
        name: 'Test Collection',
        visibility: 'public',
        expertName: 'Expert van den Expert',
        expertDescription: 'I’m an expert, trust me.',
        expertProfileImage: createFixtureStream('tux.png'),
        headerImage: createFixtureStream('standing.png'),
      }),
    );
    expect(response2).toMatchInlineSnapshot(`
      HTTP/1.1 403 Forbidden
      Content-Type: application/json; charset=utf-8

      {
        "error": "Forbidden",
        "message": "User is not a member of this organization.",
        "statusCode": 403,
      }
    `);
  });

  it.each(['expertProfileImage', 'headerImage'])(
    'should refuse a collection whose %s is not an image',
    async (field) => {
      const formData = createFormData({
        name: 'Test Collection',
        expertName: 'Expert van den Expert',
        [field === 'headerImage' ? 'expertProfileImage' : 'headerImage']:
          createFixtureStream('tux.png'),
      });
      formData.append(field, Buffer.from('not an image'), { filename: 'image.png' });

      authorizeStudio(user);
      const response = await request.post(
        `/api/organizations/${organization.id}/app-collections`,
        formData,
      );

      expect(response).toMatchObject({
        status: 400,
        data: { message: 'Image uploads must contain a valid image' },
      });
    },
  );

  it('should refuse an SVG expert profile image sent as PNG', async () => {
    const formData = createFormData({
      name: 'Test Collection',
      expertName: 'Expert van den Expert',
      headerImage: createFixtureStream('tux.png'),
    });
    formData.append(
      'expertProfileImage',
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>'),
      { filename: 'image.png' },
    );

    authorizeStudio(user);
    const response = await request.post(
      `/api/organizations/${organization.id}/app-collections`,
      formData,
    );

    expect(response).toMatchObject({
      status: 400,
      data: { message: 'Image uploads must match their declared MIME type' },
    });
  });

  it('should normalize a domain on create', async () => {
    authorizeStudio(user);
    const response = await request.post(
      `/api/organizations/${organization.id}/app-collections`,
      createFormData({
        name: 'Test Collection',
        visibility: 'public',
        expertName: 'Expert van den Expert',
        expertDescription: "I'm an expert, trust me.",
        expertProfileImage: createFixtureStream('tux.png'),
        headerImage: createFixtureStream('standing.png'),
        domain: 'TeSt.Example.Com',
      }),
    );

    expect(response.status).toBe(201);
    expect(response.data.domain).toBe('test.example.com');
  });

  it('should refuse a domain sent as a file', async () => {
    authorizeStudio(user);
    const formData = createFormData({
      name: 'Test Collection',
      expertName: 'Expert van den Expert',
      expertProfileImage: createFixtureStream('tux.png'),
      headerImage: createFixtureStream('standing.png'),
    });
    formData.append('domain', 'example.com', { filename: 'domain.txt' });

    const response = await request.post(
      `/api/organizations/${organization.id}/app-collections`,
      formData,
    );

    expect(response).toMatchObject({
      status: 400,
      data: {
        errors: [{ message: 'must be sent as text, not as a file', property: 'instance.domain' }],
      },
    });
  });

  it('should reject duplicate domain on create', async () => {
    authorizeStudio(user);

    await request.post(
      `/api/organizations/${organization.id}/app-collections`,
      createFormData({
        name: 'First Collection',
        visibility: 'public',
        expertName: 'Expert van den Expert',
        expertDescription: "I'm an expert, trust me.",
        expertProfileImage: createFixtureStream('tux.png'),
        headerImage: createFixtureStream('standing.png'),
        domain: 'example.test',
      }),
    );

    const response = await request.post(
      `/api/organizations/${organization.id}/app-collections`,
      createFormData({
        name: 'Second Collection',
        visibility: 'public',
        expertName: 'Expert van den Expert',
        expertDescription: "I'm an expert, trust me.",
        expertProfileImage: createFixtureStream('tux.png'),
        headerImage: createFixtureStream('standing.png'),
        domain: 'EXAMPLE.TEST',
      }),
    );

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 409 Conflict
      Content-Type: application/json; charset=utf-8

      {
        "error": "Conflict",
        "message": "Another app collection with domain 'example.test' already exists.",
        "statusCode": 409,
      }
    `);
  });
});
