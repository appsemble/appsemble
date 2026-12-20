import { render, screen } from '@testing-library/preact';
import { expect, it } from 'vitest';

import { Title } from './index.js';

it('should render a heading of its level named by its content', () => {
  render(<Title level={2}>Settings</Title>);

  expect(screen.getByRole('heading', { level: 2, name: 'Settings' })).not.toBeNull();
});
