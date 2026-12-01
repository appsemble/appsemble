import { describe, expect, it } from 'vitest';

import { down, up } from './0.42.6.js';
import { App, getDB, Organization } from '../../models/index.js';

describe('migration 0.42.6', () => {
  it('should clear app email names stored as the text null', async () => {
    await Organization.create({ id: 'org' });
    const names = ['null', 'Parking permits', null];
    const apps = await Promise.all(
      names.map((emailName, index) =>
        App.create({
          OrganizationId: 'org',
          path: `app-${index}`,
          definition: { name: `App ${index}`, defaultPage: 'Home' },
          vapidPublicKey: 'a',
          vapidPrivateKey: 'b',
          emailName,
        }),
      ),
    );

    const db = getDB();
    await db.transaction(async (transaction) => {
      await down(transaction, db);
      await up(transaction, db);
    });

    const migrated = await Promise.all(apps.map((app) => app.reload()));
    expect(migrated.map(({ emailName }) => emailName)).toStrictEqual([
      null,
      'Parking permits',
      null,
    ]);
  });
});
