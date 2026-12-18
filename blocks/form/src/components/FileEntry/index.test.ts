// @vitest-environment jsdom

import { expect, it } from 'vitest';

import { createCustomSvg } from './index.js';

it('should create a file type icon that browsers load as an SVG image', () => {
  const svg = decodeURIComponent(createCustomSvg('file-pdf')!).replace(
    /^url\('data:image\/svg\+xml,(.*)'\)$/s,
    '$1',
  );

  const { documentElement } = new DOMParser().parseFromString(svg, 'image/svg+xml');

  expect(documentElement.namespaceURI).toBe('http://www.w3.org/2000/svg');
});
