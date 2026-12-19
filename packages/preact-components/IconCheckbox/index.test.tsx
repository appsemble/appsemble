import { render, screen } from '@testing-library/preact';
import { expect, it, vi } from 'vitest';

import { IconCheckbox } from './index.js';

it('should render a checkbox named by its label', () => {
  render(<IconCheckbox label="Favorite" name="favorite" onChange={vi.fn()} />);

  expect(screen.getByRole('checkbox', { name: 'Favorite' })).toBeDefined();
});
