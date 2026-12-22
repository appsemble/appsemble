import { EventEmitter } from 'node:events';

import { type AppDefinition, type BlockDefinition } from '@appsemble/lang-sdk';
import { type BootstrapParams } from '@appsemble/sdk';
import { type BlockManifest } from '@appsemble/types';
import { noop } from '@appsemble/utils';
import { cleanup, render, screen, waitFor, within } from '@testing-library/preact';
import { render as renderPreact, type VNode } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MessagesProvider } from '../MessagesProvider/index.js';
import { ModalCard } from '../ModalCard/index.js';

import { Block } from './index.js';
import { type ShowDialogParams } from '../../types.js';
import { dialog as dialogAction } from '../../utils/actions/dialog.js';
import { IntlProvider } from '../IntlProvider/index.js';
import { type AppStorage } from '../../utils/storage.js';
import * as appDefinitionProvider from '../AppDefinitionProvider/index.js';
import * as appMemberProvider from '../AppMemberProvider/index.js';
import * as appMessagesProvider from '../AppMessagesProvider/index.js';
import * as appVariablesProvider from '../AppVariablesProvider/index.js';
import * as demoAppMembersProvider from '../DemoAppMembersProvider/index.js';
import { PageDialog } from '../PageDialog/index.js';
import * as serviceWorkerRegistrationProvider from '../ServiceWorkerRegistrationProvider/index.js';
import { IconTestWrapper } from '../../utils/test-utils.js';

let blockRoot: HTMLElement | undefined;
let blockVersion = 0;

function loadControls({ shadowRoot, utils }: BootstrapParams): void {
  const button = document.createElement('button');
  button.textContent = utils.isMobile ? 'Move item up' : 'Drag item';
  shadowRoot.append(button);
  blockRoot = shadowRoot as unknown as HTMLElement;
}

let loadBlock = loadControls;

/**
 * Check whether an element is rendered inside a container, following slots into shadow roots.
 *
 * @param container The container to look for.
 * @param element The element to check.
 * @returns Whether the element is a flat tree descendant of the container.
 */
function isRenderedInside(container: Element, element: Element): boolean {
  let node: Node | null = element;
  while (node) {
    if (node === container) {
      return true;
    }
    node =
      (node instanceof Element && node.assignedSlot) ||
      (node instanceof ShadowRoot ? node.host : node.parentNode);
  }
  return false;
}

beforeEach(() => {
  const stylesheet = document.createElement('link');
  stylesheet.id = 'bulma-style-app';
  document.head.append(stylesheet);
  vi.stubGlobal('matchMedia', () => ({ addEventListener: noop, removeEventListener: noop }));
  vi.spyOn(appMemberProvider, 'useAppMember').mockReturnValue({
    appMemberGroups: [],
    appMemberRoles: [],
    appMemberInfoRef: { current: undefined },
    isLoggedIn: false,
    logout: noop,
  } as never);
  vi.spyOn(appMessagesProvider, 'useAppMessages').mockReturnValue({
    appMessageIds: [],
    getAppMessage: () => ({ format: () => '' }),
    getBlockMessage: () => ({ format: () => '' }),
    getMessage: () => ({ format: () => '' }),
  } as never);
  vi.spyOn(appVariablesProvider, 'useAppVariables').mockReturnValue({ getVariable: noop } as never);
  vi.spyOn(demoAppMembersProvider, 'useDemoAppMembers').mockReturnValue({
    refetchDemoAppMembers: noop,
  } as never);
  vi.spyOn(serviceWorkerRegistrationProvider, 'useServiceWorkerRegistration').mockReturnValue(
    {} as never,
  );

  const bootstrap = (params: BootstrapParams): void => loadBlock(params);
  const appendHead = document.head.append.bind(document.head);
  vi.spyOn(document.head, 'append').mockImplementation((...nodes: (string | Node)[]) => {
    appendHead(...nodes);
    for (const node of nodes) {
      if (node instanceof HTMLScriptElement) {
        queueMicrotask(() => {
          Object.defineProperty(document, 'currentScript', { configurable: true, value: node });
          node.dispatchEvent(
            new CustomEvent('AppsembleBootstrap', { detail: { document, fn: bootstrap } }),
          );
        });
      }
    }
  });
  const appendFragment = DocumentFragment.prototype.append;
  // eslint-disable-next-line prefer-arrow-callback
  vi.spyOn(DocumentFragment.prototype, 'append').mockImplementation(function append(
    this: DocumentFragment,
    ...nodes: (string | Node)[]
  ): void {
    appendFragment.apply(this, nodes);
    for (const node of nodes) {
      if (node instanceof HTMLLinkElement) {
        queueMicrotask(() => node.dispatchEvent(new Event('load')));
      }
    }
  });
});

afterEach(() => {
  cleanup();
  blockRoot = undefined;
  loadBlock = loadControls;
  vi.unstubAllGlobals();
  document.head.innerHTML = '';
});

describe('block viewport mode', () => {
  it.each([
    [277, 'Move item up'],
    [1024, 'Drag item'],
  ])('should initialize controls for a %ipx viewport', async (width, label) => {
    vi.stubGlobal('innerWidth', width);
    blockVersion += 1;
    const block: BlockDefinition = {
      type: '@test/viewport-controls',
      version: `1.0.${blockVersion}`,
    };
    const pageDefinition = { name: 'Home', blocks: [block] };
    vi.spyOn(appDefinitionProvider, 'useAppDefinition').mockReturnValue({
      definition: {
        name: 'Test App',
        defaultPage: 'Home',
        pages: [pageDefinition],
      } as AppDefinition,
      demoMode: false,
      revision: 1,
      blockManifests: [
        { name: block.type, version: block.version, files: ['viewport-controls.js'] },
      ] as BlockManifest[],
    });
    render(
      <IntlProvider locale="en">
        <Block
          appStorage={{} as AppStorage}
          block={block}
          // eslint-disable-next-line unicorn/prefer-event-target
          ee={new EventEmitter()}
          flowActions={{}}
          pageDefinition={pageDefinition}
          pageReady={Promise.resolve()}
          prefix="pages.home.blocks.0"
          prefixIndex="pages.0.blocks.0"
          ready={noop}
          remap={noop}
          showDialog={() => noop}
          showShareDialog={() => Promise.resolve()}
        />
      </IntlProvider>,
      { wrapper: IconTestWrapper },
    );
    await waitFor(() =>
      expect(within(blockRoot!).getByRole('button', { name: label })).toBeDefined(),
    );
  });
});

describe('float layout', () => {
  it('should render a float block in a dialog inside the dialog, so it is not blocked', async () => {
    blockVersion += 1;
    const block: BlockDefinition = {
      type: '@test/float-controls',
      version: `1.0.${blockVersion}`,
      layout: 'float',
    };
    const pageDefinition = { name: 'Home', blocks: [] };
    vi.spyOn(appDefinitionProvider, 'useAppDefinition').mockReturnValue({
      definition: {
        name: 'Test App',
        defaultPage: 'Home',
        pages: [pageDefinition],
      } as AppDefinition,
      demoMode: false,
      revision: 1,
      blockManifests: [
        { name: block.type, version: block.version, files: ['float-controls.js'] },
      ] as BlockManifest[],
    });
    render(
      <IntlProvider locale="en">
        <ModalCard isActive>
          <Block
            appStorage={{} as AppStorage}
            block={block}
            // eslint-disable-next-line unicorn/prefer-event-target
            ee={new EventEmitter()}
            flowActions={{}}
            pageDefinition={pageDefinition}
            pageReady={Promise.resolve()}
            prefix="pages.home.blocks.0.actions.onClick.blocks.0"
            prefixIndex="pages.0.blocks.0.actions.onClick.blocks.0"
            ready={noop}
            remap={noop}
            showDialog={() => noop}
            showShareDialog={() => Promise.resolve()}
          />
        </ModalCard>
      </IntlProvider>,
      { wrapper: IconTestWrapper },
    );

    await waitFor(() => within(blockRoot!).getByRole('button'));
    expect(screen.getByRole('dialog').contains((blockRoot as unknown as ShadowRoot).host)).toBe(
      true,
    );
  });
});

describe('modal dialogs', () => {
  it('should show messages inside the modal dialog of a block', async () => {
    let dialog: HTMLDialogElement;
    loadBlock = ({ shadowRoot, utils }) => {
      // This mirrors how the modals of @appsemble/preact-components tell the app they are shown.
      dialog = document.createElement('dialog');
      dialog.innerHTML = '<slot name="messages"></slot>';
      shadowRoot.append(dialog);
      dialog.showModal();
      dialog.dispatchEvent(
        new CustomEvent('AppsembleModalDialogShow', {
          bubbles: true,
          composed: true,
          detail: { slot: 'messages' },
        }),
      );
      utils.showMessage('Saving failed');
    };
    blockVersion += 1;
    const block: BlockDefinition = { type: '@test/dialog', version: `1.0.${blockVersion}` };
    const pageDefinition = { name: 'Home', blocks: [block] };
    vi.spyOn(appDefinitionProvider, 'useAppDefinition').mockReturnValue({
      definition: {
        name: 'Test App',
        defaultPage: 'Home',
        pages: [pageDefinition],
      } as AppDefinition,
      demoMode: false,
      revision: 1,
      blockManifests: [
        { name: block.type, version: block.version, files: ['dialog.js'] },
      ] as BlockManifest[],
    });
    render(
      <IntlProvider locale="en">
        <MessagesProvider>
          <Block
            appStorage={{} as AppStorage}
            block={block}
            // eslint-disable-next-line unicorn/prefer-event-target
            ee={new EventEmitter()}
            flowActions={{}}
            pageDefinition={pageDefinition}
            pageReady={Promise.resolve()}
            prefix="pages.home.blocks.0"
            prefixIndex="pages.0.blocks.0"
            ready={noop}
            remap={noop}
            showDialog={() => noop}
            showShareDialog={() => Promise.resolve()}
          />
        </MessagesProvider>
      </IntlProvider>,
      { wrapper: IconTestWrapper },
    );

    const message = await screen.findByRole('alert');
    expect(isRenderedInside(dialog!, message)).toBe(true);
  });
});

describe('block events', () => {
  it('should stop emitting and receiving events as soon as the block is unmounted', async () => {
    let params: BootstrapParams;
    const received: unknown[] = [];
    const emitted: unknown[] = [];
    loadBlock = (bootstrapParams) => {
      params = bootstrapParams;
      params.events.on.data((data) => {
        received.push(data);
      });
    };
    blockVersion += 1;
    const block: BlockDefinition = {
      type: '@test/events',
      version: `1.0.${blockVersion}`,
      actions: { onClick: { type: 'event', event: 'outgoing' } },
      events: { emit: { data: 'outgoing' }, listen: { data: 'incoming' } },
    };
    const pageDefinition = { name: 'Home', blocks: [block] };
    vi.spyOn(appDefinitionProvider, 'useAppDefinition').mockReturnValue({
      definition: {
        name: 'Test App',
        defaultPage: 'Home',
        pages: [pageDefinition],
      } as AppDefinition,
      demoMode: false,
      revision: 1,
      blockManifests: [
        {
          name: block.type,
          version: block.version,
          files: ['events.js'],
          languages: [],
          actions: { onClick: {} },
          events: { emit: { data: {} }, listen: { data: {} } },
        },
      ] as BlockManifest[],
    });
    // eslint-disable-next-line unicorn/prefer-event-target
    const ee = new EventEmitter();
    ee.on('outgoing', (data) => emitted.push(data));

    const { container } = render(
      <IntlProvider locale="en">
        <Block
          appStorage={{} as AppStorage}
          block={block}
          ee={ee}
          flowActions={{}}
          pageDefinition={pageDefinition}
          pageReady={Promise.resolve()}
          prefix="pages.home.blocks.0"
          prefixIndex="pages.0.blocks.0"
          ready={noop}
          remap={noop}
          showDialog={() => noop}
          showShareDialog={() => Promise.resolve()}
        />
      </IntlProvider>,
      { wrapper: IconTestWrapper },
    );
    await waitFor(() => expect(params).toBeDefined());

    ee.emit('incoming', 'before');
    await params!.events.emit.data('before');
    await params!.actions.onClick('action before');

    // Commit the unmount without flushing passive effects.
    renderPreact(null, container);
    ee.emit('incoming', 'after');
    await params!.events.emit.data('after');
    await params!.actions.onClick('action after');

    expect(received).toStrictEqual(['before']);
    expect(emitted).toStrictEqual(['before', 'action before']);
  });
});

describe('dialog blocks', () => {
  it('should finish the action chain that closes the dialog', async () => {
    loadBlock = ({ actions }) => {
      actions.onClick({ id: 1 });
    };
    blockVersion += 1;
    const block: BlockDefinition = {
      type: '@test/dialog-ok',
      version: `1.0.${blockVersion}`,
      actions: { onClick: { type: 'dialog.ok', onSuccess: { type: 'event', event: 'refresh' } } },
    };
    const pageDefinition = { name: 'Home', blocks: [] };
    vi.spyOn(appDefinitionProvider, 'useAppDefinition').mockReturnValue({
      definition: {
        name: 'Test App',
        defaultPage: 'Home',
        pages: [pageDefinition],
      } as AppDefinition,
      demoMode: false,
      revision: 1,
      blockManifests: [
        {
          name: block.type,
          version: block.version,
          files: ['dialog-ok.js'],
          languages: null,
          actions: { onClick: {} },
        },
      ] as BlockManifest[],
    });
    // eslint-disable-next-line unicorn/prefer-event-target
    const ee = new EventEmitter();
    const refresh = vi.fn();
    ee.on('refresh', refresh);

    function DialogHost(): VNode {
      const [dialog, setDialog] = useState<ShowDialogParams>();
      useEffect(() => {
        const controller = new AbortController();
        const [open] = dialogAction({
          definition: { type: 'dialog', blocks: [block] },
          prefix: 'pages.home.blocks.0.actions.onClick',
          prefixIndex: 'pages.0.blocks.0.actions.onClick',
          showDialog(params: ShowDialogParams) {
            setDialog(params);
            return () => setDialog(undefined);
          },
          getSignal: () => controller.signal,
        } as never);
        open({}, {});
      }, []);
      return (
        <PageDialog
          appStorage={{} as AppStorage}
          dialog={dialog}
          ee={ee}
          pageDefinition={pageDefinition}
          remap={noop}
          showDialog={() => noop}
          showShareDialog={() => Promise.resolve()}
        />
      );
    }
    render(
      <IntlProvider locale="en">
        <DialogHost />
      </IntlProvider>,
    );

    await waitFor(() => expect(refresh).toHaveBeenCalledExactlyOnceWith({ id: 1 }));
  });
});

describe('block loading state', () => {
  it('should mark the block busy until it is bootstrapped', async () => {
    blockVersion += 1;
    const block: BlockDefinition = {
      type: '@test/busy-controls',
      version: `1.0.${blockVersion}`,
    };
    const pageDefinition = { name: 'Home', blocks: [block] };
    vi.spyOn(appDefinitionProvider, 'useAppDefinition').mockReturnValue({
      definition: {
        name: 'Test App',
        defaultPage: 'Home',
        pages: [pageDefinition],
      } as AppDefinition,
      demoMode: false,
      revision: 1,
      blockManifests: [
        { name: block.type, version: block.version, files: ['busy-controls.js'] },
      ] as BlockManifest[],
    });
    render(
      <IntlProvider locale="en">
        <Block
          appStorage={{} as AppStorage}
          block={block}
          // eslint-disable-next-line unicorn/prefer-event-target
          ee={new EventEmitter()}
          flowActions={{}}
          pageDefinition={pageDefinition}
          pageReady={Promise.resolve()}
          prefix="pages.home.blocks.0"
          prefixIndex="pages.0.blocks.0"
          ready={noop}
          remap={noop}
          showDialog={() => noop}
          showShareDialog={() => Promise.resolve()}
        />
      </IntlProvider>,
      { wrapper: IconTestWrapper },
    );

    const busy = (): string | null | undefined =>
      document.querySelector('[aria-busy]')?.getAttribute('aria-busy');
    expect(busy()).toBe('true');
    await waitFor(() => expect(busy()).toBe('false'));
  });
});
