import { randomUUID } from 'node:crypto';

import {
  clearAllS3Buckets,
  initS3Client,
  setFixtureBase,
  setLogLevel,
} from '@appsemble/node-utils';
// eslint-disable-next-line import-x/no-extraneous-dependencies
import axiosSnapshotSerializer, { setResponseTransformer } from 'jest-axios-snapshot';
// @ts-expect-error We define this manually to make it compatible with Vite.
// https://vitest.dev/guide/snapshot.html#image-snapshots
// eslint-disable-next-line import-x/no-extraneous-dependencies
import { toMatchImageSnapshot } from 'jest-image-snapshot';
import { type Sequelize } from 'sequelize';
// eslint-disable-next-line import-x/no-extraneous-dependencies
import { afterAll, afterEach, beforeAll, beforeEach, expect, vi } from 'vitest';

import { dropAndCloseAllAppDBs } from './models/index.js';
import { mockPwnedPasswords } from './utils/test/pwnedPasswords.js';
import { getRootDB, setupTestDatabase } from './utils/test/testSchema.js';
import { getValkeyClient, initValkeyClient } from './utils/valkey.js';

// Allow private IP addresses in proxy tests (e.g., localhost test servers).
// This env var is checked by the SSRF protection in @appsemble/node-utils.
// SSRF tests explicitly unset this to verify protection works.
process.env.VITEST_CONF_ALLOW_PRIVATE_IP_PROXY = '1';

interface CustomMatchers<R = unknown> {
  toMatchImageSnapshot: () => R;
}

declare module 'vitest' {
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface Assertion<T = any> extends CustomMatchers<T> {}
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface AsymmetricMatchersContaining extends CustomMatchers {}
}

setFixtureBase(import.meta);
setLogLevel(0);

expect.extend({ toMatchImageSnapshot });

let testDB: Sequelize;
let rootDB: Sequelize;

beforeAll(async () => {
  rootDB = getRootDB();
  [testDB] = await setupTestDatabase(randomUUID());
  await testDB.sync();
  initS3Client({
    accessKey: process.env.S3_ACCESS_KEY || 'admin',
    secretKey: process.env.S3_SECRET_KEY || 'password',
    endPoint: process.env.S3_HOST || 'localhost',
    port: Number(process.env.S3_PORT) || 9009,
    useSSL: false,
    bucket: process.env.S3_BUCKET,
  });
  await initValkeyClient({
    host: process.env.VALKEY_HOST || 'localhost',
    port: Number(process.env.VALKEY_PORT) || 63_791,
    username: process.env.VALKEY_USERNAME || 'default',
    password: process.env.VALKEY_PASSWORD || 'password',
    tls: process.env.VALKEY_TLS === 'true',
  });
});

beforeEach(async () => {
  vi.useRealTimers();
  await dropAndCloseAllAppDBs();
  await testDB.truncate({ truncate: true, cascade: true, force: true, restartIdentity: true });
  mockPwnedPasswords([]);
  await clearAllS3Buckets();
  await getValkeyClient()?.flushdb();
});

afterEach(async () => {
  // Closing a connection pool polls with timers, so a test's fake timers would hang the teardown.
  vi.useRealTimers();
  await dropAndCloseAllAppDBs();
});

afterAll(async () => {
  await testDB.close();
  // We need to drop the test database from the root database
  // testDB.drop() doesn't actually delete the database
  await rootDB.query(`DROP DATABASE ${testDB.getDatabaseName()}`);
  await rootDB.close();
});

setResponseTransformer(
  ({
    headers: {
      'accept-ranges': acceptRanges,
      'access-control-allow-origin': accessControlAllowOrigin,
      connection,
      'content-length': contentLength,
      date,
      'keep-alive': keepAlive,
      vary,
      'x-content-type-options': xContentTypeOptions,
      ...headers
    },
    ...response
  }) => ({
    ...response,
    headers,
  }),
);

// @ts-expect-error The type definitions are incompatible, but this is fine.
expect.addSnapshotSerializer(axiosSnapshotSerializer);
