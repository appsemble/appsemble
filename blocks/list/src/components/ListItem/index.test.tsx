import { getDefaultBootstrapParams } from '@appsemble/block-interaction-tests';
import { Context } from '@appsemble/preact';
import { type Action, type BootstrapParams } from '@appsemble/sdk';
import { act, render, screen, within } from '@testing-library/preact';
import userEvent from '@testing-library/user-event';
import { expect, it, onTestFinished, vi } from 'vitest';

import { ListItem } from './index.js';

type BlockProps = BootstrapParams & { ready: (value: PromiseLike<void> | void) => void };

const defaultBootstrapParams = getDefaultBootstrapParams();

/**
 * Run a callback with an IntersectionObserver that immediately reports its target as visible, so
 * lazily rendered images actually mount, then restore the original observer.
 *
 * @param run The callback to run while images are forced visible.
 */
async function withVisibleImages(run: () => Promise<void>): Promise<void> {
  const original = global.IntersectionObserver;
  class VisibleIntersectionObserver {
    readonly callback: IntersectionObserverCallback;

    constructor(callback: IntersectionObserverCallback) {
      this.callback = callback;
    }

    observe(target: Element): void {
      this.callback([{ isIntersecting: true, target } as IntersectionObserverEntry], this as any);
    }

    unobserve(): void {
      // Do nothing
    }

    disconnect(): void {
      // Do nothing
    }
  }
  (global as any).IntersectionObserver = VisibleIntersectionObserver;
  try {
    await run();
  } finally {
    (global as any).IntersectionObserver = original;
  }
}

it('should render a list item component', async () => {
  const onClickMock = vi.fn();

  const onClick = Object.assign(
    // eslint-disable-next-line func-names,prefer-arrow-callback
    function <R>(data?: any, context?: Record<string, any>): Promise<R> {
      return onClickMock(data, context) as Promise<R>;
    },
    { type: 'link' as const, href: () => 'href' },
  );

  const props: BlockProps = {
    ...defaultBootstrapParams,
    parameters: {
      item: {
        header: {
          title: 'test',
        },
        content: {
          image: {
            file: 'https://en.wikipedia.org/wiki/Tux_%28mascot%29#/media/File:Tux.svg',
          },
        },
        footer: {
          dropdown: {
            options: [{ onClick: 'onClick' }],
          },
        },
      },
    },
    actions: {
      onClick,
      onDrop: { type: 'noop' } as Action,
    },
  };

  render(
    <Context.Provider value={props}>
      <ListItem dataTestId="list-item-test" index={0} item={{ id: 1 }} />
    </Context.Provider>,
  );

  const listItem = screen.getByTestId('list-item-test');
  expect(listItem).toMatchSnapshot();
  await userEvent.click(listItem);

  const image = listItem.getElementsByTagName('figure')[0].getElementsByTagName('button')[0];
  await userEvent.click(image);

  const dropdown = listItem
    .getElementsByClassName('dropdown-trigger')[0]
    .getElementsByClassName('div')[0];
  await userEvent.click(dropdown);

  expect(onClickMock.mock.calls).toHaveLength(1);
});

it('should trigger onClick when the image is clicked and openPreview is false', async () => {
  const onClickMock = vi.fn();

  const onClick = Object.assign(
    // eslint-disable-next-line func-names, prefer-arrow-callback
    function <R>(data?: any, context?: Record<string, any>): Promise<R> {
      return onClickMock(data, context) as Promise<R>;
    },
    { type: 'link' as const, href: () => 'href' },
  );

  const props: BlockProps = {
    ...defaultBootstrapParams,
    parameters: {
      item: {
        content: {
          image: {
            alt: 'Tux',
            file: 'https://example.com/x.png',
            openPreview: false,
          },
        },
      },
    },
    actions: {
      onClick,
      onDrop: { type: 'noop' } as Action,
    },
  };

  await withVisibleImages(async () => {
    render(
      <Context.Provider value={props}>
        <ListItem index={0} item={{ id: 1 }} />
      </Context.Provider>,
    );

    await userEvent.click(screen.getByRole('img', { name: 'Tux' }));
  });

  expect(onClickMock.mock.calls).toHaveLength(1);
});

it('should run the click action from the keyboard for an item that only shows an image without a preview', async () => {
  const onClickMock = vi.fn();
  const onClick = Object.assign(
    // eslint-disable-next-line func-names,prefer-arrow-callback
    function <R>(data?: any, context?: Record<string, any>): Promise<R> {
      return onClickMock(data, context) as Promise<R>;
    },
    { type: 'link' as const, href: () => 'href' },
  );

  await withVisibleImages(async () => {
    render(
      <Context.Provider
        value={{
          ...defaultBootstrapParams,
          parameters: {
            item: {
              content: {
                image: { alt: 'Tux', file: 'https://example.com/x.png', openPreview: false },
              },
            },
          },
          actions: { onClick, onDrop: { type: 'noop' } as Action },
        }}
      >
        <ListItem index={0} item={{ id: 4 }} />
      </Context.Provider>,
    );

    await userEvent.tab();
    expect(document.activeElement).toBe(screen.getByRole('link', { name: 'Tux' }));
    await userEvent.keyboard('{Enter}');
  });

  expect(onClickMock).toHaveBeenCalledExactlyOnceWith({ id: 4 }, { index: 0 });
});

it('should run the click action and open the preview from the keyboard for an item that only shows an image with a preview', async () => {
  const onClickMock = vi.fn();
  const onClick = Object.assign(
    // eslint-disable-next-line func-names,prefer-arrow-callback
    function <R>(data?: any, context?: Record<string, any>): Promise<R> {
      return onClickMock(data, context) as Promise<R>;
    },
    { type: 'link' as const, href: () => 'href' },
  );

  await withVisibleImages(async () => {
    render(
      <Context.Provider
        value={{
          ...defaultBootstrapParams,
          parameters: {
            item: { content: { image: { alt: 'Tux', file: 'https://example.com/x.png' } } },
          },
          actions: { onClick, onDrop: { type: 'noop' } as Action },
          utils: {
            ...defaultBootstrapParams.utils,
            formatMessage: ((id: string, values?: { name: string }) =>
              values ? `${id} ${values.name}` : id) as BlockProps['utils']['formatMessage'],
          },
        }}
      >
        <ListItem index={0} item={{ id: 5 }} />
      </Context.Provider>,
    );

    await userEvent.tab();
    expect(document.activeElement).toBe(screen.getByRole('link', { name: 'openNamedItem Tux' }));
    await userEvent.keyboard('{Enter}');
    expect(onClickMock).toHaveBeenCalledExactlyOnceWith({ id: 5 }, { index: 0 });

    await userEvent.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Tux' }));
    await userEvent.keyboard('{Enter}');
    expect(within(screen.getByRole('dialog')).getByRole('img', { name: 'Tux' })).toBeDefined();
  });

  expect(onClickMock).toHaveBeenCalledExactlyOnceWith({ id: 5 }, { index: 0 });
});

it('should name the keyboard control of an item without text or image alt text', async () => {
  const onClickMock = vi.fn();
  const onClick = Object.assign(
    // eslint-disable-next-line func-names,prefer-arrow-callback
    function <R>(data?: any, context?: Record<string, any>): Promise<R> {
      return onClickMock(data, context) as Promise<R>;
    },
    { type: 'dialog' as const },
  );

  render(
    <Context.Provider
      value={{
        ...defaultBootstrapParams,
        parameters: { item: { header: { icon: 'user' } } },
        actions: { onClick, onDrop: { type: 'noop' } as Action },
      }}
    >
      <ListItem index={0} item={{ id: 6 }} />
    </Context.Provider>,
  );

  expect(screen.queryByRole('button', { name: '' })).toBeNull();
  await userEvent.tab();
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'openItem' }));
  await userEvent.keyboard('{Enter}');
  expect(onClickMock).toHaveBeenCalledExactlyOnceWith({ id: 6 }, { index: 0 });
});

it('should trigger the click action only when its button is activated from the keyboard', async () => {
  const onClickMock = vi.fn();
  const onClick = Object.assign(
    // eslint-disable-next-line func-names,prefer-arrow-callback
    function <R>(data?: any, context?: Record<string, any>): Promise<R> {
      return onClickMock(data, context) as Promise<R>;
    },
    { type: 'dialog' as const },
  );

  render(
    <Context.Provider
      value={{
        ...defaultBootstrapParams,
        parameters: { item: { header: { title: 'Item title' } } },
        actions: { onClick, onDrop: { type: 'noop' } as Action },
      }}
    >
      <ListItem index={0} item={{ id: 2 }} />
    </Context.Provider>,
  );

  await userEvent.tab();
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Item title' }));
  await userEvent.keyboard('a');
  expect(onClickMock).not.toHaveBeenCalled();
  await userEvent.keyboard('{Enter}');
  expect(onClickMock).toHaveBeenCalledExactlyOnceWith({ id: 2 }, { index: 0 });
});

it('should not render item buttons without a click action', () => {
  render(
    <Context.Provider
      value={{
        ...defaultBootstrapParams,
        parameters: {
          item: {
            header: { title: 'Item title' },
            content: { fields: [{ value: 'Item field' }] },
          },
        },
        actions: { onClick: { type: 'noop' } as Action, onDrop: { type: 'noop' } as Action },
      }}
    >
      <ListItem index={0} item={{ id: 3 }} />
    </Context.Provider>,
  );

  expect(screen.getByText('Item title')).toBeDefined();
  expect(screen.getByText('Item field')).toBeDefined();
  expect(screen.queryByRole('button')).toBeNull();
});

it('should stop watching an item that leaves the page before it is scrolled into view', () => {
  const observers = new Set<{ targets: Set<Element> }>();
  vi.stubGlobal(
    'IntersectionObserver',
    class implements IntersectionObserver {
      readonly root = null;

      readonly rootMargin = '0px';

      readonly scrollMargin = '0px';

      readonly thresholds = [0];

      readonly targets = new Set<Element>();

      constructor() {
        observers.add(this);
      }

      observe(target: Element): void {
        this.targets.add(target);
      }

      unobserve(target: Element): void {
        this.targets.delete(target);
      }

      disconnect(): void {
        this.targets.clear();
      }

      takeRecords(): IntersectionObserverEntry[] {
        return [];
      }
    },
  );
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  const isWatchingAnything = (): boolean =>
    [...observers].some((observer) => observer.targets.size > 0);
  const { unmount } = render(
    <Context.Provider
      value={{
        ...defaultBootstrapParams,
        parameters: { item: { header: { title: 'Item title' } } },
        actions: { onClick: { type: 'noop' } as Action, onDrop: { type: 'noop' } as Action },
      }}
    >
      <ListItem index={0} item={{ id: 5 }} />
    </Context.Provider>,
  );
  expect(isWatchingAnything()).toBe(true);

  act(() => unmount());

  expect(isWatchingAnything()).toBe(false);
});
