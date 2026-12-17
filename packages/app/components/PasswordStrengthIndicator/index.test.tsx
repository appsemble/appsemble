import { SimpleForm, SimpleFormField } from '@appsemble/preact-components';
import { fireEvent, render, screen } from '@testing-library/preact';
import { expect, it, vi } from 'vitest';

import { PasswordStrengthIndicator } from './index.js';
import { IntlProvider } from '../IntlProvider/index.js';

it('warns about a password that is easy to guess', () => {
  render(
    <IntlProvider locale="en" messages={{}}>
      <SimpleForm defaultValues={{ password: '' }} onSubmit={vi.fn()}>
        <SimpleFormField label="Password" name="password" required />
        <PasswordStrengthIndicator minLength={8} name="password" />
      </SimpleForm>
    </IntlProvider>,
  );

  fireEvent.input(screen.getByLabelText('Password'), { target: { value: 'aaaaaaaa' } });

  expect(screen.getByText('Repeated characters like "aaa" are easy to guess.')).toBeDefined();
});
