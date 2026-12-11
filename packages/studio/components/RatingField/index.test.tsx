import { render, screen, within } from '@testing-library/react';
import { IntlProvider } from 'react-intl';
import { expect, it, vi } from 'vitest';

import { RatingField } from './index.js';

it('should name the stars after the label and expose the chosen rating', () => {
  render(
    <IntlProvider locale="en">
      <RatingField label="Rating" name="rating" onChange={vi.fn()} required value={3} />
    </IntlProvider>,
  );

  const rating = screen.getByRole('radiogroup', { name: 'Rating' });
  expect(within(rating).getAllByRole('radio', { checked: true })).toStrictEqual([
    within(rating).getByRole('radio', { name: 'Rate 3 stars' }),
  ]);
});
