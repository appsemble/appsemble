import { type NotifyActionDefinition } from '@appsemble/lang-sdk';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sendNotification, WebPushError } from 'web-push';

import { notify } from './notify.js';
import { App, getAppDB, Organization } from '../../models/index.js';
import { options } from '../../options/options.js';
import { handleAction } from '../action.js';
import { argv, setArgv } from '../argv.js';
import { Mailer } from '../email/Mailer.js';

vi.mock(import('web-push'), async (importOriginal) => ({
  ...(await importOriginal()),
  sendNotification: vi.fn(),
}));

let pushedEndpoints: string[];
let app: App;
let managerId: string;

async function runNotify(to: string): Promise<void> {
  await handleAction(notify as never, {
    app,
    action: { type: 'notify', to, title: 'Title', body: 'Body' } as NotifyActionDefinition,
    mailer: new Mailer(argv),
    data: {},
    options,
    context: {} as any,
  });
}

describe('notify', () => {
  beforeEach(async () => {
    setArgv({ host: 'https://example.com' });
    pushedEndpoints = [];
    vi.mocked(sendNotification).mockImplementation((subscription) => {
      pushedEndpoints.push(subscription.endpoint);
      return Promise.resolve({ statusCode: 201, body: '', headers: {} });
    });

    const organization = await Organization.create({ id: 'testorganization' });
    app = await App.create({
      definition: {
        name: 'Test App',
        defaultPage: 'Test Page',
        security: {
          default: { role: 'Staff', policy: 'everyone' },
          roles: { Staff: {}, Manager: {} },
        },
      },
      path: 'test-app',
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      OrganizationId: organization.id,
    });

    const { AppMember, AppSubscription } = await getAppDB(app.id);
    const manager = await AppMember.create({
      email: 'manager@example.com',
      role: 'Manager',
      AppId: app.id,
    });
    const staff = await AppMember.create({
      email: 'staff@example.com',
      role: 'Staff',
      AppId: app.id,
    });
    managerId = manager.id;
    await AppSubscription.create({
      endpoint: 'https://192.0.2.1/manager',
      p256dh: 'p256dh',
      auth: 'auth',
      AppMemberId: manager.id,
    });
    await AppSubscription.create({
      endpoint: 'https://192.0.2.1/staff',
      p256dh: 'p256dh',
      auth: 'auth',
      AppMemberId: staff.id,
    });
  });

  it('should notify the members of a role', async () => {
    await runNotify('Manager');

    await vi.waitFor(() => {
      expect(pushedEndpoints).toStrictEqual(['https://192.0.2.1/manager']);
    });
  });

  it('should notify a single member by id', async () => {
    await runNotify(managerId);

    await vi.waitFor(() => {
      expect(pushedEndpoints).toStrictEqual(['https://192.0.2.1/manager']);
    });
  });

  it('should notify all subscribed members', async () => {
    await runNotify('all');

    await vi.waitFor(() => {
      expect(pushedEndpoints.toSorted()).toStrictEqual([
        'https://192.0.2.1/manager',
        'https://192.0.2.1/staff',
      ]);
    });
  });

  it('should remove a subscription that the push service no longer knows', async () => {
    vi.mocked(sendNotification).mockRejectedValue(new WebPushError('Gone', 410, {}, '', ''));

    await runNotify('Manager');

    const { AppSubscription } = await getAppDB(app.id);
    await vi.waitFor(async () => {
      expect((await AppSubscription.findAll()).map(({ endpoint }) => endpoint)).toStrictEqual([
        'https://192.0.2.1/staff',
      ]);
    });
  });
});
