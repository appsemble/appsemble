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
  AppEmailQuotaLog,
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

    /**
     * Send the emails of the test to an SMTP server which receives them.
     *
     * @returns The emails the SMTP server receives.
     */
    async function receive(): Promise<ReceivedEmail> {
      const smtp = await receiveEmail();
      mailer = new Mailer({ ...argv, smtpHost: '127.0.0.1', smtpPort: smtp.port });
      onTestFinished(() => mailer.transport.close());
      return smtp;
    }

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
      const smtp = await receive();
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

      expect(smtp.rcptTo).toStrictEqual(['test@example.com']);
      expect(smtp.message).toContain('From: Appsemble <test@example.com>');
      expect(smtp.message).toContain('Reply-To: Appsemble <test@example.com>');
      expect(smtp.message).toContain('To: John Doe <test@example.com>');
      expect(smtp.message).toContain('Subject: Welcome to Test App');
      expect(smtp.message).toContain('Hello John Doe,');
      expect(smtp.message).toContain('Thank you for registering your account.');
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
      const smtp = await receive();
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

      expect(smtp.message).toContain('Subject: Welcome to Test App');
      expect(smtp.message).toContain('Thank you for registering your account.');
    });

    it('should use an app’s email translations', async () => {
      const smtp = await receive();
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

      expect(smtp.message).toContain('Subject: Aangenaam!');
      expect(smtp.message).toContain('<p>Hoi John Doe!</p>');
    });

    it('should use an app’s email translations for the base language if the selected locale isn’t directly translated', async () => {
      const smtp = await receive();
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

      expect(smtp.message).toContain('Subject: Aangenaam!');
      expect(smtp.message).toContain('<p>Hoi John Doe!</p>');
    });

    it('should use an app’s english email translation overrides if the base language if the selected locale isn’t translated', async () => {
      const smtp = await receive();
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

      expect(smtp.message).toContain('Subject: Hello!');
      expect(smtp.message).toContain('<p>How do you do, John Doe?</p>');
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
      const smtp = await receiveEmail();
      mailer = new Mailer({ ...argv, smtpHost: '127.0.0.1', smtpPort: smtp.port });
      onTestFinished(() => mailer.transport.close());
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
      expect(smtp.rcptTo).toStrictEqual([
        'test@example.com',
        'test+cc@example.com',
        'test+bcc@example.com',
      ]);
      expect(smtp.message).toContain('Cc: test+cc@example.com');
      expect(smtp.message).not.toContain('test+bcc@example.com');
      expect(copyToSentFolderSpy.mock.calls).toHaveLength(1);
    });

    it('should copy the email to the sent folder', async () => {
      const smtp = await receiveEmail();
      mailer = new Mailer({ ...argv, smtpHost: '127.0.0.1', smtpPort: smtp.port });
      onTestFinished(() => mailer.transport.close());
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
      expect(smtp.message).toContain('From: "test@example.com" <test@example.com>');
      expect(smtp.message).toContain('Subject: Test');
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

    it('should send from the user of the server when the server has no sender address', async () => {
      setArgv({ ...argv, smtpUser: 'relay@appsemble.example', smtpFrom: undefined });

      await sendAppEmail();

      expect(serverSmtp.mailFrom).toStrictEqual(['relay@appsemble.example']);
    });

    it('should send email of an app through the server when the server sender address is unparsable', async () => {
      setArgv({ ...argv, smtpFrom: 'Appsemble <noreply@appsemble.example' });

      await sendAppEmail();

      expect(serverSmtp.message).toContain('Subject: Your permit');
    });

    it.each([
      { missing: 'a user and password', values: {} },
      { missing: 'a password', values: { emailUser: 'permits@example.com' } },
      { missing: 'a user', values: { emailPassword: encrypt('secret', baseArgv.aesSecret!) } },
    ])(
      'should send through the organization when the app has an SMTP host without $missing',
      async ({ values }) => {
        const smtp = await receiveEmail();
        await setOrganizationConnection(smtp.port);
        vi.stubEnv('SSRF_ALLOW_IP_ADDRESS_LIST', '127.0.0.1');
        const appSmtp = await receiveEmail();
        await app.update({ emailHost: '127.0.0.1', emailPort: appSmtp.port, ...values });

        await sendAppEmail();

        expect(smtp.message).toContain('From: City of Amsterdam <apps@amsterdam.example>');
        expect(appSmtp.message).toBe('');
      },
    );

    it('should name an email after the email action, else the app, else the connection', async () => {
      const smtp = await receiveEmail();
      await setOrganizationConnection(smtp.port);
      await app.update({ emailName: 'Parking permits' });

      await sendAppEmail('Permit desk');
      await sendAppEmail();
      await app.update({ emailName: null });
      await sendAppEmail();

      expect(smtp.message.match(/^From: .*$/gm)).toStrictEqual([
        'From: Permit desk <apps@amsterdam.example>',
        'From: Parking permits <apps@amsterdam.example>',
        'From: City of Amsterdam <apps@amsterdam.example>',
      ]);
    });

    it('should count emails through the server connection against the quota of the app', async () => {
      setArgv({ ...argv, enableAppEmailQuota: true, dailyAppEmailQuota: 1 });

      await sendAppEmail();

      await expect(sendAppEmail()).rejects.toThrow('Too many emails sent today');
      expect(serverSmtp.mailFrom).toHaveLength(1);
    });

    it.each(['organization', 'app'])(
      'should not count emails through the %s connection against the quota of the app',
      async (level) => {
        setArgv({ ...argv, enableAppEmailQuota: true, dailyAppEmailQuota: 1 });
        const smtp = await receiveEmail();
        await (level === 'organization'
          ? setOrganizationConnection(smtp.port)
          : setAppConnection(smtp.port));

        await sendAppEmail();
        await sendAppEmail();

        expect(smtp.mailFrom).toHaveLength(2);
        expect(await AppEmailQuotaLog.count({ where: { AppId: app.id } })).toBe(0);
      },
    );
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
