import { defineMessages } from 'react-intl';
import type { NoMessageValues, MessageValue } from 'react-intl';

export const messages = defineMessages<{
  readonly actions: NoMessageValues;
  readonly edit: NoMessageValues;
  readonly details: NoMessageValues;
  readonly cancelButton: NoMessageValues;
  readonly editButton: NoMessageValues;
  readonly editTitle: { readonly id: MessageValue; readonly resource: MessageValue };
  readonly updateError: NoMessageValues;
  readonly updateSuccess: { readonly id: MessageValue };
  readonly deleteButton: NoMessageValues;
  readonly resourceWarningTitle: NoMessageValues;
  readonly resourceWarning: NoMessageValues;
  readonly deleteSuccess: { readonly id: MessageValue };
  readonly deleteError: NoMessageValues;
}>({
  actions: {
    id: 'studio.wL7VAE',
    defaultMessage: 'Actions',
  },
  edit: {
    id: 'studio.wEQDC6',
    defaultMessage: 'Edit',
  },
  details: {
    id: 'studio.Lv0zJu',
    defaultMessage: 'Details',
  },
  cancelButton: {
    id: 'studio.47FYwb',
    defaultMessage: 'Cancel',
  },
  editButton: {
    id: 'studio.BWpuKl',
    defaultMessage: 'Update',
  },
  editTitle: {
    id: 'studio.Qt+S+L',
    defaultMessage: 'Editing {resource} {id}',
  },
  updateError: {
    id: 'studio.hB8k+Z',
    defaultMessage: 'Something went wrong when updating this resource.',
  },
  updateSuccess: {
    id: 'studio.71o4N1',
    defaultMessage: 'Successfully updated resource {id}.',
  },
  deleteButton: {
    id: 'studio.K3r6DQ',
    defaultMessage: 'Delete',
  },
  resourceWarningTitle: {
    id: 'studio./YHD8C',
    defaultMessage: 'Deletion warning',
  },
  resourceWarning: {
    id: 'studio.GYTZhK',
    defaultMessage:
      'Are you sure you want to delete this resource? Deleted resources can not be recovered.',
  },
  deleteSuccess: {
    id: 'studio.eky97D',
    defaultMessage: 'Successfully deleted resource {id}.',
  },
  deleteError: {
    id: 'studio.mt3K/p',
    defaultMessage: 'Something went wrong when deleting this resource.',
  },
});
