import { Confirmation, MessagesProvider } from '@appsemble/react-components';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import axios from 'axios';
import { IntlProvider } from 'react-intl';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { IndexPage } from './index.js';

const uuid = '0f8fad5b-d9cb-469f-a165-70867728950e';
const transport = axios.defaults.adapter;
let deleted: unknown;

vi.mock('../../../../../../utils/settings.js', () => ({}));
vi.mock('../../../index.js', () => ({
  useApp: () => ({
    app: {
      id: 1,
      definition: {
        resources: {
          note: { schema: { type: 'object', properties: { title: { type: 'string' } } } },
        },
      },
    },
  }),
}));

beforeEach(() => {
  deleted = undefined;
  axios.defaults.adapter = (config) => {
    if (config.method === 'delete') {
      deleted = JSON.parse(config.data);
    }
    return Promise.resolve({
      data: config.url!.endsWith('$count')
        ? 3
        : [
            { id: 1, title: 'Milk' },
            { id: 2, title: 'Eggs' },
            { id: uuid, title: 'Bread' },
          ],
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
    });
  };
});

afterEach(() => {
  axios.defaults.adapter = transport;
});

it('should delete the selected resources, whether their ID is a number or a UUID', async () => {
  render(
    <IntlProvider locale="en" messages={{}}>
      <MemoryRouter initialEntries={['/note']}>
        <MessagesProvider>
          <Confirmation>
            <Routes>
              <Route element={<IndexPage />} path="/:resourceName" />
            </Routes>
          </Confirmation>
        </MessagesProvider>
      </MemoryRouter>
    </IntlProvider>,
  );
  const [, milk, eggs, bread] = await screen.findAllByRole('checkbox');
  fireEvent.click(milk);
  fireEvent.click(eggs);
  fireEvent.click(bread);
  fireEvent.click(eggs);

  fireEvent.click(screen.getByRole('button', { name: 'Delete 2 resources' }));
  const dialog = await screen.findByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));

  await waitFor(() => expect(screen.queryByText('Bread')).toBeNull());
  expect(deleted).toStrictEqual([1, uuid]);
  expect(screen.queryByText('Milk')).toBeNull();
  expect(screen.getByText('Eggs')).toBeDefined();
});
