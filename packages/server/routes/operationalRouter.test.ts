import { createServer as createHttpServer } from 'node:http';
import { type AddressInfo } from 'node:net';

import { getBlockAssetLocation, initS3Client, uploadS3File, version } from '@appsemble/node-utils';
import { request, setTestApp } from 'axios-test-instance';
import { ConnectionRefusedError } from 'sequelize';
import { afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { getDB } from '../models/index.js';
import { setArgv, updateArgv } from '../utils/argv.js';
import { createServer } from '../utils/createServer.js';
import { startDraining } from '../utils/health.js';

const s3Config = {
  accessKey: process.env.S3_ACCESS_KEY || 'admin',
  secretKey: process.env.S3_SECRET_KEY || 'password',
  endPoint: process.env.S3_HOST || 'localhost',
  port: Number(process.env.S3_PORT) || 9009,
  useSSL: false,
  bucket: process.env.S3_BUCKET,
};

// The readiness result is cached per process. Every test starts a minute after the previous one,
// so it always begins with an expired cache.
let now = Date.now();

describe('operationalRouter', () => {
  beforeAll(async () => {
    setArgv({ host: 'http://localhost', secret: 'test' });
    const server = await createServer();
    await setTestApp(server);
  });

  beforeEach(() => {
    now += 60_000;
    vi.useFakeTimers({ now });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('should report the process as up without consulting any dependency', async () => {
    vi.spyOn(getDB(), 'authenticate').mockRejectedValue(new Error('stub'));

    const response = await request.get('/health/live');

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      {
        "checks": [],
        "status": "UP",
      }
    `);
  });

  it('should answer probes on any hostname', async () => {
    const response = await request.get('/health/live', {
      headers: { host: 'app.example.com' },
    });

    expect(response.status).toBe(200);
    expect(response.data).toStrictEqual({ status: 'UP', checks: [] });
  });

  it('should report the instance as ready when the database answers', async () => {
    const response = await request.get('/health/ready');

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 200 OK
      Content-Type: application/json; charset=utf-8

      {
        "checks": [
          {
            "data": {
              "detail": "ok",
            },
            "name": "database",
            "status": "UP",
          },
        ],
        "status": "UP",
      }
    `);
  });

  it('should report the instance as not ready when the database is unavailable', async () => {
    vi.spyOn(getDB(), 'authenticate').mockRejectedValue(
      new ConnectionRefusedError(new Error('connect ECONNREFUSED')),
    );

    const response = await request.get('/health/ready');

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 503 Service Unavailable
      Content-Type: application/json; charset=utf-8

      {
        "checks": [
          {
            "data": {
              "detail": "SequelizeConnectionRefusedError",
            },
            "name": "database",
            "status": "DOWN",
          },
        ],
        "status": "DOWN",
      }
    `);
  });

  describe('with S3 configured', () => {
    beforeEach(() => {
      // The S3 client waits on timers, so only the clock is faked.
      vi.useFakeTimers({ now, toFake: ['Date'] });
      updateArgv({ s3Host: s3Config.endPoint });
    });

    afterEach(() => {
      updateArgv({ s3Host: undefined });
      initS3Client(s3Config);
    });

    it('should report S3 as up when it accepts the credentials', async () => {
      const { bucket, key } = getBlockAssetLocation('appsemble/test/1.0.0/id/index.js');
      await uploadS3File(bucket, key, 'test');

      const response = await request.get('/health/ready');

      expect(response.status).toBe(200);
      expect(response.data).toStrictEqual({
        status: 'UP',
        checks: [
          { name: 'database', status: 'UP', data: { detail: 'ok' } },
          { name: 's3', status: 'UP', data: { detail: 'ok' } },
        ],
      });
    });

    it('should stay ready when S3 rejects the credentials', async () => {
      initS3Client({ ...s3Config, accessKey: 'rotated' });

      const response = await request.get('/health/ready');

      expect(response.status).toBe(200);
      expect(response.data).toStrictEqual({
        status: 'UP',
        checks: [
          { name: 'database', status: 'UP', data: { detail: 'ok' } },
          { name: 's3', status: 'DOWN', data: { detail: 'InvalidAccessKeyId' } },
        ],
      });
    });

    it('should answer before the readiness probe times out while S3 is unavailable', async () => {
      // The S3 client waits up to 5 seconds before retrying a request that asks to retry later.
      const s3 = createHttpServer((req, res) => {
        res.writeHead(503, { 'Retry-After': '10' }).end();
      });
      onTestFinished(() => {
        s3.closeAllConnections();
        s3.close();
      });
      await new Promise<void>((resolve) => {
        s3.listen(0, '127.0.0.1', resolve);
      });
      initS3Client({
        ...s3Config,
        endPoint: '127.0.0.1',
        port: (s3.address() as AddressInfo).port,
      });

      const start = performance.now();
      const response = await request.get('/health/ready');

      expect(performance.now() - start).toBeLessThan(3000);
      expect(response.status).toBe(200);
      expect(response.data).toStrictEqual({
        status: 'UP',
        checks: [
          { name: 'database', status: 'UP', data: { detail: 'ok' } },
          { name: 's3', status: 'DOWN', data: { detail: 'TimeoutError' } },
        ],
      });
    });
  });

  it('should report the build that is answering', async () => {
    vi.stubEnv('GIT_COMMIT', '0123456789abcdef0123456789abcdef01234567');
    vi.stubEnv('BUILD_TIME', '2026-09-14T12:00:00Z');

    const response = await request.get('/version');

    expect(response.status).toBe(200);
    expect(response.data).toStrictEqual({
      version,
      commit: '0123456789abcdef0123456789abcdef01234567',
      built: '2026-09-14T12:00:00Z',
    });
  });

  it('should report the instance as not ready while draining', async () => {
    startDraining();

    const response = await request.get('/health/ready');

    expect(response).toMatchInlineSnapshot(`
      HTTP/1.1 503 Service Unavailable
      Content-Type: application/json; charset=utf-8

      {
        "checks": [
          {
            "name": "draining",
            "status": "DOWN",
          },
        ],
        "status": "DOWN",
      }
    `);
  });
});
