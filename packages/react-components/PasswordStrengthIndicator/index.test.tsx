import { fireEvent, render, screen } from '@testing-library/react';
import { IntlProvider } from 'react-intl';
import { expect, it, vi } from 'vitest';

import { PasswordStrengthIndicator, SimpleForm, SimpleFormField } from '../index.js';

it('warns about a password that is easy to guess', () => {
  render(
    <IntlProvider locale="en" messages={{}}>
      <SimpleForm defaultValues={{ password: '' }} onSubmit={vi.fn()}>
        <SimpleFormField label="Password" name="password" required />
        <PasswordStrengthIndicator minLength={8} name="password" />
      </SimpleForm>
    </IntlProvider>,
  );

  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'aaaaaaaa' } });

  expect(screen.getByText('Repeated characters like "aaa" are easy to guess.')).toBeDefined();
});
