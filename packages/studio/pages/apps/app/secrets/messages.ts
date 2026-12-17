import { defineMessages } from 'react-intl';
import type { NoMessageValues, MessageTag } from 'react-intl';

export const messages = defineMessages<{
  readonly title: NoMessageValues;
  readonly appsembleLogin: NoMessageValues;
  readonly displayAppsembleLogin: NoMessageValues;
  readonly displayAppsembleOAuth2Login: NoMessageValues;
  readonly displaySelfRegistration: NoMessageValues;
  readonly loginMethodsLocked: NoMessageValues;
  readonly emailSettings: NoMessageValues;
  readonly emailName: NoMessageValues;
  readonly emailNameDescription: NoMessageValues;
  readonly emailUser: NoMessageValues;
  readonly emailUserDescription: NoMessageValues;
  readonly emailHost: NoMessageValues;
  readonly emailHostDescription: NoMessageValues;
  readonly emailPassword: NoMessageValues;
  readonly emailPasswordDescription: NoMessageValues;
  readonly emailPort: NoMessageValues;
  readonly emailPortDescription: NoMessageValues;
  readonly emailSecure: NoMessageValues;
  readonly emailSecureDescription: NoMessageValues;
  readonly emailConnectionApp: NoMessageValues;
  readonly emailConnectionOrganization: NoMessageValues;
  readonly emailConnectionServer: NoMessageValues;
  readonly emailConnectionLockedOrganization: NoMessageValues;
  readonly emailConnectionLockedServer: NoMessageValues;
  readonly emailConnectionNone: NoMessageValues;
  readonly emailOverride: NoMessageValues;
  readonly emailRevert: NoMessageValues;
  readonly emailRevertSuccess: NoMessageValues;
  readonly emailFrom: NoMessageValues;
  readonly yes: NoMessageValues;
  readonly no: NoMessageValues;
  readonly emailUpdateSuccess: NoMessageValues;
  readonly emailSettingsError: NoMessageValues;
  readonly emailLoading: NoMessageValues;
  readonly submit: NoMessageValues;
  readonly submitError: NoMessageValues;
  readonly ssl: NoMessageValues;
  readonly sslDescription: { readonly link: MessageTag };
  readonly paymentSettings: NoMessageValues;
  readonly paymentSettingsError: NoMessageValues;
  readonly paymentLoading: NoMessageValues;
  readonly paymentUpdateSuccess: NoMessageValues;
  readonly stripeApiSecretKeyDescription: NoMessageValues;
  readonly stripeApiSecretKey: NoMessageValues;
  readonly stripeWebhookSecretDescription: NoMessageValues;
  readonly stripeWebhookSecret: NoMessageValues;
  readonly successUrl: NoMessageValues;
  readonly successUrlDescription: NoMessageValues;
  readonly cancelUrl: NoMessageValues;
  readonly cancelUrlDescription: NoMessageValues;
  readonly enablePaymentsDescription: NoMessageValues;
}>({
  title: {
    id: 'studio.WKtGHy',
    defaultMessage: 'Secrets',
  },
  appsembleLogin: {
    id: 'studio.IPP5oc',
    defaultMessage: 'Appsemble login',
  },
  displayAppsembleLogin: {
    id: 'studio.mXGY9/',
    defaultMessage: 'Display Appsemble login method',
  },
  displayAppsembleOAuth2Login: {
    id: 'studio.NbKWvJ',
    defaultMessage: 'Display Appsemble OAuth2 login method',
  },
  displaySelfRegistration: {
    id: 'studio.mK9mKF',
    defaultMessage: 'Enable self registration',
  },
  loginMethodsLocked: {
    defaultMessage:
      'The system administrator fixed the login provider of this app, which turns these login methods off.',
    id: 'studio.hIW9rW',
  },
  emailSettings: {
    id: 'studio.ONdhzp',
    defaultMessage: 'Email settings',
  },
  emailName: {
    id: 'studio.25w127',
    defaultMessage: 'Email name',
  },
  emailNameDescription: {
    id: 'studio.hj7ydT',
    defaultMessage:
      "The name displayed for emails sent for this app. For example: John Doe '<'test@example.com'>', or just ‘test@example.com’",
  },
  emailUser: {
    id: 'studio.T2uuVK',
    defaultMessage: 'Email username',
  },
  emailUserDescription: {
    id: 'studio.Jx1BPg',
    defaultMessage: 'The username used for authentication for the custom SMTP server.',
  },
  emailHost: {
    id: 'studio.MoWiAL',
    defaultMessage: 'Email host',
  },
  emailHostDescription: {
    id: 'studio.Mf7tW7',
    defaultMessage: 'The hostname for the custom SMTP server. For example: smtp.gmail.com',
  },
  emailPassword: {
    id: 'studio.FJJ/BR',
    defaultMessage: 'Email password',
  },
  emailPasswordDescription: {
    id: 'studio.Rba9By',
    defaultMessage:
      'The password used for authentication for the custom SMTP server. This will be encrypted upon submitting.',
  },
  emailPort: {
    id: 'studio.o0NC6H',
    defaultMessage: 'Email port',
  },
  emailPortDescription: {
    id: 'studio.35INhb',
    defaultMessage:
      'The port for the custom SMTP server. By default this is 587 for secure SMTP and 25 for standard SMTP.',
  },
  emailSecure: {
    id: 'studio.xr3EHZ',
    defaultMessage: 'Secure',
  },
  emailSecureDescription: {
    id: 'studio.c6JUlO',
    defaultMessage:
      'Whether SSL should be used for the custom SMTP server. Leave checked if you’re not sure.',
  },
  emailConnectionApp: {
    defaultMessage: 'This app sends email through its own SMTP server.',
    id: 'studio.YM56WK',
  },
  emailConnectionOrganization: {
    defaultMessage: 'This app sends email through the SMTP server of its organization.',
    id: 'studio.EUoG+0',
  },
  emailConnectionServer: {
    defaultMessage: 'This app sends email through the SMTP server of this Appsemble installation.',
    id: 'studio.h3PKup',
  },
  emailConnectionLockedOrganization: {
    defaultMessage:
      'The system administrator requires this app to send email through the SMTP server of its organization.',
    id: 'studio.7zJ3OL',
  },
  emailConnectionLockedServer: {
    defaultMessage:
      'The system administrator requires this app to send email through the SMTP server of this Appsemble installation.',
    id: 'studio.qaJYTE',
  },
  emailConnectionNone: {
    defaultMessage:
      'This Appsemble installation has no SMTP server, so the app sends email only through an SMTP server of its own.',
    id: 'studio.WsAvQ3',
  },
  emailOverride: {
    defaultMessage:
      'Fill in the settings below to send email through an SMTP server of the app instead.',
    id: 'studio.2+40U4',
  },
  emailRevert: {
    defaultMessage: 'Remove the SMTP server of this app',
    id: 'studio.DP1FkI',
  },
  emailRevertSuccess: {
    defaultMessage: 'Removed the SMTP server of this app',
    id: 'studio.H+qNTg',
  },
  emailFrom: {
    defaultMessage: 'Sender address',
    id: 'studio.EJeIHR',
  },
  yes: {
    defaultMessage: 'Yes',
    id: 'studio.a5msuh',
  },
  no: {
    defaultMessage: 'No',
    id: 'studio.oUWADl',
  },
  emailUpdateSuccess: {
    id: 'studio.ONK4Gi',
    defaultMessage: 'Successfully updated email settings',
  },
  emailSettingsError: {
    id: 'studio.m0jOVR',
    defaultMessage: 'Something went wrong when trying to fetch the email settings',
  },
  emailLoading: {
    id: 'studio.4seAx1',
    defaultMessage: 'Loading email settings…',
  },
  submit: {
    id: 'studio.wSZR47',
    defaultMessage: 'Submit',
  },
  submitError: {
    id: 'studio.N/9y2I',
    defaultMessage: 'Something went wrong when trying to update the email settings',
  },
  ssl: {
    id: 'studio.WhIybZ',
    defaultMessage: 'SSL',
  },
  sslDescription: {
    id: 'studio./32Rj2',
    defaultMessage:
      'Bring your own SSL certificate to secure your app. Find out more from the <link>documentation</link>.',
  },
  paymentSettings: {
    id: 'studio.Ar3oN9',
    defaultMessage: 'Payment settings',
  },
  paymentSettingsError: {
    id: 'studio.PCxAlQ',
    defaultMessage: 'Something went wrong trying to fetch payment settings.',
  },
  paymentLoading: {
    id: 'studio.9F2+AK',
    defaultMessage: 'Loading payment settings...',
  },
  paymentUpdateSuccess: {
    id: 'studio.XuZJvq',
    defaultMessage: 'Successfully updated payment settings',
  },
  stripeApiSecretKeyDescription: {
    id: 'studio.Askm/X',
    defaultMessage: 'API key used by the app to access your Stripe account.',
  },
  stripeApiSecretKey: {
    id: 'studio.+B//bs',
    defaultMessage: 'Stripe API key',
  },
  stripeWebhookSecretDescription: {
    id: 'studio.pyYEl7',
    defaultMessage: 'Secret used for verifying incoming Stripe webhooks',
  },
  stripeWebhookSecret: {
    id: 'studio.iN4q1l',
    defaultMessage: 'Stripe secret',
  },
  successUrl: {
    id: 'studio.KKcB2l',
    defaultMessage: 'Success URL',
  },
  successUrlDescription: {
    id: 'studio.PNifr6',
    defaultMessage:
      'URL to which the user will be redirected after successfully completing the payment.',
  },
  cancelUrl: {
    id: 'studio.6UUyhT',
    defaultMessage: 'Cancel URL',
  },
  cancelUrlDescription: {
    id: 'studio.iDmp8S',
    defaultMessage:
      'URL to which the user will be redirected after failing to complete the payment.',
  },
  enablePaymentsDescription: {
    id: 'studio.IXOEh/',
    defaultMessage: 'Whether you want payments enabled in your app.',
  },
});
