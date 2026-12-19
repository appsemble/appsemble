import { render, screen } from '@testing-library/react';
import { IntlProvider } from 'react-intl';
import { MemoryRouter, Route, Routes } from 'react-router';
import { expect, it } from 'vitest';

import { SAMLResponsePage } from './index.js';

it.each([
  [
    'invalidsubjectconfirmation',
    'The SAML subject confirmation is invalid or has expired. Try signing in again.',
  ],
  ['invalidconditions', 'The SAML assertion is expired or is not valid for this app.'],
])('should explain the %s response', (code, message) => {
  render(
    <IntlProvider locale="en" messages={{}}>
      <MemoryRouter initialEntries={[`/saml/response/${code}`]}>
        <Routes>
          <Route element={<SAMLResponsePage />} path="/saml/response/:code" />
        </Routes>
      </MemoryRouter>
    </IntlProvider>,
  );

  expect(screen.getByText(message, { exact: false })).toBeDefined();
});
