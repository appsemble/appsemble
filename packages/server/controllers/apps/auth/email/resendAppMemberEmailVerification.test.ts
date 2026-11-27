import { request, setTestApp } from 'axios-test-instance';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { App, AppEmailQuotaLog, Organization } from '../../../../models/index.js';
import { setArgv } from '../../../../utils/argv.js';
import { createServer } from '../../../../utils/createServer.js';
import { authorizeAppMember, createTestAppMember } from '../../../../utils/test/authorization.js';
import { receiveEmail } from '../../../../utils/test/receiveEmail.js';

describe('resendAppMemberEmailVerification', () => {
  it('should send the email under the email name of the app, counted against its quota', async () => {
    const smtp = await receiveEmail();
    setArgv({
      host: 'http://localhost',
      secret: 'test',
      smtpHost: '127.0.0.1',
      smtpPort: smtp.port,
      smtpFrom: 'Appsemble <noreply@example.com>',
      enableAppEmailQuota: true,
      dailyAppEmailQuota: 10,
    });
    const server = await createServer();
    await setTestApp(server);
    onTestFinished(() => server.context.mailer.transport.close());
    await Organization.create({ id: 'org' });
    const app = await App.create({
      OrganizationId: 'org',
      definition: { name: 'Parking permits', defaultPage: 'Home' },
      vapidPublicKey: 'a',
      vapidPrivateKey: 'b',
      emailName: 'City of Amsterdam',
    });
    authorizeAppMember(app, await createTestAppMember(app.id));

    const response = await request.post(`/api/apps/${app.id}/auth/email/resend-verification`);

    expect(response.status).toBe(204);
    await vi.waitFor(() =>
      expect(smtp.message).toContain('From: City of Amsterdam <noreply@example.com>'),
    );
    expect(await AppEmailQuotaLog.count({ where: { AppId: app.id } })).toBe(1);
  });
});
