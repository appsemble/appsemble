import { EventEmitter } from 'events';

import { type ActionDefinition, type AppDefinition, type AppMemberInfo } from '@appsemble/lang-sdk';
import axios, { type AxiosRequestConfig } from 'axios';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createTestAction } from '../makeActions.js';
import { apiUrl } from '../settings.js';

const appDefinition: AppDefinition = {
  name: 'Test App',
  defaultPage: '',
  resources: {
    pet: { schema: { type: 'object' } },
  },
  pages: [],
};

let mock: MockAdapter;
let request: AxiosRequestConfig;

beforeEach(() => {
  mock = new MockAdapter(axios as ConstructorParameters<typeof MockAdapter>[0]);
});

afterEach(() => {
  mock.restore();
});

describe('resource.get', () => {
  it('should make a GET request', async () => {
    mock.onAny(/.*/).reply((req) => {
      request = req;
      return [200, { type: 'cat' }, {}];
    });
    const action = createTestAction({
      appDefinition,
      definition: { type: 'resource.get', resource: 'pet' },
    });
    const result = await action({ id: 1 });
    expect(request.method).toBe('get');
    expect(request.url).toBe(`${apiUrl}/api/apps/42/resources/pet/1`);
    expect(request.params).toBeNull();
    expect(request.data).toBeUndefined();
    expect(result).toStrictEqual({ type: 'cat' });
  });

  it('should support explicit id param', async () => {
    mock.onGet(/.*/).reply((req) => {
      request = req;
      return [200, { type: 'crow' }, {}];
    });
    const action = createTestAction({
      appDefinition,
      definition: { type: 'resource.get', resource: 'pet', id: { prop: 'test' } },
    });
    const result = await action({ test: 33 });
    expect(request.method).toBe('get');
    expect(request.url).toBe(`${apiUrl}/api/apps/42/resources/pet/33`);
    expect(request.params).toBeNull();
    expect(request.data).toBeUndefined();
    expect(result).toStrictEqual({ type: 'crow' });
  });

  it('should make a GET request with views', async () => {
    mock.onAny(/.*/).reply((req) => {
      request = req;
      return [200, { type: 'dog' }, {}];
    });
    const action = createTestAction({
      appDefinition,
      definition: {
        type: 'resource.get',
        resource: 'pet',
        view: 'dogs',
        query: { static: { $filter: "type eq 'dog'" } },
      },
    });
    const result = await action({ id: 1 });
    expect(request.method).toBe('get');
    expect(request.url).toBe(`${apiUrl}/api/apps/42/resources/pet/1`);
    expect(request.params).toStrictEqual({ $filter: "type eq 'dog'", view: 'dogs' });
    expect(request.data).toBeUndefined();
    expect(result).toStrictEqual({ type: 'dog' });
  });

  it('should expose $etag from the response header', async () => {
    mock.onAny(/.*/).reply((req) => {
      request = req;
      return [200, { type: 'cat' }, { etag: '"etag-1"' }];
    });
    const action = createTestAction({
      appDefinition,
      definition: { type: 'resource.get', resource: 'pet' },
    });
    const result = await action({ id: 1 });
    expect(request.method).toBe('get');
    expect(result).toStrictEqual({ $etag: '"etag-1"', type: 'cat' });
  });
});

describe('resource.update.group', () => {
  it('should make a PUT request to the right URL', async () => {
    mock.onAny(/.*/).reply((req) => {
      request = req;
      return [200, 5, {}];
    });
    const action = createTestAction({
      appDefinition,
      definition: { type: 'resource.update.group', resource: 'pet' },
    });
    const result = await action({
      id: 84,
      type: 'fish',
      groupId: 5,
    });
    expect(request.method).toBe('put');
    expect(request.url).toBe(`${apiUrl}/api/apps/42/resources/pet/84/group`);
    expect(request.params).toBeNull();
    expect(request.data).toBe('{"groupId":5}');
    expect(result).toBe(5);
  });

  it('should support explicit groupId param', async () => {
    mock.onAny(/.*/).reply((req) => {
      request = req;
      return [200, 10, {}];
    });
    const action = createTestAction({
      appDefinition,
      definition: {
        type: 'resource.update.group',
        resource: 'pet',
        groupId: { prop: 'targetGroup' },
      },
    });
    const result = await action({
      id: 84,
      targetGroup: 10,
    });
    expect(request.method).toBe('put');
    expect(request.url).toBe(`${apiUrl}/api/apps/42/resources/pet/84/group`);
    expect(request.data).toBe('{"groupId":10}');
    expect(result).toBe(10);
  });

  it('should support explicit id param', async () => {
    mock.onAny(/.*/).reply((req) => {
      request = req;
      return [200, 7, {}];
    });
    const action = createTestAction({
      appDefinition,
      definition: { type: 'resource.update.group', resource: 'pet', id: { prop: 'resourceId' } },
    });
    const result = await action({
      resourceId: 99,
      groupId: 7,
    });
    expect(request.method).toBe('put');
    expect(request.url).toBe(`${apiUrl}/api/apps/42/resources/pet/99/group`);
    expect(request.data).toBe('{"groupId":7}');
    expect(result).toBe(7);
  });
});

describe('resource.update.positions', () => {
  it('should make a PUT request to the right URL', async () => {
    mock.onAny(/.*/).reply((req) => {
      request = req;
      return [200, { id: 84, Position: (44.55 + 45.66) / 2 }, {}];
    });
    const action = createTestAction({
      appDefinition,
      definition: { type: 'resource.update.positions', resource: 'pet' },
    });
    const result = await action({
      id: 84,
      type: 'fish',
      prevResourcePosition: 44.55,
      nextResourcePosition: 45.66,
    });
    expect(request.method).toBe('put');
    expect(request.url).toBe(`${apiUrl}/api/apps/42/resources/pet/84/positions`);
    expect(request.params).toBeNull();
    expect(request.data).toBe('{"prevResourcePosition":44.55,"nextResourcePosition":45.66}');
    expect(result).toStrictEqual({ id: 84, Position: (44.55 + 45.66) / 2 });
  });

  it('should keep positions unchanged for ascending order', async () => {
    mock.onAny(/.*/).reply((req) => {
      request = req;
      return [200, { id: 84 }, {}];
    });
    const action = createTestAction({
      appDefinition,
      definition: { type: 'resource.update.positions', resource: 'pet', order: 'asc' },
    });
    await action({
      id: 84,
      prevResourcePosition: 44.55,
      nextResourcePosition: 45.66,
    });
    expect(request.data).toBe('{"prevResourcePosition":44.55,"nextResourcePosition":45.66}');
  });

  it('should swap the neighboring positions for descending order', async () => {
    mock.onAny(/.*/).reply((req) => {
      request = req;
      return [200, { id: 84 }, {}];
    });
    const action = createTestAction({
      appDefinition,
      definition: { type: 'resource.update.positions', resource: 'pet', order: 'desc' },
    });
    await action({
      id: 84,
      prevResourcePosition: 44.55,
      nextResourcePosition: 45.66,
    });
    expect(request.data).toBe('{"prevResourcePosition":45.66,"nextResourcePosition":44.55}');
  });
});

describe('resource.query', () => {
  it('should make a GET request', async () => {
    mock.onAny(/.*/).reply((req) => {
      request = req;
      return [200, [{ type: 'cat' }], {}];
    });
    const action = createTestAction({
      appDefinition,
      definition: { type: 'resource.query', resource: 'pet' },
    });
    const result = await action();
    expect(request.method).toBe('get');
    expect(request.url).toBe(`${apiUrl}/api/apps/42/resources/pet`);
    expect(request.params).toBeNull();
    expect(request.data).toBeUndefined();
    expect(result).toStrictEqual([{ type: 'cat' }]);
  });

  it('should make a GET request with views', async () => {
    mock.onAny(/.*/).reply((req) => {
      request = req;
      return [200, { type: 'dog' }, {}];
    });
    const action = createTestAction({
      appDefinition,
      definition: {
        type: 'resource.query',
        resource: 'pet',
        view: 'dogs',
        query: { static: { $filter: "type eq 'dog'" } },
      },
    });
    const result = await action({ id: 1 });
    expect(request.method).toBe('get');
    expect(request.url).toBe(`${apiUrl}/api/apps/42/resources/pet`);
    expect(request.params).toStrictEqual({ $filter: "type eq 'dog'", view: 'dogs' });
    expect(request.data).toBeUndefined();
    expect(result).toStrictEqual({ type: 'dog' });
  });

  it('should make a GET request with $own', async () => {
    mock.onAny(/.*/).reply((req) => {
      request = req;
      return [200, { type: 'dog' }, {}];
    });
    const action = createTestAction({
      appDefinition,
      definition: {
        type: 'resource.query',
        resource: 'pet',
        own: true,
        query: { static: { $filter: "type eq 'dog'" } },
      },
    });
    const result = await action({ id: 1 });
    expect(request.method).toBe('get');
    expect(request.url).toBe(`${apiUrl}/api/apps/42/resources/pet`);
    expect(request.params).toStrictEqual({ $filter: "type eq 'dog'", $own: true });
    expect(request.data).toBeUndefined();
    expect(result).toStrictEqual({ type: 'dog' });
  });

  it('keeps the action input out of the URL of an own query', async () => {
    mock.onGet(/.*/).reply((req) => {
      request = req;
      return [200, [], {}];
    });
    const action = createTestAction({
      appDefinition,
      definition: { type: 'resource.query', resource: 'pet', own: true },
    });
    await action({ id: 1 });
    expect(axios.getUri(request)).toBe(`${apiUrl}/api/apps/42/resources/pet?$own=true`);
  });
});

describe('resource selectedGroupId', () => {
  const selectedGroup = { id: 5, name: 'Group A', role: 'Member' };

  it('defaults the selectedGroupId to the currently selected group', async () => {
    mock.onAny(/.*/).reply((req) => {
      request = req;
      return [200, [], {}];
    });
    const action = createTestAction({
      appDefinition,
      definition: { type: 'resource.query', resource: 'pet' },
      getAppMemberSelectedGroup: () => selectedGroup,
    });
    await action();
    expect(request.params).toStrictEqual({ selectedGroupId: 5 });
  });

  it('infers the selectedGroupId from the input data', async () => {
    mock.onAny(/.*/).reply((req) => {
      request = req;
      return [200, [], {}];
    });
    const action = createTestAction({
      appDefinition,
      definition: { type: 'resource.query', resource: 'pet' },
      getAppMemberSelectedGroup: () => selectedGroup,
    });
    await action({ selectedGroupId: 9 });
    expect(request.params).toStrictEqual({ selectedGroupId: 9 });
  });

  it('prefers the selectedGroupId defined on the action', async () => {
    mock.onAny(/.*/).reply((req) => {
      request = req;
      return [200, [], {}];
    });
    const action = createTestAction({
      appDefinition,
      definition: { type: 'resource.query', resource: 'pet', selectedGroupId: 7 },
      getAppMemberSelectedGroup: () => selectedGroup,
    });
    await action({ selectedGroupId: 9 });
    expect(request.params).toStrictEqual({ selectedGroupId: 7 });
  });

  it('sends the action-defined selectedGroupId even when no group is selected', async () => {
    mock.onAny(/.*/).reply((req) => {
      request = req;
      return [200, [], {}];
    });
    const action = createTestAction({
      appDefinition,
      definition: { type: 'resource.query', resource: 'pet', selectedGroupId: 7 },
    });
    await action();
    expect(request.params).toStrictEqual({ selectedGroupId: 7 });
  });

  it('omits the selectedGroupId when no group is selected and none is defined', async () => {
    mock.onAny(/.*/).reply((req) => {
      request = req;
      return [200, [], {}];
    });
    const action = createTestAction({
      appDefinition,
      definition: { type: 'resource.query', resource: 'pet' },
    });
    await action();
    expect(request.params).toBeNull();
  });

  it.each([
    ['resource.get', { id: 1, name: 'Tom' }, 'selectedGroupId=5&author=5'],
    ['resource.history.get', { id: 1, name: 'Tom' }, 'selectedGroupId=5'],
    ['resource.query', { name: 'Tom' }, 'selectedGroupId=5'],
    ['resource.count', { name: 'Tom' }, 'selectedGroupId=5'],
    ['resource.create', [{ name: 'Tom' }, { name: 'Jerry' }], 'selectedGroupId=5'],
    ['resource.update', { id: 1, name: 'Tom' }, 'selectedGroupId=5'],
    ['resource.update.group', { id: 1, groupId: 6 }, 'selectedGroupId=5'],
    [
      'resource.update.positions',
      { id: 1, prevResourcePosition: 1, nextResourcePosition: 2 },
      'selectedGroupId=5',
    ],
    ['resource.patch', { id: 1, name: 'Tom' }, 'selectedGroupId=5'],
    ['resource.delete', { id: 1, name: 'Tom' }, 'selectedGroupId=5'],
    ['resource.delete.bulk', [63, 64], 'selectedGroupId=5'],
  ] as const)('keeps the input of %s out of the URL', async (type, input, query) => {
    mock.onAny(/.*/).reply((req) => {
      request = req;
      return [200, {}, {}];
    });
    const action = createTestAction({
      appDefinition,
      definition: { type, resource: 'pet' },
      getAppMemberSelectedGroup: () => selectedGroup,
    });
    await action(input);
    expect(axios.getUri(request)).toBe(`${request.url}?${query}`);
  });

  it('finds and deletes all resources of the group the input names', async () => {
    const requests: AxiosRequestConfig[] = [];
    mock.onGet(/.*/).reply((req) => {
      requests.push(req);
      return [200, [{ id: 1 }], {}];
    });
    mock.onDelete(/.*/).reply((req) => {
      requests.push(req);
      return [204, null, {}];
    });
    const action = createTestAction({
      appDefinition,
      definition: {
        type: 'resource.delete.all',
        resource: 'pet',
        selectedGroupId: { prop: 'groupId' },
      },
      getAppMemberSelectedGroup: () => selectedGroup,
    });
    await action({ groupId: 7 });
    expect(requests.map((req) => [req.method, axios.getUri(req)])).toStrictEqual([
      ['get', `${apiUrl}/api/apps/42/resources/pet?selectedGroupId=7`],
      ['delete', `${apiUrl}/api/apps/42/resources/pet?selectedGroupId=7`],
    ]);
  });
});

describe('resource.count', () => {
  it('should make a GET request', async () => {
    mock.onAny(/.*/).reply((req) => {
      request = req;
      return [200, 12, {}];
    });
    const action = createTestAction({
      appDefinition,
      definition: { type: 'resource.count', resource: 'pet' },
    });
    const result = await action();
    expect(request.method).toBe('get');
    expect(request.url).toBe(`${apiUrl}/api/apps/42/resources/pet/$count`);
    expect(request.params).toBeNull();
    expect(request.data).toBeUndefined();
    expect(result).toBe(12);
  });

  it('should make a GET request with $own', async () => {
    mock.onAny(/.*/).reply((req) => {
      request = req;
      return [200, 12, {}];
    });
    const action = createTestAction({
      appDefinition,
      definition: { type: 'resource.count', resource: 'pet', own: true },
    });
    const result = await action();
    expect(request.method).toBe('get');
    expect(request.url).toBe(`${apiUrl}/api/apps/42/resources/pet/$count`);
    expect(request.params).toStrictEqual({ $own: true });
    expect(request.data).toBeUndefined();
    expect(result).toBe(12);
  });
});

describe('resource.create', () => {
  it('should make a POST request', async () => {
    mock.onAny(/.*/).reply((req) => {
      request = req;
      return [200, { ...JSON.parse(req.data), id: 84 }, {}];
    });
    const action = createTestAction({
      appDefinition,
      definition: { type: 'resource.create', resource: 'pet' },
    });
    const result = await action({ type: 'fish' });
    expect(request.method).toBe('post');
    expect(request.url).toBe(`${apiUrl}/api/apps/42/resources/pet`);
    expect(request.params).toBeNull();
    expect(request.data).toBe('{"type":"fish"}');
    expect(result).toStrictEqual({ id: 84, type: 'fish' });
  });
});

describe('resource.update', () => {
  it('should make a PUT request', async () => {
    mock.onAny(/.*/).reply((req) => {
      request = req;
      return [200, { ...JSON.parse(req.data), id: 84 }, {}];
    });
    const action = createTestAction({
      appDefinition,
      definition: { type: 'resource.update', resource: 'pet' },
    });
    const result = await action({ id: 84, type: 'fish' });
    expect(request.method).toBe('put');
    expect(request.url).toBe(`${apiUrl}/api/apps/42/resources/pet/84`);
    expect(request.params).toBeNull();
    expect(request.data).toBe('{"id":84,"type":"fish"}');
    expect(result).toStrictEqual({ id: 84, type: 'fish' });
  });

  it('should send If-Match from data.$etag and expose the new $etag', async () => {
    mock.onAny(/.*/).reply((req) => {
      request = req;
      return [200, { ...JSON.parse(req.data), id: 84 }, { etag: '"etag-2"' }];
    });
    const action = createTestAction({
      appDefinition,
      definition: { type: 'resource.update', resource: 'pet' },
    });
    const result = await action({ id: 84, type: 'fish', $etag: '"etag-1"' });
    expect(request.method).toBe('put');
    expect(request.headers?.['If-Match'] ?? request.headers?.['if-match']).toBe('"etag-1"');
    expect(result).toStrictEqual({ $etag: '"etag-2"', id: 84, type: 'fish' });
  });

  it('should omit If-Match when data has no $etag', async () => {
    mock.onAny(/.*/).reply((req) => {
      request = req;
      return [200, { ...JSON.parse(req.data), id: 84 }, {}];
    });
    const action = createTestAction({
      appDefinition,
      definition: { type: 'resource.update', resource: 'pet' },
    });
    await action({ id: 84, type: 'fish' });
    expect(request.headers?.['If-Match'] ?? request.headers?.['if-match']).toBeUndefined();
  });

  it('should update using the latest resource as optimistic context', async () => {
    const requests: AxiosRequestConfig[] = [];
    mock.onGet(`${apiUrl}/api/apps/42/resources/pet/84`).reply((req) => {
      requests.push(req);
      return [200, { id: 84, age: 7, name: 'Fluffy' }, { etag: '"etag-1"' }];
    });
    mock.onPut(`${apiUrl}/api/apps/42/resources/pet/84`).reply((req) => {
      requests.push(req);
      return [200, JSON.parse(req.data), { etag: '"etag-2"' }];
    });
    const action = createTestAction({
      appDefinition,
      definition: {
        type: 'resource.update',
        resource: 'pet',
        optimistic: {},
        body: {
          'object.assign': {
            age: [{ context: 'resource' }, { prop: 'age' }],
            name: { prop: 'name' },
          },
        },
      },
    });
    const result = await action({ id: 84, name: 'Mittens' });
    expect(requests).toHaveLength(2);
    expect(requests[1].headers?.['If-Match'] ?? requests[1].headers?.['if-match']).toBe('"etag-1"');
    expect(JSON.parse(requests[1].data)).toStrictEqual({ id: 84, name: 'Mittens', age: 7 });
    expect(result).toStrictEqual({ $etag: '"etag-2"', id: 84, age: 7, name: 'Mittens' });
  });

  it('should use the write query and selected group for optimistic prefetches', async () => {
    const requests: AxiosRequestConfig[] = [];
    mock.onGet(`${apiUrl}/api/apps/42/resources/pet/84`).reply((req) => {
      requests.push(req);
      return [200, { id: 84, name: 'Fluffy' }, { etag: '"etag-1"' }];
    });
    mock.onPut(`${apiUrl}/api/apps/42/resources/pet/84`).reply((req) => {
      requests.push(req);
      return [200, JSON.parse(req.data), { etag: '"etag-2"' }];
    });
    const action = createTestAction({
      appDefinition: {
        ...appDefinition,
        resources: {
          pet: {
            schema: { type: 'object' },
            update: { query: { static: { audit: 'write' } } },
          },
        },
      },
      definition: {
        type: 'resource.update',
        resource: 'pet',
        selectedGroupId: 7,
        optimistic: {},
      },
    });
    await action({ id: 84, selectedGroupId: 9, name: 'Mittens' });
    expect(requests).toHaveLength(2);
    expect(requests[0].params).toStrictEqual({ audit: 'write', selectedGroupId: 7 });
    expect(requests[1].params).toStrictEqual({ audit: 'write', selectedGroupId: 7 });
    expect(requests[1].headers?.['If-Match'] ?? requests[1].headers?.['if-match']).toBe('"etag-1"');
  });
});

describe('resource.patch', () => {
  it('should make a PATCH request', async () => {
    mock.onAny(/.*/).reply((req) => {
      request = req;
      return [200, { ...JSON.parse(req.data), id: 84 }, {}];
    });
    const action = createTestAction({
      appDefinition,
      definition: { type: 'resource.patch', resource: 'pet' },
    });
    const result = await action({ id: 84, type: 'fish' });
    expect(request.method).toBe('patch');
    expect(request.url).toBe(`${apiUrl}/api/apps/42/resources/pet/84`);
    expect(request.params).toBeNull();
    expect(request.data).toBe('{"id":84,"type":"fish"}');
    expect(result).toStrictEqual({ id: 84, type: 'fish' });
  });

  it('should allow resource id to be explicit', async () => {
    mock.onPatch(/.*/).reply((req) => {
      request = req;
      return [200, { ...JSON.parse(req.data), id: 84 }, {}];
    });
    const action = createTestAction({
      appDefinition,
      definition: { type: 'resource.patch', resource: 'pet', id: 84 },
    });
    const result = await action({ type: 'fish' });
    expect(request.method).toBe('patch');
    expect(request.url).toBe(`${apiUrl}/api/apps/42/resources/pet/84`);
    expect(request.data).toBe('{"type":"fish"}');
    expect(result).toStrictEqual({ id: 84, type: 'fish' });
  });

  it('should send If-Match from data.$etag for patches', async () => {
    mock.onPatch(/.*/).reply((req) => {
      request = req;
      return [200, { ...JSON.parse(req.data), id: 84 }, { etag: '"etag-3"' }];
    });
    const action = createTestAction({
      appDefinition,
      definition: { type: 'resource.patch', resource: 'pet', id: 84 },
    });
    const result = await action({ type: 'fish', $etag: '"etag-2"' });
    expect(request.method).toBe('patch');
    expect(request.headers?.['If-Match'] ?? request.headers?.['if-match']).toBe('"etag-2"');
    expect(result).toStrictEqual({ $etag: '"etag-3"', id: 84, type: 'fish' });
  });

  it('should omit If-Match when patch data has no $etag', async () => {
    mock.onPatch(/.*/).reply((req) => {
      request = req;
      return [200, { ...JSON.parse(req.data), id: 84 }, {}];
    });
    const action = createTestAction({
      appDefinition,
      definition: { type: 'resource.patch', resource: 'pet', id: 84 },
    });
    await action({ type: 'fish' });
    expect(request.headers?.['If-Match'] ?? request.headers?.['if-match']).toBeUndefined();
  });

  it('should retry optimistic patches using the latest resource', async () => {
    const requests: AxiosRequestConfig[] = [];
    let patchAttempts = 0;
    mock.onGet(`${apiUrl}/api/apps/42/resources/pet/84`).reply((req) => {
      requests.push(req);
      return patchAttempts === 0
        ? [
            200,
            {
              id: 84,
              tasks: [
                { completed: false, title: 'Task 1' },
                { completed: false, title: 'Task 2' },
              ],
            },
            { etag: '"etag-1"' },
          ]
        : [
            200,
            {
              id: 84,
              tasks: [
                { completed: true, title: 'Task 1' },
                { completed: false, title: 'Task 2' },
              ],
            },
            { etag: '"etag-2"' },
          ];
    });
    mock.onPatch(`${apiUrl}/api/apps/42/resources/pet/84`).reply((req) => {
      requests.push(req);
      patchAttempts += 1;
      return patchAttempts === 1
        ? [412, { code: 'RESOURCE_PRECONDITION_FAILED' }, {}]
        : [200, JSON.parse(req.data), { etag: '"etag-3"' }];
    });
    const action = createTestAction({
      appDefinition,
      definition: {
        type: 'resource.patch',
        resource: 'pet',
        id: 84,
        optimistic: { retries: 1 },
        body: {
          'object.from': {
            tasks: [
              { context: 'resource' },
              { prop: 'tasks' },
              {
                'array.map': {
                  if: {
                    condition: {
                      equals: [{ array: 'index' }, [{ root: null }, { prop: 'taskIndex' }]],
                    },
                    then: {
                      'object.assign': {
                        completed: true,
                      },
                    },
                    else: {
                      'object.from': {
                        completed: { prop: 'completed' },
                        title: { prop: 'title' },
                      },
                    },
                  },
                },
              },
            ],
          },
        },
      },
    });
    const result = await action({ taskIndex: 1 });
    expect(requests).toHaveLength(4);
    expect(requests[1].headers?.['If-Match'] ?? requests[1].headers?.['if-match']).toBe('"etag-1"');
    expect(requests[3].headers?.['If-Match'] ?? requests[3].headers?.['if-match']).toBe('"etag-2"');
    expect(requests[3].data).toBe(
      '{"tasks":[{"completed":true,"title":"Task 1"},{"completed":true,"title":"Task 2"}]}',
    );
    expect(result).toStrictEqual({
      $etag: '"etag-3"',
      tasks: [
        { completed: true, title: 'Task 1' },
        { completed: true, title: 'Task 2' },
      ],
    });
  });
});

describe('resource.delete', () => {
  it('should make a DELETE request', async () => {
    mock.onAny(/.*/).reply((req) => {
      request = req;
      return [204, null, {}];
    });
    const action = createTestAction({
      appDefinition,
      definition: { type: 'resource.delete', resource: 'pet' },
    });
    const result = await action({ id: 63 });
    expect(request.method).toBe('delete');
    expect(request.url).toBe(`${apiUrl}/api/apps/42/resources/pet/63`);
    expect(request.params).toBeNull();
    expect(request.data).toBeUndefined();
    expect(result).toBeNull();
  });

  it('should send If-Match from data.$etag for deletes', async () => {
    mock.onDelete(/.*/).reply((req) => {
      request = req;
      return [204, null, {}];
    });
    const action = createTestAction({
      appDefinition,
      definition: { type: 'resource.delete', resource: 'pet' },
    });
    await action({ id: 63, $etag: '"etag-1"' });
    expect(request.method).toBe('delete');
    expect(request.headers?.['If-Match'] ?? request.headers?.['if-match']).toBe('"etag-1"');
  });

  it('should omit If-Match when delete data has no $etag', async () => {
    mock.onDelete(/.*/).reply((req) => {
      request = req;
      return [204, null, {}];
    });
    const action = createTestAction({
      appDefinition,
      definition: { type: 'resource.delete', resource: 'pet' },
    });
    await action({ id: 63 });
    expect(request.headers?.['If-Match'] ?? request.headers?.['if-match']).toBeUndefined();
  });
});

describe('resource.delete.all', () => {
  it('should make a DELETE request for all resources', async () => {
    mock.onGet(/.*/).reply(() => [
      200,
      [
        { id: 1, type: 'pet' },
        { id: 2, type: 'pet' },
      ],
      {},
    ]);
    mock.onDelete(/.*/).reply((req) => {
      request = req;
      return [204, null, {}];
    });
    const action = createTestAction({
      appDefinition,
      definition: { type: 'resource.delete.all', resource: 'pet' },
    });
    const result = await action();
    expect(request.method).toBe('delete');
    expect(request.url).toBe(`${apiUrl}/api/apps/42/resources/pet`);
    expect(request.params).toBeNull();
    expect(request.data).toBe('[1,2]');
    expect(result).toBeNull();
  });
});

describe('resource.delete.bulk', () => {
  it('should make a DELETE request for several resources', async () => {
    mock.onDelete(/.*/).reply((req) => {
      request = req;
      return [204, null, {}];
    });
    const action = createTestAction({
      appDefinition,
      definition: { type: 'resource.delete.bulk', resource: 'pet', body: { 'array.from': [63] } },
    });
    const result = await action([63]);
    expect(request.method).toBe('delete');
    expect(request.url).toBe(`${apiUrl}/api/apps/42/resources/pet`);
    expect(request.params).toBeNull();
    expect(request.data).toBe('[63]');
    expect(result).toBeNull();
  });
});

describe('resource change event', () => {
  let ee: EventEmitter;
  let changes: unknown[];

  beforeEach(() => {
    // eslint-disable-next-line unicorn/prefer-event-target
    ee = new EventEmitter();
    changes = [];
    ee.on('resource:pet:changed', (change) => changes.push(change));
  });

  async function run(
    type: string,
    data: unknown,
    params: {
      appDefinition?: AppDefinition;
      getAppMemberInfo?: () => AppMemberInfo;
      getSignal?: () => AbortSignal;
    } = {},
  ): Promise<void> {
    const action = createTestAction({
      appDefinition,
      ee,
      definition: { type, resource: 'pet' } as ActionDefinition,
      ...params,
    });
    await (action as (input: unknown) => Promise<unknown>)(data);
  }

  it.each<[type: string, data: unknown, response: unknown, resourceIds: unknown[]]>([
    ['resource.create', { name: 'Cat' }, { id: 3, name: 'Cat' }, [3]],
    ['resource.create', [{ name: 'Cat' }, { name: 'Dog' }], [{ id: 3 }, { id: 4 }], [3, 4]],
    ['resource.update', { id: 3, name: 'Cat' }, { id: 3, name: 'Cat' }, [3]],
    ['resource.patch', { id: 3, name: 'Cat' }, { id: 3, name: 'Cat' }, [3]],
    ['resource.delete', { id: 3 }, undefined, [3]],
    ['resource.delete.bulk', [3, 4], undefined, [3, 4]],
    ['resource.update.positions', { id: 3 }, { Position: 1 }, [3]],
    [
      'resource.patch',
      { id: '0F8FAD5B-D9CB-469F-A165-70867728950E' },
      { id: '0f8fad5b-d9cb-469f-a165-70867728950e' },
      ['0f8fad5b-d9cb-469f-a165-70867728950e'],
    ],
    [
      'resource.delete.bulk',
      ['0F8FAD5B-D9CB-469F-A165-70867728950E', 3],
      undefined,
      ['0f8fad5b-d9cb-469f-a165-70867728950e', 3],
    ],
  ])('should be emitted once after %s', async (type, data, response, resourceIds) => {
    mock.onAny(/.*/).reply(200, response);

    await run(type, data);

    expect(changes).toStrictEqual([{ resourceIds, local: true }]);
  });

  it('should not be emitted when reading or after a failed write', async () => {
    mock.onGet(/.*/).reply(200, { id: 3 });
    mock.onAny(/.*/).reply(400);

    await run('resource.get', { id: 3 });
    await run('resource.patch', { id: 3 }).catch(() => null);

    expect(changes).toStrictEqual([]);
  });

  it('should not be local if the block that made the change is gone', async () => {
    const controller = new AbortController();
    let { signal } = controller;
    mock.onAny(/.*/).reply(() => {
      controller.abort();
      signal = new AbortController().signal;
      return [200, { id: 3 }];
    });

    await run('resource.patch', { id: 3 }, { getSignal: () => signal });

    expect(changes).toStrictEqual([{ resourceIds: [3], local: false }]);
  });

  it('should not notify another app member about a write from the previous member', async () => {
    let member = { sub: 'first' } as AppMemberInfo;
    mock.onAny(/.*/).reply(() => {
      member = { sub: 'second' } as AppMemberInfo;
      return [200, { id: 3 }];
    });

    await run('resource.patch', { id: 3 }, { getAppMemberInfo: () => member });

    expect(changes).toStrictEqual([]);
  });

  it('should not be emitted for resources outside of Appsemble', async () => {
    mock.onAny(/.*/).reply(200, { id: 3 });

    await run(
      'resource.patch',
      { id: 3 },
      {
        appDefinition: {
          ...appDefinition,
          resources: { pet: { schema: { type: 'object' }, url: 'https://example.com/pets' } },
        },
      },
    );

    expect(changes).toStrictEqual([]);
  });

  it('should not let a listener make the write fail', async () => {
    mock.onAny(/.*/).reply(200, { id: 3 });
    ee.on('resource:pet:changed', () => {
      throw new Error('The listener failed');
    });

    await run('resource.patch', { id: 3 });

    expect(changes).toHaveLength(1);
  });
});
