import { beforeEach, describe, expect, it } from 'vitest';

import { resolveAppSetting } from './appSettings.js';
import { setArgv } from './argv.js';
import { encrypt } from './crypto.js';
import { App, DeploymentAppSetting, Organization } from '../models/index.js';

const aesSecret = 'app-settings-test-key';
let app: App;

function setOrganizationConnection(locked = false): Promise<DeploymentAppSetting> {
  return DeploymentAppSetting.create({
    OrganizationId: 'amsterdam',
    group: 'email',
    value: {
      host: 'smtp.amsterdam.example',
      port: 587,
      secure: false,
      user: 'apps@amsterdam.example',
    },
    secrets: encrypt(JSON.stringify({ password: 'organization-password' }), aesSecret),
    locked,
  });
}

function setAppConnection(): Promise<App> {
  return app.update({
    emailHost: 'smtp.permits.example',
    emailPort: 465,
    emailSecure: true,
    emailUser: 'permits@example.com',
    emailPassword: encrypt('app-password', aesSecret),
  });
}

describe('resolveAppSetting', () => {
  beforeEach(async () => {
    setArgv({
      aesSecret,
      smtpHost: 'smtp.appsemble.example',
      smtpUser: 'appsemble',
      smtpPass: 'server-password',
      smtpFrom: 'Appsemble <noreply@appsemble.example>',
    });
    await Organization.create({ id: 'amsterdam', name: 'Amsterdam' });
    app = await App.create({
      OrganizationId: 'amsterdam',
      definition: { name: 'Parking permits', defaultPage: 'Home' },
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
    });
  });

  it('should use the server value for an app without a value of its own or its organization', async () => {
    expect(await resolveAppSetting('email', app.id)).toStrictEqual({
      source: 'server',
      value: {
        host: 'smtp.appsemble.example',
        port: 587,
        secure: false,
        user: 'appsemble',
        from: 'noreply@appsemble.example',
      },
      secrets: { password: 'server-password' },
      locked: false,
    });
  });

  it('should use the organization value over the server value', async () => {
    await setOrganizationConnection();

    expect(await resolveAppSetting('email', app.id)).toStrictEqual({
      source: 'organization',
      value: {
        host: 'smtp.amsterdam.example',
        port: 587,
        secure: false,
        user: 'apps@amsterdam.example',
      },
      secrets: { password: 'organization-password' },
      locked: false,
    });
  });

  it('should use the app’s own value over an unlocked organization value', async () => {
    await setOrganizationConnection();
    await setAppConnection();

    expect(await resolveAppSetting('email', app.id)).toStrictEqual({
      source: 'app',
      value: { host: 'smtp.permits.example', port: 465, secure: true, user: 'permits@example.com' },
      secrets: { password: 'app-password' },
      locked: false,
    });
  });

  it('should use a locked organization value over the app’s own value', async () => {
    await setOrganizationConnection(true);
    await setAppConnection();

    expect(await resolveAppSetting('email', app.id)).toMatchObject({
      source: 'organization',
      locked: true,
    });
  });

  it('should use a locked server value over the organization’s and the app’s', async () => {
    await DeploymentAppSetting.create({ OrganizationId: null, group: 'email', locked: true });
    await setOrganizationConnection(true);
    await setAppConnection();

    expect(await resolveAppSetting('email', app.id)).toMatchObject({
      source: 'server',
      locked: true,
    });
  });

  it('should use the app’s own value again once its organization unlocks', async () => {
    const organization = await setOrganizationConnection(true);
    await setAppConnection();
    const locked = await resolveAppSetting('email', app.id);

    await organization.update({ locked: false });

    expect({
      locked: locked?.source,
      unlocked: (await resolveAppSetting('email', app.id))?.source,
    }).toStrictEqual({ locked: 'organization', unlocked: 'app' });
  });

  it('should have no value without any level', async () => {
    setArgv({ aesSecret });

    expect(await resolveAppSetting('email', app.id)).toBeNull();
  });
});
