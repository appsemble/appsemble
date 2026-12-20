import { type BlockProps, Context } from '@appsemble/preact';
import { fa, resolveIcon } from '@appsemble/web-utils';
import { act, render, screen, waitFor } from '@testing-library/preact';
import userEvent from '@testing-library/user-event';
import { type ComponentChildren, type VNode } from 'preact';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { ImageComponent } from './index.js';

const block = {
  utils: { fa, resolveIcon: (reference: string) => resolveIcon(reference) },
} as BlockProps;

function Provider({ children }: { readonly children: ComponentChildren }): VNode {
  return <Context.Provider value={block}>{children}</Context.Provider>;
}

let originalDevicePixelRatio: PropertyDescriptor | undefined;
let originalIntersectionObserver: typeof window.IntersectionObserver;
let originalCreateObjectURL: typeof URL.createObjectURL | undefined;
let originalFetch: typeof globalThis.fetch | undefined;
let originalRevokeObjectURL: typeof URL.revokeObjectURL | undefined;

// The observers the page created, and whether the images they watch are in view.
const observers = new Set<MockIntersectionObserver>();
let imagesInView = true;

class MockIntersectionObserver implements IntersectionObserver {
  readonly root = null;

  readonly rootMargin = '';

  readonly scrollMargin = '';

  readonly thresholds = [0.1];

  readonly onIntersect: IntersectionObserverCallback;

  readonly targets = new Set<Element>();

  constructor(callback: IntersectionObserverCallback) {
    this.onIntersect = callback;
    observers.add(this);
  }

  disconnect(): void {
    this.targets.clear();
  }

  observe(target: Element): void {
    this.targets.add(target);
    this.onIntersect([{ isIntersecting: imagesInView, target } as IntersectionObserverEntry], this);
  }

  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }

  unobserve(target: Element): void {
    this.targets.delete(target);
  }
}

function isWatched(element: Element): boolean {
  return [...observers].some((observer) => observer.targets.has(element));
}

beforeEach(() => {
  observers.clear();
  imagesInView = true;
  originalDevicePixelRatio = Object.getOwnPropertyDescriptor(window, 'devicePixelRatio');
  originalIntersectionObserver = window.IntersectionObserver;
  originalCreateObjectURL = URL.createObjectURL;
  originalFetch = globalThis.fetch;
  originalRevokeObjectURL = URL.revokeObjectURL;

  Object.defineProperty(window, 'IntersectionObserver', {
    configurable: true,
    value: MockIntersectionObserver,
  });
  Object.defineProperty(window, 'devicePixelRatio', {
    configurable: true,
    value: 1,
  });
});

afterEach(() => {
  if (originalDevicePixelRatio) {
    Object.defineProperty(window, 'devicePixelRatio', originalDevicePixelRatio);
  } else {
    Reflect.deleteProperty(window, 'devicePixelRatio');
  }

  Object.defineProperty(window, 'IntersectionObserver', {
    configurable: true,
    value: originalIntersectionObserver,
  });

  Object.defineProperty(globalThis, 'fetch', {
    configurable: true,
    value: originalFetch,
  });
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    value: originalCreateObjectURL,
  });
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    value: originalRevokeObjectURL,
  });

  vi.restoreAllMocks();
});

it('should request higher resolution Appsemble assets on high-DPR screens', async () => {
  Object.defineProperty(window, 'devicePixelRatio', {
    configurable: true,
    value: 3,
  });

  render(
    <ImageComponent
      alt="Course image"
      aspectRatio="9:16"
      closeButtonLabel="Close"
      downloadLabel="Download in HD"
      enlargeLabel="Enlarge image"
      id="course"
      size={64}
      src="http://localhost/api/apps/1/assets/course-image"
    />,
  );

  const image = screen.getByAltText('Course image');

  await waitFor(() => {
    expect(image.getAttribute('src')).toBe(
      'http://localhost/api/apps/1/assets/course-image?width=192&height=342',
    );
  });
});

it('should preserve Appsemble asset URLs when using automatic sizing', async () => {
  render(
    <ImageComponent
      alt="Auto-sized asset"
      closeButtonLabel="Close"
      downloadLabel="Download in HD"
      enlargeLabel="Enlarge image"
      id="auto-sized"
      size="auto"
      src="http://localhost/api/apps/1/assets/course-image"
    />,
  );

  const image = screen.getByAltText('Auto-sized asset');

  await waitFor(() => {
    expect(image.getAttribute('src')).toBe('http://localhost/api/apps/1/assets/course-image');
  });
});

it('should open the preview and not propagate the click by default', async () => {
  const parentClick = vi.fn();

  render(
    // eslint-disable-next-line jsx-a11y-x/no-static-element-interactions, jsx-a11y-x/click-events-have-key-events
    <div onClick={parentClick}>
      <ImageComponent
        alt="Preview image"
        closeButtonLabel="Close"
        downloadLabel="Download in HD"
        enlargeLabel="Enlarge image"
        id="preview"
        size={48}
        src="https://example.com/x.png"
      />
    </div>,
  );

  const button = screen.getByAltText('Preview image').closest('button') as HTMLButtonElement;
  await userEvent.click(button);

  expect(parentClick).not.toHaveBeenCalled();
  expect(document.querySelector('.modal')).not.toBeNull();
});

it('should download original Appsemble assets from previews', async () => {
  const blob = new Blob(['image'], { type: 'image/png' });
  const fetch = vi.fn().mockResolvedValue({
    blob: vi.fn().mockResolvedValue(blob),
    headers: new Headers({ 'Content-Disposition': 'inline; filename="course-image.png"' }),
  });
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(vi.fn());
  const createObjectURL = vi.fn().mockReturnValue('blob:http://localhost/course-image');
  const revokeObjectURL = vi.fn();

  Object.defineProperty(globalThis, 'fetch', {
    configurable: true,
    value: fetch,
  });
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    value: createObjectURL,
  });
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    value: revokeObjectURL,
  });

  render(
    <ImageComponent
      alt="Preview image"
      closeButtonLabel="Close"
      downloadLabel="Download in HD"
      enlargeLabel="Enlarge image"
      id="preview"
      size={48}
      src="http://localhost/api/apps/1/assets/course-image"
    />,
    { wrapper: Provider },
  );

  const button = screen.getByAltText('Preview image').closest('button') as HTMLButtonElement;
  await userEvent.click(button);
  await userEvent.click(screen.getByRole('button', { name: 'Download in HD' }));

  await waitFor(() => {
    expect(fetch).toHaveBeenCalledWith('http://localhost/api/apps/1/assets/course-image/download');
    expect(createObjectURL).toHaveBeenCalledWith(blob);
    expect(click.mock.calls).toHaveLength(1);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:http://localhost/course-image');
  });
});

it('should let the click propagate and not open the preview when openPreview is false', async () => {
  const parentClick = vi.fn();

  render(
    // eslint-disable-next-line jsx-a11y-x/no-static-element-interactions, jsx-a11y-x/click-events-have-key-events
    <div onClick={parentClick}>
      <ImageComponent
        alt="Passthrough image"
        closeButtonLabel="Close"
        downloadLabel="Download in HD"
        enlargeLabel="Enlarge image"
        id="passthrough"
        openPreview={false}
        size={48}
        src="https://example.com/x.png"
      />
    </div>,
  );

  await userEvent.click(screen.getByRole('img', { name: 'Passthrough image' }));

  expect(parentClick.mock.calls).toHaveLength(1);
  expect(document.querySelector('.modal')).toBeNull();
});

it('should not modify external image URLs', async () => {
  Object.defineProperty(window, 'devicePixelRatio', {
    configurable: true,
    value: 3,
  });

  render(
    <ImageComponent
      alt="External image"
      closeButtonLabel="Close"
      downloadLabel="Download in HD"
      enlargeLabel="Enlarge image"
      id="external"
      size={64}
      src="https://example.com/image.png"
    />,
  );

  const image = screen.getByAltText('External image');

  await waitFor(() => {
    expect(image.getAttribute('src')).toBe('https://example.com/image.png');
  });
});

it('should describe the previewed image and label the close button', async () => {
  render(
    <ImageComponent
      alt="Preview image"
      closeButtonLabel="Close preview"
      downloadLabel="Download in HD"
      enlargeLabel="Enlarge image"
      id="preview"
      size={48}
      src="https://example.com/x.png"
    />,
  );

  await userEvent.click(
    screen.getByAltText('Preview image').closest('button') as HTMLButtonElement,
  );

  expect(screen.getAllByAltText('Preview image')).toHaveLength(2);
  expect(screen.getByRole('button', { name: 'Close preview' })).toBeDefined();
});

it('should name the preview button of an image without alt text after enlarging it', () => {
  render(
    <ImageComponent
      alt=""
      closeButtonLabel="Close"
      downloadLabel="Download in HD"
      enlargeLabel="Enlarge image"
      id="unnamed"
      size={48}
      src="https://example.com/x.png"
    />,
  );

  expect(screen.getByRole('button', { name: 'Enlarge image' })).toBeDefined();
});

it('should not offer to enlarge an image without alt text when openPreview is false', () => {
  render(
    <ImageComponent
      alt=""
      closeButtonLabel="Close"
      downloadLabel="Download in HD"
      enlargeLabel="Enlarge image"
      id="unnamed"
      openPreview={false}
      size={48}
      src="https://example.com/x.png"
    />,
  );

  expect(screen.getByAltText('')).toBeDefined();
  expect(screen.queryByRole('button')).toBeNull();
});

it('should stop watching an image that leaves the page before it is scrolled into view', () => {
  imagesInView = false;
  const { unmount } = render(
    <ImageComponent
      alt="Image below the fold"
      closeButtonLabel="Close"
      downloadLabel="Download in HD"
      enlargeLabel="Enlarge image"
      id="below-the-fold"
      size={64}
      src="https://example.com/image.png"
    />,
  );
  const image = screen.getByAltText('Image below the fold');
  expect(isWatched(image)).toBe(true);

  act(() => unmount());

  expect(isWatched(image)).toBe(false);
});
