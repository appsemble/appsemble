import { defineMessages } from 'react-intl';
import type { NoMessageValues, MessageValue } from 'react-intl';

export const messages = defineMessages<{
  readonly title: NoMessageValues;
  readonly description: NoMessageValues;
  readonly loginWith: { readonly name: MessageValue };
  readonly continue: NoMessageValues;
  readonly chooseOrganization: NoMessageValues;
  readonly changeEmail: NoMessageValues;
  readonly otherOptions: NoMessageValues;
  readonly existingAccount: NoMessageValues;
  readonly personalPassword: NoMessageValues;
  readonly discoveryFailed: NoMessageValues;
  readonly loginFailed: NoMessageValues;
  readonly tooManyAttempts: NoMessageValues;
  readonly emailLabel: NoMessageValues;
  readonly emailInvalid: NoMessageValues;
  readonly emailRequired: NoMessageValues;
  readonly passwordLabel: NoMessageValues;
  readonly passwordRequired: NoMessageValues;
  readonly registerLink: NoMessageValues;
  readonly forgotPasswordLink: NoMessageValues;
}>({
  title: {
    id: 'studio.AyGauy',
    defaultMessage: 'Login',
  },
  description: {
    id: 'studio.G3pGoD',
    defaultMessage: 'Login to Appsemble',
  },
  loginWith: {
    id: 'studio.VVEa+s',
    defaultMessage: 'Login with {name}',
  },
  continue: {
    id: 'studio.1BQcq0',
    defaultMessage: 'Continue',
    description: 'Submits the email address to find its sign-in method',
  },
  chooseOrganization: {
    id: 'studio.EJXyGI',
    defaultMessage: 'Choose your organization',
  },
  changeEmail: {
    id: 'studio.ChATeO',
    defaultMessage: 'Change email',
  },
  otherOptions: {
    id: 'studio.eOkAka',
    defaultMessage: 'Other sign-in options',
  },
  existingAccount: {
    id: 'studio.Capfo+',
    defaultMessage: 'Sign in to your existing account',
  },
  personalPassword: {
    id: 'studio.PBhRSC',
    defaultMessage: 'Sign in with password',
  },
  discoveryFailed: {
    id: 'studio.mor9bK',
    defaultMessage: 'Unable to find your sign-in options. Please try again.',
  },
  loginFailed: {
    id: 'studio.nuWwea',
    defaultMessage: 'Login failed',
  },
  tooManyAttempts: {
    id: 'studio.rfKqXP',
    defaultMessage: 'Too many attempts. Try again later.',
  },
  emailLabel: {
    id: 'studio.sy+pv5',
    defaultMessage: 'Email',
  },
  emailInvalid: {
    id: 'studio.jv0FOj',
    defaultMessage: 'This must be a valid email address',
  },
  emailRequired: {
    id: 'studio.KssJcX',
    defaultMessage: 'An email address is required',
  },
  passwordLabel: {
    id: 'studio.5sg7KC',
    defaultMessage: 'Password',
  },
  passwordRequired: {
    id: 'studio.Stbi1f',
    defaultMessage: 'A password is required',
  },
  registerLink: {
    id: 'studio.3VCFQV',
    defaultMessage: 'Register a new account',
  },
  forgotPasswordLink: {
    id: 'studio.cyRU1N',
    defaultMessage: 'Forgot your password?',
  },
});
