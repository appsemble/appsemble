// eslint-disable-next-line n/prefer-global/console -- Vitest's global console lacks the Console class.
import { Console } from 'node:console';
import { Writable } from 'node:stream';

import { logger } from '@appsemble/node-utils';
import { type AppEmailConnection, PredefinedOrganizationRole } from '@appsemble/types';
import { defaultLocale } from '@appsemble/utils';
import { setTestApp } from 'axios-test-instance';
import { type ImapFlow, type MailboxLockObject } from 'imapflow';
import { type Transporter } from 'nodemailer';
import { afterEach, beforeEach, describe, expect, it, type Mock, onTestFinished, vi } from 'vitest';

import { Mailer } from './Mailer.js';
import {
  App,
  AppMessages,
  DeploymentAppSetting,
  Organization,
  OrganizationMember,
  User,
} from '../../models/index.js';
import { type Argv, argv, setArgv } from '../argv.js';
import { createServer } from '../createServer.js';
import { encrypt } from '../crypto.js';
import { createTestUser } from '../test/authorization.js';
import { countConnections } from '../test/countConnections.js';
import { type ReceivedEmail, receiveEmail } from '../test/receiveEmail.js';

let mailer: Mailer;

const baseArgv: Partial<Argv> = {
  host: '',
  smtpFrom: 'test@example.com',
  aesSecret: 'testSecret',
};

describe('Mailer', () => {
  beforeEach(() => {
    vi.useRealTimers();
    setArgv(baseArgv);
    mailer = new Mailer(argv);
  });

  describe('verify', () => {
    it('should succeed if no transport exists', async () => {
      expect(await mailer.verify()).toBeUndefined();
    });

    it('should succeed if the transport verification succeeds', async () => {
      mailer.transport = {
        verify: () => Promise.resolve(true as const),
      } as Partial<Transporter> as Transporter;
      expect(await mailer.verify()).toBeUndefined();
    });

    it('should fail if the transport verification fails', async () => {
      mailer.transport = {
        verify: () => Promise.reject(new Error('fail')),
      } as Partial<Transporter> as Transporter;
      await expect(mailer.verify()).rejects.toThrow(new Error('fail'));
    });
  });

  describe('sendTranslatedEmail', () => {
    let app: App;
    const supportedLocales = [defaultLocale, 'nl'];

    const tests = {
      resend: [
        {
          name: 'null',
          link: (text: string) => `[${text}](https://example.com)`,
          appName: 'Test App',
        },
        {
          name: 'John Doe',
          link: (text: string) => `[${text}](https://example.com)`,
          appName: 'Test App',
        },
      ],
      reset: [
        {
          name: 'null',
          link: (text: string) => `[${text}](https://example.com)`,
          appName: 'Test App',
        },
        {
          name: 'John Doe',
          link: (text: string) => `[${text}](https://example.com)`,
          appName: 'Test App',
        },
      ],
      welcome: [
        {
          name: 'null',
          link: (text: string) => `[${text}](https://example.com)`,
          appName: 'Test App',
        },
        {
          name: 'John Doe',
          link: (text: string) => `[${text}](https://example.com)`,
          appName: 'Test App',
        },
      ],
      appMemberEmailChange: [
        {
          name: 'null',
          link: (text: string) => `[${text}](https://example.com)`,
          appName: 'Test App',
        },
        {
          name: 'John Doe',
          link: (text: string) => `[${text}](https://example.com)`,
          appName: 'Test App',
        },
      ],
      organizationInvite: [
        {
          name: 'null',
          link: (text: string) => `[${text}](https://example.com)`,
          appName: 'null',
          organization: 'Test Organization',
        },
        {
          name: 'John Doe',
          link: (text: string) => `[${text}](https://example.com)`,
          appName: 'null',
          organization: 'Test Organization',
        },
      ],
      groupInvite: [
        {
          name: 'null',
          link: (text: string) => `[${text}](https://example.com)`,
          groupName: 'Test Group',
          appName: 'Test App',
        },
        {
          name: 'John Doe',
          link: (text: string) => `[${text}](https://example.com)`,
          groupName: 'Test Group',
          appName: 'Test App',
        },
      ],
      emailAdded: [
        {
          name: 'null',
          link: (text: string) => `[${text}](https://example.com)`,
          appName: 'Test App',
        },
        {
          name: 'John Doe',
          link: (text: string) => `[${text}](https://example.com)`,
          appName: 'Test App',
        },
        {
          name: 'null',
          link: (text: string) => `[${text}](https://example.com)`,
          appName: 'null',
        },
        {
          name: 'John Doe',
          link: (text: string) => `[${text}](https://example.com)`,
          appName: 'null',
        },
      ],
      appEmailQuotaLimitHit: [
        {
          name: 'null',
          link: (text: string) => `[${text}](https://example.com)`,
          appName: 'Test App',
        },
        {
          name: 'John Doe',
          link: (text: string) => `[${text}](https://example.com)`,
          appName: 'Test App',
        },
      ],
      serviceSecretTokenError: [
        {
          name: 'null',
          link: (text: string) => `[${text}](https://example.com)`,
          appName: 'Test App',
          secretName: 'Graph',
          tokenUrl: 'https://login.microsoftonline.com/tenant/oauth2/v2.0/token',
          error: 'AADSTS7000215: Invalid client secret provided.',
        },
        {
          name: 'John Doe',
          link: (text: string) => `[${text}](https://example.com)`,
          appName: 'Test App',
          secretName: 'Graph',
          tokenUrl: 'https://login.microsoftonline.com/tenant/oauth2/v2.0/token',
          error: 'AADSTS7000215: Invalid client secret provided.',
        },
      ],
      totpReset: [
        { name: 'null', appName: 'Test App' },
        { name: 'John Doe', appName: 'Test App' },
      ],
    };

    beforeEach(() => {
      mailer.transport = {
        sendMail: vi.fn(),
      } as Partial<Transporter> as Transporter;
    });

    beforeEach(async () => {
      const server = await createServer();
      await setTestApp(server);
      const organization = await Organization.create({
        id: 'testorganization',
        name: 'Test Organization',
      });
      const user = await User.create({
        name: 'John Doe',
        locale: 'nl',
        email: 'test@example.com',
        timezone: 'Europe/Amsterdam',
      });
      await OrganizationMember.create({
        UserId: user.id,
        OrganizationId: organization.id,
      });
      app = await App.create({
        definition: {
          name: 'Test App',
          defaultPage: 'Test Page',
          security: {
            default: {
              role: 'Reader',
              policy: 'everyone',
            },
            roles: {
              Reader: {},
              Admin: {},
            },
          },
        },
        path: 'test-app',
        vapidPublicKey: 'a',
        vapidPrivateKey: 'b',
        OrganizationId: organization.id,
      });
    });

    it('should send emails in the default language', async () => {
      await mailer.sendTranslatedEmail({
        appId: app.id,
        emailName: 'welcome',
        to: { email: 'test@example.com', name: 'John Doe' },
        locale: 'en',
        values: {
          name: 'John Doe',
          appName: 'Test App',
          link: (text) => `[${text}](http://example.com/token=abcdefg)`,
        },
      });

      expect(mailer.transport.sendMail).toHaveBeenCalledWith({
        attachments: [],
        from: { name: 'Appsemble', address: 'test@example.com' },
        replyTo: { name: 'Appsemble', address: 'test@example.com' },
        html: `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta content="width=device-width, initial-scale=1" name="viewport">
</head>
<body>
<p>Hello John Doe,</p>
<p>Thank you for registering your account. Before you can use your account, we need to verify your email address.</p>
<p>Please click <a href="http://example.com/token=abcdefg">here</a> to verify your email address.</p>
<p>Kind regards,</p>
<p><em>Test App</em></p>
</body>
</html>
`,
        subject: 'Welcome to Test App',
        text: `Hello John Doe,

Thank you for registering your account. Before you can use your account, we need to verify your email address.

Please click [here](http://example.com/token=abcdefg) to verify your email address.

Kind regards,

_Test App_
`,
        to: 'John Doe <test@example.com>',
      });
    });

    it('should send emails in another default supported language', async () => {
      await mailer.sendTranslatedEmail({
        appId: app.id,
        emailName: 'welcome',
        to: { email: 'test@example.com', name: 'John Doe' },
        locale: 'nl',
        values: {
          name: 'John Doe',
          appName: 'Test App',
          link: (text) => `[${text}](http://example.com/token=abcdefg)`,
        },
      });

      // The Dutch wording is maintained externally, so only assert it isn’t the English fallback.
      const email = (mailer.transport.sendMail as Mock).mock.calls[0][0];
      expect(email.to).toBe('John Doe <test@example.com>');
      expect(email.subject).not.toBe('Welcome to Test App');
      expect(email.text).toContain('John Doe');
      expect(email.text).toContain('(http://example.com/token=abcdefg)');
      expect(email.html).toContain('href="http://example.com/token=abcdefg"');
    });

    it('should use fall back to the english translations if an app’s email translations don’t exist', async () => {
      await mailer.sendTranslatedEmail({
        appId: app.id,
        emailName: 'welcome',
        to: { email: 'test@example.com', name: 'John Doe' },
        locale: 'jp',
        values: {
          name: 'John Doe',
          appName: 'Test App',
          link: (text) => `[${text}](http://example.com/token=abcdefg)`,
        },
      });

      expect(mailer.transport.sendMail).toHaveBeenCalledWith({
        attachments: [],
        from: { name: 'Appsemble', address: 'test@example.com' },
        replyTo: { name: 'Appsemble', address: 'test@example.com' },
        html: `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta content="width=device-width, initial-scale=1" name="viewport">
</head>
<body>
<p>Hello John Doe,</p>
<p>Thank you for registering your account. Before you can use your account, we need to verify your email address.</p>
<p>Please click <a href="http://example.com/token=abcdefg">here</a> to verify your email address.</p>
<p>Kind regards,</p>
<p><em>Test App</em></p>
</body>
</html>
`,
        subject: 'Welcome to Test App',
        text: `Hello John Doe,

Thank you for registering your account. Before you can use your account, we need to verify your email address.

Please click [here](http://example.com/token=abcdefg) to verify your email address.

Kind regards,

_Test App_
`,
        to: 'John Doe <test@example.com>',
      });
    });

    it('should use an app’s email translations', async () => {
      await AppMessages.create({
        AppId: app.id,
        language: 'nl-nl',
        messages: {
          core: {
            'server.emails.welcome.subject': 'Aangenaam!',
            'server.emails.welcome.body': 'Hoi {name}!',
          },
        },
      });
      await mailer.sendTranslatedEmail({
        appId: app.id,
        emailName: 'welcome',
        to: { email: 'test@example.com', name: 'John Doe' },
        locale: 'nl-nl',
        values: {
          name: 'John Doe',
          appName: 'Test App',
          link: (text) => `[${text}](http://example.com/token=abcdefg)`,
        },
      });

      expect(mailer.transport.sendMail).toHaveBeenCalledWith({
        attachments: [],
        from: { name: 'Appsemble', address: 'test@example.com' },
        replyTo: { name: 'Appsemble', address: 'test@example.com' },
        html: `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta content="width=device-width, initial-scale=1" name="viewport">
</head>
<body>
<p>Hoi John Doe!</p>
</body>
</html>
`,
        subject: 'Aangenaam!',
        text: 'Hoi John Doe!\n',
        to: 'John Doe <test@example.com>',
      });
    });

    it('should use an app’s email translations for the base language if the selected locale isn’t directly translated', async () => {
      await AppMessages.create({
        AppId: app.id,
        language: 'nl',
        messages: {
          core: {
            'server.emails.welcome.subject': 'Aangenaam!',
            'server.emails.welcome.body': 'Hoi {name}!',
          },
        },
      });
      await mailer.sendTranslatedEmail({
        appId: app.id,
        emailName: 'welcome',
        to: { email: 'test@example.com', name: 'John Doe' },
        locale: 'nl-nl',
        values: {
          name: 'John Doe',
          appName: 'Test App',
          link: (text) => `[${text}](http://example.com/token=abcdefg)`,
        },
      });

      expect(mailer.transport.sendMail).toHaveBeenCalledWith({
        attachments: [],
        from: { name: 'Appsemble', address: 'test@example.com' },
        replyTo: { name: 'Appsemble', address: 'test@example.com' },
        html: `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta content="width=device-width, initial-scale=1" name="viewport">
</head>
<body>
<p>Hoi John Doe!</p>
</body>
</html>
`,
        subject: 'Aangenaam!',
        text: 'Hoi John Doe!\n',
        to: 'John Doe <test@example.com>',
      });
    });

    it('should use an app’s english email translation overrides if the base language if the selected locale isn’t translated', async () => {
      await AppMessages.create({
        AppId: app.id,
        language: 'en',
        messages: {
          core: {
            'server.emails.welcome.subject': 'Hello!',
            'server.emails.welcome.body': 'How do you do, {name}?',
          },
        },
      });
      await mailer.sendTranslatedEmail({
        appId: app.id,
        emailName: 'welcome',
        to: { email: 'test@example.com', name: 'John Doe' },
        locale: 'jp',
        values: {
          name: 'John Doe',
          appName: 'Test App',
          link: (text) => `[${text}](http://example.com/token=abcdefg)`,
        },
      });

      expect(mailer.transport.sendMail).toHaveBeenCalledWith({
        attachments: [],
        from: { name: 'Appsemble', address: 'test@example.com' },
        replyTo: { name: 'Appsemble', address: 'test@example.com' },
        html: `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta content="width=device-width, initial-scale=1" name="viewport">
</head>
<body>
<p>How do you do, John Doe?</p>
</body>
</html>
`,
        subject: 'Hello!',
        text: 'How do you do, John Doe?\n',
        to: 'John Doe <test@example.com>',
      });
    });

    it('should pass app email settings to sendEmail', async () => {
      const appWithEmailSettings = await App.create({
        definition: {
          name: 'Test App With Email',
          defaultPage: 'Test Page',
          security: {
            default: {
              role: 'Reader',
              policy: 'everyone',
            },
            roles: {
              Reader: {},
            },
          },
        },
        path: 'test-app-email-settings',
        vapidPublicKey: 'a',
        vapidPrivateKey: 'b',
        OrganizationId: 'testorganization',
        emailName: 'Custom Sender',
        emailHost: 'smtp.example.com',
        emailUser: 'user@example.com',
        emailPassword: encrypt('secret', baseArgv.aesSecret!),
        emailPort: 587,
        emailSecure: true,
      });

      const sendEmailSpy = vi.spyOn(mailer, 'sendEmail').mockResolvedValue();

      await mailer.sendTranslatedEmail({
        appId: appWithEmailSettings.id,
        app: appWithEmailSettings,
        emailName: 'welcome',
        from: 'Custom Sender',
        to: { email: 'newuser@example.com', name: 'New User' },
        locale: 'en',
        values: {
          name: 'New User',
          appName: 'Test App With Email',
          link: (text) => `[${text}](http://example.com/token=abcdefg)`,
        },
      });

      expect(sendEmailSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          app: expect.objectContaining({
            emailHost: 'smtp.example.com',
            emailUser: 'user@example.com',
            emailPassword: expect.anything(),
            emailPort: 587,
            emailSecure: true,
            emailName: 'Custom Sender',
          }),
        }),
      );

      sendEmailSpy.mockRestore();
    });

    describe.each(supportedLocales)('%s', (locale) => {
      it('should support %s', () => {
        expect(supportedLocales.includes(locale)).toBeTruthy();
      });
    });

    describe.each(Object.entries(tests))('%s', (name, testValues) => {
      describe.each(supportedLocales)('%s', (locale) => {
        it.each(testValues)(`should render ${name} %# for locale ${locale}`, async (values) => {
          await mailer.sendTranslatedEmail({
            appId: app.id,
            emailName: name,
            to: {
              email: 'test@example.com',
              ...(values.name === 'null' ? {} : { name: values.name }),
            },
            values: values as any,
            locale,
          });

          expect(mailer.transport.sendMail).toHaveBeenCalledTimes(1);
          const email = (mailer.transport.sendMail as Mock).mock.calls[0][0];

          // Translations are maintained externally, so assert the rendered structure, not the
          // wording.
          expect(email.to).toBe(
            values.name === 'null' ? 'test@example.com' : `${values.name} <test@example.com>`,
          );
          expect(email.subject).toBeTruthy();
          expect(email.html).toMatch(/^<!doctype html>\n<html /);
          expect(email.html).toContain('</html>');
          expect(email.text.trim()).not.toBe('');
          // An unsubstituted placeholder means the message failed to format.
          expect(email.subject).not.toMatch(/[{}]/);
          expect(email.text).not.toMatch(/[{}]/);
        });
      });
    });
  });

  describe('copyToSentFolder', () => {
    beforeEach(() => {
      setArgv({ ...baseArgv, imapCopyToSentFolder: true, imapHost: 'test' });
      vi.useFakeTimers({
        shouldAdvanceTime: true,
      });
      // https://github.com/vitest-dev/vitest/issues/1154#issuecomment-1138717832
      vi.clearAllTimers();
      vi.setSystemTime(0);
    });

    afterEach(() => {
      vi.runOnlyPendingTimers();
      vi.useRealTimers();
    });

    it('should support cc and bcc for emails', async () => {
      mailer.transport = {
        sendMail: vi.fn(),
      } as Partial<Transporter> as Transporter;
      const mockedLock: Partial<MailboxLockObject> = {
        release: vi.fn(),
      };
      const mockedFlow: Partial<ImapFlow> = {
        connect: vi.fn(),
        getMailboxLock: vi.fn().mockResolvedValue(mockedLock),
        append:
          vi.fn<
            (path: string, content: string, flags: string[]) => ReturnType<ImapFlow['append']>
          >(),
        logout: vi.fn(),
      };
      vi.spyOn(mailer, 'createImapFlow').mockReturnValue(mockedFlow as ImapFlow);
      const copyToSentFolderSpy = vi.spyOn(mailer, 'copyToSentFolder');
      vi.setSystemTime(0);
      await mailer.sendEmail({
        to: 'Me <test@example.com>',
        cc: 'test+cc@example.com',
        bcc: 'test+bcc@example.com',
        from: 'test@example.com',
        subject: 'Test',
        text: 'Test',
        html: '<p>Test</p>',
        attachments: [],
      });
      expect(mailer.transport.sendMail).toHaveBeenCalledWith({
        to: 'Me <test@example.com>',
        from: { name: 'test@example.com', address: 'test@example.com' },
        replyTo: { name: 'test@example.com', address: 'test@example.com' },
        cc: 'test+cc@example.com',
        bcc: 'test+bcc@example.com',
        subject: 'Test',
        text: 'Test',
        html: '<p>Test</p>',
        attachments: [],
      });
      expect(copyToSentFolderSpy.mock.calls).toHaveLength(1);
    });

    it('should copy the email to the sent folder', async () => {
      mailer.transport = {
        sendMail: vi.fn(),
      } as Partial<Transporter> as Transporter;
      const mockedLock: Partial<MailboxLockObject> = {
        release: vi.fn(),
      };
      const mockedFlow: Partial<ImapFlow> = {
        connect: vi.fn(),
        getMailboxLock: vi.fn().mockResolvedValue(mockedLock),
        append:
          vi.fn<
            (path: string, content: string, flags: string[]) => ReturnType<ImapFlow['append']>
          >(),
        logout: vi.fn(),
      };
      const appendMock = mockedFlow.append as ReturnType<typeof vi.fn>;
      vi.spyOn(mailer, 'createImapFlow').mockReturnValue(mockedFlow as ImapFlow);
      const copyToSentFolderSpy = vi.spyOn(mailer, 'copyToSentFolder');
      vi.setSystemTime(0);
      await mailer.sendEmail({
        to: 'Me <test@example.com>',
        from: 'test@example.com',
        subject: 'Test',
        text: 'Test',
        html: '<p>Test</p>',
        attachments: [],
      });
      expect(mailer.transport.sendMail).toHaveBeenCalledWith({
        to: 'Me <test@example.com>',
        from: { name: 'test@example.com', address: 'test@example.com' },
        replyTo: { name: 'test@example.com', address: 'test@example.com' },
        subject: 'Test',
        text: 'Test',
        html: '<p>Test</p>',
        attachments: [],
      });
      expect(copyToSentFolderSpy.mock.calls).toHaveLength(1);
      expect(appendMock.mock.calls).toHaveLength(1);
      expect(appendMock.mock.calls[0][0]).toBe('Sent');
      const appendCallBody = appendMock.mock.calls[0][1]
        .replaceAll(/^\s*boundary=.*$/gm, '')
        .replaceAll(/^Message-ID: <.*@example\.com>$/gm, '')
        .replaceAll(/^Date: .+$/gm, '')
        .replaceAll(/^-{4}_NmP-.*-Part_1(?:--)?$/gm, '');
      expect(appendCallBody).toMatchSnapshot();
      expect(appendMock.mock.calls[0][2]).toStrictEqual(['\\Seen']);
    });

    it('should send the email if copying it to the sent folder fails', async () => {
      const smtp = await receiveEmail();
      // The IMAP server closes every connection, so the copy fails.
      const imap = await countConnections();
      mailer = new Mailer({
        smtpHost: '127.0.0.1',
        smtpPort: smtp.port,
        imapHost: '127.0.0.1',
        imapPort: imap.port,
      });

      await mailer.sendEmail({
        to: 'test@example.com',
        subject: 'Test',
        text: 'Test',
        html: '<p>Test</p>',
        attachments: [],
      });

      expect(smtp.message).toContain('Subject: Test');
      expect(imap.connections).toBe(1);
    });
  });

  describe('emailQuota', () => {
    let app: App;
    let user: User;

    beforeEach(() => {
      vi.useFakeTimers();
      // https://github.com/vitest-dev/vitest/issues/1154#issuecomment-1138717832
      vi.clearAllTimers();
      vi.setSystemTime(0);
      setArgv({ ...baseArgv, enableAppEmailQuota: true, dailyAppEmailQuota: 3 });
    });

    beforeEach(async () => {
      const server = await createServer();
      await setTestApp(server);
      user = await createTestUser();
      const organization = await Organization.create({
        id: 'testorganization',
        name: 'Test Organization',
      });
      await OrganizationMember.create({
        OrganizationId: organization.id,
        UserId: user.id,
        role: PredefinedOrganizationRole.Owner,
      });
      app = await App.create({
        definition: {
          name: 'Test App',
          defaultPage: 'Test Page',
          security: {
            default: {
              role: 'Reader',
              policy: 'everyone',
            },
            roles: {
              Reader: {},
              Admin: {},
            },
          },
        },
        path: 'test-app',
        vapidPublicKey: 'a',
        vapidPrivateKey: 'b',
        OrganizationId: organization.id,
      });
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('should rate limit emails based on quota (sendTranslatedEmail)', async () => {
      mailer.transport = {
        sendMail: vi.fn(),
      } as Partial<Transporter> as Transporter;

      const email: Parameters<Mailer['sendTranslatedEmail']>[0] = {
        appId: app.id,
        app,
        emailName: 'welcome',
        to: { email: 'test@example.com', name: 'John Doe' },
        locale: 'en',
        values: {
          name: 'John Doe',
          appName: 'Test App',
          link: (text) => `[${text}](https://example.com/token=abcdefg)`,
        },
      };

      await mailer.sendTranslatedEmail(email);
      vi.advanceTimersByTime(60 * 1000);
      await mailer.sendTranslatedEmail(email);
      vi.advanceTimersByTime(60 * 1000);
      await mailer.sendTranslatedEmail(email);
      vi.advanceTimersByTime(60 * 1000);
      expect(mailer.transport.sendMail).toHaveBeenCalledTimes(3);

      await expect(mailer.sendTranslatedEmail(email)).rejects.toThrow('Too many emails sent today');
      expect(mailer.transport.sendMail).toHaveBeenCalledTimes(3);
    });

    it('should rate limit emails based on quota (sendEmail)', async () => {
      mailer.transport = {
        sendMail: vi.fn(),
      } as Partial<Transporter> as Transporter;

      const email: Parameters<Mailer['sendEmail']>[0] = {
        to: 'test@example.com',
        from: 'test@example.com',
        subject: 'Test',
        text: 'Test',
        html: '<p>Test</p>',
        attachments: [],
        app,
      };

      await mailer.sendEmail(email);
      vi.advanceTimersByTime(60 * 1000);
      await mailer.sendEmail(email);
      vi.advanceTimersByTime(60 * 1000);
      await mailer.sendEmail(email);
      vi.advanceTimersByTime(60 * 1000);
      expect(mailer.transport.sendMail).toHaveBeenCalledTimes(3);

      await expect(mailer.sendEmail(email)).rejects.toThrow('Too many emails sent today');
      expect(mailer.transport.sendMail).toHaveBeenCalledTimes(3);
    });

    it('should reset app email quota after midnight UTC', async () => {
      mailer.transport = {
        sendMail: vi.fn(),
      } as Partial<Transporter> as Transporter;

      const email: Parameters<Mailer['sendTranslatedEmail']>[0] = {
        appId: app.id,
        app,
        emailName: 'welcome',
        to: { email: 'test@example.com', name: 'John Doe' },
        locale: 'en',
        values: {
          name: 'John Doe',
          appName: 'Test App',
          link: (text) => `[${text}](https://example.com/token=abcdefg)`,
        },
      };

      await mailer.sendTranslatedEmail(email);
      vi.advanceTimersByTime(60 * 1000);
      await mailer.sendTranslatedEmail(email);
      vi.advanceTimersByTime(60 * 1000);
      await mailer.sendTranslatedEmail(email);
      vi.advanceTimersByTime(60 * 1000);

      expect(mailer.transport.sendMail).toHaveBeenCalledTimes(3);

      await expect(mailer.sendTranslatedEmail(email)).rejects.toThrow('Too many emails sent today');
      expect(mailer.transport.sendMail).toHaveBeenCalledTimes(3);

      // After this, the time should be 1970-01-02T00:00:03.000Z
      vi.advanceTimersByTime(24 * 60 * 60 * 1000);

      await mailer.sendTranslatedEmail(email);
      expect(mailer.transport.sendMail).toHaveBeenCalledTimes(4);
    });

    it('should not rate limit emails sent without an app ID', async () => {
      mailer.transport = {
        sendMail: vi.fn(),
      } as Partial<Transporter> as Transporter;

      const email: Parameters<Mailer['sendEmail']>[0] = {
        to: 'Me <test@example.com>',
        from: 'test@example.com',
        subject: 'Test',
        text: 'Test',
        html: '<p>Test</p>',
        attachments: [],
      };

      await mailer.sendEmail(email);
      vi.advanceTimersByTime(60 * 1000);
      await mailer.sendEmail(email);
      vi.advanceTimersByTime(60 * 1000);
      await mailer.sendEmail(email);
      vi.advanceTimersByTime(60 * 1000);
      await mailer.sendEmail(email);
      vi.advanceTimersByTime(60 * 1000);
      expect(mailer.transport.sendMail).toHaveBeenCalledTimes(4);
    });

    it('should not rate limit emails if the enableAppEmailQuota flag is not set', async () => {
      setArgv({ ...baseArgv, enableAppEmailQuota: false, dailyAppEmailQuota: 3 });
      mailer.transport = {
        sendMail: vi.fn(),
      } as Partial<Transporter> as Transporter;

      const email: Parameters<Mailer['sendEmail']>[0] = {
        to: 'Me <test@example.com>',
        from: 'test@example.com',
        subject: 'Test',
        text: 'Test',
        html: '<p>Test</p>',
        attachments: [],
        app,
      };
      const translatedEmail: Parameters<Mailer['sendTranslatedEmail']>[0] = {
        appId: app.id,
        app,
        emailName: 'welcome',
        to: { email: 'test@example.com', name: 'John Doe' },
        locale: 'en',
        values: {
          name: 'John Doe',
          appName: 'Test App',
          link: (text) => `[${text}](https://example.com/token=abcdefg)`,
        },
      };

      await mailer.sendTranslatedEmail(translatedEmail);
      vi.advanceTimersByTime(60 * 1000);
      await mailer.sendTranslatedEmail(translatedEmail);
      vi.advanceTimersByTime(60 * 1000);
      await mailer.sendTranslatedEmail(translatedEmail);
      vi.advanceTimersByTime(60 * 1000);
      await mailer.sendTranslatedEmail(translatedEmail);
      expect(mailer.transport.sendMail).toHaveBeenCalledTimes(4);

      vi.advanceTimersByTime(60 * 1000);
      await mailer.sendEmail(email);
      vi.advanceTimersByTime(60 * 1000);
      await mailer.sendEmail(email);
      vi.advanceTimersByTime(60 * 1000);
      await mailer.sendEmail(email);
      vi.advanceTimersByTime(60 * 1000);
      await mailer.sendEmail(email);
      expect(mailer.transport.sendMail).toHaveBeenCalledTimes(8);
    });

    it('should alert organization owners when the app email quota is exceeded', async () => {
      setArgv({
        ...baseArgv,
        enableAppEmailQuota: true,
        dailyAppEmailQuota: 3,
        enableAppEmailQuotaAlerts: true,
      });
      mailer.transport = {
        sendMail: vi.fn(),
      } as Partial<Transporter> as Transporter;

      const email: Parameters<Mailer['sendTranslatedEmail']>[0] = {
        appId: app.id,
        app,
        emailName: 'welcome',
        to: { email: 'test@example.com', name: 'John Doe' },
        locale: 'en',
        values: {
          name: 'John Doe',
          appName: 'Test App',
          link: (text) => `[${text}](https://example.com/token=abcdefg)`,
        },
      };

      await mailer.sendTranslatedEmail(email);
      vi.advanceTimersByTime(60 * 1000);
      await mailer.sendTranslatedEmail(email);
      vi.advanceTimersByTime(60 * 1000);
      await mailer.sendTranslatedEmail(email);
      vi.advanceTimersByTime(60 * 1000);

      expect(mailer.transport.sendMail).toHaveBeenNthCalledWith(
        3,
        expect.objectContaining({
          subject: 'Email quota hit',
        }),
      );

      expect(mailer.transport.sendMail).toHaveBeenNthCalledWith(
        4,
        expect.objectContaining({
          subject: 'Welcome to Test App',
        }),
      );
    });
  });

  describe('error handling', () => {
    beforeEach(async () => {
      const server = await createServer();
      await setTestApp(server);
    });

    const email: Parameters<Mailer['sendEmail']>[0] = {
      to: 'test@example.com',
      from: 'test@example.com',
      subject: 'Test',
      text: 'Test',
      html: '<p>Test</p>',
      attachments: [],
    };

    it('should raise a generic error', async () => {
      mailer.transport = {
        sendMail: vi.fn().mockRejectedValue({}),
      } as Partial<Transporter> as Transporter;

      await expect(() => mailer.sendEmail(email)).rejects.toThrow(
        'Something went wrong when sending the email.',
      );
    });

    it('should raise a eenvelope error', async () => {
      mailer.transport = {
        sendMail: vi.fn().mockRejectedValue({
          code: 'EENVELOPE',
        }),
      } as Partial<Transporter> as Transporter;

      await expect(() => mailer.sendEmail(email)).rejects.toThrow(
        'Unable to determine the sender or recipient of the message.',
      );
    });
  });

  describe('app SMTP settings', () => {
    let app: App;

    async function sendAppEmail(emailHost: string, emailPort: number): Promise<void> {
      await app.update({
        emailHost,
        emailName: 'Test',
        emailPassword: encrypt('secret', baseArgv.aesSecret!),
        emailPort,
        emailSecure: false,
        emailUser: 'user@example.com',
      });
      await mailer.sendEmail({
        to: 'test@example.com',
        subject: 'Test',
        text: 'Test',
        html: '<p>Test</p>',
        app,
      });
    }

    beforeEach(async () => {
      vi.stubEnv('VITEST_CONF_ALLOW_PRIVATE_IP_PROXY', '');
      await Organization.create({ id: 'testorganization' });
      app = await App.create({
        OrganizationId: 'testorganization',
        definition: { name: 'Test', defaultPage: 'Test' },
        vapidPublicKey: 'a',
        vapidPrivateKey: 'b',
      });
    });

    afterEach(() => {
      vi.unstubAllEnvs();
    });

    it.each(['127.0.0.1', 'localhost'])(
      'should not connect to an SMTP server at %s',
      async (emailHost) => {
        const target = await countConnections();

        await expect(sendAppEmail(emailHost, target.port)).rejects.toThrow(/is not allowed/);
        expect(target.connections).toBe(0);
      },
    );

    it('should reject an invalid SMTP port', async () => {
      vi.stubEnv('SSRF_ALLOW_IP_ADDRESS_LIST', '127.0.0.1');

      await expect(sendAppEmail('127.0.0.1', 70_000)).rejects.toThrow(/Port should be/);
    });

    it('should send email through an SMTP server on an allowed address', async () => {
      vi.stubEnv('SSRF_ALLOW_IP_ADDRESS_LIST', '127.0.0.1');
      const smtp = await receiveEmail();

      await sendAppEmail('127.0.0.1', smtp.port);

      expect(smtp.message).toContain('Subject: Test');
    });

    it('should close the connection to the app’s SMTP server after sending', async () => {
      vi.stubEnv('SSRF_ALLOW_IP_ADDRESS_LIST', '127.0.0.1');
      const smtp = await receiveEmail();

      await sendAppEmail('127.0.0.1', smtp.port);

      await vi.waitFor(() => expect(smtp.closed).toBe(1));
    });
  });

  describe('inherited SMTP connection', () => {
    let app: App;
    let serverSmtp: ReceivedEmail;

    beforeEach(async () => {
      // An installation's own relay may listen on a private address.
      vi.stubEnv('VITEST_CONF_ALLOW_PRIVATE_IP_PROXY', '');
      serverSmtp = await receiveEmail();
      setArgv({
        ...baseArgv,
        smtpHost: '127.0.0.1',
        smtpPort: serverSmtp.port,
        smtpUser: 'appsemble',
        smtpPass: 'server-password',
        smtpFrom: 'Appsemble <noreply@appsemble.example>',
      });
      mailer = new Mailer(argv);
      await Organization.create({ id: 'amsterdam', name: 'Amsterdam' });
      app = await App.create({
        OrganizationId: 'amsterdam',
        definition: { name: 'Parking permits', defaultPage: 'Home' },
        vapidPublicKey: 'a',
        vapidPrivateKey: 'b',
      });
    });

    afterEach(() => {
      mailer.transport.close();
      vi.unstubAllEnvs();
    });

    async function setOrganizationConnection(
      port: number,
      { locked = false, ...value }: Partial<AppEmailConnection> & { locked?: boolean } = {},
    ): Promise<void> {
      await DeploymentAppSetting.create({
        locked,
        OrganizationId: 'amsterdam',
        group: 'email',
        value: {
          host: '127.0.0.1',
          port,
          secure: false,
          user: 'apps@amsterdam.example',
          name: 'City of Amsterdam',
          ...value,
        },
        secrets: encrypt(JSON.stringify({ password: 'secret' }), baseArgv.aesSecret!),
      });
    }

    async function setAppConnection(port: number): Promise<void> {
      vi.stubEnv('SSRF_ALLOW_IP_ADDRESS_LIST', '127.0.0.1');
      await app.update({
        emailHost: '127.0.0.1',
        emailPort: port,
        emailSecure: false,
        emailUser: 'permits@example.com',
        emailPassword: encrypt('secret', baseArgv.aesSecret!),
      });
    }

    function sendAppEmail(from?: string): Promise<void> {
      return mailer.sendEmail({
        to: 'resident@example.com',
        from,
        subject: 'Your permit',
        text: 'Test',
        html: '<p>Test</p>',
        app,
      });
    }

    it('should send email of an app without its own connection through its organization', async () => {
      const smtp = await receiveEmail();
      await setOrganizationConnection(smtp.port);

      await sendAppEmail();

      expect(smtp.mailFrom).toStrictEqual(['apps@amsterdam.example']);
      expect(smtp.message).toContain('From: City of Amsterdam <apps@amsterdam.example>');
      expect(serverSmtp.message).toBe('');
    });

    it('should send from the sender address of the organization connection', async () => {
      const smtp = await receiveEmail();
      await setOrganizationConnection(smtp.port, { from: 'parkeren@amsterdam.example' });

      await sendAppEmail();

      expect(smtp.mailFrom).toStrictEqual(['parkeren@amsterdam.example']);
      expect(smtp.message).toContain('From: City of Amsterdam <parkeren@amsterdam.example>');
    });

    it('should send through an organization relay without authentication', async () => {
      const smtp = await receiveEmail();
      await DeploymentAppSetting.create({
        OrganizationId: 'amsterdam',
        group: 'email',
        value: {
          host: '127.0.0.1',
          port: smtp.port,
          secure: false,
          from: 'apps@amsterdam.example',
        },
      });

      await sendAppEmail();

      expect(smtp.mailFrom).toStrictEqual(['apps@amsterdam.example']);
      expect(smtp.message).toContain('Subject: Your permit');
    });

    it('should keep a sender name with address syntax in it intact', async () => {
      const smtp = await receiveEmail();
      await setOrganizationConnection(smtp.port);
      await app.update({ emailName: 'Amsterdam: Parking (permits)' });

      await sendAppEmail();

      expect(smtp.message).toContain(
        'From: "Amsterdam: Parking (permits)" <apps@amsterdam.example>',
      );
    });

    it('should close the connection to the organization’s SMTP server after sending', async () => {
      const smtp = await receiveEmail();
      await setOrganizationConnection(smtp.port);

      await sendAppEmail();

      await vi.waitFor(() => expect(smtp.closed).toBe(1));
    });

    it('should name emails after the app when the app names its emails', async () => {
      const smtp = await receiveEmail();
      await setOrganizationConnection(smtp.port);

      await sendAppEmail('Parking permits');

      expect(smtp.message).toContain('From: Parking permits <apps@amsterdam.example>');
    });

    it('should name built-in emails after the app when the app has an email name', async () => {
      const smtp = await receiveEmail();
      await setOrganizationConnection(smtp.port);
      await app.update({ emailName: 'Parking permits' });

      await mailer.sendTranslatedEmail({
        to: { email: 'resident@example.com' },
        emailName: 'appInvite',
        app,
        appId: app.id,
        values: { link: (text) => text, name: 'Resident', appName: 'Parking permits' },
      });

      expect(smtp.message).toContain('From: Parking permits <apps@amsterdam.example>');
    });

    it('should prefer the app’s own connection over its organization’s', async () => {
      const organizationSmtp = await receiveEmail();
      const appSmtp = await receiveEmail();
      await setOrganizationConnection(organizationSmtp.port);
      await setAppConnection(appSmtp.port);

      await sendAppEmail();

      expect(appSmtp.message).toContain('From: Appsemble <permits@example.com>');
      expect(organizationSmtp.message).toBe('');
    });

    it('should send through a locked organization connection despite the app’s own', async () => {
      const organizationSmtp = await receiveEmail();
      const appSmtp = await receiveEmail();
      await setOrganizationConnection(organizationSmtp.port, { locked: true });
      await setAppConnection(appSmtp.port);

      await sendAppEmail();

      expect(organizationSmtp.message).toContain('Subject: Your permit');
      expect(appSmtp.message).toBe('');
    });

    it('should send through a locked server connection despite the organization’s and app’s', async () => {
      await DeploymentAppSetting.create({ OrganizationId: null, group: 'email', locked: true });
      const organizationSmtp = await receiveEmail();
      const appSmtp = await receiveEmail();
      await setOrganizationConnection(organizationSmtp.port);
      await setAppConnection(appSmtp.port);

      await sendAppEmail();

      expect(serverSmtp.mailFrom).toStrictEqual(['noreply@appsemble.example']);
      expect(serverSmtp.message).toContain('Subject: Your permit');
      expect(organizationSmtp.message).toBe('');
      expect(appSmtp.message).toBe('');
    });

    it('should send through the server when the organization has no connection', async () => {
      await Organization.create({ id: 'other', name: 'Other' });
      await DeploymentAppSetting.create({
        OrganizationId: 'other',
        group: 'email',
        value: { host: '127.0.0.1', port: 1, secure: false, user: 'apps@example.com' },
        secrets: encrypt(JSON.stringify({ password: 'secret' }), baseArgv.aesSecret!),
      });

      await sendAppEmail();

      expect(serverSmtp.message).toContain('From: Appsemble <noreply@appsemble.example>');
    });

    it('should send through the organization when the app has an SMTP host without a user and password', async () => {
      const smtp = await receiveEmail();
      await setOrganizationConnection(smtp.port);
      vi.stubEnv('SSRF_ALLOW_IP_ADDRESS_LIST', '127.0.0.1');
      const appSmtp = await receiveEmail();
      await app.update({ emailHost: '127.0.0.1', emailPort: appSmtp.port });

      await sendAppEmail();

      expect(smtp.message).toContain('From: City of Amsterdam <apps@amsterdam.example>');
      expect(appSmtp.message).toBe('');
    });
  });

  describe('logging', () => {
    const text = 'Reset your password [here](https://example.com/reset?token=abcdefg).';
    const { level } = logger;

    afterEach(() => {
      logger.level = level;
      vi.unstubAllGlobals();
    });

    async function sendAndReadLog(): Promise<string> {
      let log = '';
      // Winston and nodemailer both log through the global console.
      vi.stubGlobal(
        'console',
        new Console(
          new Writable({
            write(chunk, encoding, callback) {
              log += chunk;
              callback();
            },
          }),
        ),
      );
      await mailer.sendEmail({
        to: 'test@example.com',
        subject: 'Reset your password',
        text,
        html: '<p>Reset your password</p>',
        attachments: [],
      });
      return log;
    }

    it('should leave the body out of the logs at the verbosity of the Helm chart', async () => {
      // The Helm chart starts the server with -vv, which logs at the most verbose level.
      logger.level = 'silly';
      setArgv({ ...baseArgv, imapCopyToSentFolder: true });
      const smtp = await receiveEmail();
      mailer = new Mailer({ ...argv, smtpHost: '127.0.0.1', smtpPort: smtp.port });

      const log = await sendAndReadLog();

      expect(log).toContain('Subject: Reset your password');
      expect(log).not.toContain('abcdefg');
    });

    it('should log the body when SMTP is not configured', async () => {
      logger.level = 'info';

      expect(await sendAndReadLog()).toContain('token=abcdefg');
    });
  });
});
