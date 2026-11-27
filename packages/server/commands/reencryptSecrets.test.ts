import { beforeEach, describe, expect, it } from 'vitest';

import { reencryptSecrets } from './reencryptSecrets.js';
import {
  App,
  AppPathSetting,
  getAppDB,
  Organization,
  OrganizationAppSetting,
  OrganizationSso,
  OrganizationSsoIdentity,
  OrganizationSsoSession,
  User,
} from '../models/index.js';
import { decrypt, encrypt } from '../utils/crypto.js';

const OLD_AES_SECRET = 'Local Appsemble development AES secret';
const NEW_AES_SECRET = 'new-test-aes-secret-key-12345678';

describe('reencryptSecrets', () => {
  beforeEach(async () => {
    await Organization.create({
      id: 'testorganization',
      name: 'Test Organization',
    });
  });

  it('keeps the SMTP password of an organization usable after key rotation', async () => {
    const setting = await OrganizationAppSetting.create({
      OrganizationId: 'testorganization',
      group: 'email',
      value: { host: 'smtp.example.com', port: 587, secure: false, user: 'apps@example.com' },
      secrets: encrypt(JSON.stringify({ password: 'smtp-password' }), OLD_AES_SECRET),
    });

    await reencryptSecrets({ oldAesSecret: OLD_AES_SECRET, newAesSecret: NEW_AES_SECRET });
    await setting.reload();

    expect(JSON.parse(decrypt(setting.secrets!, NEW_AES_SECRET))).toStrictEqual({
      password: 'smtp-password',
    });
  });

  it('keeps the database password of a single app usable after key rotation', async () => {
    const setting = await AppPathSetting.create({
      OrganizationId: 'testorganization',
      path: 'payroll',
      group: 'database',
      value: { host: 'db.example.com', port: 5432, user: 'payroll', ssl: true },
      secrets: encrypt(JSON.stringify({ password: 'database-password' }), OLD_AES_SECRET),
    });

    await reencryptSecrets({ oldAesSecret: OLD_AES_SECRET, newAesSecret: NEW_AES_SECRET });
    await setting.reload();

    expect(JSON.parse(decrypt(setting.secrets!, NEW_AES_SECRET))).toStrictEqual({
      password: 'database-password',
    });
  });

  it('keeps organization provider credentials usable after key rotation', async () => {
    const provider = await OrganizationSso.create({
      OrganizationId: 'testorganization',
      issuer: 'https://identity.example.com',
      clientId: 'studio',
      clientSecret: encrypt('provider-secret', OLD_AES_SECRET),
      name: 'Staff',
      scope: 'openid',
      groupClaim: 'groups',
      policy: 'optional',
      managedBy: 'studio',
      allowedLoginMethods: ['oidc'],
      configurationUpdated: new Date(),
    });
    const user = await User.create({ timezone: 'Europe/Amsterdam' });
    const identity = await OrganizationSsoIdentity.create({
      issuer: provider.issuer,
      subject: 'staff-member',
      UserId: user.id,
    });
    const session = await OrganizationSsoSession.create({
      OrganizationId: provider.OrganizationId,
      OrganizationSsoIdentityId: identity.id,
      refreshToken: encrypt('provider-refresh-token', OLD_AES_SECRET),
      refreshTokenHash: 'refresh-hash',
      idToken: encrypt('provider-id-token', OLD_AES_SECRET),
      accessTokenExpires: new Date(Date.now() + 300_000),
      expires: new Date(Date.now() + 28_800_000),
      configurationUpdated: provider.configurationUpdated,
    });
    const sessionWithoutRefreshToken = await OrganizationSsoSession.create({
      OrganizationId: provider.OrganizationId,
      OrganizationSsoIdentityId: identity.id,
      refreshTokenHash: 'other-refresh-hash',
      idToken: encrypt('other-provider-id-token', OLD_AES_SECRET),
      accessTokenExpires: new Date(Date.now() + 300_000),
      expires: new Date(Date.now() + 28_800_000),
      configurationUpdated: provider.configurationUpdated,
    });

    await reencryptSecrets({ oldAesSecret: OLD_AES_SECRET, newAesSecret: NEW_AES_SECRET });
    await provider.reload();
    await session.reload();
    await sessionWithoutRefreshToken.reload();

    expect([
      decrypt(provider.clientSecret, NEW_AES_SECRET),
      decrypt(session.refreshToken!, NEW_AES_SECRET),
      decrypt(session.idToken!, NEW_AES_SECRET),
      decrypt(sessionWithoutRefreshToken.idToken!, NEW_AES_SECRET),
    ]).toStrictEqual([
      'provider-secret',
      'provider-refresh-token',
      'provider-id-token',
      'other-provider-id-token',
    ]);
  });

  it('should re-encrypt app dbPassword with the new AES secret', async () => {
    const app = await App.create({
      OrganizationId: 'testorganization',
      definition: { name: 'Test App', defaultPage: 'Test' },
      path: 'test-app',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
    });

    const originalDbPassword = decrypt(app.dbPassword, OLD_AES_SECRET);

    const result = await reencryptSecrets({
      oldAesSecret: OLD_AES_SECRET,
      newAesSecret: NEW_AES_SECRET,
      batch: 10,
    });

    expect(result.totalApps).toBe(1);
    expect(result.processedApps).toBe(1);
    expect(result.reencryptedAppSecrets).toBe(1);

    await app.reload();

    expect(decrypt(app.dbPassword, NEW_AES_SECRET)).toBe(originalDbPassword);
  });

  it('should re-encrypt emailPassword with the new AES secret', async () => {
    const originalEmailPassword = 'test-email-password';

    const app = await App.create({
      OrganizationId: 'testorganization',
      definition: { name: 'Test App', defaultPage: 'Test' },
      path: 'test-app-email',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      emailPassword: encrypt(originalEmailPassword, OLD_AES_SECRET),
    });

    const result = await reencryptSecrets({
      oldAesSecret: OLD_AES_SECRET,
      newAesSecret: NEW_AES_SECRET,
      batch: 10,
    });

    expect(result.reencryptedAppSecrets).toBe(2);

    await app.reload();

    expect(decrypt(app.emailPassword!, NEW_AES_SECRET)).toBe(originalEmailPassword);
  });

  it('should re-encrypt scimToken and stripe secrets', async () => {
    const originalScimToken = 'test-scim-token';
    const originalStripeApiKey = 'sk_test_123456';
    const originalStripeWebhookSecret = 'test_token_123456';

    const app = await App.create({
      OrganizationId: 'testorganization',
      definition: { name: 'Test App', defaultPage: 'Test' },
      path: 'test-app-2',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      scimToken: encrypt(originalScimToken, OLD_AES_SECRET),
      stripeApiSecretKey: encrypt(originalStripeApiKey, OLD_AES_SECRET),
      stripeWebhookSecret: encrypt(originalStripeWebhookSecret, OLD_AES_SECRET),
    });

    const result = await reencryptSecrets({
      oldAesSecret: OLD_AES_SECRET,
      newAesSecret: NEW_AES_SECRET,
    });

    expect(result.reencryptedAppSecrets).toBe(4);

    await app.reload();

    expect(decrypt(app.scimToken!, NEW_AES_SECRET)).toBe(originalScimToken);
    expect(decrypt(app.stripeApiSecretKey!, NEW_AES_SECRET)).toBe(originalStripeApiKey);
    expect(decrypt(app.stripeWebhookSecret!, NEW_AES_SECRET)).toBe(originalStripeWebhookSecret);
  });

  it('should re-encrypt AppServiceSecret secrets', async () => {
    const originalSecret = 'test-service-secret';
    const originalAccessToken = 'test-access-token';

    const app = await App.create({
      OrganizationId: 'testorganization',
      definition: { name: 'Test App', defaultPage: 'Test' },
      path: 'test-app-3',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
    });

    const { AppServiceSecret } = await getAppDB(app.id);

    await AppServiceSecret.create({
      urlPatterns: 'https://example.com/*',
      authenticationMethod: 'http-basic',
      identifier: 'test-user',
      secret: encrypt(originalSecret, OLD_AES_SECRET),
      accessToken: encrypt(originalAccessToken, OLD_AES_SECRET),
    });

    const result = await reencryptSecrets({
      oldAesSecret: OLD_AES_SECRET,
      newAesSecret: NEW_AES_SECRET,
    });

    expect(result.reencryptedServiceSecrets).toBe(2);

    const { AppServiceSecret: AppServiceSecretNew } = await getAppDB(
      app.id,
      undefined,
      undefined,
      true,
      NEW_AES_SECRET,
    );

    const serviceSecret = await AppServiceSecretNew.findOne();
    expect(decrypt(serviceSecret!.secret!, NEW_AES_SECRET)).toBe(originalSecret);
    expect(decrypt(serviceSecret!.accessToken!, NEW_AES_SECRET)).toBe(originalAccessToken);
  });

  it('should re-encrypt AppWebhookSecret secrets', async () => {
    const originalSecret = 'test-webhook-secret';

    const app = await App.create({
      OrganizationId: 'testorganization',
      definition: { name: 'Test App', defaultPage: 'Test' },
      path: 'test-app-4',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
    });

    const { AppWebhookSecret } = await getAppDB(app.id);

    await AppWebhookSecret.create({
      webhookName: 'test-webhook',
      secret: encrypt(originalSecret, OLD_AES_SECRET),
    });

    const result = await reencryptSecrets({
      oldAesSecret: OLD_AES_SECRET,
      newAesSecret: NEW_AES_SECRET,
    });

    expect(result.reencryptedWebhookSecrets).toBe(1);

    const { AppWebhookSecret: AppWebhookSecretNew } = await getAppDB(
      app.id,
      undefined,
      undefined,
      true,
      NEW_AES_SECRET,
    );

    const webhookSecret = await AppWebhookSecretNew.findOne();
    expect(decrypt(webhookSecret!.secret, NEW_AES_SECRET)).toBe(originalSecret);
  });

  it('should skip secrets that cannot be decrypted', async () => {
    const app = await App.create({
      OrganizationId: 'testorganization',
      definition: { name: 'Test App', defaultPage: 'Test' },
      path: 'test-app-5',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      // This is encrypted with a different key, so it should fail decryption
      emailPassword: encrypt('test-password', 'wrong-key-that-wont-match'),
    });

    const originalEmailPassword = app.emailPassword;

    const result = await reencryptSecrets({
      oldAesSecret: OLD_AES_SECRET,
      newAesSecret: NEW_AES_SECRET,
    });

    expect(result.reencryptedAppSecrets).toBe(1);
    expect(result.skippedSecrets).toBe(1);

    await app.reload();

    expect(app.emailPassword).toStrictEqual(originalEmailPassword);
  });

  it('should process apps in batches', async () => {
    for (let i = 0; i < 5; i += 1) {
      await App.create({
        OrganizationId: 'testorganization',
        definition: { name: `Test App ${i}`, defaultPage: 'Test' },
        path: `test-app-batch-${i}`,
        vapidPublicKey: 'a',
        vapidPrivateKey: 'b',
        emailPassword: encrypt(`password-${i}`, OLD_AES_SECRET),
      });
    }

    const result = await reencryptSecrets({
      oldAesSecret: OLD_AES_SECRET,
      newAesSecret: NEW_AES_SECRET,
      batch: 2,
    });

    expect(result.totalApps).toBe(5);
    expect(result.processedApps).toBe(5);
    // 5 apps * 2 secrets each (dbPassword + emailPassword)
    expect(result.reencryptedAppSecrets).toBe(10);
  });

  it('should handle apps with only dbPassword encrypted', async () => {
    await App.create({
      OrganizationId: 'testorganization',
      definition: { name: 'Test App', defaultPage: 'Test' },
      path: 'test-app-no-secrets',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
    });

    const result = await reencryptSecrets({
      oldAesSecret: OLD_AES_SECRET,
      newAesSecret: NEW_AES_SECRET,
    });

    expect(result.totalApps).toBe(1);
    expect(result.processedApps).toBe(1);
    // Only dbPassword is encrypted (auto-created by App.beforeCreateHook)
    expect(result.reencryptedAppSecrets).toBe(1);
    expect(result.skippedSecrets).toBe(0);
  });

  it('should return zero counts when no apps exist', async () => {
    const result = await reencryptSecrets({
      oldAesSecret: OLD_AES_SECRET,
      newAesSecret: NEW_AES_SECRET,
    });

    expect(result.totalApps).toBe(0);
    expect(result.processedApps).toBe(0);
    expect(result.reencryptedAppSecrets).toBe(0);
    expect(result.reencryptedServiceSecrets).toBe(0);
    expect(result.reencryptedWebhookSecrets).toBe(0);
    expect(result.skippedSecrets).toBe(0);
  });

  it('should skip app dbPassword and still re-encrypt app database secrets', async () => {
    const originalEmailPassword = 'test-email-password';
    const originalServiceSecret = 'test-service-secret';

    const app = await App.create({
      OrganizationId: 'testorganization',
      definition: { name: 'Test App', defaultPage: 'Test' },
      path: 'test-app-skip-db-password',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      emailPassword: encrypt(originalEmailPassword, OLD_AES_SECRET),
    });

    const { AppServiceSecret } = await getAppDB(app.id);

    await AppServiceSecret.create({
      urlPatterns: 'https://example.com/*',
      authenticationMethod: 'http-basic',
      identifier: 'test-user',
      secret: encrypt(originalServiceSecret, OLD_AES_SECRET),
    });

    await app.update({ dbPassword: encrypt('password', NEW_AES_SECRET) });
    const unchangedDbPassword = app.dbPassword;

    const result = await reencryptSecrets({
      oldAesSecret: OLD_AES_SECRET,
      newAesSecret: NEW_AES_SECRET,
      skipAppDBPasswords: true,
    });

    expect(result.reencryptedAppSecrets).toBe(1);
    expect(result.reencryptedServiceSecrets).toBe(1);
    expect(result.skippedSecrets).toBe(0);

    await app.reload();

    expect(app.dbPassword).toStrictEqual(unchangedDbPassword);
    expect(decrypt(app.dbPassword, NEW_AES_SECRET)).toBe('password');
    expect(decrypt(app.emailPassword!, NEW_AES_SECRET)).toBe(originalEmailPassword);

    const { AppServiceSecret: AppServiceSecretNew } = await getAppDB(
      app.id,
      undefined,
      undefined,
      true,
      NEW_AES_SECRET,
    );

    const serviceSecret = await AppServiceSecretNew.findOne();
    expect(decrypt(serviceSecret!.secret!, NEW_AES_SECRET)).toBe(originalServiceSecret);
  });
});
