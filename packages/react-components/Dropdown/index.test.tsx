import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';

import { Dropdown } from './index.js';

it('should name a toggle without a label by its aria label', () => {
  render(
    <Dropdown ariaLabel="Actions" dropdownIcon="ellipsis-v" label="">
      <button type="button">Edit</button>
    </Dropdown>,
  );

  expect(screen.getByRole('button', { name: 'Actions' })).toBeDefined();
});
