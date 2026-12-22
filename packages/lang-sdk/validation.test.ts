import { ValidationError, type ValidatorResult } from 'jsonschema';
import { describe, expect, it } from 'vitest';

import { AppValidator } from './BasicValidator.js';
import {
  type AppDefinition,
  type BasicPageDefinition,
  type BlockDefinition,
  type BlockManifest,
  type BuiltinPagesLayoutDefinition,
  type CustomAppGuestPermission,
  type CustomAppPermission,
  type FlowPageDefinition,
  type NavbarLayoutDefinition,
  type PageDefinition,
  type PageLayoutDefinition,
  predefinedAppRoles,
  type ResourceDefinition,
  type Security,
  type TabsPageDefinition,
} from './types/index.js';
import { validateAppDefinition } from './validation.js';

function createTestApp(): AppDefinition {
  return {
    name: 'Test app',
    defaultPage: 'Test Page',
    security: {
      default: { role: 'User' },
      roles: { User: {} },
    },
    resources: {
      person: {
        update: {},
        schema: {
          type: 'object',
          properties: {
            name: { type: 'string' },
          },
        },
      },
    },
    pages: [
      {
        name: 'Test Page',
        blocks: [],
      },
      {
        name: 'Page with parameters',
        parameters: [],
        blocks: [],
      },
      {
        name: 'Page with tabs',
        type: 'tabs',
        tabs: [{ name: 'Tab A', blocks: [] }],
      },
      {
        name: 'Page with steps',
        type: 'flow',
        steps: [
          { name: 'Step A', blocks: [] },
          { name: 'Step B', blocks: [] },
        ],
      },
      {
        name: 'Container Page 1',
        type: 'container',
        pages: [
          {
            name: 'Contained Page',
            blocks: [],
          },
        ],
      },
    ],
  };
}

describe('validateAppDefinition', () => {
  it('should accept published app content security policy sources', async () => {
    const app = createTestApp();
    app.contentSecurityPolicy = {
      'connect-src': ['https://api.example.com'],
    };

    const result = await validateAppDefinition(app, () => []);

    expect(result.valid).toBe(true);
    expect(result.errors).toStrictEqual([]);
  });

  it('should report unknown block types', async () => {
    const app = createTestApp();
    (app.pages[0] as BasicPageDefinition).blocks.push({
      type: 'test',
      version: '1.2.3',
    });
    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('is not a known block type', 'test', undefined, [
        'pages',
        0,
        'blocks',
        0,
        'type',
      ]),
    ]);
  });

  it('should report unknown block versions', async () => {
    const app = createTestApp();
    (app.pages[0] as BasicPageDefinition).blocks.push({
      type: 'test',
      version: '1.2.3',
    });
    const result = await validateAppDefinition(app, () => [
      { name: '@appsemble/test', version: '0.0.0', files: [], languages: [] },
    ]);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('is not a known version for this block type', '1.2.3', undefined, [
        'pages',
        0,
        'blocks',
        0,
        'version',
      ]),
    ]);
  });

  it('should report duplicate page names', async () => {
    const app = createTestApp();
    app.pages.push({
      name: 'Container Page',
      type: 'container',
      pages: [{ name: 'Test Page', blocks: [] }],
    });
    const result = await validateAppDefinition(app, () => [
      { name: '@appsemble/test', version: '0.0.0', files: [], languages: [] },
    ]);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('is a duplicate page name', 'Test Page', undefined, [
        'Container Page',
        'Test Page',
      ]),
    ]);
  });

  it('should report duplicate block names within a page', async () => {
    const app = createTestApp();
    (app.pages[0] as BasicPageDefinition).blocks.push(
      { type: 'test', version: '1.2.3', name: 'screen-title' },
      { type: 'test', version: '1.2.3', name: 'screen-title' },
    );
    const result = await validateAppDefinition(app, () => [
      { name: '@appsemble/test', version: '1.2.3', files: [], languages: [] },
    ]);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('is a duplicate block name', 'screen-title', undefined, [
        'pages',
        0,
        'blocks',
        1,
        'name',
      ]),
    ]);
  });

  it('should accept conditionally displayed blocks sharing a grid area', async () => {
    const app = createTestApp();
    Object.assign(app.pages[0], {
      layout: {
        desktop: {
          spacing: { unit: '40px', gap: 1 / 8, padding: 1 / 4 },
          layout: { columns: 2, template: ['a b'] },
        },
      } as PageLayoutDefinition,
    });
    (app.pages[0] as BasicPageDefinition).blocks.push(
      { type: 'test', version: '1.2.3', gridArea: 'a', hide: { prop: 'editing' } },
      { type: 'test', version: '1.2.3', gridArea: 'a', hide: { not: [{ prop: 'editing' }] } },
    );
    const result = await validateAppDefinition(app, () => [
      { name: '@appsemble/test', version: '1.2.3', files: [], languages: [] },
    ]);
    expect(result.valid).toBe(true);
    expect(result.errors).toStrictEqual([]);
  });

  it('should accept the same block name on different pages', async () => {
    const app = createTestApp();
    (app.pages[0] as BasicPageDefinition).blocks.push({
      type: 'test',
      version: '1.2.3',
      name: 'screen-title',
    });
    (app.pages[1] as BasicPageDefinition).blocks.push({
      type: 'test',
      version: '1.2.3',
      name: 'screen-title',
    });
    const result = await validateAppDefinition(app, () => [
      { name: '@appsemble/test', version: '1.2.3', files: [], languages: [] },
    ]);
    expect(result.valid).toBe(true);
    expect(result.errors).toStrictEqual([]);
  });

  it('should accept the same block name and grid area in different steps', async () => {
    const app = createTestApp();
    for (const step of (app.pages[3] as FlowPageDefinition).steps) {
      step.blocks.push({ type: 'test', version: '1.2.3', name: 'screen-title', gridArea: 'a' });
    }
    const result = await validateAppDefinition(app, () => [
      { name: '@appsemble/test', version: '1.2.3', files: [], languages: [] },
    ]);
    expect(result.valid).toBe(true);
    expect(result.errors).toStrictEqual([]);
  });

  it('should validate block parameters', async () => {
    const app = createTestApp();
    (app.pages[0] as BasicPageDefinition).blocks.push({
      type: 'test',
      version: '1.2.3',
      parameters: {},
    });
    const result = await validateAppDefinition(app, () => [
      {
        name: '@appsemble/test',
        version: '1.2.3',
        files: [],
        languages: [],
        parameters: {
          type: 'object',
          required: ['foo'],
          properties: { foo: { type: 'string' } },
        },
      },
    ]);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('requires property "foo"', {}, undefined, [
        'pages',
        0,
        'blocks',
        0,
        'parameters',
      ]),
    ]);
  });

  it('should validate block parameters in match case actions', async () => {
    const app = createTestApp();
    (app.pages[0] as BasicPageDefinition).blocks.push({
      type: 'test',
      version: '1.2.3',
      parameters: { foo: 'bar' },
      actions: {
        onClick: {
          type: 'match',
          match: [
            {
              case: true,
              action: {
                type: 'dialog',
                blocks: [{ type: 'test', version: '1.2.3', parameters: {} }],
              },
            },
          ],
        },
      },
    });
    const result = await validateAppDefinition(app, () => [
      {
        name: '@appsemble/test',
        version: '1.2.3',
        files: [],
        languages: [],
        parameters: {
          type: 'object',
          required: ['foo'],
          properties: { foo: { type: 'string' } },
        },
        actions: { onClick: {} },
      },
    ]);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('requires property "foo"', {}, undefined, [
        'pages',
        0,
        'blocks',
        0,
        'actions',
        'onClick',
        'match',
        0,
        'action',
        'blocks',
        0,
        'parameters',
      ]),
    ]);
  });

  it('should validate missing block parameters', async () => {
    const app = createTestApp();
    (app.pages[0] as BasicPageDefinition).blocks.push({
      type: 'test',
      version: '1.2.3',
    });
    const result = await validateAppDefinition(app, () => [
      {
        name: '@appsemble/test',
        version: '1.2.3',
        files: [],
        languages: [],
        parameters: {
          type: 'object',
          required: ['foo'],
          properties: { foo: { type: 'string' } },
        },
      },
    ]);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError(
        'requires property "parameters"',
        { type: 'test', version: '1.2.3' },
        undefined,
        ['pages', 0, 'blocks', 0],
      ),
    ]);
  });

  it('should validate block parameters using the action format', async () => {
    const app = createTestApp();
    (app.pages[0] as BasicPageDefinition).blocks.push({
      type: 'test',
      version: '1.2.3',
      parameters: {
        foo: 'invalid',
        bar: 'onClick',
      },
      actions: {
        onClick: { type: 'noop' },
      },
    });
    const result = await validateAppDefinition(app, () => [
      {
        name: '@appsemble/test',
        version: '1.2.3',
        files: [],
        languages: [],
        parameters: {
          type: 'object',
          properties: {
            foo: { type: 'string', format: 'action' },
            bar: { type: 'string', format: 'action' },
          },
        },
        actions: {
          onClick: {},
        },
      },
    ]);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('does not conform to the "action" format', 'invalid', undefined, [
        'pages',
        0,
        'blocks',
        0,
        'parameters',
        'foo',
      ]),
    ]);
  });

  it('should validate block parameters using the event-emitter format', async () => {
    const app = createTestApp();
    (app.pages[0] as BasicPageDefinition).blocks.push({
      type: 'test',
      version: '1.2.3',
      parameters: {
        foo: 'invalid',
        bar: 'myEvent',
      },
      events: {
        emit: { myEvent: 'handleEvent' },
        listen: { myEvent: 'handleEvent' },
      },
    });
    const result = await validateAppDefinition(app, () => [
      {
        name: '@appsemble/test',
        version: '1.2.3',
        files: [],
        languages: [],
        parameters: {
          type: 'object',
          properties: {
            foo: { type: 'string', format: 'event-emitter' },
            bar: { type: 'string', format: 'event-emitter' },
          },
        },
        events: {
          emit: { myEvent: {} },
          listen: { myEvent: {} },
        },
      },
    ]);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('does not conform to the "event-emitter" format', 'invalid', undefined, [
        'pages',
        0,
        'blocks',
        0,
        'parameters',
        'foo',
      ]),
    ]);
  });

  it('should validate block parameters using the event-listener format', async () => {
    const app = createTestApp();
    (app.pages[0] as BasicPageDefinition).blocks.push({
      type: 'test',
      version: '1.2.3',
      parameters: {
        foo: 'invalid',
        bar: 'myEvent',
      },
      events: {
        emit: { myEvent: 'handleEvent' },
        listen: { myEvent: 'handleEvent' },
      },
    });
    const result = await validateAppDefinition(app, () => [
      {
        name: '@appsemble/test',
        version: '1.2.3',
        files: [],
        languages: [],
        parameters: {
          type: 'object',
          properties: {
            foo: { type: 'string', format: 'event-listener' },
            bar: { type: 'string', format: 'event-listener' },
          },
        },
        events: {
          emit: { myEvent: {} },
          listen: { myEvent: {} },
        },
      },
    ]);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('does not conform to the "event-listener" format', 'invalid', undefined, [
        'pages',
        0,
        'blocks',
        0,
        'parameters',
        'foo',
      ]),
    ]);
  });

  it('should not allow block parameters if the block manifest doesn’t specify them', async () => {
    const app = createTestApp();
    (app.pages[0] as BasicPageDefinition).blocks.push({
      type: 'test',
      version: '1.2.3',
      parameters: {},
    });
    const result = await validateAppDefinition(app, () => [
      {
        name: '@appsemble/test',
        version: '1.2.3',
        files: [],
        languages: [],
      },
    ]);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('is not allowed on this block type', {}, undefined, [
        'pages',
        0,
        'blocks',
        0,
        'parameters',
      ]),
    ]);
  });

  it('should validate block actions', async () => {
    const app = createTestApp();
    (app.pages[0] as BasicPageDefinition).blocks.push({
      type: 'test',
      version: '1.2.3',
      actions: {
        onClick: { type: 'noop' },
        onSubmit: { type: 'noop' },
      },
    });
    const result = await validateAppDefinition(app, () => [
      {
        name: '@appsemble/test',
        version: '1.2.3',
        files: [],
        languages: [],
        actions: {
          onClick: {},
        },
      },
    ]);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('is an unknown action for this block', { type: 'noop' }, undefined, [
        'pages',
        0,
        'blocks',
        0,
        'actions',
        'onSubmit',
      ]),
    ]);
  });

  it('should validate controller actions', async () => {
    const app = createTestApp();
    app.controller = {
      actions: {
        onClick: { type: 'noop' },
        onSubmit: { type: 'noop' },
      },
    };
    const result = await validateAppDefinition(app, () => [], {
      actions: {
        onClick: {},
      },
    });
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('is an unknown action for this controller', { type: 'noop' }, undefined, [
        'controller',
        'actions',
        'onSubmit',
      ]),
    ]);
  });

  it('should report if a block doesn’t support actions', async () => {
    const app = createTestApp();
    (app.pages[0] as BasicPageDefinition).blocks.push({
      type: 'test',
      version: '1.2.3',
      actions: {},
    });
    const result = await validateAppDefinition(app, () => [
      {
        name: '@appsemble/test',
        version: '1.2.3',
        files: [],
        languages: [],
      },
    ]);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('is not allowed on this block', {}, undefined, [
        'pages',
        0,
        'blocks',
        0,
        'actions',
      ]),
    ]);
  });

  it('should report if a controller doesn’t support actions', async () => {
    const app = createTestApp();
    app.controller = {
      actions: {},
    };
    const result = await validateAppDefinition(app, () => [], {});
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('is not allowed on this controller', {}, undefined, [
        'controller',
        'actions',
      ]),
    ]);
  });

  it('should report unused block actions based on parameters', async () => {
    const app = createTestApp();
    (app.pages[0] as BasicPageDefinition).blocks.push({
      type: 'test',
      version: '1.2.3',
      actions: {
        foo: { type: 'noop' },
        bar: { type: 'noop' },
      },
      parameters: {
        onClick: 'foo',
      },
    });
    const result = await validateAppDefinition(app, () => [
      {
        name: '@appsemble/test',
        version: '1.2.3',
        files: [],
        languages: [],
        actions: {
          $any: {},
        },
        parameters: {
          type: 'object',
          properties: {
            onClick: {
              type: 'string',
              format: 'action',
            },
          },
        },
      },
    ]);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('is unused', { type: 'noop' }, undefined, [
        'pages',
        0,
        'blocks',
        0,
        'actions',
        'bar',
      ]),
    ]);
  });

  it('should allow wildcard actions on blocks', async () => {
    const app = createTestApp();
    (app.pages[0] as BasicPageDefinition).blocks.push({
      type: 'test',
      version: '1.2.3',
      actions: {
        foo: { type: 'noop' },
        bar: { type: 'noop' },
      },
      parameters: {
        onClick: 'foo',
      },
    });
    const result = await validateAppDefinition(app, () => [
      {
        name: '@appsemble/test',
        version: '1.2.3',
        files: [],
        languages: [],
        wildcardActions: true,
        actions: {
          $any: {},
        },
        parameters: {
          type: 'object',
          properties: {
            onClick: {
              type: 'string',
              format: 'action',
            },
          },
        },
      },
    ]);
    expect(result.valid).toBe(true);
  });

  it('should report unknown event emitters on blocks', async () => {
    const app = createTestApp();
    (app.pages[0] as BasicPageDefinition).blocks.push({
      type: 'test',
      version: '1.2.3',
      events: {
        emit: {
          foo: 'bar',
        },
        listen: {
          foo: 'bar',
        },
      },
    });
    const result = await validateAppDefinition(app, () => [
      {
        name: '@appsemble/test',
        version: '1.2.3',
        files: [],
        languages: [],
        wildcardActions: true,
        events: {
          emit: {},
          listen: { $any: {} },
        },
      },
    ]);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('is an unknown event emitter', 'bar', undefined, [
        'pages',
        0,
        'blocks',
        0,
        'events',
        'emit',
        'foo',
      ]),
    ]);
  });

  it('should report unknown event emitters on controller', async () => {
    const app = createTestApp();
    (app.pages[0] as BasicPageDefinition).blocks.push({
      type: 'test',
      version: '1.2.3',
      events: {
        listen: {
          foo: 'bar',
        },
      },
    });
    app.controller = {
      events: {
        emit: {
          foo: 'bar',
        },
      },
    };
    const result = await validateAppDefinition(
      app,
      () => [
        {
          name: '@appsemble/test',
          version: '1.2.3',
          files: [],
          languages: [],
          wildcardActions: true,
          events: {
            listen: { foo: {} },
          },
        },
      ],
      {
        events: {
          emit: {},
        },
      },
    );
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('is an unknown event emitter', 'bar', undefined, [
        'controller',
        'events',
        'emit',
        'foo',
      ]),
    ]);
  });

  it('should allow $any matching unknown event emitters on blocks', async () => {
    const app = createTestApp();
    (app.pages[0] as BasicPageDefinition).blocks.push({
      type: 'test',
      version: '1.2.3',
      events: {
        emit: {
          foo: 'bar',
        },
        listen: {
          foo: 'bar',
        },
      },
    });
    const result = await validateAppDefinition(app, () => [
      {
        name: '@appsemble/test',
        version: '1.2.3',
        files: [],
        languages: [],
        wildcardActions: true,
        events: {
          emit: { $any: {} },
          listen: { $any: {} },
        },
      },
    ]);
    expect(result.valid).toBe(true);
  });

  it('should report unknown event listeners on blocks', async () => {
    const app = createTestApp();
    (app.pages[0] as BasicPageDefinition).blocks.push({
      type: 'test',
      version: '1.2.3',
      events: {
        listen: {
          foo: 'bar',
        },
        emit: {
          foo: 'bar',
        },
      },
    });
    const result = await validateAppDefinition(app, () => [
      {
        name: '@appsemble/test',
        version: '1.2.3',
        files: [],
        languages: [],
        wildcardActions: true,
        events: {
          listen: {},
          emit: { $any: {} },
        },
      },
    ]);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('is an unknown event listener', 'bar', undefined, [
        'pages',
        0,
        'blocks',
        0,
        'events',
        'listen',
        'foo',
      ]),
    ]);
  });

  it('should report unknown event listeners on controller', async () => {
    const app = createTestApp();
    (app.pages[0] as BasicPageDefinition).blocks.push({
      type: 'test',
      version: '1.2.3',
      events: {
        emit: {
          foo: 'bar',
        },
      },
    });
    app.controller = {
      events: {
        listen: {
          foo: 'bar',
        },
      },
    };
    const result = await validateAppDefinition(
      app,
      () => [
        {
          name: '@appsemble/test',
          version: '1.2.3',
          files: [],
          languages: [],
          wildcardActions: true,
          events: {
            emit: { foo: {} },
          },
        },
      ],
      {
        events: {
          listen: {},
        },
      },
    );
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('is an unknown event listener', 'bar', undefined, [
        'controller',
        'events',
        'listen',
        'foo',
      ]),
    ]);
  });

  it('should allow $any matching unknown event listener', async () => {
    const app = createTestApp();
    (app.pages[0] as BasicPageDefinition).blocks.push({
      type: 'test',
      version: '1.2.3',
      events: {
        emit: {
          foo: 'bar',
        },
        listen: {
          foo: 'bar',
        },
      },
    });
    const result = await validateAppDefinition(app, () => [
      {
        name: '@appsemble/test',
        version: '1.2.3',
        files: [],
        languages: [],
        wildcardActions: true,
        events: {
          emit: { foo: {} },
          listen: { $any: {} },
        },
      },
    ]);
    expect(result.valid).toBe(true);
  });

  it('should report unmatched event listeners when there is no controller present', async () => {
    const app = createTestApp();
    (app.pages[0] as BasicPageDefinition).blocks.push({
      type: 'test',
      version: '1.2.3',
      events: {
        listen: {
          foo: 'bar',
        },
      },
    });
    const result = await validateAppDefinition(app, () => [
      {
        name: '@appsemble/test',
        version: '1.2.3',
        files: [],
        languages: [],
        wildcardActions: true,
        events: {
          listen: { $any: {} },
        },
      },
    ]);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('does not match any event emitters', 'bar', undefined, [
        'pages',
        0,
        'blocks',
        0,
        'events',
        'listen',
        'foo',
      ]),
    ]);
  });

  describe('page event listeners', () => {
    const blocks = [{ type: 'test', version: '1.2.3', events: { emit: { change: 'changed' } } }];

    function validatePage(page: object): Promise<ValidatorResult> {
      const app = createTestApp();
      app.pages.push({ name: 'Listener', ...page } as PageDefinition);
      return validateAppDefinition(app, () => [
        {
          name: '@appsemble/test',
          version: '1.2.3',
          files: [],
          languages: [],
          events: { emit: { $any: {} } },
        },
      ]);
    }

    it.each([
      ['basic', { blocks }],
      ['tabs', { type: 'tabs', tabs: [{ name: 'Tab', blocks }] }],
      ['flow', { type: 'flow', steps: [{ name: 'Step', blocks }] }],
      ['loop', { type: 'loop', foreach: { name: 'Step', blocks } }],
    ])('should accept an action for an event on a %s page', async (type, page) => {
      const result = await validatePage({
        ...page,
        events: { listen: { onChanged: 'changed' } },
        actions: { onLoad: { type: 'noop' }, onChanged: { type: 'noop' } },
      });

      expect(result.errors).toStrictEqual([]);
    });

    it('should accept an event that is emitted from a dialog', async () => {
      const result = await validatePage({
        events: { listen: { onChanged: 'changed' } },
        actions: { onLoad: { type: 'dialog', blocks }, onChanged: { type: 'noop' } },
        blocks: [{ type: 'test', version: '1.2.3' }],
      });

      expect(result.errors).toStrictEqual([]);
    });

    it('should report a listener without an action', async () => {
      const result = await validatePage({ blocks, events: { listen: { onChanged: 'changed' } } });

      expect(result.errors).toStrictEqual([
        new ValidationError('does not match any page action', 'changed', undefined, [
          'pages',
          5,
          'events',
          'listen',
          'onChanged',
        ]),
      ]);
    });

    it('should report an action no event triggers', async () => {
      const result = await validatePage({
        blocks: [{ type: 'test', version: '1.2.3' }],
        actions: { onChanged: { type: 'noop' } },
      });

      expect(result.errors).toStrictEqual([
        new ValidationError('is an unknown action for this page', { type: 'noop' }, undefined, [
          'pages',
          5,
          'actions',
          'onChanged',
        ]),
      ]);
    });

    it('should report a listener for an event nothing emits', async () => {
      const result = await validatePage({
        blocks: [{ type: 'test', version: '1.2.3' }],
        events: { listen: { onChanged: 'changed' } },
        actions: { onChanged: { type: 'noop' } },
      });

      expect(result.errors).toStrictEqual([
        new ValidationError('does not match any event emitters', 'changed', undefined, [
          'pages',
          5,
          'events',
          'listen',
          'onChanged',
        ]),
      ]);
    });

    it.each([
      ['onLoad', { blocks }],
      ['onFlowFinish', { type: 'flow', steps: [{ name: 'Step', blocks }] }],
      ['onFlowCancel', { type: 'loop', foreach: { name: 'Step', blocks } }],
    ])('should report an event that triggers the lifecycle action %s', async (name, page) => {
      const result = await validatePage({
        ...page,
        events: { listen: { [name]: 'changed' } },
        actions: { [name]: { type: 'noop' } },
      });

      expect(result.errors).toStrictEqual([
        new ValidationError('can not trigger a reserved page action', 'changed', undefined, [
          'pages',
          5,
          'events',
          'listen',
          name,
        ]),
      ]);
    });
  });

  it('should report unmatched event emitters when there is no controller present', async () => {
    const app = createTestApp();
    (app.pages[0] as BasicPageDefinition).blocks.push({
      type: 'test',
      version: '1.2.3',
      events: {
        emit: {
          foo: 'bar',
        },
      },
    });
    const result = await validateAppDefinition(app, () => [
      {
        name: '@appsemble/test',
        version: '1.2.3',
        files: [],
        languages: [],
        wildcardActions: true,
        events: {
          emit: { $any: {} },
        },
      },
    ]);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('does not match any event listeners', 'bar', undefined, [
        'pages',
        0,
        'blocks',
        0,
        'events',
        'emit',
        'foo',
      ]),
    ]);
  });

  it('should report unmatched event from event actions when there is no controller present', async () => {
    const app = createTestApp();
    (app.pages[0] as BasicPageDefinition).blocks.push({
      type: 'test',
      version: '1.2.3',
      actions: {
        onClick: {
          type: 'event',
          event: 'sent',
          waitFor: 'reply',
        },
      },
    });
    const result = await validateAppDefinition(app, () => [
      {
        name: '@appsemble/test',
        version: '1.2.3',
        files: [],
        languages: [],
        wildcardActions: true,
        actions: {
          onClick: {},
        },
      },
    ]);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('does not match any event emitters', 'reply', undefined, [
        'pages',
        0,
        'blocks',
        0,
        'actions',
        'onClick',
        'waitFor',
      ]),
      new ValidationError('does not match any event listeners', 'sent', undefined, [
        'pages',
        0,
        'blocks',
        0,
        'actions',
        'onClick',
        'event',
      ]),
    ]);
  });

  it('should not crash if security is undefined', async () => {
    const app = createTestApp();
    delete app.security;
    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(true);
  });

  it('should not crash if controller is undefined', async () => {
    const app = createTestApp();
    app.controller = undefined;
    const result = await validateAppDefinition(app, () => [], {});
    expect(result.valid).toBe(true);
  });

  it('should report if notifications is "login" without a security definition', async () => {
    const app = createTestApp();
    delete app.security;
    app.notifications = 'login';
    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('only works if security is defined', 'login', undefined, [
        'notifications',
      ]),
    ]);
  });

  it('should report if notifications is a role map without a security definition', async () => {
    const app = createTestApp();
    delete app.security;
    app.notifications = { roles: { User: 'login' } };
    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('only works if security is defined', app.notifications, undefined, [
        'notifications',
      ]),
    ]);
  });

  it('should validate the roles in notifications exist', async () => {
    const app = createTestApp();
    app.notifications = { roles: { User: 'login', Unknown: 'opt-in' } };
    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('does not exist in this app’s roles', 'Unknown', undefined, [
        'notifications',
        'roles',
        'Unknown',
      ]),
    ]);
  });

  it('should not report an empty notifications value as an unexpected error', async () => {
    const app = createTestApp();
    // @ts-expect-error 2322 an empty YAML value is null
    app.notifications = null;
    const result = await validateAppDefinition(app, () => []);
    expect(result.errors).toStrictEqual([]);
  });

  it('should accept notifications per role', async () => {
    const app = createTestApp();
    app.notifications = { default: 'opt-in', roles: { User: 'login' } };
    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(true);
  });

  it('should validate the default role exists', async () => {
    const app = createTestApp();
    app.security!.default!.role = 'Unknown';
    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('does not exist in this app’s roles', 'Unknown', undefined, [
        'security',
        'default',
        'role',
      ]),
    ]);
  });

  it('should validate resource types against reserved keywords', async () => {
    const app = {
      name: 'Test app',
      defaultPage: 'Test Page',
      pages: [
        {
          name: 'Test Page',
          blocks: [],
        },
      ],
      resources: {
        created: {
          schema: {
            type: 'object',
            properties: {
              name: { type: 'string' },
            },
          },
        },
        updated: {
          schema: {
            type: 'object',
            properties: {
              name: { type: 'string' },
            },
          },
        },
        author: {
          schema: {
            type: 'object',
            properties: {
              name: { type: 'string' },
            },
          },
        },
        editor: {
          schema: {
            type: 'object',
            properties: {
              name: { type: 'string' },
            },
          },
        },
        seed: {
          schema: {
            type: 'object',
            properties: {
              name: { type: 'string' },
            },
          },
        },
        ephemeral: {
          schema: {
            type: 'object',
            properties: {
              name: { type: 'string' },
            },
          },
        },
        clonable: {
          schema: {
            type: 'object',
            properties: {
              name: { type: 'string' },
            },
          },
        },
        expires: {
          schema: {
            type: 'object',
            properties: {
              name: { type: 'string' },
            },
          },
        },
      },
    } as AppDefinition;
    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError(
        'is a reserved keyword',
        { type: 'object', properties: { name: { type: 'string' } } },
        undefined,
        ['resources', 'created'],
      ),
      new ValidationError(
        'is a reserved keyword',
        { type: 'object', properties: { name: { type: 'string' } } },
        undefined,
        ['resources', 'updated'],
      ),
      new ValidationError(
        'is a reserved keyword',
        { type: 'object', properties: { name: { type: 'string' } } },
        undefined,
        ['resources', 'author'],
      ),
      new ValidationError(
        'is a reserved keyword',
        { type: 'object', properties: { name: { type: 'string' } } },
        undefined,
        ['resources', 'editor'],
      ),
      new ValidationError(
        'is a reserved keyword',
        { type: 'object', properties: { name: { type: 'string' } } },
        undefined,
        ['resources', 'seed'],
      ),
      new ValidationError(
        'is a reserved keyword',
        { type: 'object', properties: { name: { type: 'string' } } },
        undefined,
        ['resources', 'ephemeral'],
      ),
      new ValidationError(
        'is a reserved keyword',
        { type: 'object', properties: { name: { type: 'string' } } },
        undefined,
        ['resources', 'clonable'],
      ),
      new ValidationError(
        'is a reserved keyword',
        { type: 'object', properties: { name: { type: 'string' } } },
        undefined,
        ['resources', 'expires'],
      ),
    ]);
  });

  it('should validate app member properties for type or enum', async () => {
    const app = { ...createTestApp(), members: { properties: { foo: { schema: {} } } } };
    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('must define type or enum', {}, undefined, [
        'members',
        'properties',
        'foo',
        'schema',
      ]),
    ]);
  });

  it('should validate member phone number definition', async () => {
    const phoneNumber = { enable: false, required: true };
    const app = { ...createTestApp(), members: { phoneNumber } };
    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('phone number should be enabled', phoneNumber, undefined, [
        'members',
        'phoneNumber',
        'required',
      ]),
    ]);
  });

  it('should validate app member properties for resource references', async () => {
    const app = {
      ...createTestApp(),
      members: {
        properties: {
          foo: {
            schema: { type: 'integer' },
            reference: {
              resource: 'tasks',
            },
          },
        },
      },
    } as AppDefinition;
    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('refers to a resource that doesn’t exist', 'tasks', undefined, [
        'members',
        'properties',
        'foo',
        'reference',
        'tasks',
      ]),
    ]);
  });

  it('should validate resources use schemas define a type', async () => {
    const app = createTestApp();
    app.resources!.person.schema = { properties: {} };
    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('must define type object', { properties: {} }, undefined, [
        'resources',
        'person',
        'schema',
      ]),
    ]);
  });

  it('should validate resources use schemas define a type of object', async () => {
    const app = createTestApp();
    app.resources!.person.schema = { type: 'string', properties: {} };
    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('must define type object', 'string', undefined, [
        'resources',
        'person',
        'schema',
        'type',
      ]),
    ]);
  });

  it.each(['integer', 'number', 'string'] as const)(
    'should allow a resource id of type %s',
    async (type) => {
      const app = createTestApp();
      app.resources!.person.schema = { type: 'object', properties: { id: { type } } };
      const result = await validateAppDefinition(app, () => []);
      expect(result.valid).toBe(true);
    },
  );

  it('should validate the resource id schema is correct', async () => {
    const app = createTestApp();
    app.resources!.person.schema = {
      type: 'object',
      properties: { id: { type: 'boolean', description: '', title: '', format: 'email' } },
    };
    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('must be integer, number or string', 'boolean', undefined, [
        'resources',
        'person',
        'schema',
        'properties',
        'id',
        'type',
      ]),
      new ValidationError('does not support custom validators', 'email', undefined, [
        'resources',
        'person',
        'schema',
        'properties',
        'id',
        'format',
      ]),
    ]);
  });

  it('should validate the resource $created and $updated schemas are correct', async () => {
    const app = createTestApp();
    app.resources!.person.schema = {
      type: 'object',
      properties: {
        $created: { type: 'number', description: '', title: '', format: 'email' },
        $updated: { type: 'boolean', description: '', title: '', format: 'uuid' },
      },
    };
    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('must be string', 'number', undefined, [
        'resources',
        'person',
        'schema',
        'properties',
        '$created',
        'type',
      ]),
      new ValidationError('must be date-time', 'email', undefined, [
        'resources',
        'person',
        'schema',
        'properties',
        '$created',
        'format',
      ]),
      new ValidationError('must be string', 'boolean', undefined, [
        'resources',
        'person',
        'schema',
        'properties',
        '$updated',
        'type',
      ]),
      new ValidationError('must be date-time', 'uuid', undefined, [
        'resources',
        'person',
        'schema',
        'properties',
        '$updated',
        'format',
      ]),
    ]);
  });

  it('should report resource properties starting with $', async () => {
    const app = createTestApp();
    app.resources!.person.schema = {
      type: 'object',
      properties: { $invalid: { type: 'string' } },
    };
    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('may not start with $', { type: 'string' }, undefined, [
        'resources',
        'person',
        'schema',
        'properties',
        '$invalid',
      ]),
    ]);
  });

  it('should report missing properties in JSON schemas', async () => {
    const app = createTestApp();
    app.resources!.person.schema = { type: 'object' };
    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('is missing properties', { type: 'object' }, undefined, [
        'resources',
        'person',
        'schema',
      ]),
    ]);
  });

  it('should report missing properties in JSON schemas resursively', async () => {
    const app = createTestApp();
    app.resources!.person.schema = {
      type: 'object',
      properties: { foo: { type: 'object' } },
    };
    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('is missing properties', { type: 'object' }, undefined, [
        'resources',
        'person',
        'schema',
        'properties',
        'foo',
      ]),
    ]);
  });

  it('should allow objects with only additionalProperties and no properties', async () => {
    const app = createTestApp();
    app.resources!.person.schema = {
      type: 'object',
      additionalProperties: { type: 'number' },
    };
    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(true);
    expect(result.errors).toStrictEqual([]);
  });

  it('should report missing properties in additionalProperties schemas', async () => {
    const app = createTestApp();
    app.resources!.person.schema = {
      type: 'object',
      additionalProperties: { type: 'object' },
    };
    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('is missing properties', { type: 'object' }, undefined, [
        'resources',
        'person',
        'schema',
        'additionalProperties',
      ]),
    ]);
  });

  it('should report unknown required properties in JSON schemas', async () => {
    const app = createTestApp();
    app.resources!.person.schema = {
      type: 'object',
      required: ['bar'],
      properties: { foo: { type: 'object', properties: {}, required: ['baz'] } },
    };
    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('is not defined in properties', 'bar', undefined, [
        'resources',
        'person',
        'schema',
        'required',
        0,
      ]),
      new ValidationError('is not defined in properties', 'baz', undefined, [
        'resources',
        'person',
        'schema',
        'properties',
        'foo',
        'required',
        0,
      ]),
    ]);
  });

  it('should validate page roles', async () => {
    const app = createTestApp();
    app.pages[0].roles = ['Unknown'];
    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('does not exist in this app’s roles', 'Unknown', undefined, [
        'pages',
        0,
        'roles',
        0,
      ]),
    ]);
  });

  it('should validate block roles', async () => {
    const app = createTestApp();
    (app.pages[0] as BasicPageDefinition).blocks.push({
      type: 'test',
      version: '1.2.3',
      roles: ['Unknown'],
    });
    const result = await validateAppDefinition(app, () => [
      { name: '@appsemble/test', version: '1.2.3', files: [], languages: [] },
    ]);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('does not exist in this app’s roles', 'Unknown', undefined, [
        'pages',
        0,
        'blocks',
        0,
        'roles',
        0,
      ]),
    ]);
  });

  it('should validate hideGroupDropdown roles', async () => {
    const app = createTestApp();
    app.layout = { hideGroupDropdown: ['User', 'Unknown'] };
    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('does not exist in this app’s roles', 'Unknown', undefined, [
        'layout',
        'hideGroupDropdown',
        1,
      ]),
    ]);
  });

  it('should accept hideGroupDropdown with defined roles', async () => {
    const app = createTestApp();
    app.layout = { hideGroupDropdown: ['User'] };
    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(true);
    expect(result.errors).toStrictEqual([]);
  });

  it('should accept hideGroupDropdown set to true', async () => {
    const app = createTestApp();
    app.layout = { hideGroupDropdown: true };
    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(true);
    expect(result.errors).toStrictEqual([]);
  });

  it('should validate inherited roles', async () => {
    const app = createTestApp();
    app.security!.roles!.User.inherits = ['Unknown'];
    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('does not exist in this app’s roles', 'Unknown', undefined, [
        'security',
        'roles',
        'User',
        'inherits',
        0,
      ]),
    ]);
  });

  it('should report cyclic role inheritance', async () => {
    const app = createTestApp();
    app.security!.roles!.A = { inherits: ['B'] };
    app.security!.roles!.B = { inherits: ['C'] };
    app.security!.roles!.C = { inherits: ['E', 'A'] };
    app.security!.roles!.D = { inherits: ['A'] };
    app.security!.roles!.E = {};
    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('cyclically inherits itself', { inherits: ['B'] }, undefined, [
        'security',
        'roles',
        'A',
      ]),
      new ValidationError('cyclically inherits itself', { inherits: ['C'] }, undefined, [
        'security',
        'roles',
        'B',
      ]),
      new ValidationError('cyclically inherits itself', { inherits: ['E', 'A'] }, undefined, [
        'security',
        'roles',
        'C',
      ]),
    ]);
  });

  it('should report unknown roles in resource notification hooks', async () => {
    const app = createTestApp();
    app.resources!.person.update!.hooks = {
      notification: {
        to: ['Unknown'],
      },
    };
    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('is an unknown role', 'Unknown', undefined, [
        'resources',
        'person',
        'update',
        'hooks',
        'notifications',
        'to',
        0,
      ]),
    ]);
  });

  it('should allow $author in resource notification hooks', async () => {
    const app = createTestApp();
    app.resources!.person.update!.hooks = {
      notification: {
        to: ['$author'],
      },
    };
    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(true);
  });

  it('should report invalid resource references', async () => {
    const app = createTestApp();
    app.resources!.person.references = {
      name: {
        resource: 'non-existent',
      },
    };
    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('is not an existing resource', 'non-existent', undefined, [
        'resources',
        'person',
        'references',
        'name',
        'resource',
      ]),
    ]);
  });

  it('should report invalid resource reference fields', async () => {
    const app = createTestApp();
    app.resources!.person.references = {
      invalid: {
        resource: 'person',
      },
    };
    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('does not exist on this resource', 'invalid', undefined, [
        'resources',
        'person',
        'references',
        'invalid',
      ]),
    ]);
  });

  it('should not report valid resource references', async () => {
    const app = createTestApp();
    app.resources!.person.references = {
      name: {
        resource: 'person',
      },
    };
    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(true);
  });

  it('should allow valid unique constraints on resources', async () => {
    const app = createTestApp();
    app.resources!.person.schema.properties = {
      email: { type: 'string' },
      organizationId: { type: 'integer' },
      name: { type: 'string' },
    };
    app.resources!.person.unique = ['email', ['organizationId', 'name']];

    const result = await validateAppDefinition(app, () => []);

    expect(result.valid).toBe(true);
  });

  it('should report unknown unique fields on resources', async () => {
    const app = createTestApp();
    app.resources!.person.unique = ['email'];

    const result = await validateAppDefinition(app, () => []);

    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('unique field must be defined in properties: email', 'email', undefined, [
        'resources',
        'person',
        'unique',
        0,
      ]),
    ]);
  });

  it.each(['date', 'date-time'])(
    'should allow resources to expire after an optional %s property',
    async (format) => {
      const app = createTestApp();
      app.resources!.person.schema.properties = { birthday: { type: 'string', format } };
      app.resources!.person.expires = { after: '30d', from: 'birthday' };

      const result = await validateAppDefinition(app, () => []);

      expect(result.valid).toBe(true);
    },
  );

  it('should validate a resource whose expiry is left empty', async () => {
    const app = createTestApp();
    // An empty `expires:` in YAML is null.
    app.resources!.person.expires = null as unknown as string;

    const result = await validateAppDefinition(app, () => []);

    expect(result.errors).toStrictEqual([]);
  });

  it('should report resources that expire a blank time string after a date', async () => {
    const app = createTestApp();
    app.resources!.person.schema.properties = { birthday: { type: 'string', format: 'date' } };
    app.resources!.person.expires = { after: ' ', from: 'birthday' };

    const result = await validateAppDefinition(app, () => []);

    expect(result.errors).toStrictEqual([
      new ValidationError('must be a time string', ' ', undefined, [
        'resources',
        'person',
        'expires',
        'after',
      ]),
    ]);
  });

  it.each([
    ['an unknown', { name: { type: 'string' } }],
    ['a non-date', { birthday: { type: 'string' } }],
    ['a non-string', { birthday: { type: 'integer', format: 'date' } }],
  ] as const)(
    'should report resources that expire after %s property',
    async (description, properties) => {
      const app = createTestApp();
      app.resources!.person.schema.properties = properties;
      app.resources!.person.expires = { after: '30d', from: 'birthday' };

      const result = await validateAppDefinition(app, () => []);

      expect(result.valid).toBe(false);
      expect(result.errors).toStrictEqual([
        new ValidationError(
          'must be a string property with format date or date-time',
          'birthday',
          undefined,
          ['resources', 'person', 'expires', 'from'],
        ),
      ]);
    },
  );

  it('should report reserved keywords in unique constraints', async () => {
    const app = createTestApp();
    app.resources!.person.schema.properties = {
      created: { type: 'string' },
      name: { type: 'string' },
    };
    app.resources!.person.unique = [['created', 'name']];

    const result = await validateAppDefinition(app, () => []);

    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError(
        'unique field cannot be a reserved keyword: created',
        'created',
        undefined,
        ['resources', 'person', 'unique', 0, 0],
      ),
    ]);
  });

  it('should report reserved metadata fields in unique constraints', async () => {
    const app = createTestApp();
    app.resources!.person.schema.properties = {
      $created: { type: 'string', format: 'date-time' },
      $updated: { type: 'string', format: 'date-time' },
      name: { type: 'string' },
    };
    app.resources!.person.unique = [
      ['$created', 'name'],
      ['$updated', 'name'],
    ];

    const result = await validateAppDefinition(app, () => []);

    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError(
        'unique field cannot be a reserved keyword: $created',
        '$created',
        undefined,
        ['resources', 'person', 'unique', 0, 0],
      ),
      new ValidationError(
        'unique field cannot be a reserved keyword: $updated',
        '$updated',
        undefined,
        ['resources', 'person', 'unique', 1, 0],
      ),
    ]);
  });

  it('should report unsupported unique field types on resources', async () => {
    const app = createTestApp();
    app.resources!.person.schema.properties = {
      tags: { type: 'array', items: { type: 'string' } },
      name: { type: 'string' },
    };
    app.resources!.person.unique = [['tags', 'name']];

    const result = await validateAppDefinition(app, () => []);

    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError(
        'unique field must have type string, integer, number, boolean, or enum: tags',
        'tags',
        undefined,
        ['resources', 'person', 'unique', 0, 0],
      ),
    ]);
  });

  it('should report duplicate unique constraints after normalization', async () => {
    const app = createTestApp();
    app.resources!.person.schema.properties = {
      organizationId: { type: 'integer' },
      name: { type: 'string' },
    };
    app.resources!.person.unique = [
      ['organizationId', 'name'],
      ['name', 'organizationId'],
    ];

    const result = await validateAppDefinition(app, () => []);

    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError(
        'duplicates another unique constraint',
        ['name', 'organizationId'],
        undefined,
        ['resources', 'person', 'unique', 1],
      ),
    ]);
  });

  it('should reject empty unique constraint lists in schema validation', () => {
    const app = createTestApp();
    app.resources!.person.unique = [];

    const result = new AppValidator().validateApp(app);

    expect(result.valid).toBe(false);
    expect(result.errors).toContainEqual(
      expect.objectContaining({
        path: ['resources', 'person', 'unique'],
      }),
    );
  });

  it('should reject one-field composite unique constraints in schema validation', () => {
    const app = createTestApp();
    app.resources!.person.schema.properties = {
      email: { type: 'string' },
    };
    (app.resources!.person as any).unique = [['email']];

    const result = new AppValidator().validateApp(app);

    expect(result.valid).toBe(false);
    expect(result.errors).toContainEqual(
      expect.objectContaining({
        path: ['resources', 'person', 'unique', 0],
      }),
    );
  });

  it('should reject exact duplicate unique constraints in schema validation', () => {
    const app = createTestApp();
    app.resources!.person.schema.properties = {
      email: { type: 'string' },
    };
    app.resources!.person.unique = ['email', 'email'];

    const result = new AppValidator().validateApp(app);

    expect(result.valid).toBe(false);
    expect(result.errors).toContainEqual(
      expect.objectContaining({
        path: ['resources', 'person', 'unique'],
      }),
    );
  });

  it('should reject invalid ordering group field names in schema validation', () => {
    const app = createTestApp();
    app.resources!.person.positioning = true;
    app.resources!.person.enforceOrderingGroupByFields = ['not.valid'];

    const result = new AppValidator().validateApp(app);

    expect(result.valid).toBe(false);
    expect(result.errors).toContainEqual(
      expect.objectContaining({
        path: ['resources', 'person', 'enforceOrderingGroupByFields', 0],
      }),
    );
  });

  it('should not crash if not resources exist', async () => {
    const result = await validateAppDefinition(
      { ...createTestApp(), resources: undefined },
      () => [],
    );
    expect(result.valid).toBe(true);
  });

  it('should report an invalid default language', async () => {
    const result = await validateAppDefinition(
      { ...createTestApp(), defaultLanguage: 'Klingon' },
      () => [],
    );
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('is not a valid language code', 'Klingon', undefined, [
        'defaultLanguage',
      ]),
    ]);
  });

  it('should allow a valid default language', async () => {
    const result = await validateAppDefinition(
      { ...createTestApp(), defaultLanguage: 'kln' },
      () => [],
    );
    expect(result.valid).toBe(true);
    expect(result.errors).toStrictEqual([]);
  });

  it('should validate the default page exists', async () => {
    const result = await validateAppDefinition(
      { ...createTestApp(), defaultPage: 'Does not exist' },
      () => [],
    );
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('does not refer to an existing page', 'Does not exist', undefined, [
        'defaultPage',
      ]),
    ]);
  });

  it('should check if the default page exists inside contained page', async () => {
    const result = await validateAppDefinition(
      { ...createTestApp(), defaultPage: 'Contained Page' },
      () => [],
    );
    expect(result.valid).toBe(true);
  });

  it('should validate the default page doesn’t specify parameters', async () => {
    const result = await validateAppDefinition(
      { ...createTestApp(), defaultPage: 'Page with parameters' },
      () => [],
    );
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('may not specify parameters', 'Page with parameters', undefined, [
        'defaultPage',
      ]),
    ]);
  });

  it('should accept the built-in not found page', async () => {
    const result = await validateAppDefinition(
      { ...createTestApp(), notFoundPage: true },
      () => [],
    );
    expect(result.valid).toBe(true);
  });

  it('should validate the not found page isn’t inside a container page', async () => {
    const result = await validateAppDefinition(
      { ...createTestApp(), notFoundPage: 'Contained Page' },
      () => [],
    );
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('may not be inside a container page', 'Contained Page', undefined, [
        'notFoundPage',
      ]),
    ]);
  });

  it('should validate the not found page exists', async () => {
    const result = await validateAppDefinition(
      { ...createTestApp(), notFoundPage: 'Does not exist' },
      () => [],
    );
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('does not refer to an existing page', 'Does not exist', undefined, [
        'notFoundPage',
      ]),
    ]);
  });

  it('should validate the not found page doesn’t specify parameters', async () => {
    const result = await validateAppDefinition(
      { ...createTestApp(), notFoundPage: 'Page with parameters' },
      () => [],
    );
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('may not specify parameters', 'Page with parameters', undefined, [
        'notFoundPage',
      ]),
    ]);
  });

  it.each([
    ['Container Page 1', 'container'],
    ['Page with tabs', 'tabs'],
  ])('should validate the not found page %s isn’t a %s page', async (name, type) => {
    const result = await validateAppDefinition(
      { ...createTestApp(), notFoundPage: name },
      () => [],
    );
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError(`may not be a ${type} page`, name, undefined, ['notFoundPage']),
    ]);
  });

  it('should report invalid cronjob schedule syntax', async () => {
    const result = await validateAppDefinition(
      {
        ...createTestApp(),
        cron: { foo: { schedule: 'invalid cronjob test', action: { type: 'noop' } } },
      },
      () => [],
    );
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('contains an invalid expression', 'invalid cronjob test', undefined, [
        'cron',
        'foo',
        'schedule',
      ]),
    ]);
  });

  it('should allow valid cronjob schedule syntax', async () => {
    const result = await validateAppDefinition(
      { ...createTestApp(), cron: { foo: { schedule: '5 4 * * *', action: { type: 'noop' } } } },
      () => [],
    );
    expect(result.valid).toBe(true);
    expect(result.errors).toStrictEqual([]);
  });

  it('should not crash if cron is not a valid object', async () => {
    const result = await validateAppDefinition(
      // @ts-expect-error This tests invalid user input.
      { ...createTestApp(), cron: { foo: null, bar: { schedule: 12 } } },
      () => [],
    );
    expect(result.valid).toBe(true);
    expect(result.errors).toStrictEqual([]);
  });

  it('should report an error if a link action contains a link to a page that doesn’t exist', async () => {
    const app = createTestApp();
    (app.pages[0] as BasicPageDefinition).blocks.push({
      type: 'test',
      version: '1.2.3',
      actions: {
        onWhatever: {
          type: 'link',
          to: 'Doesn’t exist',
        },
      },
    });
    const result = await validateAppDefinition(app, () => [
      {
        name: '@appsemble/test',
        version: '1.2.3',
        files: [],
        languages: [],
        actions: {
          onWhatever: {},
        },
      },
    ]);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('refers to a page that doesn’t exist', 'Doesn’t exist', undefined, [
        'pages',
        0,
        'blocks',
        0,
        'actions',
        'onWhatever',
        'to',
      ]),
    ]);
  });

  it('should report an error if a link action contains a link to a sub page for a page without sub pages', async () => {
    const app = createTestApp();
    (app.pages[0] as BasicPageDefinition).blocks.push({
      type: 'test',
      version: '1.2.3',
      actions: {
        onWhatever: {
          type: 'link',
          to: ['Test Page', 'Bla'],
        },
      },
    });
    const result = await validateAppDefinition(app, () => [
      {
        name: '@appsemble/test',
        version: '1.2.3',
        files: [],
        languages: [],
        actions: {
          onWhatever: {},
        },
      },
    ]);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError(
        'refers to a sub page on a page that isn’t of type ‘tabs’ or ‘flow’',
        'Bla',
        undefined,
        ['pages', 0, 'blocks', 0, 'actions', 'onWhatever', 'to', 1],
      ),
    ]);
  });

  it('should report an error if a link action contains a link to a tab that doesn’t exist', async () => {
    const app = createTestApp();
    (app.pages[0] as BasicPageDefinition).blocks.push({
      type: 'test',
      version: '1.2.3',
      actions: {
        onWhatever: {
          type: 'link',
          to: ['Page with tabs', 'Bla'],
        },
      },
    });
    const result = await validateAppDefinition(app, () => [
      {
        name: '@appsemble/test',
        version: '1.2.3',
        files: [],
        languages: [],
        actions: {
          onWhatever: {},
        },
      },
    ]);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('refers to a tab that doesn’t exist', 'Bla', undefined, [
        'pages',
        0,
        'blocks',
        0,
        'actions',
        'onWhatever',
        'to',
        1,
      ]),
    ]);
  });

  it('should be valid if to is (remapper) object; considered as dynamic link', async () => {
    const app = createTestApp();
    (app.pages[0] as BasicPageDefinition).blocks.push({
      type: 'test',
      version: '1.2.3',
      actions: {
        onWhatever: {
          type: 'link',
          to: { static: 'test' },
        },
      },
    });
    const result = await validateAppDefinition(app, () => [
      {
        name: '@appsemble/test',
        version: '1.2.3',
        files: [],
        languages: [],
        actions: {
          onWhatever: {},
        },
      },
    ]);
    expect(result.valid).toBe(true);
    expect(result.errors).toStrictEqual([]);
  });

  it('should be valid if to is array of (remapper) objects; considered as dynamic link', async () => {
    const app = createTestApp();
    (app.pages[0] as BasicPageDefinition).blocks.push({
      type: 'test',
      version: '1.2.3',
      actions: {
        onWhatever: {
          type: 'link',
          to: [{ static: 'test' }],
        },
      },
    });
    const result = await validateAppDefinition(app, () => [
      {
        name: '@appsemble/test',
        version: '1.2.3',
        files: [],
        languages: [],
        actions: {
          onWhatever: {},
        },
      },
    ]);
    expect(result.valid).toBe(true);
    expect(result.errors).toStrictEqual([]);
  });

  it('should report an error if app member actions are used without a security definition', async () => {
    const { security, ...app } = createTestApp();
    (app.pages[0] as BasicPageDefinition).blocks.push(
      {
        type: 'test',
        version: '1.2.3',
        actions: {
          onWhatever: {
            type: 'app.member.login',
            email: 'example@example.com',
            password: 'password',
          },
        },
      },
      {
        type: 'test',
        version: '1.2.3',
        actions: {
          onWhatever: {
            type: 'app.member.register',
            email: 'example@example.com',
            password: 'password',
            name: 'Test User',
          },
        },
      },
      {
        type: 'test',
        version: '1.2.3',
        actions: {
          onWhatever: {
            type: 'app.member.current.patch',
          },
        },
      },
    );

    const result = await validateAppDefinition(app, () => [
      {
        name: '@appsemble/test',
        version: '1.2.3',
        files: [],
        languages: [],
        actions: {
          onWhatever: {},
        },
      },
    ]);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError(
        'refers to an app member action but the app doesn’t have a security definition',
        'app.member.login',
        undefined,
        ['pages', 0, 'blocks', 0, 'actions', 'onWhatever', 'type'],
      ),
      new ValidationError(
        'refers to an app member action but the app doesn’t have a security definition',
        'app.member.register',
        undefined,
        ['pages', 0, 'blocks', 1, 'actions', 'onWhatever', 'type'],
      ),
      new ValidationError(
        'refers to an app member action but the app doesn’t have a security definition',
        'app.member.current.patch',
        undefined,
        ['pages', 0, 'blocks', 2, 'actions', 'onWhatever', 'type'],
      ),
    ]);
  });

  it('should report an error if flow actions are used on a non-flow page', async () => {
    const app = createTestApp();
    (app.pages[0] as BasicPageDefinition).blocks.push({
      type: 'test',
      version: '1.2.3',
      actions: {
        onWhatever: {
          type: 'flow.next',
        },
      },
    });

    const result = await validateAppDefinition(app, () => [
      {
        name: '@appsemble/test',
        version: '1.2.3',
        files: [],
        languages: [],
        actions: {
          onWhatever: {},
        },
      },
    ]);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError(
        'flow actions can only be used on pages with the type ‘flow’ or ‘loop’',
        'flow.next',
        undefined,
        ['pages', 0, 'blocks', 0, 'actions', 'onWhatever', 'type'],
      ),
    ]);
  });

  it('should report an error if flow.back is used on the first step', async () => {
    const app = createTestApp();
    (app.pages[3] as FlowPageDefinition).steps[0].blocks.push({
      type: 'test',
      version: '1.2.3',
      actions: {
        onWhatever: {
          type: 'flow.back',
        },
      },
    });

    const result = await validateAppDefinition(app, () => [
      {
        name: '@appsemble/test',
        version: '1.2.3',
        files: [],
        languages: [],
        actions: {
          onWhatever: {},
        },
      },
    ]);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('is not allowed on the first step in the flow', 'flow.back', undefined, [
        'pages',
        3,
        'steps',
        0,
        'blocks',
        0,
        'actions',
        'onWhatever',
        'type',
      ]),
    ]);
  });

  it('should report an error if flow.to refers to a step that doesn’t exist', async () => {
    const app = createTestApp();
    (app.pages[3] as FlowPageDefinition).steps[0].blocks.push({
      type: 'test',
      version: '1.2.3',
      actions: {
        onWhatever: {
          type: 'flow.to',
          step: 'Some Step',
        },
      },
    });

    const result = await validateAppDefinition(app, () => [
      {
        name: '@appsemble/test',
        version: '1.2.3',
        files: [],
        languages: [],
        actions: {
          onWhatever: {},
        },
      },
    ]);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('refers to a step that doesn’t exist', 'flow.to', undefined, [
        'pages',
        3,
        'steps',
        0,
        'blocks',
        0,
        'actions',
        'onWhatever',
        'step',
      ]),
    ]);
  });

  it('should report an error if flow.next is called on the last step without onFlowFinish', async () => {
    const app = createTestApp();
    (app.pages[3] as FlowPageDefinition).steps[1].blocks.push({
      type: 'test',
      version: '1.2.3',
      actions: {
        onWhatever: {
          type: 'flow.next',
        },
      },
    });

    const result = await validateAppDefinition(app, () => [
      {
        name: '@appsemble/test',
        version: '1.2.3',
        files: [],
        languages: [],
        actions: {
          onWhatever: {},
        },
      },
    ]);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError(
        'was defined on the last step but ‘onFlowFinish’ page action wasn’t defined',
        'flow.next',
        undefined,
        ['pages', 3, 'steps', 1, 'blocks', 0, 'actions', 'onWhatever', 'type'],
      ),
    ]);
  });

  it('should report an error if flow.finish is called without onFlowFinish', async () => {
    const app = createTestApp();
    (app.pages[3] as FlowPageDefinition).steps[1].blocks.push({
      type: 'test',
      version: '1.2.3',
      actions: {
        onWhatever: {
          type: 'flow.finish',
        },
      },
    });

    const result = await validateAppDefinition(app, () => [
      {
        name: '@appsemble/test',
        version: '1.2.3',
        files: [],
        languages: [],
        actions: {
          onWhatever: {},
        },
      },
    ]);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError(
        'was defined but ‘onFlowFinish’ page action wasn’t defined',
        'flow.finish',
        undefined,
        ['pages', 3, 'steps', 1, 'blocks', 0, 'actions', 'onWhatever', 'type'],
      ),
    ]);
  });

  it('should report an error if flow.cancel is called without onFlowCancel', async () => {
    const app = createTestApp();
    (app.pages[3] as FlowPageDefinition).steps[1].blocks.push({
      type: 'test',
      version: '1.2.3',
      actions: {
        onWhatever: {
          type: 'flow.cancel',
        },
      },
    });

    const result = await validateAppDefinition(app, () => [
      {
        name: '@appsemble/test',
        version: '1.2.3',
        files: [],
        languages: [],
        actions: {
          onWhatever: {},
        },
      },
    ]);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError(
        'was defined but ‘onFlowCancel’ page action wasn’t defined',
        'flow.cancel',
        undefined,
        ['pages', 3, 'steps', 1, 'blocks', 0, 'actions', 'onWhatever', 'type'],
      ),
    ]);
  });

  it('should report an error if a user register action on a block adds unsupported user properties', async () => {
    const app = {
      ...createTestApp(),
      members: {
        properties: {
          foo: {
            schema: {
              type: 'string',
            },
          },
        },
      },
    } as AppDefinition;
    (app.pages[0] as BasicPageDefinition).blocks.push({
      type: 'test',
      version: '1.2.3',
      actions: {
        onWhatever: {
          type: 'app.member.register',
          name: 'name',
          email: 'email@example.com',
          password: 'password',
          properties: {
            'object.from': {
              bar: 'baz',
            },
          },
        },
      },
    });

    const result = await validateAppDefinition(app, () => [
      {
        name: '@appsemble/test',
        version: '1.2.3',
        files: [],
        languages: [],
        actions: {
          onWhatever: {},
        },
      },
    ]);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError(
        'contains a property that doesn’t exist in app member properties',
        'app.member.register',
        undefined,
        ['pages', 0, 'blocks', 0, 'actions', 'onWhatever', 'properties'],
      ),
    ]);
  });

  it('should report an error if a app member update action on a block adds unsupported app member properties', async () => {
    const app = {
      ...createTestApp(),
      members: {
        properties: {
          foo: {
            schema: {
              type: 'string',
            },
          },
        },
      },
    } as AppDefinition;
    (app.pages[0] as BasicPageDefinition).blocks.push({
      type: 'test',
      version: '1.2.3',
      actions: {
        onWhatever: {
          type: 'app.member.current.patch',
          name: 'name',
          properties: {
            'object.from': {
              bar: 'baz',
            },
          },
        },
      },
    });

    const result = await validateAppDefinition(app, () => [
      {
        name: '@appsemble/test',
        version: '1.2.3',
        files: [],
        languages: [],
        actions: {
          onWhatever: {},
        },
      },
    ]);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError(
        'contains a property that doesn’t exist in app member properties',
        'app.member.current.patch',
        undefined,
        ['pages', 0, 'blocks', 0, 'actions', 'onWhatever', 'properties'],
      ),
    ]);
  });

  it('should reject the removed explicit ifMatch field on resource writes', async () => {
    const app = createTestApp();
    app.security!.roles!.User = { permissions: ['$resource:person:update'] };
    (app.pages[0] as BasicPageDefinition).blocks.push({
      type: 'test',
      version: '1.2.3',
      actions: {
        onWhatever: {
          type: 'resource.update',
          resource: 'person',
          // Schema no longer accepts ifMatch; OCC is implicit via data.$etag.
          ifMatch: { prop: '$etag' },
        } as any,
      },
    });

    const result = await validateAppDefinition(app, () => [
      {
        name: '@appsemble/test',
        version: '1.2.3',
        files: [],
        languages: [],
        actions: {
          onWhatever: {},
        },
      },
    ]);
    expect(result.valid).toBe(false);
  });

  it('should accept the optimistic.retries option on resource.update', async () => {
    const app = createTestApp();
    app.security!.roles!.User = {
      permissions: ['$resource:person:get', '$resource:person:update'],
    };
    (app.pages[0] as BasicPageDefinition).blocks.push({
      type: 'test',
      version: '1.2.3',
      actions: {
        onWhatever: {
          type: 'resource.update',
          resource: 'person',
          optimistic: { retries: 1 },
        },
      },
    });

    const result = await validateAppDefinition(app, () => [
      {
        name: '@appsemble/test',
        version: '1.2.3',
        files: [],
        languages: [],
        actions: {
          onWhatever: {},
        },
      },
    ]);
    expect(result.valid).toBe(true);
    expect(result.errors).toStrictEqual([]);
  });

  it('should reject optimistic resource writes without get permissions', async () => {
    const app = createTestApp();
    app.security!.roles!.User = { permissions: ['$resource:person:update'] };
    (app.pages[0] as BasicPageDefinition).blocks.push({
      type: 'test',
      version: '1.2.3',
      actions: {
        onWhatever: {
          type: 'resource.update',
          resource: 'person',
          optimistic: {},
        },
      },
    });

    const result = await validateAppDefinition(app, () => [
      {
        name: '@appsemble/test',
        version: '1.2.3',
        files: [],
        languages: [],
        actions: {
          onWhatever: {},
        },
      },
    ]);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError(
        'there is no one in the app who has permissions to fetch this resource for optimistic writes',
        'resource.update',
        undefined,
        ['pages', 0, 'blocks', 0, 'actions', 'onWhatever', 'optimistic'],
      ),
    ]);
  });

  it('should reject optimistic resource writes in cron actions', async () => {
    const app = createTestApp();
    app.security!.roles!.User = {
      permissions: ['$resource:person:get', '$resource:person:update'],
    };
    app.cron = {
      updatePerson: {
        schedule: '* * * * *',
        action: {
          type: 'resource.update',
          resource: 'person',
          optimistic: {},
        },
      },
    };

    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError(
        'optimistic resource writes are not supported for server-side actions',
        'resource.update',
        undefined,
        ['cron', 'updatePerson', 'action', 'optimistic'],
      ),
    ]);
  });

  it('should reject optimistic resource writes in webhook actions', async () => {
    const app = createTestApp();
    app.security!.roles!.User = {
      permissions: ['$resource:person:get', '$resource:person:patch'],
    };
    app.webhooks = {
      patchPerson: {
        schema: { type: 'object' },
        action: {
          type: 'resource.patch',
          resource: 'person',
          optimistic: {},
        },
      },
    };

    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError(
        'optimistic resource writes are not supported for server-side actions',
        'resource.patch',
        undefined,
        ['webhooks', 'patchPerson', 'action', 'optimistic'],
      ),
    ]);
  });

  it('should not require resource permissions for webhook actions', async () => {
    const app = createTestApp();
    delete app.security;
    app.webhooks = {
      createPerson: {
        schema: { type: 'object' },
        action: { type: 'resource.create', resource: 'person' },
      },
    };

    const result = await validateAppDefinition(app, () => []);
    expect(result.errors).toStrictEqual([]);
  });

  it('should reject client-side actions in webhook actions', async () => {
    const app = createTestApp();
    app.webhooks = {
      createPerson: {
        schema: { type: 'object' },
        action: { type: 'flow.next' },
      },
    };

    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('action type is not supported for webhooks', 'flow.next', undefined, [
        'webhooks',
        'createPerson',
        'action',
        'type',
      ]),
    ]);
  });

  it('should report an error if a resource action on a block refers to a non-existent resource', async () => {
    const app = createTestApp();
    (app.pages[0] as BasicPageDefinition).blocks.push({
      type: 'test',
      version: '1.2.3',
      actions: {
        onWhatever: {
          type: 'resource.get',
          resource: 'Nonexistent',
        },
      },
    });

    const result = await validateAppDefinition(app, () => [
      {
        name: '@appsemble/test',
        version: '1.2.3',
        files: [],
        languages: [],
        actions: {
          onWhatever: {},
        },
      },
    ]);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('refers to a resource that doesn’t exist', 'resource.get', undefined, [
        'pages',
        0,
        'blocks',
        0,
        'actions',
        'onWhatever',
        'resource',
      ]),
    ]);
  });

  it('should report an error if a resource action on the controller refers to a non-existent resource', async () => {
    const app = createTestApp();
    app.controller = {
      actions: {
        onWhatever: {
          type: 'resource.get',
          resource: 'Nonexistent',
        },
      },
    };
    const result = await validateAppDefinition(app, () => [], {
      actions: {
        onWhatever: {},
      },
    });
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('refers to a resource that doesn’t exist', 'resource.get', undefined, [
        'controller',
        'actions',
        'onWhatever',
        'resource',
      ]),
    ]);
  });

  it('should report an error if a resource action on a block is accessible by no roles in the app', async () => {
    const app = createTestApp();
    (app.pages[0] as BasicPageDefinition).blocks.push({
      type: 'test',
      version: '1.2.3',
      actions: {
        onWhatever: {
          type: 'resource.get',
          resource: 'person',
        },
      },
    });

    const result = await validateAppDefinition(app, () => [
      {
        name: '@appsemble/test',
        version: '1.2.3',
        files: [],
        languages: [],
        actions: {
          onWhatever: {},
        },
      },
    ]);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError(
        'there is no one in the app who has permissions to use this action',
        'resource.get',
        undefined,
        ['pages', 0, 'blocks', 0, 'actions', 'onWhatever', 'resource'],
      ),
    ]);
  });

  it('should report an error if a resource action on the controller is accessible by no roles in the app', async () => {
    const app = createTestApp();
    app.controller = {
      actions: {
        onWhatever: {
          type: 'resource.get',
          resource: 'person',
        },
      },
    };
    const result = await validateAppDefinition(app, () => [], {
      actions: {
        onWhatever: {},
      },
    });
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError(
        'there is no one in the app who has permissions to use this action',
        'resource.get',
        undefined,
        ['controller', 'actions', 'onWhatever', 'resource'],
      ),
    ]);
  });

  it('should allow resource.query with view when only view-specific permission exists', async () => {
    // Bug: validation fails when action uses view and only view-specific permission exists
    const app = createTestApp();
    app.security!.guest = { permissions: ['$resource:person:query:public'] };
    app.resources!.person.views = {
      public: { remap: { 'object.from': { name: { prop: 'name' } } } },
    };
    (app.pages[0] as BasicPageDefinition).blocks.push({
      type: 'test',
      version: '1.2.3',
      actions: { onLoad: { type: 'resource.query', resource: 'person', view: 'public' } },
    });

    const result = await validateAppDefinition(app, () => [
      {
        name: '@appsemble/test',
        version: '1.2.3',
        files: [],
        languages: [],
        actions: { onLoad: {} },
      },
    ]);

    expect(result.errors).toStrictEqual([]);
    expect(result.valid).toBe(true);
  });

  it('should allow resource.query with $resource:all:query permission', async () => {
    const app = createTestApp();
    app.security!.guest = { permissions: ['$resource:all:query'] };
    (app.pages[0] as BasicPageDefinition).blocks.push({
      type: 'test',
      version: '1.2.3',
      actions: { onLoad: { type: 'resource.query', resource: 'person' } },
    });

    const result = await validateAppDefinition(app, () => [
      {
        name: '@appsemble/test',
        version: '1.2.3',
        files: [],
        languages: [],
        actions: { onLoad: {} },
      },
    ]);

    expect(result.errors).toStrictEqual([]);
    expect(result.valid).toBe(true);
  });

  it('should allow resource.query with $resource:name:own:query permission on a role', async () => {
    const app = createTestApp();
    // Own permissions are only valid for roles, not guests (guests have no identity)
    app.security!.roles = { User: { permissions: ['$resource:person:own:query'] } };
    (app.pages[0] as BasicPageDefinition).blocks.push({
      type: 'test',
      version: '1.2.3',
      actions: { onLoad: { type: 'resource.query', resource: 'person' } },
    });

    const result = await validateAppDefinition(app, () => [
      {
        name: '@appsemble/test',
        version: '1.2.3',
        files: [],
        languages: [],
        actions: { onLoad: {} },
      },
    ]);

    expect(result.errors).toStrictEqual([]);
    expect(result.valid).toBe(true);
  });

  it('should report error when webhook action references non-existent webhook', async () => {
    const app = createTestApp();
    app.webhooks = { existingWebhook: { schema: { type: 'object' }, action: { type: 'noop' } } };
    (app.pages[0] as BasicPageDefinition).blocks.push({
      type: 'test',
      version: '1.2.3',
      actions: { onLoad: { type: 'webhook', name: 'nonExistent' } },
    });

    const result = await validateAppDefinition(app, () => [
      {
        name: '@appsemble/test',
        version: '1.2.3',
        files: [],
        languages: [],
        actions: { onLoad: {} },
      },
    ]);

    expect(result.errors).toStrictEqual([
      new ValidationError(
        "webhook 'nonExistent' does not exist in the app's webhooks definition",
        'webhook',
        undefined,
        ['pages', 0, 'blocks', 0, 'actions', 'onLoad', 'name'],
      ),
    ]);
  });

  it('should report error when no one has permission to invoke webhook action', async () => {
    const app = createTestApp();
    app.webhooks = { myWebhook: { schema: { type: 'object' }, action: { type: 'noop' } } };
    // No webhook permissions defined
    (app.pages[0] as BasicPageDefinition).blocks.push({
      type: 'test',
      version: '1.2.3',
      actions: { onLoad: { type: 'webhook', name: 'myWebhook' } },
    });

    const result = await validateAppDefinition(app, () => [
      {
        name: '@appsemble/test',
        version: '1.2.3',
        files: [],
        languages: [],
        actions: { onLoad: {} },
      },
    ]);

    expect(result.errors).toStrictEqual([
      new ValidationError(
        'there is no one in the app who has permissions to invoke this webhook',
        'webhook',
        undefined,
        ['pages', 0, 'blocks', 0, 'actions', 'onLoad', 'name'],
      ),
    ]);
  });

  it('should allow webhook action when guest has permission', async () => {
    const app = createTestApp();
    app.webhooks = { myWebhook: { schema: { type: 'object' }, action: { type: 'noop' } } };
    app.security!.guest = { permissions: ['$webhook:myWebhook:invoke'] };
    (app.pages[0] as BasicPageDefinition).blocks.push({
      type: 'test',
      version: '1.2.3',
      actions: { onLoad: { type: 'webhook', name: 'myWebhook' } },
    });

    const result = await validateAppDefinition(app, () => [
      {
        name: '@appsemble/test',
        version: '1.2.3',
        files: [],
        languages: [],
        actions: { onLoad: {} },
      },
    ]);

    expect(result.errors).toStrictEqual([]);
    expect(result.valid).toBe(true);
  });

  it('should allow webhook action with $webhook:all:invoke permission', async () => {
    const app = createTestApp();
    app.webhooks = { anyWebhook: { schema: { type: 'object' }, action: { type: 'noop' } } };
    app.security!.guest = { permissions: ['$webhook:all:invoke'] };
    (app.pages[0] as BasicPageDefinition).blocks.push({
      type: 'test',
      version: '1.2.3',
      actions: { onLoad: { type: 'webhook', name: 'anyWebhook' } },
    });

    const result = await validateAppDefinition(app, () => [
      {
        name: '@appsemble/test',
        version: '1.2.3',
        files: [],
        languages: [],
        actions: { onLoad: {} },
      },
    ]);

    expect(result.errors).toStrictEqual([]);
    expect(result.valid).toBe(true);
  });

  it('should allow resource.count with $resource:name:query permission', async () => {
    const app = createTestApp();
    app.security!.guest = { permissions: ['$resource:person:query'] };
    (app.pages[0] as BasicPageDefinition).blocks.push({
      type: 'test',
      version: '1.2.3',
      actions: { onLoad: { type: 'resource.count', resource: 'person' } },
    });

    const result = await validateAppDefinition(app, () => [
      {
        name: '@appsemble/test',
        version: '1.2.3',
        files: [],
        languages: [],
        actions: { onLoad: {} },
      },
    ]);

    expect(result.errors).toStrictEqual([]);
    expect(result.valid).toBe(true);
  });

  it('should throw if an app is null', async () => {
    // @ts-expect-error 2345 argument of type is not assignable to parameter of type
    // (strictNullChecks)
    const result = await validateAppDefinition(null, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      expect.objectContaining({
        message: 'App definition can not be null',
        instance: null,
        schema: {},
      }),
    ]);
  });

  it('should report an error if the defaultPage does not exist', async () => {
    const result = await validateAppDefinition(
      { name: 'Test App', pages: [], defaultPage: 'Test Page' },
      () => [],
    );
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      expect.objectContaining({
        instance: 'Test Page',
        message: 'does not refer to an existing page',
      }),
    ]);
  });

  it('should handle if an unexpected error occurs', async () => {
    const result = await validateAppDefinition(
      {
        name: 'Test App',
        get defaultPage(): string {
          throw new Error('Boom!');
        },
        pages: [],
      },
      () => [],
    );
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('Unexpected error: Boom!', null, undefined, []),
    ]);
  });

  it('should prevent block with layout float to be used in a dialog action', async () => {
    const app = createTestApp();
    (app.pages[0] as BasicPageDefinition).blocks.push({
      type: 'test',
      version: '1.2.3',
      actions: {
        onClick: {
          type: 'dialog',
          blocks: [
            {
              type: 'test',
              version: '1.2.3',
            },
          ],
        },
      },
    });
    const result = await validateAppDefinition(app, () => [
      {
        name: '@appsemble/test',
        version: '1.2.3',
        files: [],
        languages: [],
        layout: 'float',
        actions: {
          onClick: {},
        },
      },
    ]);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError(
        'block with layout type: "float" is not allowed in a dialog action',
        '1.2.3',
        undefined,
        ['pages', 0, 'blocks', 0, 'actions', 'onClick', 'type'],
      ),
    ]);
  });

  it('should check app definition for blocks that have their layout manually set to float', async () => {
    const app = createTestApp();
    (app.pages[0] as BasicPageDefinition).blocks.push({
      type: 'test',
      version: '1.2.3',
      actions: {
        onClick: {
          type: 'dialog',
          blocks: [
            {
              type: 'test',
              version: '1.2.3',
              layout: 'float',
            },
          ],
        },
      },
    });
    const result = await validateAppDefinition(app, () => [
      {
        name: '@appsemble/test',
        version: '1.2.3',
        files: [],
        languages: [],
        layout: 'hidden',
        actions: {
          onClick: {},
        },
      },
    ]);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError(
        'block with layout type: "float" is not allowed in a dialog action',
        {
          layout: 'float',
          type: 'test',
          version: '1.2.3',
        },
        undefined,
        ['pages', 0, 'blocks', 0, 'actions', 'onClick', 'type'],
      ),
    ]);
  });

  it('should validate security definition', async () => {
    const { security, ...app } = createTestApp();
    (app as AppDefinition).security = {} as Security;

    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError(
        'invalid security definition. Must define either guest or cron or roles and default',
        app,
        undefined,
        ['security'],
      ),
    ]);
  });

  it('should not throw if an action is used only in a cron', async () => {
    const app = createTestApp();
    Object.assign(app.security ?? {}, { cron: { permissions: ['$resource:person:create'] } });
    app.cron = {
      everyDayAtTwelve: {
        schedule: '* 12 * * *',
        action: {
          type: 'resource.create',
          resource: 'person',
        },
      },
    };

    const results = await validateAppDefinition(app, () => []);
    expect(results.valid).toBe(true);
  });

  it('should report if there is a cron security definition but cron is not defined', async () => {
    const app = createTestApp();
    app.security = {
      cron: {
        permissions: ['$group:query'],
      },
    } as Security;
    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('can not define cron definition without a cron job', app, undefined, [
        'security',
        'cron',
      ]),
    ]);
  });

  it('should report an error on duplicate guest permissions', async () => {
    const app = createTestApp();

    app.security = {
      guest: {
        permissions: ['$group:query', '$group:query'],
      },
    } as Security;

    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('duplicate permission declaration', app, undefined, [
        'security',
        'guest',
        'permissions',
        1,
      ]),
    ]);
  });

  it('should report an error when a guest resource permission references a non existing resource', async () => {
    const app = createTestApp();

    app.security = {
      guest: {
        permissions: ['$resource:unknown:query'],
      },
    } as Security;

    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError(
        "resource unknown does not exist in the app's resources definition",
        app,
        undefined,
        ['security', 'guest', 'permissions', 0],
      ),
    ]);
  });

  it('should report an error when a guest resource permission for a specific resource is declared and there is already a resource permission with scope all declared', async () => {
    const app = createTestApp();

    app.security = {
      guest: {
        permissions: ['$resource:person:query', '$resource:all:query'],
      },
    } as Security;

    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError(
        'redundant permission. A permission for the query resource action with scope all is already declared',
        app,
        undefined,
        ['security', 'guest', 'permissions', 0],
      ),
    ]);
  });

  it('should report an error when a guest resource view permission with scope all is declared and there is a resource that does not define the view', async () => {
    const app = createTestApp();

    app.security = {
      guest: {
        permissions: ['$resource:all:query:public'],
      },
    } as Security;

    app.resources = {
      person: {
        schema: {
          type: 'object',
          properties: {
            name: { type: 'string' },
          },
        },
        views: {
          public: {
            remap: 'log.info',
          },
        },
      },
      note: {
        schema: {
          type: 'object',
          properties: {
            name: { type: 'string' },
          },
        },
      },
    };

    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError(
        'resource note is missing a definition for the public view',
        app,
        undefined,
        ['security', 'guest', 'permissions', 0],
      ),
    ]);
  });

  it('should report an error when a guest resource view permission is declared for a resource that does not define the view', async () => {
    const app = createTestApp();

    app.security = {
      guest: {
        permissions: ['$resource:person:query:public'],
      },
    } as Security;

    app.resources = {
      person: {
        schema: {
          type: 'object',
          properties: {
            name: { type: 'string' },
          },
        },
      },
    };

    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError(
        'resource person is missing a definition for the public view',
        app,
        undefined,
        ['security', 'guest', 'permissions', 0],
      ),
    ]);
  });

  it('should report an error when a guest resource view permission redeclares a view permission for an already declared resource action view permission', async () => {
    const app = createTestApp();

    app.security = {
      guest: {
        permissions: ['$resource:person:query:public', '$resource:person:query:private'],
      },
    } as Security;

    app.resources = {
      person: {
        schema: {
          type: 'object',
          properties: {
            name: { type: 'string' },
          },
        },
        views: {
          public: {
            remap: 'log.info',
          },
          private: {
            remap: 'log.info',
          },
        },
      },
    };

    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError(
        'a view permission for the query action on resource person is already declared',
        app,
        undefined,
        ['security', 'guest', 'permissions', 0],
      ),
    ]);
  });

  it('should report an error when a guest resource view permission redeclares a view permission for an already declared resource action view permission with scope all', async () => {
    const app = createTestApp();

    app.security = {
      guest: {
        permissions: ['$resource:person:query:public', '$resource:all:query:private'],
      },
    } as Security;

    app.resources = {
      person: {
        schema: {
          type: 'object',
          properties: {
            name: { type: 'string' },
          },
        },
        views: {
          public: {
            remap: 'log.info',
          },
          private: {
            remap: 'log.info',
          },
        },
      },
    };

    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError(
        'a view permission for the query action with scope all is already declared',
        app,
        undefined,
        ['security', 'guest', 'permissions', 0],
      ),
    ]);
  });

  it('should report an error when a guest resource view permission is declared for a specific view and there is already a permission for the same resource action without a specific view', async () => {
    const app = createTestApp();

    app.security = {
      guest: {
        permissions: ['$resource:person:query:public', '$resource:person:query'],
      },
    } as Security;

    app.resources = {
      person: {
        schema: {
          type: 'object',
          properties: {
            name: { type: 'string' },
          },
        },
        views: {
          public: {
            remap: 'log.info',
          },
        },
      },
    };

    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError(
        'redundant permission. A permission for the query action on resource person without a specific view is already declared',
        app,
        undefined,
        ['security', 'guest', 'permissions', 0],
      ),
    ]);
  });

  it('should report an error when a guest resource view permission is declared for a specific view and there is already a permission for the same resource action with scope all without a specific view', async () => {
    const app = createTestApp();

    app.security = {
      guest: {
        permissions: ['$resource:person:query:public', '$resource:all:query'],
      },
    } as Security;

    app.resources = {
      person: {
        schema: {
          type: 'object',
          properties: {
            name: { type: 'string' },
          },
        },
        views: {
          public: {
            remap: 'log.info',
          },
        },
      },
    };

    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError(
        'redundant permission. A permission for the query resource action with scope all without a specific view is already declared',
        app,
        undefined,
        ['security', 'guest', 'permissions', 0],
      ),
    ]);
  });

  it('should report an error when a guest resource view permission is declared for a specific view and there is already a permission for the same resource action with scope all with the same view', async () => {
    const app = createTestApp();

    app.security = {
      guest: {
        permissions: ['$resource:person:query:public', '$resource:all:query:public'],
      },
    } as Security;

    app.resources = {
      person: {
        schema: {
          type: 'object',
          properties: {
            name: { type: 'string' },
          },
        },
        views: {
          public: {
            remap: 'log.info',
          },
        },
      },
    };

    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError(
        'redundant permission. A permission for the query resource action with scope all for this view is already declared',
        app,
        undefined,
        ['security', 'guest', 'permissions', 0],
      ),
    ]);
  });

  it('should report an error on duplicate role permissions', async () => {
    const app = createTestApp();

    app.security = {
      default: {
        role: 'test',
      },
      roles: {
        test: {
          permissions: ['$group:query', '$group:query'],
        },
      },
    } as Security;

    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('duplicate permission declaration', app, undefined, [
        'security',
        'roles',
        'test',
        'permissions',
        1,
      ]),
    ]);
  });

  it('should report an error if a role redeclares an inherited permission', async () => {
    const app = createTestApp();

    app.security = {
      default: {
        role: 'test',
      },
      roles: {
        inherited: {
          permissions: ['$group:query'],
        },
        test: {
          permissions: ['$group:query'],
          inherits: ['inherited'],
        },
      },
    } as Security;

    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('permission is already inherited from another role', app, undefined, [
        'security',
        'roles',
        'test',
        'permissions',
        0,
      ]),
    ]);
  });

  it('should report an error when a role resource permission references a non existing resource', async () => {
    const app = createTestApp();

    app.security = {
      default: {
        role: 'test',
      },
      roles: {
        test: {
          permissions: ['$resource:unknown:query'],
        },
      },
    } as Security;

    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError(
        "resource unknown does not exist in the app's resources definition",
        app,
        undefined,
        ['security', 'roles', 'test', 'permissions', 0],
      ),
    ]);
  });

  it('should report an error when a role resource permission for a specific resource is declared and there is already a resource permission with scope all declared', async () => {
    const app = createTestApp();

    app.security = {
      default: {
        role: 'test',
      },
      roles: {
        test: {
          permissions: ['$resource:person:query', '$resource:all:query'],
        },
      },
    } as Security;

    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError(
        'redundant permission. A permission for the query resource action with scope all is already declared',
        app,
        undefined,
        ['security', 'roles', 'test', 'permissions', 0],
      ),
    ]);
  });

  it('should report an error when a role resource permission for a specific resource is declared and there is already an inherited resource permission with scope all', async () => {
    const app = createTestApp();

    app.security = {
      default: {
        role: 'test',
      },
      roles: {
        inherited: {
          permissions: ['$resource:all:query'],
        },
        test: {
          permissions: ['$resource:person:query'],
          inherits: ['inherited'],
        },
      },
    } as Security;

    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError(
        'redundant permission. A permission for the query resource action with scope all is already inherited from another role',
        app,
        undefined,
        ['security', 'roles', 'test', 'permissions', 0],
      ),
    ]);
  });

  it('should report an error when a role resource view permission with scope all is declared and there is a resource that does not define the view', async () => {
    const app = createTestApp();

    app.security = {
      default: {
        role: 'test',
      },
      roles: {
        test: {
          permissions: ['$resource:all:query:public'],
        },
      },
    } as Security;

    app.resources = {
      person: {
        schema: {
          type: 'object',
          properties: {
            name: { type: 'string' },
          },
        },
      },
    };

    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError(
        'resource person is missing a definition for the public view',
        app,
        undefined,
        ['security', 'roles', 'test', 'permissions', 0],
      ),
    ]);
  });

  it('should report an error when a role resource view permission is declared for a resource that does not define the view', async () => {
    const app = createTestApp();

    app.security = {
      default: {
        role: 'test',
      },
      roles: {
        test: {
          permissions: ['$resource:person:query:public'],
        },
      },
    } as Security;

    app.resources = {
      person: {
        schema: {
          type: 'object',
          properties: {
            name: { type: 'string' },
          },
        },
      },
    };

    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError(
        'resource person is missing a definition for the public view',
        app,
        undefined,
        ['security', 'roles', 'test', 'permissions', 0],
      ),
    ]);
  });

  it('should report an error when a role resource view permission redeclares a view permission for an already declared resource action view permission', async () => {
    const app = createTestApp();

    app.security = {
      default: {
        role: 'test',
      },
      roles: {
        test: {
          permissions: ['$resource:person:query:public', '$resource:person:query:private'],
        },
      },
    } as Security;

    app.resources = {
      person: {
        schema: {
          type: 'object',
          properties: {
            name: { type: 'string' },
          },
        },
        views: {
          public: {
            remap: 'log.info',
          },
          private: {
            remap: 'log.info',
          },
        },
      },
    };

    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError(
        'a view permission for the query action on resource person is already declared',
        app,
        undefined,
        ['security', 'roles', 'test', 'permissions', 0],
      ),
    ]);
  });

  it('should report an error when a role resource view permission redeclares a view permission for an already declared resource action view permission with scope all', async () => {
    const app = createTestApp();

    app.security = {
      default: {
        role: 'test',
      },
      roles: {
        test: {
          permissions: ['$resource:person:query:public', '$resource:all:query:private'],
        },
      },
    } as Security;

    app.resources = {
      person: {
        schema: {
          type: 'object',
          properties: {
            name: { type: 'string' },
          },
        },
        views: {
          public: {
            remap: 'log.info',
          },
          private: {
            remap: 'log.info',
          },
        },
      },
    };

    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError(
        'a view permission for the query action with scope all is already declared',
        app,
        undefined,
        ['security', 'roles', 'test', 'permissions', 0],
      ),
    ]);
  });

  it('should report an error when a role resource view permission is declared for a specific view and there is already a permission for the same resource action without a specific view', async () => {
    const app = createTestApp();

    app.security = {
      default: {
        role: 'test',
      },
      roles: {
        test: {
          permissions: ['$resource:person:query:public', '$resource:person:query'],
        },
      },
    } as Security;

    app.resources = {
      person: {
        schema: {
          type: 'object',
          properties: {
            name: { type: 'string' },
          },
        },
        views: {
          public: {
            remap: 'log.info',
          },
        },
      },
    };

    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError(
        'redundant permission. A permission for the query action on resource person without a specific view is already declared',
        app,
        undefined,
        ['security', 'roles', 'test', 'permissions', 0],
      ),
    ]);
  });

  it('should report an error when a role resource view permission is declared for a specific view and there is already a permission for the same resource action with scope all without a specific view', async () => {
    const app = createTestApp();

    app.security = {
      default: {
        role: 'test',
      },
      roles: {
        test: {
          permissions: ['$resource:person:query:public', '$resource:all:query'],
        },
      },
    } as Security;

    app.resources = {
      person: {
        schema: {
          type: 'object',
          properties: {
            name: { type: 'string' },
          },
        },
        views: {
          public: {
            remap: 'log.info',
          },
        },
      },
    };

    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError(
        'redundant permission. A permission for the query resource action with scope all without a specific view is already declared',
        app,
        undefined,
        ['security', 'roles', 'test', 'permissions', 0],
      ),
    ]);
  });

  it('should report an error when a role resource view permission is declared for a specific view and there is already a permission for the same resource action with scope all with the same view', async () => {
    const app = createTestApp();

    app.security = {
      default: {
        role: 'test',
      },
      roles: {
        test: {
          permissions: ['$resource:person:query:public', '$resource:all:query:public'],
        },
      },
    } as Security;

    app.resources = {
      person: {
        schema: {
          type: 'object',
          properties: {
            name: { type: 'string' },
          },
        },
        views: {
          public: {
            remap: 'log.info',
          },
        },
      },
    };

    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError(
        'redundant permission. A permission for the query resource action with scope all for this view is already declared',
        app,
        undefined,
        ['security', 'roles', 'test', 'permissions', 0],
      ),
    ]);
  });

  it('should report an error when a role resource view permission redeclares a view permission for an already inherited resource action view permission', async () => {
    const app = createTestApp();

    app.security = {
      default: {
        role: 'test',
      },
      roles: {
        inherited: {
          permissions: ['$resource:person:query:private'],
        },
        test: {
          permissions: ['$resource:person:query:public'],
          inherits: ['inherited'],
        },
      },
    } as Security;

    app.resources = {
      person: {
        schema: {
          type: 'object',
          properties: {
            name: { type: 'string' },
          },
        },
        views: {
          public: {
            remap: 'log.info',
          },
          private: {
            remap: 'log.info',
          },
        },
      },
    };

    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError(
        'a view permission for the query action on resource person is already inherited from another role',
        app,
        undefined,
        ['security', 'roles', 'test', 'permissions', 0],
      ),
    ]);
  });

  it('should report an error when a role resource view permission redeclares a view permission for an already inherited resource action view permission with scope all', async () => {
    const app = createTestApp();

    app.security = {
      default: {
        role: 'test',
      },
      roles: {
        inherited: {
          permissions: ['$resource:all:query:private'],
        },
        test: {
          permissions: ['$resource:person:query:public'],
          inherits: ['inherited'],
        },
      },
    } as Security;

    app.resources = {
      person: {
        schema: {
          type: 'object',
          properties: {
            name: { type: 'string' },
          },
        },
        views: {
          public: {
            remap: 'log.info',
          },
          private: {
            remap: 'log.info',
          },
        },
      },
    };

    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError(
        'a view permission for the query action with scope all is already inherited from another role',
        app,
        undefined,
        ['security', 'roles', 'test', 'permissions', 0],
      ),
    ]);
  });

  it('should report an error when a role resource view permission is declared for a specific view and there is already an inherited permission for the same resource action without a specific view', async () => {
    const app = createTestApp();

    app.security = {
      default: {
        role: 'test',
      },
      roles: {
        inherited: {
          permissions: ['$resource:person:query'],
        },
        test: {
          permissions: ['$resource:person:query:public'],
          inherits: ['inherited'],
        },
      },
    } as Security;

    app.resources = {
      person: {
        schema: {
          type: 'object',
          properties: {
            name: { type: 'string' },
          },
        },
        views: {
          public: {
            remap: 'log.info',
          },
        },
      },
    };

    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError(
        'redundant permission. A permission for the query action on resource person without a specific view is already inherited from another role',
        app,
        undefined,
        ['security', 'roles', 'test', 'permissions', 0],
      ),
    ]);
  });

  it('should report an error when a role resource view permission is declared for a specific view and there is already an inherited permission for the same resource action with scope all without a specific view', async () => {
    const app = createTestApp();

    app.security = {
      default: {
        role: 'test',
      },
      roles: {
        inherited: {
          permissions: ['$resource:all:query'],
        },
        test: {
          permissions: ['$resource:person:query:public'],
          inherits: ['inherited'],
        },
      },
    } as Security;

    app.resources = {
      person: {
        schema: {
          type: 'object',
          properties: {
            name: { type: 'string' },
          },
        },
        views: {
          public: {
            remap: 'log.info',
          },
        },
      },
    };

    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError(
        'redundant permission. A permission for the query resource action with scope all without a specific view is already inherited from another role',
        app,
        undefined,
        ['security', 'roles', 'test', 'permissions', 0],
      ),
    ]);
  });

  it('a should report an error when a role resource view permission is declared for a specific view and there is already a permission for the same resource action with scope all with the same view', async () => {
    const app = createTestApp();

    app.security = {
      default: {
        role: 'test',
      },
      roles: {
        inherited: {
          permissions: ['$resource:all:query:public'],
        },
        test: {
          permissions: ['$resource:person:query:public'],
          inherits: ['inherited'],
        },
      },
    } as Security;

    app.resources = {
      person: {
        schema: {
          type: 'object',
          properties: {
            name: { type: 'string' },
          },
        },
        views: {
          public: {
            remap: 'log.info',
          },
        },
      },
    };

    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError(
        'redundant permission. A permission for the query resource action with scope all for this view is already inherited from another role',
        app,
        undefined,
        ['security', 'roles', 'test', 'permissions', 0],
      ),
    ]);
  });

  it('should report an error when an own resource permission references a resource that does not exist', async () => {
    const app = createTestApp();

    app.security = {
      default: {
        role: 'test',
      },
      roles: {
        test: {
          permissions: ['$resource:unknown:own:get'],
        },
      },
    } as Security;

    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError(
        "resource unknown does not exist in the app's resources definition",
        app,
        undefined,
        ['security', 'roles', 'test', 'permissions', 0],
      ),
    ]);
  });

  it('should report an error when an own resource permission is declared and there is already a generic resource permission for that action on that resource', async () => {
    const app = createTestApp();

    app.security = {
      default: {
        role: 'test',
      },
      roles: {
        test: {
          permissions: ['$resource:person:own:get', '$resource:person:get'],
        },
      },
    } as Security;

    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError(
        'redundant permission. A permission for the get resource action on resource person is already declared',
        app,
        undefined,
        ['security', 'roles', 'test', 'permissions', 0],
      ),
    ]);
  });

  it('should report an error when an own resource permission is declared and there is already a generic resource permission with scope all for that action', async () => {
    const app = createTestApp();

    app.security = {
      default: {
        role: 'test',
      },
      roles: {
        test: {
          permissions: ['$resource:person:own:get', '$resource:all:get'],
        },
      },
    } as Security;

    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError(
        'redundant permission. A permission for the get resource action with scope all is already declared',
        app,
        undefined,
        ['security', 'roles', 'test', 'permissions', 0],
      ),
    ]);
  });

  it('should report an error when an own resource permission is declared and there is already an own resource permission with scope all for that action', async () => {
    const app = createTestApp();

    app.security = {
      default: {
        role: 'test',
      },
      roles: {
        test: {
          permissions: ['$resource:person:own:get', '$resource:all:own:get'],
        },
      },
    } as Security;

    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError(
        'redundant permission. An own permission for the get resource action with scope all is already declared',
        app,
        undefined,
        ['security', 'roles', 'test', 'permissions', 0],
      ),
    ]);
  });

  it('should report an error when an own resource permission is declared and there is already an inherited generic resource permission for that action on that resource', async () => {
    const app = createTestApp();

    app.security = {
      default: {
        role: 'test',
      },
      roles: {
        inherited: {
          permissions: ['$resource:person:get'],
        },
        test: {
          permissions: ['$resource:person:own:get'],
          inherits: ['inherited'],
        },
      },
    } as Security;

    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError(
        'redundant permission. A permission for the get resource action on resource person is already inherited from another role',
        app,
        undefined,
        ['security', 'roles', 'test', 'permissions', 0],
      ),
    ]);
  });

  it('should report an error when an own resource permission is declared and there is already an inherited generic resource permission with scope all for that action', async () => {
    const app = createTestApp();

    app.security = {
      default: {
        role: 'test',
      },
      roles: {
        inherited: {
          permissions: ['$resource:all:get'],
        },
        test: {
          permissions: ['$resource:person:own:get'],
          inherits: ['inherited'],
        },
      },
    } as Security;

    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError(
        'redundant permission. A permission for the get resource action with scope all is already inherited from another role',
        app,
        undefined,
        ['security', 'roles', 'test', 'permissions', 0],
      ),
    ]);
  });

  it('should report an error when an own resource permission is declared and there is already an inherited own resource permission with scope all for that action', async () => {
    const app = createTestApp();

    app.security = {
      default: {
        role: 'test',
      },
      roles: {
        inherited: {
          permissions: ['$resource:all:own:get'],
        },
        test: {
          permissions: ['$resource:person:own:get'],
          inherits: ['inherited'],
        },
      },
    } as Security;

    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError(
        'redundant permission. An own permission for the get resource action with scope all is already inherited from another role',
        app,
        undefined,
        ['security', 'roles', 'test', 'permissions', 0],
      ),
    ]);
  });

  it('should not allow overwriting predefined roles', async () => {
    const app = createTestApp();

    app.security = {
      default: {
        role: 'Member',
      },
      roles: {
        Member: {},
        MembersManager: {},
        GroupMembersManager: {},
        GroupsManager: {},
        ResourcesManager: {},
        Owner: {},
        cron: {},
      },
    } as Security;

    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual(
      [...predefinedAppRoles, 'cron'].map(
        (role) =>
          new ValidationError(`not allowed to overwrite role ${role}`, app, undefined, [
            'security',
            'roles',
            role,
          ]),
      ),
    );
  });

  it('should throw an error on invalid role permissions', async () => {
    const app = createTestApp();

    app.security = {
      default: {
        role: 'test',
      },
      roles: {
        test: {
          permissions: ['$resource:person:modify' as CustomAppPermission],
        },
      },
    } as Security;

    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('invalid permission', app, undefined, [
        'security',
        'roles',
        'test',
        'permissions',
        0,
      ]),
    ]);
  });

  it('should throw an error on invalid guest permissions', async () => {
    const app = createTestApp();

    app.security = {
      guest: {
        permissions: ['$resource:person:own:modify' as CustomAppGuestPermission],
      },
    } as Security;

    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('invalid permission', app, undefined, [
        'security',
        'guest',
        'permissions',
        0,
      ]),
    ]);
  });

  it('should throw an error on invalid guest inherited permissions', async () => {
    const app = createTestApp();

    app.security = {
      guest: {
        inherits: ['test'],
      },
      default: {
        role: 'test',
      },
      roles: {
        test: {
          permissions: ['$resource:person:own:get'],
        },
      },
    } as Security;

    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError(
        'invalid security definition. Guest cannot inherit roles that contain own resource permissions',
        app,
        undefined,
        ['security', 'guest', 'inherits'],
      ),
    ]);
  });

  it('should validate navbar grid templates', async () => {
    const app = createTestApp();
    const navbar = {
      desktop: {
        layout: {
          columns: 4,
          template: ['logo name navigation controls controls'],
        },
        spacing: { gap: 0.5, padding: 0.25, unit: '1rem' },
      },
    } as NavbarLayoutDefinition;
    app.layout = { navbar, navigation: 'top' };

    const result = await validateAppDefinition(app, () => []);

    expect(result.errors).toContainEqual(
      new ValidationError(
        'template needs to be the same length as number of columns',
        navbar.desktop!.layout.template,
        undefined,
        ['layout', 'navbar', 'desktop', 'layout', 'template'],
      ),
    );
  });

  it('should reject navbar grids unless navigation is set to top', async () => {
    const app = createTestApp();
    app.layout = {
      navigation: 'left-menu',
      navbar: {
        desktop: {
          layout: {
            columns: 3,
            template: ['name navigation controls'],
          },
        },
      },
    };

    const result = await validateAppDefinition(app, () => []);

    expect(result.errors).toContainEqual(
      new ValidationError(
        'only applies when navigation is set to top',
        app.layout.navbar,
        undefined,
        ['layout', 'navbar'],
      ),
    );
  });

  it('should reject navbar grids combined with a stacked header', async () => {
    const app = createTestApp();
    app.layout = {
      navigation: 'top',
      stackedHeader: true,
      navbar: {
        desktop: {
          layout: {
            columns: 3,
            template: ['name navigation controls'],
          },
        },
      },
    };

    const result = await validateAppDefinition(app, () => []);

    expect(result.errors).toContainEqual(
      new ValidationError('cannot be combined with stackedHeader', app.layout.navbar, undefined, [
        'layout',
        'navbar',
      ]),
    );
  });

  it('should reject unknown navbar grid areas', async () => {
    const app = createTestApp();
    app.layout = {
      navbar: {
        desktop: {
          layout: {
            columns: 5,
            template: ['logo name navigation controls unknown'],
          },
          spacing: { gap: 0.5, padding: 0.25, unit: '1rem' },
        },
      },
    };

    const result = await validateAppDefinition(app, () => []);

    expect(result.errors).toContainEqual(
      new ValidationError(
        "unknown navbar grid area 'unknown'",
        'logo name navigation controls unknown',
        undefined,
        ['layout', 'navbar', 'desktop', 'layout', 'template', 0],
      ),
    );
  });

  it('should reject navbar grids that omit rendered areas', async () => {
    const app = createTestApp();
    app.layout = {
      navigation: 'top',
      logo: { position: 'navbar' },
      navbar: {
        mobile: {
          layout: {
            columns: 2,
            template: ['logo logo', 'name name'],
          },
          spacing: { gap: 0.5, padding: 0.25, unit: '1rem' },
        },
      },
    };

    const result = await validateAppDefinition(app, () => []);

    expect(result.errors).toContainEqual(
      new ValidationError(
        "navbar grid is missing required area 'navigation'",
        app.layout.navbar!.mobile!.layout.template,
        undefined,
        ['layout', 'navbar', 'mobile', 'layout', 'template'],
      ),
    );
    expect(result.errors).toContainEqual(
      new ValidationError(
        "navbar grid is missing required area 'controls'",
        app.layout.navbar!.mobile!.layout.template,
        undefined,
        ['layout', 'navbar', 'mobile', 'layout', 'template'],
      ),
    );
  });

  it('should reject navbar grids whose visual order differs from the focus order', async () => {
    const app = createTestApp();
    app.layout = {
      logo: { position: 'navbar' },
      navbar: {
        desktop: {
          layout: {
            columns: 4,
            template: ['logo controls name navigation'],
          },
          spacing: { gap: 0.5, padding: 0.25, unit: '1rem' },
        },
      },
    };

    const result = await validateAppDefinition(app, () => []);

    expect(result.errors).toContainEqual(
      new ValidationError(
        'navbar grid areas must follow the accessible order: logo, name, navigation, controls',
        app.layout.navbar!.desktop!.layout.template,
        undefined,
        ['layout', 'navbar', 'desktop', 'layout', 'template'],
      ),
    );
  });

  it('should accept navbar grids whose visual order matches the focus order', async () => {
    const app = createTestApp();
    app.layout = {
      navigation: 'top',
      logo: { position: 'navbar' },
      navbar: {
        mobile: {
          layout: {
            columns: 2,
            template: ['logo logo', 'name name', 'navigation navigation', 'controls controls'],
          },
          spacing: { gap: 0.5, padding: 0.25, unit: '1rem' },
        },
      },
    };

    const result = await validateAppDefinition(app, () => []);

    expect(result.errors).toStrictEqual([]);
  });

  it('should reject grid breakpoints where tablet is not smaller than desktop', async () => {
    const app = createTestApp();
    app.layout = {
      breakpoints: {
        tablet: 1024,
        desktop: 768,
      },
    };

    const result = await validateAppDefinition(app, () => []);

    expect(result.errors).toContainEqual(
      new ValidationError(
        'tablet breakpoint must be smaller than the desktop breakpoint',
        app.layout.breakpoints,
        undefined,
        ['layout', 'breakpoints'],
      ),
    );
  });

  it('should accept grid breakpoints in ascending order', async () => {
    const app = createTestApp();
    app.layout = {
      breakpoints: {
        tablet: 768,
        desktop: 992,
      },
    };

    const result = await validateAppDefinition(app, () => []);

    expect(result.errors).toStrictEqual([]);
  });

  it('should not report an unexpected error for a flow page without steps', async () => {
    const app = createTestApp();
    app.pages.push({ name: 'Flow', type: 'flow' } as unknown as AppDefinition['pages'][number]);
    const schemaResult = new AppValidator().validateApp(app);

    const result = await validateAppDefinition(app, () => [], undefined, schemaResult);

    expect(result.errors).toContainEqual(
      expect.objectContaining({ message: 'requires property "steps"' }),
    );
    expect(result.errors).not.toContainEqual(
      expect.objectContaining({ message: expect.stringContaining('Unexpected error') }),
    );
  });

  it('should keep checking the app when a container page has no pages', async () => {
    const app = createTestApp();
    app.pages.push({
      name: 'Container',
      type: 'container',
    } as unknown as AppDefinition['pages'][number]);
    app.security = { ...app.security!, default: { role: 'Missing' } };
    const schemaResult = new AppValidator().validateApp(app);

    const result = await validateAppDefinition(app, () => [], undefined, schemaResult);

    expect(result.errors).toContainEqual(
      expect.objectContaining({
        message: 'does not exist in this app’s roles',
        path: ['security', 'default', 'role'],
      }),
    );
    expect(result.errors).not.toContainEqual(
      expect.objectContaining({ message: expect.stringContaining('Unexpected error') }),
    );
  });

  it('should reject navbar breakpoints without a layout without aborting validation', async () => {
    const app = createTestApp();
    app.layout = {
      navbar: {
        desktop: {},
      },
    } as AppDefinition['layout'];
    const schemaResult = new AppValidator().validateApp(app);

    const result = await validateAppDefinition(app, () => [], undefined, schemaResult);

    expect(result.errors).toContainEqual(
      expect.objectContaining({
        message: 'requires property "layout"',
        path: ['layout', 'navbar', 'desktop'],
      }),
    );
    expect(result.errors).not.toContainEqual(
      expect.objectContaining({ message: expect.stringContaining('Unexpected error') }),
    );
  });

  it('should throw if the page layout templates do not match with the number of columns', async () => {
    const app = createTestApp();
    const invalidPageLayoutDefinition = {
      desktop: {
        spacing: {
          unit: '40px',
          gap: 1 / 8,
          padding: 1 / 4,
        },
        layout: {
          columns: 8,
          template: ['. . . . . . . . . .', '. . . . . . . .', '. . . . . . . .'],
        },
      },
    } as PageLayoutDefinition;
    Object.assign(app.pages[0], { layout: invalidPageLayoutDefinition });
    const result = await validateAppDefinition(app, () => []);
    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError(
        'template needs to be the same length as number of columns',
        invalidPageLayoutDefinition.desktop!.layout!.template,
        undefined,
        ['pages', 0, 'desktop', 'layout', 'template'],
      ),
    ]);
  });

  describe('grid area rectangular validation', () => {
    const createLayoutDefinition = (template: string[]): PageLayoutDefinition =>
      ({
        desktop: {
          spacing: {
            unit: '40px',
            gap: 1 / 8,
            padding: 1 / 4,
          },
          layout: {
            columns: template[0]?.split(' ').length ?? 1,
            template,
          },
        },
      }) as PageLayoutDefinition;

    describe('valid grid area patterns', () => {
      it.each([
        { name: 'single cell area', template: ['a'] },
        { name: 'single row rectangle', template: ['a a a'] },
        { name: 'single column rectangle', template: ['a', 'a', 'a'] },
        { name: 'multi-cell rectangle (2x2)', template: ['a a', 'a a'] },
        { name: 'multi-cell rectangle (3x2)', template: ['a a a', 'a a a'] },
        {
          name: 'multiple distinct rectangular areas',
          template: ['a a b b', 'a a b b', 'c c c c'],
        },
        {
          name: 'dot cells mixed with rectangular areas',
          template: ['a a . .', 'a a . .', '. . b b'],
        },
        {
          name: 'complex valid layout with dots',
          template: ['header header header', '. content .', 'footer footer footer'],
        },
      ])('should accept $name', async ({ template }) => {
        const app = createTestApp();
        Object.assign(app.pages[0], { layout: createLayoutDefinition(template) });
        const result = await validateAppDefinition(app, () => []);
        const rectangularErrors = result.errors.filter((e) =>
          e.message.includes('does not form a single contiguous rectangle'),
        );
        expect(rectangularErrors).toHaveLength(0);
      });
    });

    describe('invalid grid area patterns', () => {
      it.each([
        { name: 'horizontally disjointed area', template: ['a b a'], invalidArea: 'a' },
        { name: 'vertically disjointed area', template: ['a', 'b', 'a'], invalidArea: 'a' },
        { name: 'L-shaped area', template: ['a a', 'b a'], invalidArea: 'a' },
        { name: 'inverted L-shaped area', template: ['a b', 'a a'], invalidArea: 'a' },
        { name: 'T-shaped area', template: ['a a a', '. a .'], invalidArea: 'a' },
        { name: 'inverted T-shaped area', template: ['. a .', 'a a a'], invalidArea: 'a' },
        { name: 'diagonal pattern', template: ['a b', 'b a'], invalidArea: 'a' },
        { name: 'cross/plus shaped area', template: ['. a .', 'a a a', '. a .'], invalidArea: 'a' },
        { name: 'scattered cells', template: ['a . a', '. a .', 'a . a'], invalidArea: 'a' },
      ])('should reject $name', async ({ template, invalidArea }) => {
        const app = createTestApp();
        Object.assign(app.pages[0], { layout: createLayoutDefinition(template) });
        const result = await validateAppDefinition(app, () => []);
        expect(result.valid).toBe(false);
        expect(result.errors).toContainEqual(
          new ValidationError(
            `grid area '${invalidArea}' does not form a single contiguous rectangle`,
            template,
            undefined,
            ['pages', 0, 'desktop', 'layout', 'template'],
          ),
        );
      });
    });

    it('should report multiple invalid areas separately', async () => {
      const app = createTestApp();
      const template = ['a b a', 'b a b'];
      Object.assign(app.pages[0], { layout: createLayoutDefinition(template) });
      const result = await validateAppDefinition(app, () => []);
      expect(result.valid).toBe(false);
      const rectangularErrors = result.errors.filter((e) =>
        e.message.includes('does not form a single contiguous rectangle'),
      );
      expect(rectangularErrors).toHaveLength(2);
    });
  });

  it('should report a parent that refers to a page that doesn’t exist', async () => {
    const app = createTestApp();
    app.pages[0].parent = 'Missing Page';

    const result = await validateAppDefinition(app, () => []);

    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('refers to a page that doesn’t exist', 'Missing Page', undefined, [
        'pages',
        0,
        'parent',
      ]),
    ]);
  });

  it('should report a page that is its own parent', async () => {
    const app = createTestApp();
    app.pages[0].parent = 'Test Page';

    const result = await validateAppDefinition(app, () => []);

    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('cyclically references itself', 'Test Page', undefined, [
        'pages',
        0,
        'parent',
      ]),
    ]);
  });

  it('should report a parent that requires URL parameters', async () => {
    const app = createTestApp();
    (app.pages[1] as BasicPageDefinition).parameters = ['id'];
    app.pages[0].parent = 'Page with parameters';

    const result = await validateAppDefinition(app, () => []);

    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError(
        'refers to a page with parameters, which cannot be used as a parent',
        'Page with parameters',
        undefined,
        ['pages', 0, 'parent'],
      ),
    ]);
  });

  it('should accept a parent declaring an empty parameter list', async () => {
    const app = createTestApp();
    app.pages[0].parent = 'Page with parameters';

    const result = await validateAppDefinition(app, () => []);

    expect(result.valid).toBe(true);
    expect(result.errors).toStrictEqual([]);
  });

  it('should report a role-scoped parent using a role the app does not define', async () => {
    const app = createTestApp();
    app.pages[0].parent = [{ page: 'Page with tabs', roles: ['Ghost'] }];

    const result = await validateAppDefinition(app, () => []);

    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('does not exist in this app’s roles', 'Ghost', undefined, [
        'pages',
        0,
        'parent',
        0,
        'roles',
        0,
      ]),
    ]);
  });

  it('should report a cycle that exists only across role-scoped parents', async () => {
    const app = createTestApp();
    app.security!.roles = { User: {}, Admin: {} };
    app.pages[0].parent = [{ page: 'Page with tabs', roles: ['User'] }];
    app.pages[2].parent = [{ page: 'Test Page', roles: ['Admin'] }];

    const result = await validateAppDefinition(app, () => []);

    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('cyclically references itself', 'Page with tabs', undefined, [
        'pages',
        0,
        'parent',
        0,
      ]),
      new ValidationError('cyclically references itself', 'Test Page', undefined, [
        'pages',
        2,
        'parent',
        0,
      ]),
    ]);
  });

  it('should report an unknown page name in a fallback parent entry', async () => {
    const app = createTestApp();
    app.pages[0].parent = [{ page: 'Page with tabs', roles: ['User'] }, 'Missing Page'];

    const result = await validateAppDefinition(app, () => []);

    expect(result.valid).toBe(false);
    expect(result.errors).toStrictEqual([
      new ValidationError('refers to a page that doesn’t exist', 'Missing Page', undefined, [
        'pages',
        0,
        'parent',
        1,
      ]),
    ]);
  });

  it('should accept a multi-level hierarchy ending at a page inside a container', async () => {
    const app = createTestApp();
    app.pages[0].parent = 'Contained Page';
    app.pages[2].parent = 'Test Page';

    const result = await validateAppDefinition(app, () => []);

    expect(result.valid).toBe(true);
    expect(result.errors).toStrictEqual([]);
  });

  it('should accept a breadcrumbs grid area on a page layout when breadcrumbs are enabled', async () => {
    const app = createTestApp();
    app.layout = { breadcrumbs: true };
    Object.assign(app.pages[0], {
      layout: {
        mobile: { layout: { columns: 1, template: ['breadcrumbs', 'main'] } },
      } as PageLayoutDefinition,
    });

    const result = await validateAppDefinition(app, () => []);

    expect(result.valid).toBe(true);
    expect(result.errors).toStrictEqual([]);
  });

  it('should reject a breadcrumbs grid area unless breadcrumbs are enabled for the app', async () => {
    const app = createTestApp();
    const layout = {
      mobile: { layout: { columns: 1, template: ['breadcrumbs', 'main'] } },
    } as PageLayoutDefinition;
    Object.assign(app.pages[0], { layout });

    const result = await validateAppDefinition(app, () => []);

    expect(result.errors).toContainEqual(
      new ValidationError(
        "the 'breadcrumbs' grid area requires layout.breadcrumbs to be enabled",
        layout.mobile!.layout!.template,
        undefined,
        ['pages', 0, 'mobile', 'layout', 'template'],
      ),
    );
  });

  it('should accept a breadcrumbs grid area defined by every sub page', async () => {
    const app = createTestApp();
    app.layout = { breadcrumbs: true };
    const layout = {
      mobile: { layout: { columns: 1, template: ['breadcrumbs'] } },
    } as PageLayoutDefinition;
    Object.assign((app.pages[2] as TabsPageDefinition).tabs![0], { layout });
    for (const step of (app.pages[3] as FlowPageDefinition).steps) {
      Object.assign(step, { layout });
    }

    const result = await validateAppDefinition(app, () => []);

    expect(result.valid).toBe(true);
    expect(result.errors).toStrictEqual([]);
  });

  it('should reject a breadcrumbs grid area that only some tabs define', async () => {
    const app = createTestApp();
    app.layout = { breadcrumbs: true };
    const tabsPage = app.pages[2] as TabsPageDefinition;
    tabsPage.tabs!.push({ name: 'Tab B', blocks: [] });
    Object.assign(tabsPage.tabs![0], {
      layout: {
        mobile: { layout: { columns: 1, template: ['breadcrumbs'] } },
      } as PageLayoutDefinition,
    });

    const result = await validateAppDefinition(app, () => []);

    expect(result.errors).toContainEqual(
      new ValidationError(
        "the 'breadcrumbs' grid area must be defined by every sub page of this page or by none",
        tabsPage.tabs![1],
        undefined,
        ['pages', 2, 'tabs', 1],
      ),
    );
  });

  it('should reject a breadcrumbs grid area that only some flow steps define', async () => {
    const app = createTestApp();
    app.layout = { breadcrumbs: true };
    const flowPage = app.pages[3] as FlowPageDefinition;
    Object.assign(flowPage.steps[0], {
      layout: {
        mobile: { layout: { columns: 1, template: ['breadcrumbs'] } },
      } as PageLayoutDefinition,
    });

    const result = await validateAppDefinition(app, () => []);

    expect(result.errors).toContainEqual(
      new ValidationError(
        "the 'breadcrumbs' grid area must be defined by every sub page of this page or by none",
        flowPage.steps[1],
        undefined,
        ['pages', 3, 'steps', 1],
      ),
    );
  });

  it('should reject a breadcrumbs grid area a smaller breakpoint does not render', async () => {
    const app = createTestApp();
    app.layout = { breadcrumbs: true };
    const layout = {
      mobile: { layout: { columns: 1, template: ['main'] } },
      desktop: { layout: { columns: 2, template: ['breadcrumbs breadcrumbs', 'main aside'] } },
    } as PageLayoutDefinition;
    Object.assign(app.pages[0], { layout });

    const result = await validateAppDefinition(app, () => []);

    expect(result.errors).toContainEqual(
      new ValidationError(
        "the 'breadcrumbs' grid area is missing from the grid rendered on mobile, tablet",
        layout,
        undefined,
        ['pages', 0],
      ),
    );
  });

  it('should accept a breadcrumbs grid area a larger breakpoint inherits', async () => {
    const app = createTestApp();
    app.layout = { breadcrumbs: true };
    Object.assign(app.pages[0], {
      layout: {
        mobile: { layout: { columns: 1, template: ['breadcrumbs', 'main'] } },
        desktop: { layout: { columns: 2, template: ['breadcrumbs breadcrumbs', 'main aside'] } },
      } as PageLayoutDefinition,
    });

    const result = await validateAppDefinition(app, () => []);

    expect(result.valid).toBe(true);
    expect(result.errors).toStrictEqual([]);
  });

  it('should report only the breakpoint gap when a sub page defines the area for one device', async () => {
    const app = createTestApp();
    app.layout = { breadcrumbs: true };
    const tabsPage = app.pages[2] as TabsPageDefinition;
    tabsPage.tabs!.push({ name: 'Tab B', blocks: [] });
    const complete = {
      mobile: { layout: { columns: 1, template: ['breadcrumbs'] } },
    } as PageLayoutDefinition;
    const desktopOnly = {
      desktop: { layout: { columns: 1, template: ['breadcrumbs'] } },
    } as PageLayoutDefinition;
    Object.assign(tabsPage.tabs![0], { layout: complete });
    Object.assign(tabsPage.tabs![1], { layout: desktopOnly });

    const result = await validateAppDefinition(app, () => []);

    expect(result.errors).toContainEqual(
      new ValidationError(
        "the 'breadcrumbs' grid area is missing from the grid rendered on mobile, tablet",
        desktopOnly,
        undefined,
        ['pages', 2, 'tabs', 1],
      ),
    );
    expect(result.errors).not.toContainEqual(
      expect.objectContaining({
        message: expect.stringContaining('every sub page of this page'),
      }),
    );
  });

  it('should reject a breadcrumbs grid area that only some loop sub pages define', async () => {
    const app = createTestApp();
    app.layout = { breadcrumbs: true };
    const loopPage = {
      name: 'Loop Page',
      type: 'loop',
      start: {
        name: 'Intro',
        blocks: [],
        layout: {
          mobile: { layout: { columns: 1, template: ['breadcrumbs'] } },
        } as PageLayoutDefinition,
      },
      foreach: { name: 'Item', blocks: [] },
    };
    app.pages.push(loopPage as never);

    const result = await validateAppDefinition(app, () => []);

    expect(result.errors).toContainEqual(
      new ValidationError(
        "the 'breadcrumbs' grid area must be defined by every sub page of this page or by none",
        loopPage.foreach,
        undefined,
        ['pages', 5, 'foreach'],
      ),
    );
  });

  it('should accept a breadcrumbs grid area on the tab template of a generated tabs page', async () => {
    const app = createTestApp();
    app.layout = { breadcrumbs: true };
    app.pages.push({
      name: 'Generated Tabs',
      type: 'tabs',
      definition: {
        events: {},
        foreach: {
          name: { prop: 'title' },
          blocks: [],
          layout: {
            mobile: { layout: { columns: 1, template: ['breadcrumbs', 'main'] } },
          } as PageLayoutDefinition,
        },
      },
    } as never);

    const result = await validateAppDefinition(app, () => []);

    expect(result.valid).toBe(true);
    expect(result.errors).toStrictEqual([]);
  });

  describe('icons', () => {
    const iconBlock: BlockManifest = {
      name: '@appsemble/test',
      version: '1.2.3',
      files: [],
      languages: [],
      parameters: {
        type: 'object',
        properties: {
          icon: { type: 'string', format: 'icon' },
          label: { type: 'string' },
          dynamic: { format: 'remapper' },
          buttons: {
            type: 'array',
            items: { $ref: '#/definitions/Button' },
          },
          nested: {
            type: 'object',
            additionalProperties: { $ref: '#/definitions/Button' },
          },
          either: {
            anyOf: [{ type: 'string', format: 'icon' }, { format: 'remapper' }],
          },
        },
        definitions: {
          Button: {
            type: 'object',
            properties: {
              icon: { type: 'string', format: 'icon' },
              title: { type: 'string' },
            },
          },
        },
      },
    };

    it('should accept a registry and references to it', async () => {
      const app = createTestApp();
      app.icons = { dossier: { asset: 'dossier-icon' }, shared: { asset: 'dossier-icon' } };
      Object.assign(app.pages[0], { icon: 'icon:dossier' });
      app.pages[1].icon = 'home';
      (app.pages[0] as BasicPageDefinition).blocks.push({
        type: 'test',
        version: '1.2.3',
        parameters: {
          icon: 'icon:shared',
          label: 'icon:not-an-icon-field',
          dynamic: { 'string.format': { template: 'icon:{key}' } },
          buttons: [{ icon: 'icon:dossier' }, { icon: 'circle-check' }],
        },
      });

      const result = await validateAppDefinition(app, () => [iconBlock]);

      expect(result.errors).toStrictEqual([]);
    });

    it('should accept an app without a registry', async () => {
      const app = createTestApp();
      app.pages[0].icon = 'home';

      const result = await validateAppDefinition(app, () => []);

      expect(result.errors).toStrictEqual([]);
    });

    it('should report invalid registry keys', async () => {
      const app = createTestApp();
      app.icons = { Dossier: { asset: 'dossier-icon' } };

      const result = await validateAppDefinition(app, () => []);

      expect(result.errors).toStrictEqual([
        new ValidationError(
          'is not a valid icon key; use lower case letters, digits, and single hyphens',
          'Dossier',
          undefined,
          ['icons', 'Dossier'],
        ),
      ]);
    });

    it('should report page icons referencing unknown keys', async () => {
      const app = createTestApp();
      app.icons = { dossier: { asset: 'dossier-icon' } };
      Object.assign(app.pages[0], { icon: 'icon:missing' });

      const result = await validateAppDefinition(app, () => []);

      expect(result.errors).toStrictEqual([
        new ValidationError(
          'references the unknown icon key “missing”',
          'icon:missing',
          undefined,
          ['pages', 0, 'icon'],
        ),
      ]);
    });

    it('should report page icons referencing keys without a registry', async () => {
      const app = createTestApp();
      Object.assign(app.pages[2], { icon: 'icon:dossier' });

      const result = await validateAppDefinition(app, () => []);

      expect(result.errors).toStrictEqual([
        new ValidationError(
          'references the unknown icon key “dossier”',
          'icon:dossier',
          undefined,
          ['pages', 2, 'icon'],
        ),
      ]);
    });

    it('should not fall back to Font Awesome for unknown keys', async () => {
      const app = createTestApp();
      app.icons = { dossier: { asset: 'dossier-icon' } };
      Object.assign(app.pages[0], { icon: 'icon:home' });

      const result = await validateAppDefinition(app, () => []);

      expect(result.errors).toHaveLength(1);
    });

    it('should leave syntax errors to the schema validation', async () => {
      const app = createTestApp();
      Object.assign(app.pages[0], { icon: 'asset:dossier' });

      const result = await validateAppDefinition(app, () => []);

      expect(result.errors).toStrictEqual([]);
    });

    it('should report nested block parameters referencing unknown keys', async () => {
      const app = createTestApp();
      app.icons = { dossier: { asset: 'dossier-icon' } };
      (app.pages[0] as BasicPageDefinition).blocks.push({
        type: 'test',
        version: '1.2.3',
        parameters: {
          icon: 'icon:missing',
          label: 'icon:missing',
          buttons: [{ icon: 'icon:dossier' }, { icon: 'icon:other', title: 'icon:other' }],
          nested: { first: { icon: 'icon:nested' } },
          either: 'icon:either',
        },
      });

      const result = await validateAppDefinition(app, () => [iconBlock]);

      expect(result.errors).toStrictEqual([
        new ValidationError(
          'references the unknown icon key “missing”',
          'icon:missing',
          undefined,
          ['pages', 0, 'blocks', 0, 'parameters', 'icon'],
        ),
        new ValidationError('references the unknown icon key “other”', 'icon:other', undefined, [
          'pages',
          0,
          'blocks',
          0,
          'parameters',
          'buttons',
          1,
          'icon',
        ]),
        new ValidationError('references the unknown icon key “nested”', 'icon:nested', undefined, [
          'pages',
          0,
          'blocks',
          0,
          'parameters',
          'nested',
          'first',
          'icon',
        ]),
        new ValidationError('references the unknown icon key “either”', 'icon:either', undefined, [
          'pages',
          0,
          'blocks',
          0,
          'parameters',
          'either',
        ]),
      ]);
    });

    it('should report block parameters with invalid icon syntax', async () => {
      const app = createTestApp();
      (app.pages[0] as BasicPageDefinition).blocks.push({
        type: 'test',
        version: '1.2.3',
        parameters: { icon: 'asset:dossier' },
      });

      const result = await validateAppDefinition(app, () => [iconBlock]);

      expect(result.errors).toStrictEqual([
        new ValidationError('does not conform to the "icon" format', 'asset:dossier', undefined, [
          'pages',
          0,
          'blocks',
          0,
          'parameters',
          'icon',
        ]),
      ]);
    });

    it('should check block icons in tabs and flow steps', async () => {
      const app = createTestApp();
      (app.pages[2] as TabsPageDefinition).tabs![0].blocks.push({
        type: 'test',
        version: '1.2.3',
        parameters: { icon: 'icon:missing' },
      });

      const result = await validateAppDefinition(app, () => [iconBlock]);

      expect(result.errors).toStrictEqual([
        new ValidationError(
          'references the unknown icon key “missing”',
          'icon:missing',
          undefined,
          ['pages', 2, 'tabs', 0, 'blocks', 0, 'parameters', 'icon'],
        ),
      ]);
    });

    describe('overrides', () => {
      it('should report an icon listed under two entries', async () => {
        const app = createTestApp();
        app.icons = {
          add: { asset: 'plus-24', overrides: ['plus', 'circle-plus'] },
          create: { asset: 'plus-32', overrides: ['plus'] },
        };

        const result = await validateAppDefinition(app, () => []);

        expect(result.errors).toStrictEqual([
          new ValidationError('is already overridden by icons.add', 'plus', undefined, [
            'icons',
            'create',
            'overrides',
            0,
          ]),
        ]);
      });

      it('should report an icon listed twice under one entry once', async () => {
        const app = createTestApp();
        app.icons = { add: { asset: 'plus-24', overrides: ['plus', 'plus'] } };

        const schemaResult = new AppValidator().validateApp(app);
        const result = await validateAppDefinition(app, () => []);

        expect(schemaResult.errors).toContainEqual(
          expect.objectContaining({ path: ['icons', 'add', 'overrides'] }),
        );
        expect(result.errors).toStrictEqual([]);
      });

      it('should not require the asset of an overriding entry to exist', async () => {
        const app = createTestApp();
        app.icons = { add: { asset: 'not-uploaded', overrides: ['plus'] } };

        const result = await validateAppDefinition(app, () => []);

        expect(result.errors).toStrictEqual([]);
      });

      it('should accept a key named after a Font Awesome icon', async () => {
        const app = createTestApp();
        app.icons = { plus: { asset: 'plus-24' } };

        const result = await validateAppDefinition(app, () => []);

        expect(result.errors).toStrictEqual([]);
      });
    });
  });

  it.each(['resend-banner', 'bottom-navigation'])(
    'should accept the %s grid area on a page layout without any app setting',
    async (area) => {
      const app = createTestApp();
      Object.assign(app.pages[0], {
        layout: {
          mobile: { layout: { columns: 1, template: [area, 'main'] } },
        } as PageLayoutDefinition,
      });

      const result = await validateAppDefinition(app, () => []);

      expect(result.valid).toBe(true);
      expect(result.errors).toStrictEqual([]);
    },
  );

  it.each(['resend-banner', 'bottom-navigation'])(
    'should reject the %s grid area a smaller breakpoint does not render',
    async (area) => {
      const app = createTestApp();
      const layout = {
        mobile: { layout: { columns: 1, template: ['main'] } },
        desktop: { layout: { columns: 2, template: [`${area} ${area}`, 'main aside'] } },
      } as PageLayoutDefinition;
      Object.assign(app.pages[0], { layout });

      const result = await validateAppDefinition(app, () => []);

      expect(result.errors).toContainEqual(
        new ValidationError(
          `the '${area}' grid area is missing from the grid rendered on mobile, tablet`,
          layout,
          undefined,
          ['pages', 0],
        ),
      );
    },
  );

  it.each(['resend-banner', 'bottom-navigation'])(
    'should reject the %s grid area that only some tabs define',
    async (area) => {
      const app = createTestApp();
      const tabsPage = app.pages[2] as TabsPageDefinition;
      tabsPage.tabs!.push({ name: 'Tab B', blocks: [] });
      Object.assign(tabsPage.tabs![0], {
        layout: {
          mobile: { layout: { columns: 1, template: [area, 'main'] } },
        } as PageLayoutDefinition,
      });

      const result = await validateAppDefinition(app, () => []);

      expect(result.errors).toContainEqual(
        new ValidationError(
          `the '${area}' grid area must be defined by every sub page of this page or by none`,
          tabsPage.tabs![1],
          undefined,
          ['pages', 2, 'tabs', 1],
        ),
      );
    },
  );

  describe('resource change events', () => {
    async function eventErrors(
      events: BlockDefinition['events'],
    ): Promise<[message: string, path: string][]> {
      const app = createTestApp();
      (app.pages[0] as BasicPageDefinition).blocks.push({ type: 'test', version: '1.2.3', events });
      const { errors } = await validateAppDefinition(app, () => [
        {
          name: '@appsemble/test',
          version: '1.2.3',
          files: [],
          languages: [],
          events: { emit: { $any: {} }, listen: { $any: {} } },
        },
      ]);
      return errors.map(({ message, path }) => [message, path.join('.')]);
    }

    it('should allow to listen without an emitter', async () => {
      const errors = await eventErrors({ listen: { refresh: 'resource:person:changed' } });
      expect(errors).toStrictEqual([]);
    });

    it('should not allow to listen for an unknown resource', async () => {
      const errors = await eventErrors({ listen: { refresh: 'resource:animal:changed' } });
      expect(errors).toStrictEqual([
        ['refers to a resource that doesn’t exist', 'pages.0.blocks.0.events.listen.refresh'],
      ]);
    });

    it('should not allow a block to emit the event', async () => {
      const errors = await eventErrors({ emit: { data: 'resource:person:changed' } });
      expect(errors).toStrictEqual([
        [
          'is emitted by the app itself, and can’t be emitted by a block',
          'pages.0.blocks.0.events.emit.data',
        ],
      ]);
    });
  });

  describe('offline resources', () => {
    async function offlineErrors(
      change: (app: AppDefinition, note: ResourceDefinition) => void,
    ): Promise<[message: string, path: string][]> {
      const app = createTestApp();
      delete app.security;
      const note: ResourceDefinition = {
        offline: true,
        schema: { type: 'object', properties: { title: { type: 'string' } } },
      };
      app.resources!.note = note;
      change(app, note);
      const { errors } = await validateAppDefinition(app, () => []);
      return errors.map(({ message, path }) => [message, path.join('.')]);
    }

    function setAction(app: AppDefinition, action: Record<string, unknown>): void {
      Object.assign(app.pages[0], { actions: { onLoad: action } });
    }

    it.each(['query', 'get', 'count', 'create', 'patch', 'update', 'delete'])(
      'should allow a resource.%s action without a security definition',
      async (action) => {
        const errors = await offlineErrors((app) =>
          setAction(app, { type: `resource.${action}`, resource: 'note' }),
        );
        expect(errors).toStrictEqual([]);
      },
    );

    it('should allow a default query', async () => {
      const errors = await offlineErrors((app, note) => {
        Object.assign(note, { query: { query: { 'object.from': { $orderby: 'title' } } } });
      });
      expect(errors).toStrictEqual([]);
    });

    it('should not allow an app with a security definition', async () => {
      const errors = await offlineErrors((app) => {
        Object.assign(app, { security: createTestApp().security });
      });
      expect(errors).toStrictEqual([
        ['is not supported in an app with a security definition', 'resources.note.offline'],
      ]);
    });

    it.each<[string, Partial<ResourceDefinition>]>([
      ['url', { url: 'https://example.com' }],
      ['id', { id: 'key' }],
      ['create.method', { create: { method: 'PUT' } }],
      ['get.url', { get: { url: 'https://example.com' } }],
      ['update.hooks', { update: { hooks: { notification: { subscribe: 'all' } } } }],
      ['views', { views: { short: { remap: { root: null } } } }],
      ['positioning', { positioning: true }],
      ['history', { history: true }],
      ['expires', { expires: '1d' }],
      ['unique', { unique: ['title'] }],
      ['clonable', { clonable: true }],
    ])('should not allow %s in the definition', async (path, options) => {
      const errors = await offlineErrors((app, note) => Object.assign(note, options));
      expect(errors).toStrictEqual([
        ['is not supported for an offline resource', `resources.note.${path}`],
      ]);
    });

    it('should not allow assets, also in nested properties', async () => {
      const errors = await offlineErrors((app, note) => {
        Object.assign(note.schema.properties!, {
          photos: { type: 'array', items: { type: 'string', format: 'binary' } },
        });
      });
      expect(errors).toStrictEqual([
        [
          'is not supported for an offline resource',
          'resources.note.schema.properties.photos.items.format',
        ],
      ]);
    });

    it('should allow ordinary JSON data containing binary as a format value', async () => {
      const errors = await offlineErrors((app, note) => {
        Object.assign(note.schema.properties!, {
          value: {
            type: 'object',
            additionalProperties: false,
            properties: { format: { type: 'string' } },
            default: { format: 'binary' },
            examples: [{ format: 'binary' }],
          },
        });
      });
      expect(errors).toStrictEqual([]);
    });

    it('should not allow references in either direction', async () => {
      const errors = await offlineErrors((app, note) => {
        const { person } = app.resources!;
        Object.assign(note.schema.properties!, { person: { type: 'integer' } });
        Object.assign(note, { references: { person: { resource: 'person' } } });
        Object.assign(person.schema.properties!, { note: { type: 'integer' } });
        Object.assign(person, { references: { note: { resource: 'note' } } });
        Object.assign(app, {
          members: {
            properties: { note: { schema: { type: 'integer' }, reference: { resource: 'note' } } },
          },
        });
      });
      expect(errors).toStrictEqual([
        [
          'is an offline resource, which can’t be referenced',
          'resources.person.references.note.resource',
        ],
        ['is not supported for an offline resource', 'resources.note.references'],
        [
          'is an offline resource, which can’t be referenced',
          'members.properties.note.reference.resource',
        ],
      ]);
    });

    it.each([
      'resource.delete.all',
      'resource.delete.bulk',
      'resource.history.get',
      'resource.subscription.subscribe',
      'resource.update.group',
      'resource.update.positions',
    ])('should not allow a %s action', async (type) => {
      const errors = await offlineErrors((app) => setAction(app, { type, resource: 'note' }));
      expect(errors).toStrictEqual([
        ['is not supported for an offline resource', 'pages.0.actions.onLoad.type'],
      ]);
    });

    it.each(['selectedGroupId', 'view'])('should not allow an action with %s', async (option) => {
      const errors = await offlineErrors((app) =>
        setAction(app, { type: 'resource.query', resource: 'note', [option]: 'a' }),
      );
      expect(errors).toStrictEqual([
        ['is not supported for an offline resource', `pages.0.actions.onLoad.${option}`],
      ]);
    });

    it('should not allow actions that run on the server', async () => {
      const action = { type: 'resource.create', resource: 'note' } as const;
      const errors = await offlineErrors((app) => {
        Object.assign(app, {
          cron: { daily: { schedule: '0 0 * * *', action } },
          webhooks: { add: { schema: { type: 'object' }, action } },
        });
      });
      expect(errors).toStrictEqual([
        [
          'refers to an offline resource, which doesn’t exist on the server',
          'cron.daily.action.resource',
        ],
        [
          'refers to an offline resource, which doesn’t exist on the server',
          'webhooks.add.action.resource',
        ],
      ]);
    });
  });

  describe('built-in page grid layouts', () => {
    function createAppWithBuiltinPages(builtinPages: BuiltinPagesLayoutDefinition): AppDefinition {
      const app = createTestApp();
      app.layout = { builtinPages };
      return app;
    }

    async function builtinPageErrors(
      builtinPages: BuiltinPagesLayoutDefinition,
    ): Promise<ValidationError[]> {
      const result = await validateAppDefinition(createAppWithBuiltinPages(builtinPages), () => []);
      return result.errors.filter((error) => error.path.includes('builtinPages'));
    }

    it('should accept a layout that only defines the desktop grid', async () => {
      expect(
        await builtinPageErrors({
          desktop: {
            layout: { columns: 4, template: ['. title title .', '. content content .'] },
          },
        } as BuiltinPagesLayoutDefinition),
      ).toStrictEqual([]);
    });

    it('should accept a content only layout', async () => {
      expect(
        await builtinPageErrors({
          mobile: {
            layout: { columns: 1, template: ['content'] },
            spacing: { unit: '1rem', gap: 1, padding: 1 },
          },
          desktop: { layout: { columns: 3, template: ['. content .'] } },
        } as BuiltinPagesLayoutDefinition),
      ).toStrictEqual([]);
    });

    it('should accept a device that only overrides the spacing', async () => {
      expect(
        await builtinPageErrors({
          mobile: { layout: { columns: 1, template: ['title', 'content'] } },
          desktop: { spacing: { unit: '2rem', gap: 1, padding: 2 } },
        } as BuiltinPagesLayoutDefinition),
      ).toStrictEqual([]);
    });

    it('should accept a device layout that only defines the columns', async () => {
      expect(
        await builtinPageErrors({
          mobile: { layout: { columns: 1 } },
        } as BuiltinPagesLayoutDefinition),
      ).toStrictEqual([]);
    });

    it('should reject an unknown grid area', async () => {
      const builtinPages = {
        mobile: { layout: { columns: 2, template: ['title actions', 'content content'] } },
      } as BuiltinPagesLayoutDefinition;

      expect(await builtinPageErrors(builtinPages)).toContainEqual(
        new ValidationError(
          "unknown built-in page grid area 'actions'",
          'title actions',
          undefined,
          ['layout', 'builtinPages', 'mobile', 'layout', 'template', 0],
        ),
      );
    });

    it('should reject a template row that does not match the column count', async () => {
      const builtinPages = {
        mobile: { layout: { columns: 2, template: ['title', 'content'] } },
      } as BuiltinPagesLayoutDefinition;

      expect(await builtinPageErrors(builtinPages)).toContainEqual(
        new ValidationError(
          'template needs to be the same length as number of columns',
          builtinPages.mobile!.layout!.template,
          undefined,
          ['layout', 'builtinPages', 'mobile', 'layout', 'template'],
        ),
      );
    });

    it('should reject an area that is not rectangular', async () => {
      const builtinPages = {
        mobile: { layout: { columns: 2, template: ['title content', 'content content'] } },
      } as BuiltinPagesLayoutDefinition;

      expect(await builtinPageErrors(builtinPages)).toContainEqual(
        new ValidationError(
          "grid area 'content' does not form a single contiguous rectangle",
          builtinPages.mobile!.layout!.template,
          undefined,
          ['layout', 'builtinPages', 'mobile', 'layout', 'template'],
        ),
      );
    });

    it('should reject a row that places the content before the title', async () => {
      const builtinPages = {
        mobile: { layout: { columns: 2, template: ['content title'] } },
      } as BuiltinPagesLayoutDefinition;

      expect(await builtinPageErrors(builtinPages)).toContainEqual(
        new ValidationError(
          'built-in page grid areas must follow the accessible order: title, content',
          builtinPages.mobile!.layout!.template,
          undefined,
          ['layout', 'builtinPages', 'mobile', 'layout', 'template'],
        ),
      );
    });

    it('should reject a title row below the content', async () => {
      const builtinPages = {
        mobile: { layout: { columns: 1, template: ['content', 'title'] } },
      } as BuiltinPagesLayoutDefinition;

      expect(await builtinPageErrors(builtinPages)).toContainEqual(
        new ValidationError(
          'built-in page grid areas must follow the accessible order: title, content',
          builtinPages.mobile!.layout!.template,
          undefined,
          ['layout', 'builtinPages', 'mobile', 'layout', 'template'],
        ),
      );
    });

    it('should reject a breakpoint that renders no content', async () => {
      const builtinPages = {
        mobile: { layout: { columns: 1, template: ['content'] } },
        tablet: { layout: { columns: 1, template: ['title'] } },
      } as BuiltinPagesLayoutDefinition;

      expect(await builtinPageErrors(builtinPages)).toContainEqual(
        new ValidationError(
          "the 'content' grid area is missing from the grid rendered on tablet, desktop",
          builtinPages,
          undefined,
          ['layout', 'builtinPages'],
        ),
      );
    });

    it('should accept a layout that places the banner and the bottom navigation', async () => {
      expect(
        await builtinPageErrors({
          mobile: {
            layout: {
              columns: 1,
              template: ['resend-banner', 'title', 'content', 'bottom-navigation'],
            },
          },
        } as BuiltinPagesLayoutDefinition),
      ).toStrictEqual([]);
    });

    it('should reject a bottom navigation row above the content', async () => {
      const builtinPages = {
        mobile: { layout: { columns: 1, template: ['bottom-navigation', 'content'] } },
      } as BuiltinPagesLayoutDefinition;

      expect(await builtinPageErrors(builtinPages)).toContainEqual(
        new ValidationError(
          'built-in page grid areas must follow the accessible order: content, bottom-navigation',
          builtinPages.mobile!.layout!.template,
          undefined,
          ['layout', 'builtinPages', 'mobile', 'layout', 'template'],
        ),
      );
    });

    it('should reject a banner that is missing from the smaller breakpoints', async () => {
      const builtinPages = {
        mobile: { layout: { columns: 1, template: ['content'] } },
        desktop: { layout: { columns: 1, template: ['resend-banner', 'content'] } },
      } as BuiltinPagesLayoutDefinition;

      expect(await builtinPageErrors(builtinPages)).toContainEqual(
        new ValidationError(
          "the 'resend-banner' grid area is missing from the grid rendered on mobile, tablet",
          builtinPages,
          undefined,
          ['layout', 'builtinPages'],
        ),
      );
    });

    it('should reject a title that is missing from the smaller breakpoints', async () => {
      const builtinPages = {
        mobile: { layout: { columns: 1, template: ['content'] } },
        desktop: { layout: { columns: 1, template: ['title', 'content'] } },
      } as BuiltinPagesLayoutDefinition;

      expect(await builtinPageErrors(builtinPages)).toContainEqual(
        new ValidationError(
          "the 'title' grid area is missing from the grid rendered on mobile, tablet",
          builtinPages,
          undefined,
          ['layout', 'builtinPages'],
        ),
      );
    });
  });
});
