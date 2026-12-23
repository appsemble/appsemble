// @vitest-environment jsdom

import { EventEmitter } from 'node:events';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { createEvents, getDefaultBootstrapParams } from '@appsemble/block-interaction-tests';
import { type BootstrapParams } from '@appsemble/sdk';
import { noop } from '@appsemble/utils';
import { fireEvent, within } from '@testing-library/preact';
import { userEvent } from '@testing-library/user-event';
import { render } from 'preact';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { type Field, type Values } from '../block.js';
import messages from '../i18n/en.json' with { type: 'json' };

const sdk = vi.hoisted(() => ({
  bootstrap: vi.fn(),
}));

vi.mock('@appsemble/sdk', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@appsemble/sdk')>()),
  bootstrap: sdk.bootstrap,
}));

await import('./index.js');

// Jsdom doesn’t implement scrolling.
Element.prototype.scrollIntoView = () => null;

// Jsdom implements no layout, so the text in a range has no boxes.
Range.prototype.getClientRects = () => document.createElement('div').getClientRects();
Range.prototype.getBoundingClientRect = () => new DOMRect();

const mount = sdk.bootstrap.mock.calls[0][0] as (params: BootstrapParams) => Promise<void>;
const containers = new Set<HTMLElement>();

function getInputByLabel(container: HTMLElement, label: string): HTMLInputElement {
  const labelElement = Array.from(container.querySelectorAll('label')).find((element) =>
    element.textContent?.startsWith(label),
  );
  const id = labelElement?.getAttribute('for');

  if (!id) {
    throw new Error(`Could not find input label: ${label}`);
  }

  return container.querySelector(`input[id="${id}"]`) as HTMLInputElement;
}

async function waitFor(assertion: () => void): Promise<void> {
  // The markdown editor is loaded lazily, which can take a while on a loaded CI runner.
  const end = Date.now() + 10_000;

  for (;;) {
    try {
      assertion();
      return;
    } catch (error: unknown) {
      if (Date.now() > end) {
        throw error;
      }
      await new Promise((resolve) => {
        setTimeout(resolve, 10);
      });
    }
  }
}

afterEach(() => {
  for (const container of containers) {
    render(null, container);
  }
  containers.clear();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it('should wait for pending validation actions before submitting', async () => {
  let resolveValidation!: (value: unknown) => void;
  const validatePostcode = vi.fn(
    () =>
      new Promise((resolve) => {
        resolveValidation = resolve;
      }),
  );
  const onSubmit = vi.fn();
  const container = document.createElement('div');
  const params = {
    ...getDefaultBootstrapParams(),
    actions: {
      onLoad: Object.assign(vi.fn(), { type: 'noop' }),
      onSubmit,
      validatePostcode,
    },
    events: {
      emit: { change: vi.fn() },
      on: {
        data: vi.fn(() => false),
        fields: vi.fn(() => false),
        submit: vi.fn(() => false),
      },
      off: { fields: vi.fn(), submit: vi.fn() },
    },
    shadowRoot: container,
    parameters: {
      fields: [
        {
          label: 'Postcode',
          name: 'postcode',
          requirements: [{ required: true }],
          type: 'string',
        },
        {
          label: 'House number',
          name: 'houseNumber',
          requirements: [{ required: true }],
          type: 'string',
        },
      ],
      requirements: [{ action: 'validatePostcode', isValid: ['postcode', 'houseNumber'] }],
      skipInitialLoad: true,
      startDisabled: true,
    },
  } as unknown as BootstrapParams;

  await mount(params);

  const postcode = getInputByLabel(container, 'Postcode');
  const houseNumber = getInputByLabel(container, 'House number');
  const submit = container.querySelector('button[type=submit]') as HTMLButtonElement;

  postcode.value = '6131 LB';
  postcode.dispatchEvent(new InputEvent('input', { bubbles: true }));
  houseNumber.value = '1';
  houseNumber.dispatchEvent(new InputEvent('input', { bubbles: true }));

  await waitFor(() =>
    expect(validatePostcode).toHaveBeenCalledWith({ houseNumber: '1', postcode: '6131 LB' }),
  );
  expect(submit).toHaveProperty('disabled', true);

  const form = submit.closest('form') as HTMLFormElement;

  form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  expect(onSubmit).not.toHaveBeenCalled();

  resolveValidation({ address: 'Main Street 1, 6131 LB City' });

  await waitFor(() => expect(submit).toHaveProperty('disabled', false));

  form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

  await waitFor(() =>
    expect(onSubmit).toHaveBeenCalledWith({
      $thumbnails: [],
      address: 'Main Street 1, 6131 LB City',
      houseNumber: '1',
      postcode: '6131 LB',
    }),
  );
});

it('should load the markdown editor when a markdown field is rendered', async () => {
  const container = document.createElement('div');
  const defaultParams = getDefaultBootstrapParams();
  const params = {
    ...defaultParams,
    actions: {
      onLoad: Object.assign(vi.fn(), { type: 'noop' }),
      onSubmit: vi.fn(),
    },
    events: {
      emit: { change: vi.fn() },
      on: {
        data: vi.fn(() => false),
        fields: vi.fn(() => false),
        submit: vi.fn(() => false),
      },
      off: { fields: vi.fn(), submit: vi.fn() },
    },
    shadowRoot: container,
    parameters: {
      fields: [{ label: 'Description', name: 'description', type: 'markdown' }],
      skipInitialLoad: true,
    },
    utils: {
      ...defaultParams.utils,
      formatMessage: (message: keyof typeof messages) => messages[message],
    },
  } as unknown as BootstrapParams;

  await mount(params);

  await waitFor(() =>
    expect(
      Array.from(container.querySelectorAll('button')).find((button) => button.title === 'Bold'),
    ).toBeInstanceOf(HTMLButtonElement),
  );
});

it('should emit an edit made right before the user leaves the page', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  // eslint-disable-next-line unicorn/prefer-event-target
  const emitter = new EventEmitter();
  const changes: { values: Values; lastChanged: string | null }[] = [];
  emitter.on('changed', (change) => changes.push(change));
  await mount({
    ...getDefaultBootstrapParams(),
    actions: { onLoad: Object.assign(() => Promise.resolve(), { type: 'noop' }) },
    events: createEvents(
      emitter,
      Promise.resolve(),
      { emit: { change: {} }, listen: { data: {}, fields: {}, submit: {} } },
      { emit: { change: 'changed' } },
    ),
    shadowRoot: container,
    parameters: {
      fields: [{ label: 'Name', name: 'name', type: 'string' }],
      skipInitialLoad: true,
    },
  } as unknown as BootstrapParams);

  const input = getInputByLabel(container, 'Name');
  input.value = 'Bedroom';
  input.dispatchEvent(new InputEvent('input', { bubbles: true }));
  // The app stops the events of a block once the user leaves its page, which can be the next task.
  await new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

  expect(changes.at(-1)).toStrictEqual({ values: { name: 'Bedroom' }, lastChanged: 'name' });
});

describe('refreshing an autosaving form', () => {
  async function mountAutosaveForm(initialLoad?: Promise<Values | null>): Promise<{
    amount: HTMLInputElement;
    container: HTMLElement;
    emitter: EventEmitter;
    loads: PromiseWithResolvers<Values | null>[];
    name: HTMLInputElement;
    saves: PromiseWithResolvers<unknown>[];
  }> {
    const container = document.createElement('div');
    document.body.append(container);
    containers.add(container);
    // eslint-disable-next-line unicorn/prefer-event-target
    const emitter = new EventEmitter();
    const loads: PromiseWithResolvers<Values | null>[] = [];
    const saves: PromiseWithResolvers<unknown>[] = [];
    const onLoad = vi
      .fn(() => {
        const load = Promise.withResolvers<Values | null>();
        loads.push(load);
        return load.promise;
      })
      .mockImplementationOnce(() => initialLoad ?? Promise.resolve({ name: 'Milk', amount: '1' }));
    emitter.on('changed', (edit, error, completions: Promise<unknown>[] | undefined) => {
      if (edit.lastChanged && completions) {
        const save = Promise.withResolvers<unknown>();
        saves.push(save);
        completions.push(save.promise);
      }
    });
    emitter.on('changed', (edit, error, completions: Promise<unknown>[] | undefined) => {
      if (edit.lastChanged && completions) {
        completions.push(Promise.resolve(true));
      }
    });
    await mount({
      ...getDefaultBootstrapParams(),
      ...(initialLoad && { data: { name: 'Milk', amount: '1' } }),
      actions: { onLoad: Object.assign(onLoad, { type: 'resource.get' }) },
      events: createEvents(
        emitter,
        Promise.resolve(),
        { emit: { change: {} }, listen: { data: {}, fields: {}, refresh: {}, submit: {} } },
        { emit: { change: 'changed' }, listen: { refresh: 'refresh' } },
      ),
      parameters: {
        fields: [
          { label: 'Name', name: 'name', type: 'string' },
          { label: 'Amount', name: 'amount', type: 'string' },
        ],
        hideSubmitButton: true,
      },
      shadowRoot: container,
    } as unknown as BootstrapParams);

    const name = getInputByLabel(container, 'Name');
    const amount = getInputByLabel(container, 'Amount');
    await waitFor(() => expect(name.value).toBe('Milk'));
    return { amount, container, emitter, loads, name, saves };
  }

  function change(input: HTMLInputElement, value: string): void {
    // Use the input event a user triggers when editing the field.
    fireEvent.input(input, { target: { value } });
  }

  it.each(['fails', 'returns no result'])(
    'should enable the form and keep initial values when its first load %s',
    async (outcome) => {
      const initialLoad = Promise.withResolvers<Values | null>();
      const { amount, container, name } = await mountAutosaveForm(initialLoad.promise);
      expect(name.disabled).toBe(true);

      if (outcome === 'fails') {
        initialLoad.reject(new Error('Read failed'));
      } else {
        initialLoad.resolve(null);
      }

      await waitFor(() => expect(name.disabled).toBe(false));
      expect(name.value).toBe('Milk');
      expect(amount.value).toBe('1');
      expect(
        Array.from(
          container.querySelectorAll('[role="alert"]'),
          (alert) => alert.textContent,
        ).includes('submitError'),
      ).toBe(outcome === 'fails');
    },
  );

  it.each(['fails', 'returns no result'])(
    'should keep current and pending values when a refresh %s',
    async (outcome) => {
      const { amount, container, emitter, loads, name, saves } = await mountAutosaveForm();
      change(name, 'Oat milk');
      await waitFor(() => expect(saves).toHaveLength(1));
      emitter.emit('refresh');
      await waitFor(() => expect(loads).toHaveLength(1));
      if (outcome === 'fails') {
        loads[0].reject(new Error('Read failed'));
      } else {
        loads[0].resolve(null);
      }
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });

      expect(name.value).toBe('Oat milk');
      expect(amount.value).toBe('1');
      expect(
        Array.from(
          container.querySelectorAll('[role="alert"]'),
          (alert) => alert.textContent,
        ).includes('submitError'),
      ).toBe(outcome === 'fails');

      emitter.emit('refresh');
      await waitFor(() => expect(loads).toHaveLength(2));
      loads[1].resolve({ name: 'Milk', amount: '2' });
      await waitFor(() => expect(amount.value).toBe('2'));
      expect(name.value).toBe('Oat milk');
    },
  );

  it('should show remote fields without discarding input that is still being saved', async () => {
    const { amount, emitter, loads, name, saves } = await mountAutosaveForm();
    change(name, 'Oat');
    change(name, 'Oat milk');
    await waitFor(() => expect(saves).toHaveLength(2));
    saves[0].resolve({ savedField: 'name' });
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });

    emitter.emit('refresh');
    await waitFor(() => expect(loads).toHaveLength(1));
    loads[0].resolve({ name: 'Oat', amount: '5' });
    await waitFor(() => expect(amount.value).toBe('5'));
    expect(name.value).toBe('Oat milk');

    saves[1].resolve({ savedField: 'name' });
    await waitFor(() => expect(loads).toHaveLength(2));
    loads[1].resolve({ name: 'Oat milk', amount: '6' });
    await waitFor(() => expect(amount.value).toBe('6'));
    expect(name.value).toBe('Oat milk');
  });

  it('should keep an edit that finishes while a read is pending, and ignore older reads', async () => {
    const { amount, emitter, loads, name, saves } = await mountAutosaveForm();
    emitter.emit('refresh');
    await waitFor(() => expect(loads).toHaveLength(1));
    change(name, 'Oat milk');
    await waitFor(() => expect(saves).toHaveLength(1));
    saves[0].resolve({ savedField: 'name' });
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    loads[0].resolve({ name: 'Milk', amount: '2' });

    await waitFor(() => expect(amount.value).toBe('2'));
    expect(name.value).toBe('Oat milk');
    await waitFor(() => expect(loads).toHaveLength(2));
    emitter.emit('refresh');
    await waitFor(() => expect(loads).toHaveLength(3));
    loads[2].resolve({ name: 'Oat milk', amount: '4' });
    await waitFor(() => expect(amount.value).toBe('4'));
    loads[1].resolve({ name: 'Oat milk', amount: '3' });
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    expect(amount.value).toBe('4');
  });

  it.each(['rejected', 'unacknowledged'])(
    'should preserve input after a save that is %s',
    async (failure) => {
      const { amount, container, emitter, loads, name, saves } = await mountAutosaveForm();
      change(name, 'Oat milk');
      await waitFor(() => expect(saves).toHaveLength(1));
      if (failure === 'rejected') {
        saves[0].reject(new Error('Save failed'));
      } else {
        saves[0].resolve(null);
      }
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
      await waitFor(() =>
        expect(
          Array.from(
            container.querySelectorAll('[role="alert"]'),
            (alert) => alert.textContent,
          ).includes('submitError'),
        ).toBe(failure === 'rejected'),
      );

      emitter.emit('refresh');
      await waitFor(() => expect(loads).toHaveLength(1));
      loads[0].resolve({ name: 'Milk', amount: '3' });
      await waitFor(() => expect(amount.value).toBe('3'));
      expect(name.value).toBe('Oat milk');

      change(name, 'Oat milk and cream');
      await waitFor(() => expect(saves).toHaveLength(2));
      saves[1].resolve({ savedField: 'name' });
      await waitFor(() => expect(loads).toHaveLength(2));
      loads[1].resolve({ name: 'Oat milk and cream', amount: '4' });
      await waitFor(() => expect(amount.value).toBe('4'));
      expect(name.value).toBe('Oat milk and cream');
    },
  );

  it('should preserve an edit without a saving action', async () => {
    const { amount, emitter, loads, name } = await mountAutosaveForm();
    emitter.removeAllListeners('changed');
    change(name, 'Oat milk');
    emitter.emit('refresh');
    await waitFor(() => expect(loads).toHaveLength(1));
    loads[0].resolve({ name: 'Milk', amount: '3' });
    await waitFor(() => expect(amount.value).toBe('3'));
    expect(name.value).toBe('Oat milk');
  });
});

it.each(['data', 'fields'] as const)(
  'should distinguish external %s updates from edits to a local time',
  async (eventName) => {
    const container = document.createElement('div');
    document.body.append(container);
    // eslint-disable-next-line unicorn/prefer-event-target
    const emitter = new EventEmitter();
    const changes: { values: Values; lastChanged: string | null }[] = [];
    const submissions: unknown[] = [];
    const fields: Field[] = [
      {
        defaultValue: '07:30',
        format: 'time',
        label: 'Wake time',
        name: 'wakeTime',
        requirements: [{ required: true }],
        type: 'string',
      },
    ];
    emitter.on('changed', (change) => changes.push(change));
    const params = {
      ...getDefaultBootstrapParams(),
      actions: {
        onLoad: Object.assign(() => Promise.resolve(), { type: 'noop' }),
        onSubmit(value: unknown): Promise<void> {
          submissions.push(value);
          return Promise.resolve();
        },
      },
      events: createEvents(
        emitter,
        Promise.resolve(),
        { emit: { change: {} }, listen: { data: {}, fields: {}, submit: {} } },
        { emit: { change: 'changed' }, listen: { [eventName]: 'populate' } },
      ),
      shadowRoot: container,
      parameters: { fields, skipInitialLoad: true },
    } as unknown as BootstrapParams;

    await mount(params);
    const input = getInputByLabel(container, 'Wake time');
    expect(input.value).toBe('07:30');
    input.value = '25:00';
    expect(input.value).toBe('');
    input.value = '06:45';
    input.dispatchEvent(new InputEvent('input', { bubbles: true }));
    await waitFor(() =>
      expect(changes.at(-1)).toStrictEqual({
        values: { wakeTime: '06:45' },
        lastChanged: 'wakeTime',
      }),
    );

    emitter.emit(
      'populate',
      eventName === 'data'
        ? { wakeTime: '08:15' }
        : { fields, initialValues: { wakeTime: '08:15' } },
    );
    await waitFor(() => {
      expect(input.value).toBe('08:15');
      expect(changes.at(-1)).toStrictEqual({ values: { wakeTime: '08:15' }, lastChanged: null });
    });

    input.value = '09:30';
    input.dispatchEvent(new InputEvent('input', { bubbles: true }));
    await waitFor(() =>
      expect(changes.at(-1)).toStrictEqual({
        values: { wakeTime: '09:30' },
        lastChanged: 'wakeTime',
      }),
    );
    input.form?.requestSubmit();
    await waitFor(() =>
      expect(submissions).toStrictEqual([{ $thumbnails: [], wakeTime: '09:30' }]),
    );
  },
);

it('should submit the markdown typed right before the submit', async () => {
  const onSubmit = vi.fn();
  const container = document.createElement('div');
  const params = {
    ...getDefaultBootstrapParams(),
    actions: {
      onLoad: Object.assign(vi.fn(), { type: 'noop' }),
      onSubmit,
    },
    events: {
      emit: { change: vi.fn() },
      on: {
        data: vi.fn(() => false),
        fields: vi.fn(() => false),
        submit: vi.fn(() => false),
      },
      off: { fields: vi.fn(), submit: vi.fn() },
    },
    shadowRoot: container,
    parameters: {
      fields: [
        {
          label: 'Description',
          name: 'description',
          requirements: [{ required: true }],
          type: 'markdown',
        },
      ],
      skipInitialLoad: true,
    },
  } as unknown as BootstrapParams;

  await mount(params);

  await waitFor(() =>
    expect(container.querySelector('.ProseMirror p')).toBeInstanceOf(HTMLParagraphElement),
  );
  const paragraph = container.querySelector('.ProseMirror p') as HTMLParagraphElement;

  // Type the way a browser does: change the editable DOM, which the editor observes.
  paragraph.textContent = 'A new product is available.';
  // One event loop turn: the editor reports the change and the form re-renders in that time.
  await new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

  const form = container.querySelector('form') as HTMLFormElement;
  form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

  await waitFor(() =>
    expect(onSubmit).toHaveBeenCalledWith({
      $thumbnails: [],
      description: expect.stringMatching(/^A new product is available\.\s*$/),
    }),
  );
});

it('should hide the error summary when hideErrorSummary is set', async () => {
  async function submitInvalidForm(parameters: Record<string, unknown>): Promise<HTMLElement> {
    const container = document.createElement('div');
    document.body.append(container);
    const defaultParams = getDefaultBootstrapParams();
    await mount({
      ...defaultParams,
      actions: {
        onLoad: Object.assign(vi.fn(), { type: 'noop' }),
        onSubmit: vi.fn(),
      },
      events: {
        emit: { change: vi.fn() },
        on: {
          data: vi.fn(() => false),
          fields: vi.fn(() => false),
          submit: vi.fn(() => false),
        },
        off: { fields: vi.fn(), submit: vi.fn() },
      },
      shadowRoot: container,
      parameters: {
        fields: [
          {
            label: 'Registration number',
            name: 'registrationNumber',
            requirements: [
              { regex: '^\\d{9}$', errorMessage: 'This registration number is not valid' },
            ],
            type: 'string',
          },
        ],
        skipInitialLoad: true,
        ...parameters,
      },
      utils: {
        ...defaultParams.utils,
        formatMessage: (message: keyof typeof messages) => messages[message],
      },
    } as unknown as BootstrapParams);

    const input = getInputByLabel(container, 'Registration number');
    input.value = '123';
    input.dispatchEvent(new InputEvent('input', { bubbles: true }));
    await waitFor(() =>
      expect(container.textContent).toContain('This registration number is not valid'),
    );
    input.form?.requestSubmit();

    const submit = container.querySelector('button[type=submit]') as HTMLButtonElement;
    await waitFor(() => expect(submit).toHaveProperty('disabled', true));
    return container;
  }

  const withSummary = await submitInvalidForm({});
  expect(withSummary.textContent).toContain('Please fix the following errors:');

  const withNonMatchingRemapper = await submitInvalidForm({
    hideErrorSummary: { equals: [{ prop: 'registrationNumber' }, '456'] },
  });
  expect(withNonMatchingRemapper.textContent).toContain('Please fix the following errors:');

  const withoutSummary = await submitInvalidForm({
    hideErrorSummary: { equals: [{ prop: 'registrationNumber' }, '123'] },
  });
  expect(withoutSummary.textContent).not.toContain('Please fix the following errors:');
  expect(withoutSummary.textContent).toContain('This registration number is not valid');
});

it('should show the errors of untouched fields after submitting', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const defaultParams = getDefaultBootstrapParams();
  await mount({
    ...defaultParams,
    actions: {
      onLoad: Object.assign(vi.fn(), { type: 'noop' }),
      onSubmit: vi.fn(),
    },
    events: {
      emit: { change: vi.fn() },
      on: {
        data: vi.fn(() => false),
        fields: vi.fn(() => false),
        submit: vi.fn(() => false),
      },
      off: { fields: vi.fn(), submit: vi.fn() },
    },
    shadowRoot: container,
    parameters: {
      fields: [
        {
          label: 'Name',
          name: 'name',
          requirements: [{ required: true, errorMessage: 'Name is required' }],
          type: 'string',
        },
        {
          fields: [
            {
              label: 'City',
              name: 'city',
              requirements: [{ required: true, errorMessage: 'City is required' }],
              type: 'string',
            },
          ],
          label: 'Address',
          name: 'address',
          type: 'fieldset',
        },
      ],
      hideErrorSummary: true,
      skipInitialLoad: true,
    },
    utils: {
      ...defaultParams.utils,
      formatMessage: (message: keyof typeof messages) => messages[message],
    },
  } as unknown as BootstrapParams);

  const submit = container.querySelector('button[type=submit]') as HTMLButtonElement;
  await waitFor(() => expect(submit).toHaveProperty('disabled', false));
  expect(container.textContent).not.toContain('Name is required');

  submit.form?.requestSubmit();

  await waitFor(() => {
    expect(container.textContent).toContain('Name is required');
    expect(container.textContent).toContain('City is required');
  });
  expect(container.textContent).not.toContain('Please fix the following errors:');
});

it('should name the invalid fields in the alert after a failed submit', async () => {
  const container = document.createElement('div');
  const params = {
    ...getDefaultBootstrapParams(),
    actions: {
      onLoad: Object.assign(vi.fn(), { type: 'noop' }),
      onSubmit: vi.fn(),
    },
    events: {
      emit: { change: vi.fn() },
      on: {
        data: vi.fn(() => false),
        fields: vi.fn(() => false),
        submit: vi.fn(() => false),
      },
      off: { fields: vi.fn(), submit: vi.fn() },
    },
    shadowRoot: container,
    parameters: {
      fields: [
        {
          label: 'Name',
          name: 'name',
          requirements: [{ required: true, errorMessage: 'Name is required' }],
          type: 'string',
        },
      ],
      skipInitialLoad: true,
    },
  } as unknown as BootstrapParams;

  await mount(params);

  const submit = container.querySelector('button[type=submit]') as HTMLButtonElement;
  await waitFor(() => expect(submit).toHaveProperty('disabled', false));
  submit.closest('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

  await waitFor(() =>
    expect(
      Array.from(container.querySelectorAll('[role="alert"]'), (alert) => alert.textContent),
    ).toContainEqual(expect.stringContaining('Name: Name is required')),
  );
});

it.each([
  { loaded: { name: 'Ada' }, shown: 'Ada' },
  { loaded: undefined, shown: '' },
])(
  'should disable the fields until the onLoad action resolves with $loaded',
  async ({ loaded, shown }) => {
    let resolveLoad!: (value: unknown) => void;
    const container = document.createElement('div');
    await mount({
      ...getDefaultBootstrapParams(),
      actions: {
        onLoad: Object.assign(
          () =>
            new Promise((resolve) => {
              resolveLoad = resolve;
            }),
          { type: 'resource.get' },
        ),
        onSubmit: vi.fn(),
      },
      events: {
        emit: { change: vi.fn() },
        on: {
          data: vi.fn(() => false),
          fields: vi.fn(() => false),
          submit: vi.fn(() => false),
        },
        off: { fields: vi.fn(), submit: vi.fn() },
      },
      shadowRoot: container,
      parameters: {
        fields: [{ label: 'Name', name: 'name', type: 'string' }],
      },
    } as unknown as BootstrapParams);

    const input = getInputByLabel(container, 'Name');
    expect(input).toHaveProperty('disabled', true);

    resolveLoad(loaded);

    await waitFor(() => expect(input).toHaveProperty('disabled', false));
    expect(input.value).toBe(shown);
  },
);

it('should keep the date picker open when another field changes', async () => {
  // The date picker names weekdays and months in the document language.
  document.documentElement.lang = 'en';
  const change = vi.fn();
  const container = document.createElement('div');
  await mount({
    ...getDefaultBootstrapParams(),
    actions: {
      onLoad: Object.assign(vi.fn(), { type: 'noop' }),
      onSubmit: vi.fn(),
    },
    events: {
      emit: { change },
      on: {
        data: vi.fn(() => false),
        fields: vi.fn(() => false),
        submit: vi.fn(() => false),
      },
      off: { fields: vi.fn(), submit: vi.fn() },
    },
    shadowRoot: container,
    parameters: {
      fields: [
        {
          label: 'Date',
          name: 'date',
          requirements: [{ saturday: false, sunday: false }],
          type: 'date',
        },
        { label: 'Name', name: 'name', type: 'string' },
      ],
      skipInitialLoad: true,
    },
  } as unknown as BootstrapParams);

  getInputByLabel(container, 'Date').click();
  await waitFor(() =>
    expect(container.querySelector('.flatpickr-calendar.open')).toBeInstanceOf(HTMLElement),
  );

  const name = getInputByLabel(container, 'Name');
  name.value = 'Ada';
  name.dispatchEvent(new InputEvent('input', { bubbles: true }));
  await waitFor(() =>
    expect(change).toHaveBeenLastCalledWith(expect.objectContaining({ lastChanged: 'name' })),
  );

  expect(container.querySelector('.flatpickr-calendar.open')).toBeInstanceOf(HTMLElement);
});

const fieldsWithHelp = [
  {
    help: 'Your full name',
    label: 'Name',
    name: 'name',
    requirements: [{ required: true, errorMessage: 'Name is required' }],
    type: 'string',
  },
  {
    help: 'Your favorite color',
    label: 'Color',
    name: 'color',
    options: [{ label: 'Red', value: 'red' }],
    requirements: [{ required: true, errorMessage: 'Color is required' }],
    type: 'radio',
  },
  {
    label: 'Products',
    name: 'products',
    requirements: [{ minItems: 1, errorMessage: 'Pick a product' }],
    selection: [{ id: 1, header: 'Apple' }],
    type: 'selection',
  },
];

async function mountForm(
  parameters: Record<string, unknown>,
  actions: Record<string, unknown> = {},
): Promise<HTMLElement> {
  const container = document.createElement('div');
  // Focus only moves to elements that are attached to the document.
  document.body.append(container);
  onTestFinished(() => container.remove());
  const defaultParams = getDefaultBootstrapParams();
  await mount({
    ...defaultParams,
    actions: {
      onLoad: Object.assign(vi.fn(), { type: 'noop' }),
      onSubmit: vi.fn(),
      ...actions,
    },
    events: {
      emit: { change: vi.fn() },
      on: {
        data: vi.fn(() => false),
        fields: vi.fn(() => false),
        submit: vi.fn(() => false),
      },
      off: { fields: vi.fn(), submit: vi.fn() },
    },
    shadowRoot: container,
    parameters: { skipInitialLoad: true, ...parameters },
    utils: {
      ...defaultParams.utils,
      addCleanup: onTestFinished,
      formatMessage: (message: keyof typeof messages, values: Record<string, unknown> = {}) =>
        messages[message].replaceAll(/{(\w+)}/g, (match, key: string) => String(values[key])),
    },
  } as unknown as BootstrapParams);
  return container;
}

async function submitForm(container: HTMLElement): Promise<void> {
  const submit = container.querySelector('button[type=submit]') as HTMLButtonElement;
  await waitFor(() => expect(submit).toHaveProperty('disabled', false));
  submit.form!.requestSubmit();
}

/**
 * Name the given elements in the order they appear in the document.
 *
 * @param elements The elements to order by their names.
 * @returns The names of the elements in document order.
 */
function documentOrder(elements: Record<string, Element>): string[] {
  return Object.entries(elements)
    .sort(([, a], [, b]) =>
      a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
    )
    .map(([name]) => name);
}

function getDescription(element: Element): string | undefined {
  return element
    .getAttribute('aria-describedby')
    ?.split(' ')
    .map((id) => element.ownerDocument.getElementById(id)?.textContent)
    .join(' ');
}

it('should render the help text and errors between the label and the input if helpPosition is above', async () => {
  const container = await mountForm({ fields: fieldsWithHelp, helpPosition: 'above' });
  const screen = within(container);
  await submitForm(container);
  await waitFor(() => screen.getByText('Pick a product'));

  const name = getInputByLabel(container, 'Name');
  expect(
    documentOrder({
      error: screen.getByText('Name is required'),
      help: screen.getByText('Your full name'),
      input: name,
      label: screen.getByText('Name'),
    }),
  ).toStrictEqual(['label', 'help', 'error', 'input']);
  expect(name.getAttribute('aria-invalid')).toBe('true');
  expect(getDescription(name)).toBe('Your full name Name is required');

  const red = screen.getByRole('radio', { name: 'Red' });
  expect(
    documentOrder({
      error: screen.getByText('Color is required'),
      input: red,
      label: screen.getByText('Color'),
    }),
  ).toStrictEqual(['label', 'error', 'input']);
  expect(red.getAttribute('aria-invalid')).toBe('true');
  expect(getDescription(red)).toBe('Color is required');

  expect(
    documentOrder({
      error: screen.getByText('Pick a product'),
      input: screen.getByRole('button', { name: 'Add' }),
      label: screen.getByText('Products'),
    }),
  ).toStrictEqual(['label', 'error', 'input']);
});

it('should render the help text and errors below the input by default', async () => {
  const container = await mountForm({ fields: fieldsWithHelp });
  const screen = within(container);
  expect(
    documentOrder({
      help: screen.getByText('Your full name'),
      input: getInputByLabel(container, 'Name'),
      label: screen.getByText('Name'),
    }),
  ).toStrictEqual(['label', 'input', 'help']);

  await submitForm(container);
  await waitFor(() => screen.getByText('Pick a product'));

  const name = getInputByLabel(container, 'Name');
  expect(
    documentOrder({
      error: screen.getByText('Name is required'),
      input: name,
      label: screen.getByText('Name'),
    }),
  ).toStrictEqual(['label', 'input', 'error']);
  expect(screen.queryByText('Your full name')).toBeNull();
  expect(getDescription(name)).toBe('Name is required');

  expect(
    documentOrder({
      error: screen.getByText('Color is required'),
      input: screen.getByRole('radio', { name: 'Red' }),
    }),
  ).toStrictEqual(['input', 'error']);
  expect(
    documentOrder({
      error: screen.getByText('Pick a product'),
      input: screen.getByRole('button', { name: 'Add' }),
    }),
  ).toStrictEqual(['input', 'error']);
});

it('should summarize only the first error above the submit button by default', async () => {
  const container = await mountForm({ fields: fieldsWithHelp });
  const screen = within(container);
  await submitForm(container);

  const summary = await vi.waitFor(() =>
    screen.getByText('Please fix the following errors:').closest('[role="alert"]')!,
  );
  expect(summary.textContent).toBe('Please fix the following errors:Name: Name is required');
  expect(
    documentOrder({
      products: screen.getByText('Products'),
      submit: screen.getByRole('button', { name: 'Submit' }),
      summary,
    }),
  ).toStrictEqual(['products', 'summary', 'submit']);
  expect(document.activeElement).not.toBe(summary);
});

it('should summarize every error at the top of the form if errorSummaryPosition is top', async () => {
  const container = await mountForm({
    errorSummaryPosition: 'top',
    fields: [
      {
        label: 'Email',
        name: 'email',
        requirements: [{ regex: '@', errorMessage: 'Email is invalid' }],
        type: 'string',
      },
      {
        label: 'Name',
        name: 'name',
        requirements: [{ required: true, errorMessage: 'Name is required' }],
        type: 'string',
      },
    ],
    title: 'Contact',
  });
  const screen = within(container);
  // The email only becomes invalid after the name, but the summary lists the errors in field order.
  const email = getInputByLabel(container, 'Email');
  email.value = 'ada';
  email.dispatchEvent(new InputEvent('input', { bubbles: true }));
  await waitFor(() => screen.getByText('Email is invalid'));

  await submitForm(container);

  const summary = await vi.waitFor(() =>
    screen.getByRole('region', { name: 'Please fix the following errors:' }),
  );
  expect(
    within(summary)
      .getAllByRole('listitem')
      .map((item) => item.textContent),
  ).toStrictEqual(['Email: Email is invalid', 'Name: Name is required']);
  expect(
    documentOrder({
      email,
      summary,
      title: screen.getByText('Contact'),
    }),
  ).toStrictEqual(['title', 'summary', 'email']);

  await userEvent.click(within(summary).getByRole('button', { name: 'Name: Name is required' }));
  expect(document.activeElement).toBe(getInputByLabel(container, 'Name'));
});

it('should scroll to and focus the error summary at the top after a failed submit', async () => {
  const scrollIntoView = vi.spyOn(Element.prototype, 'scrollIntoView');
  const container = await mountForm({ errorSummaryPosition: 'top', fields: fieldsWithHelp });
  const screen = within(container);
  await submitForm(container);

  const summary = await vi.waitFor(() =>
    screen.getByRole('region', { name: 'Please fix the following errors:' }),
  );
  await waitFor(() => expect(document.activeElement).toBe(summary));
  expect(scrollIntoView.mock.contexts).toStrictEqual([summary]);
});

/**
 * Tab through the document until focus wraps around.
 *
 * @returns The elements that received focus, in tab order.
 */
async function tabStops(): Promise<Element[]> {
  const stops: Element[] = [];
  await userEvent.tab();
  while (!stops.includes(document.activeElement!)) {
    stops.push(document.activeElement!);
    await userEvent.tab();
  }
  return stops;
}

/**
 * Apply the styles of the form block to the document.
 */
async function addFormStyles(): Promise<void> {
  const style = document.createElement('style');
  style.textContent = await readFile(join(import.meta.dirname, 'index.module.css'), 'utf8');
  document.head.append(style);
  onTestFinished(() => style.remove());
  // Jsdom drops a stylesheet it can't parse, such as one with nested rules.
  expect(style.sheet).not.toBeNull();
}

it('should let keyboard users reach the submit error to scroll it only while it is shown', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => null);
  await addFormStyles();
  const container = await mountForm(
    { fields: [{ label: 'Name', name: 'name', type: 'string' }] },
    { onSubmit: vi.fn().mockRejectedValue('The server is unavailable') },
  );
  const alert = within(container).getByRole('alert');

  expect(alert.textContent).toBe('');
  expect(getComputedStyle(alert).overflow).toBe('hidden');
  expect(await tabStops()).not.toContain(alert);

  await submitForm(container);

  // The alert stays in place, so assistive technology announces the error appearing in it.
  await waitFor(() => expect(alert.textContent).toBe('The server is unavailable'));
  expect(await tabStops()).toContain(alert);
});

it('should let keyboard users reach a requirement error to scroll it only while it is shown', async () => {
  const validateName = vi.fn().mockRejectedValueOnce(new Error('Taken')).mockResolvedValue({});
  await addFormStyles();
  const container = await mountForm(
    {
      fields: [{ label: 'Name', name: 'name', type: 'string' }],
      requirements: [{ action: 'validateName', isValid: ['name'] }],
    },
    { validateName },
  );
  const name = getInputByLabel(container, 'Name');

  await userEvent.type(name, 'A');
  const status = await vi.waitFor(() =>
    within(container).getByText(messages.formRequirementError).closest('[role="status"]')!,
  );
  expect(await tabStops()).toContain(status);

  await userEvent.type(name, 'B');
  await waitFor(() => expect(status.textContent).toBe(''));
  expect(getComputedStyle(status).overflow).toBe('hidden');
  expect(await tabStops()).not.toContain(status);
});

it('should set the autocomplete attribute of a password field, also while it is visible', async () => {
  const container = await mountForm({
    fields: [
      {
        autocomplete: 'current-password',
        format: 'password',
        label: 'Password',
        name: 'password',
        type: 'string',
      },
    ],
  });
  const password = getInputByLabel(container, 'Password');
  expect(password.type).toBe('password');
  expect(password.getAttribute('autocomplete')).toBe('current-password');

  const screen = within(container);
  await userEvent.click(screen.getByRole('button', { name: 'Show password' }));

  const visiblePassword = getInputByLabel(container, 'Password');
  expect(visiblePassword.type).toBe('text');
  expect(visiblePassword.getAttribute('autocomplete')).toBe('current-password');

  await userEvent.click(screen.getByRole('button', { name: 'Hide password' }));
  expect(getInputByLabel(container, 'Password').type).toBe('password');
});

it('should show and hide a password field that has a datalist', async () => {
  const container = await mountForm({
    fields: [
      {
        datalist: [{ value: 'correct horse battery staple' }],
        datalistEnabled: true,
        format: 'password',
        label: 'Password',
        name: 'password',
        type: 'string',
      },
    ],
  });
  const screen = within(container);
  expect(getInputByLabel(container, 'Password').type).toBe('password');

  await userEvent.click(screen.getByRole('button', { name: 'Show password' }));
  expect(getInputByLabel(container, 'Password').type).toBe('text');

  await userEvent.click(screen.getByRole('button', { name: 'Hide password' }));
  expect(getInputByLabel(container, 'Password').type).toBe('password');
});

it('should set the autocomplete attribute of string, multiline and number fields', async () => {
  const container = await mountForm({
    fields: [
      { autocomplete: 'email', format: 'email', label: 'Email', name: 'email', type: 'string' },
      {
        autocomplete: 'street-address',
        label: 'Address',
        multiline: true,
        name: 'address',
        type: 'string',
      },
      { autocomplete: 'bday-year', label: 'Birth year', name: 'year', type: 'integer' },
    ],
  });
  const screen = within(container);
  expect(getInputByLabel(container, 'Email').getAttribute('autocomplete')).toBe('email');
  expect(screen.getByRole('textbox', { name: /^Address/ }).getAttribute('autocomplete')).toBe(
    'street-address',
  );
  expect(getInputByLabel(container, 'Birth year').getAttribute('autocomplete')).toBe('bday-year');
});

it('should not set an autocomplete attribute if the field does not define one', async () => {
  const container = await mountForm({
    fields: [
      { format: 'email', label: 'Email', name: 'email', type: 'string' },
      { format: 'password', label: 'Password', name: 'password', type: 'string' },
      { label: 'Age', name: 'age', type: 'integer' },
    ],
  });
  expect(getInputByLabel(container, 'Email').hasAttribute('autocomplete')).toBe(false);
  expect(getInputByLabel(container, 'Password').hasAttribute('autocomplete')).toBe(false);
  expect(getInputByLabel(container, 'Age').hasAttribute('autocomplete')).toBe(false);
});

async function mountInlineSelection(disabled = false): Promise<HTMLElement> {
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe = noop;

      unobserve = noop;

      disconnect = noop;
    },
  );
  const container = document.createElement('div');
  const output = document.createElement('output');
  containers.add(container);
  output.setAttribute('aria-label', 'Saved selection');
  document.body.append(container);
  const params = getDefaultBootstrapParams();
  await mount({
    ...params,
    shadowRoot: container,
    parameters: {
      fields: [
        {
          name: 'sounds',
          type: 'selection',
          display: 'inline',
          label: 'Sounds',
          disableSearch: true,
          disabled,
          selection: [
            { id: 1, header: 'Rain' },
            { id: 2, header: 'Waves' },
            { id: 3, header: 'Wind' },
          ],
          requirements: [{ maxItems: 2 }],
        },
      ],
    },
    actions: {
      onLoad: Object.assign(noop, { type: 'noop' }),
      onSubmit({ sounds }: { sounds: { id: number }[] }) {
        output.textContent = sounds.map(({ id }) => id).join(', ');
      },
    },
    events: {
      emit: { change: noop },
      on: { data: () => false, fields: () => false, submit: () => false },
      off: { data: noop, fields: noop, submit: noop },
    },
  } as unknown as BootstrapParams);
  container.append(output);
  return container;
}

it('selects inline choices in the chosen order and removes them without opening a dialog', async () => {
  const container = await mountInlineSelection();
  const screen = within(container);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Waves' })).toBeDefined());
  screen.getByRole('button', { name: 'Waves' }).click();
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Waves', pressed: true })).toBeDefined(),
  );
  screen.getByRole('button', { name: 'Rain' }).click();
  await waitFor(() =>
    expect((screen.getByRole('button', { name: 'Wind' }) as HTMLButtonElement).disabled).toBe(true),
  );
  screen.getByRole('button', { name: 'submitLabel' }).click();
  await waitFor(() =>
    expect(screen.getByRole('status', { name: 'Saved selection' }).textContent).toBe('2, 1'),
  );
  expect(screen.queryByRole('dialog')).toBeNull();
  await waitFor(() =>
    expect((screen.getByRole('button', { name: 'Waves' }) as HTMLButtonElement).disabled).toBe(
      false,
    ),
  );
  screen.getByRole('button', { name: 'Waves' }).click();
  await waitFor(() =>
    expect((screen.getByRole('button', { name: 'Wind' }) as HTMLButtonElement).disabled).toBe(
      false,
    ),
  );
  screen.getByRole('button', { name: 'submitLabel' }).click();
  await waitFor(() =>
    expect(screen.getByRole('status', { name: 'Saved selection' }).textContent).toBe('1'),
  );
});

it('keeps inline choices disabled when the field is disabled', async () => {
  const screen = within(await mountInlineSelection(true));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Rain' })).toBeDefined());
  for (const name of ['Rain', 'Waves', 'Wind']) {
    expect((screen.getByRole('button', { name }) as HTMLButtonElement).disabled).toBe(true);
  }
});

async function mountExternalSubmit(disabled = false): Promise<{
  container: HTMLElement;
  saved: HTMLOutputElement;
  external: EventTarget;
}> {
  const container = document.createElement('div');
  const saved = document.createElement('output');
  const external = new EventTarget();
  const params = {
    ...getDefaultBootstrapParams(),
    actions: {
      onLoad: Object.assign(vi.fn(), { type: 'noop' }),
      onSubmit(data: { name: string }) {
        saved.textContent = `Saved ${data.name}`;
      },
    },
    events: {
      emit: { change: noop },
      on: {
        data: () => false,
        fields: () => false,
        submit(listener: EventListener) {
          external.addEventListener('submit', listener);
        },
      },
      off: {
        fields: noop,
        submit(listener: EventListener) {
          external.removeEventListener('submit', listener);
        },
      },
    },
    shadowRoot: container,
    parameters: {
      fields: [
        {
          name: 'name',
          label: 'Name',
          type: 'string',
          defaultValue: disabled ? 'Nursery' : '',
          requirements: [{ required: true }],
        },
      ],
      skipInitialLoad: true,
      hideSubmitButton: true,
      disabled,
    },
  } as unknown as BootstrapParams;
  await mount(params);
  return { container, saved, external };
}

it('should validate external submission and submit the current field values', async () => {
  const { container, saved, external } = await mountExternalSubmit();
  const name = getInputByLabel(container, 'Name');
  expect(container.querySelector('button[type=submit]')).toBeNull();
  external.dispatchEvent(new Event('submit'));
  await waitFor(() => expect(container.textContent).toContain('invalidLabel'));
  expect(saved.textContent).toBe('');

  name.value = 'Nursery';
  name.dispatchEvent(new InputEvent('input', { bubbles: true }));
  await waitFor(() => expect(container.textContent).not.toContain('invalidLabel'));
  external.dispatchEvent(new Event('submit'));
  await waitFor(() => expect(saved.textContent).toBe('Saved Nursery'));
});

it('should reject external submission while the form is disabled', async () => {
  const { container, saved, external } = await mountExternalSubmit(true);
  expect(getInputByLabel(container, 'Name').value).toBe('Nursery');
  external.dispatchEvent(new Event('submit'));
  expect(saved.textContent).toBe('');
});

it('should name a fieldset after its label and its remove buttons after the entry', async () => {
  const container = await mountForm({
    fields: [
      {
        fields: [{ label: 'Name', name: 'name', type: 'string' }],
        label: 'People',
        name: 'people',
        repeated: true,
        type: 'fieldset',
      },
    ],
  });
  const screen = within(container);

  await userEvent.click(screen.getByRole('button', { name: 'Add' }));

  const group = screen.getByRole('group', { name: /^People/ });
  expect(within(group).getByRole('button', { name: 'Remove entry 1' })).toBeDefined();
});

it('should expose whether the options of a filterable enum are expanded', async () => {
  const container = await mountForm({
    fields: [
      { enum: [{ value: 'red' }], filter: true, label: 'Color', name: 'color', type: 'enum' },
    ],
  });
  const screen = within(container);
  const combobox = screen.getByRole('combobox', { name: /^Color/, expanded: false });

  await waitFor(() => expect(combobox).toHaveProperty('disabled', false));
  await userEvent.click(combobox);

  expect(screen.getByRole('combobox', { expanded: true })).toBe(combobox);
  expect(screen.getByRole('option', { name: 'red', selected: false })).toBeDefined();
});

it('should label the markdown editor and file inputs by their field label', async () => {
  const container = await mountForm({
    fields: [
      { label: 'Description', name: 'description', type: 'markdown' },
      { emptyFileLabel: 'Upload photo', label: 'Photo', name: 'photo', type: 'file' },
    ],
  });
  const screen = within(container);

  await waitFor(() => expect(screen.getByRole('textbox', { name: /^Description/ })).toBeDefined());
  expect(screen.getByLabelText(/^Photo.*Upload photo$/)).toHaveProperty('type', 'file');
});

it('should open a selected image from a button named after the field', async () => {
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL(): string {
        return 'blob:photo';
      }

      static revokeObjectURL(): void {
        return undefined;
      }
    },
  );
  const container = await mountForm({ fields: [{ label: 'Photo', name: 'photo', type: 'file' }] });
  const screen = within(container);

  await userEvent.upload(
    screen.getByLabelText(/^Photo/),
    new File(['image'], 'photo.png', { type: 'image/png' }),
  );
  await userEvent.click(await screen.findByRole('button', { name: 'Photo' }));

  expect(within(screen.getByRole('dialog')).getByRole('img', { name: 'Photo' })).toBeDefined();
});

describe('existing file assets', () => {
  const headers = {
    'Content-Type': 'image/png',
    'Content-Disposition': 'inline; filename="photo.png"',
  };

  function mountExistingFile(onSubmit = vi.fn()): Promise<HTMLElement> {
    return mountForm(
      { fields: [{ label: 'Photo', name: 'photo', type: 'file' }] },
      {
        onLoad: Object.assign(() => Promise.resolve({ photo: 'asset-photo' }), {
          type: 'resource.get',
        }),
        onSubmit,
      },
    );
  }

  it('should show a stored image and retain its thumbnail without downloading metadata bodies', async () => {
    let bodyRequests = 0;
    vi.stubGlobal('fetch', (url: string, options?: RequestInit) => {
      const head = options?.method === 'HEAD';
      if (!head) {
        bodyRequests += 1;
      }
      return Promise.resolve(new Response(head ? null : 'image', { headers }));
    });
    const onSubmit = vi.fn();
    const container = await mountExistingFile(onSubmit);
    const screen = within(container);

    await userEvent.click(await screen.findByRole('button', { name: 'Photo' }));
    const image = within(screen.getByRole('dialog')).getByRole('img', { name: 'Photo' });
    expect(image.getAttribute('src')).toBe('asset-photo');
    await submitForm(container);
    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith({
        $thumbnails: ['asset-photo-thumbnail'],
        photo: 'asset-photo',
      }),
    );
    expect(bodyRequests).toBe(0);
  });

  it.each(['a network failure', 'an unsupported method'])(
    'should show stored images when HEAD encounters %s and cancel the GET bodies',
    async (failure) => {
      let cancelled = 0;
      vi.stubGlobal('fetch', (url: string, options?: RequestInit) => {
        if (options?.method === 'HEAD') {
          return failure === 'a network failure'
            ? Promise.reject(new TypeError('Network unavailable'))
            : Promise.resolve(new Response(null, { status: 405 }));
        }
        const body = new ReadableStream({
          cancel() {
            cancelled += 1;
          },
        });
        return Promise.resolve(new Response(body, { headers }));
      });
      const container = await mountExistingFile();
      const screen = within(container);
      const preview = await screen.findByRole('button', { name: 'Photo' });

      expect(within(preview).getByRole('img').getAttribute('src')).toBe('asset-photo');
      // The metadata and thumbnail existence responses have both been released.
      expect(cancelled).toBeGreaterThanOrEqual(2);
    },
  );

  it('should not download a file after its metadata request is refused', async () => {
    let headRequests = 0;
    let bodyRequests = 0;
    vi.stubGlobal('fetch', (url: string, options?: RequestInit) => {
      if (options?.method === 'HEAD') {
        headRequests += 1;
      } else {
        bodyRequests += 1;
      }
      return Promise.resolve(new Response(null, { status: 403 }));
    });
    const container = await mountExistingFile();
    await waitFor(() => expect(headRequests).toBeGreaterThan(0));
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });

    expect(bodyRequests).toBe(0);
    expect(within(container).queryByRole('button', { name: 'Photo' })).toBeNull();
  });

  it.each([
    ['asset-photo', 'removes the file'],
    ['asset-photo-thumbnail', 'leaves the form'],
  ])('should cancel pending requests for %s when the user %s', async (asset, action) => {
    const signals: (AbortSignal | null | undefined)[] = [];
    vi.stubGlobal('fetch', (url: string, options?: RequestInit) => {
      if (url !== asset) {
        return Promise.resolve(new Response(null, { headers }));
      }
      signals.push(options?.signal);
      return new Promise<Response>((resolve, reject) => {
        options?.signal?.addEventListener(
          'abort',
          () => reject(new DOMException('Aborted', 'AbortError')),
          { once: true },
        );
      });
    });
    const container = await mountExistingFile();
    await waitFor(() => expect(signals.length).toBeGreaterThan(0));

    if (action === 'removes the file') {
      await userEvent.click(within(container).getByRole('button', { name: messages.removeFile }));
    } else {
      render(null, container);
    }
    await waitFor(() => expect(signals.every((signal) => signal?.aborted)).toBe(true));
  });

  it.each(['response', 'error'])(
    'should keep a replacement image when the previous asset metadata returns a late %s',
    async (outcome) => {
      vi.stubGlobal(
        'URL',
        class extends URL {
          static createObjectURL(): string {
            return 'blob:replacement';
          }

          static revokeObjectURL(): void {
            return undefined;
          }
        },
      );
      const metadata = Promise.withResolvers<Response>();
      let requested = false;
      vi.stubGlobal('fetch', (url: string) => {
        if (url === 'asset-photo') {
          requested = true;
          return metadata.promise;
        }
        return Promise.resolve(new Response(null, { status: 404 }));
      });
      const container = await mountExistingFile();
      const screen = within(container);
      await waitFor(() => expect(requested).toBe(true));
      await userEvent.click(screen.getByRole('button', { name: messages.removeFile }));
      await userEvent.upload(
        screen.getByLabelText(/^Photo/),
        new File(['image'], 'replacement.png', { type: 'image/png' }),
      );
      await screen.findByRole('button', { name: 'Photo' });

      if (outcome === 'response') {
        metadata.resolve(new Response(null, { headers: { 'Content-Type': 'application/pdf' } }));
      } else {
        metadata.reject(new TypeError('Network unavailable'));
      }
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
      const preview = screen.getByRole('button', { name: 'Photo' });
      expect(within(preview).getByRole('img').getAttribute('src')).toBe('blob:replacement');
    },
  );

  it('should leave a removed file thumbnail out of the submitted replacement', async () => {
    vi.stubGlobal(
      'URL',
      class extends URL {
        static createObjectURL(): string {
          return 'blob:replacement';
        }

        static revokeObjectURL(): void {
          return undefined;
        }
      },
    );
    const thumbnail = Promise.withResolvers<Response>();
    let requested = false;
    vi.stubGlobal('fetch', (url: string) => {
      if (url === 'asset-photo-thumbnail') {
        requested = true;
        return thumbnail.promise;
      }
      return Promise.resolve(new Response(null, { headers }));
    });
    const onSubmit = vi.fn();
    const container = await mountExistingFile(onSubmit);
    const screen = within(container);
    await waitFor(() => expect(requested).toBe(true));
    await userEvent.click(screen.getByRole('button', { name: messages.removeFile }));
    const replacement = new File(['image'], 'replacement.png', { type: 'image/png' });
    await userEvent.upload(screen.getByLabelText(/^Photo/), replacement);
    await screen.findByRole('button', { name: 'Photo' });

    thumbnail.resolve(new Response(null, { headers }));
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    await submitForm(container);
    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith({ $thumbnails: [], photo: replacement }),
    );
  });
});

it('should label the progress bar while the form data loads', async () => {
  const container = await mountForm(
    { fields: [{ label: 'Name', name: 'name', type: 'string' }], skipInitialLoad: false },
    { onLoad: Object.assign(() => new Promise(vi.fn()), { type: 'resource.get' }) },
  );

  await waitFor(() =>
    expect(within(container).getByRole('progressbar', { name: 'Loading' })).toBeDefined(),
  );
});

it('should announce a submission that takes long in an existing live region', async () => {
  const container = await mountForm(
    { fields: [{ label: 'Name', name: 'name', type: 'string' }], longSubmissionDuration: 0 },
    { onSubmit: () => new Promise(vi.fn()) },
  );
  const statuses = within(container).getAllByRole('status');

  await submitForm(container);

  await waitFor(() =>
    expect(statuses.map((status) => status.textContent)).toContain(messages.longSubmissionWarning),
  );
});

it.each([
  {
    when: 'yields a message',
    submitErrorMessage: 'Login failed. Check your email address and password.',
    shown: 'Login failed. Check your email address and password.',
  },
  { when: 'is not set', submitErrorMessage: undefined, shown: messages.submitError },
  { when: 'yields nothing', submitErrorMessage: { prop: 'unknown' }, shown: messages.submitError },
])(
  'should show $shown in the alert when the submit action fails and submitErrorMessage $when',
  async ({ shown, submitErrorMessage }) => {
    const container = document.createElement('div');
    document.body.append(container);
    const defaultParams = getDefaultBootstrapParams();
    await mount({
      ...defaultParams,
      actions: {
        onLoad: Object.assign(vi.fn(), { type: 'noop' }),
        onSubmit: vi.fn().mockRejectedValue(new Error('Invalid credentials')),
      },
      events: {
        emit: { change: vi.fn() },
        on: {
          data: vi.fn(() => false),
          fields: vi.fn(() => false),
          submit: vi.fn(() => false),
        },
        off: { fields: vi.fn(), submit: vi.fn() },
      },
      shadowRoot: container,
      parameters: {
        fields: [{ label: 'Email', name: 'email', type: 'string' }],
        skipInitialLoad: true,
        submitErrorMessage,
      },
      utils: {
        ...defaultParams.utils,
        formatMessage: (message: keyof typeof messages) => messages[message],
      },
    } as unknown as BootstrapParams);

    const submit = container.querySelector('button[type=submit]') as HTMLButtonElement;
    await waitFor(() => expect(submit).toHaveProperty('disabled', false));
    submit.form?.requestSubmit();

    await waitFor(() =>
      expect(
        Array.from(container.querySelectorAll('[role="alert"]'), (alert) => alert.textContent),
      ).toContain(shown),
    );
  },
);
