import { render, screen } from '@testing-library/react';
import axios from 'axios';
import { IntlProvider } from 'react-intl';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { type AppDatabase, DatabaseServer } from './index.js';

vi.mock('../../index.js', () => ({
  useApp: () => ({ app: { id: 42, locked: 'unlocked', definition: {} } }),
}));

const transport = axios.defaults.adapter;
let database: AppDatabase;

beforeEach(() => {
  axios.defaults.adapter = (config) =>
    Promise.resolve({
      config,
      data: config.url === '/api/apps/42/database' ? database : null,
      headers: {},
      status: 200,
      statusText: 'OK',
    });
});

afterEach(() => {
  axios.defaults.adapter = transport;
});

function renderDatabaseServer(): void {
  render(
    <IntlProvider locale="en" messages={{}}>
      <MemoryRouter>
        <DatabaseServer />
      </MemoryRouter>
    </IntlProvider>,
  );
}

it('should show the database server of the organization which holds the app database', async () => {
  database = {
    source: 'organization',
    host: 'db.example.com',
    port: 5432,
    name: 'app-42',
  };
  renderDatabaseServer();

  expect(
    await screen.findByText(
      'The database of this app is on the database server of its organization.',
    ),
  ).toBeDefined();
  expect(
    screen.getAllByRole('row').map((row) => [...row.children].map((cell) => cell.textContent)),
  ).toStrictEqual([
    ['Host', 'db.example.com'],
    ['Port', '5432'],
    ['Database', 'app-42'],
  ]);
});

it('should show that the app database is on a database server of its own', async () => {
  database = { source: 'app', host: 'db.example.com', port: 5432, name: 'app-42' };
  renderDatabaseServer();

  expect(
    await screen.findByText('The database of this app is on a database server of its own.'),
  ).toBeDefined();
});

it('should show that the app database is on the database server of the installation', async () => {
  database = { source: 'server', host: 'localhost', port: 5432, name: 'app-42' };
  renderDatabaseServer();

  expect(
    await screen.findByText(
      'The database of this app is on the database server of this Appsemble installation.',
    ),
  ).toBeDefined();
});
