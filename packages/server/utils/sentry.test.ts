import { once } from 'node:events';
import { createServer } from 'node:http';
import { type AddressInfo } from 'node:net';
import { gunzipSync } from 'node:zlib';

import { captureException, close } from '@sentry/node';
import { describe, expect, it } from 'vitest';

import { setArgv } from './argv.js';
import { configureSentry, getAppSentryClientSettings, getSentryClientSettings } from './sentry.js';
import { App, Organization } from '../models/index.js';

async function createApp(values: Partial<App>): Promise<number> {
  await Organization.create({ id: 'test' });
  const { id } = await App.create({
    OrganizationId: 'test',
    definition: { name: 'Test App', defaultPage: 'Home' },
    vapidPublicKey: 'a',
    vapidPrivateKey: 'b',
    ...values,
  });
  return id;
}

describe('getSentryClientSettings', () => {
  it('should be able to convert hosted sentry DSNs', () => {
    setArgv({
      sentryAllowedDomains: '*',
      sentryDsn: 'https://0123456789abcdef@sentry.io/42',
    });
    const result = getSentryClientSettings('example.com');
    expect(result).toStrictEqual({
      reportUri: 'https://sentry.io/api/42/security/?sentry_key=0123456789abcdef',
      sentryDsn: 'https://0123456789abcdef@sentry.io/42',
      sentryEnvironment: undefined,
      sentryOrigin: 'https://sentry.io',
    });
  });

  it('should be able to convert custom sentry DSNs', () => {
    setArgv({
      sentryAllowedDomains: '*',
      sentryDsn: 'http://fedcba9876543210@example.com/123',
    });
    const result = getSentryClientSettings('example.com');
    expect(result).toStrictEqual({
      reportUri: 'http://example.com/api/123/security/?sentry_key=fedcba9876543210',
      sentryDsn: 'http://fedcba9876543210@example.com/123',
      sentryEnvironment: undefined,
      sentryOrigin: 'http://example.com',
    });
  });

  it('should return the sentry environment', () => {
    setArgv({
      sentryAllowedDomains: '*',
      sentryDsn: 'https://0123456789abcdef@sentry.io/42',
      sentryEnvironment: 'test',
    });
    const result = getSentryClientSettings('example.com');
    expect(result).toStrictEqual({
      reportUri: 'https://sentry.io/api/42/security/?sentry_key=0123456789abcdef',
      sentryDsn: 'https://0123456789abcdef@sentry.io/42',
      sentryEnvironment: 'test',
      sentryOrigin: 'https://sentry.io',
    });
  });

  it('should work with multiple allowed domains', () => {
    setArgv({
      sentryAllowedDomains: 'appsemble.app,*.test.appsemble.app',
      sentryDsn: 'https://0123456789abcdef@sentry.io/42',
      sentryEnvironment: 'test',
    });
    const resultA = getSentryClientSettings('appsemble.app');
    const resultB = getSentryClientSettings('testApp.test.appsemble.app');
    const resultC = getSentryClientSettings('example.com');
    const resultD = getSentryClientSettings('testApp.appsemble.appsemble.app');

    expect(resultA).toStrictEqual({
      reportUri: 'https://sentry.io/api/42/security/?sentry_key=0123456789abcdef',
      sentryDsn: 'https://0123456789abcdef@sentry.io/42',
      sentryEnvironment: 'test',
      sentryOrigin: 'https://sentry.io',
    });
    expect(resultB).toStrictEqual({
      reportUri: 'https://sentry.io/api/42/security/?sentry_key=0123456789abcdef',
      sentryDsn: 'https://0123456789abcdef@sentry.io/42',
      sentryEnvironment: 'test',
      sentryOrigin: 'https://sentry.io',
    });
    expect(resultC).toStrictEqual({});
    expect(resultD).toStrictEqual({});
  });

  it('should return an empty object if the domain isn’t allowed', () => {
    setArgv({
      sentryAllowedDomains: '*.foo.example',
      sentryDsn: 'https://0123456789abcdef@sentry.io/42',
      sentryEnvironment: 'test',
    });
    const result = getSentryClientSettings('foo.bar.example');
    expect(result).toStrictEqual({});
  });

  it('should ignore domain checks if a custom sentry DSN is used', async () => {
    setArgv({
      sentryAllowedDomains: '*.foo.example',
      sentryDsn: 'https://0123456789abcdef@sentry.io/42',
      sentryEnvironment: 'test',
    });
    const result = await getAppSentryClientSettings(
      await createApp({
        sentryDsn: 'https://0123456789abcdef@sentry.io/43',
        sentryEnvironment: 'test-2',
      }),
      'foo.bar.example',
    );
    expect(result).toStrictEqual({
      reportUri: 'https://sentry.io/api/43/security/?sentry_key=0123456789abcdef',
      sentryDsn: 'https://0123456789abcdef@sentry.io/43',
      sentryEnvironment: 'test-2',
      sentryOrigin: 'https://sentry.io',
    });
  });

  it('should set the environment to undefined if a custom sentry DSN is used without a custom environment', async () => {
    setArgv({
      sentryAllowedDomains: '*.foo.example',
      sentryDsn: 'https://0123456789abcdef@sentry.io/42',
      sentryEnvironment: 'test',
    });
    const result = await getAppSentryClientSettings(
      await createApp({ sentryDsn: 'https://0123456789abcdef@sentry.io/43' }),
      'foo.bar.example',
    );
    expect(result).toStrictEqual({
      reportUri: 'https://sentry.io/api/43/security/?sentry_key=0123456789abcdef',
      sentryDsn: 'https://0123456789abcdef@sentry.io/43',
      sentryEnvironment: undefined,
      sentryOrigin: 'https://sentry.io',
    });
  });

  it('should throw if the configured sentry DSN is malformed', () => {
    setArgv({
      sentryAllowedDomains: '*',
      sentryDsn: 'https://0123456789abcdef@sentry.io/%',
    });

    expect(() => {
      getSentryClientSettings('example.com');
    }).toThrow('Invalid Sentry DSN');
  });

  it('should return an empty object if a custom sentry DSN is malformed', async () => {
    setArgv({
      sentryAllowedDomains: '*.foo.example',
      sentryDsn: 'https://0123456789abcdef@sentry.io/42',
      sentryEnvironment: 'test',
    });

    const result = await getAppSentryClientSettings(
      await createApp({
        sentryDsn: 'https://0123456789abcdef@sentry.io/%',
        sentryEnvironment: 'test-2',
      }),
      'foo.bar.example',
    );

    expect(result).toStrictEqual({});
  });
});

describe('configureSentry', () => {
  it('should keep the cookies and the IP address of a request out of Sentry', async () => {
    const envelopes: string[] = [];
    const sentry = createServer(async (req, res) => {
      const body = Buffer.concat(await Array.fromAsync(req));
      envelopes.push(String(req.headers['content-encoding'] === 'gzip' ? gunzipSync(body) : body));
      res.end('{}');
    }).listen(0, '127.0.0.1');
    await once(sentry, 'listening');
    configureSentry({
      sentryDsn: `http://key@127.0.0.1:${(sentry.address() as AddressInfo).port}/1`,
      tracesSampleRate: 0,
    });
    const server = createServer((req, res) => {
      captureException(new Error('Test error'));
      res.end();
    }).listen(0, '127.0.0.1');
    await once(server, 'listening');

    await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, {
      headers: {
        cookie: 'theme=secret-cookie',
        'x-envoy-external-address': '203.0.113.7',
        'x-forwarded-for': '203.0.113.7',
      },
    });
    await close();
    server.close();
    sentry.close();

    const event = envelopes.find((envelope) => envelope.includes('Test error'));
    expect(event).toContain('"url":"http://127.0.0.1:');
    expect(event).not.toMatch(/secret-cookie|203\.0\.113\.7/);
  });
});
