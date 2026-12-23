import { EventEmitter } from 'events';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { type ActionDefinition, type AppDefinition, type Remapper } from '@appsemble/lang-sdk';
import axios from 'axios';
import MockAdapter from 'axios-mock-adapter';
import { deleteDB, openDB } from 'idb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createTestAction } from '../makeActions.js';
import { listenToOtherTabs } from '../resourceChanges.js';

const contract = JSON.parse(
  readFileSync(
    join(import.meta.dirname, '../../../lang-sdk/__fixtures__/resourceContract.json'),
    'utf8',
  ),
);

const appDefinition = {
  name: 'Test App',
  defaultPage: 'Test',
  resources: { item: { offline: true, schema: contract.schema } },
  pages: [],
} as unknown as AppDefinition;

// Without handlers, it answers any request that leaves the device with 404 and an empty body.
let server: MockAdapter;

// The event emitter of the page that runs the actions.
let ee: EventEmitter;

beforeEach(async () => {
  document.documentElement.lang = 'en';
  // eslint-disable-next-line unicorn/prefer-event-target
  ee = new EventEmitter();
  server = new MockAdapter(axios as ConstructorParameters<typeof MockAdapter>[0]);
  await deleteDB('appsemble-42-resources');
});

afterEach(() => {
  server.restore();
  vi.useRealTimers();
});

function run(
  type: string,
  data?: unknown,
  options: { body?: Remapper; query?: Remapper; [option: string]: unknown } = {},
): Promise<any> {
  const action = createTestAction({
    appDefinition,
    ee,
    definition: { type: `resource.${type}`, resource: 'item', ...options } as ActionDefinition,
  });
  return (action as (input?: unknown) => Promise<any>)(data);
}

async function getError(
  promise: Promise<unknown>,
): Promise<{ message: string; status: number } | null> {
  try {
    await promise;
    return null;
  } catch (error: any) {
    // The error of an action wraps the error that its `onError` receives.
    const { message, statusCode } = error.cause.response.data;
    return { message, status: statusCode };
  }
}

function query(params: Record<string, unknown> = {}): Promise<any[]> {
  return run('query', {}, { query: { static: params } });
}

describe('resource contract', () => {
  it('should answer every query', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    for (const [index, resource] of contract.resources.entries()) {
      vi.setSystemTime(new Date(2026, 0, index + 1));
      await run('create', resource);
    }
    const getNames = async (params: Record<string, unknown>): Promise<string[]> => {
      const resources = await query(params);
      return resources.map(({ name }) => name);
    };

    const answers: Record<string, unknown[]> = {
      filters: [],
      queries: [],
      selections: [],
      invalidQueries: [],
    };
    for (const { filter } of contract.filters) {
      const names = await getNames({ $filter: filter, $orderby: 'name' });
      const count = await run('count', {}, { query: { static: { $filter: filter } } });
      answers.filters.push({ filter, names, count });
    }
    for (const { params } of contract.queries) {
      answers.queries.push({ params, names: await getNames(params) });
    }
    for (const { select } of contract.selections) {
      const [resource] = await query({ $select: select, $orderby: 'name', $top: 1 });
      answers.selections.push({ select, resource });
    }
    for (const params of contract.invalidQueries) {
      const error = await getError(query(params));
      answers.invalidQueries.push([params, error?.status]);
    }

    expect(answers).toStrictEqual({
      filters: contract.filters.map(({ filter, names }: any) => ({
        filter,
        names,
        count: names.length,
      })),
      queries: contract.queries,
      selections: contract.selections,
      invalidQueries: contract.invalidQueries.map((params: unknown) => [params, 400]),
    });
  });

  it.each<[string, any]>(contract.writes.map((write: any) => [write.title, write]))(
    'should hold when a client %s',
    async (title, { create, patch, result, status, update }) => {
      const write = async (): Promise<void> => {
        const created = await run('create', create);
        if (patch) {
          await run('patch', { ...patch, id: created.id });
        } else if (update) {
          await run('update', { ...update, id: created.id });
        }
      };
      const error = await getError(write());
      expect(error).toStrictEqual(
        status ? { message: 'Resource validation failed', status } : null,
      );

      const resources = await query();
      expect(resources.map(({ $created, $updated, id, ...resource }) => resource)).toStrictEqual(
        result ? [result] : [],
      );
    },
  );
});

describe('offline resources', () => {
  it('should keep one ID from creation to deletion', async () => {
    const created = await run('create', { name: 'milk' });
    expect(created.id).toStrictEqual(
      expect.stringMatching(/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/),
    );

    const patched = await run('patch', { id: created.id, done: true });
    const updated = await run('update', { id: created.id, name: 'cream' });
    const stored = await run('get', { id: created.id });
    expect([patched.id, updated.id, stored.id]).toStrictEqual([created.id, created.id, created.id]);
    expect(stored).toMatchObject({ name: 'cream' });

    expect(await run('delete', { id: created.id })).toBe('');
    expect(await getError(run('get', { id: created.id }))).toStrictEqual({
      message: 'Resource not found',
      status: 404,
    });
    expect(await query()).toStrictEqual([]);
  });

  it.each(['get', 'patch', 'update', 'delete'])(
    'should fail to %s a resource that does not exist',
    async (type) => {
      const error = await getError(run(type, { id: crypto.randomUUID(), name: 'a' }));
      expect(error).toStrictEqual({ message: 'Resource not found', status: 404 });
    },
  );

  it('should describe errors like the server', async () => {
    const getBody = (promise: Promise<unknown>): Promise<unknown> =>
      promise.catch((error) => error.cause.response.data);

    expect(await getBody(run('get', { id: 'unknown' }))).toStrictEqual({
      error: 'Not Found',
      message: 'Resource not found',
      statusCode: 404,
    });
    expect(await getBody(run('create', { name: 1 }))).toStrictEqual({
      error: 'Bad Request',
      message: 'Resource validation failed',
      statusCode: 400,
      data: {
        errors: [
          expect.objectContaining({
            message: 'is not of a type(s) string',
            path: ['name'],
            property: 'instance.name',
          }),
        ],
      },
    });
  });

  it('should order by creation, and then sort text in the language of the app', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    for (const [index, name] of ['zebra', 'öl', 'ost'].entries()) {
      vi.setSystemTime(new Date(2020, 0, index + 1));
      await run('create', { name });
    }
    const names = (resources: { name: string }[]): string[] => resources.map(({ name }) => name);

    expect(names(await query())).toStrictEqual(['zebra', 'öl', 'ost']);
    document.documentElement.lang = 'de';
    expect(names(await query({ $orderby: 'name' }))).toStrictEqual(['öl', 'ost', 'zebra']);
    document.documentElement.lang = 'sv';
    expect(names(await query({ $orderby: 'name' }))).toStrictEqual(['ost', 'zebra', 'öl']);
  });

  it('should refuse a write with an outdated $etag', async () => {
    const { id } = await run('create', { name: 'a' });
    const opened = await run('get', { id });
    await run('patch', { id, note: 'newer' });

    expect(await getError(run('update', { ...opened, name: 'b' }))).toStrictEqual({
      message:
        'This resource has changed since it was loaded. Fetch the latest version and try again.',
      status: 412,
    });
    expect(await getError(run('delete', opened))).toMatchObject({ status: 412 });
    const latest = await run('get', { id });
    expect(latest).toMatchObject({ name: 'a', note: 'newer' });
    expect(await run('update', { ...latest, name: 'b' })).toMatchObject({
      name: 'b',
      note: 'newer',
    });
  });

  it('should refuse a write with the $etag of another resource', async () => {
    const { $etag } = await run('create', { name: 'a' });
    const { id } = await run('create', { name: 'b' });

    expect(await getError(run('patch', { $etag, id, name: 'c' }))).toMatchObject({ status: 412 });
  });

  it('should keep the $etag when a write changes nothing', async () => {
    const created = await run('create', { name: 'a', note: 'b' });
    expect(await run('patch', { id: created.id, name: 'a' })).toStrictEqual(created);
    expect(
      await run('update', { id: created.id, tags: [], status: 'open', note: 'b', name: 'a' }),
    ).toStrictEqual(created);
  });

  it('should compare IDs like the server', async () => {
    const { id } = await run('create', { name: 'a' });
    const count = (filter: string): Promise<number> =>
      run('count', {}, { query: { static: { $filter: filter } } });

    expect(await count(`id eq '${id}'`)).toBe(1);
    expect(await count(`id eq '${id.toUpperCase()}'`)).toBe(1);
    expect(await count(`id eq ${id}`)).toBe(1);
    expect(await count(`(id) eq ('${id}')`)).toBe(1);
    expect(await count(`contains(id, '${id.slice(0, 8)}')`)).toBe(1);
    expect(await count("id gt '00000000-0000-0000-0000-000000000000'")).toBe(1);
    expect(await count("id lt 'ffffffff-ffff-ffff-ffff-ffffffffffff'")).toBe(1);
    expect(await count('id eq 2')).toBe(0);
    expect(await count('id ne 2')).toBe(1);
    expect(await count('not (id eq 2)')).toBe(1);
    expect(await count("id eq '2'")).toBe(0);
    expect(await count("id ne '2'")).toBe(1);
    expect(await count("id gt '2'")).toBe(0);
    expect(await count("not (id gt '2')")).toBe(1);
    expect(await count("id eq 'unknown'")).toBe(0);
    expect(await count("id ne 'unknown'")).toBe(1);
    expect(await count("id gt 'unknown'")).toBe(0);
    expect(await count('id eq null')).toBe(0);
    expect(await count('id ne null')).toBe(1);
    expect(await count('id gt null')).toBe(0);
  });

  it('should recognize different forms of the same UUID in writes and reads', async () => {
    const { id } = await run('create', { name: 'a' });
    const uppercase = id.toUpperCase();
    expect(await run('get', { id: uppercase })).toMatchObject({ id });
    expect(await run('patch', { id: uppercase, name: 'b' })).toMatchObject({ id, name: 'b' });
    await run('delete', { id: uppercase });
    expect(await query()).toStrictEqual([]);
  });

  it('should leave the $etag out of a query, like the server', async () => {
    await run('create', { name: 'a' });
    const [resource] = await query();
    expect(Object.keys(resource)).not.toContain('$etag');
  });

  it('should retry optimistic writes from the latest version', async () => {
    const { id } = await run('create', { name: 'a' });
    const addTag = (tag: string): Promise<unknown> =>
      run(
        'patch',
        { id },
        {
          optimistic: { retries: 3 },
          body: {
            'object.from': {
              tags: [{ context: 'resource' }, { prop: 'tags' }, { 'array.append': [tag] }],
            },
          },
        },
      );

    await Promise.all([addTag('x'), addTag('y'), addTag('z')]);

    const { tags } = await run('get', { id });
    expect(tags.sort()).toStrictEqual(['x', 'y', 'z']);
  });

  it('should keep the changes of concurrent patches to different properties', async () => {
    const { id } = await run('create', { name: 'a' });
    await Promise.all([
      run('patch', { id, note: 'b' }),
      run('patch', { id, amount: 1 }),
      run('patch', { id, done: true }),
    ]);
    expect(await run('get', { id })).toMatchObject({ note: 'b', amount: 1, done: true });
  });

  it.each<[string, () => Promise<unknown>]>([
    ['several records at once', () => run('create', [{ name: 'a' }, { name: 'b' }])],
    ['a file', () => run('create', { name: 'a', note: new Blob(['a']) })],
    [
      'a file that is uploaded in chunks',
      () => run('create', { name: 'a', note: new Blob([new Uint8Array(9 * 1024 * 1024)]) }),
    ],
    ['CSV', () => run('create', new Blob(['name\na'], { type: 'text/csv' }))],
    ['an expiry', () => run('create', { name: 'a', $expires: '1d' })],
    ['a group', () => run('query', {}, { query: { static: { selectedGroupId: 1 } } })],
    ['a view', () => run('query', {}, { query: { static: { view: 'short' } } })],
    ['an unknown query option', () => query({ $search: 'a' })],
    ['a nested property', () => query({ $filter: 'size/width eq 1' })],
    ['a comparison of two properties', () => query({ $filter: 'name eq note' })],
    ['arithmetic', () => query({ $filter: 'amount add 1 gt 5' })],
    ['a filter without a comparison', () => query({ $filter: 'done' })],
    ['another function', () => query({ $filter: "indexof(name, 'a') eq 1" })],
    ['the author', () => query({ $filter: "$author/id eq 'a'" })],
    ['sorting by a nested property', () => query({ $orderby: 'size/width' })],
    ['the history', () => run('history.get', { id: 'a' })],
    ['deleting everything', () => run('delete.all', {})],
  ])('should report that %s is not supported', async (name, action) => {
    const error = await getError(action());
    expect(error?.status).toBe(400);
    expect(await query()).toStrictEqual([]);
  });

  it('should emit an event after each change', async () => {
    const changes: unknown[] = [];
    ee.on('resource:item:changed', async (change) => {
      const stored = await query();
      changes.push([change, stored.map(({ name }) => name)]);
    });

    const { id } = await run('create', { name: 'a' });
    await vi.waitFor(() => expect(changes).toHaveLength(1));
    await run('patch', { id, name: 'b' });
    await vi.waitFor(() => expect(changes).toHaveLength(2));
    await run('delete', { id });
    await vi.waitFor(() => expect(changes).toHaveLength(3));

    const change = { resourceIds: [id], local: true };
    expect(changes).toStrictEqual([
      [change, ['a']],
      [change, ['b']],
      [change, []],
    ]);
  });

  it('should not emit an event if nothing changes', async () => {
    const { id } = await run('create', { name: 'a' });
    const listener = vi.fn();
    ee.on('resource:item:changed', listener);

    await run('patch', { id, name: 'a' });
    await getError(run('patch', { id, name: 1 }));
    await getError(run('delete', { id: 'unknown' }));
    await run('get', { id });
    await query();

    expect(listener).not.toHaveBeenCalled();
  });

  it('should create a resource once when other tabs can not be told', async () => {
    vi.spyOn(BroadcastChannel.prototype, 'postMessage').mockImplementation(() => {
      throw new DOMException('The channel is closed.', 'InvalidStateError');
    });

    await run('create', { name: 'a' });

    expect(await query()).toHaveLength(1);
  });

  it('should tell other tabs about a change, and emit theirs', async () => {
    const otherTab = new BroadcastChannel('appsemble-42-resources');
    const received = new Promise((resolve) => {
      otherTab.addEventListener('message', ({ data }) => resolve(data), { once: true });
    });
    const events: unknown[] = [];
    ee.on('resource:item:changed', (change) => events.push(change));
    const stop = listenToOtherTabs(ee);

    const { id } = await run('create', { name: 'a' });
    const message = await received;
    // eslint-disable-next-line unicorn/require-post-message-target-origin
    otherTab.postMessage(message);
    await vi.waitFor(() => expect(events).toHaveLength(2));
    stop();
    otherTab.close();

    expect(events).toStrictEqual([
      { resourceIds: [id], local: true },
      { resourceIds: [id], local: false },
    ]);
  });

  it('should keep the stored data and report an error when the device is full', async () => {
    const { id } = await run('create', { name: 'a' });
    const onError = { type: 'static', value: 'handled' };
    const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
      throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
    });

    expect(await getError(run('patch', { id, name: 'b' }))).toStrictEqual({
      message: 'The quota has been exceeded.',
      status: 507,
    });
    expect(await run('patch', { id, name: 'b' }, { onError })).toBe('handled');

    put.mockRestore();
    expect(await run('get', { id })).toMatchObject({ name: 'a' });
  });

  it('should report an error when the storage is unavailable, and recover', async () => {
    // Another version of the app upgrades the database, which closes the connection of this one.
    const upgraded = await openDB('appsemble-42-resources', 2);
    expect(await getError(run('create', { name: 'a' }))).toMatchObject({ status: 500 });
    upgraded.close();
    await deleteDB('appsemble-42-resources');

    expect(await run('create', { name: 'a' })).toMatchObject({ name: 'a' });
  });
});
