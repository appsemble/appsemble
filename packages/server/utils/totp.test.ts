import { PredefinedOrganizationRole } from '@appsemble/types';
import { type Context } from 'koa';
import { generateSecret, generateSync } from 'otplib';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { setArgv } from './argv.js';
import { encrypt } from './crypto.js';
import { createTestAppMember, createTestUser } from './test/authorization.js';
import { assertTotpToken } from './totp.js';
import {
  App,
  type AppMember as AppMemberType,
  getAppDB,
  Organization,
  OrganizationMember,
} from '../models/index.js';

let app: App;
let secret: string;
let appMember: AppMemberType;

/**
 * A minimal stand in for a Koa context, which is all `throwKoaError` touches.
 *
 * @returns A context which throws the error `throwKoaError` writes to it.
 */
function createContext(): Context {
  const ctx = {
    response: {} as Context['response'],
    throw() {
      throw new Error((ctx.response.body as { message: string }).message);
    },
  };
  return ctx as unknown as Context;
}

beforeEach(async () => {
  setArgv({ host: 'http://localhost', secret: 'test', aesSecret: 'test' });
  const user = await createTestUser();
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
    definition: { name: 'Test App', defaultPage: 'Test Page' },
    path: 'test-app',
    vapidPublicKey: 'a',
    vapidPrivateKey: 'b',
    OrganizationId: organization.id,
    totp: 'enabled',
  });
  secret = generateSecret();
  appMember = await createTestAppMember(app.id);
  await appMember.update({ totpEnabled: true, totpSecret: encrypt(secret, 'test') });
});

describe('assertTotpToken', () => {
  it('should resolve the counter against a single epoch', async () => {
    const { AppMember } = await getAppDB(app.id);
    // A code for the step starting at 0, generated just before the step boundary.
    const token = generateSync({ secret, epoch: 29 });

    // The clock ticks over the boundary between the two reads a naive implementation does: one for
    // its own counter arithmetic, and one inside otplib. Both have to land on the same counter, or
    // the code below can be replayed.
    const member = (await AppMember.findByPk(appMember.id))!;
    const clock = vi.spyOn(Date, 'now').mockReturnValueOnce(29_999).mockReturnValue(30_001);

    await assertTotpToken(createContext(), member, token, 401);

    clock.mockRestore();
    expect((await AppMember.findByPk(appMember.id))?.totpLastCounter).toBe(0);

    const replayMember = (await AppMember.findByPk(appMember.id))!;
    vi.spyOn(Date, 'now').mockReturnValue(30_001);
    await expect(assertTotpToken(createContext(), replayMember, token, 401)).rejects.toThrow(
      'TOTP token already used',
    );
    vi.restoreAllMocks();
    expect((await AppMember.findByPk(appMember.id))?.totpLastCounter).toBe(0);
  });

  it('should accept a code from one step before until one step after its own for a 10 byte secret', async () => {
    const { AppMember } = await getAppDB(app.id);
    await appMember.update({ totpSecret: encrypt('ABCDEFGHIJKLMNOP', 'test') });

    const isAccepted = async (time: number): Promise<boolean> => {
      await AppMember.update({ totpLastCounter: null }, { where: { id: appMember.id } });
      const member = (await AppMember.findByPk(appMember.id))!;
      vi.spyOn(Date, 'now').mockReturnValue(time);
      return assertTotpToken(createContext(), member, '625848', 401).then(
        () => true,
        () => false,
      );
    };

    // Authenticator apps show this code for this secret from second 60 until second 90.
    expect(await isAccepted(29_999)).toBe(false);
    expect(await isAccepted(30_000)).toBe(true);
    expect(await isAccepted(119_999)).toBe(true);
    expect(await isAccepted(120_000)).toBe(false);
  });

  it('should reject a code if the secret was reset after the member was read', async () => {
    const { AppMember } = await getAppDB(app.id);
    const member = (await AppMember.findByPk(appMember.id))!;
    await AppMember.update(
      { totpEnabled: false, totpLastCounter: null, totpSecret: null },
      { where: { id: appMember.id } },
    );

    await expect(
      assertTotpToken(createContext(), member, generateSync({ secret }), 401, 'jti'),
    ).rejects.toThrow('TOTP token already used');
    expect((await AppMember.findByPk(appMember.id))?.totpConsumedJti).toBeNull();
  });

  it('should spend a pending token only once when codes are verified concurrently', async () => {
    const { AppMember } = await getAppDB(app.id);
    vi.spyOn(Date, 'now').mockReturnValue(0);
    // Codes for two different counters, both within the verification window, so only the pending
    // token they share can reject one of them.
    const codes = [generateSync({ secret, epoch: 0 }), generateSync({ secret, epoch: 30 })];
    // Both requests read the member before either of them spends the token.
    const members = await Promise.all(codes.map(() => AppMember.findByPk(appMember.id)));

    const results = await Promise.allSettled(
      codes.map((code, index) =>
        assertTotpToken(createContext(), members[index]!, code, 401, 'jti'),
      ),
    );

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);
    expect((await AppMember.findByPk(appMember.id))?.totpConsumedJti).toBe('jti');
  });

  it('should not count a replayed code as a failed attempt', async () => {
    const { AppMember } = await getAppDB(app.id);
    vi.spyOn(Date, 'now').mockReturnValue(0);
    const token = generateSync({ secret, epoch: 0 });
    await assertTotpToken(createContext(), (await AppMember.findByPk(appMember.id))!, token, 401);

    for (let replay = 0; replay < 5; replay += 1) {
      await expect(
        assertTotpToken(createContext(), (await AppMember.findByPk(appMember.id))!, token, 401),
      ).rejects.toThrow('TOTP token already used');
    }

    const updated = await AppMember.findByPk(appMember.id);
    expect(updated?.totpFailedAttempts).toBe(0);
    expect(updated?.totpLockedUntil).toBeNull();

    // A wrong code still counts.
    await expect(
      assertTotpToken(createContext(), (await AppMember.findByPk(appMember.id))!, '000000', 401),
    ).rejects.toThrow('Invalid TOTP token');
    expect((await AppMember.findByPk(appMember.id))?.totpFailedAttempts).toBe(1);
  });

  it('should register the lockout in the same statement as the failed attempt', async () => {
    const { AppMember } = await getAppDB(app.id);
    const now = Date.UTC(2000, 0, 1);
    vi.spyOn(Date, 'now').mockReturnValue(now);

    for (let attempt = 1; attempt <= 5; attempt += 1) {
      await expect(
        assertTotpToken(createContext(), (await AppMember.findByPk(appMember.id))!, '000000', 401),
      ).rejects.toThrow('Invalid TOTP token');

      const updated = await AppMember.findByPk(appMember.id);
      expect(updated?.totpFailedAttempts).toBe(attempt);
      expect(updated?.totpLockedUntil).toStrictEqual(
        attempt < 5 ? null : new Date(now + 15 * 60 * 1000),
      );
    }
  });
});
