import { defineMessages } from 'react-intl';
import type { NoMessageValues, MessageValue } from 'react-intl';

export const messages = defineMessages<{
  readonly invalidRedirect: NoMessageValues;
  readonly unavailable: NoMessageValues;
  readonly loginWith: { readonly name: MessageValue };
  readonly link: NoMessageValues;
  readonly error: NoMessageValues;
  readonly guestHelp: NoMessageValues;
  readonly continue: NoMessageValues;
}>({
  invalidRedirect: {
    id: 'studio.QQMeUU',
    defaultMessage: 'The sign-in destination is invalid.',
  },
  unavailable: {
    id: 'studio.k9aU2F',
    defaultMessage: 'Single sign-on is unavailable for this organization.',
  },
  loginWith: {
    id: 'studio.VVEa+s',
    defaultMessage: 'Login with {name}',
  },
  link: {
    id: 'studio.ax+dyT',
    defaultMessage: 'Link organization single sign-on',
  },
  error: {
    id: 'studio.LTNY8J',
    defaultMessage: 'Unable to start organization sign-in. Please try again.',
  },
  guestHelp: {
    id: 'studio.4wQgPO',
    defaultMessage:
      'The other sign-in methods below are available only to explicitly invited external guests.',
  },
  continue: {
    id: 'studio.KihD0t',
    defaultMessage: 'Continue to organization',
  },
});
