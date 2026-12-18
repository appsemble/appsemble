import { createRequire } from 'node:module';

import { version } from '@appsemble/node-utils';
import * as Sentry from '@sentry/node';
import { matcher } from 'matcher';

import { resolveAppSetting } from './appSettings.js';
import { argv } from './argv.js';
import { pwnedPasswordsApiUrl } from './breachedPassword.js';

const require = createRequire(import.meta.url);

function getProfilingIntegration(): ReturnType<typeof Sentry.postgresIntegration> | undefined {
  try {
    const { nodeProfilingIntegration } = require('@sentry/profiling-node') as {
      nodeProfilingIntegration: () => ReturnType<typeof Sentry.postgresIntegration>;
    };

    return nodeProfilingIntegration();
  } catch {
    return undefined;
  }
}

interface SentrySettings {
  /**
   * The CORS `report-uri` to use for CSP violation reports.
   */
  reportUri?: string;

  /**
   * The Sentry origin that must be allowed in CSP directives.
   */
  sentryOrigin?: string;

  /**
   * The configured Sentry DSN that should be exposed to the client.
   */
  sentryDsn?: string;

  /**
   * The Sentry environment name to attach to events.
   */
  sentryEnvironment?: string;
}

/**
 * Parse a sample rate and fall back to a safe default when invalid.
 *
 * @param input The configured sample rate.
 * @param fallback The default sample rate used on invalid input.
 * @returns A number between 0 and 1.
 */
function parseSampleRate(input: string | number | undefined, fallback: number): number {
  const parsed = typeof input === 'number' ? input : Number.parseFloat(input ?? '');

  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1) {
    return fallback;
  }

  return parsed;
}

/**
 * Verify whether a Sentry DSN is a valid URL.
 *
 * @param dsn The Sentry DSN to verify.
 * @returns Whether the DSN can be parsed and contains a valid project identifier.
 */
export function isValidSentryDsn(dsn: string): boolean {
  try {
    const { pathname, protocol, username } = new URL(dsn);

    if (!username || (protocol !== 'http:' && protocol !== 'https:')) {
      return false;
    }

    const pathSegments = pathname.split('/').filter(Boolean);
    const projectId = pathSegments.at(-1);

    return Boolean(projectId && /^\d+$/.test(projectId));
  } catch {
    return false;
  }
}

/**
 * Get the client-side Sentry settings of a Sentry DSN.
 *
 * @param dsn A valid Sentry DSN.
 * @param environment The Sentry environment to attach to events.
 * @returns Sentry DSN/environment/origin/report URI.
 */
export function getDsnClientSettings(dsn: string, environment?: string): SentrySettings {
  const { origin, pathname, username } = new URL(dsn);

  return {
    sentryDsn: dsn,
    sentryEnvironment: environment || undefined,
    sentryOrigin: origin,
    reportUri: `${origin}/api${pathname}/security/?sentry_key=${username}`,
  };
}

function isSentryAllowedDomain(domain: string): boolean {
  return Boolean(
    argv.sentryAllowedDomains && matcher(domain, argv.sentryAllowedDomains.split(',')).length,
  );
}

/**
 * Get the client-side Sentry settings of Appsemble Studio for the given domain.
 *
 * @param domain The domain name to check.
 * @returns Sentry DSN/origin/report URI of the server's own DSN when Sentry should be enabled for
 *   this domain.
 */
export function getSentryClientSettings(domain: string): SentrySettings {
  if (!argv.sentryDsn || !isSentryAllowedDomain(domain)) {
    return {};
  }

  if (!isValidSentryDsn(argv.sentryDsn)) {
    throw new Error('Invalid Sentry DSN');
  }

  return getDsnClientSettings(argv.sentryDsn, argv.sentryEnvironment);
}

/**
 * Get the client-side Sentry settings of an app.
 *
 * The server value applies only on the domains which `sentryAllowedDomains` allows, because it is
 * a project of the installation. A DSN of the organization or the app applies on any domain. Apps
 * never report to the server's own DSN.
 *
 * @param appId The ID of the app.
 * @param domain The domain name on which the app is served.
 * @returns Sentry DSN/origin/report URI when the app reports to Sentry.
 */
export async function getAppSentryClientSettings(
  appId: number,
  domain: string,
): Promise<SentrySettings> {
  const setting = await resolveAppSetting('sentry', appId);
  if (
    !setting ||
    (setting.source === 'server' && !isSentryAllowedDomain(domain)) ||
    !isValidSentryDsn(setting.value.dsn)
  ) {
    return {};
  }

  return getDsnClientSettings(setting.value.dsn, setting.value.environment);
}

/**
 * Configure server-side Sentry instrumentation.
 *
 * @param settings Server-side Sentry settings including `sentryDsn`, `sentryEnvironment`, `tracesSampleRate`, and `profileSampleRate`.
 */
export function configureSentry(settings: {
  sentryDsn: string;
  sentryEnvironment?: string;
  tracesSampleRate?: string | number;
  profileSampleRate?: string | number;
}): void {
  const { sentryDsn, sentryEnvironment, tracesSampleRate, profileSampleRate } = settings;

  if (sentryDsn) {
    const effectiveTracesSampleRate = parseSampleRate(tracesSampleRate, 0.2);
    const effectiveProfileSampleRate = parseSampleRate(profileSampleRate, 0.25);
    const profilingIntegration = getProfilingIntegration();
    const integrations = [
      profilingIntegration,
      Sentry.postgresIntegration(),
      // The request URL contains part of the hash of a new password.
      Sentry.nativeNodeFetchIntegration({
        ignoreOutgoingRequests: (url) => url.startsWith(pwnedPasswordsApiUrl),
      }),
    ].filter(
      (integration): integration is NonNullable<typeof integration> => integration !== undefined,
    );

    Sentry.init({
      dsn: sentryDsn,
      environment: sentryEnvironment,
      release: version,
      integrations,
      tracesSampleRate: effectiveTracesSampleRate,
      profileSessionSampleRate: effectiveProfileSampleRate,
      profileLifecycle: 'trace',
      // Keep personal data, such as IP addresses, cookies, HTTP bodies and database query data,
      // out of Sentry.
      dataCollection: {
        userInfo: false,
        cookies: false,
        httpHeaders: { allow: ['accept', 'content-type', 'host', 'user-agent'] },
        httpBodies: [],
        databaseQueryData: false,
      },
      // The `error` listener of the server reports request errors, except those caused by the client.
      beforeSend: (event, { mechanism }) =>
        mechanism?.type === 'auto.middleware.koa' ? null : event,
    });
  }
}
