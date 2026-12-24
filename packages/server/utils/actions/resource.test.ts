import { type ActionDefinition } from '@appsemble/lang-sdk';
import { uuid4Pattern } from '@appsemble/utils';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { type ServerActionParameters } from './index.js';
import { create, get, patch, query, remove, removeAll, removeBulk, update } from './resource.js';
import { App, getAppDB, Organization } from '../../models/index.js';
import { options } from '../../options/options.js';
import { handleAction } from '../action.js';
import { argv, setArgv } from '../argv.js';
import { Mailer } from '../email/Mailer.js';

let mailer: Mailer;

/**
 * Minimal Koa-context stub so the locked-resource helper can route 404/412 via
 * `throwKoaError` from inside `handleAction(...)` without booting a real HTTP
 * server. The thrown error mirrors the body shape `throwKoaError` would write
 * to a real ctx, so existing property assertions keep working.
 *
 * @returns A Koa-context-shaped object accepted by `handleAction`.
 */
function makeKoaCtxStub(): any {
  return {
    response: { status: 200, body: undefined as any },
    get: () => '',
    throw() {
      const body = (this.response.body ?? {}) as any;
      const err: any = new Error(body.message ?? `Status ${this.response.status}`);
      err.status = this.response.status;
      err.statusCode = this.response.status;
      err.error = body.error;
      err.data = body.data;
      err.expose = true;
      throw err;
    },
  };
}

const exampleApp = (orgId: string, action: ActionDefinition, path = 'test-app'): Promise<App> =>
  App.create({
    OrganizationId: orgId,
    path,
    vapidPrivateKey: '',
    vapidPublicKey: '',
    definition: {
      name: 'Test App',
      defaultPage: '',
      resources: {
        person: {
          schema: {
            type: 'object',
            additionalProperties: false,
            required: ['firstName', 'lastName'],
            properties: {
              firstName: { type: 'string' },
              lastName: { type: 'string' },
            },
          },
          views: {
            fullName: {
              roles: ['$public'],
              remap: {
                'object.from': {
                  fullName: {
                    'string.format': {
                      template: '{firstName} {lastName}',
                      values: {
                        firstName: { prop: 'firstName' },
                        lastName: { prop: 'lastName' },
                      },
                    },
                  },
                },
              },
            },
          },
        },
        testResourceB: {
          schema: {
            type: 'object',
            additionalProperties: false,
            properties: {
              test: { type: 'string' },
            },
          },
        },
        testExpirableResource: {
          expires: '10m',
          schema: {
            type: 'object',
            required: ['foo'],
            properties: { foo: { type: 'string' } },
          },
          roles: ['$public'],
        },
        testHistoryTrue: {
          roles: ['$public'],
          history: true,
          schema: {
            type: 'object',
            properties: {
              string: { type: 'string' },
            },
          },
        },
        testHistoryDataTrue: {
          roles: ['$public'],
          history: { data: true },
          schema: {
            type: 'object',
            properties: {
              string: { type: 'string' },
            },
          },
        },
        testHistoryDataFalse: {
          roles: ['$public'],
          history: { data: false },
          schema: {
            type: 'object',
            properties: {
              string: { type: 'string' },
            },
          },
        },
      },
      pages: [],
      cron: {
        list: {
          schedule: '* * * * *',
          action,
        },
      },
    },
  } as Partial<App>);

describe('resource', () => {
  beforeAll(() => {
    vi.useFakeTimers();
  });

  beforeEach(async () => {
    // https://github.com/vitest-dev/vitest/issues/1154#issuecomment-1138717832
    vi.clearAllTimers();
    vi.setSystemTime(0);
    setArgv({ host: 'https://example.com' });
    mailer = new Mailer(argv);
    await Organization.create({ id: 'testorg' });
  });

  afterAll(() => {
    vi.useRealTimers();
  });

  it('should address a resource that has a UUID by its UUID', async () => {
    const id = '0f8fad5b-d9cb-469f-a165-70867728950e';
    const app = await exampleApp('testorg', { type: 'noop' });
    const { Resource } = await getAppDB(app.id);
    await Resource.create({
      type: 'person',
      uuid: id,
      data: { firstName: 'Spongebob', lastName: 'Squarepants' },
    });
    const run = (handler: any, type: string, data: unknown): Promise<unknown> =>
      handleAction(handler, {
        app,
        action: { type, resource: 'person' } as any,
        mailer,
        data,
        options,
        context: {} as any,
      });

    expect(await run(get, 'resource.get', { id })).toMatchObject({ id, firstName: 'Spongebob' });
    expect(
      await run(update, 'resource.update', { id, firstName: 'Patrick', lastName: 'Star' }),
    ).toMatchObject({ id, firstName: 'Patrick' });
    expect(await run(patch, 'resource.patch', { id, firstName: 'Sandy' })).toMatchObject({
      id,
      firstName: 'Sandy',
      lastName: 'Star',
    });
    await run(removeBulk, 'resource.delete.bulk', [id]);
    expect(await Resource.count()).toBe(0);
  });

  it.each([
    ['resource.update', update],
    ['resource.patch', patch],
  ])('should keep the assets of another type with the same UUID on %s', async (type, handler) => {
    const uuid = '0f8fad5b-d9cb-469f-a165-70867728950e';
    const app = await exampleApp('testorg', { type: 'noop' });
    const { Asset, Resource } = await getAppDB(app.id);
    await Resource.create({ type: 'testResourceB', uuid, data: {} });
    const other = await Resource.create({ type: 'testExpirableResource', uuid, data: {} });
    await Asset.create({ ResourceId: other.id, ResourceType: other.type });

    await handleAction(handler as any, {
      app,
      action: { type, resource: 'testResourceB' } as any,
      mailer,
      data: { id: uuid, test: 'Changed' },
      options,
      context: {} as any,
    });

    expect(await Asset.count()).toBe(1);
  });

  describe('resource.query', () => {
    it('should query resources', async () => {
      const action: ActionDefinition = {
        type: 'resource.query',
        resource: 'person',
      };
      const app = await exampleApp('testorg', action);

      const { Resource } = await getAppDB(app.id);
      await Resource.create({
        type: 'person',
        data: { name: 'Spongebob' },
      });
      await Resource.create({
        type: 'person',
        data: { name: 'Patrick' },
      });

      // @ts-expect-error 2345 argument of type is not assignable to parameter of type
      // (strictNullChecks) - Severe
      const result = await handleAction(query, {
        app,
        action,
        mailer,
        data: {},
        options,
        context: {} as any,
      });

      expect(result).toStrictEqual([
        {
          $created: '1970-01-01T00:00:00.000Z',
          $etag: expect.any(String),
          $updated: '1970-01-01T00:00:00.000Z',
          id: 1,
          name: 'Spongebob',
        },
        {
          $created: '1970-01-01T00:00:00.000Z',
          $etag: expect.any(String),
          $updated: '1970-01-01T00:00:00.000Z',
          id: 2,
          name: 'Patrick',
        },
      ]);
    });

    it('should expose $etag on each non-view query result, matching the get etag', async () => {
      const queryAction: ActionDefinition = { type: 'resource.query', resource: 'person' };
      const getAction: ActionDefinition = { type: 'resource.get', resource: 'person' };
      const app = await exampleApp('testorg', queryAction);

      const { Resource } = await getAppDB(app.id);
      const created = await Resource.create({
        type: 'person',
        data: { name: 'Spongebob' },
      });

      // @ts-expect-error 2345 argument of type is not assignable to parameter of type
      const queryResult = await handleAction(query, {
        app,
        action: queryAction,
        mailer,
        data: {},
        options,
        context: {} as any,
      });

      // @ts-expect-error 2345 argument of type is not assignable to parameter of type
      const getResult = await handleAction(get, {
        app,
        action: getAction,
        mailer,
        data: { id: created.id },
        options,
        context: {} as any,
      });

      expect((queryResult as { $etag: string }[])[0].$etag).toBe(
        (getResult as { $etag: string }).$etag,
      );
    });

    it('should support views', async () => {
      const action: ActionDefinition = {
        type: 'resource.query',
        resource: 'person',
        view: 'fullName',
      };
      const app = await exampleApp('testorg', action);

      const { Resource } = await getAppDB(app.id);
      await Resource.create({
        type: 'person',
        data: { firstName: 'Spongebob', lastName: 'Squarepants' },
      });
      await Resource.create({
        type: 'person',
        data: { firstName: 'Patrick', lastName: 'Star' },
      });

      // @ts-expect-error 2345 argument of type is not assignable to parameter of type
      // (strictNullChecks) - Severe
      const result = await handleAction(query, {
        app,
        action,
        mailer,
        data: {},
        options,
        context: {} as any,
      });

      expect(result).toStrictEqual([
        { fullName: 'Spongebob Squarepants' },
        { fullName: 'Patrick Star' },
      ]);
    });

    it('should only return resources that match the filter of the view', async () => {
      const action: ActionDefinition = {
        type: 'resource.query',
        resource: 'person',
        view: 'fullName',
      };
      const app = await exampleApp('testorg', action);
      const { definition } = app;
      await app.update({
        definition: {
          ...definition,
          resources: {
            ...definition.resources,
            person: {
              ...definition.resources!.person,
              views: {
                fullName: {
                  ...definition.resources!.person.views!.fullName,
                  filter: "lastName ne 'Star'",
                },
              },
            },
          },
        },
      });

      const { Resource } = await getAppDB(app.id);
      await Resource.create({
        type: 'person',
        data: { firstName: 'Spongebob', lastName: 'Squarepants' },
      });
      await Resource.create({
        type: 'person',
        data: { firstName: 'Patrick', lastName: 'Star' },
      });

      // @ts-expect-error 2345 argument of type is not assignable to parameter of type
      // (strictNullChecks) - Severe
      const result = await handleAction(query, {
        app,
        action,
        mailer,
        data: {},
        options,
        context: {} as any,
      });

      expect(result).toStrictEqual([{ fullName: 'Spongebob Squarepants' }]);
    });

    it('should support $top and $skip from the query remapper', async () => {
      const action: ActionDefinition = {
        type: 'resource.query',
        resource: 'person',
        query: {
          'object.from': {
            $orderby: 'firstName',
            $skip: { prop: 'skip' },
            $top: { prop: 'top' },
          },
        },
      };
      const app = await exampleApp('testorg', action);

      const { Resource } = await getAppDB(app.id);
      for (const firstName of ['Sandy', 'Patrick', 'Spongebob', 'Gary']) {
        await Resource.create({ type: 'person', data: { firstName, lastName: 'Bikini' } });
      }

      // @ts-expect-error 2345 argument of type is not assignable to parameter of type
      // (strictNullChecks) - Severe
      const result = await handleAction(query, {
        app,
        action,
        mailer,
        data: { skip: 1, top: 2 },
        options,
        context: {} as any,
      });

      expect((result as { firstName: string }[]).map(({ firstName }) => firstName)).toStrictEqual([
        'Patrick',
        'Sandy',
      ]);
    });
  });

  describe('resource.get', () => {
    it('should get a single resource', async () => {
      const action: ActionDefinition = {
        type: 'resource.get',
        resource: 'person',
      };
      const app = await exampleApp('testorg', action);

      const { Resource } = await getAppDB(app.id);
      await Resource.create({
        type: 'person',
        data: { name: 'Spongebob' },
      });
      await Resource.create({
        type: 'person',
        data: { name: 'Patrick' },
      });

      // @ts-expect-error 2345 argument of type is not assignable to parameter of type
      // (strictNullChecks) - Severe
      const result = await handleAction(get, {
        app,
        action,
        mailer,
        data: { id: 1 },
        options,
        context: {} as any,
      });

      expect(result).toStrictEqual({
        $created: '1970-01-01T00:00:00.000Z',
        $updated: '1970-01-01T00:00:00.000Z',
        $etag: expect.any(String),
        id: 1,
        name: 'Spongebob',
      });
    });

    it('should support views', async () => {
      const action: ActionDefinition = {
        type: 'resource.get',
        resource: 'person',
        view: 'fullName',
      };
      const app = await exampleApp('testorg', action);

      const { Resource } = await getAppDB(app.id);
      await Resource.create({
        type: 'person',
        data: { firstName: 'Spongebob', lastName: 'Squarepants' },
      });
      await Resource.create({
        type: 'person',
        data: { firstName: 'Patrick', lastName: 'Star' },
      });

      // @ts-expect-error 2345 argument of type is not assignable to parameter of type
      // (strictNullChecks) - Severe
      const result = await handleAction(get, {
        app,
        action,
        mailer,
        data: { id: 1 },
        options,
        context: {} as any,
      });

      expect(result).toStrictEqual({
        fullName: 'Spongebob Squarepants',
      });
    });

    it('should only return resources that match the filter of the view', async () => {
      const action: ActionDefinition = {
        type: 'resource.get',
        resource: 'person',
        view: 'fullName',
      };
      const app = await exampleApp('testorg', action);
      const { definition } = app;
      await app.update({
        definition: {
          ...definition,
          resources: {
            ...definition.resources,
            person: {
              ...definition.resources!.person,
              views: {
                fullName: {
                  ...definition.resources!.person.views!.fullName,
                  filter: "lastName ne 'Star'",
                },
              },
            },
          },
        },
      });

      const { Resource } = await getAppDB(app.id);
      await Resource.create({
        type: 'person',
        data: { firstName: 'Spongebob', lastName: 'Squarepants' },
      });
      await Resource.create({
        type: 'person',
        data: { firstName: 'Patrick', lastName: 'Star' },
      });

      await expect(
        // @ts-expect-error 2345 argument of type is not assignable to parameter of type
        // (strictNullChecks) - Severe
        handleAction(get, { app, action, mailer, data: { id: 2 }, options, context: {} as any }),
      ).rejects.toThrow('Resource not found');
    });

    it('should not be able to get a resource when missing an id', async () => {
      const action: ActionDefinition = {
        type: 'resource.get',
        resource: 'person',
      };

      const app = await exampleApp('testorg', action);

      const { Resource } = await getAppDB(app.id);
      await Resource.create({
        type: 'person',
        data: {
          firstName: 'Spongebob',
          lastName: 'Squarepants',
        },
      });

      await expect(() =>
        // @ts-expect-error 2345 argument of type is not assignable to parameter of type
        // (strictNullChecks) - Severe
        handleAction(get, {
          app,
          action,
          mailer,
          data: {},
          options,
          context: {} as any,
        }),
      ).rejects.toThrow('Missing id');

      const remainingResources = await Resource.findAll();
      const mappedResources = remainingResources.map((resource) => resource.toJSON());

      expect(mappedResources).toStrictEqual([
        {
          $created: '1970-01-01T00:00:00.000Z',
          $updated: '1970-01-01T00:00:00.000Z',
          firstName: 'Spongebob',
          id: 1,
          lastName: 'Squarepants',
        },
      ]);
    });

    it('should not be able to get a non-existent resource', async () => {
      const action: ActionDefinition = {
        type: 'resource.get',
        resource: 'person',
      };

      const app = await exampleApp('testorg', action);

      const { Resource } = await getAppDB(app.id);
      await Resource.create({
        type: 'person',
        data: {
          firstName: 'Spongebob',
          lastName: 'Squarepants',
        },
      });

      await expect(() =>
        // @ts-expect-error 2345 argument of type is not assignable to parameter of type
        // (strictNullChecks) - Severe
        handleAction(get, {
          app,
          action,
          mailer,
          data: { id: 72_183 },
          options,
          context: {} as any,
        }),
      ).rejects.toThrow('Resource not found');

      const remainingResources = await Resource.findAll();
      const mappedResources = remainingResources.map((resource) => resource.toJSON());

      expect(mappedResources).toStrictEqual([
        {
          $created: '1970-01-01T00:00:00.000Z',
          $updated: '1970-01-01T00:00:00.000Z',
          firstName: 'Spongebob',
          id: 1,
          lastName: 'Squarepants',
        },
      ]);
    });
  });

  describe('resource.create', () => {
    it('should create a new resource', async () => {
      const action: ActionDefinition = {
        type: 'resource.create',
        resource: 'person',
      };

      const app = await exampleApp('testorg', action);

      // @ts-expect-error 2345 argument of type is not assignable to parameter of type
      // (strictNullChecks) - Severe
      const result = await handleAction(create, {
        app,
        action,
        mailer,
        data: {
          firstName: 'Spongebob',
          lastName: 'Squarepants',
        },
        options,
        context: {} as any,
      });

      expect(result).toStrictEqual({
        $created: '1970-01-01T00:00:00.000Z',
        $updated: '1970-01-01T00:00:00.000Z',
        $etag: expect.any(String),
        id: 1,
        firstName: 'Spongebob',
        lastName: 'Squarepants',
      });
    });

    it('should create ephemeral resources in demo apps', async () => {
      const action: ActionDefinition = {
        type: 'resource.create',
        resource: 'person',
      };

      const app = await exampleApp('testorg', action);

      await app.update({ demoMode: true });
      await app.reload();

      // @ts-expect-error 2345 argument of type is not assignable to parameter of type
      // (strictNullChecks) - Severe
      const result = await handleAction(create, {
        app,
        action,
        mailer,
        data: {
          firstName: 'Spongebob',
          lastName: 'Squarepants',
        },
        options,
        context: {} as any,
      });

      expect(result).toStrictEqual({
        $created: '1970-01-01T00:00:00.000Z',
        $updated: '1970-01-01T00:00:00.000Z',
        $etag: expect.any(String),
        $ephemeral: true,
        id: 1,
        firstName: 'Spongebob',
        lastName: 'Squarepants',
      });
    });

    it('should create a new resource using the action body', async () => {
      const action: ActionDefinition = {
        type: 'resource.create',
        resource: 'person',
        body: {
          'object.from': {
            firstName: 'Spongebob',
            lastName: 'Squarepants',
          },
        },
      };

      const app = await exampleApp('testorg', action);

      // @ts-expect-error 2345 argument of type is not assignable to parameter of type
      // (strictNullChecks) - Severe
      const result = await handleAction(create, {
        app,
        action,
        mailer,
        data: {},
        options,
        context: {} as any,
      });

      expect(result).toStrictEqual({
        $created: '1970-01-01T00:00:00.000Z',
        $updated: '1970-01-01T00:00:00.000Z',
        $etag: expect.any(String),
        id: 1,
        firstName: 'Spongebob',
        lastName: 'Squarepants',
      });
    });

    it('should validate resources', async () => {
      const action: ActionDefinition = {
        type: 'resource.create',
        resource: 'person',
      };

      const app = await exampleApp('testorg', action);
      await expect(() =>
        // @ts-expect-error 2345 argument of type is not assignable to parameter of type
        // (strictNullChecks) - Severe
        handleAction(create, {
          app,
          action,
          mailer,
          data: {
            firstName: 'Spongebob',
          },
          options,
          context: {} as any,
        }),
      ).rejects.toThrow('Resource validation failed');
    });

    it('should check if app has the specified resource definition', async () => {
      const action: ActionDefinition = {
        type: 'resource.create',
        resource: 'testResourceC',
      };

      const app = await exampleApp('testorg', action);

      await expect(() =>
        // @ts-expect-error 2345 argument of type is not assignable to parameter of type
        // (strictNullChecks) - Severe
        handleAction(create, {
          app,
          action,
          mailer,
          data: {},
          options,
          context: {} as any,
        }),
      ).rejects.toThrow('App does not have resources called testResourceC');

      const { Resource } = await getAppDB(app.id);
      const remainingResources = await Resource.findAll();
      expect(remainingResources).toStrictEqual([]);
    });

    it('should calculate resource expiration', async () => {
      const action: ActionDefinition = {
        type: 'resource.create',
        resource: 'testExpirableResource',
      };

      const app = await exampleApp('testorg', action);

      // @ts-expect-error 2345 argument of type is not assignable to parameter of type
      // (strictNullChecks) - Severe
      const result = await handleAction(create, {
        app,

        action,
        mailer,
        data: {
          foo: 'bar',
        },
        options,
        context: {} as any,
      });

      expect(result).toStrictEqual({
        $created: '1970-01-01T00:00:00.000Z',
        $etag: expect.any(String),
        $expires: '1970-01-01T00:10:00.000Z',
        $updated: '1970-01-01T00:00:00.000Z',
        id: 1,
        foo: 'bar',
      });
    });

    it('should set resource expiration', async () => {
      const action: ActionDefinition = {
        type: 'resource.create',
        resource: 'testExpirableResource',
      };

      const app = await exampleApp('testorg', action);

      // @ts-expect-error 2345 argument of type is not assignable to parameter of type
      // (strictNullChecks) - Severe
      const result = await handleAction(create, {
        app,

        action,
        mailer,
        data: {
          foo: 'bar',
          $expires: '1970-01-01T00:05:00.000Z',
        },
        options,
        context: {} as any,
      });

      expect(result).toStrictEqual({
        $created: '1970-01-01T00:00:00.000Z',
        $etag: expect.any(String),
        $expires: '1970-01-01T00:05:00.000Z',
        $updated: '1970-01-01T00:00:00.000Z',
        id: 1,
        foo: 'bar',
      });
    });

    it('should not set resource expiration if given date has already passed', async () => {
      // 10 minutes
      vi.useRealTimers();
      vi.useFakeTimers();
      vi.advanceTimersByTime(600e3);

      const action: ActionDefinition = {
        type: 'resource.create',
        resource: 'testExpirableResource',
      };

      const app = await exampleApp('testorg', action);

      await expect(() =>
        // @ts-expect-error 2345 argument of type is not assignable to parameter of type
        // (strictNullChecks) - Severe
        handleAction(create, {
          app,

          action,
          mailer,
          data: {
            foo: 'bar',
            $expires: '1970-01-01T00:05:00.000Z',
          },
          options,
          context: {} as any,
        }),
      ).rejects.toThrow('Resource validation failed');
    });

    it('should accept an array of resources', async () => {
      const action: ActionDefinition = {
        type: 'resource.create',
        resource: 'person',
      };

      const app = await exampleApp('testorg', action);

      // @ts-expect-error 2345 argument of type is not assignable to parameter of type
      // (strictNullChecks) - Severe
      const result = await handleAction(create, {
        app,

        action,
        mailer,
        data: [
          {
            firstName: 'Spongebob',
            lastName: 'Squarepants',
          },
          {
            firstName: 'Patrick',
            lastName: 'Star',
          },
        ],
        options,
        context: {} as any,
      });

      expect(result).toStrictEqual([
        {
          $created: '1970-01-01T00:00:00.000Z',
          $updated: '1970-01-01T00:00:00.000Z',
          id: 1,
          firstName: 'Spongebob',
          lastName: 'Squarepants',
        },
        {
          $created: '1970-01-01T00:00:00.000Z',
          $updated: '1970-01-01T00:00:00.000Z',
          id: 2,
          firstName: 'Patrick',
          lastName: 'Star',
        },
      ]);
    });

    it('should keep request context usable when chaining to resource.patch', async () => {
      const action: ActionDefinition = {
        type: 'resource.create',
        resource: 'person',
        body: {
          'object.from': {
            firstName: { prop: 'firstName' },
            lastName: { prop: 'lastName' },
          },
        },
        onSuccess: {
          type: 'resource.patch',
          resource: 'person',
          remapBefore: {
            'object.from': {
              id: { prop: 'id' },
              firstName: [{ history: 0 }, { prop: 'firstNamePatched' }],
            },
          },
        },
      };

      const app = await exampleApp('testorg', action);
      const context = {
        request: {
          is: vi.fn(() => false),
        },
        is(type: string) {
          return this.request.is(type);
        },
      } as any;

      // @ts-expect-error 2345 argument of type is not assignable to parameter of type
      // (strictNullChecks) - Severe
      const result = await handleAction(create, {
        app,
        action,
        mailer,
        data: {
          firstName: 'Spongebob',
          lastName: 'Squarepants',
          firstNamePatched: 'Squidward',
        },
        options,
        context,
      });

      expect(result).toStrictEqual(
        expect.objectContaining({
          id: 1,
          firstName: 'Squidward',
          lastName: 'Squarepants',
        }),
      );
    });
  });

  describe('resource.update', () => {
    it('should be able to update an existing resource', async () => {
      const action: ActionDefinition = {
        type: 'resource.update',
        resource: 'person',
      };

      const app = await exampleApp('testorg', action);

      const { Resource } = await getAppDB(app.id);
      await Resource.create({
        type: 'person',
        data: {
          firstName: 'Spongebob',
          lastName: 'Squarepants',
        },
      });

      // @ts-expect-error 2345 argument of type is not assignable to parameter of type
      // (strictNullChecks) - Severe
      const result = await handleAction(update, {
        app,

        action,
        mailer,
        data: {
          id: 1,
          firstName: 'Patrick',
          lastName: 'Star',
        },
        options,
        context: {} as any,
      });

      expect(result).toStrictEqual({
        $created: '1970-01-01T00:00:00.000Z',
        $updated: '1970-01-01T00:00:00.000Z',
        $etag: expect.any(String),
        id: 1,
        firstName: 'Patrick',
        lastName: 'Star',
      });
    });

    it('should send implicit If-Match from data.$etag for updates', async () => {
      const action: ActionDefinition = { type: 'resource.update', resource: 'person' };

      const app = await exampleApp('testorg', action);

      const { Resource } = await getAppDB(app.id);
      await Resource.create({
        type: 'person',
        data: {
          firstName: 'Spongebob',
          lastName: 'Squarepants',
        },
      });

      const current = (await handleAction(get as any, {
        app,
        action: { type: 'resource.get', resource: 'person' },
        mailer,
        data: { id: 1 },
        options,
        context: {} as any,
      })) as Record<string, unknown>;

      const result = await handleAction(update as any, {
        app,
        action,
        mailer,
        data: {
          $etag: current.$etag,
          id: 1,
          firstName: 'Patrick',
          lastName: 'Star',
        },
        options,
        context: {} as any,
      });

      expect(result).toStrictEqual({
        $created: '1970-01-01T00:00:00.000Z',
        $etag: expect.any(String),
        $updated: '1970-01-01T00:00:00.000Z',
        id: 1,
        firstName: 'Patrick',
        lastName: 'Star',
      });
    });

    it('should reject stale implicit If-Match for updates', async () => {
      const action: ActionDefinition = { type: 'resource.update', resource: 'person' };

      const app = await exampleApp('testorg', action);

      const { Resource } = await getAppDB(app.id);
      await Resource.create({
        type: 'person',
        data: {
          firstName: 'Spongebob',
          lastName: 'Squarepants',
        },
      });

      const current = (await handleAction(get as any, {
        app,
        action: { type: 'resource.get', resource: 'person' },
        mailer,
        data: { id: 1 },
        options,
        context: {} as any,
      })) as Record<string, unknown>;

      await handleAction(update as any, {
        app,
        action,
        mailer,
        data: {
          id: 1,
          firstName: 'Patrick',
          lastName: 'Star',
        },
        options,
        context: {} as any,
      });

      const staleUpdate = handleAction(update as any, {
        app,
        action,
        mailer,
        data: {
          $etag: current.$etag,
          id: 1,
          firstName: 'Squidward',
          lastName: 'Tentacles',
        },
        options,
        context: makeKoaCtxStub(),
      });

      await expect(staleUpdate).rejects.toMatchObject({
        data: {
          code: 'RESOURCE_PRECONDITION_FAILED',
          resourceId: 1,
          resourceType: 'person',
        },
        error: 'Precondition Failed',
        statusCode: 412,
      });
      await expect(staleUpdate).rejects.toHaveProperty(
        'message',
        'This resource has changed since it was loaded. Fetch the latest version and try again.',
      );
    });

    it('should update resource using body', async () => {
      const action: ActionDefinition = {
        type: 'resource.update',
        resource: 'person',
        body: {
          'object.from': {
            id: 1,
            firstName: 'Patrick',
            lastName: 'Star',
          },
        },
      };

      const app = await exampleApp('testorg', action);

      const { Resource } = await getAppDB(app.id);
      await Resource.create({
        type: 'person',
        data: {
          firstName: 'Spongebob',
          lastName: 'Squarepants',
        },
      });

      // @ts-expect-error 2345 argument of type is not assignable to parameter of type
      // (strictNullChecks) - Severe
      const result = await handleAction(update, {
        app,

        action,
        mailer,
        data: {},
        options,
        context: {} as any,
      });

      expect(result).toStrictEqual({
        $created: '1970-01-01T00:00:00.000Z',
        $updated: '1970-01-01T00:00:00.000Z',
        $etag: expect.any(String),
        id: 1,
        firstName: 'Patrick',
        lastName: 'Star',
      });
    });

    it('should not be able to update a resource when missing an id', async () => {
      const action: ActionDefinition = {
        type: 'resource.update',
        resource: 'person',
      };

      const app = await exampleApp('testorg', action);

      const { Resource } = await getAppDB(app.id);
      await Resource.create({
        type: 'person',
        data: {
          firstName: 'Spongebob',
          lastName: 'Squarepants',
        },
      });
      await Resource.create({
        type: 'person',
        data: { firstName: 'Patrick', lastName: 'Star' },
      });

      await expect(() =>
        // @ts-expect-error 2345 argument of type is not assignable to parameter of type
        // (strictNullChecks) - Severe
        handleAction(update, {
          app,

          action,
          mailer,
          data: {},
          options,
          context: {} as any,
        }),
      ).rejects.toThrow('Missing id');

      const remainingResources = await Resource.findAll();
      const mappedResources = remainingResources.map((resource) => resource.toJSON());

      expect(mappedResources).toStrictEqual([
        {
          $created: '1970-01-01T00:00:00.000Z',
          $updated: '1970-01-01T00:00:00.000Z',
          firstName: 'Spongebob',
          id: 1,
          lastName: 'Squarepants',
        },
        {
          $created: '1970-01-01T00:00:00.000Z',
          $updated: '1970-01-01T00:00:00.000Z',
          firstName: 'Patrick',
          id: 2,
          lastName: 'Star',
        },
      ]);
    });

    it('should not be able to update a non-existent resource', async () => {
      const action: ActionDefinition = {
        type: 'resource.update',
        resource: 'person',
      };

      const app = await exampleApp('testorg', action);

      const { Resource } = await getAppDB(app.id);
      await Resource.create({
        type: 'person',
        data: {
          firstName: 'Spongebob',
          lastName: 'Squarepants',
        },
      });
      await Resource.create({
        type: 'person',
        data: { firstName: 'Patrick', lastName: 'Star' },
      });

      await expect(() =>
        // @ts-expect-error 2345 argument of type is not assignable to parameter of type
        // (strictNullChecks) - Severe
        handleAction(update, {
          app,

          action,
          mailer,
          data: {
            id: 8132,
          },
          options,
          context: {} as any,
        }),
      ).rejects.toThrow('Resource not found');

      const remainingResources = await Resource.findAll();
      const mappedResources = remainingResources.map((resource) => resource.toJSON());

      expect(mappedResources).toStrictEqual([
        {
          $created: '1970-01-01T00:00:00.000Z',
          $updated: '1970-01-01T00:00:00.000Z',
          firstName: 'Spongebob',
          id: 1,
          lastName: 'Squarepants',
        },
        {
          $created: '1970-01-01T00:00:00.000Z',
          $updated: '1970-01-01T00:00:00.000Z',
          firstName: 'Patrick',
          id: 2,
          lastName: 'Star',
        },
      ]);
    });

    it('should not be possible to update an existing resource through another resource', async () => {
      const action: ActionDefinition = {
        type: 'resource.update',
        resource: 'testResourceB',
      };

      const app = await exampleApp('testorg', action);

      const { Resource } = await getAppDB(app.id);
      await Resource.create({
        type: 'person',
        data: {
          firstName: 'Spongebob',
          lastName: 'Squarepants',
        },
      });

      await expect(() =>
        // @ts-expect-error 2345 argument of type is not assignable to parameter of type
        // (strictNullChecks) - Severe
        handleAction(update, {
          app,

          action,
          mailer,
          data: {
            id: 1,
          },
          options,
          context: {} as any,
        }),
      ).rejects.toThrow('Resource not found');

      const remainingResources = await Resource.findAll();
      const mappedResources = remainingResources.map((resource) => resource.toJSON());

      expect(mappedResources).toStrictEqual([
        {
          $created: '1970-01-01T00:00:00.000Z',
          $updated: '1970-01-01T00:00:00.000Z',
          firstName: 'Spongebob',
          id: 1,
          lastName: 'Squarepants',
        },
      ]);
    });

    it('should not be possible to update an existing resource through another app', async () => {
      const action: ActionDefinition = {
        type: 'resource.update',
        resource: 'person',
      };

      const app = await exampleApp('testorg', action);

      const { Resource } = await getAppDB(app.id);
      await Resource.create({
        type: 'person',
        data: {
          firstName: 'Spongebob',
          lastName: 'Squarepants',
        },
      });

      const appB = await exampleApp('testorg', action, 'app-b');

      await expect(() =>
        // @ts-expect-error 2345 argument of type is not assignable to parameter of type
        // (strictNullChecks) - Severe
        handleAction(update, {
          app: appB,

          action,
          mailer,
          data: {
            id: 1,
          },
          options,
          context: {} as any,
        }),
      ).rejects.toThrow('Resource not found');

      const remainingResources = await Resource.findAll();
      const mappedResources = remainingResources.map((resource) => resource.toJSON());

      expect(mappedResources).toStrictEqual([
        {
          $created: '1970-01-01T00:00:00.000Z',
          $updated: '1970-01-01T00:00:00.000Z',
          firstName: 'Spongebob',
          id: 1,
          lastName: 'Squarepants',
        },
      ]);
    });

    it('should validate resources', async () => {
      const action: ActionDefinition = {
        type: 'resource.update',
        resource: 'person',
      };

      const app = await exampleApp('testorg', action);

      const { Resource } = await getAppDB(app.id);
      await Resource.create({
        type: 'person',
        data: {
          firstName: 'Spongebob',
          lastName: 'Squarepants',
        },
      });

      await expect(() =>
        // @ts-expect-error 2345 argument of type is not assignable to parameter of type
        // (strictNullChecks) - Severe
        handleAction(update, {
          app,

          action,
          mailer,
          data: {
            id: 1,
            firstName: 'Spongebob',
          },
          options,
          context: {} as any,
        }),
      ).rejects.toThrow('Resource validation failed');
    });

    it('should set clonable if specified in the request', async () => {
      const action: ActionDefinition = {
        type: 'resource.update',
        resource: 'person',
      };

      const app = await exampleApp('testorg', action);

      const { Resource } = await getAppDB(app.id);
      const resource = await Resource.create({
        type: 'person',
        data: {
          firstName: 'Spongebob',
          lastName: 'Squarepants',
        },
      });

      // @ts-expect-error 2345 argument of type is not assignable to parameter of type
      // (strictNullChecks) - Severe
      const result = await handleAction(update, {
        app,

        action,
        mailer,
        data: {
          id: 1,
          firstName: 'Squidward',
          lastName: 'Tentacles',
          $clonable: true,
        },
        options,
        context: {} as any,
      });

      await resource.reload();

      expect(result).toStrictEqual({
        $created: '1970-01-01T00:00:00.000Z',
        $updated: '1970-01-01T00:00:00.000Z',
        $etag: expect.any(String),
        firstName: 'Squidward',
        id: 1,
        lastName: 'Tentacles',
      });
      expect(resource.clonable).toBe(true);
    });

    it('should set expires', async () => {
      const action: ActionDefinition = {
        type: 'resource.update',
        resource: 'testExpirableResource',
      };

      const app = await exampleApp('testorg', action);

      const { Resource } = await getAppDB(app.id);
      await Resource.create({
        type: 'testExpirableResource',
        data: {
          foo: 'test',
          $expires: '1970-01-01T00:05:00.000Z',
        },
      });

      // @ts-expect-error 2345 argument of type is not assignable to parameter of type
      // (strictNullChecks) - Severe
      const result = await handleAction(update, {
        app,

        action,
        mailer,
        data: {
          id: 1,
          foo: 'updated',
          $expires: '1970-01-01T00:07:00.000Z',
        },
        options,
        context: {} as any,
      });

      expect(result).toStrictEqual({
        $created: '1970-01-01T00:00:00.000Z',
        $updated: '1970-01-01T00:00:00.000Z',
        $etag: expect.any(String),
        $expires: '1970-01-01T00:07:00.000Z',
        foo: 'updated',
        id: 1,
      });
    });

    it('should not set $expires if the date has already passed', async () => {
      // 10 minutes
      vi.useRealTimers();
      vi.useFakeTimers();
      vi.advanceTimersByTime(600e3);

      const action: ActionDefinition = {
        type: 'resource.update',
        resource: 'testExpirableResource',
      };

      const app = await exampleApp('testorg', action);

      const { Resource } = await getAppDB(app.id);
      await Resource.create({
        type: 'testExpirableResource',
        data: {
          foo: 'test',
        },
      });

      await expect(() =>
        // @ts-expect-error 2345 argument of type is not assignable to parameter of type
        // (strictNullChecks) - Severe
        handleAction(update, {
          app,

          action,
          mailer,
          data: {
            id: 1,
            foo: 'updated',
            $expires: '1970-01-01T00:07:00.000Z',
          },
          options,
          context: {} as any,
        }),
      ).rejects.toThrow('Resource validation failed');
    });

    it('should clear the updater', async () => {
      const action: ActionDefinition = {
        type: 'resource.update',
        resource: 'person',
      };

      const app = await exampleApp('testorg', action);

      const { AppMember, Resource } = await getAppDB(app.id);
      const member = await AppMember.create({ email: 'editor@example.com', role: 'Reader' });
      const resource = await Resource.create({
        type: 'person',
        data: {
          firstName: 'Spongebob',
          lastName: 'Squarepants',
        },
        EditorId: member.id,
      });

      // @ts-expect-error 2345 argument of type is not assignable to parameter of type
      // (strictNullChecks) - Severe
      const result = await handleAction(update, {
        app,

        action,
        mailer,
        data: {
          id: 1,
          firstName: 'Squidward',
          lastName: 'Tentacles',
          $clonable: true,
        },
        options,
        context: {} as any,
      });

      expect(result).toStrictEqual({
        $created: '1970-01-01T00:00:00.000Z',
        $updated: '1970-01-01T00:00:00.000Z',
        $etag: expect.any(String),
        firstName: 'Squidward',
        id: 1,
        lastName: 'Tentacles',
      });

      await resource.reload({ include: [{ association: 'Editor' }] });

      expect(resource.EditorId).toBeNull();
    });

    it('should name the app member who triggers it as editor', async () => {
      const action: ActionDefinition = {
        type: 'resource.update',
        resource: 'person',
      };

      const app = await exampleApp('testorg', action);

      const { AppMember, Resource } = await getAppDB(app.id);
      const member = await AppMember.create({ email: 'editor@example.com', role: 'Reader' });
      const resource = await Resource.create({
        type: 'person',
        data: {
          firstName: 'Spongebob',
          lastName: 'Squarepants',
        },
      });

      // @ts-expect-error 2345 argument of type is not assignable to parameter of type
      // (strictNullChecks) - Severe
      await handleAction(update, {
        app,
        action,
        mailer,
        data: { id: resource.id, firstName: 'Squidward', lastName: 'Tentacles' },
        options,
        context: { user: { id: member.id } } as any,
      });

      await resource.reload();

      expect(resource.EditorId).toBe(member.id);
    });

    it('should keep an old resource version including data if history is true', async () => {
      const action: ActionDefinition = {
        type: 'resource.update',
        resource: 'testHistoryTrue',
      };

      const app = await exampleApp('testorg', action);

      const { Resource, ResourceVersion } = await getAppDB(app.id);
      const resource = await Resource.create({
        type: 'testHistoryTrue',
        data: {
          string: 'rev1',
        },
      });
      vi.setSystemTime(1000);

      // @ts-expect-error 2345 argument of type is not assignable to parameter of type
      // (strictNullChecks) - Severe
      const result = await handleAction(update, {
        app,

        action,
        mailer,
        data: {
          id: 1,
          string: 'rev2',
        },
        options,
        context: {} as any,
      });

      expect(result).toStrictEqual({
        $created: '1970-01-01T00:00:00.000Z',
        $updated: '1970-01-01T00:00:01.000Z',
        $etag: expect.any(String),
        id: 1,
        string: 'rev2',
      });

      await resource.reload();
      expect(resource.data).toStrictEqual({
        string: 'rev2',
      });
      const [resourceVersion] = await ResourceVersion.findAll({ raw: true });
      expect(resourceVersion).toStrictEqual({
        ResourceId: resource.id,
        ResourceType: resource.type,
        AppMemberId: null,
        created: new Date(0),
        data: { string: 'rev1' },
        id: expect.stringMatching(uuid4Pattern),
      });
    });

    it('should keep an old resource version including data if history.data is true', async () => {
      const action: ActionDefinition = {
        type: 'resource.update',
        resource: 'testHistoryDataTrue',
      };

      const app = await exampleApp('testorg', action);

      const { Resource, ResourceVersion } = await getAppDB(app.id);
      const resource = await Resource.create({
        type: 'testHistoryDataTrue',
        data: {
          string: 'rev1',
        },
      });

      // @ts-expect-error 2345 argument of type is not assignable to parameter of type
      // (strictNullChecks) - Severe
      const result = await handleAction(update, {
        app,

        action,
        mailer,
        data: {
          id: 1,
          string: 'rev2',
        },
        options,
        context: {} as any,
      });

      expect(result).toStrictEqual({
        $created: '1970-01-01T00:00:00.000Z',
        $updated: '1970-01-01T00:00:00.000Z',
        $etag: expect.any(String),
        id: 1,
        string: 'rev2',
      });

      await resource.reload();
      expect(resource.data).toStrictEqual({
        string: 'rev2',
      });
      const [resourceVersion] = await ResourceVersion.findAll({ raw: true });
      expect(resourceVersion).toStrictEqual({
        ResourceId: resource.id,
        ResourceType: resource.type,
        AppMemberId: null,
        created: new Date(),
        data: { string: 'rev1' },
        id: expect.stringMatching(uuid4Pattern),
      });
    });

    it('should keep an old resource version including data if history is false', async () => {
      const action: ActionDefinition = {
        type: 'resource.update',
        resource: 'testHistoryDataFalse',
      };

      const app = await exampleApp('testorg', action);

      const { Resource, ResourceVersion } = await getAppDB(app.id);
      const resource = await Resource.create({
        type: 'testHistoryDataFalse',
        data: {
          string: 'rev1',
        },
      });

      // @ts-expect-error 2345 argument of type is not assignable to parameter of type
      // (strictNullChecks) - Severe
      const result = await handleAction(update, {
        app,

        action,
        mailer,
        data: {
          id: 1,
          string: 'rev2',
        },
        options,
        context: {} as any,
      });

      expect(result).toStrictEqual({
        $created: '1970-01-01T00:00:00.000Z',
        $updated: '1970-01-01T00:00:00.000Z',
        $etag: expect.any(String),
        id: 1,
        string: 'rev2',
      });

      await resource.reload();
      expect(resource.data).toStrictEqual({
        string: 'rev2',
      });
      const [resourceVersion] = await ResourceVersion.findAll({ raw: true });
      expect(resourceVersion).toStrictEqual({
        ResourceId: resource.id,
        ResourceType: resource.type,
        AppMemberId: null,
        created: new Date(),
        data: null,
        id: expect.stringMatching(uuid4Pattern),
      });
    });
  });

  describe('resource.patch', () => {
    it('should be able to patch an existing resource', async () => {
      const action: ActionDefinition = {
        type: 'resource.patch',
        resource: 'person',
      };

      const app = await exampleApp('testorg', action);

      const { Resource } = await getAppDB(app.id);
      await Resource.create({
        type: 'person',
        data: {
          firstName: 'Spongebob',
          lastName: 'Squarepants',
        },
      });

      // @ts-expect-error 2345 argument of type is not assignable to parameter of type
      // (strictNullChecks) - Severe
      const result = await handleAction(patch, {
        app,

        action,
        mailer,
        data: {
          id: 1,
          firstName: 'Squidward',
        },
        options,
        context: {} as any,
      });

      expect(result).toStrictEqual({
        $created: '1970-01-01T00:00:00.000Z',
        $updated: '1970-01-01T00:00:00.000Z',
        $etag: expect.any(String),
        id: 1,
        firstName: 'Squidward',
        lastName: 'Squarepants',
      });
    });

    it('should send implicit If-Match from data.$etag for patches', async () => {
      const action: ActionDefinition = { type: 'resource.patch', resource: 'person' };

      const app = await exampleApp('testorg', action);

      const { Resource } = await getAppDB(app.id);
      await Resource.create({
        type: 'person',
        data: {
          firstName: 'Spongebob',
          lastName: 'Squarepants',
        },
      });

      const current = (await handleAction(get as any, {
        app,
        action: { type: 'resource.get', resource: 'person' },
        mailer,
        data: { id: 1 },
        options,
        context: {} as any,
      })) as Record<string, unknown>;

      const result = await handleAction(patch as any, {
        app,
        action,
        mailer,
        data: {
          $etag: current.$etag,
          id: 1,
          firstName: 'Squidward',
        },
        options,
        context: {} as any,
      });

      expect(result).toStrictEqual({
        $created: '1970-01-01T00:00:00.000Z',
        $etag: expect.any(String),
        $updated: '1970-01-01T00:00:00.000Z',
        id: 1,
        firstName: 'Squidward',
        lastName: 'Squarepants',
      });
    });

    it('should reject stale implicit If-Match for patches', async () => {
      const action: ActionDefinition = { type: 'resource.patch', resource: 'person' };

      const app = await exampleApp('testorg', action);

      const { Resource } = await getAppDB(app.id);
      await Resource.create({
        type: 'person',
        data: {
          firstName: 'Spongebob',
          lastName: 'Squarepants',
        },
      });

      const current = (await handleAction(get as any, {
        app,
        action: { type: 'resource.get', resource: 'person' },
        mailer,
        data: { id: 1 },
        options,
        context: {} as any,
      })) as Record<string, unknown>;

      await handleAction(patch as any, {
        app,
        action,
        mailer,
        data: {
          id: 1,
          firstName: 'Patrick',
        },
        options,
        context: {} as any,
      });

      const stalePatch = handleAction(patch as any, {
        app,
        action,
        mailer,
        data: {
          $etag: current.$etag,
          id: 1,
          firstName: 'Squidward',
        },
        options,
        context: makeKoaCtxStub(),
      });

      await expect(stalePatch).rejects.toMatchObject({
        data: {
          code: 'RESOURCE_PRECONDITION_FAILED',
          resourceId: 1,
          resourceType: 'person',
        },
        error: 'Precondition Failed',
        statusCode: 412,
      });
      await expect(stalePatch).rejects.toHaveProperty(
        'message',
        'This resource has changed since it was loaded. Fetch the latest version and try again.',
      );
    });

    it('should patch resource using body', async () => {
      const action: ActionDefinition = {
        type: 'resource.patch',
        resource: 'person',
        body: {
          'object.from': {
            id: 1,
            firstName: 'Squidward',
          },
        },
      };

      const app = await exampleApp('testorg', action);

      const { Resource } = await getAppDB(app.id);
      await Resource.create({
        type: 'person',
        data: {
          firstName: 'Spongebob',
          lastName: 'Squarepants',
        },
      });

      // @ts-expect-error 2345 argument of type is not assignable to parameter of type
      // (strictNullChecks) - Severe
      const result = await handleAction(patch, {
        app,

        action,
        mailer,
        data: {},
        options,
        context: {} as any,
      });

      expect(result).toStrictEqual({
        $created: '1970-01-01T00:00:00.000Z',
        $updated: '1970-01-01T00:00:00.000Z',
        $etag: expect.any(String),
        id: 1,
        firstName: 'Squidward',
        lastName: 'Squarepants',
      });
    });

    it('should patch resource using a nested resource body', async () => {
      const action: ActionDefinition = {
        type: 'resource.patch',
        resource: 'person',
      };

      const app = await exampleApp('testorg', action);

      const { Resource } = await getAppDB(app.id);
      await Resource.create({
        type: 'person',
        data: {
          firstName: 'Spongebob',
          lastName: 'Squarepants',
        },
      });

      // @ts-expect-error 2345 argument of type is not assignable to parameter of type
      // (strictNullChecks) - Severe
      const result = await handleAction(patch, {
        app,

        action,
        mailer,
        data: {
          id: 1,
          resource: {
            firstName: 'Squidward',
          },
        },
        options,
        context: {} as any,
      });

      expect(result).toStrictEqual({
        $created: '1970-01-01T00:00:00.000Z',
        $updated: '1970-01-01T00:00:00.000Z',
        $etag: expect.any(String),
        id: 1,
        firstName: 'Squidward',
        lastName: 'Squarepants',
      });
    });

    it('should not be able to patch a resource when missing an id', async () => {
      const action: ActionDefinition = {
        type: 'resource.patch',
        resource: 'person',
      };

      const app = await exampleApp('testorg', action);

      const { Resource } = await getAppDB(app.id);
      await Resource.create({
        type: 'person',
        data: {
          firstName: 'Spongebob',
          lastName: 'Squarepants',
        },
      });
      await Resource.create({
        type: 'person',
        data: { firstName: 'Patrick', lastName: 'Star' },
      });

      await expect(() =>
        // @ts-expect-error 2345 argument of type is not assignable to parameter of type
        // (strictNullChecks) - Severe
        handleAction(patch, {
          app,

          action,
          mailer,
          data: {},
          options,
          context: {} as any,
        }),
      ).rejects.toThrow('Missing id');

      const remainingResources = await Resource.findAll();
      const mappedResources = remainingResources.map((resource) => resource.toJSON());

      expect(mappedResources).toStrictEqual([
        {
          $created: '1970-01-01T00:00:00.000Z',
          $updated: '1970-01-01T00:00:00.000Z',
          firstName: 'Spongebob',
          id: 1,
          lastName: 'Squarepants',
        },
        {
          $created: '1970-01-01T00:00:00.000Z',
          $updated: '1970-01-01T00:00:00.000Z',
          firstName: 'Patrick',
          id: 2,
          lastName: 'Star',
        },
      ]);
    });

    it('should not be able to patch a non-existent resource', async () => {
      const action: ActionDefinition = {
        type: 'resource.patch',
        resource: 'person',
      };

      const app = await exampleApp('testorg', action);

      const { Resource } = await getAppDB(app.id);
      await Resource.create({
        type: 'person',
        data: {
          firstName: 'Spongebob',
          lastName: 'Squarepants',
        },
      });
      await Resource.create({
        type: 'person',
        data: { firstName: 'Patrick', lastName: 'Star' },
      });

      await expect(() =>
        // @ts-expect-error 2345 argument of type is not assignable to parameter of type
        // (strictNullChecks) - Severe
        handleAction(patch, {
          app,

          action,
          mailer,
          data: {
            id: 8132,
          },
          options,
          context: {} as any,
        }),
      ).rejects.toThrow('Resource not found');

      const remainingResources = await Resource.findAll();
      const mappedResources = remainingResources.map((resource) => resource.toJSON());

      expect(mappedResources).toStrictEqual([
        {
          $created: '1970-01-01T00:00:00.000Z',
          $updated: '1970-01-01T00:00:00.000Z',
          firstName: 'Spongebob',
          id: 1,
          lastName: 'Squarepants',
        },
        {
          $created: '1970-01-01T00:00:00.000Z',
          $updated: '1970-01-01T00:00:00.000Z',
          firstName: 'Patrick',
          id: 2,
          lastName: 'Star',
        },
      ]);
    });

    it('should not be possible to patch an existing resource through another resource', async () => {
      const action: ActionDefinition = {
        type: 'resource.patch',
        resource: 'testResourceB',
      };

      const app = await exampleApp('testorg', action);

      const { Resource } = await getAppDB(app.id);
      await Resource.create({
        type: 'person',
        data: {
          firstName: 'Spongebob',
          lastName: 'Squarepants',
        },
      });

      await expect(() =>
        // @ts-expect-error 2345 argument of type is not assignable to parameter of type
        // (strictNullChecks) - Severe
        handleAction(patch, {
          app,

          action,
          mailer,
          data: {
            id: 1,
          },
          options,
          context: {} as any,
        }),
      ).rejects.toThrow('Resource not found');

      const remainingResources = await Resource.findAll();
      const mappedResources = remainingResources.map((resource) => resource.toJSON());

      expect(mappedResources).toStrictEqual([
        {
          $created: '1970-01-01T00:00:00.000Z',
          $updated: '1970-01-01T00:00:00.000Z',
          firstName: 'Spongebob',
          id: 1,
          lastName: 'Squarepants',
        },
      ]);
    });

    it('should not be possible to patch an existing resource through another app', async () => {
      const action: ActionDefinition = {
        type: 'resource.patch',
        resource: 'person',
      };

      const app = await exampleApp('testorg', action);

      const { Resource } = await getAppDB(app.id);
      await Resource.create({
        type: 'person',
        data: {
          firstName: 'Spongebob',
          lastName: 'Squarepants',
        },
      });

      const appB = await exampleApp('testorg', action, 'app-b');

      await expect(() =>
        // @ts-expect-error 2345 argument of type is not assignable to parameter of type
        // (strictNullChecks) - Severe
        handleAction(patch, {
          app: appB,

          action,
          mailer,
          data: {
            id: 1,
          },
          options,
          context: {} as any,
        }),
      ).rejects.toThrow('Resource not found');

      const remainingResources = await Resource.findAll();
      const mappedResources = remainingResources.map((resource) => resource.toJSON());

      expect(mappedResources).toStrictEqual([
        {
          $created: '1970-01-01T00:00:00.000Z',
          $updated: '1970-01-01T00:00:00.000Z',
          firstName: 'Spongebob',
          id: 1,
          lastName: 'Squarepants',
        },
      ]);
    });

    it('should validate resource', async () => {
      const action: ActionDefinition = {
        type: 'resource.patch',
        resource: 'testResourceC',
      };

      const app = await exampleApp('testorg', action);

      const { Resource } = await getAppDB(app.id);
      await Resource.create({
        type: 'person',
        data: {
          firstName: 'Spongebob',
          lastName: 'Squarepants',
        },
      });

      await expect(() =>
        // @ts-expect-error 2345 argument of type is not assignable to parameter of type
        // (strictNullChecks) - Severe
        handleAction(patch, {
          app,

          action,
          mailer,
          data: {
            id: 1,
            firstName: 'Spongebob',
          },
          options,
          context: {} as any,
        }),
      ).rejects.toThrow('App does not have resources called testResourceC');
    });

    it('should not validate required properties', async () => {
      const action: ActionDefinition = {
        type: 'resource.patch',
        resource: 'person',
      };

      const app = await exampleApp('testorg', action);

      const { Resource } = await getAppDB(app.id);
      await Resource.create({
        type: 'person',
        data: {
          firstName: 'Spongebob',
          lastName: 'Squarepants',
        },
      });

      // @ts-expect-error 2345 argument of type is not assignable to parameter of type
      // (strictNullChecks) - Severe
      const result = await handleAction(patch, {
        app,

        action,
        mailer,
        data: {
          id: 1,
          firstName: 'Squidward',
        },
        options,
        context: {} as any,
      });

      expect(result).toStrictEqual({
        $created: '1970-01-01T00:00:00.000Z',
        $updated: '1970-01-01T00:00:00.000Z',
        $etag: expect.any(String),
        firstName: 'Squidward',
        id: 1,
        lastName: 'Squarepants',
      });
    });

    it('should set clonable if specified in the request', async () => {
      const action: ActionDefinition = {
        type: 'resource.patch',
        resource: 'person',
      };

      const app = await exampleApp('testorg', action);

      const { Resource } = await getAppDB(app.id);
      const resource = await Resource.create({
        type: 'person',
        data: {
          firstName: 'Spongebob',
          lastName: 'Squarepants',
        },
      });

      // @ts-expect-error 2345 argument of type is not assignable to parameter of type
      // (strictNullChecks) - Severe
      const result = await handleAction(patch, {
        app,

        action,
        mailer,
        data: {
          id: 1,
          firstName: 'Squidward',
          $clonable: true,
        },
        options,
        context: {} as any,
      });

      await resource.reload();

      expect(result).toStrictEqual({
        $created: '1970-01-01T00:00:00.000Z',
        $updated: '1970-01-01T00:00:00.000Z',
        $etag: expect.any(String),
        firstName: 'Squidward',
        id: 1,
        lastName: 'Squarepants',
      });
      expect(resource.clonable).toBe(true);
    });

    it('should set expires', async () => {
      const action: ActionDefinition = {
        type: 'resource.patch',
        resource: 'testExpirableResource',
      };

      const app = await exampleApp('testorg', action);

      const { Resource } = await getAppDB(app.id);
      await Resource.create({
        type: 'testExpirableResource',
        data: {
          foo: 'test',
          $expires: '1970-01-01T00:05:00.000Z',
        },
      });

      // @ts-expect-error 2345 argument of type is not assignable to parameter of type
      // (strictNullChecks) - Severe
      const result = await handleAction(patch, {
        app,

        action,
        mailer,
        data: {
          id: 1,
          foo: 'updated',
          $expires: '1970-01-01T00:07:00.000Z',
        },
        options,
        context: {} as any,
      });

      expect(result).toStrictEqual({
        $created: '1970-01-01T00:00:00.000Z',
        $updated: '1970-01-01T00:00:00.000Z',
        $etag: expect.any(String),
        $expires: '1970-01-01T00:07:00.000Z',
        foo: 'updated',
        id: 1,
      });
    });

    it('should not set $expires if the date has already passed', async () => {
      // 10 minutes
      vi.useRealTimers();
      vi.useFakeTimers();
      vi.advanceTimersByTime(600e3);

      const action: ActionDefinition = {
        type: 'resource.patch',
        resource: 'testExpirableResource',
      };

      const app = await exampleApp('testorg', action);

      const { Resource } = await getAppDB(app.id);
      await Resource.create({
        type: 'testExpirableResource',
        data: {
          foo: 'test',
        },
      });

      await expect(() =>
        // @ts-expect-error 2345 argument of type is not assignable to parameter of type
        // (strictNullChecks) - Severe
        handleAction(patch, {
          app,

          action,
          mailer,
          data: {
            id: 1,
            foo: 'updated',
            $expires: '1970-01-01T00:07:00.000Z',
          },
          options,
          context: {} as any,
        }),
      ).rejects.toThrow('Resource validation failed');
    });

    it('should clear the updater', async () => {
      const action: ActionDefinition = {
        type: 'resource.patch',
        resource: 'person',
      };

      const app = await exampleApp('testorg', action);

      const { AppMember, Resource } = await getAppDB(app.id);
      const member = await AppMember.create({ email: 'editor@example.com', role: 'Reader' });
      const resource = await Resource.create({
        type: 'person',
        data: {
          firstName: 'Spongebob',
          lastName: 'Squarepants',
        },
        EditorId: member.id,
      });

      // @ts-expect-error 2345 argument of type is not assignable to parameter of type
      // (strictNullChecks) - Severe
      const result = await handleAction(patch, {
        app,

        action,
        mailer,
        data: {
          id: 1,
          firstName: 'Squidward',
          $clonable: true,
        },
        options,
        context: {} as any,
      });

      expect(result).toStrictEqual({
        $created: '1970-01-01T00:00:00.000Z',
        $updated: '1970-01-01T00:00:00.000Z',
        $etag: expect.any(String),
        firstName: 'Squidward',
        id: 1,
        lastName: 'Squarepants',
      });

      await resource.reload({ include: [{ association: 'Editor' }] });

      expect(resource.EditorId).toBeNull();
    });

    it('should name the app member who triggers it as editor', async () => {
      const action: ActionDefinition = {
        type: 'resource.patch',
        resource: 'person',
      };

      const app = await exampleApp('testorg', action);

      const { AppMember, Resource } = await getAppDB(app.id);
      const member = await AppMember.create({ email: 'editor@example.com', role: 'Reader' });
      const resource = await Resource.create({
        type: 'person',
        data: {
          firstName: 'Spongebob',
          lastName: 'Squarepants',
        },
      });

      // @ts-expect-error 2345 argument of type is not assignable to parameter of type
      // (strictNullChecks) - Severe
      await handleAction(patch, {
        app,
        action,
        mailer,
        data: { id: resource.id, firstName: 'Squidward', lastName: 'Tentacles' },
        options,
        context: { user: { id: member.id } } as any,
      });

      await resource.reload();

      expect(resource.EditorId).toBe(member.id);
    });

    it('should keep an old resource version including data if history is true', async () => {
      const action: ActionDefinition = {
        type: 'resource.patch',
        resource: 'testHistoryTrue',
      };

      const app = await exampleApp('testorg', action);

      const { Resource, ResourceVersion } = await getAppDB(app.id);
      const resource = await Resource.create({
        type: 'testHistoryTrue',
        data: {
          string: 'rev1',
        },
      });
      vi.setSystemTime(1000);

      // @ts-expect-error 2345 argument of type is not assignable to parameter of type
      // (strictNullChecks) - Severe
      const result = await handleAction(patch, {
        app,

        action,
        mailer,
        data: {
          id: 1,
          string: 'rev2',
        },
        options,
        context: {} as any,
      });

      expect(result).toStrictEqual({
        $created: '1970-01-01T00:00:00.000Z',
        $updated: '1970-01-01T00:00:01.000Z',
        $etag: expect.any(String),
        id: 1,
        string: 'rev2',
      });

      await resource.reload();
      expect(resource.data).toStrictEqual({
        string: 'rev2',
      });
      const [resourceVersion] = await ResourceVersion.findAll({ raw: true });
      expect(resourceVersion).toStrictEqual({
        ResourceId: resource.id,
        ResourceType: resource.type,
        AppMemberId: null,
        created: new Date(0),
        data: { string: 'rev1' },
        id: expect.stringMatching(uuid4Pattern),
      });
    });

    it('should keep an old resource version including data if history.data is true', async () => {
      const action: ActionDefinition = {
        type: 'resource.patch',
        resource: 'testHistoryDataTrue',
      };

      const app = await exampleApp('testorg', action);

      const { Resource, ResourceVersion } = await getAppDB(app.id);
      const resource = await Resource.create({
        type: 'testHistoryDataTrue',
        data: {
          string: 'rev1',
        },
      });

      // @ts-expect-error 2345 argument of type is not assignable to parameter of type
      // (strictNullChecks) - Severe
      const result = await handleAction(patch, {
        app,

        action,
        mailer,
        data: {
          id: 1,
          string: 'rev2',
        },
        options,
        context: {} as any,
      });

      expect(result).toStrictEqual({
        $created: '1970-01-01T00:00:00.000Z',
        $updated: '1970-01-01T00:00:00.000Z',
        $etag: expect.any(String),
        id: 1,
        string: 'rev2',
      });

      await resource.reload();
      expect(resource.data).toStrictEqual({
        string: 'rev2',
      });
      const [resourceVersion] = await ResourceVersion.findAll({ raw: true });
      expect(resourceVersion).toStrictEqual({
        ResourceId: resource.id,
        ResourceType: resource.type,
        AppMemberId: null,
        created: new Date(),
        data: { string: 'rev1' },
        id: expect.stringMatching(uuid4Pattern),
      });
    });

    it('should keep an old resource version including data if history is false', async () => {
      const action: ActionDefinition = {
        type: 'resource.patch',
        resource: 'testHistoryDataFalse',
      };

      const app = await exampleApp('testorg', action);

      const { Resource, ResourceVersion } = await getAppDB(app.id);
      const resource = await Resource.create({
        type: 'testHistoryDataFalse',
        data: {
          string: 'rev1',
        },
      });

      // @ts-expect-error 2345 argument of type is not assignable to parameter of type
      // (strictNullChecks) - Severe
      const result = await handleAction(patch, {
        app,

        action,
        mailer,
        data: {
          id: 1,
          string: 'rev2',
        },
        options,
        context: {} as any,
      });

      expect(result).toStrictEqual({
        $created: '1970-01-01T00:00:00.000Z',
        $updated: '1970-01-01T00:00:00.000Z',
        $etag: expect.any(String),
        id: 1,
        string: 'rev2',
      });

      await resource.reload();
      expect(resource.data).toStrictEqual({
        string: 'rev2',
      });
      const [resourceVersion] = await ResourceVersion.findAll({ raw: true });
      expect(resourceVersion).toStrictEqual({
        ResourceId: resource.id,
        ResourceType: resource.type,
        AppMemberId: null,
        created: new Date(),
        data: null,
        id: expect.stringMatching(uuid4Pattern),
      });
    });
  });

  describe('resource.delete', () => {
    it('should reject stale implicit If-Match for deletes', async () => {
      const action: ActionDefinition = { type: 'resource.delete', resource: 'person' };

      const app = await exampleApp('testorg', action);

      const { Resource } = await getAppDB(app.id);
      await Resource.create({
        type: 'person',
        data: { firstName: 'Spongebob', lastName: 'Squarepants' },
      });

      const current = (await handleAction(get as any, {
        app,
        action: { type: 'resource.get', resource: 'person' },
        mailer,
        data: { id: 1 },
        options,
        context: {} as any,
      })) as Record<string, unknown>;

      await handleAction(update as any, {
        app,
        action: { type: 'resource.update', resource: 'person' },
        mailer,
        data: { id: 1, firstName: 'Patrick', lastName: 'Star' },
        options,
        context: {} as any,
      });

      const staleDelete = handleAction(remove as any, {
        app,
        action,
        mailer,
        data: { id: 1, $etag: current.$etag },
        options,
        context: makeKoaCtxStub(),
      });

      await expect(staleDelete).rejects.toMatchObject({
        data: {
          code: 'RESOURCE_PRECONDITION_FAILED',
          resourceId: 1,
          resourceType: 'person',
        },
        error: 'Precondition Failed',
        statusCode: 412,
      });

      const remaining = await Resource.findAll();
      expect(remaining).toHaveLength(1);
    });

    it('should accept matching implicit If-Match for deletes', async () => {
      const action: ActionDefinition = { type: 'resource.delete', resource: 'person' };

      const app = await exampleApp('testorg', action);

      const { Resource } = await getAppDB(app.id);
      await Resource.create({
        type: 'person',
        data: { firstName: 'Spongebob', lastName: 'Squarepants' },
      });

      const current = (await handleAction(get as any, {
        app,
        action: { type: 'resource.get', resource: 'person' },
        mailer,
        data: { id: 1 },
        options,
        context: {} as any,
      })) as Record<string, unknown>;

      const result = await handleAction(remove as any, {
        app,
        action,
        mailer,
        data: { id: 1, $etag: current.$etag },
        options,
        context: makeKoaCtxStub(),
      });

      expect(result).toBe('');
      const remaining = await Resource.findAll();
      expect(remaining).toHaveLength(0);
    });

    it('should delete a resource', async () => {
      const action: ActionDefinition = {
        type: 'resource.delete',
        resource: 'person',
      };

      const app = await exampleApp('testorg', action);

      const { Resource } = await getAppDB(app.id);
      await Resource.create({
        type: 'person',
        data: {
          firstName: 'Spongebob',
          lastName: 'Squarepants',
        },
      });
      await Resource.create({
        type: 'person',
        data: { firstName: 'Patrick', lastName: 'Star' },
      });

      // @ts-expect-error 2345 argument of type is not assignable to parameter of type
      // (strictNullChecks) - Severe
      const deletedResource = await handleAction(remove, {
        app,

        action,
        mailer,
        data: {
          id: 1,
        },
        options,
        context: {} as any,
      });

      const remainingResources = await Resource.findAll();
      const mappedResources = remainingResources.map((resource) => resource.toJSON());

      expect(deletedResource).toBe('');

      expect(mappedResources).toStrictEqual([
        {
          $created: '1970-01-01T00:00:00.000Z',
          $updated: '1970-01-01T00:00:00.000Z',
          id: 2,
          firstName: 'Patrick',
          lastName: 'Star',
        },
      ]);
    });

    it('should use the passed data to delete resource', async () => {
      const action: ActionDefinition = {
        type: 'resource.delete',
        resource: 'person',
      };

      const app = await exampleApp('testorg', action);

      const { Resource } = await getAppDB(app.id);
      await Resource.create({
        type: 'person',
        data: {
          firstName: 'Spongebob',
          lastName: 'Squarepants',
        },
      });
      await Resource.create({
        type: 'person',
        data: { firstName: 'Patrick', lastName: 'Star' },
      });

      // @ts-expect-error 2345 argument of type is not assignable to parameter of type
      // (strictNullChecks) - Severe
      const deletedResource = await handleAction(remove, {
        app,

        action,
        mailer,
        data: {
          id: 1,
        },
        options,
        context: {} as any,
      });

      const remainingResources = await Resource.findAll();
      const mappedResources = remainingResources.map((resource) => resource.toJSON());

      expect(deletedResource).toBe('');

      expect(mappedResources).toStrictEqual([
        {
          $created: '1970-01-01T00:00:00.000Z',
          $updated: '1970-01-01T00:00:00.000Z',
          id: 2,
          firstName: 'Patrick',
          lastName: 'Star',
        },
      ]);
    });

    it('should not be able to delete a resource when missing an id', async () => {
      const action: ActionDefinition = {
        type: 'resource.delete',
        resource: 'person',
      };

      const app = await exampleApp('testorg', action);

      const { Resource } = await getAppDB(app.id);
      await Resource.create({
        type: 'person',
        data: {
          firstName: 'Spongebob',
          lastName: 'Squarepants',
        },
      });
      await Resource.create({
        type: 'person',
        data: { firstName: 'Patrick', lastName: 'Star' },
      });

      await expect(() =>
        // @ts-expect-error 2345 argument of type is not assignable to parameter of type
        // (strictNullChecks) - Severe
        handleAction(remove, {
          app,

          action,
          mailer,
          data: {},
          options,
          context: {} as any,
        }),
      ).rejects.toThrow('Missing id');

      const remainingResources = await Resource.findAll();
      const mappedResources = remainingResources.map((resource) => resource.toJSON());

      expect(mappedResources).toStrictEqual([
        {
          $created: '1970-01-01T00:00:00.000Z',
          $updated: '1970-01-01T00:00:00.000Z',
          firstName: 'Spongebob',
          id: 1,
          lastName: 'Squarepants',
        },
        {
          $created: '1970-01-01T00:00:00.000Z',
          $updated: '1970-01-01T00:00:00.000Z',
          firstName: 'Patrick',
          id: 2,
          lastName: 'Star',
        },
      ]);
    });

    it('should not be able to delete a non-existent resource', async () => {
      const action: ActionDefinition = {
        type: 'resource.delete',
        resource: 'person',
      };

      const app = await exampleApp('testorg', action);

      const { Resource } = await getAppDB(app.id);
      await Resource.create({
        type: 'person',
        data: {
          firstName: 'Spongebob',
          lastName: 'Squarepants',
        },
      });
      await Resource.create({
        type: 'person',
        data: { firstName: 'Patrick', lastName: 'Star' },
      });

      await expect(() =>
        // @ts-expect-error 2345 argument of type is not assignable to parameter of type
        // (strictNullChecks) - Severe
        handleAction(remove, {
          app,

          action,
          mailer,
          data: {
            id: 8132,
          },
          options,
          context: {} as any,
        }),
      ).rejects.toThrow('Resource not found');

      const remainingResources = await Resource.findAll();
      const mappedResources = remainingResources.map((resource) => resource.toJSON());

      expect(mappedResources).toStrictEqual([
        {
          $created: '1970-01-01T00:00:00.000Z',
          $updated: '1970-01-01T00:00:00.000Z',
          firstName: 'Spongebob',
          id: 1,
          lastName: 'Squarepants',
        },
        {
          $created: '1970-01-01T00:00:00.000Z',
          $updated: '1970-01-01T00:00:00.000Z',
          firstName: 'Patrick',
          id: 2,
          lastName: 'Star',
        },
      ]);
    });

    it('should not be possible to delete an existing resource through another resource', async () => {
      const action: ActionDefinition = {
        type: 'resource.delete',
        resource: 'testResourceB',
      };

      const app = await exampleApp('testorg', action);

      const { Resource } = await getAppDB(app.id);
      await Resource.create({
        type: 'person',
        data: {
          firstName: 'Spongebob',
          lastName: 'Squarepants',
        },
      });

      await expect(() =>
        // @ts-expect-error 2345 argument of type is not assignable to parameter of type
        // (strictNullChecks) - Severe
        handleAction(remove, {
          app,

          action,
          mailer,
          data: {
            id: 1,
          },
          options,
          context: {} as any,
        }),
      ).rejects.toThrow('Resource not found');

      const remainingResources = await Resource.findAll();
      const mappedResources = remainingResources.map((resource) => resource.toJSON());

      expect(mappedResources).toStrictEqual([
        {
          $created: '1970-01-01T00:00:00.000Z',
          $updated: '1970-01-01T00:00:00.000Z',
          firstName: 'Spongebob',
          id: 1,
          lastName: 'Squarepants',
        },
      ]);
    });

    it('should not be possible to delete an existing resource through another app', async () => {
      const action: ActionDefinition = {
        type: 'resource.delete',
        resource: 'person',
      };

      const app = await exampleApp('testorg', action);

      const { Resource } = await getAppDB(app.id);
      await Resource.create({
        type: 'person',
        data: {
          firstName: 'Spongebob',
          lastName: 'Squarepants',
        },
      });

      const appB = await exampleApp('testorg', action, 'app-b');

      await expect(() =>
        // @ts-expect-error 2345 argument of type is not assignable to parameter of type
        // (strictNullChecks) - Severe
        handleAction(remove, {
          app: appB,

          action,
          mailer,
          data: {
            id: 1,
          },
          options,
          context: {} as any,
        }),
      ).rejects.toThrow('Resource not found');

      const remainingResources = await Resource.findAll();
      const mappedResources = remainingResources.map((resource) => resource.toJSON());

      expect(mappedResources).toStrictEqual([
        {
          $created: '1970-01-01T00:00:00.000Z',
          $updated: '1970-01-01T00:00:00.000Z',
          firstName: 'Spongebob',
          id: 1,
          lastName: 'Squarepants',
        },
      ]);
    });
  });

  describe.each([
    {
      name: 'an expired resource',
      demoMode: false,
      unreachable: { expires: new Date(-1000) },
      reachable: {},
    },
    {
      name: 'a seed resource of a demo app',
      demoMode: true,
      unreachable: { seed: true },
      reachable: { ephemeral: true },
    },
  ])('$name', ({ demoMode, reachable, unreachable }) => {
    const data = { firstName: 'Spongebob', lastName: 'Squarepants' };
    let app: App;
    let unreachableId: number;
    let reachableId: number;

    beforeEach(async () => {
      app = await exampleApp('testorg', { type: 'noop' });
      await app.update({ demoMode });
      const { Resource } = await getAppDB(app.id);
      ({ id: unreachableId } = await Resource.create({ type: 'person', data, ...unreachable }));
      ({ id: reachableId } = await Resource.create({ type: 'person', data, ...reachable }));
    });

    function run(
      implementation: (params: ServerActionParameters<any>) => Promise<unknown>,
      type: ActionDefinition['type'],
      actionData: unknown,
    ): Promise<unknown> {
      return handleAction(implementation, {
        app,
        action: { type, resource: 'person' } as ActionDefinition,
        mailer,
        data: actionData,
        options,
        context: {} as any,
      });
    }

    async function getRemainingResources(): Promise<unknown[]> {
      const { Resource } = await getAppDB(app.id);
      return Resource.findAll({ attributes: ['id', 'data'], order: [['id', 'ASC']], raw: true });
    }

    it('should not get it', async () => {
      await expect(run(get, 'resource.get', { id: unreachableId })).rejects.toThrow(
        'Resource not found',
      );
    });

    it('should leave it out of a query', async () => {
      const result = await run(query, 'resource.query', {});

      expect(result).toStrictEqual([expect.objectContaining({ id: reachableId })]);
    });

    it('should not update it', async () => {
      await expect(
        run(update, 'resource.update', {
          id: unreachableId,
          firstName: 'Patrick',
          lastName: 'Star',
        }),
      ).rejects.toThrow('Resource not found');
      expect(await getRemainingResources()).toStrictEqual([
        { id: unreachableId, data },
        { id: reachableId, data },
      ]);
    });

    it('should not patch it', async () => {
      await expect(
        run(patch, 'resource.patch', { id: unreachableId, firstName: 'Patrick' }),
      ).rejects.toThrow('Resource not found');
      expect(await getRemainingResources()).toStrictEqual([
        { id: unreachableId, data },
        { id: reachableId, data },
      ]);
    });

    it('should not delete it', async () => {
      await expect(run(remove, 'resource.delete', { id: unreachableId })).rejects.toThrow(
        'Resource not found',
      );
      expect(await getRemainingResources()).toStrictEqual([
        { id: unreachableId, data },
        { id: reachableId, data },
      ]);
    });

    it('should not delete it with all resources', async () => {
      await run(removeAll, 'resource.delete.all', {});

      expect(await getRemainingResources()).toStrictEqual([{ id: unreachableId, data }]);
    });

    it('should not delete it in bulk', async () => {
      await run(removeBulk, 'resource.delete.bulk', [unreachableId, reachableId]);

      expect(await getRemainingResources()).toStrictEqual([{ id: unreachableId, data }]);
    });
  });
});
