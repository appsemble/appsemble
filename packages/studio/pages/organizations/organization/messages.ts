import { defineMessages } from 'react-intl';
import type { NoMessageValues, MessageValue } from 'react-intl';

export const messages = defineMessages<{
  readonly singleSignOn: NoMessageValues;
  readonly organization: NoMessageValues;
  readonly title: { readonly name: MessageValue };
  readonly error: NoMessageValues;
  readonly loading: NoMessageValues;
  readonly logo: NoMessageValues;
  readonly settings: NoMessageValues;
  readonly members: NoMessageValues;
  readonly collections: NoMessageValues;
  readonly subscriptions: NoMessageValues;
  readonly invoices: NoMessageValues;
}>({
  singleSignOn: {
    id: 'studio.YQJkxw',
    defaultMessage: 'Single sign-on',
  },
  organization: {
    id: 'studio.K56Dim',
    defaultMessage: 'Organization',
  },
  title: {
    id: 'studio.AsB1PR',
    defaultMessage: 'Organization {name}',
  },
  error: {
    id: 'studio.E/jnV9',
    defaultMessage: 'Something went wrong trying to fetch this organization.',
  },
  loading: {
    id: 'studio.MTVIlV',
    defaultMessage: 'Loading organization…',
  },
  logo: {
    id: 'studio.k81S1y',
    defaultMessage: 'Logo',
  },
  settings: {
    id: 'studio.D3idYv',
    defaultMessage: 'Settings',
  },
  members: {
    id: 'studio.+a+2ug',
    defaultMessage: 'Members',
  },
  collections: {
    id: 'studio.iKi9+h',
    defaultMessage: 'App collections',
  },
  subscriptions: {
    id: 'studio.J+dIsA',
    defaultMessage: 'Subscriptions',
  },
  invoices: {
    id: 'studio.6dqYnF',
    defaultMessage: 'Invoices',
  },
});
