import { Confirmation, MessagesProvider } from '@appsemble/react-components';
import { PredefinedOrganizationRole } from '@appsemble/types';
import { fireEvent, render, screen } from '@testing-library/react';
import axios from 'axios';
import { IntlProvider } from 'react-intl';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { GroupPage } from './index.js';

const transport = axios.defaults.adapter;

vi.mock('../../index.js', () => ({
  useApp: () => ({ app: { id: 1, OrganizationId: 'test', definition: { name: 'Test app' } } }),
}));
vi.mock('../../../../../components/UserProvider/index.js', () => ({
  useUser: () => ({
    organizations: [{ id: 'test', roles: [PredefinedOrganizationRole.Owner] }],
    userInfo: { email: 'owner@example.com' },
  }),
}));

beforeEach(() => {
  axios.defaults.adapter = (config) =>
    Promise.resolve({
      data: config.url === '/api/apps/1/groups/2' ? { id: 2, name: 'Red Team' } : [],
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
    });
});

afterEach(() => {
  axios.defaults.adapter = transport;
});

it('should warn that deleting a group deletes its resources, their history and its assets', async () => {
  render(
    <IntlProvider locale="en" messages={{}}>
      <MemoryRouter initialEntries={['/groups/2']}>
        <MessagesProvider>
          <Confirmation>
            <Routes>
              <Route element={<GroupPage />} path="/groups/:groupId" />
            </Routes>
          </Confirmation>
        </MessagesProvider>
      </MemoryRouter>
    </IntlProvider>,
  );

  fireEvent.click(await screen.findByTitle('Delete group'));

  const { textContent } = await screen.findByRole('dialog');
  expect(textContent).toContain('resources');
  expect(textContent).toContain('history');
  expect(textContent).toContain('assets');
});
