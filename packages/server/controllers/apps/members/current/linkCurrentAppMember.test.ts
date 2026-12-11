import { request, setTestApp } from 'axios-test-instance';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { App, type AppMember, getAppDB, Organization } from '../../../../models/index.js';
import { setArgv } from '../../../../utils/argv.js';
import { createServer } from '../../../../utils/createServer.js';
import {
  authorizeAppMember,
  createTestAppMember,
  createTestUser,
} from '../../../../utils/test/authorization.js';

let app: App;
let jane: AppMember;
let john: AppMember;

function link(externalId: string, secret: string, email: string): Promise<{ status: number }> {
  authorizeAppMember(app, jane);
  return request.post(`/api/apps/${app.id}/members/current/link`, { email, externalId, secret });
}

describe('linkCurrentAppMember', () => {
  beforeAll(async () => {
    setArgv({ host: 'http://localhost', secret: 'test' });
    await setTestApp(await createServer());
  });

  beforeEach(async () => {
    await Organization.create({ id: 'org', name: 'Organization' });
    app = await App.create({
      OrganizationId: 'org',
      path: 'parking',
      definition: {
        name: 'Parking',
        defaultPage: 'Home',
        security: { default: { role: 'User', policy: 'everyone' }, roles: { User: {} } },
      },
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
    });
    jane = await createTestAppMember(app.id, 'jane@example.com');
    john = await createTestAppMember(app.id, 'john@example.com');
  });

  describe('an OAuth2 login', () => {
    async function createAuthorization(
      sub: string,
      email: string,
      member?: AppMember,
    ): Promise<number> {
      const { AppOAuth2Authorization, AppOAuth2Secret } = await getAppDB(app.id);
      const { id } = await AppOAuth2Secret.create({
        authorizationUrl: 'https://login.example/authorize',
        tokenUrl: 'https://login.example/token',
        clientId: 'parking',
        clientSecret: 'parking-secret',
        icon: 'user',
        name: 'Example account',
        scope: 'openid',
      });
      await AppOAuth2Authorization.create({
        accessToken: 'token',
        AppOAuth2SecretId: id,
        AppMemberId: member?.id,
        email,
        emailVerified: true,
        sub,
      });
      return id;
    }

    async function getMemberOf(sub: string): Promise<string | null | undefined> {
      const { AppOAuth2Authorization } = await getAppDB(app.id);
      return (await AppOAuth2Authorization.findOne({ where: { sub } }))?.AppMemberId;
    }

    it('should link a pending login with the email address of the member', async () => {
      const secretId = await createAuthorization('jane-sub', 'jane@example.com');

      const response = await link('jane-sub', `oauth2:${secretId}`, 'jane@example.com');

      expect([response.status, await getMemberOf('jane-sub')]).toStrictEqual([200, jane.id]);
    });

    it('should not link the login of another member', async () => {
      const secretId = await createAuthorization('john-sub', 'jane@example.com', john);

      const response = await link('john-sub', `oauth2:${secretId}`, 'jane@example.com');

      expect([response.status, await getMemberOf('john-sub')]).toStrictEqual([404, john.id]);
    });

    it('should not link a pending login with the email address of another user', async () => {
      const secretId = await createAuthorization('john-sub', 'john@example.com');

      const response = await link('john-sub', `oauth2:${secretId}`, 'john@example.com');

      expect([response.status, await getMemberOf('john-sub')]).toStrictEqual([404, null]);
    });
  });

  describe('a SAML login', () => {
    async function createAuthorization(
      nameId: string,
      email: string,
      member?: AppMember,
    ): Promise<number> {
      const { AppSamlAuthorization, AppSamlSecret } = await getAppDB(app.id);
      const { id } = await AppSamlSecret.create({
        entityId: 'https://saml.example/metadata.xml',
        ssoUrl: 'https://saml.example/login',
        idpCertificate: '',
        icon: 'user',
        name: 'Example SAML',
        spCertificate: '',
        spPrivateKey: '',
        spPublicKey: '',
      });
      await AppSamlAuthorization.create({
        AppMemberId: member?.id,
        AppSamlSecretId: id,
        email,
        emailVerified: true,
        nameId,
      });
      return id;
    }

    async function getMemberOf(nameId: string): Promise<string | null | undefined> {
      const { AppSamlAuthorization } = await getAppDB(app.id);
      return (await AppSamlAuthorization.findOne({ where: { nameId } }))?.AppMemberId;
    }

    it('should link a pending login with the email address of the member', async () => {
      const secretId = await createAuthorization('jane-id', 'jane@example.com');

      const response = await link('jane-id', `saml:${secretId}`, 'jane@example.com');

      expect([response.status, await getMemberOf('jane-id')]).toStrictEqual([200, jane.id]);
    });

    it('should not link the login of another member', async () => {
      const secretId = await createAuthorization('john-id', 'jane@example.com', john);

      const response = await link('john-id', `saml:${secretId}`, 'jane@example.com');

      expect([response.status, await getMemberOf('john-id')]).toStrictEqual([404, john.id]);
    });

    it('should not link a pending login with the email address of another user', async () => {
      const secretId = await createAuthorization('john-id', 'john@example.com');

      const response = await link('john-id', `saml:${secretId}`, 'john@example.com');

      expect([response.status, await getMemberOf('john-id')]).toStrictEqual([404, null]);
    });
  });

  describe('an Appsemble account', () => {
    async function getUserOf(member: AppMember): Promise<string | null | undefined> {
      const { AppMember: Model } = await getAppDB(app.id);
      return (await Model.findByPk(member.id, { attributes: ['userId'] }))?.userId;
    }

    it('should link an account with the email address of the member', async () => {
      const user = await createTestUser('jane@example.com');

      const response = await link(user.id, 'user:', 'jane@example.com');

      expect([response.status, await getUserOf(jane)]).toStrictEqual([200, user.id]);
    });

    it('should not link the account of another user', async () => {
      const user = await createTestUser('john@example.com');

      const response = await link(user.id, 'user:', 'john@example.com');

      expect([response.status, await getUserOf(jane)]).toStrictEqual([404, null]);
    });

    it('should not link an account which lacks the email address of the member', async () => {
      const user = await createTestUser('john@example.com');

      const response = await link(user.id, 'user:', 'jane@example.com');

      expect([response.status, await getUserOf(jane)]).toStrictEqual([404, null]);
    });

    it('should not link an account which another member uses', async () => {
      const user = await createTestUser('jane@example.com');
      await john.update({ userId: user.id });

      const response = await link(user.id, 'user:', 'jane@example.com');

      expect([response.status, await getUserOf(jane)]).toStrictEqual([404, null]);
    });
  });
});
