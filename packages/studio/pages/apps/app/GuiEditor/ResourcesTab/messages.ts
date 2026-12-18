import { defineMessages } from 'react-intl';
import type { NoMessageValues, MessageValue } from 'react-intl';

export const messages = defineMessages<{
  readonly cancelCreateWarningTitle: NoMessageValues;
  readonly cancelCreateWarningMessage: NoMessageValues;
  readonly unsavedUpdateChangesWarningTitle: NoMessageValues;
  readonly unsavedUpdateChangesWarningMessage: { readonly resourceName: MessageValue };
  readonly confirmChoice: NoMessageValues;
  readonly cancelChoice: NoMessageValues;
  readonly resourceNameHelp: NoMessageValues;
  readonly creatingResource: NoMessageValues;
  readonly updatingResource: NoMessageValues;
  readonly resourceName: NoMessageValues;
  readonly fields: NoMessageValues;
  readonly security: NoMessageValues;
  readonly properties: NoMessageValues;
  readonly systemFieldMessage: NoMessageValues;
  readonly removeField: NoMessageValues;
  readonly newField: NoMessageValues;
  readonly fieldName: NoMessageValues;
  readonly fieldProperties: NoMessageValues;
  readonly defaultValueSelect: NoMessageValues;
  readonly booleanInfo: NoMessageValues;
  readonly integerInfo: NoMessageValues;
  readonly numberInfo: NoMessageValues;
  readonly stringInfo: NoMessageValues;
  readonly relationship: NoMessageValues;
  readonly roles: NoMessageValues;
  readonly roleInfo: NoMessageValues;
  readonly noneRoleInfo: NoMessageValues;
  readonly publicRoleInfo: NoMessageValues;
  readonly authorRoleInfo: NoMessageValues;
  readonly groupMemberRoleInfo: NoMessageValues;
  readonly groupManagerRoleInfo: NoMessageValues;
  readonly expiresInfo: NoMessageValues;
  readonly expires: NoMessageValues;
  readonly clonable: NoMessageValues;
  readonly futureUpdateInfo: NoMessageValues;
  readonly cancel: NoMessageValues;
  readonly update: NoMessageValues;
  readonly create: NoMessageValues;
  readonly maximumLength: NoMessageValues;
  readonly minimumLength: NoMessageValues;
  readonly maximum: NoMessageValues;
  readonly minimum: NoMessageValues;
  readonly required: NoMessageValues;
  readonly delete: NoMessageValues;
  readonly relatedResource: NoMessageValues;
  readonly selectRelatedResource: NoMessageValues;
  readonly deletionWarning: NoMessageValues;
  readonly deletionWarningMessage: { readonly resourceName: MessageValue };
  readonly updateWarning: NoMessageValues;
  readonly UpdateWarningMessage: { readonly resourceName: MessageValue };
  readonly createNewResource: NoMessageValues;
  readonly openErd: NoMessageValues;
  readonly closeErd: NoMessageValues;
}>({
  cancelCreateWarningTitle: {
    id: 'studio.qjYNH9',
    defaultMessage: 'You have an unsaved resource',
  },
  cancelCreateWarningMessage: {
    id: 'studio.pDN/hZ',
    defaultMessage:
      'Are you sure you want to cancel creating this resource? This will discard all inputs!',
  },
  unsavedUpdateChangesWarningTitle: {
    id: 'studio.u4L4yd',
    defaultMessage: 'You have unsaved changes',
  },
  unsavedUpdateChangesWarningMessage: {
    id: 'studio.QHAXqK',
    defaultMessage:
      'Are you sure you want to cancel updating the `{resourceName}` resource? This will discard all unsaved changes!',
  },
  confirmChoice: {
    id: 'studio.a5msuh',
    defaultMessage: 'Yes',
  },
  cancelChoice: {
    id: 'studio.oUWADl',
    defaultMessage: 'No',
  },
  resourceNameHelp: {
    id: 'studio.3XLqnb',
    defaultMessage: 'This will be the name of your newly created resource',
  },
  creatingResource: {
    id: 'studio.C4p5Qq',
    defaultMessage: 'Creating resource',
  },
  updatingResource: {
    id: 'studio.VHOLD3',
    defaultMessage: 'Updating resource',
  },
  resourceName: {
    id: 'studio.eqYdSS',
    defaultMessage: 'Resource name',
  },
  fields: {
    id: 'studio.iJMNSQ',
    defaultMessage: 'Fields',
  },
  security: {
    id: 'studio.Py189G',
    defaultMessage: 'Security',
  },
  properties: {
    id: 'studio.aI80kg',
    defaultMessage: 'Properties',
  },
  systemFieldMessage: {
    id: 'studio.Tsd2Yz',
    defaultMessage:
      'System fields are fields that are automatically created with every new resource in Appsemble.',
  },
  removeField: {
    id: 'studio.nX7n8h',
    defaultMessage: 'Remove field',
  },
  newField: {
    id: 'studio.cOwsoH',
    defaultMessage: 'Add a new field',
  },
  fieldName: {
    id: 'studio.yMJMfH',
    defaultMessage: 'Field name',
  },
  fieldProperties: {
    id: 'studio.MFG1+P',
    defaultMessage: 'Field properties',
  },
  defaultValueSelect: {
    id: 'studio.9sJPOX',
    defaultMessage: 'Select a resource type to add',
  },
  booleanInfo: {
    id: 'studio.ju3jtF',
    defaultMessage:
      'A Boolean is a variable that can have one of two possible values, true or false',
  },
  integerInfo: {
    id: 'studio.M2yTxd',
    defaultMessage:
      'An integer is a number which is not a fraction; a whole number (..., -2, -1, 0, 1, 2, 3, ...)',
  },
  numberInfo: {
    /* Cspell:disable-next-line */
    id: 'studio.KWdahu',
    defaultMessage: 'Number can contain a fractional part (2.56, 1.24, 7E-10) and also integers',
  },
  stringInfo: {
    id: 'studio.FfObOV',
    defaultMessage:
      'A string is any sequence of characters (letters, numerals, symbols, punctuation marks, etc.)',
  },
  relationship: {
    id: 'studio./OEORY',
    defaultMessage: 'Relationship',
  },
  roles: {
    id: 'studio.c35gM5',
    defaultMessage: 'Roles',
  },
  roleInfo: {
    id: 'studio.iu9iYI',
    defaultMessage: 'The default roles that are allowed to perform all actions.',
  },
  noneRoleInfo: {
    id: 'studio.gXcR1Y',
    defaultMessage: 'Grants access specifically to users who aren’t logged in.',
  },
  publicRoleInfo: {
    id: 'studio.dujvfw',
    defaultMessage: 'Grants access to everyone, even users who aren’t logged in.',
  },
  authorRoleInfo: {
    id: 'studio.8b9Mkg',
    defaultMessage: 'Grants access if the user is the same as the one who created the resource.',
  },
  groupMemberRoleInfo: {
    id: 'studio.N07voO',
    defaultMessage:
      'Grants access if the user is in the same group as the user who created the resource.',
  },
  groupManagerRoleInfo: {
    id: 'studio.6Ttiou',
    defaultMessage:
      'Grants access if the user is in the same group as the user who created the resource and has the manager role within the group.',
  },
  expiresInfo: {
    id: 'studio.bmwyz0',
    defaultMessage: 'A time string representing when a resource should expire.',
  },
  expires: {
    id: 'studio.xhQMeQ',
    defaultMessage: 'Expires',
  },
  clonable: {
    id: 'studio.4xEqDf',
    defaultMessage: 'Clonable',
  },
  futureUpdateInfo: {
    id: 'studio.22sXgw',
    defaultMessage:
      'Support for external resources, history and views will be added in the future.',
  },
  cancel: {
    id: 'studio.47FYwb',
    defaultMessage: 'Cancel',
  },
  update: {
    id: 'studio.BWpuKl',
    defaultMessage: 'Update',
  },
  create: {
    id: 'studio.VzzYJk',
    defaultMessage: 'Create',
  },
  maximumLength: {
    id: 'studio.ATemBX',
    defaultMessage: 'Maximum length',
  },
  minimumLength: {
    id: 'studio.0sw2UL',
    defaultMessage: 'Minimum length',
  },
  maximum: {
    id: 'studio.BCzmdv',
    defaultMessage: 'Maximum',
  },
  minimum: {
    id: 'studio.Amt/8b',
    defaultMessage: 'Minimum',
  },
  required: {
    id: 'studio.Seanpx',
    defaultMessage: 'Required',
  },
  delete: {
    id: 'studio.K3r6DQ',
    defaultMessage: 'Delete',
  },
  relatedResource: {
    id: 'studio.PMBuak',
    defaultMessage: 'Related resource',
  },
  selectRelatedResource: {
    id: 'studio.v6sj4m',
    defaultMessage: 'Select related resource',
  },
  deletionWarning: {
    id: 'studio./YHD8C',
    defaultMessage: 'Deletion warning',
  },
  deletionWarningMessage: {
    id: 'studio.il/JE4',
    defaultMessage:
      'Are you sure you want to delete the `{resourceName}` resource? Deleted resources can not be recovered.',
  },
  updateWarning: {
    id: 'studio.kg2p7g',
    defaultMessage: 'Resource warning',
  },
  UpdateWarningMessage: {
    id: 'studio.fPH9wE',
    defaultMessage:
      'Are you sure you want to update the `{resourceName}` resource? Updating resources may resoult in data loss and can not be recovered.',
  },
  createNewResource: {
    id: 'studio.CdKOL0',
    defaultMessage: 'Create new resource',
  },
  openErd: {
    id: 'studio.IIx/Zm',
    defaultMessage: 'Show relationship diagram',
  },
  closeErd: {
    id: 'studio.0E+ypH',
    defaultMessage: 'Close diagram',
  },
});
