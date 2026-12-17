import { defineMessages } from 'react-intl';
import type { MessageValue } from 'react-intl';

export const messages = defineMessages<{ readonly verifyEmail: { readonly email: MessageValue } }>({
  verifyEmail: {
    id: 'studio.FBt1Ti',
    defaultMessage:
      'Please verify your email address ({email}) to complete your Appsemble registration.',
  },
});
