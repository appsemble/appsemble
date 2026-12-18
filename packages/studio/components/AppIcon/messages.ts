import { defineMessages } from 'react-intl';
import type { MessageValue } from 'react-intl';

export const messages = defineMessages<{ readonly alt: { readonly appName: MessageValue } }>({
  alt: {
    id: 'studio.+kMIBF',
    defaultMessage: 'Icon for {appName}',
  },
});
