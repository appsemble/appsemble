import { defineMessages } from 'react-intl';

export const messages = defineMessages<{
  readonly missingSecrets: { readonly count: number | bigint };
}>({
  missingSecrets: {
    id: 'studio.XULd/v',
    defaultMessage:
      '{count, plural, one {This secret needs a value before the app can use it:} other {These secrets need a value before the app can use them:}}',
  },
});
