import { once } from 'node:events';

import { checkS3Connection, logger } from '@appsemble/node-utils';

import { argv } from './argv.js';
import { getDB } from '../models/index.js';

/**
 * How long check results are reused. Every probe and monitor pointed at a replica shares them, so
 * each replica queries its dependencies at most once per interval.
 */
const READY_CACHE_TTL = 10_000;

/**
 * How long a check may take before it counts as down. Shorter than the readiness probe timeout, so
 * a hanging dependency reports `DOWN` instead of timing out the probe.
 */
const READY_QUERY_TIMEOUT = 2000;

export interface HealthCheck {
  name: string;
  status: 'DOWN' | 'UP';
  data?: Record<string, string>;
}

/**
 * A health response following the MicroProfile Health wire format.
 */
export interface HealthResponse {
  status: 'DOWN' | 'UP';
  checks: HealthCheck[];
}

let draining = false;
let cache: { checkedAt: number; checks: HealthCheck[] } | undefined;
let pending: Promise<HealthCheck[]> | undefined;

/**
 * Mark this process as shutting down, so `/health/ready` reports `DOWN` and no new traffic is
 * routed to it.
 */
export function startDraining(): void {
  draining = true;
}

async function checkDatabase(): Promise<HealthCheck> {
  try {
    await getDB().authenticate({ retry: { max: 1, timeout: READY_QUERY_TIMEOUT } });
    return { name: 'database', status: 'UP', data: { detail: 'ok' } };
  } catch (error: unknown) {
    logger.warn(`Database readiness check failed: ${error}`);
    // Only the error class is reported, to keep hostnames out of an unauthenticated response.
    return { name: 'database', status: 'DOWN', data: { detail: (error as Error).name } };
  }
}

async function checkS3(): Promise<HealthCheck> {
  const deadline = AbortSignal.timeout(READY_QUERY_TIMEOUT);
  try {
    // The S3 client waits between retries without watching the signal, so the check races it.
    await Promise.race([
      checkS3Connection(deadline),
      once(deadline, 'abort').then(() => deadline.throwIfAborted()),
    ]);
    return { name: 's3', status: 'UP', data: { detail: 'ok' } };
  } catch (error: unknown) {
    logger.error(`S3 health check failed: ${error}`);
    return { name: 's3', status: 'DOWN', data: { detail: (error as Error).name } };
  }
}

function getChecks(): Promise<HealthCheck[]> {
  if (cache && Date.now() - cache.checkedAt < READY_CACHE_TTL) {
    return Promise.resolve(cache.checks);
  }
  // Single-flight: concurrent probes wait for the query in progress rather than each opening
  // their own, which matters most when the database is already struggling.
  pending ??= Promise.all(argv.s3Host ? [checkDatabase(), checkS3()] : [checkDatabase()]).then(
    (checks) => {
      cache = { checkedAt: Date.now(), checks };
      pending = undefined;
      return checks;
    },
  );
  return pending;
}

/**
 * Report whether this instance should receive traffic.
 *
 * Only the database decides the status. Valkey is a soft dependency: the app serving cache and the
 * rate limiter skip it when it is unavailable. S3 is reported when configured, without deciding
 * the status, so an object store outage leaves the API up.
 *
 * @returns The readiness of this instance.
 */
export async function getReadiness(): Promise<HealthResponse> {
  if (draining) {
    return { status: 'DOWN', checks: [{ name: 'draining', status: 'DOWN' }] };
  }
  const checks = await getChecks();
  return { status: checks[0].status, checks };
}
