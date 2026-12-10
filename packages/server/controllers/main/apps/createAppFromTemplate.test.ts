import { getAppAssetLocation, getS3FileBuffer, uploadS3File } from '@appsemble/node-utils';
import {
  type AppConfigEntry,
  type AppMessages as AppMessagesType,
  type App as AppType,
  SubscriptionPlanType,
} from '@appsemble/types';
import { request, setTestApp } from 'axios-test-instance';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { parse, stringify } from 'yaml';

import {
  App,
  AppBuildSnapshot,
  AppMessages,
  AppSnapshot,
  getAppDB,
  Organization,
  OrganizationMember,
  OrganizationSubscription,
} from '../../../models/index.js';
import { setArgv } from '../../../utils/argv.js';
import { createAppPasswordToken } from '../../../utils/app.js';
import { createServer } from '../../../utils/createServer.js';
import { resourcePartitionName } from '../../../utils/resourcePartition.js';
import { getResourceUniqueIndexName } from '../../../utils/resourceUniqueIndexes.js';
import { authorizeStudio, createTestUser } from '../../../utils/test/authorization.js';

let templates: App[];

describe('createAppFromTemplate', () => {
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
    const user = await createTestUser();
    const organization = await Organization.create({
      id: 'testorganization',
      name: 'Test Organization',
    });
    await Organization.create({
      id: 'test-organization-2',
      name: 'Test Organization 2',
    });
    await OrganizationMember.create({
      OrganizationId: organization.id,
      UserId: user.id,
      role: 'Maintainer',
    });

    // Ensure formatting is preserved.
    const yaml1 =
      "'name': Test Template\n'description': Description\n\n# comment\n\npages: []\n\n\n";
    const yaml2 =
      '"name": Test App 2\ndescription: Description\n\n# comment\n\npages: [{name: Test Page, blocks: []}]\n\n\n';

    const template = {
      path: 'test-template',
      template: true,
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: 'testorganization',
      definition: parse(yaml1),
    } as const;

    const t1 = await App.create(template);
    const t2 = await App.create({
      ...template,
      path: 'test-template-2',
      definition: parse(yaml2),
      coreStyle: '.foo { color: blue; }',
      sharedStyle: '.bar { color: yellow; }',
      resources: {
        test: { schema: { type: 'object', properties: { name: { type: 'string' } } } },
      },
      sslKey: 'sslKey',
      sslCertificate: 'sslCertificate',
      scimEnabled: true,
      scimToken: 'scimToken',
    });
    const t3 = await App.create({
      ...template,
      template: false,
      OrganizationId: 'test-organization-2',
      path: 'test-template-3',
      visibility: 'private',
    });
    const {
      AppBlockStyle,
      AppOAuth2Secret,
      AppSamlSecret,
      AppServiceSecret,
      AppVariable,
      Asset,
      Resource,
    } = await getAppDB(t2.id);
    await Resource.create({ type: 'test', data: { name: 'foo' }, clonable: true });
    await Resource.create({ type: 'test', data: { name: 'bar' } });
    const asset1 = await Asset.create({
      name: 'test-clonable',
      clonable: true,
      sha256: 'hash',
    });
    const asset2 = await Asset.create({ name: 'test' });
    vi.useRealTimers();
    for (const asset of [asset1, asset2]) {
      const { bucket, key } = getAppAssetLocation({ id: t2.id }, asset.id);
      await uploadS3File(bucket, key, Buffer.from('test'));
    }
    await AppMessages.create({
      AppId: t2.id,
      language: 'nl-nl',
      messages: {
        app: {
          name: 'Test app',
          description: 'this is test description',
          'test-page': 'Testpagina',
        },
        messageIds: { test: 'Dit is een testbericht' },
      },
    });
    await AppVariable.create({
      name: 'test',
      value: 'test',
    });
    await AppOAuth2Secret.create({
      name: 'test',
      authorizationUrl: 'authorizationUrl',
      tokenUrl: 'tokenUrl',
      userInfoUrl: 'userInfoUrl',
      remapper: [{ prop: 'name' }],
      clientId: 'clientId',
      clientSecret: 'clientSecret',
      icon: 'icon',
      scope: 'scope',
    });
    await AppSamlSecret.create({
      name: 'test',
      idpCertificate: 'idpCertificate',
      entityId: 'entityId',
      ssoUrl: 'ssoUrl',
      icon: 'icon',
      spPrivateKey: 'spPrivateKey',
      spPublicKey: 'spPublicKey',
      spCertificate: 'spCertificate',
      emailAttribute: 'emailAttribute',
      nameAttribute: 'nameAttribute',
    });
    await AppServiceSecret.create({
      name: 'test',
      urlPatterns: 'urlPatterns',
      authenticationMethod: 'custom-header',
      identifier: 'identifier',
      secret: Buffer.from('secret'),
      tokenUrl: 'tokenUrl',
    });
    await AppBlockStyle.create({
      block: '@appsemble/test',
      style: 'a { color: red; }',
    });

    // Make sure the latest snapshot is used.
    const snapshot1 = await AppSnapshot.create({
      AppId: t1.id,
      UserId: user.id,
      yaml: '',
    });
    vi.useRealTimers();
    vi.useFakeTimers();
    vi.advanceTimersByTime(1000);
    t1.AppSnapshots = [
      snapshot1,
      await AppSnapshot.create({
        AppId: t1.id,
        UserId: user.id,
        yaml: yaml1,
      }),
    ];
    t2.AppSnapshots = [
      await AppSnapshot.create({
        AppId: t2.id,
        UserId: user.id,
        yaml: yaml2,
      }),
    ];
    t3.AppSnapshots = [
      snapshot1,
      await AppSnapshot.create({
        AppId: t3.id,
        UserId: user.id,
        yaml: yaml1,
      }),
    ];

    templates = [t1, t2, t3];
  });

  afterAll(() => {
    vi.useRealTimers();
  });

  it.each([false, true])(
    'should refuse copying protected apps without source access (template: %s)',
    async (template) => {
      await templates[2].update({
        template,
        visibility: 'public',
        showAppDefinition: true,
        password: 'hash',
      });
      authorizeStudio();

      const response = await request.post('/api/app-templates', {
        templateId: templates[2].id,
        organizationId: 'testorganization',
      });

      expect(response.status).toBe(403);
    },
  );

  it.each(['member', 'password'])(
    'should allow copying protected apps with source access (%s)',
    async (access) => {
      const source = templates[access === 'member' ? 0 : 2];
      await source.update({ visibility: 'public', showAppDefinition: true, password: 'hash' });
      authorizeStudio();

      const response = await request.post(
        '/api/app-templates',
        {
          templateId: source.id,
          organizationId: 'testorganization',
        },
        {
          headers:
            access === 'password'
              ? { 'X-Appsemble-Password-Token': createAppPasswordToken(source) }
              : {},
        },
      );

      expect([response.status, response.data.definition]).toStrictEqual([
        201,
        { name: 'Test Template', pages: [] },
      ]);
    },
  );

  it('should create a new app using a template', async () => {
    authorizeStudio();
    const response = await request.post<AppType>('/api/app-templates', {
      templateId: templates[0].id,
      name: 'Test app',
      description: 'This is a test app',
      organizationId: 'testorganization',
    });

    expect(response.status).toBe(201);
    expect(response.data).toStrictEqual(
      expect.objectContaining({
        OrganizationId: 'testorganization',
        definition: {
          description: 'This is a test app',
          name: 'Test app',
          pages: [],
        },
        iconUrl: null,
        id: response.data.id,
        path: 'test-app',
        visibility: 'unlisted',
        yaml: "'name': Test app\n'description': This is a test app\n\n# comment\n\npages: []\n",
      }),
    );

    const latestSnapshot = await AppSnapshot.findOne({
      include: [{ model: AppBuildSnapshot }],
      order: [['created', 'DESC']],
      where: { AppId: response.data.id },
    });

    expect(latestSnapshot?.AppBuildSnapshot?.buildManifestJson).toStrictEqual({
      version: 1,
      blockManifests: [],
    });
  });

  it('should create a new app with example resources', async () => {
    const [, template] = templates;
    vi.useRealTimers();
    authorizeStudio();
    const response = await request.post<AppType>('/api/app-templates', {
      templateId: template.id,
      name: 'Test app',
      description: 'This is a test app',
      organizationId: 'testorganization',
      resources: true,
    });

    const { id } = response.data;
    const { Resource } = await getAppDB(id!);
    const resources = await Resource.findAll({ where: { type: 'test' } });

    expect(resources.map((r) => r.data)).toStrictEqual([{ name: 'foo' }]);
  });

  it('should create unique indexes before cloning clonable resources', async () => {
    const template = await App.create({
      path: 'unique-template',
      template: true,
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: 'testorganization',
      definition: {
        defaultPage: 'People',
        name: 'Unique Template',
        pages: [{ name: 'People', blocks: [] }],
        resources: {
          person: {
            unique: ['email'],
            schema: {
              additionalProperties: false,
              properties: {
                email: { format: 'email', type: 'string' },
              },
              required: ['email'],
              type: 'object',
            },
          },
        },
      },
    });
    await AppSnapshot.create({ AppId: template.id, yaml: stringify(template.definition) });

    const { Resource } = await getAppDB(template.id);
    await Resource.create({ clonable: true, data: { email: 'alice@example.com' }, type: 'person' });

    vi.useRealTimers();
    authorizeStudio();
    const response = await request.post<AppType>('/api/app-templates', {
      templateId: template.id,
      name: 'Unique Template Clone',
      description: 'Clone with unique people',
      organizationId: 'testorganization',
      resources: true,
    });

    expect(response.status).toBe(201);

    const { Resource: ClonedResource, sequelize } = await getAppDB(response.data.id!);
    const resources = await ClonedResource.findAll({ where: { type: 'person' } });
    const indexes = (await sequelize
      .getQueryInterface()
      .showIndex(resourcePartitionName('person'))) as {
      name: string;
    }[];

    expect(resources.map((resource) => resource.data)).toStrictEqual([
      { email: 'alice@example.com' },
    ]);
    expect(indexes.map(({ name }) => name)).toContain(
      getResourceUniqueIndexName('person', ['email'], response.data.definition.resources!.person),
    );
  });

  it('should report resource unique conflicts when clonable template resources violate a unique constraint', async () => {
    // Intentionally bypass the normal controller flow here: App.create() does not sync
    // per-app unique indexes, so we can seed a template DB with duplicate resources and
    // verify how clone-time DB constraint failures are reported.
    const template = await App.create({
      path: 'unique-template',
      template: true,
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: 'testorganization',
      definition: {
        defaultPage: 'People',
        name: 'Unique Template',
        pages: [{ name: 'People', blocks: [] }],
        resources: {
          person: {
            unique: ['email'],
            schema: {
              additionalProperties: false,
              properties: {
                email: { format: 'email', type: 'string' },
              },
              required: ['email'],
              type: 'object',
            },
          },
        },
      },
    });

    const { Resource } = await getAppDB(template.id);
    await Resource.bulkCreate([
      { clonable: true, data: { email: 'alice@example.com' }, type: 'person' },
      { clonable: true, data: { email: 'alice@example.com' }, type: 'person' },
    ]);

    vi.useRealTimers();
    authorizeStudio();
    const response = await request.post('/api/app-templates', {
      templateId: template.id,
      name: 'Unique Template Clone',
      description: 'Clone with duplicate people',
      organizationId: 'testorganization',
      resources: true,
    });

    expect(response).toMatchObject({
      status: 409,
      data: {
        message:
          'A resource of type “person” with the same values for fields “email” already exists.',
        statusCode: 409,
      },
    });

    const clonedApp = await App.findOne({
      where: { path: 'unique-template-clone' },
      paranoid: false,
    });

    expect(clonedApp).toBeNull();
  });

  it('should report invalid resource values when cloning resources for a typed unique constraint', async () => {
    const template = await App.create({
      path: 'invalid-unique-value-template',
      template: true,
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: 'testorganization',
      definition: {
        defaultPage: 'People',
        name: 'Invalid Unique Value Template',
        pages: [{ name: 'People', blocks: [] }],
        resources: {
          person: {
            unique: ['age'],
            schema: {
              additionalProperties: false,
              properties: {
                age: { type: 'integer' },
              },
              type: 'object',
            },
          },
        },
      },
    });
    await AppSnapshot.create({ AppId: template.id, yaml: stringify(template.definition) });

    const { Resource } = await getAppDB(template.id);
    await Resource.create({ clonable: true, data: { age: 'abc' }, type: 'person' });
    const cloneName = `Invalid Age ${template.id}`;
    const clonePath = `invalid-age-${template.id}`;

    vi.useRealTimers();
    authorizeStudio();
    const response = await request.post('/api/app-templates', {
      templateId: template.id,
      name: cloneName,
      description: 'Clone with invalid unique values',
      organizationId: 'testorganization',
      resources: true,
    });

    expect(response).toMatchObject({
      status: 400,
      data: {
        message:
          'Can’t apply unique constraint to resource “person” for field “age” because some values do not comply with the field schema.',
        statusCode: 400,
      },
    });

    const clonedApp = await App.findOne({
      where: { path: clonePath },
      paranoid: false,
    });

    expect(clonedApp).toBeNull();
  });

  it('should create a new app with example assets', async () => {
    const [, template] = templates;
    vi.useRealTimers();
    authorizeStudio();
    const response = await request.post<AppType>('/api/app-templates', {
      templateId: template.id,
      name: 'Test app',
      description: 'This is a test app',
      organizationId: 'testorganization',
      assets: true,
    });

    const { id } = response.data;
    const { Asset } = await getAppDB(id!);
    const assets = await Asset.findAll();

    for (const asset of assets) {
      expect(asset.name).toBe('test-clonable');
      const { bucket, key } = getAppAssetLocation({ id: id! }, asset.id);
      expect(await getS3FileBuffer(bucket, key)).toStrictEqual(Buffer.from('test'));
    }
    expect(assets.map(({ name, sha256 }) => ({ name, sha256 }))).toStrictEqual([
      { name: 'test-clonable', sha256: 'hash' },
    ]);
  });

  it('should copy the content of every unnamed asset', async () => {
    const [, template] = templates;
    vi.useRealTimers();
    const { Asset: TemplateAsset } = await getAppDB(template.id);
    const contents = new Map<string, string>();
    for (const content of ['first', 'second']) {
      const { id } = await TemplateAsset.create({ clonable: true });
      const { bucket, key } = getAppAssetLocation({ id: template.id }, id);
      await uploadS3File(bucket, key, Buffer.from(content));
      contents.set(id, content);
    }

    authorizeStudio();
    const response = await request.post<AppType>('/api/app-templates', {
      templateId: template.id,
      name: 'Test app',
      description: 'This is a test app',
      organizationId: 'testorganization',
      assets: true,
    });

    for (const [id, content] of contents) {
      const { bucket, key } = getAppAssetLocation({ id: response.data.id! }, id);
      expect(String(await getS3FileBuffer(bucket, key))).toBe(content);
    }
  });

  it('should not leave a stream open if reading the asset stats fails', async () => {
    const [, template] = templates;
    vi.useRealTimers();
    authorizeStudio();
    const nodeUtils = await import('@appsemble/node-utils');
    const getFile = vi.spyOn(nodeUtils, 'getS3File');
    vi.spyOn(nodeUtils, 'getS3FileStats').mockRejectedValueOnce(new Error('S3 unavailable'));

    const { status } = await request.post('/api/app-templates', {
      templateId: template.id,
      name: 'Test app',
      description: 'This is a test app',
      organizationId: 'testorganization',
      assets: true,
    });

    expect(status).toBe(500);
    const streams = await Promise.all(getFile.mock.results.map(({ value }) => value));
    expect(streams.every(({ destroyed }) => destroyed)).toBe(true);
  });

  it('should include the app’s styles when cloning an app', async () => {
    const [, template] = templates;
    vi.useRealTimers();
    authorizeStudio();
    const response = await request.post<AppType>('/api/app-templates', {
      templateId: template.id,
      name: 'Test app',
      description: 'This is a test app',
      organizationId: 'testorganization',
      resources: true,
    });

    const { id } = response.data;
    const app = (await App.findByPk(id))!;

    const { AppBlockStyle } = await getAppDB(id!);
    const { AppBlockStyle: TemplateAppBlockStyle } = await getAppDB(id!);
    const appBlockStyles = await AppBlockStyle.findAll();
    const templateAppBlockStyles = await TemplateAppBlockStyle.findAll();
    expect(app.coreStyle).toStrictEqual(template.coreStyle);
    expect(app.sharedStyle).toStrictEqual(template.sharedStyle);
    expect(appBlockStyles[0].style).toStrictEqual(templateAppBlockStyles[0].style);
  });

  it('should copy app messages when cloning an app', async () => {
    const [, template] = templates;
    vi.useRealTimers();
    authorizeStudio();
    const response = await request.post<App>('/api/app-templates', {
      templateId: template.id,
      name: 'Test app',
      description: 'This is a test app',
      organizationId: 'testorganization',
      resources: true,
    });

    const { id } = response.data;
    const { data: messages } = await request.get<AppMessagesType>(`/api/apps/${id}/messages/nl-nl`);

    expect(messages.language).toBe('nl-nl');
    expect(messages.messages.messageIds).toStrictEqual({ test: 'Dit is een testbericht' });
  });

  it('should copy app variables when cloning an app', async () => {
    const [, template] = templates;
    vi.useRealTimers();
    authorizeStudio();
    const response = await request.post<App>('/api/app-templates', {
      templateId: template.id,
      name: 'Test app',
      description: 'This is a test app',
      organizationId: 'testorganization',
      variables: true,
    });

    const { id } = response.data;
    const { data: variables } = await request.get<AppConfigEntry[]>(`/api/apps/${id}/variables`);

    expect(variables[0]).toStrictEqual({
      id: 1,
      name: 'test',
      value: 'test',
    });
  });

  it('should copy app secrets when cloning an app', async () => {
    const [, template] = templates;
    vi.useRealTimers();
    authorizeStudio();
    const response = await request.post<App>('/api/app-templates', {
      templateId: template.id,
      name: 'Test app',
      description: 'This is a test app',
      organizationId: 'testorganization',
      secrets: true,
    });

    const { id } = response.data;

    const { AppOAuth2Secret, AppSamlSecret, AppServiceSecret } = await getAppDB(id!);
    const appServiceSecret = (await AppServiceSecret.findOne({
      attributes: ['name', 'authenticationMethod', 'urlPatterns', 'identifier'],
    }))!;

    expect(appServiceSecret.toJSON()).toStrictEqual({
      name: 'test',
      authenticationMethod: 'custom-header',
      urlPatterns: 'urlPatterns',
      identifier: 'identifier',
    });

    const appSamlSecret = (await AppSamlSecret.findOne({
      attributes: [
        'name',
        'icon',
        'nameAttribute',
        'emailAttribute',
        'emailVerifiedAttribute',
        'idpCertificate',
        'spPrivateKey',
        'spPublicKey',
        'entityId',
        'ssoUrl',
      ],
    }))!;

    expect(appSamlSecret.toJSON()).toStrictEqual({
      emailAttribute: 'emailAttribute',
      emailVerifiedAttribute: null,
      entityId: 'entityId',
      groupAttribute: null,
      icon: 'icon',
      id: 1,
      name: 'test',
      nameAttribute: 'nameAttribute',
      objectIdAttribute: null,
      roleMappings: null,
      ssoUrl: 'ssoUrl',
      spCertificate: '',
      idpCertificate: '',
      spPrivateKey: '',
      spPublicKey: '',
    });

    const appOAuth2Secret = await AppOAuth2Secret.findOne({
      attributes: [
        'name',
        'icon',
        'scope',
        'remapper',
        'authorizationUrl',
        'tokenUrl',
        'userInfoUrl',
        'clientId',
        'clientSecret',
      ],
    });

    expect(appOAuth2Secret).toMatchObject({
      authorizationUrl: 'authorizationUrl',
      clientId: '',
      clientSecret: '',
      icon: 'icon',
      name: 'test',
      remapper: [{ prop: 'name' }],
      scope: 'scope',
      tokenUrl: 'tokenUrl',
      userInfoUrl: 'userInfoUrl',
    });
  });

  it('should list the copied secrets as missing their values', async () => {
    const [, template] = templates;
    vi.useRealTimers();
    authorizeStudio();
    const { data: app } = await request.post<App>('/api/app-templates', {
      templateId: template.id,
      name: 'Test app',
      description: 'This is a test app',
      organizationId: 'testorganization',
      secrets: true,
    });

    const { data: warnings } = await request.get(`/api/apps/${app.id}/warnings`);

    expect(warnings).toStrictEqual([
      { code: 'missing-secret', type: 'service', id: expect.any(Number), name: 'test' },
      { code: 'missing-secret', type: 'oauth2', id: expect.any(Number), name: 'test' },
      { code: 'missing-secret', type: 'scim', name: 'SCIM' },
    ]);
  });

  it('should remove name and description when cloning an app', async () => {
    const [, template] = templates;
    vi.useRealTimers();
    authorizeStudio();
    const {
      data: { id },
    } = await request.post<App>('/api/app-templates', {
      templateId: template.id,
      name: 'Test app',
      description: 'This is a test description',
      organizationId: 'testorganization',
      resources: true,
    });

    const translations = (await AppMessages.findOne({
      where: { AppId: id, language: 'nl-nl' },
    }))!;

    expect(translations.messages?.app.name).toBeUndefined();
    expect(translations.messages?.app.description).toBeUndefined();
  });

  it('should append a number when creating a new app using a template with a duplicate name', async () => {
    authorizeStudio();
    await request.post('/api/app-templates', {
      templateId: templates[0].id,
      name: 'Test app',
      description: 'This is a test app',
      organizationId: 'testorganization',
    });

    const response = await request.post('/api/app-templates', {
      templateId: templates[0].id,
      name: 'Test app',
      description: 'This is also a test app',
      organizationId: 'testorganization',
    });

    expect(response).toMatchObject({
      status: 201,
      data: {
        path: 'test-app-2',
      },
    });
  });

  it('should fall back to append random bytes to the end of the app path after 10 attempts', async () => {
    await Promise.all(
      Array.from({ length: 11 }, (unused, index) =>
        App.create(
          {
            path: index + 1 === 1 ? 'test-app' : `test-app-${index + 1}`,
            definition: { name: 'Test App', defaultPage: 'Test Page' },
            vapidPublicKey: 'a',
            vapidPrivateKey: 'b',
            OrganizationId: 'testorganization',
          },
          { raw: true },
        ),
      ),
    );

    authorizeStudio();
    const response = await request.post('/api/app-templates', {
      templateId: templates[0].id,
      name: 'Test app',
      description: 'This is a test app',
      organizationId: 'testorganization',
    });

    expect(response).toMatchObject({
      status: 201,
      data: {
        path: expect.stringMatching(/test-app-(\w){10}/),
      },
    });
  });

  it('should not allow for cloning unlisted apps if the user is not in the same organization as the app', async () => {
    authorizeStudio();

    const response = await request.post('/api/app-templates', {
      templateId: templates[2].id,
      name: 'Test app',
      description: 'This is also a test app',
      organizationId: 'testorganization',
    });

    expect(response.data).toMatchObject({
      statusCode: 403,
      message: 'User is not a member of this organization.',
    });
  });

  it('should not allow for cloning apps with hidden app definitions if the user is not in the same organization as the app', async () => {
    await templates[2].update({ showAppDefinition: false, visibility: 'public' });
    authorizeStudio();
    const response = await request.post('/api/app-templates', {
      templateId: templates[2].id,
      name: 'Test app',
      description: 'This is also a test app',
      organizationId: 'testorganization',
    });

    expect(response.data).toMatchObject({
      statusCode: 403,
      message: 'User is not a member of this organization.',
    });
  });

  it('should not create a new app using a template when app limit is reached', async () => {
    authorizeStudio();
    const apps = await App.findAll({ where: { OrganizationId: 'testorganization' } });
    for (const app of apps) {
      app.visibility = 'public';
      await app.save();
    }
    await App.create(
      {
        definition: { name: 'Test App 3', defaultPage: 'Test Page' },
        path: 'test-app-3',
        vapidPublicKey: 'e',
        vapidPrivateKey: 'f',
        OrganizationId: 'testorganization',
        visibility: 'public',
      },
      { raw: true },
    );
    const response = await request.post<AppType>('/api/app-templates', {
      templateId: templates[0].id,
      name: 'Test app 2',
      description: 'This is a test app',
      organizationId: 'testorganization',
      visibility: 'public',
    });

    expect(response.status).toBe(403);
  });

  it('should create a new app using a template when default app limit is reached but a subscription is active', async () => {
    authorizeStudio();
    const subscription = await OrganizationSubscription.findOne({
      where: { OrganizationId: 'testorganization' },
    });
    expect(subscription).not.toBeNull();
    subscription!.subscriptionPlan = SubscriptionPlanType.Basic;
    subscription!.save();
    const apps = await App.findAll({ where: { OrganizationId: 'testorganization' } });
    for (const app of apps) {
      app.visibility = 'public';
      await app.save();
    }
    await App.create(
      {
        definition: { name: 'Test App 3', defaultPage: 'Test Page' },
        path: 'test-app-3',
        vapidPublicKey: 'e',
        vapidPrivateKey: 'f',
        OrganizationId: 'testorganization',
        visibility: 'public',
      },
      { raw: true },
    );
    const response = await request.post<AppType>('/api/app-templates', {
      templateId: templates[0].id,
      name: 'Test app 2',
      description: 'This is a test app',
      organizationId: 'testorganization',
      visibility: 'public',
    });

    expect(response.status).toBe(201);
  });
});
