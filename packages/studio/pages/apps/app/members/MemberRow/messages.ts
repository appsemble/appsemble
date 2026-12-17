import { defineMessages } from 'react-intl';
import type { NoMessageValues, MessageValue } from 'react-intl';

export const messages = defineMessages<{
  readonly you: NoMessageValues;
  readonly changeRoleSuccess: { readonly name: MessageValue; readonly roles: MessageValue };
  readonly changeRoleError: NoMessageValues;
  readonly empty: NoMessageValues;
  readonly editProperties: NoMessageValues;
  readonly key: NoMessageValues;
  readonly value: NoMessageValues;
  readonly properties: NoMessageValues;
  readonly editButton: NoMessageValues;
  readonly cancelLabel: NoMessageValues;
  readonly deleteMember: NoMessageValues;
  readonly deleteConfirmationBody: { readonly member: MessageValue };
  readonly deleteSuccess: { readonly member: MessageValue };
  readonly totpEnabled: NoMessageValues;
  readonly totpDisabled: NoMessageValues;
  readonly resetTotp: NoMessageValues;
  readonly resetTotpConfirmationBody: { readonly member: MessageValue };
  readonly resetTotpSuccess: { readonly member: MessageValue };
  readonly resetTotpError: { readonly member: MessageValue };
}>({
  you: {
    id: 'studio.bDz3Hi',
    defaultMessage: 'It’s you!',
  },
  changeRoleSuccess: {
    id: 'studio.YZkH4v',
    defaultMessage: 'Successfully changed roles of {name} to {roles}.',
  },
  changeRoleError: {
    id: 'studio.W6wFdh',
    defaultMessage: 'Something went wrong when trying to change this user’s roles.',
  },
  empty: {
    id: 'studio.+RhnH+',
    defaultMessage: 'Empty',
  },
  editProperties: {
    id: 'studio.NLpUeI',
    defaultMessage: 'Edit properties',
  },
  key: {
    id: 'studio.HAlOn1',
    defaultMessage: 'Name',
  },
  value: {
    id: 'studio.GufXy5',
    defaultMessage: 'Value',
  },
  properties: {
    id: 'studio.aI80kg',
    defaultMessage: 'Properties',
  },
  editButton: {
    id: 'studio.Oz66hT',
    defaultMessage: 'Update properties',
  },
  cancelLabel: {
    id: 'studio.47FYwb',
    defaultMessage: 'Cancel',
  },
  deleteMember: {
    id: 'studio.7EMBrV',
    defaultMessage: 'Delete member',
  },
  deleteConfirmationBody: {
    id: 'studio.Jh0bQl',
    defaultMessage: 'Are you sure you want to remove {member} from this app?',
  },
  deleteSuccess: {
    id: 'studio.RBzBwp',
    defaultMessage: '{member} was successfully removed from the app',
  },
  totpEnabled: {
    id: 'studio.V52jNn',
    defaultMessage: 'Enabled',
  },
  totpDisabled: {
    id: 'studio.xm/SXL',
    defaultMessage: 'Not set up',
  },
  resetTotp: {
    id: 'studio.nvviYo',
    defaultMessage: 'Reset TOTP',
  },
  resetTotpConfirmationBody: {
    id: 'studio.Vzcgwf',
    defaultMessage:
      'Are you sure you want to reset the TOTP of {member}? They will be signed out on all devices within an hour.',
  },
  resetTotpSuccess: {
    id: 'studio.gpcKdF',
    defaultMessage: 'The TOTP of {member} was reset',
  },
  resetTotpError: {
    id: 'studio.gGdza6',
    defaultMessage: 'Something went wrong when trying to reset the TOTP of {member}',
  },
});
