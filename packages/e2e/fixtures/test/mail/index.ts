import { test as base } from '@playwright/test';
import { MailpitClient, type MailpitMessageSummaryResponse } from 'mailpit-api';

const mailpitURL = process.env.MAILPIT_URL ?? 'http://localhost:8025';

export interface MailFixtures {
  /**
   * Client for the Mailpit API.
   */
  mailpit: MailpitClient;

  /**
   * Emails to delete automatically after the current test.
   */
  ephemeralEmails: Pick<MailpitMessageSummaryResponse, 'ID'>[];
}

// Omit<MailFixtures, 'mailpit'> selects everything except mailpit, making trackedEmails test-scoped.
// Pick<MailFixtures, 'mailpit'> selects only mailpit, making it worker-scoped.
export const test = base.extend<Omit<MailFixtures, 'mailpit'>, Pick<MailFixtures, 'mailpit'>>({
  mailpit: [
    async ({}, use) => {
      const mailpit = new MailpitClient(mailpitURL);
      await use(mailpit);
    },
    { scope: 'worker' },
  ],

  async ephemeralEmails({ mailpit }, use) {
    const emails: Pick<MailpitMessageSummaryResponse, 'ID'>[] = [];

    try {
      await use(emails);
    } finally {
      if (emails.length) {
        await mailpit.deleteMessages({ IDs: emails.map(({ ID }) => ID) });
      }
    }
  },
});
