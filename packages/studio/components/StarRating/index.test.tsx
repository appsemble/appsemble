import { fireEvent, render, screen } from '@testing-library/react';
import { IntlProvider } from 'react-intl';
import { expect, it, vi } from 'vitest';

import { StarRating } from './index.js';

it('should offer each rating once, named after the stars it gives', () => {
  render(
    <IntlProvider locale="en">
      <StarRating onChange={vi.fn()} value={0} />
    </IntlProvider>,
  );

  expect(screen.getAllByRole('button')).toStrictEqual(
    ['Rate 1 star', 'Rate 2 stars', 'Rate 3 stars', 'Rate 4 stars', 'Rate 5 stars'].map((name) =>
      screen.getByRole('button', { name }),
    ),
  );
});

it('should report the rating of the clicked star', () => {
  const onChange = vi.fn();
  render(
    <IntlProvider locale="en">
      <StarRating onChange={onChange} value={0} />
    </IntlProvider>,
  );

  fireEvent.click(screen.getByRole('button', { name: 'Rate 3 stars' }));

  expect(onChange).toHaveBeenCalledWith(expect.anything(), 3);
});
