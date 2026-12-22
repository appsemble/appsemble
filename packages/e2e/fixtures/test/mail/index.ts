import { test as base } from '@playwright/test';
import { MailpitClient } from 'mailpit-api';

const mailpitURL = process.env.MAILPIT_URL ?? 'http://localhost:8025';

export const test = base.extend<
  object,
  { workerStorageState: string; mailpit: MailpitClient }
>({
  mailpit: [
    async ({}, use) => {
      const mailpit = new MailpitClient(mailpitURL);
      await use(mailpit);
    },
    { scope: 'worker' },
  ],
});
