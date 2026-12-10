import { basicAuth } from '@appsemble/node-utils';
import { type OrganizationSsoConfiguration } from '@appsemble/types';
import { jwtPattern } from '@appsemble/utils';
import { type AxiosResponse } from 'axios';
import { request, setTestApp } from 'axios-test-instance';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  EmailAuthorization,
  Organization,
  OrganizationMember,
  type User,
} from '../../../../models/index.js';
import { MAX_PASSWORD_LOGIN_ATTEMPTS } from '../../../../middleware/authentication.js';
import { setArgv } from '../../../../utils/argv.js';
import { createServer } from '../../../../utils/createServer.js';
import { applyOrganizationSsoConfiguration } from '../../../../utils/organizationSso.js';
import { createTestUser } from '../../../../utils/test/authorization.js';

let user: User;

function login(email: string, password = 'testpassword', ip = '192.0.2.1'): Promise<AxiosResponse> {
  return request.post('/api/auth/email/login', undefined, {
    headers: { authorization: basicAuth(email, password), 'x-forwarded-for': ip },
  });
}

describe('loginUserWithEmail', () => {
  beforeAll(async () => {
    setArgv({
      host: 'http://localhost',
      secret: 'test',
      aesSecret: 'test-encryption',
      organizationSsoIssuers: 'https://identity.example.com',
      proxy: true,
    });
    const server = await createServer();
    await setTestApp(server);
  });

  beforeEach(async () => {
    user = await createTestUser();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('should log in with a verified email', async () => {
    const response = await login('test@example.com');

    expect(response).toMatchObject({
      status: 200,
      data: { access_token: expect.stringMatching(jwtPattern) },
    });
  });

  it('should log in with an unverified email', async () => {
    await EmailAuthorization.create({ UserId: user.id, email: 'unverified@example.com' });

    const response = await login('unverified@example.com');

    expect(response).toMatchObject({
      status: 200,
      data: { access_token: expect.stringMatching(jwtPattern) },
    });
  });

  it('should refuse an unknown email', async () => {
    const response = await login('unknown@example.com');

    expect(response.status).toBe(401);
  });

  it('should limit failed logins for each email from each IP address', async () => {
    await createTestUser('colleague@example.com');
    const failures: number[] = [];
    for (let attempt = 0; attempt < MAX_PASSWORD_LOGIN_ATTEMPTS; attempt += 1) {
      failures.push((await login('test@example.com', 'wrong')).status);
    }

    expect(failures).toStrictEqual(Array.from({ length: MAX_PASSWORD_LOGIN_ATTEMPTS }, () => 401));
    expect({
      limited: (await login('test@example.com')).status,
      colleagueBehindSameAddress: (await login('colleague@example.com')).status,
      otherAddress: (await login('test@example.com', 'testpassword', '192.0.2.2')).status,
    }).toStrictEqual({ limited: 429, colleagueBehindSameAddress: 200, otherAddress: 200 });
  });

  it('should not limit a user who logs in successfully often', async () => {
    const statuses: number[] = [];
    const attempts = MAX_PASSWORD_LOGIN_ATTEMPTS + 5;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      statuses.push((await login('test@example.com')).status);
    }

    expect(statuses).toStrictEqual(Array.from({ length: attempts }, () => 200));
  });

  it('refreshes a password session without renewing interactive authentication', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T12:00:00Z'));
    await Organization.create({ id: 'staff' });
    await OrganizationMember.create({ OrganizationId: 'staff', UserId: user.id, role: 'Owner' });
    const configuration: OrganizationSsoConfiguration = {
      issuer: 'https://identity.example.com',
      clientId: 'studio',
      clientSecret: 'secret',
      name: 'Staff',
      scope: 'openid email profile',
      groupClaim: 'groups',
      roleMappings: [],
      policy: 'optional',
      allowedLoginMethods: ['password'],
    };
    await applyOrganizationSsoConfiguration('staff', configuration, 'studio');
    const session = await login('test@example.com');
    vi.advanceTimersByTime(7_200_000);
    const refreshed = await request.post('/api/auth/refresh-token', {
      refresh_token: session.data.refresh_token,
    });
    expect(refreshed.headers).toMatchObject({ 'cache-control': 'no-store', pragma: 'no-cache' });
    const headers = { authorization: `Bearer ${refreshed.data.access_token}` };
    const profile = await request.get('/api/users/current', { headers });
    const members = await request.get('/api/organizations/staff/members', { headers });
    const settings = await request.put('/api/organizations/staff/sso', configuration, { headers });
    expect({
      refresh: refreshed.status,
      user: profile.data.sub,
      members: members.status,
      settings: settings.status,
      message: settings.data.message,
    }).toStrictEqual({
      refresh: 200,
      user: user.id,
      members: 200,
      settings: 403,
      message: 'Sign in again before changing single sign-on settings.',
    });
  });
});
