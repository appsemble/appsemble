import { Readable } from 'node:stream';

import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { spawn } from 'node:child_process';

import { getS3FileInRanges, initS3Client, listS3Objects, logger } from '@appsemble/node-utils';

import { App, initDB } from '../models/index.js';
import { type App as MainApp } from '../models/main/App.js';
import { encrypt } from '../utils/crypto.js';
import {
  restoreDataFromBackup,
  type RestoreDataFromBackupOptions,
  skipUnprivilegedStatements,
} from './restoreDataFromBackup.js';

vi.mock('node:child_process', () => ({
  spawn: vi.fn(),
}));

vi.mock('node:stream/promises', () => ({
  pipeline: vi.fn(() => Promise.resolve()),
}));

vi.mock('node:zlib', () => ({
  createGunzip: vi.fn(() => ({})),
}));

vi.mock('@appsemble/node-utils', () => ({
  getS3FileInRanges: vi.fn(() => Readable.from([Buffer.from('sql')])),
  initS3Client: vi.fn(),
  listS3Objects: vi.fn(() => Promise.resolve([])),
  logger: {
    error: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
  },
}));

vi.mock('../models/index.js', () => ({
  App: {
    findAll: vi.fn(() => Promise.resolve([])),
  },
  DeploymentAppSetting: {
    destroy: vi.fn(() => Promise.resolve(0)),
  },
  initDB: vi.fn(() => ({
    close: vi.fn(() => Promise.resolve()),
  })),
}));

vi.mock('../utils/crypto.js', () => ({
  encrypt: vi.fn((value: string, secret: string) => `encrypted:${value}:${secret}`),
}));

vi.mock('../utils/sqlUtils.js', () => ({
  handleDBError: vi.fn((error: Error) => {
    throw error;
  }),
}));

const baseOptions: RestoreDataFromBackupOptions = {
  aesSecret: 'test-aes-secret',
  backupsAccessKey: 'backup-access-key',
  backupsBucket: 'backup-bucket',
  backupsFilename: 'appsemble_prod_backup',
  backupsHost: 's3.example.com',
  backupsPort: 443,
  backupsSecretKey: 'backup-secret-key',
  backupsSecure: true,
  databaseDirectHost: 'database.example.com',
  databaseDirectPort: 5432,
  databaseHost: 'database.example.com',
  databaseName: 'appsemble',
  databasePassword: 'database-password',
  databasePort: 5432,
  databaseSsl: true,
  databaseUrl: 'postgres://database-url',
  databaseUser: 'database-user',
  restoreBackupFilename: 'appsemble_prod_backup_20250101.sql.gz',
};

const originalNodeEnv = process.env.NODE_ENV;
type SpawnReturn = ReturnType<typeof spawn>;
type InitDbReturn = ReturnType<typeof initDB>;

type Listener = (...args: readonly unknown[]) => void;

type AppUpdateMock = ReturnType<typeof vi.fn<MainApp['update']>>;

interface MockAppInput {
  dbHost: string;
  dbName: string;
  dbPort: number;
  dbUser: string;
  id: number;
  update: AppUpdateMock;
}

function createFoundApp(mock: MockAppInput): MainApp {
  return mock as unknown as MainApp;
}

class MockEmitter {
  private listeners = new Map<string, Listener[]>();

  addListener(eventName: string, listener: Listener): this {
    const listeners = this.listeners.get(eventName) ?? [];
    listeners.push(listener);
    this.listeners.set(eventName, listeners);
    return this;
  }

  on(eventName: string, listener: Listener): this {
    return this.addListener(eventName, listener);
  }

  off(eventName: string, listener: Listener): this {
    const listeners = this.listeners.get(eventName);
    if (!listeners) {
      return this;
    }
    this.listeners.set(
      eventName,
      listeners.filter((existingListener) => existingListener !== listener),
    );
    return this;
  }

  removeListener(eventName: string, listener: Listener): this {
    return this.off(eventName, listener);
  }

  once(eventName: string, listener: Listener): this {
    const wrappedListener: Listener = (...args) => {
      this.off(eventName, wrappedListener);
      listener(...args);
    };

    return this.on(eventName, wrappedListener);
  }

  emit(eventName: string, ...args: readonly unknown[]): boolean {
    const listeners = this.listeners.get(eventName);
    if (!listeners) {
      return false;
    }

    for (const listener of listeners.slice()) {
      listener(...args);
    }

    return true;
  }
}

function createChildProcessMock(code = 0): MockEmitter & {
  stderr: MockEmitter;
  stdin: object;
} {
  const processMock = Object.assign(new MockEmitter(), {
    stderr: new MockEmitter(),
    stdin: {},
  });

  queueMicrotask(() => {
    processMock.emit('close', code);
  });

  return processMock;
}

describe('restoreDataFromBackup', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NODE_ENV = 'test';

    vi.mocked(spawn).mockImplementation(() => createChildProcessMock(0) as unknown as SpawnReturn);
    vi.mocked(initDB).mockReturnValue({
      close: vi.fn(() => Promise.resolve()),
    } as unknown as InitDbReturn);
    vi.mocked(App.findAll).mockResolvedValue([]);
    vi.mocked(getS3FileInRanges).mockReturnValue(Readable.from([Buffer.from('sql')]));
    vi.mocked(initS3Client).mockReset();
    vi.mocked(listS3Objects).mockResolvedValue([]);
  });

  afterAll(() => {
    process.env.NODE_ENV = originalNodeEnv;
  });

  it('should throw in non-development environments when aesSecret is missing', async () => {
    await expect(
      restoreDataFromBackup({
        ...baseOptions,
        aesSecret: undefined,
      }),
    ).rejects.toThrow('The --aes-secret argument is required and cannot be empty.');

    expect(spawn).not.toHaveBeenCalled();
  });

  it('should use the provided aesSecret when updating app database passwords', async () => {
    const update = vi.fn<MainApp['update']>(() => Promise.resolve({} as MainApp));
    const app = createFoundApp({
      dbHost: 'old-app-db-host',
      dbName: 'app-1',
      dbPort: 5433,
      dbUser: 'app-user',
      id: 1,
      update,
    });
    vi.mocked(App.findAll).mockResolvedValue([app]);

    const failed = await restoreDataFromBackup(baseOptions);

    expect(failed).toBe(false);
    expect(update).toHaveBeenCalledWith({
      dbHost: baseOptions.databaseHost,
      dbPassword: 'encrypted:database-password:test-aes-secret',
      dbPort: baseOptions.databasePort,
      dbUser: baseOptions.databaseUser,
      dbSsl: null,
      dbSource: 'server',
    });
    expect(encrypt).toHaveBeenCalledWith(baseOptions.databasePassword, baseOptions.aesSecret);
  });

  it('should restore through the direct database endpoint', async () => {
    const directHost = 'postgres.example.com';
    const directPort = 5432;
    const app = createFoundApp({
      dbHost: 'pooler.example.com',
      dbName: 'app-1',
      dbPort: 6432,
      dbUser: 'database-user',
      id: 1,
      update: vi.fn<MainApp['update']>(() => Promise.resolve({} as MainApp)),
    });
    vi.mocked(App.findAll).mockResolvedValue([app]);
    vi.mocked(initDB).mockImplementation(({ host, port }) => {
      if (host !== directHost || port !== directPort) {
        throw new Error('The pooled database endpoint is unavailable.');
      }
      return {
        close: vi.fn(() => Promise.resolve()),
      } as unknown as InitDbReturn;
    });
    vi.mocked(spawn).mockImplementation((command, args) => {
      const databaseArgument = args?.find((arg) => String(arg).startsWith('--dbname='));
      const databaseUrl = new URL(String(databaseArgument).slice('--dbname='.length));
      const usesDirectEndpoint =
        command === 'psql' &&
        databaseUrl.hostname === directHost &&
        Number(databaseUrl.port) === directPort &&
        args?.includes('-X') &&
        args?.includes('-v') &&
        args?.includes('ON_ERROR_STOP=1');
      return createChildProcessMock(usesDirectEndpoint ? 0 : 1) as unknown as SpawnReturn;
    });

    const failed = await restoreDataFromBackup({
      ...baseOptions,
      databaseDirectHost: directHost,
      databaseDirectPort: directPort,
      databaseHost: 'pooler.example.com',
      databasePort: 6432,
    });

    expect(failed).toBe(false);
    expect(getS3FileInRanges).toHaveBeenCalledWith(
      baseOptions.backupsBucket,
      `sql/main/${baseOptions.restoreBackupFilename}`,
      expect.any(AbortSignal),
    );
    expect(getS3FileInRanges).toHaveBeenCalledWith(
      baseOptions.backupsBucket,
      `sql/apps/1/${baseOptions.restoreBackupFilename}`,
      expect.any(AbortSignal),
    );
  });

  it('should resolve latest backup before recreating the main database', async () => {
    vi.mocked(listS3Objects).mockResolvedValue([
      {
        etag: 'old',
        key: 'sql/main/appsemble_prod_backup_20250101000000000.sql.gz',
        lastModified: new Date('2025-01-01T00:00:00Z'),
        size: 1,
      },
      {
        etag: 'new',
        key: 'sql/main/appsemble_prod_backup_20250102000000000.sql.gz',
        lastModified: new Date('2025-01-02T00:00:00Z'),
        size: 1,
      },
    ]);

    const failed = await restoreDataFromBackup({
      ...baseOptions,
      restoreBackupFilename: 'latest',
    });

    expect(failed).toBe(false);
    expect(listS3Objects).toHaveBeenCalledWith('backup-bucket', 'sql/main/appsemble_prod_backup_');
    expect(vi.mocked(listS3Objects).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(spawn).mock.invocationCallOrder[0],
    );
    expect(getS3FileInRanges).toHaveBeenCalledWith(
      'backup-bucket',
      'sql/main/appsemble_prod_backup_20250102000000000.sql.gz',
      expect.any(AbortSignal),
    );
    expect(spawn).toHaveBeenNthCalledWith(
      2,
      'psql',
      expect.arrayContaining(['-c', 'DROP DATABASE IF EXISTS "appsemble";']),
      expect.any(Object),
    );
  });

  it('should retry a timed out latest backup lookup before recreating the database', async () => {
    vi.useFakeTimers();
    try {
      vi.mocked(listS3Objects)
        .mockRejectedValueOnce(Object.assign(new Error('connect timed out'), { code: 'ETIMEDOUT' }))
        .mockResolvedValueOnce([
          {
            etag: 'latest',
            key: 'sql/main/appsemble_prod_backup_20250102000000000.sql.gz',
            lastModified: new Date('2025-01-02T00:00:00Z'),
            size: 1,
          },
        ]);

      const restore = restoreDataFromBackup({
        ...baseOptions,
        restoreBackupFilename: 'latest',
      });

      await vi.runAllTimersAsync();

      expect(await restore).toBe(false);
      expect(listS3Objects).toHaveBeenCalledTimes(2);
      expect(vi.mocked(listS3Objects).mock.invocationCallOrder[1]).toBeLessThan(
        vi.mocked(spawn).mock.invocationCallOrder[0],
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('should use local development aesSecret when missing in development', async () => {
    process.env.NODE_ENV = 'development';

    const app = createFoundApp({
      dbHost: 'old-app-db-host',
      dbName: 'app-1',
      dbPort: 5433,
      dbUser: 'app-user',
      id: 1,
      update: vi.fn<MainApp['update']>(() => Promise.resolve({} as MainApp)),
    });
    vi.mocked(App.findAll).mockResolvedValue([app]);

    const failed = await restoreDataFromBackup({
      ...baseOptions,
      aesSecret: undefined,
    });

    expect(failed).toBe(false);
    expect(encrypt).toHaveBeenCalledWith(
      baseOptions.databasePassword,
      'Local Appsemble development AES secret',
    );
  });

  it('should return true when restoring main database fails', async () => {
    const app = createFoundApp({
      dbHost: 'old-app-db-host',
      dbName: 'app-1',
      dbPort: 5433,
      dbUser: 'app-user',
      id: 1,
      update: vi.fn<MainApp['update']>(() => Promise.resolve({} as MainApp)),
    });
    vi.mocked(App.findAll).mockResolvedValue([app]);

    // Restoring is the only psql invocation without a `-c` statement.
    vi.mocked(spawn).mockImplementation((...args) => {
      const psqlArgs = args[1] as readonly string[];
      return createChildProcessMock(psqlArgs.includes('-c') ? 0 : 1) as unknown as SpawnReturn;
    });

    const failed = await restoreDataFromBackup(baseOptions);

    expect(failed).toBe(true);
    expect(logger.error).toHaveBeenCalledWith(
      'Failed to restore main database:',
      expect.any(Error),
    );
    expect(App.findAll).not.toHaveBeenCalled();
  });

  it('should restore the other apps and fail when an app database keeps failing', async () => {
    vi.useFakeTimers();
    try {
      const app1 = createFoundApp({
        dbHost: 'old-app-db-host-1',
        dbName: 'app-1',
        dbPort: 5433,
        dbUser: 'app-user-1',
        id: 1,
        update: vi.fn<MainApp['update']>(() => Promise.resolve({} as MainApp)),
      });
      const app2Update = vi.fn<MainApp['update']>(() => Promise.resolve({} as MainApp));
      const app2 = createFoundApp({
        dbHost: 'old-app-db-host-2',
        dbName: 'app-2',
        dbPort: 5434,
        dbUser: 'app-user-2',
        id: 2,
        update: app2Update,
      });
      vi.mocked(App.findAll).mockResolvedValue([app1, app2]);

      vi.mocked(getS3FileInRanges).mockImplementation((bucket, key) => {
        if (key.startsWith('sql/apps/1/')) {
          throw new Error('GatewayTimeout');
        }
        return Readable.from([Buffer.from('sql')]);
      });

      const restore = restoreDataFromBackup(baseOptions);
      await vi.runAllTimersAsync();

      expect(await restore).toBe(true);
      expect(
        vi.mocked(getS3FileInRanges).mock.calls.filter(([, key]) => key.startsWith('sql/apps/1/')),
      ).toHaveLength(3);
      expect(logger.error).toHaveBeenCalledWith('Failed to restore the databases of apps 1');
      expect(app2Update).toHaveBeenCalledWith({
        dbHost: baseOptions.databaseHost,
        dbPassword: 'encrypted:database-password:test-aes-secret',
        dbPort: baseOptions.databasePort,
        dbSsl: null,
        dbSource: 'server',
        dbUser: baseOptions.databaseUser,
      });
      expect(getS3FileInRanges).toHaveBeenCalledWith(
        baseOptions.backupsBucket,
        'sql/apps/2/appsemble_prod_backup_20250101.sql.gz',
        expect.any(AbortSignal),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('should succeed when an app database restores on a retry', async () => {
    vi.useFakeTimers();
    try {
      const app = createFoundApp({
        dbHost: 'old-app-db-host',
        dbName: 'app-1',
        dbPort: 5433,
        dbUser: 'app-user',
        id: 1,
        update: vi.fn<MainApp['update']>(() => Promise.resolve({} as MainApp)),
      });
      vi.mocked(App.findAll).mockResolvedValue([app]);
      vi.mocked(getS3FileInRanges)
        .mockImplementationOnce(() => Readable.from([Buffer.from('sql')]))
        .mockImplementationOnce(() => {
          throw new Error('GatewayTimeout');
        });

      const restore = restoreDataFromBackup(baseOptions);
      await vi.runAllTimersAsync();

      expect(await restore).toBe(false);
      expect(getS3FileInRanges).toHaveBeenLastCalledWith(
        baseOptions.backupsBucket,
        'sql/apps/1/appsemble_prod_backup_20250101.sql.gz',
        expect.any(AbortSignal),
      );
      expect(getS3FileInRanges).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('should restore several app databases at the same time and every one of them', async () => {
    const apps = Array.from({ length: 10 }, (unused, index) =>
      createFoundApp({
        dbHost: 'old-app-db-host',
        dbName: `app-${index + 1}`,
        dbPort: 5433,
        dbUser: 'app-user',
        id: index + 1,
        update: vi.fn<MainApp['update']>(() => Promise.resolve({} as MainApp)),
      }),
    );
    vi.mocked(App.findAll).mockResolvedValue(apps);
    let restoring = 0;
    let mostRestoring = 0;
    // Restoring is the only psql invocation without a `-c` statement.
    vi.mocked(spawn).mockImplementation((...args) => {
      const psqlArgs = args[1] as readonly string[];
      if (psqlArgs.includes('-c')) {
        return createChildProcessMock(0) as unknown as SpawnReturn;
      }
      const processMock = Object.assign(new MockEmitter(), {
        stderr: new MockEmitter(),
        stdin: {},
      });
      restoring += 1;
      mostRestoring = Math.max(mostRestoring, restoring);
      setTimeout(() => {
        restoring -= 1;
        processMock.emit('close', 0);
      }, 10);
      return processMock as unknown as SpawnReturn;
    });

    const failed = await restoreDataFromBackup(baseOptions);

    expect(failed).toBe(false);
    expect(mostRestoring).toBeGreaterThan(1);
    expect(
      vi
        .mocked(getS3FileInRanges)
        .mock.calls.map(([, key]) => key)
        .filter((key) => key.startsWith('sql/apps/'))
        .sort(),
    ).toStrictEqual(
      apps.map(({ id }) => `sql/apps/${id}/appsemble_prod_backup_20250101.sql.gz`).sort(),
    );
  });

  it('should fail when pointing an app at the new database fails', async () => {
    const update = vi.fn<MainApp['update']>(() => Promise.reject(new Error('failed app update')));
    const app = createFoundApp({
      dbHost: 'old-app-db-host',
      dbName: 'app-1',
      dbPort: 5433,
      dbUser: 'app-user',
      id: 1,
      update,
    });
    vi.mocked(App.findAll).mockResolvedValue([app]);

    await expect(restoreDataFromBackup(baseOptions)).rejects.toThrow('failed app update');
  });

  it('should continue when S3 initialization fails and return false if restore succeeds', async () => {
    vi.mocked(initS3Client).mockImplementationOnce(() => {
      throw new Error('s3 init failed');
    });

    const failed = await restoreDataFromBackup(baseOptions);

    expect(failed).toBe(false);
    expect(logger.warn).toHaveBeenCalledWith('S3Error: Error: s3 init failed');
    expect(logger.warn).toHaveBeenCalledWith(
      'Features related to file uploads will not work correctly!',
    );
  });
});

describe('skipUnprivilegedStatements', () => {
  async function strip(chunks: string[]): Promise<string> {
    const output: string[] = [];
    for await (const chunk of Readable.from(chunks).pipe(skipUnprivilegedStatements())) {
      output.push(String(chunk));
    }
    return output.join('');
  }

  it('should drop extension statements the application role may not run', async () => {
    const dump = [
      'ALTER SCHEMA public OWNER TO appsemble;',
      'CREATE EXTENSION IF NOT EXISTS pg_stat_statements WITH SCHEMA public;',
      "COMMENT ON EXTENSION pg_stat_statements IS 'track planning and execution statistics';",
      'CREATE TABLE public."App" (id integer NOT NULL);',
      '',
    ].join('\n');

    expect(await strip([dump])).toBe(
      [
        'ALTER SCHEMA public OWNER TO appsemble;',
        'CREATE TABLE public."App" (id integer NOT NULL);',
        '',
      ].join('\n'),
    );
  });

  it('should drop statements that are split across chunks', async () => {
    const chunks = ['CREATE EXTENSION IF NOT ', 'EXISTS pg_stat_statements;\nSELECT 1;\n'];

    expect(await strip(chunks)).toBe('SELECT 1;\n');
  });

  it('should keep a row that spans many chunks intact', async () => {
    const row = `1\t\\\\x${'ab'.repeat(100_000)}\n`;
    const chunks = row.match(/[\S\s]{1,16384}/g)!;

    expect(await strip([...chunks, 'SELECT 1;\n'])).toBe(`${row}SELECT 1;\n`);
  });

  it('should keep column values that merely mention an extension', async () => {
    const dump = 'INSERT INTO public."App" VALUES (\'CREATE EXTENSION nope\');\n';

    expect(await strip([dump])).toBe(dump);
  });
});
