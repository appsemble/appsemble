import { IconProvider } from '@appsemble/preact-components';
import { fireEvent, render, screen } from '@testing-library/preact';
import { expect, it } from 'vitest';

import { PasswordField } from './index.js';
import { IntlProvider } from '../IntlProvider/index.js';

it('labels the password field and its controls for revealing and hiding the password', () => {
  render(
    <IntlProvider locale="en" messages={{}}>
      <IconProvider apiUrl="https://example.com" appId={42} registry={undefined}>
        <PasswordField label="Password" name="password" value="Keep this password" />
      </IconProvider>
    </IntlProvider>,
  );
  expect(screen.getByLabelText('Password')).toHaveProperty('type', 'password');

  fireEvent.click(screen.getByRole('button', { name: 'Show password' }));
  expect(screen.getByRole('textbox', { name: 'Password' })).toHaveProperty(
    'value',
    'Keep this password',
  );

  fireEvent.click(screen.getByRole('button', { name: 'Hide password' }));
  expect(screen.getByLabelText('Password')).toHaveProperty('type', 'password');
});
