import { defineMessages } from 'react-intl';
import type { MessageValue, NoMessageValues } from 'react-intl';

export const messages = defineMessages<{
  readonly screenshot: { readonly app: MessageValue };
  readonly deleteScreenshotTitle: NoMessageValues;
  readonly deleteScreenshotBody: NoMessageValues;
  readonly deleteCancel: NoMessageValues;
  readonly deleteConfirm: NoMessageValues;
}>({
  screenshot: {
    id: 'studio.TdzZP4',
    defaultMessage: 'Screenshot of {app}',
  },
  deleteScreenshotTitle: {
    id: 'studio.5Hs6+j',
    defaultMessage: 'Delete screenshot',
  },
  deleteScreenshotBody: {
    id: 'studio.FQM8ei',
    defaultMessage:
      'Are you sure you want to delete this screenshot? This action cannot be undone.',
  },
  deleteCancel: {
    id: 'studio.47FYwb',
    defaultMessage: 'Cancel',
  },
  deleteConfirm: {
    id: 'studio.K3r6DQ',
    defaultMessage: 'Delete',
  },
});
